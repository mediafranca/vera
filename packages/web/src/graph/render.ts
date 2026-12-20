import * as d3 from "d3";
import type { EmbeddedMapCamera, EmbeddedMapPlanarCamera } from "@vera/core";
import type { GraphData, GraphLink, GraphNode, GraphResource } from "./types.ts";
import { is } from "../bindings.ts";
import { type Moving, runs, spineForce, straightenableRuns } from "./spine.ts";
import { conceptGravity } from './concept-gravity.ts';
import { proximityExplanation } from './proximity.ts';
import { graphBalance, graphBalanceNeedsLayout, VERA_GRAPH_BALANCE } from './balance.ts';
import { externalResourcesForMap } from './external-resources.ts';

/**
 * El hilo de un recorrido sobre el mapa.
 *
 * Mientras un recorrido está abierto, su propia página deja de dibujarse como un
 * nodo y se dibuja como el hilo que pasa por los suyos: un argumento no está *al
 * lado* de sus premisas sino *entre* ellas, y un nodo con doce aristas saliendo
 * hacia sus paradas dibuja lo contrario de lo que el recorrido dice.
 * @guarantee TheTrailsNodeBecomesTheThread.
 *
 * Los tramos no son aristas: no cambian distancias, ni grados, ni qué páginas
 * caen dentro de un vecindario. Afirmar algo sobre dos sitios y acercarlos son
 * dos cosas, y sólo la segunda cambiaría el mapa de quien no leyó el argumento.
 * @guarantee AThreadIsNotAnEdge.
 *
 * Con una excepción que dura lo que dura la lectura: mientras el recorrido está
 * abierto, sus paradas llevan encima dos resortes flojos que las enderezan un
 * poco —ver `spine.ts`—. Es una fuerza de la vista y no del grafo: no toca el
 * vecindario de nadie, y no está puesta cuando el recorrido no lo está.
 * @guarantee TheThreadStraightensWhileItIsRead.
 */
export interface ThreadSettings {
  /** La página del recorrido, que es la que se esconde. */
  page: string;
  /** Sus paradas en orden. `page` nulo es un puente cortado. */
  stops: { page: string | null; ordinal: number }[];
  /** De qué clase es cada tramo. Uno menos que paradas. */
  kinds: ("by_path" | "across_open_ground")[];
}

export interface RenderSettings {
  chargeStrength?: number;
  linkDistance?: number;
  history?: string[];
  dark?: boolean;
  fontFamily?: string;
  showEdges?: boolean;
  showTitles?: boolean;
  /** La página se representa por su título o por una magnitud circular/esférica. */
  representation?: 'title' | 'node';
  /** Acabado de la magnitud circular/esférica. */
  nodeFinish?: 'radial' | 'flat';
  fontSize?: number;
  thread?: ThreadSettings | null;
  /** Hace orbitar lentamente la cámara 3D alrededor del eje vertical. */
  autoRotate?: boolean;
  /** Conserva hacia dónde se mira cuando una entrega progresiva amplía el mapa. */
  preserveDirection?: boolean;
  /** Abre el diálogo seguro de un satélite externo. */
  openExternalResource?: (url: string) => void;
  /** Cámara declarada por una incrustación; si falta, el mapa se encuadra solo. */
  camera?: EmbeddedMapCamera;
}

// ── Title-mode constants ──
const PAD_X = 0;
const PAD_Y = 0;
const FONT_MIN = 10;
const FONT_MAX = 18;
const BLOCKS_MIN = 1;
const BLOCKS_MAX = 100;
let cloudSerial = 0;

/** El percentil alto da contraste sin dejar que una página enorme aplaste al resto. */
export function graphSizeReference(nodes: Pick<GraphNode, 'blockCount'>[]): number {
  const counts = nodes.map((node) => Math.max(1, node.blockCount ?? 1)).sort((a, b) => a - b);
  if (counts.length === 0) return 1;
  return counts[Math.floor((counts.length - 1) * 0.9)] ?? 1;
}

/**
 * Radio de interfaz para una página.
 *
 * La raíz cuadrada hace que el área visible siga al contenido. El percentil 90
 * ocupa todo el rango y los valores mayores se saturan: una cola larga no vuelve
 * casi idénticas a las páginas pequeñas y medianas.
 */
export function planarNodeRadius(blockCount = 1, reference = 100): number {
  const ratio = Math.min(1, Math.max(0, blockCount / Math.max(1, reference)));
  return 4 + 24 * Math.sqrt(ratio);
}

function titleFontSize(d: GraphNode): number {
  if (d.central) return FONT_MAX;
  const count = d.blockCount ?? BLOCKS_MIN;
  const t = Math.min(1, Math.max(0, (count - BLOCKS_MIN) / (BLOCKS_MAX - BLOCKS_MIN)));
  return FONT_MIN + (FONT_MAX - FONT_MIN) * Math.sqrt(t);
}

function scaledTitleFontSize(d: GraphNode, base: number): number {
  if (d.central) return base + 8;
  const count = d.blockCount ?? BLOCKS_MIN;
  const t = Math.min(1, Math.max(0, (count - BLOCKS_MIN) / (BLOCKS_MAX - BLOCKS_MIN)));
  return base + 8 * Math.sqrt(t);
}

// ── Max label width before wrapping ──
// Setenta caracteres en una sola línea era casi una frase: un nombre largo
// atravesaba el mapa y empujaba a todos los demás. Al partirse antes, la caja es
// más compacta y quedan más nombres legibles en el mismo sitio.
const MAX_LABEL_CHARS = 24;

/** El aire entre dos nombres. Sin él se tocan, y tocarse ya se lee como uno. */
const COLLISION_PAD = 6;

/** Sitio estable de un recurso alrededor de la página en foco. */
export function resourceOrbit(index: number, total = 12): { x: number; y: number; z: number } {
  const count = Math.max(1, Math.min(12, total));
  const ring = Math.floor(index / count);
  const within = index % count;
  const angle = (within / count) * Math.PI * 2 + ring * 0.31;
  const radius = 82 + ring * 28;
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, z: (within % 3 - 1) * 8 };
}

/**
 * Proyecta un recurso en pantalla sin escalar su órbita con el zoom del grafo.
 *
 * El recurso es un destino de la página en foco, no una página distante del
 * mapa. Si su radio y su arista viven dentro del mundo ampliable, al encuadrar
 * un vecindario grande se reducen hasta desaparecer. La página sigue la cámara;
 * el pequeño signo que declara su salida web conserva tamaño de interfaz.
 */
export function resourceScreenPosition(
  index: number,
  total: number,
  focus: { x: number; y: number },
  transform: PlanarTransform,
): { focusX: number; focusY: number; x: number; y: number } {
  const centre = {
    x: focus.x * transform.k + transform.x,
    y: focus.y * transform.k + transform.y,
  };
  const offset = resourceOrbit(index, total);
  return {
    focusX: centre.x,
    focusY: centre.y,
    x: centre.x + offset.x,
    y: centre.y + offset.y,
  };
}

type NodeDimensions = Map<string, { w: number; h: number }>;

export interface PlanarViewport {
  width: number;
  height: number;
  padding: number;
}

export interface PlanarTransform {
  x: number;
  y: number;
  k: number;
}

/**
 * Mantiene las cajas tipográficas dentro de la cámara vigente sin tocar su zoom.
 *
 * La lente cambia posiciones, no la decisión de cuánto acercó la persona. Por
 * eso se acotan las coordenadas del mundo que ya está bajo esa cámara en vez de
 * recalcular su escala. Si una etiqueta fuese mayor que el recinto disponible,
 * se centra en ese eje: ningún desplazamiento podría hacerla caber completa.
 */
export function containPlanarNodes(
  nodes: GraphNode[],
  dims: NodeDimensions,
  viewport: PlanarViewport,
  transform: PlanarTransform,
): void {
  if (transform.k <= 0 || viewport.width <= 0 || viewport.height <= 0) return;
  const left = (viewport.padding - transform.x) / transform.k;
  const right = (viewport.width - viewport.padding - transform.x) / transform.k;
  const top = (viewport.padding - transform.y) / transform.k;
  const bottom = (viewport.height - viewport.padding - transform.y) / transform.k;

  for (const node of nodes) {
    const box = dims.get(node.id) ?? { w: 40, h: 16 };
    const minX = left + box.w / 2;
    const maxX = right - box.w / 2;
    const minY = top + box.h / 2;
    const maxY = bottom - box.h / 2;
    const x = node.x ?? (left + right) / 2;
    const y = node.y ?? (top + bottom) / 2;
    node.x = minX <= maxX ? Math.min(maxX, Math.max(minX, x)) : (left + right) / 2;
    node.y = minY <= maxY ? Math.min(maxY, Math.max(minY, y)) : (top + bottom) / 2;
  }
}

/**
 * Compone cerca los componentes sin conectarlos.
 *
 * La simulación de fuerzas no sabe que dos componentes pertenecen al mismo
 * dibujo: sin un enlace que los sujete, uno puede acabar muy lejos del otro. El
 * encuadre entonces hace lo correcto geométricamente y lo incorrecto para la
 * lectura: reduce todo hasta que los nombres del componente denso son una mota.
 *
 * Aquí no se añade ninguna arista ni se cambia la forma interior de un
 * componente. Sólo se trasladan sus cajas completas a una columna compacta,
 * con el mayor primero y los demás centrados debajo.
 */
export function compactDisconnectedComponents(
  nodes: GraphNode[],
  links: GraphLink[],
  dims: NodeDimensions,
): number {
  if (nodes.length < 2) return nodes.length;

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const adjacent = new Map(nodes.map((node) => [node.id, new Set<string>()]));
  const endpoint = (value: string | GraphNode): string =>
    typeof value === 'string' ? value : value.id;
  for (const link of links) {
    const source = endpoint(link.source);
    const target = endpoint(link.target);
    if (!byId.has(source) || !byId.has(target)) continue;
    adjacent.get(source)?.add(target);
    adjacent.get(target)?.add(source);
  }

  const unseen = new Set(nodes.map((node) => node.id));
  const components: GraphNode[][] = [];
  while (unseen.size > 0) {
    const first = unseen.values().next().value as string;
    const pending = [first];
    const component: GraphNode[] = [];
    unseen.delete(first);
    while (pending.length > 0) {
      const id = pending.pop()!;
      const node = byId.get(id);
      if (node !== undefined) component.push(node);
      for (const neighbour of adjacent.get(id) ?? []) {
        if (!unseen.delete(neighbour)) continue;
        pending.push(neighbour);
      }
    }
    components.push(component);
  }
  if (components.length < 2) return components.length;

  const bounds = (component: GraphNode[]) => {
    const boxes = component.map((node) => {
      const box = dims.get(node.id) ?? { w: 40, h: 16 };
      const x = node.x ?? 0;
      const y = node.y ?? 0;
      return { left: x - box.w / 2, right: x + box.w / 2,
        top: y - box.h / 2, bottom: y + box.h / 2 };
    });
    return {
      left: Math.min(...boxes.map((box) => box.left)),
      right: Math.max(...boxes.map((box) => box.right)),
      top: Math.min(...boxes.map((box) => box.top)),
      bottom: Math.max(...boxes.map((box) => box.bottom)),
    };
  };

  components.sort((a, b) => b.length - a.length);
  const measured = components.map((component) => ({ component, box: bounds(component) }));
  const widest = Math.max(...measured.map(({ box }) => box.right - box.left));
  const gap = Math.max(36, COLLISION_PAD * 6);
  let top = 0;
  for (const { component, box } of measured) {
    const width = box.right - box.left;
    const dx = (widest - width) / 2 - box.left;
    const dy = top - box.top;
    for (const node of component) {
      node.x = (node.x ?? 0) + dx;
      node.y = (node.y ?? 0) + dy;
    }
    top += box.bottom - box.top + gap;
  }

  return components.length;
}

/** Split text into lines respecting word boundaries and max char width. */
function wrapText(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (current && (current.length + 1 + word.length) > maxChars) {
      lines.push(current);
      current = word;
    } else {
      current = current ? current + " " + word : word;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [text];
}

// ── History ring config ──
// Track listeners for cleanup on re-render
let active2dListeners: { event: string; fn: EventListener }[] = [];
let governGraphBalance: ((value: number, final: boolean) => void) | null = null;

/** Cambia las fuerzas del mapa montado sin volver a pedir ni reconstruir sus datos. */
export function setGraph2DBalance(value: number, final = false): void {
  governGraphBalance?.(value, final);
}

/**
 * Dónde quedó cada nodo, entre un dibujo y el siguiente.
 *
 * @guarantee TheMapHoldsItsPositions. La simulación de fuerzas se corría entera
 * en cada repintado, así que colapsar el panel, redimensionarlo o volver a una
 * página vecina reordenaba el mapa completo. El costo era real —se notaba como
 * lag sobre un corpus de este tamaño— pero no es la razón principal: un mapa que
 * se reacomoda mientras uno lo mira no se puede recordar, y un mapa que no se
 * recuerda es una imagen y no un lugar. Reconocer una región por su forma es
 * para lo que sirve dibujarla.
 */
const positions = new Map<string, { x: number; y: number }>();

/** El encuadre. Se conserva por lo mismo: volver no debe reencuadrar. */
let heldTransform: d3.ZoomTransform | null = null;

/** La cámara 2D que «Copiar incrustación» puede escribir como fuente. */
export function graph2DCamera(): EmbeddedMapPlanarCamera | null {
  return heldTransform === null
    ? null
    : { kind: '2d', x: heldTransform.x, y: heldTransform.y, k: heldTransform.k };
}

/**
 * Qué acomodo está corriendo, para que sólo corra el último.
 *
 * El mapa se vacía y se vuelve a dibujar entero en cada repintado, y un bucle de
 * animación no sabe que el SVG que estaba moviendo ya no está en el documento.
 * Cada acomodo se queda con su número al empezar y se calla en cuanto deja de ser
 * el vigente.
 */
let relaxing = 0;

/**
 * Y qué recorrido quedó ya acomodado.
 *
 * Aparte de `framed`, y la distinción costó una prueba en el navegador: encuadrar
 * ocurre en el primer dibujo y acomodarse tarda un segundo y medio, durante el
 * cual el mapa se vuelve a dibujar —llega lo derivado, llega la tipografía—. Si el
 * acomodo se diera por hecho al encuadrar, el repintado siguiente lo cancelaría y
 * el que viniera después se creería que ya pasó: el hilo se quedaba tal cual y no
 * se movía nada. Se anota al terminar, así que un repintado en medio lo reanuda.
 */
let straightened: string | null = null;

/** Olvida lo colocado. Para cuando el grafo cambia de centro de verdad. */
export function forgetPositions(): void {
  positions.clear();
  heldTransform = null;
  // Y el encuadre del recorrido: si las posiciones son otras, el que había ya no
  // encuadraba nada. Ni el acomodo, por lo mismo.
  framed = null;
  straightened = null;
}

/** Señala un nodo desde fuera, para que abrir una página lo marque en el mapa. */
export function selectNode(id: string | null): void {
  selected = id;
}

/** El nodo señalado ahora mismo. Se conserva entre dibujos, como las posiciones. */
let selected: string | null = null;
/** El último que se llevó al centro, para no volver a hacerlo en cada repintado. */
let centred: string | null = null;
/** Y el último recorrido que se encuadró, por la misma razón. */
let framed: string | null = null;

export function renderGraph(
  container: HTMLElement,
  data: GraphData,
  onClickPage: (pageName: string) => void,
  settings: RenderSettings = {}
) {
  let balance = graphBalance(VERA_GRAPH_BALANCE);
  let graphLens = balance.lens;
  governGraphBalance = null;
  // Clean up previous listeners
  for (const { event, fn } of active2dListeners) {
    document.removeEventListener(event, fn);
  }
  active2dListeners = [];

  container.innerHTML = "";

  const width = container.clientWidth;
  const height = container.clientHeight;
  if (heldTransform === null && settings.camera?.kind === '2d') {
    heldTransform = d3.zoomIdentity
      .translate(settings.camera.x, settings.camera.y)
      .scale(settings.camera.k);
  }
  const svg = d3
    .select(container)
    .append("svg")
    .attr("width", width)
    .attr("height", height)
    .attr("viewBox", [0, 0, width, height])
    .attr("role", "img")
    .attr("aria-label", "Visualización del grafo de conocimiento");

  const showEdges = settings.showEdges ?? true;
  const fontSize = settings.fontSize ?? 12;
  const representation = settings.representation ?? 'title';
  const nodeFinish = settings.nodeFinish ?? 'radial';
  const sizeReference = graphSizeReference(data.nodes);

  const g = svg.append("g");
  let placeResources = (_transform: d3.ZoomTransform): void => undefined;
  const zoomBehavior = d3.zoom<SVGSVGElement, unknown>()
    .scaleExtent([0.2, 5])
    .on("zoom", (event) => {
      heldTransform = event.transform;
      g.attr("transform", event.transform);
      placeResources(event.transform);
    });
  svg.call(zoomBehavior as any);

  // Listen for external zoom/center events from the controls toolbar
  const onZoom = ((e: CustomEvent) => {
    if (e.detail === "in") {
      svg.transition().duration(300).call(zoomBehavior.scaleBy as any, 1.5);
    } else {
      svg.transition().duration(300).call(zoomBehavior.scaleBy as any, 0.67);
    }
  }) as EventListener;
  let frameAll = (): void => undefined;
  const onCenter = (() => frameAll()) as EventListener;
  document.addEventListener("constel:zoom", onZoom);
  document.addEventListener("constel:center", onCenter);
  active2dListeners = [
    { event: "constel:zoom", fn: onZoom },
    { event: "constel:center", fn: onCenter },
  ];

  // Theme colors — read CSS variables from #vera-root, fall back to defaults
  const dark = settings.dark ?? false;
  const rootEl = document.getElementById("vera-root");
  const cs = rootEl ? getComputedStyle(rootEl) : null;
  const cssVar = (name: string, fallback: string) =>
    cs?.getPropertyValue(name).trim() || fallback;
  // Todo color sale de los tokens, que es lo que hace que el mapa siga al tema
  // que se elija sin tener una paleta propia escondida aquí. `--border` no
  // existe y nunca existió: la línea del tema es `--rule`.
  const colors = {
    nodeCentral: cssVar("--node-central", dark ? "#4a9ade" : "#045591"),
    // Los nombres corrientes van atenuados a propósito: lo que se busca en un
    // mapa es lo excepcional, y si todo pesa igual no destaca nada.
    textNormal: cssVar("--node-text", dark ? "#acc8af" : "#393a3c"),
    linkStroke: cssVar("--link-stroke", dark ? "#7b767a" : "#767c7a"),
    hoverAccent: cssVar("--accent", dark ? "#4a9ade" : "#045591"),
    visited: cssVar("--warm", "#ef7a1c"),
    // Las dos direcciones. Son los mismos tokens que pintan el filete de «La
    // nombran» y «Nombra a» al pie de una página: quien aprendió el código
    // leyendo lo reconoce aquí sin que nadie se lo explique.
    linkIn: cssVar("--link-in", dark ? "#6fa8d0" : "#045591"),
    linkOut: cssVar("--link-out", dark ? "#ee895d" : "#a84a0b"),
  };
  const cssNumber = (name: string, fallback: number, min: number, max: number): number => {
    const parsed = Number.parseFloat(cssVar(name, String(fallback)));
    return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
  };
  const mapStyle = {
    cloudCoreOpacity: cssNumber('--map-cloud-core-opacity', 0.62, 0, 1),
    cloudMiddleOffset: cssNumber('--map-cloud-middle-offset', 66, 0, 100),
    cloudMiddleOpacity: cssNumber('--map-cloud-middle-opacity', 0.4, 0, 1),
    edgeWidth: cssNumber('--map-edge-width', 1, 0.1, 12),
    focusedEdgeWidth: cssNumber('--map-focused-edge-width', 1.5, 0.1, 16),
    nodeOutlineWidth: cssNumber('--map-node-outline-width', 1.6, 0.1, 16),
  };

  /*
   * Un borde de nube sin desenfocar cientos de superficies por cuadro.
   *
   * `filter: blur()` obliga a rasterizar y filtrar cada nodo mientras la cámara
   * o la simulación se mueven. Un gradiente radial hace la misma caída de alfa
   * durante el relleno normal de SVG y se comparte entre todos los nodos del
   * mismo color.
   */
  const cloudDefs = svg.append('defs');
  const cloudPrefix = `vera-cloud-${++cloudSerial}`;
  const cloudFills = new Map<string, string>();
  const cloudFill = (color: string): string => {
    const held = cloudFills.get(color);
    if (held !== undefined) return held;
    const id = `${cloudPrefix}-${cloudFills.size}`;
    const gradient = cloudDefs.append('radialGradient').attr('id', id);
    gradient.append('stop').attr('offset', '0%').attr('stop-color', color).attr('stop-opacity', mapStyle.cloudCoreOpacity);
    gradient.append('stop').attr('offset', `${mapStyle.cloudMiddleOffset}%`).attr('stop-color', color).attr('stop-opacity', mapStyle.cloudMiddleOpacity);
    gradient.append('stop').attr('offset', '100%').attr('stop-color', color).attr('stop-opacity', 0);
    const value = `url(#${id})`;
    cloudFills.set(color, value);
    return value;
  };

  // History lookup
  const historyTail = (settings.history ?? []).slice(-5).reverse();
  const historyMap = new Map<string, number>();
  historyTail.forEach((name, i) => {
    const key = name.toLowerCase();
    if (!historyMap.has(key)) historyMap.set(key, i);
  });

  // Links (conditional on showEdges)
  const linkGroup = g.append("g")
    .attr("stroke", colors.linkStroke)
    .attr("stroke-opacity", 1)
    .attr("stroke-linecap", "round");
  // El ternario original producía una unión de tipos que perdía .attr bajo
  // strict. Se elige el conjunto de datos en vez de la rama de la expresión.
  const link = linkGroup
    .selectAll<SVGLineElement, GraphLink>("line")
    .data(showEdges ? data.links : [])
    .join("line")
    .attr("stroke-width", mapStyle.edgeWidth);
  link.style("transition", "stroke-opacity 0.2s, stroke 0.2s");

  // Los destinos web de la página en foco son satélites, no nodos del grafo.
  // No entran a la simulación ni a su alcance. @guarantee ExternalResourcesOrbitTheFocusedPage.
  const resources = externalResourcesForMap(data);
  // Esta capa vive en coordenadas de pantalla. La página en foco sigue el zoom,
  // pero los satélites conservan su tamaño y su distancia legible en toda PWA.
  const resourceLayer = svg.append('g').attr('class', 'map-resources');
  const resourceMarks = resourceLayer
    .selectAll<SVGGElement, GraphResource>('g')
    .data(resources)
    .join('g')
    .attr('class', 'map-resource')
    .attr('tabindex', 0)
    .attr('role', 'link')
    .attr('aria-label', (resource) => `Enlace externo: ${resource.domain}`)
    .attr('cursor', 'pointer');
  resourceMarks.append('line')
    .attr('stroke', 'var(--text)')
    .attr('stroke-width', 1)
    .attr('stroke-dasharray', '2 3');
  resourceMarks.append('circle')
    .attr('r', 4.8)
    .attr('fill', 'var(--bg)')
    .attr('stroke', 'var(--text)')
    .attr('stroke-width', 1.4);
  resourceMarks.append('title').text((resource) => resource.url);
  const openResource = (_event: Event, resource: GraphResource): void => {
    settings.openExternalResource?.(resource.url);
  };
  resourceMarks.on('click', openResource).on('keydown', (event, resource) => {
    if ((event as KeyboardEvent).key !== 'Enter' && (event as KeyboardEvent).key !== ' ') return;
    (event as KeyboardEvent).preventDefault();
    openResource(event as Event, resource);
  });
  placeResources = (transform): void => {
    const focus = data.nodes.find((one) => one.central === true);
    const at = { x: focus?.x ?? width / 2, y: focus?.y ?? height / 2 };
    resourceMarks.each(function (_resource, index) {
      const point = resourceScreenPosition(index, resources.length, at, transform);
      const mark = d3.select(this);
      mark.select('line')
        .attr('x1', point.focusX)
        .attr('y1', point.focusY)
        .attr('x2', point.x)
        .attr('y2', point.y);
      mark.select('circle').attr('cx', point.x).attr('cy', point.y);
    });
  };

  // Nodes
  const node = g
    .append("g")
    .selectAll<SVGGElement, GraphNode>("g")
    .data(data.nodes)
    .join("g")
    .attr("cursor", "pointer")
    .classed("trail-node", (d) => d.trail === true)
    .style("transition", "opacity 0.2s");

  /*
   * El hilo del recorrido abierto, si hay uno.
   *
   * Se dibuja debajo de los nombres y encima de las aristas, porque es lo que se
   * viene a ver. La página del recorrido sigue en la simulación —sus enlaces son
   * los que mantienen a sus paradas juntas— y sólo se deja de dibujar: quitarla
   * de la física dispersaría el argumento por el mapa.
   */
  const thread = settings.thread ?? null;
  if (thread !== null) {
    link.style("display", (d: any) => {
      const from = typeof d.source === "object" ? d.source.id : d.source;
      const to = typeof d.target === "object" ? d.target.id : d.target;
      return from === thread.page || to === thread.page ? "none" : null;
    });
    node.style("display", (d) => (d.id === thread.page ? "none" : null));
  }

  const threadGroup = g.append("g").attr("class", "thread-layer");
  const segment = threadGroup
    .selectAll<SVGLineElement, number>("line")
    .data(thread === null ? [] : thread.kinds.map((_, at) => at))
    .join("line")
    .attr("class", (at) =>
      thread!.stops[at]?.page === null || thread!.stops[at + 1]?.page === null
        ? "thread broken"
        : thread!.kinds[at] === "by_path"
          ? "thread"
          : "thread open-ground",
    );

  /* El número de cada parada, al lado del nombre que ya está. */
  const stopMark = threadGroup
    .selectAll<SVGTextElement, { page: string | null; ordinal: number }>("text")
    .data(thread === null ? [] : thread.stops.filter((one) => one.page !== null))
    .join("text")
    .attr("class", "thread-stop")
    .attr("text-anchor", "middle")
    .text((one) => String(one.ordinal));

  // ── Dimensions map (used for title-mode collision and both modes for history rings) ──
  const dims = new Map<string, { w: number; h: number }>();

  const fontFamily = settings.fontFamily ?? "system-ui, -apple-system, sans-serif";

  /** El color que le toca a cada nombre por su historia, para poder restaurarlo. */
  const fills = new Map<string, string>();

  if (representation === 'node') {
    renderCircularNodes(node, dims, historyMap, colors, fontFamily, fontSize, fills, sizeReference, cloudFill, nodeFinish);
  } else {
    renderTitleNodes(node, data, dims, historyMap, colors, fontFamily, fontSize, fills);
  }

  // Accessibility: make nodes focusable
  node
    .attr("tabindex", 0)
    .attr("role", "link")
    .attr("aria-label", (d) => {
      const focus = data.nodes.find((one) => one.central === true);
      const reason = focus === undefined ? null : proximityExplanation(d, focus, data.links, graphLens);
      return reason === null ? d.name : `${d.name}. ${reason}`;
    });
  node.append('title').text((d) => {
    const focus = data.nodes.find((one) => one.central === true);
    return focus === undefined ? d.name : (proximityExplanation(d, focus, data.links, graphLens) ?? d.name);
  });

  const draw = (): void => {
    node.classed("selected", (d) => d.id === selected);
    node.select<SVGTextElement>("text").attr("fill", (d: any) =>
      d.id === selected ? colors.hoverAccent : (fills.get(d.id) ?? colors.textNormal));
    node.select<SVGCircleElement>("circle.node-symbol")
      .attr("fill", (d: any) => d.id === selected
        ? colors.hoverAccent
        : nodeFinish === 'flat'
          ? (fills.get(d.id) ?? colors.textNormal)
          : cloudFill(fills.get(d.id) ?? colors.textNormal))
      .attr('fill-opacity', (d: any) => d.id === selected
        ? 0.62
        : nodeFinish === 'flat' ? mapStyle.cloudMiddleOpacity : 1)
      .attr('stroke', (d: any) => d.id === selected ? colors.hoverAccent : 'none')
      .attr('stroke-width', (d: any) => d.id === selected ? mapStyle.nodeOutlineWidth : 0);
  };

  const open = (d: any): void => {
    selected = d.id;
    draw();
    // No se centra aquí: abrir la página trae otro grafo, y centrar sobre el
    // viejo no significa nada. Se centra al dibujar, abajo, cuando la selección
    // resulta ser distinta de la última que se llevó al centro.
    onClickPage(d.name);
  };

  // El nombre es la página: un clic breve la abre. Si la mano supera el umbral
  // de `d3.drag`, el clic se suprime y el mismo gesto mueve el nodo.
  let touchPreview: string | null = null;
  let touchInput = false;
  node.on('pointerdown', (event: PointerEvent) => { touchInput = event.pointerType === 'touch'; });
  node.on("click", (event, d: any) => {
    if (representation === 'node' && touchInput && touchPreview !== d.id) {
      event.preventDefault();
      touchPreview = d.id;
      highlight(d);
      return;
    }
    touchPreview = null;
    open(d);
  });

  /*
   * El nodo entero es un blanco continuo. Un texto SVG sólo recibe puntero
   * sobre la tinta; la caja transparente incluye espacios y hombros de letras
   * sin añadir otro control ni otra semántica.
   */
  node.each(function (d: any) {
    const box = dims.get(d.id);
    if (box === undefined) return;
    const g = d3.select(this);
    g.insert("rect", ":first-child")
      .attr("x", -box.w / 2)
      .attr("y", -box.h / 2)
      .attr("width", box.w)
      .attr("height", box.h)
      .attr("fill", "transparent");
  });

  node.on("keydown", (_event, d: any) => {
    // Se pregunta a `bindings`, que es de donde la pagina de configuracion saca
    // lo que enseña: asi el atajo anunciado y el atendido son el mismo.
    const e = _event as KeyboardEvent;
    if (is("open-node", e)) {
      e.preventDefault();
      open(d);
    }
  });

  const highlight = (d: GraphNode): void => {
      link.attr("stroke-opacity", 0.1);
      node.attr("opacity", 0.2);
      const connected = new Set<string>([d.id]);
      const relation = new Map<string, 'in' | 'out' | 'both'>();
      data.links.forEach((l) => {
        const src = typeof l.source === "string" ? l.source : (l.source as any).id;
        const tgt = typeof l.target === "string" ? l.target : (l.target as any).id;
        if (src === d.id) {
          connected.add(tgt);
          relation.set(tgt, relation.get(tgt) === 'in' ? 'both' : 'out');
        }
        if (tgt === d.id) {
          connected.add(src);
          relation.set(src, relation.get(src) === 'out' ? 'both' : 'in');
        }
      });
      node.filter((n) => connected.has(n.id)).attr("opacity", 1);
      if (representation === 'node') {
        node.select<SVGTextElement>('text.node-title').attr('display', (n) => n.id === d.id ? null : 'none');
        node.select<SVGCircleElement>('circle.node-symbol')
          .attr('stroke', (n) => {
            if (n.id === d.id) return colors.hoverAccent;
            const role = relation.get(n.id);
            if (role === 'out') return colors.linkOut;
            if (role === 'in') return colors.linkIn;
            if (role === 'both') return colors.hoverAccent;
            return 'none';
          })
          .attr('stroke-width', (n) => connected.has(n.id) ? mapStyle.nodeOutlineWidth : 0)
          .attr('fill', (n) => {
            let color = fills.get(n.id) ?? colors.textNormal;
            if (n.id === d.id) color = colors.hoverAccent;
            else {
              const role = relation.get(n.id);
              if (role === 'out') color = colors.linkOut;
              else if (role === 'in') color = colors.linkIn;
              else if (role === 'both') color = colors.hoverAccent;
            }
            return connected.has(n.id) || nodeFinish === 'flat' ? color : cloudFill(color);
          })
          .attr('fill-opacity', (n) => connected.has(n.id)
            ? 0.62
            : nodeFinish === 'flat' ? mapStyle.cloudMiddleOpacity : 1);
      }
      /*
       * Cada arista encendida con el color de su dirección.
       *
       * Todas en el mismo acento decían que hay vecindad y callaban de qué
       * lado: no se distinguía la página que uno nombró de la que lo nombró a
       * uno, que es justamente lo que se va a mirar. Los dos tonos son los del
       * filete de «La nombran» y «Nombra a» al pie de la página.
       */
      link
        .filter((l) => {
          const src = typeof l.source === "string" ? l.source : (l.source as any).id;
          const tgt = typeof l.target === "string" ? l.target : (l.target as any).id;
          return src === d.id || tgt === d.id;
        })
        .attr("stroke-opacity", 1)
        .attr("stroke-width", mapStyle.focusedEdgeWidth)
        .attr("stroke", (l: any) => {
          const src = typeof l.source === "string" ? l.source : l.source.id;
          return src === d.id ? colors.linkOut : colors.linkIn;
        });
  };
  const unhighlight = (): void => {
      link
        .attr("stroke-opacity", 1)
        .attr("stroke-width", mapStyle.edgeWidth)
        .attr("stroke", colors.linkStroke);
      node.attr("opacity", 1);
      if (representation === 'node') {
        node.select<SVGTextElement>('text.node-title').attr('display', 'none');
      }
      draw();
  };

  // Ratón y teclado preguntan lo mismo: cuál es este nodo y con quién se une.
  node
    .on("mouseenter", (_event, d) => highlight(d))
    .on("mouseleave", () => unhighlight())
    .on('focus', (_event, d) => highlight(d))
    .on('blur', () => unhighlight());

  /*
   * Lo colocado se conserva.
   *
   * Si todos los nodos ya tienen sitio, no se corre la simulación: se dibuja
   * donde estaban. Si aparecieron nodos nuevos, se siembra a los conocidos con
   * su posición y sólo lo nuevo tiene que encontrar hueco, así que el mapa no se
   * reordena entero por haber entrado una página más.
   */
  let allPlaced = data.nodes.length > 0;
  for (const item of data.nodes as any[]) {
    const held = positions.get(item.id);
    if (held === undefined) {
      allPlaced = false;
    } else {
      item.x = held.x;
      item.y = held.y;
    }
  }

  const remember = (): void => {
    for (const item of data.nodes as any[]) {
      if (typeof item.x === "number" && typeof item.y === "number") {
        positions.set(item.id, { x: item.x, y: item.y });
      }
    }
  };

  const place = (): void => {
    link
      .attr("x1", (d: any) => d.source.x)
      .attr("y1", (d: any) => d.source.y)
      .attr("x2", (d: any) => d.target.x)
      .attr("y2", (d: any) => d.target.y);
    node.attr("transform", (d: any) => `translate(${d.x},${d.y})`);
    placeResources(heldTransform ?? d3.zoomIdentity);

    if (thread !== null) {
      const at = new Map<string, GraphNode>();
      for (const one of data.nodes) at.set(one.id, one);
      segment
        .attr("x1", (index) => at.get(thread.stops[index]?.page ?? "")?.x ?? 0)
        .attr("y1", (index) => at.get(thread.stops[index]?.page ?? "")?.y ?? 0)
        .attr("x2", (index) => at.get(thread.stops[index + 1]?.page ?? "")?.x ?? 0)
        .attr("y2", (index) => at.get(thread.stops[index + 1]?.page ?? "")?.y ?? 0)
        // Un tramo con un extremo que ya no existe no se puede dibujar: no hay
        // adónde. Se deja sin pintar y el puente cortado se ve por el número que
        // falta en la cadena.
        .style("display", (index) =>
          thread.stops[index]?.page === null || thread.stops[index + 1]?.page === null
            ? "none"
            : null,
        );
      // El número va encima del nombre y midiéndolo: con un desplazamiento fijo,
      // en cuanto el encuadre acerca las paradas el número cae dentro del nombre
      // y no se lee ninguno de los dos.
      stopMark
        .attr("x", (one) => at.get(one.page ?? "")?.x ?? 0)
        .attr("y", (one) => {
          const node = at.get(one.page ?? "");
          const box = dims.get(one.page ?? "") ?? { w: 0, h: 0 };
          return (node?.y ?? 0) - box.h / 2 - 4;
        });
    }
  };

  // El encuadre también se conserva: volver a una página no debe reencuadrar.
  if (heldTransform !== null) {
    svg.call(zoomBehavior.transform as any, heldTransform);
  }

  // Los nodos son cajas tipográficas: la colisión abraza el nombre completo y
  // la simulación reserva el aire que pide leerlos sin superposición.
  const collisionForce = rectCollide(dims, COLLISION_PAD);
  const linkDist = settings.linkDistance ?? 120;
  const charge = settings.chargeStrength ?? -400;

  const sim = d3
    .forceSimulation<GraphNode>(data.nodes)
    .force("charge", d3.forceManyBody().strength(charge))
    .force("center", d3.forceCenter(width / 2, height / 2))
    .force("collide", collisionForce as any);
  const applyBalanceForces = (value: number): void => {
    balance = graphBalance(value);
    graphLens = balance.lens;
    sim.force("link", balance.links > 0
      ? d3.forceLink<GraphNode, any>(data.links)
        .id((d) => d.id)
        .distance(linkDist)
        .strength(balance.links)
      : null);
    sim.force("concepts", balance.concepts > 0
      ? conceptGravity(2, balance.concepts) as any
      : null);
  };
  applyBalanceForces(balance.value);

  const keepInsideCurrentFrame = (): void => {
    if (heldTransform === null) return;
    const padding = Math.min(48, Math.max(20, Math.min(width, height) * 0.08));
    containPlanarNodes(data.nodes, dims, { width, height, padding }, heldTransform);
  };

  /*
   * Y, mientras hay un recorrido abierto, los dos resortes del hilo.
   *
   * Sólo entonces: la fuerza se pone aquí y no existe cuando `thread` es nulo, así
   * que el mapa de quien no está leyendo un argumento es exactamente el de antes.
   * @guarantee TheThreadStraightensWhileItIsRead.
   */
  const chains: Moving[][] =
    thread === null
      ? []
      : runs(thread.stops.map((one) => one.page)).map((ids) =>
          ids
            .map((id) => (data.nodes as (GraphNode & Partial<Moving>)[]).find((n) => n.id === id))
            .filter((one): one is GraphNode & Moving => one !== undefined),
        );
  const spines = straightenableRuns(chains);
  if (spines.some((chain) => chain.length >= 3)) {
    sim.force("spine", spineForce(spines) as any);
  }

  /*
   * Los nombres no se traslapan. Punto.
   *
   * La simulación se detiene cuando su alpha baja, no cuando los choques están
   * resueltos, así que quedaban nombres uno encima de otro —«Postgraduate
   * Research Symposium» sobre «PICTOS.net»— y dos nombres superpuestos no son
   * ninguno de los dos. Al terminar se sigue separando, ya sin fuerzas que tiren
   * en contra, hasta que no quede ningún choque o hasta un tope: converge en
   * unas pocas pasadas y el tope está para que un caso patológico no cuelgue la
   * pestaña.
   *
   * @guarantee GraphNodesAreTheirNames.
   */
  /*
   * Vuelve a medir cada nombre.
   *
   * Las cajas se miden en cuanto se dibujan, y en ese momento la tipografía
   * puede no haber llegado todavía: `font-display: swap` enseña la de reserva
   * primero, así que se medía una letra y se dibujaba otra, más ancha. Por eso
   * había nombres pisándose aunque la separación funcionara. Se vuelve a medir
   * sobre lo que hay de verdad en la pantalla.
   */
  const remeasure = (): void => {
    node.each(function (d) {
      const box = (this as SVGGElement).getBBox();
      if (box.width > 0) dims.set(d.id, { w: box.width, h: box.height });
    });
  };

  const untangle = (): void => {
    const items = data.nodes as any[];
    for (let pass = 0; pass < 60; pass += 1) {
      let moved = false;
      for (let i = 0; i < items.length; i += 1) {
        for (let j = i + 1; j < items.length; j += 1) {
          const a = items[i];
          const b = items[j];
          const da = dims.get(a.id) ?? { w: 40, h: 16 };
          const db = dims.get(b.id) ?? { w: 40, h: 16 };
          const halfW = (da.w + db.w) / 2 + COLLISION_PAD;
          const halfH = (da.h + db.h) / 2 + COLLISION_PAD;

          let dx = b.x - a.x;
          let dy = b.y - a.y;
          if (dx === 0 && dy === 0) {
            // Exactamente encima: hay que romper el empate de algún modo.
            dx = 0.5;
            dy = 0.5;
          }

          const overlapX = halfW - Math.abs(dx);
          const overlapY = halfH - Math.abs(dy);
          if (overlapX <= 0 || overlapY <= 0) continue;

          moved = true;
          // Se separa por donde menos cuesta, que es lo que mantiene el dibujo
          // parecido al que la simulación había encontrado.
          if (overlapX < overlapY) {
            const shift = (overlapX / 2) * (dx > 0 ? 1 : -1);
            a.x -= shift;
            b.x += shift;
          } else {
            const shift = (overlapY / 2) * (dy > 0 ? 1 : -1);
            a.y -= shift;
            b.y += shift;
          }
        }
      }
      if (!moved) break;
    }
  };

  /*
   * Se resuelve de una vez, sin animación.
   *
   * Antes se dibujaba en cada tick y la separación de nombres corría al terminar
   * la simulación, confiando en el evento `end` de d3 — que con repintados
   * encadenados no siempre llega, así que quedaban nombres pisándose. Ahora la
   * simulación se corre entera aquí, se separan los nombres y se dibuja una vez.
   *
   * Además es lo que hace falta para que el mapa se pueda recordar: sin
   * animación no hay nada que se reacomode mientras uno mira, y lo que aparece
   * ya está en su sitio.
   */
  /**
   * Deja el nodo en el centro, sin cambiar cuánto se está acercando.
   *
   * De una vez y sin animar. Una transición de d3 vive atada al elemento, y cada
   * repintado empieza vaciando el contenedor: la transición moría con el SVG que
   * la esperaba y el nodo se quedaba donde estaba, sin error ni aviso. Además, un
   * mapa que no se mueve solo es lo que el resto de esta vista ya promete.
   */
  const centre = (d: any): void => {
    const at = heldTransform ?? d3.zoomIdentity;
    const to = d3.zoomIdentity
      .translate(width / 2, height / 2)
      .scale(at.k)
      .translate(-d.x, -d.y);
    zoomBehavior.transform(svg as any, to);
  };

  // Si en este dibujo hay que llevar algo al centro. Local y no global: la
  // separación de nombres vuelve a correr cuando llega la tipografía y mueve los
  // nodos, así que centrar una sola vez dejaba el nodo desplazado.
  const needsCentre = selected !== null && selected !== centred;

  const settle = (): void => {
    remeasure();
    untangle();
    if (!allPlaced) compactDisconnectedComponents(data.nodes, data.links, dims);
    place();
    remember();
    if (!allPlaced && heldTransform === null) {
      frameAll();
    } else if (needsCentre) {
      const target = (data.nodes as any[]).find((item) => item.id === selected);
      if (target !== undefined) centre(target);
    }
  };

  /* Encuadra las cajas de los nombres, no sólo sus puntos. Ésta es la diferencia
     entre ver un grafo y quedar con la cámara dentro de una palabra. */
  frameAll = (): void => {
    if (data.nodes.length === 0) return;
    const bounds = data.nodes.map((item) => {
      const box = dims.get(item.id) ?? { w: 24, h: 18 };
      return { left: (item.x ?? 0) - box.w / 2, right: (item.x ?? 0) + box.w / 2,
        top: (item.y ?? 0) - box.h / 2, bottom: (item.y ?? 0) + box.h / 2 };
    });
    const left = Math.min(...bounds.map((one) => one.left));
    const right = Math.max(...bounds.map((one) => one.right));
    const top = Math.min(...bounds.map((one) => one.top));
    const bottom = Math.max(...bounds.map((one) => one.bottom));
    const graphWidth = Math.max(1, right - left);
    const graphHeight = Math.max(1, bottom - top);
    const padding = Math.min(48, Math.max(20, Math.min(width, height) * 0.08));
    const scale = Math.max(0.2, Math.min(1.5,
      (width - padding * 2) / graphWidth, (height - padding * 2) / graphHeight));
    const transform = d3.zoomIdentity.translate(width / 2, height / 2).scale(scale)
      .translate(-(left + right) / 2, -(top + bottom) / 2);
    zoomBehavior.transform(svg as any, transform);
  };

  /**
   * El mapa se acomoda a la vista, y sólo al abrir el recorrido.
   *
   * Todo lo demás en esta vista se resuelve de una vez y sin animar, a propósito:
   * un mapa que se mueve solo no se puede recordar. Esto es la excepción, y lo es
   * porque aquí el movimiento *es* lo que hay que ver — es el argumento
   * ordenándose, y verlo ordenarse dice qué paradas tira de dónde mejor de lo que
   * lo diría el resultado ya puesto.
   *
   * Se calienta a media máquina: sobre un mapa ya asentado, los enlaces y la
   * repulsión están cerca de su equilibrio, así que lo que se mueve es lo que
   * piden los resortes nuevos y no una redistribución entera. La caída lenta no es
   * estética: acortarla dejaba el hilo sin cruces pero con los tramos desiguales
   * —el codo desenreda rápido y el paso empareja despacio—, y son unos tres
   * segundos, que es lo que tarda en verse una forma.
   */
  const relax = (): void => {
    const mine = (relaxing += 1);
    sim.alpha(0.55).alphaDecay(0.018);

    /*
     * Con la pestaña de fondo no hay animación que valga: el navegador no da
     * cuadros a lo que nadie está mirando, y esperarlos dejaba el recorrido
     * abierto y sin acomodar hasta que alguien volviera. Se resuelve de una vez,
     * como todo lo demás en esta vista, y al volver ya está puesto.
     */
    if (document.hidden) {
      while (sim.alpha() > 0.02) sim.tick();
      settle();
      straightened = thread?.page ?? null;
      return;
    }
    const frame = (): void => {
      if (mine !== relaxing || !container.isConnected) return;
      sim.tick();
      place();
      if (sim.alpha() > 0.02) {
        requestAnimationFrame(frame);
        return;
      }
      // Y al parar, los nombres se separan y el sitio queda anotado: lo que se
      // vio moverse es donde el mapa se queda.
      settle();
      straightened = thread?.page ?? null;
    };
    requestAnimationFrame(frame);
  };

  // Un dibujo nuevo deja sin efecto el acomodo que estuviera corriendo.
  relaxing += 1;

  governGraphBalance = (value: number, final: boolean): void => {
    const drawing = svg.node();
    if (drawing === null || !container.contains(drawing)) {
      governGraphBalance = null;
      return;
    }
    const next = graphBalance(value).value;
    if (!graphBalanceNeedsLayout(balance.value, next, final)) {
      keepInsideCurrentFrame();
      place();
      remember();
      draw();
      return;
    }
    applyBalanceForces(next);
    sim.alpha(final ? 0.55 : 0.3);
    const ticks = final ? 140 : 28;
    for (let step = 0; step < ticks; step += 1) {
      sim.tick();
      keepInsideCurrentFrame();
    }
    settle();
    keepInsideCurrentFrame();
    place();
    remember();
    draw();
  };

  sim.stop();
  if (!allPlaced) {
    // Trescientos pasos es lo que d3 haría por su cuenta antes de detenerse. En
    // un mapa acotado por alcance son unas decenas de nodos: se hace en un
    // suspiro y no se ve moverse nada.
    for (let step = 0; step < 300; step += 1) sim.tick();
  }
  settle();
  draw();

  /*
   * Y si el recorrido se acaba de abrir sobre un mapa que ya estaba puesto, se
   * ve acomodarse.
   *
   * Sólo entonces. Con nodos nuevos la simulación ya corrió entera con los
   * resortes dentro y el mapa llega hecho: no hay nada que mirar moverse porque
   * no había nada antes. Y en los repintados siguientes del mismo recorrido las
   * paradas ya están donde los resortes las querían, así que animar sería mover
   * el mapa por moverlo.
   */
  if (
    thread !== null &&
    straightened !== thread.page &&
    allPlaced &&
    spines.some((one) => one.length >= 3)
  ) {
    relax();
  }

  /*
   * Queda anotado que ya se centró en este nodo.
   *
   * Centrar en cada repintado desharía la panorámica que alguien hizo a mano
   * —colapsar el panel, cambiar de tamaño la ventana— y un mapa que se recoloca
   * solo deja de poder recorrerse. Se centra al llegar a una página, y después
   * el mapa es de quien lo mira.
   */
  if (selected !== null) centred = selected;
  // Y el recorrido queda encuadrado una vez: a partir de ahí el mapa es de quien
  // lo mira, y reencuadrar en cada guardado le quitaría el mapa de las manos.
  if (thread !== null) framed = thread.page;

  // Y otra vez cuando la tipografía haya llegado: las cajas se miden con la
  // letra que hay en pantalla, y `font-display: swap` enseña la de reserva
  // primero. `document.fonts.ready` resuelve de inmediato si ya estaba.
  void document.fonts.ready.then(() => {
    // Entretanto pudo haberse redibujado el mapa; si estos nodos ya no están
    // en el documento, no hay nada que reacomodar.
    if (!container.isConnected || svg.node()?.isConnected !== true) return;
    settle();
  });

  // El arrastre sí anima: mover un nodo a mano es la única vez que uno quiere
  // ver moverse el mapa, porque lo está moviendo.
  sim.on("tick", place);

  node.call(
    drag(sim, remember, () => {
      relaxing += 1;
    }) as any,
  );
}

// ── Title mode ──
function renderTitleNodes(
  node: d3.Selection<SVGGElement, GraphNode, SVGGElement, unknown>,
  _data: GraphData,
  dims: Map<string, { w: number; h: number }>,
  historyMap: Map<string, number>,
  colors: Record<string, string>,
  fontFamily: string,
  fontSize: number,
  fills: Map<string, string>
) {
  // History color: nodes in history get orange tint, fading with recency
  // Por dónde se ha pasado, desvaneciéndose con la distancia en el rastro. El
  // color es `--warm`, el mismo token que usa el resto de la interfaz para lo
  // que pide atención sin ser un error.
  const historyColor = (d: GraphNode): string | null => {
    const idx = historyMap.get(d.id.toLowerCase());
    if (idx === undefined) return null;
    const opacities = [1, 0.7, 0.5, 0.3, 0.15];
    return `color-mix(in srgb, ${colors.visited} ${(opacities[idx] ?? 0.15) * 100}%, transparent)`;
  };

  // Text labels with word wrap — the only visible element per node
  node.each(function (d) {
    const g = d3.select(this);
    const fs = scaledTitleFontSize(d, fontSize);
    const lines = wrapText(d.name, MAX_LABEL_CHARS);
    const lineHeight = fs * 1.25;
    const yOffset = -((lines.length - 1) * lineHeight) / 2;
    const fill = historyColor(d) ?? (d.central ? colors.nodeCentral : colors.textNormal) ?? '#888';
    fills.set(d.id, fill);
    const textEl = g.append("text")
      .attr("font-size", `${fs}px`)
      .attr("font-weight", d.central ? "bold" : "normal")
      .attr("font-family", fontFamily ?? "sans-serif")
      .attr("text-anchor", "middle")
      .attr("fill", fill ?? "#333");
    lines.forEach((line, i) => {
      textEl.append("tspan")
        .attr("x", 0)
        .attr("dy", i === 0 ? `${yOffset}px` : `${lineHeight}px`)
        .text(line);
    });
  });

  // Measure bounding boxes for collision
  node.each(function (d) {
    const bbox = (this as SVGGElement).getBBox();
    dims.set(d.id, {
      w: bbox.width + PAD_X * 2,
      h: bbox.height + PAD_Y * 2,
    });
  });
}

// ── Node mode ──
function renderCircularNodes(
  node: d3.Selection<SVGGElement, GraphNode, SVGGElement, unknown>,
  dims: Map<string, { w: number; h: number }>,
  historyMap: Map<string, number>,
  colors: Record<string, string>,
  fontFamily: string,
  fontSize: number,
  fills: Map<string, string>,
  sizeReference: number,
  cloudFill: (color: string) => string,
  nodeFinish: 'radial' | 'flat',
): void {
  const historyFill = (d: GraphNode): string | null => {
    const index = historyMap.get(d.id.toLowerCase());
    if (index === undefined) return null;
    const strength = [1, 0.7, 0.5, 0.3, 0.15][index] ?? 0.15;
    return `color-mix(in srgb, ${colors.visited} ${strength * 100}%, transparent)`;
  };

  node.each(function (d) {
    const group = d3.select(this);
    const radius = planarNodeRadius(d.blockCount, sizeReference);
    const fill = historyFill(d) ?? (d.central ? colors.nodeCentral : colors.textNormal) ?? '#777';
    fills.set(d.id, fill);
    group.append('circle')
      .attr('class', 'node-symbol')
      .attr('r', radius)
      .attr('fill', nodeFinish === 'flat' ? fill : cloudFill(fill))
      .attr('fill-opacity', nodeFinish === 'flat' ? 0.4 : 1)
      .attr('stroke', 'none');

    const lines = wrapText(d.name, MAX_LABEL_CHARS);
    const labelSize = scaledTitleFontSize(d, fontSize);
    const lineHeight = labelSize * 1.25;
    const yOffset = -((lines.length - 1) * lineHeight) / 2;
    const label = group.append('text')
      .attr('class', 'node-title')
      .attr('display', 'none')
      .attr('font-size', `${labelSize}px`)
      .attr('font-family', fontFamily)
      .attr('font-weight', '600')
      .attr('text-anchor', 'middle')
      .attr('paint-order', 'stroke')
      .attr('stroke', 'var(--bg)')
      .attr('stroke-width', 4)
      .attr('stroke-linejoin', 'round')
      .attr('fill', colors.textNormal ?? '#777');
    lines.forEach((line, index) => {
      label.append('tspan')
        .attr('x', 0)
        .attr('dy', index === 0 ? `${yOffset}px` : `${lineHeight}px`)
        .text(line);
    });
    dims.set(d.id, { w: radius * 2, h: radius * 2 });
  });
}

// ── Rectangular collision force ──
// Hard constraint: text boxes must never overlap.
// Runs multiple passes per tick to fully resolve collisions.
function rectCollide(
  dims: Map<string, { w: number; h: number }>,
  padding: number
) {
  let nodes: GraphNode[] = [];
  const ITERATIONS = 4; // passes per tick for convergence

  function force(_alpha: number) {
    for (let iter = 0; iter < ITERATIONS; iter++) {
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i] as any;
          const b = nodes[j] as any;

          const da = dims.get(a.id) ?? { w: 40, h: 16 };
          const db = dims.get(b.id) ?? { w: 40, h: 16 };

          const halfW = (da.w + db.w) / 2 + padding;
          const halfH = (da.h + db.h) / 2 + padding;

          let dx = b.x - a.x;
          let dy = b.y - a.y;

          // Prevent exact overlap (jitter escape)
          if (dx === 0 && dy === 0) {
            dx = (Math.random() - 0.5) * 2;
            dy = (Math.random() - 0.5) * 2;
          }

          const overlapX = halfW - Math.abs(dx);
          const overlapY = halfH - Math.abs(dy);

          if (overlapX > 0 && overlapY > 0) {
            // Push along the axis with less overlap (full resolution)
            if (overlapX < overlapY) {
              const shift = overlapX * 0.5;
              const sx = dx > 0 ? shift : -shift;
              if (!a.fx) a.x -= sx;
              if (!b.fx) b.x += sx;
            } else {
              const shift = overlapY * 0.5;
              const sy = dy > 0 ? shift : -shift;
              if (!a.fy) a.y -= sy;
              if (!b.fy) b.y += sy;
            }
          }
        }
      }
    }
  }

  force.initialize = (n: GraphNode[]) => {
    nodes = n;
  };

  return force;
}

// ── Drag behavior ──
function drag(
  simulation: d3.Simulation<GraphNode, undefined>,
  remember: () => void,
  interrupt: () => void,
) {
  return d3
    .drag<SVGGElement, GraphNode>()
    .clickDistance(8)
    .on("start", (event, d: any) => {
      // Una mano encima manda más que el hilo acomodándose: si el recorrido se
      // estaba enderezando, deja de hacerlo aquí.
      interrupt();
      if (!event.active) simulation.alphaTarget(0.3).restart();
      d.fx = d.x;
      d.fy = d.y;
    })
    .on("drag", (event, d: any) => {
      d.fx = event.x;
      d.fy = event.y;
    })
    .on("end", (event, d: any) => {
      if (!event.active) simulation.alphaTarget(0);
      d.fx = null;
      d.fy = null;
      remember();
    });
}
