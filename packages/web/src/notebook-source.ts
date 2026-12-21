// La fuente de datos: un dato que entra a la página por Vera y tiene nombre.
//
// Un archivo guardado en Vera o una dirección de un servidor que el corpus
// autorizó se declara en el espacio común y los procesos lo piden por su
// nombre. El recinto donde corre un proceso no tiene red: el dato lo trae
// Vera, al ejecutar y nunca al abrir la página, y cruza como JSON.
//
// Aquí está la lectura de esa fuente y la de sus formatos. Quién la trae y
// cuándo vive en browser-process.ts.
//
// Ver specs/reactive-notebook.allium: DataEntersThroughVera.

import { validName } from './notebook-page.ts';

const SOURCE_OPEN = '```fuente';

export type SourceFormat = 'csv' | 'tsv' | 'json' | 'texto';
const FORMATS: readonly SourceFormat[] = ['csv', 'tsv', 'json', 'texto'];

export interface DataSource {
  name: string;
  /** Un archivo de Vera (`../assets/…`) o una dirección `https://…`. Vacío: aún sin declarar. */
  origin: string;
  format: SourceFormat;
}

/** De dónde viene: de Vera, de fuera, o de ninguna parte que se pueda traer. */
export function sourceKind(origin: string): 'archivo' | 'remota' | null {
  if (/^\.\.\/assets\/[^\s]+$/.test(origin)) return 'archivo';
  try {
    const url = new URL(origin);
    return url.protocol === 'https:' && url.username === '' && url.password === '' ? 'remota' : null;
  } catch {
    return null;
  }
}

/** El formato que el nombre del archivo o de la ruta deja suponer. */
export function formatOf(origin: string): SourceFormat {
  const path = origin.split(/[?#]/)[0] ?? '';
  const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  return extension === 'csv' ? 'csv' : extension === 'tsv' ? 'tsv' : extension === 'txt' || extension === 'md' ? 'texto' : 'json';
}

export function readSource(content: string): DataSource | null {
  const lines = content.trim().split(/\r?\n/);
  if (lines[0]?.trim().toLowerCase() !== SOURCE_OPEN || lines.length < 2 || lines.at(-1)?.trim() !== '```') return null;
  const fields = new Map<string, string>();
  for (const line of lines.slice(1, -1)) {
    const split = line.indexOf(':');
    if (split > 0) fields.set(line.slice(0, split).trim().toLowerCase(), line.slice(split + 1).trim());
  }
  const name = fields.get('nombre') ?? '';
  if (!validName(name)) return null;
  const origin = fields.get('origen') ?? '';
  const said = fields.get('formato')?.toLowerCase() as SourceFormat | undefined;
  return { name, origin, format: said !== undefined && FORMATS.includes(said) ? said : formatOf(origin) };
}

export function looksLikeSource(content: string): boolean {
  return readSource(content) !== null;
}

export function writeSource(source: DataSource): string {
  return [SOURCE_OPEN, `nombre: ${source.name}`, `origen: ${source.origin}`, `formato: ${source.format}`, '```'].join('\n');
}

/** El primer archivo adjunto o la primera dirección https que haya en lo escrito. */
export function originIn(written: string): { origin: string; rest: string } | null {
  const attached = /!?\[[^\]]*\]\((\.\.\/assets\/[^)\s]+)\)/.exec(written);
  const remote = /https:\/\/[^\s)<>"']+/.exec(written);
  const found = attached !== null ? { whole: attached[0], origin: attached[1]! }
    : remote !== null ? { whole: remote[0], origin: remote[0] }
    : null;
  if (found === null) return null;
  return { origin: found.origin, rest: written.replace(found.whole, ' ').trim() };
}

/** Un nombre de variable a partir del nombre de un archivo o de un servidor. */
export function nameFrom(origin: string): string {
  const last = sourceKind(origin) === 'remota'
    ? new URL(origin).hostname.split('.').at(-2) ?? ''
    : decodeURIComponent(origin.split('/').at(-1) ?? '').replace(/\.[a-z0-9]+$/i, '');
  const clean = last.normalize('NFD').replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '');
  const name = /^\p{N}/u.test(clean) ? `d_${clean}` : clean;
  return validName(name) ? name : 'datos';
}

/** Un número escrito como número: sin ceros a la izquierda que hagan de código. */
const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i;

/**
 * Lee CSV o TSV: campos entre comillas, comillas dobladas y saltos de línea
 * dentro de un campo. La primera fila nombra las columnas y cada fila
 * siguiente es un objeto. Lo que se escribe como número llega como número.
 */
export function parseDelimited(text: string, delimiter: ',' | '\t'): Record<string, string | number>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const source = text.replace(/^\uFEFF/, '');
  for (let at = 0; at < source.length; at += 1) {
    const char = source[at]!;
    if (quoted) {
      if (char !== '"') field += char;
      else if (source[at + 1] === '"') { field += '"'; at += 1; }
      else quoted = false;
    } else if (char === '"' && field === '') quoted = true;
    else if (char === delimiter) { row.push(field); field = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[at + 1] === '\n') at += 1;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += char;
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  const [header, ...body] = rows.filter((one) => one.length > 1 || one[0]?.trim() !== '');
  if (header === undefined) return [];
  const columns = header.map((column, at) => column.trim() || `columna${at + 1}`);
  return body.map((cells) => Object.fromEntries(columns.map((column, at) => {
    const cell = (cells[at] ?? '').trim();
    return [column, NUMBER.test(cell) ? Number(cell) : cells[at] ?? ''];
  })));
}

/** Lo que el proceso recibe: filas, el valor JSON, o el texto tal cual. */
export function parseSource(text: string, format: SourceFormat): unknown {
  if (format === 'csv') return parseDelimited(text, ',');
  if (format === 'tsv') return parseDelimited(text, '\t');
  if (format === 'json') return JSON.parse(text) as unknown;
  return text;
}

/** Cuánto llegó, dicho para quien mira el bloque. */
export function describeValue(value: unknown): string {
  if (Array.isArray(value)) {
    const first = value[0] as unknown;
    const columns = first !== null && typeof first === 'object' && !Array.isArray(first) ? Object.keys(first).length : 0;
    return `${value.length} ${value.length === 1 ? 'fila' : 'filas'}${columns > 0 ? ` · ${columns} ${columns === 1 ? 'columna' : 'columnas'}` : ''}`;
  }
  if (typeof value === 'string') return `${value.length} caracteres`;
  if (value !== null && typeof value === 'object') return `${Object.keys(value).length} claves`;
  return String(value);
}
