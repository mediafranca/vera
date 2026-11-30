// Lo dibujado a mano: cómo se escribe en un bloque y cómo se vuelve una figura.
//
// Ver specs/hand-drawing.allium. Un dibujo es un bloque cuyo texto son sus
// trazos, dentro de una valla que dice `dibujo`. No hay archivo aparte ni tabla
// aparte: así hereda gratis la historia del bloque, el deshacer, la proyección a
// Markdown y la autoría, que es todo lo que Vera ya sabe hacer con un bloque.
//
// ## El formato
//
// Un trazo por renglón. El primer punto va entero —`x,y,presión`, con la presión
// de 0 a 100— y los demás van respecto del anterior: `dx,dy`, y `,±dp` sólo
// cuando la presión cambia. Los deltas son números de una o dos cifras porque la
// mano se mueve poco entre muestra y muestra, y de ahí sale casi todo el ahorro.
//
//     ```dibujo
//     120,340,62 3,2 4,1,+8 5,0 6,-1
//     -20,15,45 2,2 3,1
//     ```
//
// Se puede leer mirándolo, y añadir un trazo es una línea de diferencia en git.
// Las dos cosas se decidieron midiendo: ver @invariant TheEncodingIsCheapAndStillATextFile.
//
// ## Lo que no lleva
//
// Ni color literal ni grosor. Un trazo puede nombrar el rol semántico de su
// tinta; el tema resuelve ese rol en claro y oscuro. El grosor sale de la
// presión. Los dibujos anteriores, sin rol, siguen usando el texto de la página.

/** Un punto por donde pasó la mano, con la fuerza que llevaba. */
export interface Point {
  x: number;
  y: number;
  /** Entre 0 y 1, tal como la informa el aparato. */
  pressure: number;
}

/** Las tintas que el sistema de diseño sabe resolver en cualquier tema. */
export type DrawingInk =
  | 'foreground'
  | 'subdued'
  | 'accent'
  | 'central'
  | 'incoming'
  | 'outgoing'
  | 'warm';

export const DRAWING_INKS: readonly DrawingInk[] = [
  'foreground', 'subdued', 'accent', 'central', 'incoming', 'outgoing', 'warm',
];

/** El recorrido entre apoyar y levantar. */
export type Stroke = Point[] & { ink?: DrawingInk };

export const inkOf = (stroke: Stroke): DrawingInk => stroke.ink ?? 'foreground';

export interface Extents {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** La valla que dice que un bloque es un dibujo. */
export const DRAWING_FENCE = /^\s*```+\s*dibujo\s*$/i;

/** ¿Este bloque es un dibujo? Lo dice su primera línea. */
export function looksLikeDrawing(content: string): boolean {
  return DRAWING_FENCE.test(content.split('\n')[0] ?? '');
}

/*
 * La presión, guardada en centésimas.
 *
 * Un entero de 0 a 100 y no un decimal: la diferencia entre 0.62 y 0.623 no la
 * ve nadie, y escribir tres cifras de más por punto son ocho kilobytes de más
 * por dibujo en un registro que sólo sabe añadir.
 */
const centi = (pressure: number): number =>
  Math.max(0, Math.min(100, Math.round(pressure * 100)));

/**
 * Escribe los trazos como el texto de un bloque, valla incluida.
 *
 * Sin trazos no hay dibujo y no hay bloque: mirar el lienzo y salir no escribe
 * nada. @invariant AnEmptyCanvasWritesNothing.
 */
export function writeDrawing(strokes: readonly Stroke[]): string {
  const lines: string[] = [];
  for (const stroke of strokes) {
    if (stroke.length === 0) continue;
    const pieces: string[] = [];
    let px = 0;
    let py = 0;
    let pp = -1;
    stroke.forEach((point, index) => {
      const x = Math.round(point.x);
      const y = Math.round(point.y);
      const p = centi(point.pressure);
      if (index === 0) {
        pieces.push(`${x},${y},${p}`);
      } else {
        const dp = p === pp ? '' : `,${p - pp >= 0 ? '+' : ''}${p - pp}`;
        pieces.push(`${x - px},${y - py}${dp}`);
      }
      px = x;
      py = y;
      pp = p;
    });
    const ink = inkOf(stroke);
    lines.push(`${ink === 'foreground' ? '' : `@${ink} `}${pieces.join(' ')}`);
  }
  if (lines.length === 0) return '';
  return `\`\`\`dibujo\n${lines.join('\n')}\n\`\`\``;
}

/**
 * Lee los trazos de un bloque.
 *
 * Tolerante a propósito: lo que no se entienda se salta, y si no queda nada se
 * devuelve una lista vacía para que quien llame lo presente como el bloque de
 * código que es. @invariant WhatCannotBeReadAsADrawingIsReadAsText — un dibujo
 * roto no se arregla solo ni se vacía: se ve lo que hay.
 */
export function readDrawing(content: string): Stroke[] {
  const lines = content.split('\n');
  if (!DRAWING_FENCE.test(lines[0] ?? '')) return [];
  const strokes: Stroke[] = [];
  for (const line of lines.slice(1)) {
    if (/^\s*```/.test(line)) break;
    const words = line.trim().split(/\s+/).filter((one) => one !== '');
    if (words.length === 0) continue;
    const stroke: Stroke = [];
    const declaredInk = words[0]?.startsWith('@') ? words.shift()?.slice(1) : undefined;
    if (declaredInk !== undefined && DRAWING_INKS.includes(declaredInk as DrawingInk)) {
      const ink = declaredInk as DrawingInk;
      if (ink !== 'foreground') stroke.ink = ink;
    }
    let x = 0;
    let y = 0;
    let p = 50;
    for (const word of words) {
      const parts = word.split(',');
      const numbers = parts.map((one) => Number(one));
      if (numbers.some((one) => !Number.isFinite(one))) continue;
      if (stroke.length === 0) {
        if (numbers.length < 3) continue;
        x = numbers[0] ?? 0;
        y = numbers[1] ?? 0;
        p = numbers[2] ?? 50;
      } else {
        if (numbers.length < 2) continue;
        x += numbers[0] ?? 0;
        y += numbers[1] ?? 0;
        // El tercero de un punto relativo es el cambio de presión, y viene con
        // signo. Sin él, la presión es la que traía.
        if (numbers.length > 2) p += numbers[2] ?? 0;
      }
      stroke.push({ x, y, pressure: Math.max(0, Math.min(100, p)) / 100 });
    }
    if (stroke.length > 0) strokes.push(stroke);
  }
  return strokes;
}

/**
 * El recuadro que ocupa lo dibujado, no el lienzo en que se dibujó.
 *
 * Es lo que decide de qué tamaño se ve: en una tableta se dibuja sobre toda la
 * pantalla y casi siempre se usa un trozo. Se le suma el grosor que el trazo
 * pueda alcanzar, o el borde de lo dibujado quedaría cortado por la mitad.
 */
export function extentsOf(strokes: readonly Stroke[], grow = 0): Extents {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const stroke of strokes) {
    for (const point of stroke) {
      if (point.x < left) left = point.x;
      if (point.y < top) top = point.y;
      if (point.x > right) right = point.x;
      if (point.y > bottom) bottom = point.y;
    }
  }
  if (left === Infinity) return { left: 0, top: 0, width: 0, height: 0 };
  return {
    left: left - grow,
    top: top - grow,
    width: right - left + grow * 2,
    height: bottom - top + grow * 2,
  };
}

export interface Nib {
  /** Lo más fino que puede ponerse el trazo, en unidades del dibujo. */
  least: number;
  /** Y lo más grueso, apretando del todo. */
  most: number;
}

export const NIB: Nib = { least: 0.25, most: 8 };

export const widthAt = (pressure: number, nib: Nib = NIB): number =>
  nib.least + (nib.most - nib.least) * Math.max(0, Math.min(1, pressure));

export interface Segment {
  from: Point;
  to: Point;
  width: number;
}

/**
 * Los segmentos que recorren el eje de un trazo.
 *
 * Cada tramo toma el promedio de la presión de sus extremos. La presión sigue
 * perteneciendo a los puntos guardados; esto es sólo su proyección visible.
 */
export function segmentsOf(stroke: Stroke, nib: Nib = NIB): Segment[] {
  const segments: Segment[] = [];
  for (let index = 1; index < stroke.length; index += 1) {
    const from = stroke[index - 1]!;
    const to = stroke[index]!;
    if (from.x === to.x && from.y === to.y) continue;
    segments.push({
      from,
      to,
      width: widthAt((from.pressure + to.pressure) / 2, nib),
    });
  }
  return segments;
}

/** Dos decimales bastan: más cifras son bytes que nadie ve. */
function round(value: number): string {
  return String(Math.round(value * 100) / 100);
}

export interface DrawnSvg {
  svg: string;
  extents: Extents;
}

/**
 * El dibujo entero, como una figura que se puede poner en la página.
 *
 * Sin fondo y con tintas semánticas: el tema vigente resuelve cada rol. Un trazo
 * histórico sin rol usa `currentColor`.
 *
 * El `viewBox` es el recuadro de los trazos más un margen, así que la figura
 * viene ya encuadrada en lo dibujado y no en el lienzo donde se dibujó.
 * @invariant WhatIsShownIsEverythingThatWasDrawn.
 */
export function drawingSvg(
  strokes: readonly Stroke[],
  options: { margin?: number; nib?: Nib } = {},
): DrawnSvg | null {
  if (strokes.length === 0) return null;
  const nib = options.nib ?? NIB;
  const margin = options.margin ?? 8;
  const extents = extentsOf(strokes, nib.most / 2 + margin);
  if (extents.width <= 0 || extents.height <= 0) return null;

  /*
   * La figura sigue el eje que se guardó, no una silueta triangulada a ambos
   * lados. SVG no admite variar el grosor dentro de un solo path, por lo que
   * agrupamos en un path todos los segmentos que comparten ancho. El número de
   * nodos queda acotado por los niveles de presión, no por los puntos.
   */
  const byInkAndWidth = new Map<string, { ink: DrawingInk; width: string; pieces: string[] }>();
  const dots: string[] = [];
  const inkCss = (ink: DrawingInk): string => {
    const token: Record<DrawingInk, string> = {
      foreground: 'currentColor',
      subdued: 'var(--text-dim, currentColor)',
      accent: 'var(--accent, currentColor)',
      central: 'var(--node-central, currentColor)',
      incoming: 'var(--link-in, currentColor)',
      outgoing: 'var(--link-out, currentColor)',
      warm: 'var(--warm, currentColor)',
    };
    return token[ink];
  };
  for (const stroke of strokes) {
    const ink = inkOf(stroke);
    const colour = inkCss(ink);
    if (stroke.length === 1) {
      const point = stroke[0]!;
      dots.push(`<circle cx="${round(point.x)}" cy="${round(point.y)}" r="${round(widthAt(point.pressure, nib) / 2)}" fill="${colour}"/>`);
      continue;
    }
    for (const segment of segmentsOf(stroke, nib)) {
      const width = round(segment.width);
      const key = `${ink}:${width}`;
      const group = byInkAndWidth.get(key) ?? { ink, width, pieces: [] };
      group.pieces.push(
        `M ${round(segment.from.x)} ${round(segment.from.y)} L ${round(segment.to.x)} ${round(segment.to.y)}`,
      );
      byInkAndWidth.set(key, group);
    }
  }
  const paths = [...byInkAndWidth.values()]
    .map(({ ink, width, pieces }) => `<path d="${pieces.join(' ')}" stroke="${inkCss(ink)}" stroke-width="${width}"/>`)
    .join('');

  const box = `${round(extents.left)} ${round(extents.top)} ${round(extents.width)} ${round(extents.height)}`;
  return {
    extents,
    svg:
      `<svg class="drawing" viewBox="${box}" width="${round(extents.width)}" ` +
      `height="${round(extents.height)}" fill="currentColor" stroke="currentColor" ` +
      `stroke-linecap="round" stroke-linejoin="round" role="img" ` +
      `aria-label="dibujo a mano" focusable="false">${paths}${dots.join('')}</svg>`,
  };
}
