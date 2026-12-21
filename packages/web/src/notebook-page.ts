// La página como programa: lo que varios procesos comparten.
//
// Un proceso entrega un valor con nombre y otro lo usa; un parámetro es un
// valor que una persona mueve con un control; el espacio común es el bloque
// que dice que esa página es un programa. Aquí está la lectura de esas
// fuentes y la traducción de una página a los nodos que `@vera/core` ordena.
// Quién ejecuta y cuándo vive en browser-process.ts.
//
// Ver specs/reactive-notebook.allium: ThePageHasOneCommonSpace y
// PlayKeepsTheChainCurrent.

import type { NotebookNode } from '@vera/core';

const PARAMETER_OPEN = '```parámetro';
const COMMON_OPEN = '```común';

/** La fuente del espacio común: un bloque que sólo se declara a sí mismo. */
export const COMMON_SPACE_SOURCE = `${COMMON_OPEN}\n\`\`\``;

/** Los nombres que el recinto ya ocupa: nadie más puede entregarlos. */
const RESERVED = new Set(['entrada', 'display', 'html', 'svg', 'tabla', 'self']);

/** Un nombre sirve si el código puede escribirlo tal cual como identificador. */
export function validName(name: string): boolean {
  return /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(name) && !RESERVED.has(name);
}

function fenced(content: string, open: string): string[] | null {
  const lines = content.trim().split(/\r?\n/);
  if (lines[0]?.trim().toLowerCase() !== open || lines.length < 2 || lines.at(-1)?.trim() !== '```') return null;
  return lines.slice(1, -1);
}

export function looksLikeCommonSpace(content: string): boolean {
  return fenced(content, COMMON_OPEN) !== null;
}

export type ParameterControl = 'rango' | 'número' | 'texto' | 'casilla';
const CONTROLS: readonly ParameterControl[] = ['rango', 'número', 'texto', 'casilla'];

export interface Parameter {
  name: string;
  control: ParameterControl;
  /** Tal como está escrito; `parameterValue` lo lee según el control. */
  value: string;
  min: number;
  max: number;
  step: number;
}

const numberOr = (said: string | undefined, fallback: number): number => {
  const read = Number(said);
  return said === undefined || said.trim() === '' || !Number.isFinite(read) ? fallback : read;
};

/** Lee un parámetro: líneas `clave: valor`. Sin un nombre utilizable no lo es. */
export function readParameter(content: string): Parameter | null {
  const body = fenced(content, PARAMETER_OPEN);
  if (body === null) return null;
  const fields = new Map<string, string>();
  for (const line of body) {
    const split = line.indexOf(':');
    if (split < 0) continue;
    fields.set(line.slice(0, split).trim().toLowerCase(), line.slice(split + 1).trim());
  }
  const name = fields.get('nombre') ?? '';
  if (!validName(name)) return null;
  const said = (fields.get('control') ?? '').toLowerCase();
  const control = CONTROLS.find((known) => known === said) ?? 'número';
  const step = numberOr(fields.get('paso'), 1);
  return {
    name,
    control,
    value: fields.get('valor') ?? '',
    min: numberOr(fields.get('mín'), 0),
    max: numberOr(fields.get('máx'), 100),
    step: step > 0 ? step : 1,
  };
}

export function looksLikeParameter(content: string): boolean {
  return readParameter(content) !== null;
}

/** La plantilla completa. Un control sin límites no escribe límites. */
export function writeParameter(parameter: Parameter): string {
  const bounded = parameter.control === 'rango' || parameter.control === 'número';
  return [
    PARAMETER_OPEN,
    `nombre: ${parameter.name}`,
    `control: ${parameter.control}`,
    `valor: ${parameter.value}`,
    ...(bounded ? [`mín: ${parameter.min}`, `máx: ${parameter.max}`, `paso: ${parameter.step}`] : []),
    '```',
  ].join('\n');
}

/** El valor que reciben los procesos: número, texto o sí/no según el control. */
export function parameterValue(parameter: Parameter): number | string | boolean {
  if (parameter.control === 'texto') return parameter.value;
  if (parameter.control === 'casilla') return ['sí', 'si', 'true', '1'].includes(parameter.value.toLowerCase());
  const read = numberOr(parameter.value, parameter.min);
  return parameter.control === 'rango' ? Math.min(parameter.max, Math.max(parameter.min, read)) : read;
}

/**
 * De los nombres que la página ofrece, cuáles escribe este código.
 *
 * ponytail: busca la palabra, no analiza el programa. Un nombre dentro de un
 * texto o de un comentario cuenta como usado; el costo es una dependencia de
 * más, nunca una de menos. Un analizador de verdad si eso llega a estorbar.
 */
export function usedNames(code: string, offered: Iterable<string>): string[] {
  const used: string[] = [];
  for (const name of offered) {
    const escaped = name.replace(/[$]/g, '\\$');
    if (new RegExp(`(?<![\\p{L}\\p{N}_$.])${escaped}(?![\\p{L}\\p{N}_$])`, 'u').test(code)) used.push(name);
  }
  return used;
}

/** El nombre interno con que un proceso entrega su valor a quien lo declara como entrada. */
export const outputOf = (block: string): string => `#${block}`;

/** Un proceso de navegador, tal como la página lo ve. */
export interface PageProcess {
  id: string;
  /** El nombre con que entrega lo que devuelve, si lo declara. */
  name: string | null;
  code: string;
  /** El bloque declarado como entrada. */
  input: string | null;
}

/**
 * Traduce los procesos de una página a los nodos que `@vera/core` ordena.
 *
 * `plainInputs` son los bloques corrientes que pueden servir de entrada: su
 * texto está siempre disponible, así que no crean dependencia. Una entrada que
 * no es ni un bloque corriente ni un proceso de navegador queda como un nombre
 * que nadie entrega, y el proceso sin entrada.
 */
export function processNodes(
  processes: readonly PageProcess[],
  parameters: ReadonlySet<string>,
  plainInputs: ReadonlySet<string>,
  facts: (id: string) => { hasOutput: boolean; stale: boolean },
  /** Nombres que entrega otro bloque de la página que no es un proceso: una fuente. */
  others: ReadonlySet<string> = new Set(),
): NotebookNode[] {
  const named = processes.flatMap((process) => (process.name === null ? [] : [process.name]));
  return processes.map((process) => {
    const offered = new Set([...parameters, ...named, ...others]);
    if (process.name !== null) offered.delete(process.name);
    const uses = usedNames(process.code, offered);
    if (process.input !== null && !plainInputs.has(process.input)) uses.push(outputOf(process.input));
    return {
      id: process.id,
      provides: [outputOf(process.id), ...(process.name === null ? [] : [process.name])],
      uses,
      spends: false,
      ...facts(process.id),
    };
  });
}

export interface ParameterHost {
  content: string;
  readOnly: boolean;
  /** El control se movió: el valor aún no está guardado. */
  onInput: (name: string, value: number | string | boolean) => void;
  /** El gesto terminó: la fuente nueva del bloque. */
  save: (content: string) => Promise<boolean>;
}

/** El control de un parámetro: su nombre, el control y el valor que entrega. */
export function renderParameter(host: HTMLElement, parameterHost: ParameterHost): void {
  const parameter = readParameter(parameterHost.content);
  if (parameter === null) return;
  host.className = 'parameter-block';
  host.innerHTML = '';
  const label = document.createElement('label');
  const name = document.createElement('span');
  name.className = 'parameter-name';
  name.textContent = parameter.name;
  const control = document.createElement('input');
  const shown = document.createElement('output');
  const numeric = parameter.control === 'rango' || parameter.control === 'número';
  control.type = { rango: 'range', número: 'number', texto: 'text', casilla: 'checkbox' }[parameter.control];
  if (numeric) {
    control.min = String(parameter.min);
    control.max = String(parameter.max);
    control.step = String(parameter.step);
  }
  const start = parameterValue(parameter);
  if (typeof start === 'boolean') control.checked = start;
  else control.value = String(start);
  control.disabled = parameterHost.readOnly;
  const current = (): Parameter => ({
    ...parameter,
    value: parameter.control === 'casilla' ? (control.checked ? 'sí' : 'no') : control.value,
  });
  const show = (): void => {
    const value = parameterValue(current());
    shown.textContent = typeof value === 'boolean' ? (value ? 'sí' : 'no') : parameter.control === 'texto' ? '' : String(value);
  };
  show();
  // Mover el control ya cambia el valor; soltarlo lo guarda en la fuente.
  control.addEventListener('input', () => {
    show();
    parameterHost.onInput(parameter.name, parameterValue(current()));
  });
  control.addEventListener('change', () => { void parameterHost.save(writeParameter(current())); });
  for (const type of ['click', 'keydown', 'pointerdown']) {
    control.addEventListener(type, (event) => event.stopPropagation());
  }
  label.append(name, control, shown);
  host.append(label);
}

/** El espacio común plegado: dice que la página es un programa y qué declara. */
export function renderCommonSpace(host: HTMLElement, parameters: number, sources: number, named: number): void {
  host.className = 'common-space';
  const count = (many: number, one: string, more: string): string => `${many} ${many === 1 ? one : more}`;
  host.textContent = `Espacio común · ${count(parameters, 'parámetro', 'parámetros')} · ${
    count(sources, 'fuente', 'fuentes')} · ${
    count(named, 'valor con nombre', 'valores con nombre')}`;
}
