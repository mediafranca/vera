// El proceso que calcula aquí: un `/proceso` cuyo ejecutor es el navegador.
//
// Hay un solo elemento ejecutable, el proceso, y su fuente dice todo: dónde se
// ejecuta, en qué lenguaje, cuál es su entrada —que puede ser ninguna— y si su
// código se ve. Con `ejecutor: navegador` el programa está escrito en el propio
// bloque y corre en un recinto cerrado; los demás procesos los ejecuta el
// servidor (process-block.ts). specs/reactive-notebook.allium llama «celda» a
// este proceso: contratos CellsAreBlocks y CellsAreConfined.
//
// Nada corre al dibujarlo: sólo Play crea el recinto. Dentro, el programa corre
// en un Worker: sin DOM, sin red y terminable. El iframe sólo presenta lo que
// el programa entrega con `display`.

import {
  cellStates, dependentsOfName, executableFrameBridge, notebookGraph, playPlan,
  type CellState, type NotebookNode, type UpstreamPolicy,
} from '@vera/core';
import {
  looksLikeCommonSpace, parameterValue, processNodes, readParameter, validName,
} from './notebook-page.ts';
import {
  describeValue, parseSource, readSource, sourceKind, type DataSource,
} from './notebook-source.ts';
import type { CodeEditor } from './code-editor.ts';
import { icon } from './icons.ts';

const OPEN = '```proceso';
const EXECUTOR = 'navegador';
const NO_INPUT = 'ninguna';
const NO_NAME = 'ninguno';
const SEPARATOR = '---';
const MESSAGE = 'vera-browser-process';
/** ExecutionIsFinite: plazo para que termine el nivel superior del programa. */
const DEADLINE_MS = 10_000;

export interface BrowserProcess {
  /** Texto libre: qué lenguajes corren lo decide la instalación. */
  language: string;
  /** El nombre con que entrega lo que devuelve. Sin nombre, sólo muestra. */
  name: string | null;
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
  const name = fields.get('nombre') ?? NO_NAME;
  return {
    language: fields.get('lenguaje') || 'js',
    name: name !== NO_NAME && validName(name) ? name : null,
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
    `nombre: ${process.name ?? NO_NAME}`,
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

/** Lo único que el iframe permite: ejecutar scripts. Ni origen, ni ventanas, ni formularios. */
export const SANDBOX = 'allow-scripts';

/**
 * Lo que corre dentro del Worker, antes del programa.
 *
 * El programa no tiene DOM ni ventana: no puede navegar, y por eso no tiene
 * por dónde salir (ACellHasNoNetworkOfItsOwn). Lo que muestra cruza como dato:
 * texto, o marcado que el recinto sanea antes de presentar. Va en una sola
 * línea y dentro de un bloque: no ocupa nombres del programa ni mueve los
 * números de línea de sus errores.
 */
function workerPrelude(input: unknown, names: Readonly<Record<string, unknown>>): string {
  return [
    '{',
    `const escape = text => String(text).replace(/[&<>"]/g, one => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[one]);`,
    'const hold = value => Array.isArray(value) ? value.map(hold).join("")',
    ': value !== null && typeof value === "object" && typeof value.veraMarkup === "string" ? value.markup',
    ': value === null || value === undefined || value === false ? "" : escape(value);',
    'const template = kind => (strings, ...values) => ({ veraMarkup: kind, markup: strings.reduce((made, part, at) => made + hold(values[at - 1]) + part) });',
    'self.html = template("html");',
    'self.svg = template("svg");',
    // Filas como tabla: las columnas salen de las filas, y sólo se dibujan las primeras.
    'self.tabla = (rows, limit = 100) => { const list = Array.isArray(rows) ? rows : [rows];',
    'const shown = list.slice(0, limit); const flat = row => row === null || typeof row !== "object" || Array.isArray(row);',
    'const columns = [...new Set(shown.flatMap(row => flat(row) ? ["valor"] : Object.keys(row)))];',
    'const cell = value => value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : value;',
    'return self.html`<table>${list.length > shown.length ? self.html`<caption>${shown.length} de ${list.length} filas</caption>` : ""}<thead><tr>${columns.map(column => self.html`<th scope="col">${column}</th>`)}</tr></thead><tbody>${shown.map(row => self.html`<tr>${columns.map(column => { const value = flat(row) ? row : row[column]; return self.html`<td class="${typeof value === "number" ? "n" : ""}">${cell(value)}</td>`; })}</tr>`)}</tbody></table>`; };',
    'self.display = value => {',
    'const marked = value !== null && typeof value === "object" && typeof value.veraMarkup === "string";',
    'self.postMessage({ show: marked ? { kind: value.veraMarkup, markup: String(value.markup) }',
    ': { kind: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) ?? String(value) } });',
    'return value; };',
    `self.entrada = ${JSON.stringify(input ?? null)};`,
    // Lo que otros bloques entregan llega como dato, con el nombre que declararon.
    `for (const [name, value] of ${JSON.stringify(Object.entries(names))}) self[name] = value;`,
    '}',
  ].join(' ');
}

/** El programa empieza en la línea siguiente al preludio y a la apertura que lo envuelve. */
export const WORKER_PRELUDE_LINES = 1;

/**
 * El guion del Worker: preludio, y el programa dentro de una función asíncrona
 * para que pueda usar `await` en su nivel superior. Es un Worker clásico y no
 * un módulo porque así un error de sintaxis llega con su mensaje y su línea.
 */
export function workerScript(
  code: string,
  input: unknown = null,
  names: Readonly<Record<string, unknown>> = {},
): string {
  // Lo que el programa devuelve con `return` es el valor que entrega a otros.
  return `${workerPrelude(input, names)} (async () => {\n${code}\n})().then(` +
    'value => { try { self.postMessage({ done: true, value }); } ' +
    'catch { self.postMessage({ failed: "lo que el proceso entrega con return no se puede pasar a otro proceso", stack: "" }); } }, ' +
    'problem => self.postMessage({ failed: String(problem?.message ?? problem), stack: String(problem?.stack ?? "") }));';
}

/**
 * Lo que corre en el iframe: crea el Worker, lo termina, y presenta.
 *
 * Aquí no se ejecuta nada que haya escrito quien escribió el bloque. El marcado
 * que llega se sanea, los manejadores en línea los bloquea la CSP por nonce, y
 * ningún enlace navega: el recinto no tiene cómo pedir una dirección.
 */
function presenter(script: string, deadlineMs: number): string {
  return `
const veraProcess = ${JSON.stringify(MESSAGE)};
const veraWorker = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(script).replace(/</g, '\\u003c')}], { type: 'text/javascript' })));
let veraSettled = false;
const veraSettle = (status, message, line, value) => {
  if (veraSettled) return;
  veraSettled = true;
  clearTimeout(veraDeadline);
  // Terminado o no, el programa deja de correr: toda ejecución es finita.
  veraWorker.terminate();
  parent.postMessage({ type: veraProcess, status, message, line, value }, '*');
};
const veraDeadline = setTimeout(() => veraSettle('failed', 'no terminó en ${deadlineMs / 1000} s y se detuvo'), ${deadlineMs});
let veraShown = 0;
const veraForbidden = 'script,meta,base,link,iframe,frame,frameset,object,embed,form,portal';
const veraShow = shown => {
  if (shown?.kind === 'html' || shown?.kind === 'svg') {
    const markup = String(shown.markup);
    const holder = document.createElement('template');
    // Un fragmento SVG se presenta dentro de su raíz: suelto no dibuja nada.
    holder.innerHTML = shown.kind === 'svg' && !/^\\s*<svg[\\s>]/i.test(markup)
      ? '<svg xmlns="http://www.w3.org/2000/svg">' + markup + '</svg>'
      : markup;
    for (const banned of holder.content.querySelectorAll(veraForbidden)) banned.remove();
    document.body.append(holder.content);
  } else {
    const text = document.createElement('pre');
    text.textContent = String(shown?.text ?? '');
    document.body.append(text);
  }
};
veraWorker.addEventListener('message', event => {
  const data = event.data;
  if (data?.done === true) veraSettle('finished', undefined, undefined, data.value);
  else if (typeof data?.failed === 'string') {
    const at = /:(\\d+):\\d+\\)?\\s*$/m.exec(String(data.stack ?? ''));
    veraSettle('failed', data.failed, at === null ? undefined : Number(at[1]));
  } else if (data?.show !== undefined && !veraSettled) {
    // Un programa que no para de mostrar no puede ahogar la página que lo contiene.
    if (++veraShown > 500) veraSettle('failed', 'mostró más de 500 resultados y se detuvo');
    else {
      veraShow(data.show);
      // Lo mostrado llega después de cargar: el recinto avisa su nueva altura.
      report();
    }
  }
});
veraWorker.addEventListener('error', event => {
  event.preventDefault();
  veraSettle('failed', event.message || 'el programa no se pudo cargar', event.lineno);
});
for (const gesture of ['click', 'auxclick', 'submit']) {
  addEventListener(gesture, event => {
    if (gesture === 'submit' || event.target?.closest?.('a, area') != null) event.preventDefault();
  }, true);
}`;
}

/**
 * El documento del recinto.
 *
 * La CSP sólo deja correr el guion que lleva el nonce de este documento: el
 * código del bloque no aparece como marcado ni como script del iframe, sino
 * como dato que se entrega al Worker.
 */
export function browserProcessDocument(
  code: string,
  input: unknown = null,
  deadlineMs = DEADLINE_MS,
  names: Readonly<Record<string, unknown>> = {},
): string {
  const nonce = crypto.randomUUID().replaceAll('-', '');
  return [
    '<!doctype html><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'">`,
    '<style>:root{color-scheme:light dark;--bg:transparent;--text:currentColor;--font-body:system-ui,sans-serif;--font-mono:ui-monospace,monospace}html,body{margin:0;background:var(--bg);color:var(--text);font:var(--text-size,16px)/var(--line-height,1.55) var(--font-body)}*{box-sizing:border-box}svg{display:block;max-width:100%;height:auto}pre{font:.85em/1.5 var(--font-mono);margin:0;white-space:pre-wrap}table{border-collapse:collapse;font-size:.85em;max-width:100%;display:block;overflow-x:auto}th,td{padding:.25em .7em;text-align:left;border-bottom:1px solid color-mix(in srgb,currentColor 18%,transparent)}th{font-weight:600}td.n{text-align:right;font-variant-numeric:tabular-nums}caption{caption-side:bottom;text-align:left;padding:.4em .7em;opacity:.7}</style>',
    `<script nonce="${nonce}">${executableFrameBridge()}\n${presenter(workerScript(code, input, names), deadlineMs)}</script>`,
  ].join('\n');
}

interface Ui {
  page: string | null;
  phase: 'idle' | 'running' | 'finished' | 'failed';
  /** El código y las entradas que produjeron la vista actual. */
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
  /** Avisa a la cadena que esta ejecución terminó, bien o mal. */
  settle: ((finished: boolean) => void) | null;
  /** Dónde se muestra el resultado mientras el bloque está dibujado. */
  output: HTMLElement | null;
}

/** La vista es transitoria: vive mientras la sesión, como la propuesta de un proceso. */
const uis = new Map<string, Ui>();

function uiOf(block: string): Ui {
  const found = uis.get(block);
  if (found !== undefined) return found;
  const born: Ui = {
    page: null, phase: 'idle', ran: null, error: null, draft: null, frame: null, deadline: undefined,
    refresh: () => {}, editor: null, keepFocus: null, settle: null, output: null,
  };
  uis.set(block, born);
  return born;
}

/**
 * Lo que cada proceso entregó en esta sesión. La versión cambia en cada
 * ejecución: quien lo usa sabe así que su vista quedó atrás.
 *
 * ponytail: vive en memoria; al recargar la página nadie está al día. Guardar
 * la última vista es la fase 6 (TheLastViewIsKept).
 */
const values = new Map<string, { value: unknown; version: number }>();
let versions = 0;

/** Lo que cruza entre procesos es JSON: es lo que se puede escribir en el recinto del siguiente. */
function plain(value: unknown): unknown {
  try {
    return value === undefined ? null : JSON.parse(JSON.stringify(value)) as unknown;
  } catch {
    return null;
  }
}

export interface PageBlock { stableId: string; content: string }

/** Lo que el outliner sabe de la página y este módulo no: sus bloques y cómo guardarlos. */
export interface NotebookHost {
  page: string;
  blocks: readonly PageBlock[];
  readOnly: boolean;
  /** Un proceso que ejecuta el servidor: todavía no entra en la cadena local. */
  isServerProcess: (content: string) => boolean;
  /** Guarda la fuente nueva de un bloque. Es una edición como cualquier otra. */
  save: (block: string, content: string) => Promise<boolean>;
  /**
   * Trae el texto de una fuente: un archivo de Vera o una dirección que el
   * corpus autorizó. Sólo se llama al ejecutar (NothingIsFetchedByOpeningThePage).
   */
  loadSource: (origin: string) => Promise<{ text: string; from: string }>;
}

interface PageModel {
  host: NotebookHost;
  /** Valores de parámetros movidos y aún no guardados. */
  live: Map<string, number | string | boolean>;
  /** La cadena vigente: una nueva, o un Detener, deja atrás a la anterior. */
  chain: number;
  /** Parámetros que cambiaron y cuyos dependientes aún no corrieron. */
  pending: Set<string>;
  reacting: boolean;
}

const pages = new Map<string, PageModel>();

/** Cada bloque del cuaderno que se dibuja trae a la página al día. */
export function notebookPage(host: NotebookHost): void {
  const known = pages.get(host.page);
  if (known === undefined) {
    pages.set(host.page, { host, live: new Map(), chain: 0, pending: new Set(), reacting: false });
  } else {
    known.host = host;
  }
}

interface Notebook {
  processes: Map<string, { process: BrowserProcess; code: string }>;
  parameters: Map<string, number | string | boolean>;
  /** Fuentes de datos, por bloque. */
  sources: Map<string, DataSource>;
  /** Bloques corrientes: su texto puede ser la entrada de un proceso. */
  text: Map<string, string>;
  nodes: NotebookNode[];
  common: Set<string>;
  /** Quién entrega cada nombre. */
  providers: Map<string, string>;
  /** Con qué se ejecutaría cada proceso ahora. */
  keys: Map<string, string>;
}

function notebookOf(pageId: string): Notebook {
  const page = pages.get(pageId);
  const processes: Notebook['processes'] = new Map();
  const parameters: Notebook['parameters'] = new Map();
  const sources: Notebook['sources'] = new Map();
  const text = new Map<string, string>();
  for (const block of page?.host.blocks ?? []) {
    const process = readBrowserProcess(block.content);
    if (process !== null) {
      processes.set(block.stableId, { process, code: uis.get(block.stableId)?.draft ?? process.code });
      continue;
    }
    const parameter = readParameter(block.content);
    if (parameter !== null) {
      // El primero que declara un nombre lo tiene: un segundo no lo pisa.
      if (!parameters.has(parameter.name)) {
        parameters.set(parameter.name, page?.live.get(parameter.name) ?? parameterValue(parameter));
      }
      continue;
    }
    const source = readSource(block.content);
    if (source !== null) {
      sources.set(block.stableId, source);
      continue;
    }
    if (page?.host.isServerProcess(block.content) !== true && !looksLikeCommonSpace(block.content)) {
      text.set(block.stableId, block.content);
    }
  }
  const common = new Set(parameters.keys());
  // El primero que declara un nombre lo tiene: parámetro, luego fuente, luego proceso.
  const sourceNames = new Map<string, string>();
  for (const [id, source] of sources) {
    if (!common.has(source.name) && !sourceNames.has(source.name)) sourceNames.set(source.name, id);
  }
  const bare = processNodes(
    [...processes].map(([id, { process, code }]) => ({
      id, code, input: process.input,
      // Un parámetro ya tiene ese nombre: el proceso no lo entrega.
      name: process.name !== null && !common.has(process.name) && !sourceNames.has(process.name) ? process.name : null,
    })),
    common,
    new Set(text.keys()),
    () => ({ hasOutput: false, stale: false }),
    new Set(sourceNames.keys()),
  );
  const providers = new Map<string, string>(sourceNames);
  for (const node of bare) for (const name of node.provides) if (!providers.has(name)) providers.set(name, node.id);
  const keys = new Map<string, string>();
  const nodes = bare.map((node) => {
    const entry = processes.get(node.id)!;
    const input = entry.process.input;
    const key = JSON.stringify([
      entry.code,
      input !== null ? text.get(input) ?? null : null,
      node.uses.map((name) => (parameters.has(name)
        ? [name, parameters.get(name)]
        : [name, values.get(providers.get(name) ?? '')?.version ?? null])),
    ]);
    keys.set(node.id, key);
    const ui = uis.get(node.id);
    return { ...node, hasOutput: values.has(node.id) && ui?.phase !== 'running', stale: ui?.ran !== key };
  });
  // Una fuente es un bloque más de la cadena: entrega su nombre cuando se trajo.
  for (const [name, id] of sourceNames) {
    const ui = uis.get(id);
    const key = JSON.stringify(sources.get(id));
    keys.set(id, key);
    nodes.push({
      id, provides: [name], uses: [], spends: false,
      hasOutput: values.has(id) && ui?.phase !== 'running', stale: ui?.ran !== key,
    });
  }
  return { processes, parameters, sources, text, nodes, common, providers, keys };
}

/** Cuántos parámetros y cuántos valores con nombre declara la página. */
export function notebookCounts(pageId: string): { parameters: number; sources: number; named: number } {
  const notebook = notebookOf(pageId);
  return {
    parameters: notebook.parameters.size,
    sources: notebook.sources.size,
    named: [...notebook.providers]
      .filter(([name, id]) => !name.startsWith('#') && !notebook.sources.has(id)).length,
  };
}

function refreshPage(pageId: string | null): void {
  for (const ui of uis.values()) if (ui.page === pageId) ui.refresh();
}

const STATE_LABEL: Record<CellState, string> = {
  no_input: 'Sin entrada',
  ready: 'Sin ejecutar',
  current: 'Al día',
  stale: 'Desactualizado',
};

function finish(block: string, ui: Ui, phase: 'idle' | 'finished' | 'failed', error: string | null, value?: unknown): void {
  clearTimeout(ui.deadline);
  ui.phase = phase;
  ui.error = error;
  if (phase === 'finished') values.set(block, { value: plain(value), version: ++versions });
  else values.delete(block);
  if (phase === 'idle') {
    ui.frame?.remove();
    ui.frame = null;
    ui.ran = null;
  }
  const settle = ui.settle;
  ui.settle = null;
  settle?.(phase === 'finished');
  refreshPage(ui.page);
}

let listening = false;

function listen(): void {
  if (listening) return;
  listening = true;
  addEventListener('message', (event: MessageEvent<unknown>) => {
    const data = event.data as {
      type?: unknown; status?: unknown; message?: unknown; line?: unknown; value?: unknown;
    } | null;
    if (data?.type !== MESSAGE) return;
    for (const [block, ui] of uis) {
      if (ui.frame?.contentWindow !== event.source) continue;
      // Una vista repuesta tras redibujar vuelve a avisar: sólo cuenta el
      // aviso de una ejecución que alguien pidió.
      if (ui.phase !== 'running') return;
      if (data.status === 'failed') {
        const line = typeof data.line === 'number' && data.line > WORKER_PRELUDE_LINES
          ? ` (línea ${data.line - WORKER_PRELUDE_LINES})`
          : '';
        finish(block, ui, 'failed', `${typeof data.message === 'string' ? data.message : 'el proceso falló'}${line}`);
      } else {
        finish(block, ui, 'finished', null, data.value);
      }
      return;
    }
  });
}

let holder: HTMLElement | null = null;

/** Un proceso plegado o fuera de la vista también corre: su recinto espera aquí. */
function offstage(): HTMLElement {
  if (holder === null || !holder.isConnected) {
    holder = document.createElement('div');
    holder.setAttribute('aria-hidden', 'true');
    holder.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden';
    document.body.append(holder);
  }
  return holder;
}

/**
 * Trae una fuente. Es el único momento en que Vera va a buscar un dato: lo
 * pidió un Play, propio o de un bloque que la usa.
 */
async function loadOne(pageId: string, block: string, source: DataSource, key: string): Promise<boolean> {
  const page = pages.get(pageId);
  if (page === undefined) return false;
  const ui = uiOf(block);
  ui.page = pageId;
  ui.phase = 'running';
  ui.error = null;
  ui.ran = key;
  values.delete(block);
  refreshPage(pageId);
  const chain = page.chain;
  try {
    if (sourceKind(source.origin) === null) {
      throw new Error('su origen no es un archivo de Vera ni una dirección https');
    }
    const loaded = await page.host.loadSource(source.origin);
    let value: unknown;
    try {
      value = parseSource(loaded.text, source.format);
    } catch {
      throw new Error(`lo que llegó no se pudo leer como ${source.format}`);
    }
    // Detener, o un Play más nuevo, dejó atrás a esta traída.
    if (ui.phase !== 'running' || pages.get(pageId)?.chain !== chain) return false;
    arrivals.set(block, { from: loaded.from, at: new Date(), summary: describeValue(value) });
    finish(block, ui, 'finished', null, value);
    return true;
  } catch (problem) {
    if (ui.phase !== 'running') return false;
    arrivals.delete(block);
    finish(block, ui, 'failed', problem instanceof Error ? problem.message : 'no se pudo traer');
    return false;
  }
}

/**
 * De dónde y cuándo llegó cada fuente en esta sesión.
 *
 * ponytail: vive en memoria, como los valores. Conservar el dato con su origen
 * y su fecha para reproducir un resultado (ARemoteDatumIsDatedWhenItArrives)
 * pide guardarlo en el corpus: va con la vista guardada de la fase 6.
 */
const arrivals = new Map<string, { from: string; at: Date; summary: string }>();

/** Ejecuta un proceso con lo que la página tiene ahora, y avisa cómo terminó. */
function runOne(pageId: string, block: string): Promise<boolean> {
  const page = pages.get(pageId);
  const notebook = notebookOf(pageId);
  const source = notebook.sources.get(block);
  if (source !== undefined) return loadOne(pageId, block, source, notebook.keys.get(block) ?? '');
  const entry = notebook.processes.get(block);
  const node = notebook.nodes.find((candidate) => candidate.id === block);
  if (page === undefined || entry === undefined || node === undefined || !browserRuns(entry.process.language)) {
    return Promise.resolve(false);
  }
  const ui = uiOf(block);
  ui.page = pageId;
  if (ui.phase === 'running') finish(block, ui, 'idle', null);
  // Lo que se ejecuta es lo que queda escrito.
  if (ui.draft !== null && ui.draft !== entry.process.code && !page.host.readOnly) {
    const running = ui.draft;
    void page.host.save(block, writeBrowserProcess({ ...entry.process, code: running })).then((saved) => {
      if (saved && ui.draft === running) ui.draft = null;
    });
  }
  const names: Record<string, unknown> = {};
  for (const name of node.uses) {
    if (name.startsWith('#')) continue;
    names[name] = notebook.parameters.has(name)
      ? notebook.parameters.get(name)
      : values.get(notebook.providers.get(name) ?? '')?.value ?? null;
  }
  const input = entry.process.input;
  const entrada = input === null ? null
    : notebook.text.has(input) ? notebook.text.get(input)
    : values.get(input)?.value ?? null;
  const frame = document.createElement('iframe');
  frame.setAttribute('data-executable-frame', '');
  frame.setAttribute('sandbox', SANDBOX);
  frame.referrerPolicy = 'no-referrer';
  frame.title = 'resultado del proceso';
  frame.srcdoc = browserProcessDocument(entry.code, entrada, DEADLINE_MS, names);
  // La vista anterior sostiene su alto mientras llega la nueva: mover un
  // control no hace saltar la página.
  const stage = ui.output?.isConnected === true ? ui.output : offstage();
  if (ui.frame?.parentElement === stage) stage.style.minHeight = `${ui.frame.offsetHeight}px`;
  ui.frame?.remove();
  stage.append(frame);
  ui.frame = frame;
  ui.ran = notebook.keys.get(block) ?? null;
  ui.phase = 'running';
  ui.error = null;
  // El recinto termina su propio Worker al vencer el plazo. Este segundo
  // reloj sólo cubre el caso de que el recinto no llegue a avisar.
  ui.deadline = window.setTimeout(() => {
    if (ui.frame === frame && ui.phase === 'running') finish(block, ui, 'failed', 'el recinto no respondió y se detuvo');
  }, DEADLINE_MS + 2000);
  const settled = new Promise<boolean>((resolve) => { ui.settle = resolve; });
  refreshPage(pageId);
  dispatchEvent(new Event('vera-sync-executable-frames'));
  return settled;
}

/**
 * Recorre los pasos en orden. Un bloque cuyo antecesor falló, o no tiene qué
 * entregar, no corre; los que no dependen de él terminan normalmente
 * (AFailureStopsOnlyItsOwnBranch).
 */
async function runSteps(pageId: string, steps: readonly string[], chain: number): Promise<void> {
  const failed = new Set<string>();
  for (const block of steps) {
    if (pages.get(pageId)?.chain !== chain) return;
    const notebook = notebookOf(pageId);
    const above = notebookGraph(notebook.nodes, notebook.common).upstream.get(block) ?? new Set<string>();
    if ([...above].some((input) => failed.has(input) || !values.has(input))) {
      failed.add(block);
      continue;
    }
    if (!(await runOne(pageId, block))) failed.add(block);
  }
}

/** Un Play: este bloque, lo que le falte si se pidió traerlo, y lo que depende de él. */
function play(pageId: string, origin: string, upstream: UpstreamPolicy): void {
  const page = pages.get(pageId);
  if (page === undefined) return;
  const notebook = notebookOf(pageId);
  const plan = playPlan(notebook.nodes, origin, { upstream, common: notebook.common });
  void runSteps(pageId, plan.steps, ++page.chain);
}

/**
 * Un control se movió: lo que depende de él se vuelve a ejecutar solo.
 *
 * Decidido por Herbert Spencer el 2026-12-20: como en Observable. No trae lo
 * que nunca se ejecutó aguas arriba de un dependiente: eso lo pide un Play.
 */
export function parameterMoved(pageId: string, name: string, value: number | string | boolean): void {
  const page = pages.get(pageId);
  if (page === undefined) return;
  page.live.set(name, value);
  page.pending.add(name);
  // Lo que estaba corriendo ya es viejo: no se sigue con ello.
  if (page.reacting) page.chain += 1;
  refreshPage(pageId);
  void react(pageId, page);
}

async function react(pageId: string, page: PageModel): Promise<void> {
  if (page.reacting) return;
  page.reacting = true;
  try {
    while (page.pending.size > 0) {
      const names = [...page.pending];
      page.pending.clear();
      const notebook = notebookOf(pageId);
      const graph = notebookGraph(notebook.nodes, notebook.common);
      const reached = new Set(names.flatMap((name) => dependentsOfName(notebook.nodes, graph, name)));
      await runSteps(pageId, graph.order.filter((block) => reached.has(block)), ++page.chain);
    }
  } finally {
    page.reacting = false;
  }
}

/** El valor guardado ya es el de la fuente: el provisional sobra. */
export function parameterSaved(pageId: string, name: string): void {
  pages.get(pageId)?.live.delete(name);
}

/** Cómo se nombra un proceso ante quien mira: su nombre, o cómo empieza. */
function labelOf(notebook: Notebook, block: string): string {
  const source = notebook.sources.get(block);
  if (source !== undefined) return `la fuente «${source.name}»`;
  const entry = notebook.processes.get(block);
  if (entry === undefined) return 'un bloque que no está';
  if (entry.process.name !== null) return `«${entry.process.name}»`;
  const first = entry.code.split('\n').find((line) => line.trim() !== '')?.trim() ?? '';
  return first === '' ? 'un proceso sin código' : `«${first.length > 28 ? `${first.slice(0, 28)}…` : first}»`;
}

export interface BrowserProcessHost extends NotebookHost {
  block: string;
}

export function renderBrowserProcess(host: HTMLElement, processHost: BrowserProcessHost): void {
  const content = processHost.blocks.find((block) => block.stableId === processHost.block)?.content ?? '';
  const read = readBrowserProcess(content);
  if (read === null) return;
  let process: BrowserProcess = read;
  listen();
  notebookPage(processHost);
  const pageId = processHost.page;
  const id = processHost.block;
  const ui = uiOf(id);
  ui.page = pageId;
  const runnable = browserRuns(process.language);
  // Ejecutar también guarda el código: el vigente es el del bloque, no el que
  // este dibujo leyó al nacer.
  const kept = (): string =>
    readBrowserProcess(processHost.blocks.find((block) => block.stableId === id)?.content ?? '')?.code ?? process.code;
  const code = (): string => ui.draft ?? kept();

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
  // Con qué nombre entrega lo que devuelve: lo que otro proceso escribe para usarlo.
  const naming = document.createElement('label');
  naming.className = 'process-name';
  const name = document.createElement('input');
  name.type = 'text';
  name.placeholder = 'sin nombre';
  name.value = process.name ?? '';
  name.size = 10;
  name.spellcheck = false;
  name.disabled = processHost.readOnly;
  name.setAttribute('aria-label', 'nombre con que este proceso entrega lo que devuelve');
  naming.append('entrega ', name);
  const inputLabel = document.createElement('span');
  inputLabel.className = 'process-input';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  const run = document.createElement('button');
  run.type = 'button';
  run.className = 'process-run';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'process-toggle';
  toggle.innerHTML = icon('chevron-down');
  header.append(identity, naming, inputLabel, status, run);
  if (!processHost.readOnly) header.append(toggle);

  // Lo que impide ejecutar se dice, y cuando tiene arreglo se ofrece.
  const notice = document.createElement('p');
  notice.className = 'process-notice';
  notice.setAttribute('role', 'status');
  const noticeText = document.createElement('span');
  const fix = document.createElement('button');
  fix.type = 'button';
  fix.className = 'process-run';
  notice.append(noticeText, fix);

  /*
   * El editor llega aparte (code-editor.ts). Mientras carga, y si no llegara,
   * el código se lee igual: la fuente nunca depende de la vista.
   */
  const editor = document.createElement('div');
  editor.className = 'process-code';
  const fallback = document.createElement('pre');
  fallback.textContent = code();
  editor.append(fallback);
  ui.editor?.destroy();
  ui.editor = null;

  const error = document.createElement('p');
  error.className = 'process-error';
  error.setAttribute('role', 'alert');

  const output = document.createElement('figure');
  output.className = 'executable process-output';
  ui.output = output;

  const refresh = (): void => {
    const notebook = notebookOf(pageId);
    const common = notebook.common;
    const state = cellStates(notebook.nodes, common).get(id) ?? 'ready';
    const plan = playPlan(notebook.nodes, id, { upstream: 'require', common });
    const pull = plan.blockedBy.length > 0 ? playPlan(notebook.nodes, id, { upstream: 'pull', common }) : plan;
    const node = notebook.nodes.find((candidate) => candidate.id === id);
    const graph = notebookGraph(notebook.nodes, common);
    const busy = ui.phase === 'running';

    const input = process.input;
    const describe = (missing: string): string => {
      if (!missing.startsWith('#')) return `usa «${missing}», que nadie entrega en esta página`;
      const block = processHost.blocks.find((candidate) => candidate.stableId === missing.slice(1));
      return block === undefined ? 'su entrada no está en esta página'
        : 'su entrada es un proceso que ejecuta el servidor, y todavía no entra en esta cadena';
    };
    const twice = graph.ambiguousNames.get(id) ?? [];
    const problem = !runnable ? `«${process.language}» no tiene ejecutor en esta instalación.`
      : plan.cycle.length > 0
        ? `Se necesita mutuamente con ${plan.cycle.filter((other) => other !== id).map((other) => labelOf(notebook, other)).join(', ') || 'sí mismo'}: ninguno se ejecuta.`
      : twice.length > 0 ? `Más de un proceso entrega ${twice.map((one) => `«${one}»`).join(', ')}: no se sabe cuál usar.`
      : plan.missingNames.length > 0 ? `No se puede ejecutar: ${plan.missingNames.map(describe).join('; ')}.`
      : plan.blockedBy.length > 0 ? `Falta ejecutar antes: ${plan.blockedBy.map((other) => labelOf(notebook, other)).join(', ')}.`
      : null;
    notice.hidden = problem === null || busy;
    noticeText.textContent = problem ?? '';
    // El arreglo que se ofrece: traer lo que falta y seguir con este.
    fix.hidden = plan.blockedBy.length === 0 || pull.steps.length === 0;
    fix.textContent = `▶ Ejecutar lo que falta y este (${pull.steps.length})`;

    const uses = (node?.uses ?? []).filter((used) => !used.startsWith('#'));
    inputLabel.textContent = (input === null ? 'sin entrada: parte aquí'
      : notebook.text.has(input) ? `entrada «${notebook.text.get(input)!.trim().replace(/\s+/g, ' ').slice(0, 42)}»`
      : notebook.processes.has(input) ? `entrada: lo que entrega ${labelOf(notebook, input)}`
      : 'entrada no disponible')
      + (uses.length > 0 ? ` · usa ${uses.join(', ')}` : '');

    status.textContent = busy ? 'Ejecutando…'
      : ui.phase === 'failed' ? `Falló${state === 'stale' ? ' · desactualizado' : ''}`
      : STATE_LABEL[state];
    status.className = `process-status process-${ui.phase === 'idle' || ui.phase === 'finished' ? state : ui.phase}`;
    host.dataset['state'] = busy || ui.phase === 'failed' ? ui.phase : state;
    run.textContent = busy ? '■ Detener' : '▶ Ejecutar';
    run.setAttribute('aria-label', busy ? 'detener el proceso' : 'ejecutar el proceso');
    // Antes de partir se dice cuánto va a correr (TheCostIsAnnouncedBeforeItIsSpent).
    run.title = !busy && plan.steps.length > 1
      ? `ejecuta este proceso y ${plan.steps.length - 1} que ${plan.steps.length === 2 ? 'depende' : 'dependen'} de él`
      : '';
    // Ningún bloque corre sin su entrada (ABlockNeverRunsWithoutItsInputs).
    run.disabled = !busy && plan.steps.length === 0;
    // Un proceso que falla muestra su fuente aunque esté oculta (AFailedCellStaysReadable).
    const showCode = !process.hidden || ui.phase === 'failed' || processHost.readOnly;
    editor.hidden = !showCode;
    toggle.title = process.hidden ? 'mostrar el código' : 'ocultar el código';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-expanded', String(!process.hidden));
    toggle.classList.toggle('open', !process.hidden);
    error.hidden = ui.phase !== 'failed';
    error.textContent = ui.error ?? '';
    output.hidden = ui.frame === null;
    if (ui.frame !== null && ui.frame.parentElement !== output) output.replaceChildren(ui.frame);
    if (ui.frame === null) output.replaceChildren();
    if (!busy) output.style.minHeight = '';
  };
  ui.refresh = refresh;

  const current = (): BrowserProcess => ({ ...process, code: kept() });
  const persist = async (change: Partial<BrowserProcess>): Promise<void> => {
    const before = writeBrowserProcess(current());
    const next = { ...current(), code: code(), ...change };
    const written = writeBrowserProcess(next);
    process = next;
    if (written === before || processHost.readOnly) return;
    if (await processHost.save(id, written) && ui.draft === next.code) ui.draft = null;
  };

  const execute = (): void => {
    if (!runnable) return;
    if (ui.phase === 'running') {
      // Detener corta también la cadena que venía detrás.
      const page = pages.get(pageId);
      if (page !== undefined) page.chain += 1;
      finish(id, ui, 'idle', null);
      return;
    }
    play(pageId, id, 'require');
  };

  run.addEventListener('click', (event) => { event.stopPropagation(); execute(); });
  fix.addEventListener('click', (event) => { event.stopPropagation(); play(pageId, id, 'pull'); });
  toggle.addEventListener('click', (event) => {
    event.stopPropagation();
    void persist({ hidden: !process.hidden });
    refresh();
  });
  for (const type of ['click', 'keydown', 'pointerdown']) {
    name.addEventListener(type, (event) => event.stopPropagation());
  }
  name.addEventListener('change', () => {
    const said = name.value.trim();
    const usable = said === '' || validName(said);
    name.setAttribute('aria-invalid', String(!usable));
    name.title = usable ? '' : 'un nombre es una sola palabra, sin espacios, que no sea entrada, display, html ni svg';
    if (!usable) return;
    void persist({ name: said === '' ? null : said }).then(() => refreshPage(pageId));
    refreshPage(pageId);
  });
  void import('./code-editor.ts').then(({ mountCodeEditor }) => {
    // Si el bloque se redibujó mientras cargaba, este montaje ya no es el suyo.
    if (ui.refresh !== refresh) return;
    fallback.remove();
    ui.editor = mountCodeEditor(editor, {
      value: code(),
      readOnly: processHost.readOnly,
      label: `código del proceso, ${process.language}`,
      placeholder: 'display(entrada ?? "hola")',
      // Cambiar el código deja atrás a este proceso y a los que dependen de él.
      onChange: (value) => { ui.draft = value; refreshPage(pageId); },
      onBlur: () => { void persist({}); },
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

  host.append(header, notice, editor, error, output);
  refresh();
  if (ui.frame !== null) dispatchEvent(new Event('vera-sync-executable-frames'));
}

export interface SourceHost extends NotebookHost {
  block: string;
}

/** La fuente a la vista: su nombre, de dónde viene, y un Play que la trae. */
export function renderSource(host: HTMLElement, sourceHost: SourceHost): void {
  const content = sourceHost.blocks.find((block) => block.stableId === sourceHost.block)?.content ?? '';
  const source = readSource(content);
  if (source === null) return;
  notebookPage(sourceHost);
  const pageId = sourceHost.page;
  const id = sourceHost.block;
  const ui = uiOf(id);
  ui.page = pageId;
  const kind = sourceKind(source.origin);

  host.className = 'source-block';
  host.innerHTML = '';
  const name = document.createElement('span');
  name.className = 'parameter-name';
  name.textContent = source.name;
  const origin = document.createElement('span');
  origin.className = 'source-origin';
  origin.textContent = kind === 'archivo' ? `archivo ${decodeURIComponent(source.origin.split('/').at(-1) ?? '')}`
    : kind === 'remota' ? new URL(source.origin).hostname
    : 'sin origen: escribe en su fuente un archivo de Vera o una dirección https';
  origin.title = source.origin;
  const format = document.createElement('span');
  format.className = 'source-format';
  format.textContent = source.format;
  const run = document.createElement('button');
  run.type = 'button';
  run.className = 'process-run';
  const status = document.createElement('span');
  status.className = 'process-status';
  status.setAttribute('role', 'status');
  const error = document.createElement('p');
  error.className = 'process-error';
  error.setAttribute('role', 'alert');

  const refresh = (): void => {
    const notebook = notebookOf(pageId);
    const busy = ui.phase === 'running';
    const state = cellStates(notebook.nodes, notebook.common).get(id);
    const arrived = arrivals.get(id);
    const plan = playPlan(notebook.nodes, id, { upstream: 'require', common: notebook.common });
    // Otro bloque declaró antes ese nombre: esta fuente no entra en la cadena.
    const shadowed = state === undefined;
    status.textContent = shadowed ? `otro bloque ya entrega «${source.name}»`
      : busy ? 'Trayendo…'
      : ui.phase === 'failed' ? 'Falló'
      : arrived !== undefined && state !== 'stale'
        ? `${arrived.summary} · ${arrived.from} · ${arrived.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
      : state === 'stale' ? 'Desactualizado'
      : 'Sin traer';
    host.dataset['state'] = busy || ui.phase === 'failed' ? ui.phase : state ?? 'ready';
    run.textContent = busy ? '■ Detener' : '▶ Traer';
    run.setAttribute('aria-label', busy ? `dejar de traer ${source.name}` : `traer ${source.name}`);
    run.title = !busy && plan.steps.length > 1
      ? `trae esta fuente y ejecuta ${plan.steps.length - 1} que ${plan.steps.length === 2 ? 'depende' : 'dependen'} de ella`
      : '';
    run.disabled = !busy && (shadowed || kind === null);
    error.hidden = ui.phase !== 'failed';
    error.textContent = ui.error ?? '';
  };
  ui.refresh = refresh;

  run.addEventListener('click', (event) => {
    event.stopPropagation();
    if (ui.phase === 'running') {
      const page = pages.get(pageId);
      if (page !== undefined) page.chain += 1;
      finish(id, ui, 'idle', null);
      return;
    }
    play(pageId, id, 'require');
  });
  const row = document.createElement('div');
  row.className = 'source-row';
  row.append(name, origin, format, run, status);
  host.append(row, error);
  refresh();
}
