import * as d3 from 'd3';
import { renderMarkdown } from '@vera/core';
import type { EmbeddedMapCamera, EmbeddedMapPlanarCamera } from '@vera/core';
import type { GraphData, GraphLink, GraphNode } from './types.ts';
import type { ThreadSettings } from './render.ts';

type Side = -1 | 0 | 1;

const held = new Map<string, { x: number; y: number }>();
const openRelations = new Set<string>();
let focusedRelation: string | null = null;
let shownViewport: EmbeddedMapPlanarCamera | null = null;
let activeCentreListener: EventListener | null = null;
let activeInspectorObserver: ResizeObserver | null = null;
const relationOffsets = new Map<string, { x: number; y: number }>();
const pendingRelations = new Set<string>();
let inspectorFrame: { key: string; left: number; top: number; width: number; height: number } | null = null;

/** Una conectiva pendiente bloquea la pareja entera, cualquiera sea su sentido. */
export function d4RelationPairKey(source: string, target: string): string {
  return [source, target].sort((a, b) => a.localeCompare(b)).join('\u0000');
}

/** Suelta el control global de cámara cuando otra proyección ocupa el mapa. */
export function cleanupGraphD4(): void {
  activeInspectorObserver?.disconnect();
  activeInspectorObserver = null;
  if (activeCentreListener !== null) {
    document.removeEventListener('constel:center', activeCentreListener);
    activeCentreListener = null;
  }
}

/** Texto legible para el SVG: conserva lo que Markdown dice, no su sintaxis. */
function d4PlainText(markdown: string): string {
  const template = document.createElement('template');
  template.innerHTML = renderMarkdown(markdown);
  return (template.content.textContent ?? markdown).replace(/\s+/gu, ' ').trim();
}

/** Envuelve sin medir una segunda caja HTML que WebKit pueda componer aparte. */
export function wrapD4Text(text: string, columns = 52): string[] {
  const words = text.trim().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line === '' ? word : `${line} ${word}`;
    if (line !== '' && candidate.length > columns) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  lines.push(line);
  return lines;
}

/** La cámara D4 que «Copiar incrustación» puede preservar. */
export function graphD4Camera(): EmbeddedMapPlanarCamera | null {
  return shownViewport === null ? null : { ...shownViewport };
}

interface RelationActions {
  types?: readonly string[];
  editBlock?: (block: string, content: string) => Promise<boolean>;
  createBlock?: (
    crossing: string,
    page: string,
    parent: string | null,
    position: number,
    content?: string,
  ) => Promise<boolean>;
  createRelation?: (fromPage: string, toPage: string, content: string, term?: string) => Promise<string | null>;
  setType?: (crossing: string, content: string, term?: string) => Promise<boolean>;
  refresh?: () => Promise<void>;
}

interface RelationCardPosition extends D4LayoutRect {
  link: GraphLink;
  source: GraphNode;
  dense: boolean;
}

/** La conectiva es una sola entidad aunque el mapa la alcance desde el otro extremo. */
function crossingBetween(data: GraphData, source: string, target: string): GraphLink | undefined {
  return data.links.find((candidate) => {
    if (candidate.crossing === undefined) return false;
    const from = endpoint(candidate.source);
    const to = endpoint(candidate.target);
    return (from === source && to === target) || (from === target && to === source);
  });
}

export interface D4LayoutRect {
  id: string;
  x: number;
  y: number;
  anchorX: number;
  anchorY: number;
  /** Posición deliberada; el ancla puede seguir siendo el cable real. */
  homeX?: number;
  homeY?: number;
  width: number;
  height: number;
  fixed: boolean;
}

/**
 * Separa en coordenadas de mundo páginas y conectivas.
 *
 * Las páginas llegan fijas después del empaquetado exacto por grado. Las
 * tarjetas ceden por la traslación mínima, vuelven suavemente al punto medio de
 * su cable y terminan con una pasada sin atracción. Ordenar por identidad hace
 * que entradas iguales produzcan exactamente la misma disposición.
 */
export function layoutD4Rectangles(
  rectangles: D4LayoutRect[],
  gap = 44,
  passes = 72,
): void {
  const ordered = [...rectangles].sort((a, b) => a.id.localeCompare(b.id));
  const separate = (): boolean => {
    let moved = false;
    for (let left = 0; left < ordered.length; left += 1) {
      const a = ordered[left]!;
      for (let right = left + 1; right < ordered.length; right += 1) {
        const b = ordered[right]!;
        if (a.fixed && b.fixed) continue;
        const overlapX = (a.width + b.width) / 2 + gap - Math.abs(b.x - a.x);
        const overlapY = (a.height + b.height) / 2 + gap - Math.abs(b.y - a.y);
        if (overlapX <= 0 || overlapY <= 0) continue;
        const horizontal = overlapX < overlapY || (overlapX === overlapY && a.id < b.id);
        const overlap = (horizontal ? overlapX : overlapY) + 0.5;
        const delta = horizontal ? b.x - a.x : b.y - a.y;
        const sign = delta === 0 ? (a.id < b.id ? 1 : -1) : Math.sign(delta);
        const movable = Number(!a.fixed) + Number(!b.fixed);
        const aShare = a.fixed ? 0 : overlap / movable;
        const bShare = b.fixed ? 0 : overlap / movable;
        if (horizontal) {
          a.x -= sign * aShare;
          b.x += sign * bShare;
        } else {
          a.y -= sign * aShare;
          b.y += sign * bShare;
        }
        moved = true;
      }
    }
    return moved;
  };

  for (let pass = 0; pass < passes; pass += 1) {
    const moved = separate();
    for (const rectangle of ordered) {
      if (rectangle.fixed) continue;
      rectangle.x += ((rectangle.homeX ?? rectangle.anchorX) - rectangle.x) * 0.045;
      rectangle.y += ((rectangle.homeY ?? rectangle.anchorY) - rectangle.y) * 0.045;
    }
    if (!moved && pass > 5) break;
  }
  // La atracción final puede reintroducir una fracción de solape. Esta salida
  // sólo separa y converge en un número finito de pasos.
  for (let pass = 0; pass < Math.max(144, ordered.length * ordered.length * 4) && separate(); pass += 1) { /* finite */ }
}

function endpoint(value: string | GraphNode): string {
  return typeof value === 'string' ? value : value.id;
}

function sentences(node: GraphNode): { block: string; text: string; gloss: boolean }[] {
  const result: { block: string; text: string; gloss: boolean }[] = [];
  for (const line of node.lines ?? []) {
    const pieces = line.content.split(/(?<=[.!?;:])\s+/u).filter(Boolean);
    for (const text of pieces) result.push({ block: line.block, text, gloss: false });
    if (line.gloss?.trim()) result.push({ block: line.block, text: line.gloss.trim(), gloss: true });
  }
  return result.length > 0 ? result : [{ block: '', text: node.name, gloss: false }];
}

function projectedSentences(
  node: GraphNode,
  data: GraphData,
): { shown: { block: string; text: string; gloss: boolean }[]; hidden: number } {
  const all = sentences(node);
  const relevant: typeof all = [];
  const seen = new Set<string>();
  for (const link of data.links) {
    if (endpoint(link.source) !== node.id || link.block == null || link.kind === 'crossing') continue;
    const candidates = all.filter((line) =>
      line.block === link.block &&
      (link.kind !== 'gloss' || line.gloss) &&
      (link.targetTitle === undefined || line.text.toLocaleLowerCase().includes(link.targetTitle.toLocaleLowerCase())),
    );
    const chosen = candidates.length > 0
      ? candidates
      : all.filter((line) => line.block === link.block && (link.kind !== 'gloss' || line.gloss));
    for (const line of chosen) {
      const key = `${line.block}\u0000${line.gloss ? 'g' : 'b'}\u0000${line.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      relevant.push(line);
    }
  }
  return { shown: relevant, hidden: Math.max(0, all.length - relevant.length) };
}

const foldedLineHeight = 11;
const branchHitWidth = 44;
const nodeGap = 14;

export interface D4OrderingEdge {
  source: string;
  target: string;
}

export interface D4ColumnBox {
  id: string;
  width: number;
  height: number;
}

export interface D4AutolayoutSpring {
  source: string;
  target: string;
  length: number;
  strength?: number;
}

/**
 * Relaja páginas y conectivas como un solo sistema de cuerpos rectangulares.
 *
 * Los resortes expresan la topología, no una grilla. En cada iteración se
 * aplica primero la tensión y luego la separación exacta de los cuerpos; la
 * última fase sólo separa, por lo que una atracción tardía no puede volver a
 * introducir el solape que acaba de resolver. El orden por identidad hace que
 * el resultado sea reproducible sin dejar una simulación viva tras el dibujo.
 */
export function layoutD4Autograph(
  rectangles: D4LayoutRect[],
  springs: readonly D4AutolayoutSpring[],
  gap = 44,
  passes = 240,
): void {
  const ordered = [...rectangles].sort((a, b) => a.id.localeCompare(b.id));
  const byId = new Map(ordered.map((rectangle) => [rectangle.id, rectangle]));
  const orderedSprings = [...springs].sort((a, b) =>
    a.source.localeCompare(b.source) || a.target.localeCompare(b.target));

  const separate = (): boolean => {
    let moved = false;
    for (let left = 0; left < ordered.length; left += 1) {
      const a = ordered[left]!;
      for (let right = left + 1; right < ordered.length; right += 1) {
        const b = ordered[right]!;
        if (a.fixed && b.fixed) continue;
        const overlapX = (a.width + b.width) / 2 + gap - Math.abs(b.x - a.x);
        const overlapY = (a.height + b.height) / 2 + gap - Math.abs(b.y - a.y);
        if (overlapX <= 0 || overlapY <= 0) continue;
        const horizontal = overlapX < overlapY || (overlapX === overlapY && a.id < b.id);
        const overlap = (horizontal ? overlapX : overlapY) + 0.5;
        const delta = horizontal ? b.x - a.x : b.y - a.y;
        const sign = delta === 0 ? (a.id < b.id ? 1 : -1) : Math.sign(delta);
        const movable = Number(!a.fixed) + Number(!b.fixed);
        const aShare = a.fixed ? 0 : overlap / movable;
        const bShare = b.fixed ? 0 : overlap / movable;
        if (horizontal) {
          a.x -= sign * aShare;
          b.x += sign * bShare;
        } else {
          a.y -= sign * aShare;
          b.y += sign * bShare;
        }
        moved = true;
      }
    }
    return moved;
  };

  for (let pass = 0; pass < passes; pass += 1) {
    const cooling = 1 - pass / passes;
    for (const spring of orderedSprings) {
      const source = byId.get(spring.source);
      const target = byId.get(spring.target);
      if (source === undefined || target === undefined) continue;
      const dx = target.x - source.x;
      const dy = target.y - source.y;
      const distance = Math.max(1, Math.hypot(dx, dy));
      const force = (distance - spring.length) * (spring.strength ?? 0.035) * (0.35 + cooling * 0.65);
      const movable = Number(!source.fixed) + Number(!target.fixed);
      if (movable === 0) continue;
      const moveX = dx / distance * force;
      const moveY = dy / distance * force;
      if (!source.fixed) {
        source.x += moveX / movable;
        source.y += moveY / movable;
      }
      if (!target.fixed) {
        target.x -= moveX / movable;
        target.y -= moveY / movable;
      }
    }
    for (const rectangle of ordered) {
      if (rectangle.fixed) continue;
      rectangle.x += ((rectangle.homeX ?? rectangle.anchorX) - rectangle.x) * 0.006;
      rectangle.y += ((rectangle.homeY ?? rectangle.anchorY) - rectangle.y) * 0.006;
    }
    separate();
  }
  for (let pass = 0; pass < Math.max(192, ordered.length * ordered.length * 6) && separate(); pass += 1) { /* finite */ }
}

/**
 * Siembra capas topológicas en abanicos radiales. Las capas y los lados sólo
 * dan una posición inicial legible: no sobreviven como columnas ni restringen
 * la relajación posterior.
 */
export function seedD4RadialPages(
  input: ReadonlyMap<number, readonly D4ColumnBox[]>,
  options: { centreX: number; centreY: number; radius: number },
): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  for (const [column, nodes] of [...input].sort(([a], [b]) => a - b)) {
    if (column === 0) {
      nodes.forEach((node, index) => positions.set(node.id, {
        x: options.centreX,
        y: options.centreY + index * (node.height + nodeGap),
      }));
      continue;
    }
    const direction = column < 0 ? -1 : 1;
    let offset = 0;
    let shell = 0;
    while (offset < nodes.length) {
      const capacity = 6 + shell * 4;
      const group = nodes.slice(offset, offset + capacity);
      const radius = options.radius * Math.abs(column) + shell * options.radius * 0.72;
      const centreAngle = direction < 0 ? Math.PI : 0;
      const span = Math.min(Math.PI * 0.78, Math.max(0, (group.length - 1) * 0.24));
      group.forEach((node, index) => {
        const angle = group.length === 1
          ? centreAngle
          : centreAngle - span / 2 + span * index / (group.length - 1);
        positions.set(node.id, {
          x: options.centreX + Math.cos(angle) * radius,
          y: options.centreY + Math.sin(angle) * radius * 0.78,
        });
      });
      offset += group.length;
      shell += 1;
    }
  }
  return positions;
}

/** Identidad declarada de una conexión, independiente de cualquier layout. */
function d4ConnectionIdentity(link: GraphLink): string {
  return link.crossing ?? link.block ?? [
    link.kind ?? 'reference',
    link.targetTitle ?? '',
    link.label ?? '',
    endpoint(link.source),
    endpoint(link.target),
  ].join('\u0000');
}

/**
 * Ranking estable de las páginas que llegan al foco.
 *
 * La versión anterior consultaba `held.y` antes de ordenar las columnas: la
 * posición provisional decidía el puerto y el puerto pretendía decidir la
 * posición. La identidad de la conexión rompe ese círculo. Cuando una página
 * aporta más de una conexión, la menor identidad canónica la representa; los
 * empates se cierran por identidad de página.
 */
export function rankD4IncomingSources(
  links: readonly GraphLink[],
  focus: string,
): Map<string, number> {
  const connectionBySource = new Map<string, string>();
  for (const link of links) {
    if (endpoint(link.target) !== focus) continue;
    const source = endpoint(link.source);
    if (source === focus) continue;
    const identity = d4ConnectionIdentity(link);
    const previous = connectionBySource.get(source);
    if (previous === undefined || identity.localeCompare(previous) < 0) {
      connectionBySource.set(source, identity);
    }
  }
  const ordered = [...connectionBySource].sort(([sourceA, connectionA], [sourceB, connectionB]) =>
    connectionA.localeCompare(connectionB) || sourceA.localeCompare(sourceB));
  return new Map(ordered.map(([source], index) => [source, index]));
}

export interface D4EdgeRoute {
  path: string;
  midpoint: { x: number; y: number };
}

export interface D4RelationDensity {
  id: string;
  channel: string;
  label: string | null | undefined;
}

/**
 * Raíces visibles de una conectiva.
 *
 * Las conectivas nacidas como bloques semánticos conservan a veces un padre de
 * la página de origen que no forma parte del outline entregado a D4. Ese padre
 * exterior no vuelve al bloque un hijo invisible: dentro de la relación es su
 * raíz editable.
 */
export function d4RelationRootBlocks<T extends { stableId: string; parent: string | null }>(
  blocks: readonly T[],
): T[] {
  const ids = new Set(blocks.map((block) => block.stableId));
  return blocks.filter((block) => block.parent === null || !ids.has(block.parent));
}

/** Sólo los canales con más de cinco relaciones nombradas se repliegan. */
export function denseD4RelationIds(
  relations: readonly D4RelationDensity[],
  threshold = 5,
): Set<string> {
  const byChannel = new Map<string, Set<string>>();
  for (const relation of relations) {
    if (!relation.label?.trim()) continue;
    const ids = byChannel.get(relation.channel) ?? new Set<string>();
    ids.add(relation.id);
    byChannel.set(relation.channel, ids);
  }
  const dense = new Set<string>();
  for (const ids of byChannel.values()) {
    if (ids.size <= threshold) continue;
    for (const id of ids) dense.add(id);
  }
  return dense;
}

/** Ruta finita cuyo punto medio es también el ancla canónica de su tarjeta. */
export function routeD4Edge(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  tension: number,
  straight = false,
): D4EdgeRoute {
  if (straight) {
    return {
      path: `M${x1},${y1} L${x2},${y2}`,
      midpoint: { x: (x1 + x2) / 2, y: (y1 + y2) / 2 },
    };
  }
  const forward = x1 <= x2;
  const control1 = x1 + (forward ? tension : -tension);
  const control2 = x2 - (forward ? tension : -tension);
  // Bézier cúbica en t=.5. Aunque la curva vigente es simétrica, evaluar el
  // punto evita que una futura ruta cambie y la tarjeta conserve una fórmula
  // paralela que ya no describa su cable.
  const midpoint = {
    x: (x1 + 3 * control1 + 3 * control2 + x2) / 8,
    y: (y1 + 3 * y1 + 3 * y2 + y2) / 8,
  };
  return {
    path: `M${x1},${y1} C${control1},${y1} ${control2},${y2} ${x2},${y2}`,
    midpoint,
  };
}

/** El cable atraviesa la conectiva que forma parte del autolayout. */
export function routeD4EdgeVia(
  x1: number,
  y1: number,
  viaX: number,
  viaY: number,
  x2: number,
  y2: number,
): D4EdgeRoute {
  const first = routeD4Edge(x1, y1, viaX, viaY, Math.max(60, Math.abs(viaX - x1) * 0.42));
  const second = routeD4Edge(viaX, viaY, x2, y2, Math.max(60, Math.abs(x2 - viaX) * 0.42));
  return {
    path: `${first.path} ${second.path}`,
    midpoint: { x: viaX, y: viaY },
  };
}

function median(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 === 1
    ? ordered[middle]!
    : (ordered[middle - 1]! + ordered[middle]!) / 2;
}

/**
 * Ordena las capas de D4 antes de empaquetarlas.
 *
 * En el anillo inmediato, la altura del puerto sobre el foco es el orden
 * canónico. Para grafos más hondos conserva esa semilla y ejecuta seis barridos
 * alternos de mediana/baricentro. Las listas, aristas y vecinos se ordenan por
 * identidad antes de decidir empates: el resultado no depende del orden de un
 * Map, del backend ni de una simulación viva.
 */
export function orderD4Columns(
  input: ReadonlyMap<number, readonly string[]>,
  edges: readonly D4OrderingEdge[],
  focusAnchors: ReadonlyMap<string, number>,
): Map<number, string[]> {
  const columns = new Map<number, string[]>();
  for (const column of [...input.keys()].sort((a, b) => a - b)) {
    columns.set(column, [...(input.get(column) ?? [])]);
  }
  const columnOf = new Map<string, number>();
  for (const [column, ids] of columns) for (const id of ids) columnOf.set(id, column);
  const neighbours = new Map<string, string[]>();
  for (const edge of [...edges].sort((a, b) =>
    a.source.localeCompare(b.source) || a.target.localeCompare(b.target))) {
    if (!columnOf.has(edge.source) || !columnOf.has(edge.target)) continue;
    const from = neighbours.get(edge.source) ?? [];
    const to = neighbours.get(edge.target) ?? [];
    if (!from.includes(edge.target)) from.push(edge.target);
    if (!to.includes(edge.source)) to.push(edge.source);
    neighbours.set(edge.source, from);
    neighbours.set(edge.target, to);
  }
  for (const list of neighbours.values()) list.sort((a, b) => a.localeCompare(b));

  const byFocusAnchor = (a: string, b: string): number => {
    const ay = focusAnchors.get(a);
    const by = focusAnchors.get(b);
    if (ay !== undefined || by !== undefined) {
      if (ay === undefined) return 1;
      if (by === undefined) return -1;
      if (ay !== by) return ay - by;
    }
    return a.localeCompare(b);
  };
  for (const ids of columns.values()) ids.sort(byFocusAnchor);

  const depth = Math.max(0, ...[...columns.keys()].map((column) => Math.abs(column)));
  if (depth <= 1) return columns;

  const focusRanks = new Map<string, number>();
  for (const ids of columns.values()) {
    const anchored = ids.filter((id) => focusAnchors.has(id));
    anchored.forEach((id, index) => focusRanks.set(id, index));
  }

  const sweep = (orderedColumns: readonly number[], direction: -1 | 1): void => {
    const ranks = new Map<string, number>();
    for (const ids of columns.values()) ids.forEach((id, index) => ranks.set(id, index));
    for (const column of orderedColumns) {
      if (column === 0) continue;
      const ids = columns.get(column);
      if (ids === undefined || ids.length < 2) continue;
      const prior = new Map(ids.map((id, index) => [id, index]));
      const score = (id: string): number => {
        const candidates = (neighbours.get(id) ?? []).filter((neighbour) => {
          const neighbourColumn = columnOf.get(neighbour);
          return neighbourColumn !== undefined &&
            (direction > 0 ? neighbourColumn < column : neighbourColumn > column);
        }).map((neighbour) => ranks.get(neighbour) ?? 0);
        const anchor = focusRanks.get(id);
        if (anchor !== undefined) candidates.push(anchor);
        const value = median(candidates);
        return Number.isNaN(value) ? (prior.get(id) ?? 0) : value;
      };
      ids.sort((a, b) => score(a) - score(b) || a.localeCompare(b));
      ids.forEach((id, index) => ranks.set(id, index));
    }
  };
  const ascending = [...columns.keys()].sort((a, b) => a - b);
  const descending = [...ascending].reverse();
  for (let pass = 0; pass < 3; pass += 1) {
    sweep(ascending, 1);
    sweep(descending, -1);
  }
  return columns;
}

function sides(data: GraphData, focus: string): Map<string, Side> {
  const side = new Map<string, Side>([[focus, 0]]);
  for (const link of data.links) {
    const source = endpoint(link.source);
    const target = endpoint(link.target);
    if (target === focus) side.set(source, -1);
    if (source === focus) side.set(target, 1);
  }
  for (let pass = 0; pass < data.nodes.length; pass += 1) {
    for (const link of data.links) {
      const source = endpoint(link.source);
      const target = endpoint(link.target);
      if (!side.has(source) && side.has(target)) side.set(source, side.get(target)! || -1);
      if (!side.has(target) && side.has(source)) side.set(target, side.get(source)! || 1);
    }
  }
  for (const node of data.nodes) if (!side.has(node.id)) side.set(node.id, 1);
  return side;
}

export function renderGraphD4(
  container: HTMLElement,
  data: GraphData,
  onClickPage: (page: string) => void,
  options: {
    dark?: boolean;
    fontFamily?: string;
    relations?: RelationActions;
    thread?: ThreadSettings | null;
    camera?: EmbeddedMapCamera;
  } = {},
): void {
  cleanupGraphD4();
  // D4 se redibuja a sí mismo al abrir o cerrar una relación. El ojo y el
  // rastro son interfaz del mapa, no parte del dibujo reemplazable: retirarlos
  // aquí dejaba a la persona atrapada en D4 después del primer redibujo.
  for (const child of [...container.children]) {
    if (child.id !== 'map-controls' && child.id !== 'map-trail') child.remove();
  }
  const focus = data.nodes.find((node) => node.central)?.id ?? data.nodes[0]?.id;
  if (focus === undefined) return;
  const keepViewport = container.dataset['d4Focus'] === focus;
  container.dataset['d4Focus'] = focus;

  const width = Math.max(container.clientWidth, 960);
  const height = Math.max(container.clientHeight, 640);
  const centreX = width / 2;
  // El vacío entre páginas no es desperdicio: es donde viven las relaciones.
  const columnGap = Math.max(680, Math.min(980, width * 0.62));
  const boxWidth = Math.max(300, Math.min(440, columnGap - 300));
  const thread = options.thread ?? null;
  // El servidor entrega el subgrafo inducido del vecindario. En alcance uno
  // eso incluye relaciones laterales entre dos vecinos y contradice la vista
  // ego-céntrica: esas aristas no tocan el foco y vuelven a formar la escoba
  // que el anillo inmediato debía retirar. D4 conserva sólo los radios; al
  // recentrar cualquiera de sus extremos, la relación vuelve a aparecer.
  const egoCentred = thread === null && data.nodes.every((node) => (node.distance ?? 0) <= 1);
  const visibleLinks = egoCentred
    ? data.links.filter((link) => endpoint(link.source) === focus || endpoint(link.target) === focus)
    : data.links;
  const visibleData: GraphData = { ...data, links: visibleLinks };
  const focusedLink = focusedRelation === null
    ? undefined
    : visibleLinks.find((link) => link.kind === 'crossing' && link.crossing === focusedRelation);
  if (focusedRelation !== null && focusedLink === undefined) focusedRelation = null;
  const threadOrder = new Map<string, number>();
  for (const stop of thread?.stops ?? []) {
    if (stop.page !== null && !threadOrder.has(stop.page)) threadOrder.set(stop.page, stop.ordinal);
  }
  const side = sides(visibleData, focus);
  const projections = new Map(data.nodes.map((node) => [node.id, projectedSentences(node, visibleData)]));
  const dims = new Map<string, { w: number; h: number }>();
  for (const node of data.nodes) {
    const projection = projections.get(node.id)!;
    dims.set(node.id, {
      w: boxWidth,
      h: 48 + projection.shown.length * foldedLineHeight + (projection.hidden > 0 ? 18 : 0),
    });
  }

  const columns = new Map<number, GraphNode[]>();
  for (const node of data.nodes) {
    const degree = Math.max(0, node.distance ?? (node.central ? 0 : 1));
    const column = side.get(node.id)! * degree;
    const list = columns.get(column) ?? [];
    list.push(node);
    columns.set(column, list);
  }
  for (const [column, nodes] of columns) {
    nodes.sort((a, b) => {
      const ao = threadOrder.get(a.id);
      const bo = threadOrder.get(b.id);
      if (ao !== undefined || bo !== undefined) {
        return (ao ?? Number.MAX_SAFE_INTEGER) - (bo ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id);
      }
      return a.id.localeCompare(b.id);
    });
  }

  const lineOffset = (node: GraphNode, link: GraphLink): number => {
    const dim = dims.get(node.id)!;
    const lines = projections.get(node.id)!.shown;
    let index = lines.findIndex((line) =>
      line.block === link.block &&
      (link.targetTitle === undefined || line.text.toLocaleLowerCase().includes(link.targetTitle.toLocaleLowerCase())),
    );
    if (index < 0) index = Math.max(0, lines.findIndex((line) => line.block === link.block));
    return -dim.h / 2 + 48 + index * foldedLineHeight + foldedLineHeight / 2;
  };
  const incoming = new Map<string, GraphLink[]>();
  for (const link of visibleLinks) {
    const target = endpoint(link.target);
    const links = incoming.get(target) ?? [];
    links.push(link);
    incoming.set(target, links);
  }
  const focusNode = data.nodes.find((node) => node.id === focus)!;
  const incomingRanks = rankD4IncomingSources(visibleLinks, focus);
  const anchorValues = new Map<string, number[]>();
  for (const link of visibleLinks) {
    const source = endpoint(link.source);
    const target = endpoint(link.target);
    if (source === focus && target !== focus) {
      const values = anchorValues.get(target) ?? [];
      values.push(lineOffset(focusNode, link));
      anchorValues.set(target, values);
    } else if (target === focus && source !== focus) {
      const values = anchorValues.get(source) ?? [];
      values.push(incomingRanks.get(source) ?? Number.MAX_SAFE_INTEGER);
      anchorValues.set(source, values);
    }
  }
  const focusAnchors = new Map([...anchorValues].map(([id, values]) => [id, median(values)]));
  const orderedColumns = orderD4Columns(
    new Map([...columns].map(([column, nodes]) => [column, nodes.map((node) => node.id)])),
    visibleLinks.map((link) => ({ source: endpoint(link.source), target: endpoint(link.target) })),
    focusAnchors,
  );
  const nodeById = new Map(data.nodes.map((node) => [node.id, node]));
  for (const [column, ids] of orderedColumns) columns.set(column, ids.map((id) => nodeById.get(id)!).filter(Boolean));

  // Las capas sólo siembran abanicos radiales. A partir de aquí páginas y
  // conectivas pertenecen al mismo autolayout: los resortes expresan el grafo
  // y la comprobación rectangular decide el espacio real que necesita.
  const radialPositions = seedD4RadialPages(new Map([...columns].map(([column, nodes]) => [
    column,
    nodes.map((node) => {
      const dim = dims.get(node.id)!;
      return { id: node.id, width: dim.w, height: dim.h };
    }),
  ])), { centreX, centreY: height / 2, radius: columnGap });
  for (const [id, position] of radialPositions) held.set(id, { ...position });

  const columnOf = new Map<string, number>();
  for (const [column, nodes] of columns) for (const node of nodes) columnOf.set(node.id, column);
  const denseRelations = denseD4RelationIds(visibleLinks.flatMap((link) => {
    if (link.kind !== 'crossing' || link.crossing === undefined) return [];
    const sourceColumn = columnOf.get(endpoint(link.source)) ?? 0;
    const targetColumn = columnOf.get(endpoint(link.target)) ?? 0;
    return [{
      id: link.crossing,
      channel: `${Math.min(sourceColumn, targetColumn)}:${Math.max(sourceColumn, targetColumn)}`,
      label: link.label,
    }];
  }));
  const pageLayoutRects: D4LayoutRect[] = data.nodes.map((node) => {
    const at = held.get(node.id)!;
    const dim = dims.get(node.id)!;
    return {
      id: `page:${node.id}`,
      x: at.x,
      y: at.y,
      anchorX: at.x,
      anchorY: at.y,
      homeX: at.x,
      homeY: at.y,
      width: dim.w,
      height: dim.h,
      fixed: node.id === focus,
    };
  });
  const relationLayoutRects = new Map<string, D4LayoutRect>();
  const autolayoutSprings: D4AutolayoutSpring[] = [];
  for (const link of visibleLinks) {
    const source = endpoint(link.source);
    const target = endpoint(link.target);
    if (link.kind === 'crossing' && link.crossing !== undefined) {
      const id = `relation:${link.crossing}`;
      let relation = relationLayoutRects.get(link.crossing);
      if (relation === undefined) {
        const a = held.get(source)!;
        const b = held.get(target)!;
        const compact = denseRelations.has(link.crossing);
        const offset = relationOffsets.get(link.crossing) ?? { x: 0, y: 0 };
        relation = {
          id,
          x: (a.x + b.x) / 2 + offset.x,
          y: (a.y + b.y) / 2 + offset.y,
          anchorX: (a.x + b.x) / 2,
          anchorY: (a.y + b.y) / 2,
          homeX: (a.x + b.x) / 2 + offset.x,
          homeY: (a.y + b.y) / 2 + offset.y,
          width: compact ? branchHitWidth : 190,
          height: compact ? branchHitWidth : 36,
          fixed: false,
        };
        relationLayoutRects.set(link.crossing, relation);
      }
      autolayoutSprings.push(
        { source: `page:${source}`, target: id, length: columnGap * 0.42, strength: 0.045 },
        { source: id, target: `page:${target}`, length: columnGap * 0.42, strength: 0.045 },
      );
    } else {
      autolayoutSprings.push({
        source: `page:${source}`,
        target: `page:${target}`,
        length: columnGap * 0.88,
        strength: 0.03,
      });
    }
  }
  if (thread === null && focusedLink === undefined) {
    layoutD4Autograph(
      [...pageLayoutRects, ...relationLayoutRects.values()],
      autolayoutSprings,
      Math.max(nodeGap, branchHitWidth),
    );
    for (const rectangle of pageLayoutRects) {
      held.set(rectangle.id.slice('page:'.length), { x: rectangle.x, y: rectangle.y });
    }
  }

  // Los puertos entrantes se deciden recién ahora. `held.y` ya es el resultado
  // del mismo ranking con que se ordenó la columna, de modo que página y puerto
  // forman un punto fijo en una sola pasada. Varias conexiones de una misma
  // página se desempatan por su identidad declarada, nunca por orden de llegada.
  const targetOffset = (node: GraphNode, link: GraphLink): number => {
    const links = [...(incoming.get(node.id) ?? [link])].sort((a, b) => {
      const ay = held.get(endpoint(a.source))?.y ?? 0;
      const by = held.get(endpoint(b.source))?.y ?? 0;
      return ay - by || endpoint(a.source).localeCompare(endpoint(b.source)) ||
        d4ConnectionIdentity(a).localeCompare(d4ConnectionIdentity(b));
    });
    const index = Math.max(0, links.indexOf(link));
    const dim = dims.get(node.id)!;
    const span = Math.max(0, Math.min(dim.h - 24, (links.length - 1) * 18));
    return links.length < 2 ? 0 : -span / 2 + span * index / (links.length - 1);
  };

  /*
   * Un recorrido no hereda las columnas del vecindario que acabamos de excluir.
   * Sus tarjetas forman una sola fila en el orden declarado; el hilo conserva
   * el color de cada cruce y el encuadre final se ocupa de hacerla caber.
   */
  if (thread !== null) {
    const ordered = [...data.nodes].sort((a, b) =>
      (threadOrder.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
        (threadOrder.get(b.id) ?? Number.MAX_SAFE_INTEGER),
    );
    const gap = 120;
    const total = ordered.reduce((sum, node) => sum + dims.get(node.id)!.w, 0) +
      Math.max(0, ordered.length - 1) * gap;
    let x = centreX - total / 2;
    for (const node of ordered) {
      const dim = dims.get(node.id)!;
      held.set(node.id, { x: x + dim.w / 2, y: height / 2 });
      x += dim.w + gap;
    }
  }

  // Al trabajar una relación, sus páginas dejan de obedecer temporalmente al
  // stack de su grado y se enfrentan alrededor del editor. No cambia el grafo ni
  // se guardan estas posiciones: es el equivalente espacial de enfocar un campo.
  if (focusedLink !== undefined) {
    const source = endpoint(focusedLink.source);
    const target = endpoint(focusedLink.target);
    const sourceDim = dims.get(source);
    const targetDim = dims.get(target);
    if (sourceDim !== undefined && targetDim !== undefined) {
      const editorHalfWidth = Math.max(
        150,
        Math.min(210, (width - sourceDim.w - targetDim.w - 72) / 2),
      );
      held.set(source, { x: centreX - editorHalfWidth - sourceDim.w / 2 - 18, y: height / 2 });
      held.set(target, { x: centreX + editorHalfWidth + targetDim.w / 2 + 18, y: height / 2 });
    }
  }

  const svg = d3.select(container).append('svg')
    .attr('class', `d4-map${focusedLink === undefined ? '' : ' relation-focused'}`)
    .attr('viewBox', `0 0 ${width} ${height}`)
    .attr('role', 'img')
    .attr('aria-label', 'D4: mapa dendrítico por grados');
  const world = svg.append('g').attr('class', 'd4-geometry');
  const defs = svg.append('defs');
  defs.append('marker')
    .attr('id', 'd4-relation-arrow')
    .attr('viewBox', '0 -5 10 10')
    // El cable conserva un trazo legible en pantalla, pero su flecha pertenece
    // a la geometría del mapa: debe crecer y encogerse con el zoom. El valor
    // por defecto (`strokeWidth`) la dejaba atada al trazo no escalable y las
    // conectivas gruesas terminaban con cabezas enormes y fijas.
    .attr('markerUnits', 'userSpaceOnUse')
    .attr('refX', 9)
    .attr('refY', 0)
    .attr('markerWidth', 7)
    .attr('markerHeight', 7)
    .attr('orient', 'auto')
    .append('path')
    .attr('d', 'M0,-5L10,0L0,5Z');
  // Un refresco del mismo ego —por ejemplo, la confirmación de una relación—
  // conserva la cámara que la persona movió mientras esperaba. Otro foco sí
  // comienza con su propio encuadre.
  const embedded = options.camera?.kind === 'd4'
    ? options.camera
    : keepViewport ? shownViewport : null;
  let viewport = embedded === null
    ? d3.zoomIdentity
    : d3.zoomIdentity.translate(embedded.x, embedded.y).scale(embedded.k);
  let updateInspectorTether: (() => void) | null = null;
  // Páginas, títulos, líneas, rótulos y cables son geometría SVG de una sola
  // capa de mundo. Los formularios viven fuera de la cámara como interfaz
  // explícita: WebKit ya no puede promover partes de una página a otro plano.
  // Cambiar el viewBox durante un gesto táctil tampoco sirve: mueve el sistema
  // de coordenadas bajo los dedos y realimenta el pinch en iPad.
  const positionViewportGeometry = (): void => {
    world.attr('transform', viewport.toString());
    updateInspectorTether?.();
  };
  const touchStarts = new Map<number, { x: number; y: number }>();
  const movedSince = (event: PointerEvent): boolean => {
    const start = touchStarts.get(event.pointerId);
    touchStarts.delete(event.pointerId);
    return start !== undefined && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8;
  };
  const zoom = d3.zoom<SVGSVGElement, unknown>()
    // El mínimo fijo anterior hacía imposible encuadrar vecindarios grandes.
    // Un límite pequeño sigue evitando singularidades sin imponer el tamaño
    // máximo del mapa que Herbert puede mirar.
    .scaleExtent([0.025, 2.5])
    // Safari sintetiza un click al terminar un paneo táctil. Por debajo de este
    // umbral es un toque; por encima, D4 lo conserva exclusivamente como gesto
    // espacial y no deja que navegue al elemento que quedó bajo el dedo.
    .clickDistance(8)
    .on('zoom', (event) => {
      viewport = event.transform;
      shownViewport = { kind: 'd4', x: viewport.x, y: viewport.y, k: viewport.k };
      positionViewportGeometry();
    });
  svg.call(zoom);
  if (embedded !== null) svg.call(zoom.transform, viewport);

  const worldPoint = (event: PointerEvent): [number, number] => {
    const point = d3.pointer(event, svg.node());
    return viewport.invert(point);
  };
  const makeCardDraggable = <E extends Element>(
    handle: d3.Selection<E, unknown, null, undefined>,
    rectangle: D4LayoutRect,
    redraw: () => void,
    remember?: () => void,
  ): void => {
    let gesture: { pointer: number; dx: number; dy: number; startX: number; startY: number; moved: boolean } | null = null;
    handle.classed('d4-drag-handle', true)
      .attr('aria-keyshortcuts', 'ArrowUp ArrowDown ArrowLeft ArrowRight')
      .on('pointerdown.d4-drag', (event: PointerEvent) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        const [x, y] = worldPoint(event);
        gesture = { pointer: event.pointerId, dx: rectangle.x - x, dy: rectangle.y - y,
          startX: event.clientX, startY: event.clientY, moved: false };
        (event.currentTarget as Element).setPointerCapture(event.pointerId);
      })
      .on('pointermove.d4-drag', (event: PointerEvent) => {
        if (gesture?.pointer !== event.pointerId) return;
        if (!gesture.moved && Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) <= 4) return;
        gesture.moved = true;
        event.preventDefault(); event.stopPropagation();
        const [x, y] = worldPoint(event);
        rectangle.homeX = rectangle.x = x + gesture.dx;
        rectangle.homeY = rectangle.y = y + gesture.dy;
        remember?.(); redraw();
      })
      .on('pointerup.d4-drag pointercancel.d4-drag', (event: PointerEvent) => {
        if (gesture?.pointer !== event.pointerId) return;
        event.stopPropagation();
        const element = event.currentTarget as Element;
        if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId);
        if (gesture.moved) {
          (element as HTMLElement | SVGElement).dataset['d4Dragged'] = 'true';
          window.setTimeout(() => { delete (element as HTMLElement | SVGElement).dataset['d4Dragged']; }, 0);
        }
        gesture = null;
      })
      .on('keydown.d4-drag', (event: KeyboardEvent) => {
        const delta = event.shiftKey ? 48 : 12;
        const movement = event.key === 'ArrowLeft' ? [-delta, 0]
          : event.key === 'ArrowRight' ? [delta, 0]
            : event.key === 'ArrowUp' ? [0, -delta]
              : event.key === 'ArrowDown' ? [0, delta] : null;
        if (movement === null) return;
        event.preventDefault(); event.stopPropagation();
        rectangle.homeX = rectangle.x = rectangle.x + movement[0]!;
        rectangle.homeY = rectangle.y = rectangle.y + movement[1]!;
        remember?.(); redraw();
      });
  };

  let readingPreview: d3.Selection<SVGGElement, unknown, null, undefined> | null = null;
  const closeReadingPreview = (): void => {
    readingPreview?.remove();
    readingPreview = null;
  };
  const showReadingPreview = (
    node: GraphNode,
    sentence: { text: string; gloss: boolean },
    lineIndex: number,
  ): void => {
    closeReadingPreview();
    const at = held.get(node.id)!;
    const dim = dims.get(node.id)!;
    const lines = wrapD4Text(d4PlainText(sentence.text));
    const previewWidth = Math.min(420, Math.max(280, dim.w));
    const previewHeight = 30 + lines.length * 20;
    const x = at.x - dim.w / 2;
    const y = at.y - dim.h / 2 + 48 + lineIndex * foldedLineHeight;
    const preview = world.append('g')
      .attr('class', `d4-line-preview${sentence.gloss ? ' gloss' : ''}`)
      .attr('transform', `translate(${x},${y})`)
      .attr('pointer-events', 'none');
    preview.append('rect')
      .attr('width', previewWidth)
      .attr('height', previewHeight);
    const text = preview.append('text').attr('x', 14).attr('y', 22);
    lines.forEach((line, index) => text.append('tspan')
      .attr('x', 14)
      .attr('dy', index === 0 ? 0 : 20)
      .text(line));
    preview.raise();
    readingPreview = preview;
  };
  svg.on('pointerleave.d4-reading', closeReadingPreview);

  const lineY = (node: GraphNode, link: GraphLink): number => {
    const pos = held.get(node.id)!;
    return pos.y + lineOffset(node, link);
  };
  // Varias ramas ya no desembocan en el mismo píxel. Los puertos se reparten
  // en una franja estable de la tarjeta de destino y conservan su orden por la
  // altura de las fuentes, de modo que el abanico reduce cruces al hacer zoom.
  const targetY = (node: GraphNode, link: GraphLink): number => {
    const pos = held.get(node.id)!;
    return pos.y + targetOffset(node, link);
  };
  const relationCards: RelationCardPosition[] = [];
  const pageRectangles: D4LayoutRect[] = data.nodes.map((node) => {
    const at = held.get(node.id)!;
    const dim = dims.get(node.id)!;
    return {
      id: `page:${node.id}`,
      x: at.x,
      y: at.y,
      anchorX: at.x,
      anchorY: at.y,
      width: dim.w,
      height: dim.h,
      fixed: true,
    };
  });
  const relationCardViews = new Map<string, {
    group: d3.Selection<SVGGElement, unknown, null, undefined>;
  }>();
  const placeRelationCards = (): void => {
    for (const relation of relationCards) {
      relation.x = relation.homeX ?? relation.anchorX;
      relation.y = relation.homeY ?? relation.anchorY;
    }
    layoutD4Rectangles([...pageRectangles, ...relationCards], Math.max(nodeGap, branchHitWidth));
    for (const relation of relationCards) {
      const view = relationCardViews.get(relation.id);
      if (view === undefined) continue;
      view.group.attr('transform', `translate(${relation.x},${relation.y})`);
    }
  };
  /**
   * La edición es interfaz, no geometría del diagrama.
   *
   * Mantener formularios HTML dentro de `foreignObject` hacía que WebKit
   * promoviera cajas, textos y controles a una segunda composición. El
   * inspector es deliberadamente exterior a la cámara; el mundo conserva una
   * sola matriz SVG y el formulario queda estable y completamente editable.
   */
  const relationInspector = (
    source: GraphNode,
    target: GraphNode,
    title: string,
    key: string,
    anchor: { x: number; y: number },
    close: () => void,
  ): d3.Selection<HTMLElement, unknown, null, undefined> => {
    container.querySelector('.d4-relation-inspector')?.remove();
    container.querySelector('.d4-inspector-tether')?.remove();
    activeInspectorObserver?.disconnect();
    const tether = d3.select(container).append<SVGSVGElement>('svg')
      .attr('class', 'd4-inspector-tether')
      .attr('aria-hidden', 'true');
    const tetherLine = tether.append('line');
    const tetherPoint = tether.append('circle').attr('r', 3);
    const inspector = d3.select(container).append<HTMLElement>('section')
      .attr('class', 'd4-relation-inspector')
      .attr('role', 'dialog')
      .attr('aria-label', title);
    if (inspectorFrame?.key === key) {
      inspector
        .style('left', `${inspectorFrame.left}px`)
        .style('top', `${inspectorFrame.top}px`)
        .style('right', 'auto')
        .style('width', `${inspectorFrame.width}px`)
        .style('height', `${inspectorFrame.height}px`);
    }
    const node = inspector.node()!;
    const rememberFrame = (): void => {
      if (!node.isConnected) return;
      const containerBox = container.getBoundingClientRect();
      const box = node.getBoundingClientRect();
      inspectorFrame = {
        key,
        left: box.left - containerBox.left,
        top: box.top - containerBox.top,
        width: box.width,
        height: box.height,
      };
    };
    updateInspectorTether = (): void => {
      if (!node.isConnected) return;
      const matrix = world.node()?.getScreenCTM();
      if (matrix === null || matrix === undefined) return;
      const containerBox = container.getBoundingClientRect();
      const box = node.getBoundingClientRect();
      const point = new DOMPoint(anchor.x, anchor.y).matrixTransform(matrix);
      const anchorX = point.x - containerBox.left;
      const anchorY = point.y - containerBox.top;
      const left = box.left - containerBox.left;
      const right = box.right - containerBox.left;
      const top = box.top - containerBox.top;
      const bottom = box.bottom - containerBox.top;
      let edgeX = Math.max(left, Math.min(right, anchorX));
      let edgeY = Math.max(top, Math.min(bottom, anchorY));
      if (anchorX >= left && anchorX <= right && anchorY >= top && anchorY <= bottom) {
        const distances = [
          { distance: anchorX - left, x: left, y: anchorY },
          { distance: right - anchorX, x: right, y: anchorY },
          { distance: anchorY - top, x: anchorX, y: top },
          { distance: bottom - anchorY, x: anchorX, y: bottom },
        ].sort((a, b) => a.distance - b.distance);
        edgeX = distances[0]!.x;
        edgeY = distances[0]!.y;
      }
      tetherLine.attr('x1', anchorX).attr('y1', anchorY).attr('x2', edgeX).attr('y2', edgeY);
      tetherPoint.attr('cx', anchorX).attr('cy', anchorY);
    };
    const head = inspector.append('header');
    let drag: { pointer: number; dx: number; dy: number } | null = null;
    head.classed('d4-inspector-drag-handle', true)
      .attr('tabindex', 0)
      .attr('aria-label', 'Mover inspector de relación')
      .attr('aria-keyshortcuts', 'ArrowUp ArrowDown ArrowLeft ArrowRight')
      .on('pointerdown.d4-inspector', (event: PointerEvent) => {
        if (event.button !== 0 || (event.target as Element).closest('button') !== null) return;
        event.preventDefault();
        const containerBox = container.getBoundingClientRect();
        const box = node.getBoundingClientRect();
        const left = box.left - containerBox.left;
        const top = box.top - containerBox.top;
        inspector.style('left', `${left}px`).style('top', `${top}px`).style('right', 'auto');
        drag = { pointer: event.pointerId, dx: event.clientX - box.left, dy: event.clientY - box.top };
        (event.currentTarget as Element).setPointerCapture(event.pointerId);
      })
      .on('pointermove.d4-inspector', (event: PointerEvent) => {
        if (drag?.pointer !== event.pointerId) return;
        const containerBox = container.getBoundingClientRect();
        const maxLeft = Math.max(0, container.clientWidth - node.offsetWidth);
        const maxTop = Math.max(0, container.clientHeight - 44);
        const left = Math.max(0, Math.min(maxLeft, event.clientX - containerBox.left - drag.dx));
        const top = Math.max(0, Math.min(maxTop, event.clientY - containerBox.top - drag.dy));
        inspector.style('left', `${left}px`).style('top', `${top}px`);
        rememberFrame();
        updateInspectorTether?.();
      })
      .on('pointerup.d4-inspector pointercancel.d4-inspector', (event: PointerEvent) => {
        if (drag?.pointer !== event.pointerId) return;
        const handle = event.currentTarget as Element;
        if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
        drag = null;
        rememberFrame();
        updateInspectorTether?.();
      })
      .on('keydown.d4-inspector', (event: KeyboardEvent) => {
        const delta = event.shiftKey ? 40 : 10;
        const movement = event.key === 'ArrowLeft' ? [-delta, 0]
          : event.key === 'ArrowRight' ? [delta, 0]
            : event.key === 'ArrowUp' ? [0, -delta]
              : event.key === 'ArrowDown' ? [0, delta] : null;
        if (movement === null) return;
        event.preventDefault();
        const containerBox = container.getBoundingClientRect();
        const box = node.getBoundingClientRect();
        const maxLeft = Math.max(0, container.clientWidth - node.offsetWidth);
        const maxTop = Math.max(0, container.clientHeight - 44);
        const left = Math.max(0, Math.min(maxLeft, box.left - containerBox.left + movement[0]!));
        const top = Math.max(0, Math.min(maxTop, box.top - containerBox.top + movement[1]!));
        inspector.style('left', `${left}px`).style('top', `${top}px`).style('right', 'auto');
        rememberFrame(); updateInspectorTether?.();
      });
    head.append('h2').text(title);
    head.append('button')
      .attr('type', 'button')
      .attr('class', 'd4-relation-close')
      .attr('aria-label', 'Cerrar relación')
      .text('×')
      .on('click', () => {
        activeInspectorObserver?.disconnect();
        activeInspectorObserver = null;
        updateInspectorTether = null;
        tether.remove();
        inspector.remove();
        close();
      });
    const resizeHandle = inspector.append('button')
      .attr('type', 'button')
      .attr('class', 'd4-inspector-resize')
      .attr('aria-label', 'Redimensionar relación')
      .attr('aria-keyshortcuts', 'ArrowUp ArrowDown ArrowLeft ArrowRight')
      .text('↘');
    let sizing: {
      pointer: number;
      startX: number;
      startY: number;
      width: number;
      height: number;
    } | null = null;
    resizeHandle.on('pointerdown.d4-inspector-resize', (event: PointerEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const box = node.getBoundingClientRect();
      sizing = {
        pointer: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        width: box.width,
        height: box.height,
      };
      (event.currentTarget as Element).setPointerCapture(event.pointerId);
    }).on('pointermove.d4-inspector-resize', (event: PointerEvent) => {
      if (sizing?.pointer !== event.pointerId) return;
      const box = node.getBoundingClientRect();
      const containerBox = container.getBoundingClientRect();
      const left = box.left - containerBox.left;
      const top = box.top - containerBox.top;
      const width = Math.max(288, Math.min(container.clientWidth - left, sizing.width + event.clientX - sizing.startX));
      const height = Math.max(224, Math.min(container.clientHeight - top, sizing.height + event.clientY - sizing.startY));
      inspector.style('width', `${width}px`).style('height', `${height}px`);
      rememberFrame();
      updateInspectorTether?.();
    }).on('pointerup.d4-inspector-resize pointercancel.d4-inspector-resize', (event: PointerEvent) => {
      if (sizing?.pointer !== event.pointerId) return;
      const handle = event.currentTarget as Element;
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      sizing = null;
      rememberFrame();
      updateInspectorTether?.();
    }).on('keydown.d4-inspector-resize', (event: KeyboardEvent) => {
      const delta = event.shiftKey ? 40 : 10;
      const widthDelta = event.key === 'ArrowLeft' ? -delta : event.key === 'ArrowRight' ? delta : 0;
      const heightDelta = event.key === 'ArrowUp' ? -delta : event.key === 'ArrowDown' ? delta : 0;
      if (widthDelta === 0 && heightDelta === 0) return;
      event.preventDefault(); event.stopPropagation();
      const box = node.getBoundingClientRect();
      const containerBox = container.getBoundingClientRect();
      const left = box.left - containerBox.left;
      const top = box.top - containerBox.top;
      const width = Math.max(288, Math.min(container.clientWidth - left, box.width + widthDelta));
      const height = Math.max(224, Math.min(container.clientHeight - top, box.height + heightDelta));
      inspector.style('width', `${width}px`).style('height', `${height}px`);
      rememberFrame(); updateInspectorTether?.();
    });
    inspector.append('p')
      .attr('class', 'd4-relation-direction')
      .text(`${source.name} → ${target.name}`);
    activeInspectorObserver = new ResizeObserver(() => {
      rememberFrame();
      updateInspectorTether?.();
    });
    activeInspectorObserver.observe(node);
    window.requestAnimationFrame(() => updateInspectorTether?.());
    return inspector;
  };

  const appendRelationType = (
    inspector: d3.Selection<HTMLElement, unknown, null, undefined>,
    current?: string | null,
  ): d3.Selection<HTMLSelectElement, unknown, null, undefined> => {
    const label = inspector.append('label').attr('class', 'd4-relation-type-field');
    label.append('span').text('Tipo de relación');
    const select = label.append<HTMLSelectElement>('select')
      .attr('class', 'd4-relation-type')
      .attr('aria-label', 'Tipo de relación');
    select.append('option').attr('value', '').text('Sin tipificar');
    const types = new Set(options.relations?.types ?? []);
    if (current?.trim()) types.add(current.trim());
    for (const name of types) select.append('option').attr('value', name).text(name);
    select.property('value', current?.trim() ?? '');
    return select;
  };

  const openDraftRelationInspector = (
    source: GraphNode,
    target: GraphNode,
    anchor: { x: number; y: number },
    initial: { content: string; term?: string } = { content: '' },
    showPending?: () => void,
  ): void => {
    const inspector = relationInspector(
      source,
      target,
      'Nueva relación',
      `draft:${source.id}:${target.id}`,
      anchor,
      () => undefined,
    );
    const type = appendRelationType(inspector);
    type.property('value', initial.term ?? '');
    const editor = inspector.append<HTMLTextAreaElement>('textarea')
      .attr('class', 'd4-relation-empty')
      .attr('aria-label', 'Escribir la relación')
      .attr('placeholder', 'Escribe qué relación hay entre estas páginas…')
      .attr('rows', 5)
      .property('value', initial.content);
    const saveButton = inspector.append<HTMLButtonElement>('button')
      .attr('type', 'button')
      .attr('class', 'd4-relation-save')
      .text('Crear relación');
    let saving = false;
    const save = async (): Promise<void> => {
      const content = editor.property('value').trim();
      if (saving || content === '' || options.relations?.createRelation === undefined) return;
      saving = true;
      editor.property('disabled', true);
      saveButton.property('disabled', true);
      const term = type.property('value').trim() || undefined;
      const pair = d4RelationPairKey(source.id, target.id);
      pendingRelations.add(pair);
      activeInspectorObserver?.disconnect();
      activeInspectorObserver = null;
      updateInspectorTether = null;
      container.querySelector('.d4-inspector-tether')?.remove();
      inspector.remove();
      showPending?.();
      let crossing: string | null = null;
      try {
        crossing = await options.relations.createRelation(source.id, target.id, content, term);
      } catch {
        crossing = null;
      } finally {
        pendingRelations.delete(pair);
      }
      if (crossing === null) {
        await options.relations.refresh?.();
        if (container.dataset['d4Focus'] === focus) {
          openDraftRelationInspector(source, target, anchor, { content, term });
        }
        return;
      }
      // Enviar ya cerró explícitamente el borrador. La confirmación sólo
      // reemplaza el cable pendiente por el canónico: no debe reabrir un
      // inspector ni recentrar el mapa después de que la persona navegó
      // mientras esperaba la red.
      await options.relations.refresh?.();
    };
    saveButton.on('click', () => void save());
    editor.on('keydown', (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') void save();
    });
    window.setTimeout(() => editor.node()?.focus(), 0);
  };

  const openExistingRelationInspector = (
    link: GraphLink,
    source: GraphNode,
    target: GraphNode,
    anchor: { x: number; y: number },
  ): void => {
    const crossing = link.crossing;
    if (crossing === undefined) return;
    const blocks = link.blocks ?? [];
    const inspector = relationInspector(source, target, link.label?.trim() || 'Relación', crossing, anchor, () => {
      openRelations.delete(crossing);
      if (focusedRelation === crossing) focusedRelation = null;
      renderGraphD4(container, data, onClickPage, options);
    });
    const type = appendRelationType(inspector, link.label);
    const roots = d4RelationRootBlocks(blocks).sort((a, b) => a.position - b.position);
    const rootIds = new Set(roots.map((block) => block.stableId));
    if (options.relations?.setType === undefined) type.property('disabled', true);
    else type.on('change', async () => {
      const content = roots[0]?.content ?? link.explanation ?? '';
      const term = type.property('value').trim() || undefined;
      if (await options.relations!.setType!(crossing, content, term)) {
        link.label = term ?? null;
        await options.relations?.refresh?.();
      }
    });
    const outline = inspector.append('div').attr('class', 'd4-relation-outline');
    const byParent = new Map<string | null, typeof blocks>();
    for (const block of blocks) {
      const parent = rootIds.has(block.stableId) ? null : block.parent;
      const siblings = byParent.get(parent) ?? [];
      siblings.push(block);
      byParent.set(parent, siblings);
    }
    for (const siblings of byParent.values()) siblings.sort((a, b) => a.position - b.position);
    const drawBlocks = (parent: string | null, depth: number): void => {
      for (const block of byParent.get(parent) ?? []) {
        const row = outline.append('div')
          .attr('class', 'd4-relation-block')
          .style('--d4-relation-depth', String(depth));
        row.append('span').attr('class', 'd4-relation-bullet').text('•');
        const editor = row.append<HTMLTextAreaElement>('textarea')
          .attr('aria-label', 'Bloque de la relación')
          .attr('rows', 1)
          .property('value', block.content);
        editor.on('input', (event: Event) => {
          const field = event.currentTarget as HTMLTextAreaElement;
          field.style.height = 'auto';
          field.style.height = `${field.scrollHeight}px`;
        });
        editor.dispatch('input');
        editor.on('blur', async (event: FocusEvent) => {
          const content = (event.currentTarget as HTMLTextAreaElement).value;
          if (content === block.content || options.relations?.editBlock === undefined) return;
          if (await options.relations.editBlock(block.stableId, content)) block.content = content;
        });
        drawBlocks(block.stableId, depth + 1);
      }
    };
    drawBlocks(null, 0);
    if (blocks.length === 0 && options.relations?.createBlock !== undefined) {
      const empty = outline.append<HTMLTextAreaElement>('textarea')
        .attr('class', 'd4-relation-empty')
        .attr('aria-label', 'Escribir la relación')
        .attr('placeholder', 'Escribe qué relación hay entre estas páginas…')
        .attr('rows', 5);
      let saving = false;
      const saveFirstBlock = async (): Promise<void> => {
        const content = empty.property('value').trim();
        if (saving || content === '') return;
        saving = true;
        empty.property('disabled', true);
        const saved = await options.relations!.createBlock!(crossing, source.id, null, 0, content);
        if (!saved) {
          saving = false;
          empty.property('disabled', false).node()?.focus();
        }
      };
      empty.on('blur', () => void saveFirstBlock());
      window.setTimeout(() => empty.node()?.focus(), 0);
    }
    if (options.relations?.createBlock !== undefined) {
      inspector.append('button')
        .attr('type', 'button')
        .attr('class', 'd4-relation-add')
        .on('click', async () => {
          await options.relations!.createBlock!(crossing, source.id, null, roots.length);
        })
        .text('Añadir bloque');
    }
  };
  for (const link of visibleLinks) {
    const source = data.nodes.find((node) => node.id === endpoint(link.source));
    const target = data.nodes.find((node) => node.id === endpoint(link.target));
    if (source === undefined || target === undefined) continue;
    if (thread !== null && (source.id === thread.page || target.id === thread.page)) continue;
    const a = held.get(source.id)!;
    const b = held.get(target.id)!;
    const ad = dims.get(source.id)!;
    const bd = dims.get(target.id)!;
    const isFocused = link.crossing !== undefined && link.crossing === focusedRelation;
    const pending = pendingRelations.has(d4RelationPairKey(source.id, target.id));
    const forward = a.x <= b.x;
    const x1 = a.x + (forward ? ad.w / 2 : -ad.w / 2);
    const x2 = b.x + (forward ? -bd.w / 2 : bd.w / 2);
    const y1 = lineY(source, link);
    const y2 = targetY(target, link);
    const tension = Math.max(90, Math.abs(x2 - x1) * 0.46);
    const relationLayout = link.crossing === undefined
      ? undefined
      : relationLayoutRects.get(link.crossing);
    const routed = isFocused
      ? routeD4Edge(x1, height / 2, x2, height / 2, 0, true)
      : relationLayout === undefined
        ? routeD4Edge(x1, y1, x2, y2, tension)
        : routeD4EdgeVia(x1, y1, relationLayout.x, relationLayout.y, x2, y2);
    const route = routed.path;
    const path = world.append('path')
      .attr('class', `d4-branch ${link.kind ?? 'reference'}${isFocused ? ' focused' : focusedLink === undefined ? '' : ' context'}${pending ? ' relation-pending' : ''}`)
      .attr('d', route);
    path.attr('marker-end', 'url(#d4-relation-arrow)');
    if (link.explanation !== undefined) path.append('title').text(link.explanation);
    const openRelation = async (): Promise<void> => {
      if (pendingRelations.has(d4RelationPairKey(source.id, target.id))) return;
      // Una referencia y su conectiva pueden llegar como dos aristas derivadas
      // de la misma pareja. Pulsar la gris debe abrir la conectiva existente,
      // no intentar crear un duplicado que el dominio rechaza correctamente.
      let crossing = link.crossing ?? crossingBetween(visibleData, source.id, target.id)?.crossing;
      if (crossing === undefined && options.relations?.createRelation !== undefined) {
        openDraftRelationInspector(source, target, routed.midpoint, { content: '' }, () => {
          path.classed('relation-pending', true);
          hit.attr('aria-disabled', 'true')
            .attr('aria-label', `Creando relación hacia ${target.name}`)
            .attr('tabindex', -1);
        });
        return;
      }
      if (crossing === undefined) return;
      openRelations.clear();
      openRelations.add(crossing);
      focusedRelation = crossing;
      renderGraphD4(container, data, onClickPage, options);
    };
    const hit = world.append('path')
      .attr('class', 'd4-branch-hit')
      .attr('d', route)
      .attr('role', 'button')
      .attr('tabindex', 0)
      .attr('aria-label', link.crossing === undefined
        ? pending ? `Creando relación hacia ${target.name}` : `Crear relación hacia ${target.name}`
        : `Abrir relación${link.label?.trim() ? `: ${link.label}` : ''}`)
      .attr('aria-disabled', pending ? 'true' : null)
      .attr('tabindex', pending ? -1 : 0)
      .on('click', (event: MouseEvent) => {
        event.stopPropagation();
        void openRelation();
      })
      .on('keydown', (event: KeyboardEvent) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        void openRelation();
      });
    // Toda arista es una relación editable, aunque todavía no tenga una
    // conectiva naranja. Hacer visible el mismo affordance evita que el color
    // se interprete como permiso.
    hit.on('pointerenter', () => path.classed('editable-hover', true))
      .on('pointerleave', () => path.classed('editable-hover', false));
    if (link.kind === 'crossing' && link.crossing !== undefined &&
        (focusedLink === undefined || link.crossing === focusedRelation)) {
      const dense = denseRelations.has(link.crossing);
      const relationWidth = dense ? branchHitWidth : 190;
      const relationHeight = dense ? branchHitWidth : 36;
      const cableX = routed.midpoint.x;
      const cableY = routed.midpoint.y;
      const layout = relationLayoutRects.get(link.crossing);
      const placedX = isFocused ? cableX : (layout?.x ?? cableX);
      const placedY = isFocused ? cableY : (layout?.y ?? cableY);
      relationCards.push({
        id: `relation:${link.crossing}`,
        link,
        source,
        x: placedX,
        y: placedY,
        anchorX: cableX,
        anchorY: cableY,
        homeX: placedX,
        homeY: placedY,
        width: relationWidth,
        height: relationHeight,
        fixed: false,
        dense,
      });
    }
  }

  placeRelationCards();

  // D4 ordena el vecindario en columnas, pero el argumento no nace de esa
  // geometría: conserva la secuencia que declaró su texto. El hilo se superpone
  // sin entrar a `data.links`, de modo que no altera grados ni distancias.
  // @guarantee TheKnotsKeepTheArgumentsOrder.
  if (thread !== null) {
    thread.kinds.forEach((kind, index) => {
      const from = thread.stops[index]?.page;
      const to = thread.stops[index + 1]?.page;
      const a = from === null || from === undefined ? undefined : held.get(from);
      const b = to === null || to === undefined ? undefined : held.get(to);
      if (a === undefined || b === undefined) return;
      world.append('path')
        .attr('class', `d4-thread ${kind === 'by_path' ? 'by-path' : 'open-ground'}`)
        .attr('d', `M${a.x},${a.y} L${b.x},${b.y}`);
    });
    const ordinalsByPage = new Map<string, number[]>();
    for (const stop of thread.stops) {
      if (stop.page === null) continue;
      const ordinals = ordinalsByPage.get(stop.page) ?? [];
      ordinals.push(stop.ordinal);
      ordinalsByPage.set(stop.page, ordinals);
    }
    for (const [page, ordinals] of ordinalsByPage) {
      const at = held.get(page);
      if (at === undefined) continue;
      world.append('text')
        .attr('class', 'd4-thread-stop')
        .attr('x', at.x)
        .attr('y', at.y - dims.get(page)!.h / 2 - 8)
        .attr('text-anchor', 'middle')
        .text(ordinals.join(' · '));
    }
  }

  const nodesToDraw = [...data.nodes].sort((a, b) => {
    if (focusedLink === undefined) return 0;
    const endpoints = new Set([endpoint(focusedLink.source), endpoint(focusedLink.target)]);
    return Number(endpoints.has(a.id)) - Number(endpoints.has(b.id));
  });
  for (const node of nodesToDraw) {
    const pos = held.get(node.id)!;
    const dim = dims.get(node.id)!;
    const contextual = focusedLink !== undefined &&
      node.id !== endpoint(focusedLink.source) && node.id !== endpoint(focusedLink.target);
    const card = world.append('g')
      .attr('class', 'd4-card')
      .attr('transform', `translate(${pos.x - dim.w / 2},${pos.y - dim.h / 2})`);
    const page = card.append('g')
      .attr('class', `d4-page${node.trail === true ? ' trail-node' : ''}${node.central ? ' focus' : ''}${
        contextual ? ' relation-context' : ''
      }`)
      .attr('role', 'group')
      .attr('aria-label', node.name);
    page.append('rect')
      .attr('class', 'd4-page-box')
      .attr('width', dim.w)
      .attr('height', dim.h);
    page.append('line')
      .attr('class', 'd4-page-divider')
      .attr('x1', 0).attr('x2', dim.w)
      .attr('y1', 47.5).attr('y2', 47.5);
    const focusNow = (): void => {
      svg.selectAll<SVGGElement, unknown>('.d4-page').classed('focus', false);
      page.classed('focus', true);
    };
    const openPage = (event: Event): void => {
      event.stopPropagation();
      focusNow();
      onClickPage(node.id);
    };
    const title = page.append('text')
      .attr('class', 'd4-page-title')
      .attr('x', 12)
      .attr('y', 18)
      .attr('role', 'button')
      .attr('tabindex', 0)
      .attr('aria-label', `Abrir ${node.name}`)
      .on('click', openPage)
      .on('keydown', (event: KeyboardEvent) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        openPage(event);
      });
    const titleLines = wrapD4Text(node.name, Math.max(24, Math.floor((dim.w - 24) / 7)));
    const visibleTitleLines = titleLines.slice(0, 2);
    if (titleLines.length > 2) visibleTitleLines[1] = `${visibleTitleLines[1]!.replace(/[.…]+$/u, '')}…`;
    visibleTitleLines.forEach((line, index) => title.append('tspan')
      .attr('x', 12)
      .attr('dy', index === 0 ? 0 : 15)
      .text(line));

    const projection = projections.get(node.id)!;
    projection.shown.forEach((sentence, index) => {
      const leaf = page.append('g')
        .attr('class', `d4-line${sentence.gloss ? ' gloss' : ''}`)
        .attr('transform', `translate(0,${48 + index * foldedLineHeight})`)
        .attr('role', 'button')
        .attr('tabindex', 0)
        .attr('aria-label', `Ampliar: ${d4PlainText(sentence.text)}`);
      leaf.append('rect')
        .attr('class', 'd4-line-hit')
        .attr('width', dim.w)
        .attr('height', foldedLineHeight);
      leaf.append('line')
        .attr('class', 'd4-line-rule')
        .attr('x1', 12).attr('x2', dim.w - 12)
        .attr('y1', foldedLineHeight / 2).attr('y2', foldedLineHeight / 2);
      const show = (): void => showReadingPreview(node, sentence, index);
      leaf.on('pointerenter', show)
        .on('pointerleave', closeReadingPreview)
        .on('focus', show)
        .on('blur', closeReadingPreview)
        .on('click', (event: MouseEvent) => {
          event.stopPropagation();
          show();
        });
    });
    if (projection.hidden > 0) {
      const hidden = page.append('g')
        .attr('class', 'd4-hidden-count')
        .attr('transform', `translate(0,${48 + projection.shown.length * foldedLineHeight})`)
        .attr('role', 'button')
        .attr('tabindex', 0)
        .attr('aria-label', `Abrir ${node.name}; ${projection.hidden} frases no participan en este grado`)
        .on('click', openPage)
        .on('keydown', (event: KeyboardEvent) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          openPage(event);
        });
      hidden.append('rect').attr('width', dim.w).attr('height', 18);
      hidden.append('text')
        .attr('x', 12).attr('y', 12)
        .text(`${projection.hidden} frase${projection.hidden === 1 ? '' : 's'} fuera de este grado`);
    }
  }

  // Las conectivas pertenecen al mundo y por eso también son SVG. El formulario
  // que las edita es un inspector de interfaz deliberadamente exterior a la
  // cámara; ya no existe una segunda composición gráfica disfrazada de tarjeta.
  for (const relation of relationCards) {
    const { link, x, y } = relation;
    const crossing = link.crossing!;
    if (focusedLink !== undefined && crossing !== focusedRelation) continue;
    const compact = relation.dense;
    const label = link.label?.trim() || 'relación';
    const marker = world.append('g')
      .attr('class', `d4-relation-card${compact ? ' compact' : ''}${crossing === focusedRelation ? ' focused' : ''}`)
      .attr('transform', `translate(${x},${y})`)
      .attr('role', 'button')
      .attr('tabindex', 0)
      .attr('aria-label', `Abrir relación: ${label}`)
      .attr('aria-expanded', String(crossing === focusedRelation));
    marker.append('rect')
      .attr('x', -relation.width / 2)
      .attr('y', -relation.height / 2)
      .attr('width', relation.width)
      .attr('height', relation.height)
      .attr('rx', compact ? branchHitWidth / 2 : 3);
    if (compact) marker.append('circle').attr('r', 6);
    else marker.append('text').attr('text-anchor', 'middle').attr('dy', '0.35em').text(label);
    relationCardViews.set(relation.id, { group: marker });
    const cableX = relation.anchorX;
    const cableY = relation.anchorY;
    makeCardDraggable(marker, relation, () => placeRelationCards(), () => {
      relationOffsets.set(crossing, {
        x: (relation.homeX ?? relation.x) - cableX,
        y: (relation.homeY ?? relation.y) - cableY,
      });
    });
    const open = (event: Event): void => {
      event.stopPropagation();
      if ((event.currentTarget as SVGElement).dataset['d4Dragged'] === 'true') return;
      openRelations.clear();
      openRelations.add(crossing);
      focusedRelation = crossing;
      renderGraphD4(container, data, onClickPage, options);
    };
    marker.on('click', open).on('keydown', (event: KeyboardEvent) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      open(event);
    });
  }

  if (focusedLink !== undefined) {
    const source = data.nodes.find((node) => node.id === endpoint(focusedLink.source));
    const target = data.nodes.find((node) => node.id === endpoint(focusedLink.target));
    const relation = relationCards.find((candidate) => candidate.link.crossing === focusedLink.crossing);
    if (source !== undefined && target !== undefined && relation !== undefined) {
      openExistingRelationInspector(focusedLink, source, target, {
        x: relation.anchorX,
        y: relation.anchorY,
      });
    }
  }

  // Primer encuadre: incluye tarjetas completas y conserva el centro semántico
  // del layout. El margen deja respiración para puertos, flechas y rótulos.
  // No se restringe a 0.25: el botón/rueda aún puede alejarse si el dibujo crece.
  const visibleNodes = data.nodes.filter((node) => thread === null || node.id !== thread.page);
  const boxes = visibleNodes.map((node) => {
    const at = held.get(node.id)!;
    const dim = dims.get(node.id)!;
    return { left: at.x - dim.w / 2, right: at.x + dim.w / 2,
      top: at.y - dim.h / 2, bottom: at.y + dim.h / 2 };
  }).concat(relationCards.map((relation) => ({
    left: relation.x - relation.width / 2,
    right: relation.x + relation.width / 2,
    top: relation.y - relation.height / 2,
    bottom: relation.y + relation.height / 2,
  })));
  const frameAll = (): void => {
    if (boxes.length === 0) return;
    const left = Math.min(...boxes.map((box) => box.left));
    const right = Math.max(...boxes.map((box) => box.right));
    const top = Math.min(...boxes.map((box) => box.top));
    const bottom = Math.max(...boxes.map((box) => box.bottom));
    const margin = 72;
    const scale = Math.min(1, width / (right - left + margin * 2), height / (bottom - top + margin * 2));
    const framed = d3.zoomIdentity
      .translate(width / 2, height / 2)
      .scale(scale)
      .translate(-(left + right) / 2, -(top + bottom) / 2);
    svg.call(zoom.transform, framed);
  };

  const onCentre = (() => frameAll()) as EventListener;
  activeCentreListener = onCentre;
  document.addEventListener('constel:center', onCentre);

  if (focusedLink === undefined && embedded === null) {
    frameAll();
  }
}
