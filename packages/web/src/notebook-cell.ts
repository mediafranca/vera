// La celda: un bloque que calcula, encerrado en su propio recinto.
//
// Sigue el patrón de `/proceso`: el bloque entero es una valla, aquí `celda`,
// y el outliner la presenta con su encabezado, su código y su resultado. Nada
// corre al dibujarla: sólo Play crea el recinto. Ver
// specs/reactive-notebook.allium, contratos CellsAreBlocks y CellsAreConfined.

import { cellStates, executableFrameBridge, type CellState } from '@vera/core';
import { icon } from './icons.ts';

/**
 * Nombre provisional del bloque y de su gesto. La spec lo deja como pregunta
 * abierta («¿Cómo se llama el bloque…?»): cambiarlo es cambiar esta línea y la
 * entrada del menú en autocomplete.ts.
 */
export const CELL_FENCE = 'celda';
const HIDDEN = 'oculto';
const MESSAGE = 'vera-notebook-cell';
/** ExecutionIsFinite: plazo para que termine el nivel superior de la celda. */
const DEADLINE_MS = 10_000;

export interface CellSource {
  /** Texto libre: qué lenguajes corren lo decide la instalación. */
  language: string;
  code: string;
  /** Sólo resultado. El código sigue en el bloque (CodeCanBeShownOrHidden). */
  hidden: boolean;
}

export function readCell(content: string): CellSource | null {
  const lines = content.trim().split('\n');
  const opening = new RegExp(`^\`\`\`${CELL_FENCE}(?:[ \\t]+(.*))?$`).exec(lines[0] ?? '');
  if (opening === null || lines.length < 2 || lines.at(-1)?.trim() !== '```') return null;
  const words = (opening[1] ?? '').trim().split(/\s+/).filter((word) => word !== '');
  return {
    language: words.find((word) => word !== HIDDEN) ?? 'js',
    code: lines.slice(1, -1).join('\n'),
    hidden: words.includes(HIDDEN),
  };
}

export function looksLikeCell(content: string): boolean {
  return readCell(content) !== null;
}

export function writeCell(cell: CellSource): string {
  return `\`\`\`${CELL_FENCE} ${cell.language}${cell.hidden ? ` ${HIDDEN}` : ''}\n${cell.code}\n\`\`\``;
}

/** Los lenguajes que este corte sabe ejecutar dentro del recinto. */
export function cellRuns(language: string): boolean {
  return ['js', 'javascript'].includes(language.toLowerCase());
}

/**
 * Lo que la celda tiene a mano además de JavaScript estándar: `display`, y las
 * plantillas `html` y `svg`. Corre dentro del recinto, antes del código.
 */
function cellRuntime(): string {
  return `
const veraCell = ${JSON.stringify(MESSAGE)};
let veraSettled = false;
const veraSettle = (status, message, line) => {
  if (veraSettled) return;
  veraSettled = true;
  parent.postMessage({ type: veraCell, status, message, line }, '*');
};
globalThis.veraCellDone = () => veraSettle('finished');
addEventListener('error', event => veraSettle('failed', event.error?.message || event.message, event.lineno));
addEventListener('unhandledrejection', event => veraSettle('failed', String(event.reason?.message ?? event.reason)));
globalThis.display = value => {
  if (value instanceof Node) document.body.append(value);
  else {
    const shown = document.createElement('pre');
    shown.textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? String(value);
    document.body.append(shown);
  }
  return value;
};
const veraEscape = text => String(text).replace(/[&<>"]/g, one => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[one]);
const veraMarkup = wrap => (strings, ...values) => {
  const nodes = [];
  const hold = value => {
    if (Array.isArray(value)) return value.map(hold).join('');
    if (value instanceof Node) return '<' + '!--vera:' + (nodes.push(value) - 1) + '--' + '>';
    return value === null || value === undefined || value === false ? '' : veraEscape(value);
  };
  const template = document.createElement('template');
  template.innerHTML = wrap[0] + strings.reduce((made, part, at) => made + hold(values[at - 1]) + part) + wrap[1];
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_COMMENT);
  const marks = [];
  while (walker.nextNode()) if (/^vera:\\d+$/.test(walker.currentNode.data)) marks.push(walker.currentNode);
  for (const mark of marks) mark.replaceWith(nodes[Number(mark.data.slice(5))]);
  const root = wrap[0] === '' ? template.content : template.content.firstChild;
  if (root.childNodes.length === 1) return root.firstChild;
  const fragment = document.createDocumentFragment();
  fragment.append(...root.childNodes);
  return fragment;
};
globalThis.html = veraMarkup(['', '']);
globalThis.svg = veraMarkup(['<svg>', '</svg>']);`;
}

function cellDocumentHead(): string {
  return [
    '<!doctype html><meta charset="utf-8">',
    // La misma frontera que `html-live`: sin red, sin importaciones, sin nada
    // que no venga escrito en la celda (ACellHasNoNetworkOfItsOwn).
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'">`,
    '<style>:root{color-scheme:light dark;--bg:transparent;--text:currentColor;--font-body:system-ui,sans-serif;--font-mono:ui-monospace,monospace}html,body{margin:0;background:var(--bg);color:var(--text);font:var(--text-size,16px)/var(--line-height,1.55) var(--font-body)}*{box-sizing:border-box}svg{display:block;max-width:100%;height:auto}pre{font:.85em/1.5 var(--font-mono);margin:0;white-space:pre-wrap}</style>',
    `<script>${executableFrameBridge()}\n${cellRuntime()}</script>`,
    '<script type="module">',
  ].join('\n');
}

/** Líneas del documento que preceden al código: un error se lee en la celda. */
export const CELL_PRELUDE_LINES = cellDocumentHead().split('\n').length;

/**
 * El documento que corre dentro del recinto.
 *
 * El código va como módulo: JavaScript estándar con `await` de nivel superior.
 * `</script` se escribe escapado para que una cadena de la celda no cierre la
 * etiqueta; dentro de JavaScript es el mismo texto.
 */
export function cellDocument(code: string): string {
  return `${cellDocumentHead()}\n${code.replace(/<\/(script)/gi, '<\\/$1')}\n;veraCellDone();\n</script>`;
}

interface CellUi {
  phase: 'idle' | 'running' | 'finished' | 'failed';
  /** El código que produjo la vista actual. */
  ran: string | null;
  error: string | null;
  /** Lo escrito y aún no guardado. */
  draft: string | null;
  frame: HTMLIFrameElement | null;
  deadline: number | undefined;
  refresh: () => void;
}

/** La vista es transitoria: vive mientras la sesión, como la propuesta de un proceso. */
const cells = new Map<string, CellUi>();

function cellUi(block: string): CellUi {
  const found = cells.get(block);
  if (found !== undefined) return found;
  const born: CellUi = {
    phase: 'idle', ran: null, error: null, draft: null, frame: null, deadline: undefined, refresh: () => {},
  };
  cells.set(block, born);
  return born;
}

const STATE_LABEL: Record<CellState, string> = {
  no_input: 'Sin entrada',
  ready: 'Listo',
  current: 'Al día',
  stale: 'Desactualizado',
};

let listening = false;

function listen(): void {
  if (listening) return;
  listening = true;
  addEventListener('message', (event: MessageEvent<unknown>) => {
    const data = event.data as { type?: unknown; status?: unknown; message?: unknown; line?: unknown } | null;
    if (data?.type !== MESSAGE) return;
    for (const ui of cells.values()) {
      if (ui.frame?.contentWindow !== event.source) continue;
      // Una vista repuesta tras redibujar vuelve a avisar: sólo cuenta el
      // aviso de una ejecución que alguien pidió.
      if (ui.phase !== 'running') return;
      clearTimeout(ui.deadline);
      if (data.status === 'failed') {
        const line = typeof data.line === 'number' && data.line > CELL_PRELUDE_LINES
          ? ` (línea ${data.line - CELL_PRELUDE_LINES})`
          : '';
        ui.phase = 'failed';
        ui.error = `${typeof data.message === 'string' ? data.message : 'la celda falló'}${line}`;
      } else {
        ui.phase = 'finished';
      }
      ui.refresh();
      return;
    }
  });
}

export interface CellHost {
  block: string;
  content: string;
  readOnly: boolean;
  /** Guarda la fuente nueva del bloque. Es una edición como cualquier otra. */
  save: (content: string) => Promise<boolean>;
}

export function renderCell(host: HTMLElement, cellHost: CellHost): void {
  const cell = readCell(cellHost.content);
  if (cell === null) return;
  listen();
  const ui = cellUi(cellHost.block);
  const runnable = cellRuns(cell.language);
  let source = cellHost.content;
  let saved = cell.code;
  const code = (): string => ui.draft ?? saved;

  host.className = 'notebook-cell';
  host.innerHTML = '';

  const header = document.createElement('div');
  header.className = 'cell-header';
  const identity = document.createElement('div');
  identity.className = 'cell-identity';
  // La marca de la celda no es la `λ` del proceso (ACellAndAProcessLookDifferent).
  identity.innerHTML = '<span class="cell-mark" aria-hidden="true">{ }</span><small></small>';
  identity.querySelector('small')!.textContent = `/${CELL_FENCE} · ${cell.language}`;
  const status = document.createElement('span');
  status.className = 'cell-status';
  status.setAttribute('role', 'status');
  const run = document.createElement('button');
  run.type = 'button';
  run.className = 'cell-run';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'cell-code-toggle';
  // El pie del bloque ya usa `code-xml` para abrir la fuente: aquí se pliega.
  toggle.innerHTML = icon('chevron-down');
  header.append(identity, status, run);
  if (!cellHost.readOnly) header.append(toggle);

  const editor = document.createElement('textarea');
  editor.className = 'cell-code';
  editor.spellcheck = false;
  editor.autocapitalize = 'off';
  editor.readOnly = cellHost.readOnly;
  editor.placeholder = 'display("hola")';
  editor.setAttribute('aria-label', `código de la celda, ${cell.language}`);
  editor.value = code();
  const fit = (): void => { editor.rows = Math.max(2, editor.value.split('\n').length); };
  fit();

  const error = document.createElement('p');
  error.className = 'cell-error';
  error.setAttribute('role', 'alert');

  const output = document.createElement('figure');
  output.className = 'executable cell-output';

  let hidden = cell.hidden;
  const refresh = (): void => {
    const state = cellStates([{
      id: cellHost.block, provides: [], uses: [], spends: false,
      hasOutput: ui.ran !== null && ui.phase !== 'running', stale: ui.ran !== code(),
    }]).get(cellHost.block) ?? 'ready';
    const label = !runnable ? `«${cell.language}» no tiene ejecutor en esta instalación`
      : ui.phase === 'running' ? 'Ejecutando…'
      : ui.phase === 'failed' ? `Falló${state === 'stale' ? ' · desactualizado' : ''}`
      : STATE_LABEL[state];
    status.textContent = label;
    host.dataset['state'] = ui.phase === 'running' || ui.phase === 'failed' ? ui.phase : state;
    run.textContent = ui.phase === 'running' ? '■ Detener' : '▶ Ejecutar';
    run.setAttribute('aria-label', ui.phase === 'running' ? 'detener la celda' : 'ejecutar la celda');
    run.disabled = !runnable;
    // Una celda que falla muestra su fuente aunque esté oculta (AFailedCellStaysReadable).
    const showCode = !hidden || ui.phase === 'failed' || cellHost.readOnly;
    editor.hidden = !showCode;
    toggle.title = hidden ? 'mostrar el código' : 'ocultar el código';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-expanded', String(!hidden));
    toggle.classList.toggle('open', !hidden);
    error.hidden = ui.phase !== 'failed';
    error.textContent = ui.error ?? '';
    output.hidden = ui.frame === null;
    if (ui.frame !== null && ui.frame.parentElement !== output) output.replaceChildren(ui.frame);
    if (ui.frame === null) output.replaceChildren();
  };
  ui.refresh = refresh;

  const persist = async (next: CellSource): Promise<void> => {
    const written = writeCell(next);
    if (written === source || cellHost.readOnly) return;
    if (await cellHost.save(written)) {
      source = written;
      saved = next.code;
      if (ui.draft === saved) ui.draft = null;
    }
  };

  const stop = (): void => {
    clearTimeout(ui.deadline);
    ui.frame = null;
    ui.ran = null;
    ui.phase = 'idle';
    ui.error = null;
  };

  const execute = (): void => {
    if (!runnable) return;
    if (ui.phase === 'running') { stop(); refresh(); return; }
    const running = code();
    void persist({ ...cell, hidden, code: running });
    clearTimeout(ui.deadline);
    const frame = document.createElement('iframe');
    frame.setAttribute('data-executable-frame', '');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.referrerPolicy = 'no-referrer';
    frame.title = 'resultado de la celda';
    frame.srcdoc = cellDocument(running);
    ui.frame = frame;
    ui.ran = running;
    ui.phase = 'running';
    ui.error = null;
    // ponytail: el plazo corta lo que espera sin terminar; un bucle síncrono
    // dentro del mismo proceso del navegador no se interrumpe quitando el
    // iframe. Si hace falta, mover el cálculo a un Worker que sí se termina.
    ui.deadline = window.setTimeout(() => {
      if (ui.frame !== frame || ui.phase !== 'running') return;
      ui.frame = null;
      ui.phase = 'failed';
      ui.error = `no terminó en ${DEADLINE_MS / 1000} s y se detuvo`;
      ui.refresh();
    }, DEADLINE_MS);
    refresh();
    dispatchEvent(new Event('vera-sync-executable-frames'));
  };

  run.addEventListener('click', (event) => { event.stopPropagation(); execute(); });
  toggle.addEventListener('click', (event) => {
    event.stopPropagation();
    hidden = !hidden;
    refresh();
    void persist({ ...cell, hidden, code: saved });
  });
  editor.addEventListener('input', () => {
    ui.draft = editor.value;
    fit();
    refresh();
  });
  editor.addEventListener('blur', () => { void persist({ ...cell, hidden, code: code() }); });
  editor.addEventListener('keydown', (event) => {
    // Las teclas del código son del código: el outliner no sangra ni navega.
    event.stopPropagation();
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      execute();
    } else if (event.key === 'Tab' && !event.shiftKey && !cellHost.readOnly) {
      // Tab sangra; Mayús+Tab y Escape siguen sacando el foco del editor.
      event.preventDefault();
      editor.setRangeText('  ', editor.selectionStart, editor.selectionEnd, 'end');
      editor.dispatchEvent(new Event('input'));
    } else if (event.key === 'Escape') {
      event.preventDefault();
      run.focus();
    }
  });

  host.append(header, editor, error, output);
  refresh();
  if (ui.frame !== null) dispatchEvent(new Event('vera-sync-executable-frames'));
}
