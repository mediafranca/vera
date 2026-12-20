// El proceso que calcula aquí: un `/proceso` cuyo ejecutor es el navegador.
//
// Hay un solo elemento ejecutable, el proceso, y su fuente dice todo: dónde se
// ejecuta, en qué lenguaje, cuál es su entrada —que puede ser ninguna— y si su
// código se ve. Con `ejecutor: navegador` el programa está escrito en el propio
// bloque y corre en un recinto cerrado; los demás procesos los ejecuta el
// servidor (process-block.ts). specs/reactive-notebook.allium llama «celda» a
// este proceso: contratos CellsAreBlocks y CellsAreConfined.
//
// Nada corre al dibujarlo: sólo Play crea el recinto.

import { cellStates, executableFrameBridge, type CellState } from '@vera/core';
import type { CodeEditor } from './code-editor.ts';
import { icon } from './icons.ts';

const OPEN = '```proceso';
const EXECUTOR = 'navegador';
const NO_INPUT = 'ninguna';
const SEPARATOR = '---';
const MESSAGE = 'vera-browser-process';
/** ExecutionIsFinite: plazo para que termine el nivel superior del programa. */
const DEADLINE_MS = 10_000;

export interface BrowserProcess {
  /** Texto libre: qué lenguajes corren lo decide la instalación. */
  language: string;
  /** El bloque del que toma su entrada. Sin antecesor, la cadena parte aquí. */
  input: string | null;
  /** Sólo resultado. El código sigue en el bloque (CodeCanBeShownOrHidden). */
  hidden: boolean;
  code: string;
}

/**
 * Lee la fuente: un encabezado de líneas `clave: valor`, `---`, y el código.
 *
 * Sólo `ejecutor: navegador` es obligatorio: es lo que lo distingue del proceso
 * que ejecuta el servidor. Lo demás tiene un valor por omisión al leer, pero
 * `writeBrowserProcess` siempre lo escribe todo.
 */
export function readBrowserProcess(content: string): BrowserProcess | null {
  const lines = content.trim().split(/\r?\n/);
  if (lines[0]?.trim().toLowerCase() !== OPEN || lines.at(-1)?.trim() !== '```') return null;
  const cut = lines.indexOf(SEPARATOR);
  if (cut < 0) return null;
  const fields = new Map<string, string>();
  for (const line of lines.slice(1, cut)) {
    const split = line.indexOf(':');
    if (split < 0) continue;
    fields.set(line.slice(0, split).trim().toLowerCase(), line.slice(split + 1).trim());
  }
  if (fields.get('ejecutor')?.toLowerCase() !== EXECUTOR) return null;
  const said = fields.get('entrada') ?? NO_INPUT;
  const input = /^\(\(([^)]+)\)\)$/.exec(said)?.[1]?.trim() ?? null;
  if (input === null && said.toLowerCase() !== NO_INPUT) return null;
  return {
    language: fields.get('lenguaje') || 'js',
    input,
    hidden: fields.get('código')?.toLowerCase() === 'oculto',
    code: lines.slice(cut + 1, -1).join('\n'),
  };
}

export function looksLikeBrowserProcess(content: string): boolean {
  return readBrowserProcess(content) !== null;
}

/** La plantilla completa: todo lo que el proceso hace queda dicho en su fuente. */
export function writeBrowserProcess(process: BrowserProcess): string {
  return [
    OPEN,
    `ejecutor: ${EXECUTOR}`,
    `lenguaje: ${process.language}`,
    `entrada: ${process.input === null ? NO_INPUT : `((${process.input}))`}`,
    `código: ${process.hidden ? 'oculto' : 'visible'}`,
    SEPARATOR,
    process.code,
    '```',
  ].join('\n');
}

/** Los lenguajes que este corte sabe ejecutar dentro del recinto. */
export function browserRuns(language: string): boolean {
  return ['js', 'javascript'].includes(language.toLowerCase());
}

/**
 * Lo que el programa tiene a mano además de JavaScript estándar: `entrada`,
 * `display`, y las plantillas `html` y `svg`. Corre dentro del recinto, antes del código.
 */
function runtime(): string {
  return `
const veraProcess = ${JSON.stringify(MESSAGE)};
let veraSettled = false;
const veraSettle = (status, message, line) => {
  if (veraSettled) return;
  veraSettled = true;
  parent.postMessage({ type: veraProcess, status, message, line }, '*');
};
globalThis.veraDone = () => veraSettle('finished');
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

function documentHead(input: string | null): string {
  return [
    '<!doctype html><meta charset="utf-8">',
    // La misma frontera que `html-live`: sin red, sin importaciones, sin nada
    // que no venga escrito en el bloque (ACellHasNoNetworkOfItsOwn).
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'">`,
    '<style>:root{color-scheme:light dark;--bg:transparent;--text:currentColor;--font-body:system-ui,sans-serif;--font-mono:ui-monospace,monospace}html,body{margin:0;background:var(--bg);color:var(--text);font:var(--text-size,16px)/var(--line-height,1.55) var(--font-body)}*{box-sizing:border-box}svg{display:block;max-width:100%;height:auto}pre{font:.85em/1.5 var(--font-mono);margin:0;white-space:pre-wrap}</style>',
    // La entrada cruza como dato, en una sola línea y sin poder cerrar la etiqueta.
    `<script>globalThis.entrada = ${JSON.stringify(input).replace(/</g, '\\u003c')};</script>`,
    `<script>${executableFrameBridge()}\n${runtime()}</script>`,
    '<script type="module">',
  ].join('\n');
}

/** Líneas del documento que preceden al código: un error se lee en el bloque. */
export const PRELUDE_LINES = documentHead(null).split('\n').length;

/**
 * El documento que corre dentro del recinto.
 *
 * El código va como módulo: JavaScript estándar con `await` de nivel superior.
 * `</script` se escribe escapado para que una cadena del programa no cierre la
 * etiqueta; dentro de JavaScript es el mismo texto.
 */
export function browserProcessDocument(code: string, input: string | null = null): string {
  return `${documentHead(input)}\n${code.replace(/<\/(script)/gi, '<\\/$1')}\n;veraDone();\n</script>`;
}

interface Ui {
  phase: 'idle' | 'running' | 'finished' | 'failed';
  /** El código y la entrada que produjeron la vista actual. */
  ran: string | null;
  error: string | null;
  /** Lo escrito y aún no guardado. */
  draft: string | null;
  frame: HTMLIFrameElement | null;
  deadline: number | undefined;
  refresh: () => void;
  editor: CodeEditor | null;
  /** Guardar redibuja el bloque: quien ejecutó escribiendo sigue donde estaba. */
  keepFocus: number | null;
}

/** La vista es transitoria: vive mientras la sesión, como la propuesta de un proceso. */
const uis = new Map<string, Ui>();

function uiOf(block: string): Ui {
  const found = uis.get(block);
  if (found !== undefined) return found;
  const born: Ui = {
    phase: 'idle', ran: null, error: null, draft: null, frame: null, deadline: undefined, refresh: () => {},
    editor: null, keepFocus: null,
  };
  uis.set(block, born);
  return born;
}

const STATE_LABEL: Record<CellState, string> = {
  no_input: 'Sin entrada',
  ready: 'Sin ejecutar',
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
    for (const ui of uis.values()) {
      if (ui.frame?.contentWindow !== event.source) continue;
      // Una vista repuesta tras redibujar vuelve a avisar: sólo cuenta el
      // aviso de una ejecución que alguien pidió.
      if (ui.phase !== 'running') return;
      clearTimeout(ui.deadline);
      if (data.status === 'failed') {
        const line = typeof data.line === 'number' && data.line > PRELUDE_LINES
          ? ` (línea ${data.line - PRELUDE_LINES})`
          : '';
        ui.phase = 'failed';
        ui.error = `${typeof data.message === 'string' ? data.message : 'el proceso falló'}${line}`;
      } else {
        ui.phase = 'finished';
      }
      ui.refresh();
      return;
    }
  });
}

/** Lo que el outliner sabe de la entrada declarada. */
export type ResolvedInput =
  | { content: string }
  /** Declarada pero no disponible, con la razón que se le dice a quien mira. */
  | { missing: string };

export interface BrowserProcessHost {
  block: string;
  content: string;
  readOnly: boolean;
  resolveInput: (block: string) => ResolvedInput;
  /** Guarda la fuente nueva del bloque. Es una edición como cualquier otra. */
  save: (content: string) => Promise<boolean>;
}

export function renderBrowserProcess(host: HTMLElement, processHost: BrowserProcessHost): void {
  const process = readBrowserProcess(processHost.content);
  if (process === null) return;
  listen();
  const ui = uiOf(processHost.block);
  const runnable = browserRuns(process.language);
  const input = process.input === null ? null : processHost.resolveInput(process.input);
  const inputContent = input !== null && 'content' in input ? input.content : null;
  const inputMissing = input !== null && 'missing' in input ? input.missing : null;
  let source = processHost.content;
  let saved = process.code;
  const code = (): string => ui.draft ?? saved;
  // Lo que se ejecutó es el código con su entrada: si cambia una u otra, la
  // vista quedó atrás (AChangeMarksWhatDependsOnIt).
  const key = (): string => JSON.stringify([code(), inputContent]);

  // Las mismas clases que el proceso del servidor: es el mismo elemento.
  host.className = 'process-block browser-process';
  host.innerHTML = '';

  const header = document.createElement('div');
  header.className = 'process-header';
  const identity = document.createElement('div');
  identity.className = 'process-identity';
  identity.innerHTML = '<span class="process-mark" aria-hidden="true">λ</span><span><small></small><strong></strong></span>';
  // Dónde se ejecuta se dice siempre, sin abrir la fuente.
  identity.querySelector('small')!.textContent = `/proceso · ${EXECUTOR}`;
  identity.querySelector('strong')!.textContent = process.language;
  const inputLabel = document.createElement('span');
  inputLabel.className = 'process-input';
  inputLabel.textContent = process.input === null ? 'sin entrada: parte aquí'
    : inputContent === null ? `entrada no disponible: ${inputMissing}`
    : `entrada «${inputContent.trim().replace(/\s+/g, ' ').slice(0, 42)}»`;
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  const run = document.createElement('button');
  run.type = 'button';
  run.className = 'process-run';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'process-toggle';
  toggle.innerHTML = icon('chevron-down');
  header.append(identity, inputLabel, status, run);
  if (!processHost.readOnly) header.append(toggle);

  /*
   * El editor llega aparte (code-editor.ts). Mientras carga, y si no llegara,
   * el código se lee igual: la fuente nunca depende de la vista.
   */
  const editor = document.createElement('div');
  editor.className = 'process-code';
  const plain = document.createElement('pre');
  plain.textContent = code();
  editor.append(plain);
  ui.editor?.destroy();
  ui.editor = null;

  const error = document.createElement('p');
  error.className = 'process-error';
  error.setAttribute('role', 'alert');

  const output = document.createElement('figure');
  output.className = 'executable process-output';

  let hidden = process.hidden;
  const refresh = (): void => {
    const state = cellStates(
      [{
        id: processHost.block, provides: [], uses: process.input === null ? [] : ['entrada'], spends: false,
        hasOutput: ui.ran !== null && ui.phase !== 'running', stale: ui.ran !== key(),
      }],
      new Set(inputContent === null ? [] : ['entrada']),
    ).get(processHost.block) ?? 'ready';
    status.textContent = !runnable ? `«${process.language}» no tiene ejecutor en esta instalación`
      : ui.phase === 'running' ? 'Ejecutando…'
      : ui.phase === 'failed' ? `Falló${state === 'stale' ? ' · desactualizado' : ''}`
      : STATE_LABEL[state];
    status.className = `process-status process-${ui.phase === 'idle' || ui.phase === 'finished' ? state : ui.phase}`;
    host.dataset['state'] = ui.phase === 'running' || ui.phase === 'failed' ? ui.phase : state;
    run.textContent = ui.phase === 'running' ? '■ Detener' : '▶ Ejecutar';
    run.setAttribute('aria-label', ui.phase === 'running' ? 'detener el proceso' : 'ejecutar el proceso');
    // Ningún bloque corre sin su entrada (ABlockNeverRunsWithoutItsInputs).
    run.disabled = !runnable || (inputMissing !== null && ui.phase !== 'running');
    // Un proceso que falla muestra su fuente aunque esté oculta (AFailedCellStaysReadable).
    const showCode = !hidden || ui.phase === 'failed' || processHost.readOnly;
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

  const persist = async (next: BrowserProcess): Promise<void> => {
    const written = writeBrowserProcess(next);
    if (written === source || processHost.readOnly) return;
    if (await processHost.save(written)) {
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
    if (inputMissing !== null) return;
    const running = code();
    void persist({ ...process, hidden, code: running });
    clearTimeout(ui.deadline);
    const frame = document.createElement('iframe');
    frame.setAttribute('data-executable-frame', '');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.referrerPolicy = 'no-referrer';
    frame.title = 'resultado del proceso';
    frame.srcdoc = browserProcessDocument(running, inputContent);
    ui.frame = frame;
    ui.ran = key();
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
    void persist({ ...process, hidden, code: saved });
  });
  void import('./code-editor.ts').then(({ mountCodeEditor }) => {
    // Si el bloque se redibujó mientras cargaba, este montaje ya no es el suyo.
    if (ui.refresh !== refresh) return;
    plain.remove();
    ui.editor = mountCodeEditor(editor, {
      value: code(),
      readOnly: processHost.readOnly,
      label: `código del proceso, ${process.language}`,
      placeholder: 'display(entrada ?? "hola")',
      onChange: (value) => { ui.draft = value; refresh(); },
      onBlur: () => { void persist({ ...process, hidden, code: code() }); },
      onRun: () => {
        ui.keepFocus = ui.editor?.cursor() ?? null;
        execute();
        // Si guardar no redibujó, nadie debe heredar este foco más tarde.
        window.setTimeout(() => { ui.keepFocus = null; }, 1500);
      },
      onLeave: () => run.focus(),
    });
    if (ui.keepFocus !== null) {
      ui.editor.focus(ui.keepFocus);
      ui.keepFocus = null;
    }
  }, () => { /* sin editor queda el código a la vista */ });

  host.append(header, editor, error, output);
  refresh();
  if (ui.frame !== null) dispatchEvent(new Event('vera-sync-executable-frames'));
}
