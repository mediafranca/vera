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
let activeDraftObserver: ResizeObserver | null = null;
const relationOffsets = new Map<string, { x: number; y: number }>();

/** Suelta el control global de cámara cuando otra proyección ocupa el mapa. */
export function cleanupGraphD4(): void {
  activeDraftObserver?.disconnect();
  activeDraftObserver = null;
  if (activeCentreListener === null) return;
  document.removeEventListener('constel:center', activeCentreListener);
  activeCentreListener = null;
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
 * Separa en coordenadas de mundo páginas, conectivas y editores.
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

  // El orden ya expresa las anclas del foco (o los barridos por capas). Ahora
  // cada columna se empaqueta exactamente: x vuelve a su grado, el foco queda
  // clavado y ninguna simulación altera el resultado después de dibujarlo.
  for (const [column, nodes] of columns) {
    const total = nodes.reduce((sum, node) => sum + dims.get(node.id)!.h, 0) +
      Math.max(0, nodes.length - 1) * nodeGap;
    let y = (height - total) / 2;
    for (const node of nodes) {
      const dim = dims.get(node.id)!;
      held.set(node.id, { x: centreX + column * columnGap, y: y + dim.h / 2 });
      y += dim.h + nodeGap;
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
    .attr('refX', 9)
    .attr('refY', 0)
    .attr('markerWidth', 7)
    .attr('markerHeight', 7)
    .attr('orient', 'auto')
    .append('path')
    .attr('d', 'M0,-5L10,0L0,5Z');
  const embedded = options.camera?.kind === 'd4' ? options.camera : null;
  let viewport = embedded === null
    ? d3.zoomIdentity
    : d3.zoomIdentity.translate(embedded.x, embedded.y).scale(embedded.k);
  // Páginas, sus títulos, sus líneas, relaciones, editores y cables comparten
  // una sola capa de mundo. Transformar cada foreignObject por separado dejaba
  // a WebKit/Chromium libertad para componer el HTML interno en otra capa: el
  // recinto se desplazaba, pero títulos sticky y franjas podían quedar pegados
  // al viewport. Cambiar el viewBox durante un gesto táctil tampoco sirve: mueve
  // el sistema de coordenadas bajo los dedos y realimenta el pinch en iPad.
  const positionViewportGeometry = (): void => {
    world.attr('transform', viewport.toString());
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
  const makeCardDraggable = (
    handle: d3.Selection<HTMLElement, unknown, null, undefined>,
    rectangle: D4LayoutRect,
    redraw: () => void,
    remember?: () => void,
  ): void => {
    let gesture: { pointer: number; dx: number; dy: number; startX: number; startY: number; moved: boolean } | null = null;
    handle.classed('d4-drag-handle', true)
      .on('pointerdown.d4-drag', (event: PointerEvent) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        const [x, y] = worldPoint(event);
        gesture = { pointer: event.pointerId, dx: rectangle.x - x, dy: rectangle.y - y,
          startX: event.clientX, startY: event.clientY, moved: false };
        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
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
        const element = event.currentTarget as HTMLElement;
        if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId);
        if (gesture.moved) {
          element.dataset['d4Dragged'] = 'true';
          window.setTimeout(() => { delete element.dataset['d4Dragged']; }, 0);
        }
        gesture = null;
      });
  };

  const foldedLines: HTMLElement[] = [];
  const raiseReadingCards = (last?: SVGForeignObjectElement | null): void => {
    const reading = new Set<SVGForeignObjectElement>();
    for (const line of foldedLines) {
      if (!line.classList.contains('hovered') && !line.classList.contains('expanded') &&
          !line.matches(':focus-within')) continue;
      const foreign = line.closest('.d4-card') as SVGForeignObjectElement | null;
      if (foreign !== null && foreign !== last) reading.add(foreign);
    }
    // Primero toda página que esté proyectando texto; al final, la activa. Así
    // ninguna página corriente puede pintar encima de un bloque desplegado.
    for (const foreign of reading) d3.select(foreign).raise();
    if (last !== undefined && last !== null) d3.select(last).raise();
  };
  const clearHoveredLine = (): void => {
    for (const line of foldedLines) line.classList.remove('hovered');
    raiseReadingCards();
  };
  // La caja desplegada es sólo una proyección para leer. El bloque señalado se
  // decide siempre contra las franjas de 11 px que constituyen el mapa, de modo
  // que leer de arriba abajo no queda detenido por la proyección anterior.
  svg.on('pointermove.d4-reading', (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    let pointed: HTMLElement | undefined;
    for (const line of foldedLines) {
      const box = line.getBoundingClientRect();
      if (event.clientX >= box.left && event.clientX <= box.right &&
          event.clientY >= box.top && event.clientY <= box.bottom) pointed = line;
    }
    clearHoveredLine();
    if (pointed === undefined) return;
    pointed.classList.add('hovered');
    const foreign = pointed.closest('.d4-card') as SVGForeignObjectElement | null;
    raiseReadingCards(foreign);
  }).on('pointerleave.d4-reading', clearHoveredLine);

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
    foreign: d3.Selection<SVGForeignObjectElement, unknown, null, undefined>;
  }>();
  const placeRelationCards = (editor?: D4LayoutRect): void => {
    for (const relation of relationCards) {
      relation.x = relation.homeX ?? relation.anchorX;
      relation.y = relation.homeY ?? relation.anchorY;
    }
    const rectangles: D4LayoutRect[] = [...pageRectangles, ...relationCards];
    if (editor !== undefined) rectangles.push(editor);
    layoutD4Rectangles(rectangles, Math.max(nodeGap, branchHitWidth));
    for (const relation of relationCards) {
      const view = relationCardViews.get(relation.id);
      if (view === undefined) continue;
      view.foreign
        .attr('x', relation.x - relation.width / 2)
        .attr('y', relation.y - relation.height / 2)
        .attr('width', relation.width)
        .attr('height', relation.height);
    }
  };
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
    const forward = a.x <= b.x;
    const x1 = a.x + (forward ? ad.w / 2 : -ad.w / 2);
    const x2 = b.x + (forward ? -bd.w / 2 : bd.w / 2);
    const y1 = lineY(source, link);
    const y2 = targetY(target, link);
    const tension = Math.max(90, Math.abs(x2 - x1) * 0.46);
    const routed = isFocused
      ? routeD4Edge(x1, height / 2, x2, height / 2, 0, true)
      : routeD4Edge(x1, y1, x2, y2, tension);
    const route = routed.path;
    const path = world.append('path')
      .attr('class', `d4-branch ${link.kind ?? 'reference'}${isFocused ? ' focused' : focusedLink === undefined ? '' : ' context'}`)
      .attr('d', route);
    path.attr('marker-end', 'url(#d4-relation-arrow)');
    if (link.explanation !== undefined) path.append('title').text(link.explanation);
    const openRelation = async (): Promise<void> => {
      // Una referencia y su conectiva pueden llegar como dos aristas derivadas
      // de la misma pareja. Pulsar la gris debe abrir la conectiva existente,
      // no intentar crear un duplicado que el dominio rechaza correctamente.
      let crossing = link.crossing ?? crossingBetween(visibleData, source.id, target.id)?.crossing;
      if (crossing === undefined && options.relations?.createRelation !== undefined) {
        // Una conectiva no puede existir vacía. El toque sólo abre el lugar de
        // escritura; el acto canónico nace al decir qué relación hay.
        svg.selectAll('.d4-relation-draft-card').remove();
        const draft = world.append('foreignObject')
          .attr('class', 'd4-relation-draft-card')
          .attr('x', routed.midpoint.x - 180)
          .attr('y', routed.midpoint.y - 64)
          .attr('width', 360)
          .attr('height', 128)
          .style('overflow', 'visible');
        const article = draft.append<HTMLElement>('xhtml:article')
          .attr('class', 'd4-relation expanded')
          .style('width', '360px')
          .style('height', '128px')
          .style('font-family', options.fontFamily ?? 'system-ui, sans-serif');
        article.on('pointerdown', (event: Event) => event.stopPropagation());
        const draftHeader = article.append<HTMLElement>('header');
        draftHeader.append('span')
          .attr('class', 'd4-relation-direction')
          .text(`${source.name} → ${target.name}`);
        const type = article.append<HTMLSelectElement>('select')
          .attr('class', 'd4-relation-type')
          .attr('aria-label', 'Tipo de relación');
        type.append('option').attr('value', '').text('Sin tipificar');
        for (const name of options.relations.types ?? []) type.append('option').attr('value', name).text(name);
        const editor = article.append<HTMLTextAreaElement>('textarea')
          .attr('class', 'd4-relation-empty')
          .attr('aria-label', 'Escribir la relación')
          .attr('placeholder', 'Escribe qué relación hay entre estas páginas…')
          .attr('rows', 3);
        const draftWidth = Math.max(360, article.node()?.scrollWidth ?? 360);
        const draftHeight = Math.max(128, article.node()?.scrollHeight ?? 128);
        const draftRectangle: D4LayoutRect = {
          id: `editor:${source.id}:${target.id}`,
          x: routed.midpoint.x,
          y: routed.midpoint.y,
          anchorX: routed.midpoint.x,
          anchorY: routed.midpoint.y,
          homeX: routed.midpoint.x,
          homeY: routed.midpoint.y,
          width: draftWidth,
          height: draftHeight,
          fixed: false,
        };
        const placeDraft = (): void => {
          placeRelationCards(draftRectangle);
          draft
            .attr('x', draftRectangle.x - draftRectangle.width / 2)
            .attr('y', draftRectangle.y - draftRectangle.height / 2)
            .attr('width', draftRectangle.width)
            .attr('height', draftRectangle.height);
        };
        makeCardDraggable(draftHeader, draftRectangle, placeDraft);
        placeDraft();
        activeDraftObserver?.disconnect();
        activeDraftObserver = new ResizeObserver(() => {
          draftRectangle.width = Math.max(360, article.node()?.scrollWidth ?? 360);
          draftRectangle.height = Math.max(128, article.node()?.scrollHeight ?? 128);
          placeDraft();
        });
        activeDraftObserver.observe(article.node()!);
        let saving = false;
        const save = async (): Promise<void> => {
          const content = editor.property('value').trim();
          if (saving || content === '') return;
          saving = true;
          editor.property('disabled', true);
          const term = type.property('value').trim() || undefined;
          crossing = await options.relations!.createRelation!(source.id, target.id, content, term) ?? undefined;
          if (crossing === undefined) {
            saving = false;
            editor.property('disabled', false).node()?.focus();
            return;
          }
          activeDraftObserver?.disconnect();
          activeDraftObserver = null;
          relationOffsets.set(crossing, {
            x: (draftRectangle.homeX ?? draftRectangle.anchorX) - routed.midpoint.x,
            y: (draftRectangle.homeY ?? draftRectangle.anchorY) - routed.midpoint.y,
          });
          focusedRelation = crossing;
          openRelations.clear();
          openRelations.add(crossing);
          await options.relations?.refresh?.();
        };
        editor.on('blur', () => void save());
        editor.on('keydown', (event: KeyboardEvent) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') void save();
        });
        window.setTimeout(() => editor.node()?.focus(), 0);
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
        ? `Crear relación hacia ${target.name}`
        : `Abrir relación${link.label?.trim() ? `: ${link.label}` : ''}`)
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
      const expanded = openRelations.has(link.crossing);
      const blocks = link.blocks ?? [];
      const dense = denseRelations.has(link.crossing);
      const relationWidth = expanded
        ? (focusedLink === undefined ? 360 : Math.max(300, Math.min(420, width - boxWidth * 2 - 72)))
        : dense ? branchHitWidth : 190;
      const relationHeight = expanded
        ? Math.min(height * 0.8, Math.max(118, 76 + blocks.length * 48))
        : dense ? branchHitWidth : 36;
      const cableX = routed.midpoint.x;
      const cableY = routed.midpoint.y;
      const offset = relationOffsets.get(link.crossing) ?? { x: 0, y: 0 };
      relationCards.push({
        id: `relation:${link.crossing}`,
        link,
        source,
        x: cableX + offset.x,
        y: cableY + offset.y,
        anchorX: cableX,
        anchorY: cableY,
        homeX: cableX + offset.x,
        homeY: cableY + offset.y,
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
    const foreign = world.append('foreignObject')
      .attr('class', 'd4-card')
      .attr('x', pos.x - dim.w / 2).attr('y', pos.y - dim.h / 2)
      .attr('width', dim.w).attr('height', dim.h);
    foreign.style('overflow', 'visible');
    const card = foreign.append<HTMLElement>('xhtml:article')
      .attr('class', `d4-page${node.trail === true ? ' trail-node' : ''}${node.central ? ' focus' : ''}${
        focusedLink === undefined || node.id === endpoint(focusedLink.source) || node.id === endpoint(focusedLink.target)
          ? ''
          : ' relation-context'
      }`)
      .style('width', `${dim.w}px`)
      // El foreignObject crece para alojar la tarjeta escalada, pero el HTML
      // debe conservar su caja de layout original. Con `height: 100%`, Safari
      // resolvía primero la altura contra el viewport ya ampliado y luego
      // volvía a aplicar `scale(k)`: la tarjeta crecía k² sólo en vertical.
      .style('height', `${dim.h}px`)
      .style('transform-origin', '0 0')
      .style('font-family', options.fontFamily ?? 'system-ui, sans-serif');
    const focusNow = (): void => {
      // La navegación trae después el nuevo vecindario, pero el gesto no debe
      // esperar dos lecturas de red para acusar recibo. Marcamos el nuevo foco
      // sobre el mapa que ya está en la mano; drawGraph lo sustituirá por el
      // vecindario canónico cuando llegue.
      svg.selectAll<HTMLElement, unknown>('.d4-page').classed('focus', false);
      card.classed('focus', true);
    };
    card.append('h2')
      .attr('role', 'button')
      .attr('tabindex', 0)
      .on('click', (event: MouseEvent) => {
        if (!event.defaultPrevented) {
          focusNow();
          onClickPage(node.id);
        }
      })
      .on('keydown', (event: KeyboardEvent) => {
        if (event.key === 'Enter' || event.key === ' ') {
          focusNow();
          onClickPage(node.id);
        }
      })
      .text(node.name);
    const body = card.append('div').attr('class', 'd4-lines');
    const projection = projections.get(node.id)!;
    for (const line of projection.shown) {
      const leaf = body.append('div')
        .attr('class', line.gloss ? 'd4-line gloss' : 'd4-line')
        .attr('data-block', line.block)
        .attr('tabindex', 0)
        .attr('aria-label', `Ampliar: ${line.text}`);
      foldedLines.push(leaf.node()!);
      leaf.on('focusin', () => raiseReadingCards(foreign.node()));
      const content = leaf.append('div')
        .attr('class', 'd4-line-content')
        .html(renderMarkdown(line.text));
      let readingGesture: { pointer: number; y: number; scrollTop: number } | undefined;
      content.on('pointerdown', (event: PointerEvent) => {
        if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
        event.stopPropagation();
        const element = event.currentTarget as HTMLElement;
        readingGesture = { pointer: event.pointerId, y: event.clientY, scrollTop: element.scrollTop };
        element.setPointerCapture(event.pointerId);
      });
      content.on('pointermove', (event: PointerEvent) => {
        if (readingGesture?.pointer !== event.pointerId) return;
        event.preventDefault();
        event.stopPropagation();
        const element = event.currentTarget as HTMLElement;
        // El SVG debe conservar `touch-action: none` para que D4 pueda
        // desplazarse libremente. Dentro de una lectura abierta, por tanto,
        // reproducimos el scroll de manera explícita: un píxel del dedo es un
        // píxel de texto, en ambas direcciones, sin el salto del zoom al soltar.
        element.scrollTop = readingGesture.scrollTop + readingGesture.y - event.clientY;
      });
      const finishReadingGesture = (event: PointerEvent): void => {
        if (readingGesture?.pointer !== event.pointerId) return;
        event.stopPropagation();
        const element = event.currentTarget as HTMLElement;
        if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId);
        readingGesture = undefined;
      };
      content.on('pointerup', finishReadingGesture);
      content.on('pointercancel', finishReadingGesture);
      content.on('wheel', (event: WheelEvent) => event.stopPropagation());
      leaf.on('pointerdown', (event: PointerEvent) => {
        if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
        touchStarts.set(event.pointerId, { x: event.clientX, y: event.clientY });
      });
      leaf.on('pointerup', (event: PointerEvent) => {
        if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
        if (movedSince(event)) return;
        event.preventDefault();
        const element = event.currentTarget as HTMLElement;
        const open = element.classList.toggle('expanded');
        if (open) {
          for (const sibling of foldedLines) {
            if (sibling !== element) sibling.classList.remove('expanded');
          }
          raiseReadingCards(foreign.node());
        } else {
          element.blur();
          raiseReadingCards();
        }
      });
      leaf.on('pointercancel', (event: PointerEvent) => {
        touchStarts.delete(event.pointerId);
      });
    }
    if (projection.hidden > 0) {
      body.append('button')
        .attr('class', 'd4-hidden-count')
        .attr('type', 'button')
        .attr('aria-label', `Abrir ${node.name}; ${projection.hidden} frases no participan en este grado`)
        .on('click', (event: MouseEvent) => {
          if (!event.defaultPrevented) {
            focusNow();
            onClickPage(node.id);
          }
        })
        .text(`${projection.hidden} frase${projection.hidden === 1 ? '' : 's'} fuera de este grado`);
    }
  }

  // Las conectivas se pintan al final: son contenido situado entre páginas y,
  // cuando se abren, deben quedar delante de ambas sin cambiar su layout.
  for (const relation of relationCards) {
    const { link, source, x, y } = relation;
    const crossing = link.crossing!;
    if (focusedLink !== undefined && crossing !== focusedRelation) continue;
    const expanded = openRelations.has(crossing);
    const compact = relation.dense && !expanded;
    const blocks = link.blocks ?? [];
    const relationWidth = relation.width;
    const relationHeight = relation.height;
    const foreign = world.append('foreignObject')
      .attr('class', `d4-relation-card${expanded ? ' expanded' : ''}${compact ? ' compact' : ''}`)
      .attr('x', x - relationWidth / 2)
      .attr('y', y - relationHeight / 2)
      .attr('width', relationWidth)
      .attr('height', relationHeight)
      .style('overflow', 'visible');
    const card = foreign.append<HTMLElement>('xhtml:article')
      .attr('class', `d4-relation${expanded ? ' expanded' : ''}${compact ? ' compact' : ''}`)
      .style('width', `${relationWidth}px`)
      .style('height', `${relationHeight}px`)
      .style('transform-origin', '0 0')
      .style('font-family', options.fontFamily ?? 'system-ui, sans-serif');
    relationCardViews.set(relation.id, { foreign });
    const resizeRelation = (): void => {
      if (!expanded) return;
      const maximum = height * 0.8;
      const required = Math.max(118, card.node()?.scrollHeight ?? relationHeight);
      const nextHeight = Math.min(maximum, required);
      relation.height = nextHeight;
      card.style('height', `${nextHeight}px`);
      placeRelationCards();
    };
    const stopMapGesture = (event: Event): void => event.stopPropagation();
    card.on('pointerdown', stopMapGesture).on('wheel', stopMapGesture);
    const head = card.append('header');
    const cableX = relation.anchorX;
    const cableY = relation.anchorY;
    makeCardDraggable(head, relation, () => placeRelationCards(), () => {
      relationOffsets.set(crossing, {
        x: (relation.homeX ?? relation.x) - cableX,
        y: (relation.homeY ?? relation.y) - cableY,
      });
    });
    const compactLabel = link.label?.trim() || 'relación';
    head.append('button')
      .attr('type', 'button')
      .attr('class', 'd4-relation-title')
      .attr('aria-label', compact ? `Abrir relación: ${compactLabel}` : null)
      .attr('aria-expanded', String(expanded))
      .on('click', (event: MouseEvent) => {
        event.stopPropagation();
        if ((event.currentTarget as HTMLElement).closest('header')?.dataset['d4Dragged'] === 'true') return;
        if (expanded) {
          openRelations.delete(crossing);
          if (focusedRelation === crossing) focusedRelation = null;
        } else {
          openRelations.clear();
          openRelations.add(crossing);
          focusedRelation = crossing;
        }
        renderGraphD4(container, data, onClickPage, options);
      })
      .text(compactLabel);
    if (!expanded) continue;
    head.append('span').attr('class', 'd4-relation-direction').text(`${source.name} → ${link.targetTitle ?? ''}`);
    const type = card.append<HTMLSelectElement>('select')
      .attr('class', 'd4-relation-type')
      .attr('aria-label', 'Tipo de relación');
    type.append('option').attr('value', '').text('Sin tipificar');
    const types = new Set(options.relations?.types ?? []);
    if (link.label?.trim()) types.add(link.label.trim());
    for (const name of types) type.append('option').attr('value', name).text(name);
    type.property('value', link.label?.trim() ?? '');
    if (options.relations?.setType === undefined) type.property('disabled', true);
    else type.on('change', async () => {
      const roots = blocks.filter((block) => block.parent === null).sort((a, b) => a.position - b.position);
      const content = roots[0]?.content ?? link.explanation ?? '';
      const term = type.property('value').trim() || undefined;
      if (await options.relations!.setType!(crossing, content, term)) {
        link.label = term ?? null;
        await options.relations?.refresh?.();
      }
    });
    const outline = card.append('div').attr('class', 'd4-relation-outline');
    const byParent = new Map<string | null, typeof blocks>();
    for (const block of blocks) {
      const siblings = byParent.get(block.parent) ?? [];
      siblings.push(block);
      byParent.set(block.parent, siblings);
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
          resizeRelation();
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
        .attr('rows', 3);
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
      // El editor aparece como consecuencia directa del toque en el cable. El
      // foco diferido espera a que el foreignObject entre al árbol de WebKit.
      window.setTimeout(() => empty.node()?.focus(), 0);
      resizeRelation();
    }
    if (options.relations?.createBlock !== undefined) {
      card.append('button')
        .attr('type', 'button')
        .attr('class', 'd4-relation-add')
        .on('click', async (event: MouseEvent) => {
          event.stopPropagation();
          const roots = blocks.filter((block) => block.parent === null);
          await options.relations!.createBlock!(crossing, source.id, null, roots.length);
        })
        .text('Añadir bloque');
    }
    resizeRelation();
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
  });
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
