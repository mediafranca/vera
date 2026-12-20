/**
 * El mapa en tres dimensiones, dibujado en SVG.
 *
 * Antes esto era WebGL —`3d-force-graph` sobre three.js— y se rompía cada pocos
 * días de una manera nueva: el contexto se perdía sin avisar, el destructor de
 * la librería dejaba el grafo a medias mientras un cuadro seguía en vuelo, los
 * nombres eran texturas de lienzo con su espacio de color y su densidad de
 * píxeles. Y sobre todo: cuando el mapa no se veía, no había nada que mirar. Un
 * lienzo es opaco a la inspección. No se podía saber si el dibujo estaba vacío,
 * si la cámara estaba dentro de un nombre, o si el contexto había muerto —los
 * tres se ven exactamente igual, que es un rectángulo transparente—, y cada
 * arreglo era una conjetura sobre un síntoma mudo.
 *
 * En SVG cada nodo es un elemento. `querySelector` funciona. Se ve dónde está
 * cada cosa, con qué tamaño y en qué orden. La vista en 2D de Vera lleva desde
 * el principio así y no ha dado ninguno de estos problemas.
 *
 * Lo que había que escribir a mano —la cámara y la órbita— vive en `camera3d.ts`
 * y son funciones puras con pruebas. Aquí sólo queda el DOM.
 *
 * @guarantee GraphNodesAreTheirNames
 * @guarantee TheMapHoldsItsPositions
 * @guarantee TheMapArrivesFramed
 */

import * as d3 from "d3";
import type { EmbeddedMap3DCamera } from "@vera/core";
// @ts-expect-error d3-force-3d no publica tipos
import { forceCenter, forceLink, forceManyBody, forceSimulation } from "d3-force-3d";
import { conceptGravity } from './concept-gravity.ts';
import { proximityExplanation } from './proximity.ts';
import { graphBalance, graphBalanceNeedsLayout, VERA_GRAPH_BALANCE } from './balance.ts';
import type { GraphData, GraphNode, GraphResource } from "./types.ts";
import { graphSizeReference, planarNodeRadius, resourceOrbit, type RenderSettings } from "./render.ts";
import { type Moving, runs, spineForce, straightenableRuns } from "./spine.ts";
import { externalResourcesForMap } from './external-resources.ts';
import { spatialLayoutResetReason } from './layout-integrity.ts';
import { is } from '../bindings.ts';
import {
  advanceAutoRotation,
  clampElevation,
  frameAround,
  frameBox,
  moveOnViewPlane,
  panBy,
  project,
  zoomBy,
  type Box,
  type Lens,
  type Orbit,
  type Point,
} from "./camera3d.ts";

/** El espacio de nombres de SVG, que `createElement` no adivina. */
const SVG_NS = "http://www.w3.org/2000/svg";
let cloudSerial = 0;

/**
 * Cuánto mide un nombre corriente en unidades del grafo.
 *
 * El texto se dibuja con perspectiva: un nombre lejano sale más pequeño porque
 * está lejos, no porque una tabla lo diga. Para eso su tamaño tiene que estar en
 * unidades del mundo, como su posición.
 *
 * Cuatro unidades contra los sesenta que separan a dos páginas vinculadas: un
 * nombre ocupa la quinceava parte de un vínculo, que es más o menos como se ve
 * en el mapa de dos dimensiones.
 */
const WORLD_FONT = 4;
const WORLD_FONT_CENTRAL = 5.5;

/**
 * Y cuánto se le deja medir en pantalla, pase lo que pase con la cámara.
 *
 * La perspectiva es correcta pero no es negociable con la legibilidad: por
 * debajo del suelo un nombre es una mancha, y por encima del techo tapa a sus
 * vecinos. Se acota en pantalla y no en el mundo, que es donde importa.
 *
 * El par era 8 y 22, calibrado a ojo y corto: con el mapa lleno, casi todos los
 * nombres caían en el suelo y el mapa se leía como una mancha gris de la que
 * había que acercarse para sacar cualquier palabra. Después pasó a 10 y 27,5.
 * El rango vigente —11 y 31— abre un poco más ambos extremos: el suelo gana
 * legibilidad y el techo presencia, sin dejar que un nombre cercano se coma el
 * vecindario.
 */
const SCREEN_FONT_MIN = 11;
const SCREEN_FONT_MAX = 31;

/** Un nombre se parte antes de atravesar el mapa. Igual que en dos dimensiones. */
const MAX_LABEL_CHARS = 24;

/** Ancho de un carácter en emes, para estimar cuánto ocupa un nombre. */
const CHAR_EM = 0.55;
/** Alto de una línea en emes. */
const LINE_EM = 1.25;

/** Cuánto gira el mapa por píxel arrastrado. Media pantalla, media vuelta. */
const TURN_PER_PIXEL = Math.PI / 320;

// ---------------------------------------------------------------------------
// Memoria del mapa. Sobrevive entre dibujos: un mapa que se recoloca solo deja
// de poder recorrerse.
// ---------------------------------------------------------------------------

/**
 * Dónde quedó cada nodo.
 *
 * @guarantee TheMapHoldsItsPositions. Es el `positions` de dos dimensiones, y
 * está aquí por lo mismo: ir a una página vecina no debe rehacer el mapa entero.
 */
const positions = new Map<string, Point>();

/** Desde dónde se estaba mirando. */
let heldOrbit: Orbit | null = null;
/** La órbita que efectivamente está pintada, incluso antes de que la mano la mueva. */
let shownOrbit: Orbit | null = null;
/** El último recorrido que se encuadró, para no reencuadrar en cada repintado. */
let framed: string | null = null;

/**
 * De qué grafo es esa órbita.
 *
 * Unas coordenadas sólo quieren decir algo dentro del reparto de nodos para el
 * que se midieron. Sin esto, cambiar de página dejaba la cámara apuntando a
 * donde ya no había nadie.
 */
let heldFor: string | null = null;

/**
 * La página cuya cámara ya reclamó la mano.
 *
 * Puede llegar antes que el recorrido enriquecido. Guardarla por página evita
 * que un encuadre tardío borre un zoom o desplazamiento que ocurrió mientras el
 * hilo todavía se estaba acomodando.
 */
let claimedFor: string | null = null;

/** El nodo señalado, que se conserva entre dibujos como las posiciones. */
let selected: string | null = null;

/** Lo vivo ahora mismo, para poder desmontarlo. */
let teardown: (() => void) | null = null;

/** Cambia la órbita del mapa ya montado, sin volver a pedir ni dibujar sus datos. */
let governAutoRotation: ((enabled: boolean) => void) | null = null;
let governGraphBalance: ((value: number, final: boolean) => void) | null = null;

/** Cambia las fuerzas del mapa montado sin reconstruir el SVG ni pedir datos. */
export function setGraph3DBalance(value: number, final = false): void {
  governGraphBalance?.(value, final);
}

/**
 * Si lo que gira la rueda es un trackpad y no una rueda de ratón.
 *
 * Hace falta distinguirlos porque piden cosas contrarias del mismo evento: dos
 * dedos sobre un trackpad quieren correr el mapa, y una rueda de ratón quiere
 * acercarlo. El navegador no dice cuál es, así que se deduce y se recuerda: una
 * vez visto un trackpad, sigue siéndolo mientras dure la sesión. Es preferible a
 * decidirlo evento por evento, que haría que un deslizamiento casi vertical
 * corriera el mapa y uno exactamente vertical lo acercara.
 *
 * Quien use ratón y quiera correr el mapa tiene Shift y el botón de en medio;
 * quien use trackpad y quiera acercar tiene el pellizco. Ninguno se queda sin
 * nada por culpa de la deducción.
 */
let trackpad = false;

/**
 * Las dos señales que sólo da un trackpad.
 *
 * Una rueda de ratón gira en un solo eje y en pasos enteros. Un desplazamiento
 * de dos dedos casi siempre trae algo de horizontal, y sus pasos son fracciones
 * porque vienen de medir un dedo y no de contar dientes.
 */
function looksLikeTrackpad(event: WheelEvent): boolean {
  return event.deltaX !== 0 || !Number.isInteger(event.deltaY);
}

/** Olvida la cámara y lo colocado. Para cuando el grafo cambia de veras. */
export function forgetCamera(): void {
  heldOrbit = null;
  shownOrbit = null;
  framed = null;
  heldFor = null;
  claimedFor = null;
  positions.clear();
}

/** Señala un nodo desde fuera, para que abrir una página lo marque en el mapa. */
export function selectNode3D(id: string | null): void {
  selected = id;
}

/** Desmonta el mapa: quita los oyentes y para la simulación. */
export function cleanupGraph3D(): void {
  teardown?.();
  teardown = null;
  shownOrbit = null;
}

/** La cámara visible que una incrustación puede reproducir exactamente. */
export function graph3DCamera(): EmbeddedMap3DCamera | null {
  return shownOrbit === null
    ? null
    : {
        kind: '3d',
        centre: { ...shownOrbit.centre },
        distance: shownOrbit.distance,
        azimuth: shownOrbit.azimuth,
        elevation: shownOrbit.elevation,
      };
}

/** Gobierna la cámara 3D presente; si no hay una, la preferencia actuará al montarla. */
export function setGraph3DAutoRotate(enabled: boolean): void {
  governAutoRotation?.(enabled);
}

/**
 * Qué grafo es éste, para saber si la órbita guardada sigue queriendo decir algo.
 *
 * El separador tiene que ser algo que no pueda aparecer en un identificador, o
 * dos repartos distintos darían la misma firma: pegados sin nada en medio,
 * `["ab","c"]` y `["a","bc"]` se escriben igual.
 */
function signatureOf(ids: string[]): string {
  return [...ids].sort().join("\n");
}

/** Parte un nombre por palabras, sin pasar de `maxChars` por línea. */
function wrapText(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (current && current.length + 1 + word.length > maxChars) {
      lines.push(current);
      current = word;
    } else {
      current = current ? current + " " + word : word;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [text];
}

/** Un nodo ya preparado para dibujarse, con su sitio y sus elementos. */
type Drawn = {
  node: GraphNode;
  lines: string[];
  /** Caracteres de la línea más larga, para dimensionar la zona sensible. */
  longest: number;
  /** Cuánto ocupa su nombre en unidades del grafo. */
  halfWidth: number;
  halfHeight: number;
  fontWorld: number;
  group: SVGGElement;
  texts: SVGTextElement[];
  sphere: SVGCircleElement | null;
  radius: number;
  /** Profundidad de la última proyección, para ordenar por lejanía. */
  depth: number;
  /** Dónde y de qué tamaño quedó en pantalla, para poder saber a qué se apunta. */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  sr: number;
};

type SpatialNode = GraphNode & Partial<Point> & {
  fx?: number | null;
  fy?: number | null;
  fz?: number | null;
};

export function renderGraph3D(
  container: HTMLElement,
  data: GraphData,
  onClickPage: (pageName: string) => void,
  settings: RenderSettings = {},
): void {
  let balance = graphBalance(VERA_GRAPH_BALANCE);
  let graphLens = balance.lens;
  governGraphBalance = null;
  cleanupGraph3D();
  container.innerHTML = "";

  const dark = settings.dark ?? false;
  const showEdges = settings.showEdges ?? true;
  const representation = settings.representation ?? 'title';
  const nodeFinish = settings.nodeFinish ?? 'radial';
  const sizeReference = graphSizeReference(data.nodes);

  const rootEl = document.getElementById("vera-root");
  const cs = rootEl === null ? null : getComputedStyle(rootEl);
  const cssVar = (name: string, fallback: string): string => {
    const value = cs?.getPropertyValue(name).trim();
    return value === undefined || value === "" ? fallback : value;
  };

  /*
   * Los mismos tokens que el mapa de dos dimensiones, con los mismos nombres y
   * las mismas reservas.
   *
   * @guarantee EditableDesignSystem. Las dos vistas son el mismo mapa desde otro
   * ángulo, así que tocar `--link-stroke` en Ajustes tiene que cambiarlas a las
   * dos. Mientras esta lista fue distinta —un `#ef7a1c` a mano donde 2D usaba
   * `--warm`— cambiar el sistema de diseño dejaba el mapa en 3D hablando de
   * colores que ya no existían en ninguna otra parte.
   */
  const colors = {
    nodeCentral: cssVar("--node-central", dark ? "#4a9ade" : "#045591"),
    // Los nombres corrientes van atenuados, igual que en 2D: lo que se busca en
    // un mapa es lo excepcional, y si todo pesa igual no destaca nada.
    textNormal: cssVar("--node-text", dark ? "#acc8af" : "#393a3c"),
    linkStroke: cssVar("--link-stroke", dark ? "#7b767a" : "#767c7a"),
    accent: cssVar("--accent", dark ? "#4a9ade" : "#045591"),
    visited: cssVar("--warm", "#ef7a1c"),
    // Las dos direcciones, como en 2D y como en el pie de la página: el código
    // de color de un enlace no puede cambiar según desde qué vista se mire.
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
    nodeOutlineWidth: cssNumber('--map-node-outline-width', 1.6, 0.1, 16),
  };

  /**
   * Por dónde se ha pasado, desvaneciéndose con la distancia en el rastro.
   *
   * La misma escalera y el mismo `color-mix` que en dos dimensiones: lo último
   * visitado va entero y lo de hace cinco páginas apenas se insinúa.
   */
  const historyColor = (id: string): string | null => {
    const idx = historyMap.get(id.toLowerCase());
    if (idx === undefined) return null;
    const strength = [1, 0.7, 0.5, 0.3, 0.15][idx] ?? 0.15;
    return `color-mix(in srgb, ${colors.visited} ${strength * 100}%, transparent)`;
  };

  const fontFamily = settings.fontFamily ?? "system-ui, -apple-system, sans-serif";

  // Por dónde se ha pasado, para colorear el rastro.
  const historyTail = (settings.history ?? []).slice(-5).reverse();
  const historyMap = new Map<string, number>();
  historyTail.forEach((name, i) => {
    const key = name.toLowerCase();
    if (!historyMap.has(key)) historyMap.set(key, i);
  });

  /*
   * Si este grafo no es aquel, la órbita guardada no dice nada y se tira.
   *
   * Conservar la vista es conservar un lugar, y un lugar sólo existe mientras
   * exista el reparto de nodos que lo definía.
   */
  const previousDirection = settings.preserveDirection === true && heldOrbit !== null
    ? { azimuth: heldOrbit.azimuth, elevation: heldOrbit.elevation }
    : null;
  const signature = signatureOf(data.nodes.map((n) => n.id));
  const claimedHere = claimedFor !== null && claimedFor === settings.thread?.page;
  const focusId = data.nodes.find((n) => n.central === true)?.id ?? null;
  const resetLayout = claimedHere
    ? null
    : spatialLayoutResetReason(
        data.nodes.map((node) => node.id),
        focusId,
        positions,
        heldFor,
        signature,
      );
  if (resetLayout !== null) positions.clear();
  /*
   * Un recorrido llega por anillos y su propia página no forma parte del dibujo:
   * se sustituye por las paradas. Por eso su firma cambia entre entregas y nunca
   * puede servir de `focusId`. Si la mano ya reclamó esa cámara, ambas señales
   * habituales dirían erróneamente «es otro mapa» y borrarían la órbita justo
   * antes de dibujar el anillo siguiente.
   */
  if (heldFor !== null && heldFor !== signature && !claimedHere) heldOrbit = null;
  heldFor = signature;

  // ---------------------------------------------------------------------
  // Los datos, con lo que ya se sabía de dónde estaba cada uno.
  // ---------------------------------------------------------------------
  let allPlaced = data.nodes.length > 0;
  /** Cuántos de los que hay ya tenían sitio de antes. */
  let known = 0;
  const nodes = data.nodes.map((n) => {
    const node: GraphNode & Point = { ...n, x: 0, y: 0, z: 0 };
    const held = positions.get(n.id);
    if (held === undefined) {
      allPlaced = false;
      // Sin sitio previo, que la simulación decida. `undefined` es lo que
      // d3-force espera para «colócalo tú».
      return Object.assign(node, { x: undefined, y: undefined, z: undefined }) as GraphNode & Point;
    }
    known += 1;
    /*
     * Y los que ya estaban se quedan clavados donde estaban.
     *
     * @guarantee TheMapHoldsItsPositions. Sembrar la posición no bastaba: la
     * simulación arranca con toda su energía y en dos vueltas ha movido a todo
     * el mundo, así que abrir una página vecina rehacía el mapa entero aunque
     * nueve de cada diez nodos fueran los mismos. Y un mapa que se recoloca
     * mientras uno lo mira no se puede recordar: reconocer una región por su
     * forma es para lo que sirve dibujarla.
     *
     * `fx/fy/fz` es la manera que tiene d3 de decir «éste no se toca». Los que
     * llegan nuevos buscan sitio entre los que ya estaban, que es exactamente lo
     * que pasa cuando uno se mueve un salto: el barrio no cambia, cambia dónde
     * está uno parado.
     */
    return Object.assign(node, held, { fx: held.x, fy: held.y, fz: held.z });
  });

  /*
   * Y si no quedó nada del reparto anterior, la órbita tampoco vale.
   *
   * Las dos memorias son una sola cosa: unas coordenadas sólo dicen algo dentro
   * del reparto en que se midieron. Guardar la cámara sin guardar los sitios era
   * lo que dejaba el mapa mirando el vacío al volver de la vista de dos
   * dimensiones.
   *
   * Basta con que quede algo. Antes se exigía que estuvieran *todos*, y con eso
   * cualquier página nueva en el vecindario tiraba la cámara: se perdía la vista
   * por un nodo de cincuenta. Si el sitio de los que ya estaban se conserva —y
   * ahora se conserva, van clavados—, la cámara sigue queriendo decir lo mismo.
   */
  /*
   * La camara esta anclada al nodo en foco, asi que lo que decide si sigue
   * valiendo es si sabemos donde esta *ese* nodo. Nada mas.
   *
   * Aqui pedia que siguiera conocida la mitad del vecindario, y eso hacia que
   * volver de un vecindario pequeno a uno grande tirara la camara: medido, ir de
   * 154 nodos a 21 conserva los 21 y va suave, pero volver conoce 21 de 154 —no
   * llega a la mitad— y reencuadraba de golpe. El mismo viaje, de ida bien y de
   * vuelta a tirones, por una regla que contaba lo que no habia que contar.
   *
   * Si el foco es una pagina que no habiamos visto nunca no hay donde anclar, y
   * entonces si toca encuadrar de nuevo.
   */
  const remembered = known > 0 && focusId !== null && positions.has(focusId);
  if (!remembered && !claimedHere) heldOrbit = null;

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const links = data.links
    .map((l) => ({
      source: typeof l.source === "string" ? l.source : l.source.id,
      target: typeof l.target === "string" ? l.target : l.target.id,
    }))
    .filter((l) => byId.has(l.source) && byId.has(l.target));

  // ---------------------------------------------------------------------
  // El armazón del SVG. Las aristas primero y los nombres después, que es lo
  // que pide poder leerlos: en SVG el orden de pintado es el orden de los
  // hermanos, así que esto no es una preferencia que haya que confiar a nadie
  // sino la estructura del documento.
  // ---------------------------------------------------------------------
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "map3d");
  svg.style.width = "100%";
  svg.style.height = "100%";
  svg.style.display = "block";
  svg.style.touchAction = "none";
  svg.style.cursor = "grab";
  // Arrastrar un nombre manipula el mapa; no selecciona texto del documento.
  svg.style.userSelect = "none";

  const defs = document.createElementNS(SVG_NS, 'defs');
  const cloudPrefix = `vera-cloud-3d-${++cloudSerial}`;
  const cloudFills = new Map<string, string>();
  const cloudFill = (color: string): string => {
    const held = cloudFills.get(color);
    if (held !== undefined) return held;
    const id = `${cloudPrefix}-${cloudFills.size}`;
    const gradient = document.createElementNS(SVG_NS, 'radialGradient');
    gradient.setAttribute('id', id);
    for (const [offset, opacity] of [
      ['0%', String(mapStyle.cloudCoreOpacity)],
      [`${mapStyle.cloudMiddleOffset}%`, String(mapStyle.cloudMiddleOpacity)],
      ['100%', '0'],
    ] as const) {
      const stop = document.createElementNS(SVG_NS, 'stop');
      stop.setAttribute('offset', offset);
      stop.setAttribute('stop-color', color);
      stop.setAttribute('stop-opacity', opacity);
      gradient.append(stop);
    }
    defs.append(gradient);
    const value = `url(#${id})`;
    cloudFills.set(color, value);
    return value;
  };

  const edgeLayer = document.createElementNS(SVG_NS, "g");
  edgeLayer.setAttribute("class", "map3d-edges");
  edgeLayer.setAttribute("stroke", colors.linkStroke);
  edgeLayer.setAttribute("stroke-width", String(mapStyle.edgeWidth));
  edgeLayer.setAttribute("stroke-linecap", "round");
  edgeLayer.setAttribute("fill", "none");
  if (!showEdges) edgeLayer.style.display = "none";

  /*
   * El hilo del recorrido abierto, entre las aristas y los nombres.
   *
   * Debajo de los nombres para no taparlos y encima de las aristas porque es lo
   * que se viene a ver. En tres dimensiones el hilo se proyecta como todo lo
   * demás: son los mismos puntos, mirados desde donde esté la cámara.
   */
  const threadLayer = document.createElementNS(SVG_NS, "g");
  threadLayer.setAttribute("class", "thread-layer");

  const resourceLayer = document.createElementNS(SVG_NS, 'g');
  resourceLayer.setAttribute('class', 'map3d-resources');

  const nodeLayer = document.createElementNS(SVG_NS, "g");
  nodeLayer.setAttribute("class", "map3d-nodes");
  nodeLayer.setAttribute("font-family", fontFamily);
  nodeLayer.setAttribute("text-anchor", "middle");
  /*
   * Los nombres no escuchan al puntero; escucha el mapa y decide él.
   *
   * Aquí hubo un rectángulo transparente por nombre, puesto para poder acertarle
   * a un nombre de ocho píxeles sin tener que dar en la tinta. Y fue peor: un
   * nombre de veinticuatro letras ocupa ciento catorce píxeles de ancho, así que
   * a poca densidad esos rectángulos se tapan unos a otros y el de encima —el
   * más cercano a la cámara— se quedaba con los clics de todos los de detrás.
   * Medido: apuntando al centro del rectángulo de un nombre, el clic lo recibía
   * otro. Por eso pulsar dos veces no abría nada: cada pulsación podía resolver
   * a un nodo distinto y nunca llegaban a ser dos sobre el mismo.
   *
   * Acertar es una cuenta, no una cuestión de en qué orden quedaron los hermanos.
   */
  nodeLayer.setAttribute("pointer-events", "none");

  svg.append(defs, edgeLayer, threadLayer, resourceLayer, nodeLayer);
  container.append(svg);

  // ---------------------------------------------------------------------
  // Un elemento por nodo y uno por arista, creados una vez. Después sólo se
  // les mueven los atributos: crear y destruir elementos en cada cuadro es lo
  // único que hace lento a SVG.
  // ---------------------------------------------------------------------
  const drawn: Drawn[] = nodes.map((node) => {
    const lines = wrapText(node.name, MAX_LABEL_CHARS);
    const fontWorld = node.central === true ? WORLD_FONT_CENTRAL : WORLD_FONT;
    const longest = lines.reduce((most, line) => Math.max(most, line.length), 0);

    const group = document.createElementNS(SVG_NS, "g");
    group.setAttribute("class", node.trail === true ? "map3d-node trail-node" : "map3d-node");
    /*
     * La página del recorrido abierto deja de dibujarse como nodo.
     *
     * Sigue en la simulación —sus enlaces son los que mantienen a sus paradas
     * juntas— y sólo se deja de pintar: un argumento no está *al lado* de sus
     * premisas sino *entre* ellas. @guarantee TheTrailsNodeBecomesTheThread.
     */
    if (settings.thread != null && node.id === settings.thread.page) {
      group.setAttribute("display", "none");
    }
    group.dataset["id"] = node.id;
    group.style.cursor = "pointer";
    const focused = nodes.find((one) => one.central === true);
    const reason = focused === undefined ? null : proximityExplanation(node, focused, data.links, graphLens);
    const title = document.createElementNS(SVG_NS, 'title');
    title.textContent = reason ?? node.name;
    group.setAttribute('tabindex', '0');
    group.setAttribute('role', 'link');
    group.setAttribute('aria-label', reason === null ? node.name : `${node.name}. ${reason}`);
    group.append(title);

    let sphere: SVGCircleElement | null = null;
    const radius = planarNodeRadius(node.blockCount, sizeReference);
    if (representation === 'node') {
      sphere = document.createElementNS(SVG_NS, 'circle');
      sphere.setAttribute('class', 'map3d-sphere');
      sphere.setAttribute('stroke', 'none');
      group.append(sphere);
    }

    const texts = lines.map((line, i) => {
      const text = document.createElementNS(SVG_NS, "text");
      text.textContent = line;
      // El bloque de líneas va centrado en el nodo, no colgando de él.
      text.dataset["row"] = String(i - (lines.length - 1) / 2);
      group.append(text);
      return text;
    });

    // El halo de las páginas por las que se acaba de pasar. Va detrás del texto
    // y con el mismo texto, engordado: en SVG un contorno es un `stroke` bajo el
    // relleno, y así el nombre se despega del fondo sin caja ninguna.
    const hist = historyMap.get(node.id.toLowerCase());
    if (hist !== undefined) {
      group.dataset["hist"] = String(hist);
    }

    nodeLayer.append(group);
    return {
      node,
      lines,
      longest,
      halfWidth: (longest * CHAR_EM * fontWorld) / 2,
      halfHeight: (lines.length * LINE_EM * fontWorld) / 2,
      fontWorld,
      group,
      texts,
      sphere,
      radius,
      depth: 0,
      sx: 0,
      sy: 0,
      sw: 0,
      sh: 0,
      sr: 0,
    };
  });

  const drawnById = new Map(drawn.map((d) => [d.node.id, d]));

  const focusedNode = nodes.find((node) => node.central === true) ?? null;
  const resources = externalResourcesForMap(data).map((resource: GraphResource) => {
    const group = document.createElementNS(SVG_NS, 'g');
    group.setAttribute('class', 'map3d-resource');
    group.setAttribute('tabindex', '0');
    group.setAttribute('role', 'link');
    group.setAttribute('aria-label', `Enlace externo: ${resource.domain}`);
    group.style.cursor = 'pointer';
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('stroke', 'var(--text)');
    line.setAttribute('stroke-width', '1');
    line.setAttribute('stroke-dasharray', '2 3');
    const circle = document.createElementNS(SVG_NS, 'circle');
    circle.setAttribute('r', '4.8');
    circle.setAttribute('fill', 'var(--bg)');
    circle.setAttribute('stroke', 'var(--text)');
    circle.setAttribute('stroke-width', '1.4');
    const title = document.createElementNS(SVG_NS, 'title');
    title.textContent = resource.url;
    group.append(line, circle, title);
    resourceLayer.append(group);
    const open = (event: Event): void => {
      event.stopPropagation();
      settings.openExternalResource?.(resource.url);
    };
    group.addEventListener('click', open);
    group.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      open(event);
    });
    return { resource, line, group };
  });

  /*
   * Con quien se nombra cada pagina, para poder encenderlo al pasar por encima.
   *
   * Se arma una vez y no en cada movimiento del raton: recorrer las novecientas
   * aristas por cada pixel que se mueve el puntero es lo unico que podria hacer
   * lento a esto.
   */
  const neighbours = new Map<string, Set<string>>();
  for (const l of links) {
    if (!neighbours.has(l.source)) neighbours.set(l.source, new Set());
    if (!neighbours.has(l.target)) neighbours.set(l.target, new Set());
    (neighbours.get(l.source) as Set<string>).add(l.target);
    (neighbours.get(l.target) as Set<string>).add(l.source);
  }

  /*
   * Los tramos del recorrido, si hay uno abierto.
   *
   * Un tramo cuyo extremo no está en este vecindario no se puede dibujar: no hay
   * adónde. Se deja fuera en vez de dibujarlo hacia el vacío, y el número que
   * falta en la cadena dice que faltaba.
   */
  const thread = settings.thread ?? null;
  /*
   * Si es la primera vez que se dibuja este recorrido.
   *
   * Se mira aquí y no abajo, junto a las fuerzas, porque `framed` lo escribe
   * `fit()` en cuanto encuadra, y para entonces la respuesta ya sería que no.
   */
  const opening = thread !== null && thread.page !== framed;
  const threads: { line: SVGLineElement; a: Point; b: Point }[] = [];
  /*
   * El número va sobre el nombre y no sobre el punto donde está.
   *
   * Con un desplazamiento fijo, en cuanto el encuadre acerca las paradas el
   * número queda dentro del nombre y no se lee ninguno de los dos. Se guarda el
   * nodo dibujado, que en cada cuadro sabe cuánto mide en pantalla.
   */
  const stopMarks: { text: SVGTextElement; of: string }[] = [];

  if (thread !== null) {
    thread.kinds.forEach((kind, at) => {
      const from = thread.stops[at]?.page;
      const to = thread.stops[at + 1]?.page;
      const a = from == null ? undefined : byId.get(from);
      const b = to == null ? undefined : byId.get(to);
      if (a === undefined || b === undefined) return;
      const line = document.createElementNS(SVG_NS, "line");
      line.setAttribute("class", kind === "by_path" ? "thread" : "thread open-ground");
      threadLayer.append(line);
      threads.push({ line, a, b });
    });
    for (const stop of thread.stops) {
      if (stop.page == null || byId.get(stop.page) === undefined) continue;
      const text = document.createElementNS(SVG_NS, "text");
      text.setAttribute("class", "thread-stop");
      text.setAttribute("text-anchor", "middle");
      text.textContent = String(stop.ordinal);
      threadLayer.append(text);
      stopMarks.push({ text, of: stop.page });
    }
  }

  /*
   * Miles de aristas no son miles de objetos interactivos: son el fondo del
   * mapa. Dibujarlas como una línea SVG por vínculo obligaba a escribir seis
   * atributos DOM por arista y por cuadro al girar. En grado dos eso son más de
   * veinte mil mutaciones por cuadro. Cuatro trazados, agrupados por lejanía,
   * conservan el desvanecimiento y reducen el trabajo DOM a cuatro escrituras.
   * Las dos direcciones señaladas usan otros dos trazados sólo mientras se
   * inspecciona un nodo.
   */
  const edgeBuckets = [0.16, 0.3, 0.45, 0.6].map((opacity) => {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('opacity', String(opacity));
    edgeLayer.append(path);
    return path;
  });
  const outgoingEdges = document.createElementNS(SVG_NS, 'path');
  outgoingEdges.setAttribute('stroke', colors.linkOut);
  outgoingEdges.setAttribute('opacity', '0.8');
  const incomingEdges = document.createElementNS(SVG_NS, 'path');
  incomingEdges.setAttribute('stroke', colors.linkIn);
  incomingEdges.setAttribute('opacity', '0.8');
  edgeLayer.append(outgoingEdges, incomingEdges);
  const edges = links.map((l) => ({
    a: l.source,
    b: l.target,
    // Los extremos ya se proyectan arriba como nodos. Reutilizar esas
    // coordenadas evita proyectar de nuevo dos puntos por cada arista: en grado
    // dos eran casi ocho mil proyecciones redundantes por cuadro.
    source: drawnById.get(l.source) as Drawn,
    target: drawnById.get(l.target) as Drawn,
  }));

  // ---------------------------------------------------------------------
  // La cámara.
  // ---------------------------------------------------------------------
  const lensNow = (): Lens => ({
    fov: 50,
    width: container.clientWidth,
    height: container.clientHeight,
  });

  const embedded = settings.camera?.kind === '3d' ? settings.camera : null;
  let orbit: Orbit = embedded !== null ? {
    centre: { ...embedded.centre },
    distance: embedded.distance,
    azimuth: embedded.azimuth,
    elevation: embedded.elevation,
  } : heldOrbit ?? {
    centre: { x: 0, y: 0, z: 0 },
    distance: 400,
    azimuth: previousDirection?.azimuth ?? 0,
    elevation: previousDirection?.elevation ?? 0,
  };
  /** Si alguien ya decidió desde dónde mira. Encuadrar por encima sería quitarle el mapa. */
  let moved = heldOrbit !== null || embedded !== null;
  /** Un gesto de cámara manda incluso si el autoencuadre del hilo llega después. */
  const claimCamera = (): void => {
    moved = true;
    claimedFor = thread?.page ?? focusId;
  };

  /**
   * Sobre que nombre esta el puntero, y con quien se nombra ese nombre.
   *
   * @guarantee GraphNodesAreTheirNames. Pasar por encima de una pagina apaga
   * todo lo demas y enciende lo que ella nombra: es la manera de leer una arista
   * en un dibujo donde hay novecientas. En dos dimensiones esto existe desde el
   * principio; aqui faltaba, y sin ello las aristas eran una maraña que no se
   * podia interrogar.
   */
  let hovered: string | null = null;
  let lit: Set<string> = new Set();
  let relation = new Map<string, 'in' | 'out' | 'both'>();
  let focused: string | null = null;

  const inspect = (id: string | null): void => {
    hovered = id;
    lit = id === null ? new Set() : new Set([id, ...(neighbours.get(id) ?? [])]);
    relation = new Map();
    if (id !== null) {
      for (const link of links) {
        if (link.source === id) relation.set(link.target, relation.get(link.target) === 'in' ? 'both' : 'out');
        if (link.target === id) relation.set(link.source, relation.get(link.source) === 'out' ? 'both' : 'in');
      }
    }
  };

  /** La caja que ocupa el grafo, midiendo los nombres y no sólo sus centros. */
  const graphBox = (): Box | null => {
    let any = false;
    const min = { x: Infinity, y: Infinity, z: Infinity };
    const max = { x: -Infinity, y: -Infinity, z: -Infinity };
    for (const d of drawn) {
      const { x, y, z } = d.node as GraphNode & Partial<Point>;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      // Aquí estuvo el fallo que este mapa arrastró meses: encuadrar los centros
      // de los nodos. Un nodo es su nombre, y un nombre de diez letras mide
      // treinta unidades: un grafo de un solo nodo tiene radio cero medido entre
      // centros, y encuadrar ese cero deja la cámara dentro del nombre.
      const halfWidth = representation === 'node' ? d.radius : d.halfWidth;
      const halfHeight = representation === 'node' ? d.radius : d.halfHeight;
      min.x = Math.min(min.x, (x as number) - halfWidth);
      max.x = Math.max(max.x, (x as number) + halfWidth);
      min.y = Math.min(min.y, (y as number) - halfHeight);
      max.y = Math.max(max.y, (y as number) + halfHeight);
      min.z = Math.min(min.z, z as number);
      max.z = Math.max(max.z, z as number);
      any = true;
    }
    return any ? { min, max } : null;
  };

  /**
   * La página que se está leyendo, que es en torno a lo que gira el mapa.
   *
   * El servidor marca como `central` el centro del vecindario, que es la página
   * en foco. Si por lo que sea no viniera marcada, se cae al nodo señalado.
   */
  const focus = (): (GraphNode & Partial<Point>) | null => {
    const central = nodes.find((n) => n.central === true);
    if (central !== undefined) return central;
    if (selected === null) return null;
    return (byId.get(selected) as (GraphNode & Partial<Point>) | undefined) ?? null;
  };

  /**
   * Poner la cámara donde el grafo entero se vea, girando en torno a la página
   * que se lee y sin cambiar desde dónde se mira.
   *
   * El centro de la órbita no es el centro de masa del vecindario sino uno
   * mismo: un mapa contesta «dónde estoy», y arrastrar tiene que dar vueltas
   * alrededor de la página en foco, no alrededor de un punto que se desplaza
   * cada vez que entra o sale un vecino. Encuadrar sigue siendo meter el
   * vecindario entero en cuadro; lo que cambia es en torno a qué.
   *
   * @guarantee TheMapArrivesFramed
   */
  const fit = (): void => {
    /*
     * Un recorrido recién abierto se encuadra aunque alguien haya movido la
     * cámara antes, y una sola vez. Se encuadra el vecindario entero: el hilo ya
     * se distingue por color, numeración y tipo de trazo, y aislarlo convertiría
     * el control de alcance en una promesa sin efecto.
     */
    if (
      embedded === null &&
      thread !== null &&
      thread.page !== framed &&
      thread.page !== claimedFor
    ) {
      const box = graphBox();
      if (box !== null) {
        const yo = focus();
        orbit =
          yo === null || !Number.isFinite(yo.x) || !Number.isFinite(yo.y) || !Number.isFinite(yo.z)
            ? frameBox(box, lensNow(), orbit.azimuth, orbit.elevation)
            : frameAround(
                box,
                { x: yo.x as number, y: yo.y as number, z: yo.z as number },
                lensNow(),
                orbit.azimuth,
                orbit.elevation,
              );
        framed = thread.page;
        moved = true;
        return;
      }
    }
    if (moved) return;
    const box = graphBox();
    if (box === null) return;
    const lens = lensNow();
    const yo = focus();
    orbit =
      yo === null || !Number.isFinite(yo.x) || !Number.isFinite(yo.y) || !Number.isFinite(yo.z)
        ? frameBox(box, lens, orbit.azimuth, orbit.elevation)
        : frameAround(
            box,
            { x: yo.x as number, y: yo.y as number, z: yo.z as number },
            lens,
            orbit.azimuth,
            orbit.elevation,
          );
  };

  /**
   * Lleva el centro de la orbita a otro punto moviendose, no de un cuadro al otro.
   *
   * Es la diferencia entre que el mapa se desplace y que parpadee. Un salto
   * instantaneo obliga a quien mira a reconocer de nuevo donde esta —nada le dice
   * que lo de antes y lo de ahora son el mismo dibujo— mientras que trescientos
   * milisegundos de recorrido lo dicen solos. El resto de la camara no se toca:
   * el angulo y la distancia son de quien mira.
   *
   * La suavizacion es la de siempre, mas rapida al principio y frenando al
   * final, que es como se para algo que tiene peso.
   */
  let gliding: number | null = null;
  const glideTo = (to: Point, ms = 320): void => {
    if (gliding !== null) cancelAnimationFrame(gliding);
    const from = orbit.centre;
    const spans = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
    // Un salto de nada no merece recorrido: se pone y ya.
    if (Math.hypot(spans.x, spans.y, spans.z) < 1e-3 || ms <= 0) {
      orbit = { ...orbit, centre: to };
      heldOrbit = orbit;
      paint();
      sortByDepth();
      return;
    }
    const started = performance.now();
    const step = (now: number): void => {
      const t = Math.min(1, (now - started) / ms);
      const eased = 1 - (1 - t) * (1 - t) * (1 - t);
      orbit = {
        ...orbit,
        centre: {
          x: from.x + spans.x * eased,
          y: from.y + spans.y * eased,
          z: from.z + spans.z * eased,
        },
      };
      heldOrbit = orbit;
      paint();
      if (t < 1) {
        gliding = requestAnimationFrame(step);
        return;
      }
      gliding = null;
      sortByDepth();
    };
    gliding = requestAnimationFrame(step);
  };

  // ---------------------------------------------------------------------
  // Pintar. Es lo único que corre por cuadro, así que va escrito para no
  // reservar memoria ni tocar el DOM más de lo necesario.
  // ---------------------------------------------------------------------
  const paint = (): void => {
    shownOrbit = { ...orbit, centre: { ...orbit.centre } };
    const lens = lensNow();
    if (lens.width < 1 || lens.height < 1) return;

    for (const d of drawn) {
      const n = d.node as GraphNode & Partial<Point>;
      const at = project(
        { x: n.x ?? 0, y: n.y ?? 0, z: n.z ?? 0 },
        orbit,
        lens,
      );
      d.depth = at.depth;

      const px = Math.min(
        Math.max(d.fontWorld * at.scale, SCREEN_FONT_MIN),
        SCREEN_FONT_MAX,
      );
      d.group.setAttribute("transform", `translate(${at.x.toFixed(1)},${at.y.toFixed(1)})`);
      d.group.setAttribute("font-size", px.toFixed(2));

      /*
       * El mismo orden de precedencia que en dos dimensiones: lo señalado gana
       * al rastro, y el rastro gana a la página en foco y a lo corriente.
       */
      const central = d.node.central === true;
      const isSelected = selected !== null && d.node.id === selected;
      const visited = historyColor(d.node.id);
      let fill = colors.textNormal;
      if (isSelected) fill = colors.accent;
      else if (visited !== null) fill = visited;
      else if (central) fill = colors.nodeCentral;
      if (representation === 'node' && hovered !== null) {
        const role = relation.get(d.node.id);
        if (d.node.id === hovered || role === 'both') fill = colors.accent;
        else if (role === 'out') fill = colors.linkOut;
        else if (role === 'in') fill = colors.linkIn;
      }
      d.group.setAttribute("fill", fill);
      d.group.setAttribute("font-weight", central || isSelected ? "bold" : "normal");

      // La lejanía se lee también en la tinta: lo de atrás se desvanece, que es
      // lo que da profundidad a un dibujo plano. Sin esto el mapa se ve como una
      // maraña de nombres del mismo peso.
      //
      // Lo señalado, lo visitado y la página en foco se desvanecen menos: son
      // respuestas a «dónde estoy» y quedarían ilegibles justo cuando la órbita
      // las manda al fondo, que es cuando más falta hace no perderlas de vista.
      const floor = isSelected || central || visited !== null ? 0.55 : 0.28;
      let alpha = lejania(at.depth, orbit.distance, floor);

      /*
       * Y con el puntero sobre un nombre, todo lo demas se aparta.
       *
       * Los mismos valores que en dos dimensiones —dos decimas lo ajeno, uno
       * entero lo vinculado— porque es el mismo gesto contestando la misma
       * pregunta: con quien se nombra esta pagina. La profundidad deja de pesar
       * mientras dura: lo que se esta preguntando es quien esta conectado con
       * quien, no quien esta delante.
       */
      if (hovered !== null) alpha = lit.has(d.node.id) ? 1 : 0.2;
      d.group.setAttribute("opacity", alpha.toFixed(2));

      for (let i = 0; i < d.texts.length; i++) {
        const text = d.texts[i] as SVGTextElement;
        const row = Number(text.dataset["row"] ?? 0);
        text.setAttribute("y", (row * px * LINE_EM).toFixed(1));
        text.setAttribute('display', representation === 'title' || d.node.id === hovered || d.node.id === focused ? '' : 'none');
        if (representation === 'node') {
          text.setAttribute('paint-order', 'stroke');
          text.setAttribute('stroke', 'var(--bg)');
          text.setAttribute('stroke-width', '4');
          text.setAttribute('stroke-linejoin', 'round');
        }
      }

      // El tamaño codifica contenido y no distancia. La profundidad ya se lee
      // en el solapamiento y la opacidad; reducir además el radio volvería
      // indistinguible una página pequeña cercana de una grande lejana.
      const radius = d.radius;
      d.sr = radius;
      if (d.sphere !== null) {
        d.sphere.setAttribute('r', radius.toFixed(1));
        const outlined = isSelected || (hovered !== null && lit.has(d.node.id));
        const role = relation.get(d.node.id);
        const outline = isSelected || d.node.id === hovered || d.node.id === focused || role === 'both'
          ? colors.accent
          : role === 'out'
            ? colors.linkOut
            : role === 'in'
              ? colors.linkIn
              : 'none';
        d.sphere.setAttribute('fill', outlined || nodeFinish === 'flat' ? fill : cloudFill(fill));
        d.sphere.setAttribute(
          'fill-opacity',
          outlined ? '0.62' : nodeFinish === 'flat' ? String(mapStyle.cloudMiddleOpacity) : '1',
        );
        d.sphere.setAttribute('stroke', outlined ? outline : 'none');
        d.sphere.setAttribute('stroke-width', outlined ? String(mapStyle.nodeOutlineWidth) : '0');
      }

      // Dónde quedó el nombre en pantalla. No se dibuja nada con esto: sirve
      // para saber a qué se está apuntando cuando alguien pulsa.
      d.sx = at.x;
      d.sy = at.y;
      d.sw = representation === 'node' ? radius * 2 : d.longest * CHAR_EM * px;
      d.sh = representation === 'node' ? radius * 2 : d.lines.length * LINE_EM * px;
    }

    if (focusedNode !== null) {
      const focusPoint = {
        x: focusedNode.x ?? 0,
        y: focusedNode.y ?? 0,
        z: focusedNode.z ?? 0,
      };
      const from = project(focusPoint, orbit, lens);
      resources.forEach((drawnResource, index) => {
        const offset = resourceOrbit(index, resources.length);
        const to = project({
          x: focusPoint.x + offset.x,
          y: focusPoint.y + offset.y,
          z: focusPoint.z + offset.z,
        }, orbit, lens);
        drawnResource.line.setAttribute('x1', from.x.toFixed(1));
        drawnResource.line.setAttribute('y1', from.y.toFixed(1));
        drawnResource.line.setAttribute('x2', to.x.toFixed(1));
        drawnResource.line.setAttribute('y2', to.y.toFixed(1));
        const circle = drawnResource.group.querySelector('circle');
        circle?.setAttribute('cx', to.x.toFixed(1));
        circle?.setAttribute('cy', to.y.toFixed(1));
        // Es una salida de interfaz de la página enfocada, no un nodo situado
        // detrás en la escena: conserva contraste completo en cualquier cámara.
        drawnResource.group.setAttribute('opacity', '1');
      });
    }

    /** Los nodos dibujados por su identidad, para poner cada número sobre el suyo. */
    const shown = new Map<string, Drawn>();
    for (const d of drawn) shown.set(d.node.id, d);

    for (const one of threads) {
      const a = project(one.a, orbit, lens);
      const b = project(one.b, orbit, lens);
      one.line.setAttribute("x1", a.x.toFixed(1));
      one.line.setAttribute("y1", a.y.toFixed(1));
      one.line.setAttribute("x2", b.x.toFixed(1));
      one.line.setAttribute("y2", b.y.toFixed(1));
    }
    for (const one of stopMarks) {
      const d = shown.get(one.of);
      if (d === undefined) continue;
      one.text.setAttribute("x", d.sx.toFixed(1));
      // Justo encima del nombre, midiéndolo: un número dentro del nombre no se
      // lee, y el nombre con un número encima deja de leerse también.
      one.text.setAttribute("y", (d.sy - d.sh / 2 - 4).toFixed(1));
    }

    const neutral = edgeBuckets.map(() => [] as string[]);
    const outgoing: string[] = [];
    const incoming: string[] = [];
    for (const e of edges) {
      const a = e.source;
      const b = e.target;
      const segment = `M${a.sx.toFixed(1)},${a.sy.toFixed(1)}L${b.sx.toFixed(1)},${b.sy.toFixed(1)}`;
      const alpha = lejania((a.depth + b.depth) / 2, orbit.distance);
      const bucket = Math.min(edgeBuckets.length - 1, Math.floor(alpha * edgeBuckets.length));
      neutral[bucket]?.push(segment);
      if (hovered !== null) {
        if (e.a === hovered) outgoing.push(segment);
        if (e.b === hovered) incoming.push(segment);
      }
    }
    edgeBuckets.forEach((path, index) => {
      path.setAttribute('d', neutral[index]?.join('') ?? '');
      path.setAttribute('opacity', hovered === null ? String([0.16, 0.3, 0.45, 0.6][index]) : '0.1');
    });
    outgoingEdges.setAttribute('d', outgoing.join(''));
    incomingEdges.setAttribute('d', incoming.join(''));
  };

  /*
   * Ordenar por lejanía: lo de más atrás se pinta primero.
   *
   * Es el algoritmo del pintor, y en SVG se hace moviendo hermanos. Cuesta más
   * que mover atributos, así que no se hace en cada cuadro de la simulación —los
   * nodos se mueven poco entre dos cuadros y el orden aguanta— sino cuando la
   * cámara gira, que es cuando el orden cambia de veras.
   */
  const sortByDepth = (): void => {
    const order = [...drawn].sort((a, b) => b.depth - a.depth);
    for (const d of order) nodeLayer.append(d.group);
  };

  /*
   * Cambiar de página mueve el mapa; no lo rehace.
   *
   * Es la diferencia entre un mapa y una imagen. Abrir una página vecina traía
   * antes un reparto nuevo, una simulación nueva y un encuadre nuevo: todo se
   * recolocaba aunque nueve de cada diez nodos fueran los mismos, y llegar a
   * alguna parte se sentía como aterrizar en otro sitio. Ahora los nodos que ya
   * estaban se quedan clavados donde estaban, y lo único que cambia es el punto
   * en torno al cual se gira. El ángulo y la distancia son de quien mira, y no
   * los toca nadie.
   *
   * Sólo cuando no queda nada del reparto anterior —la primera vez, o tras
   * cambiar el alcance— vuelve a encuadrarse desde cero, que es lo que hace
   * `fit`.
   *
   * Va aquí abajo y no donde se decide `remembered`, que es donde estaba: mover
   * el centro dibuja, y dibujar necesita `paint` y `sortByDepth`, que se definen
   * más arriba pero *después* de aquel punto. Llamarlo antes reventaba con un
   * ReferenceError en cada dibujo que viniera del mapa —la zona muerta de un
   * `const`— y el mapa entero desaparecía. TypeScript no lo ve porque la llamada
   * pasa por dentro de otra función.
   */
  if (embedded === null && remembered && heldOrbit !== null) {
    const yo = focus();
    if (
      yo !== null &&
      Number.isFinite(yo.x) &&
      Number.isFinite(yo.y) &&
      Number.isFinite(yo.z)
    ) {
      glideTo({ x: yo.x as number, y: yo.y as number, z: yo.z as number });
    }
  }

  // ---------------------------------------------------------------------
  // Las fuerzas. Las mismas medidas que tenía el mapa anterior.
  // ---------------------------------------------------------------------
  const LINK_DISTANCE = settings.linkDistance ?? 60;
  const sim = forceSimulation(nodes, 3)
    .force("charge", forceManyBody().strength(settings.chargeStrength ?? -260));
  const applyBalanceForces = (value: number): void => {
    balance = graphBalance(value);
    graphLens = balance.lens;
    sim.force("link", balance.links > 0
      ? forceLink(links)
        .id((d: { id: string }) => d.id)
        .distance(LINK_DISTANCE)
        .strength(balance.links)
      : null);
    sim.force("concepts", balance.concepts > 0
      ? conceptGravity(3, balance.concepts) as never
      : null);
  };
  applyBalanceForces(balance.value);

  /*
   * Y los dos resortes del hilo, mientras el recorrido está abierto.
   *
   * Ver `spine.ts`. @guarantee TheThreadStraightensWhileItIsRead.
   *
   * Aquí hay que hacer algo que la vista plana no necesita: **soltar las paradas**.
   * Un nodo que ya tenía sitio va clavado con `fx/fy/fz` para que abrir una página
   * vecina no rehaga el mapa, y un nodo clavado no lo mueve ninguna fuerza. Se
   * sueltan las del recorrido y sólo ésas: el barrio se queda donde estaba, y lo
   * que se acomoda es el argumento.
   */
  const chains: Moving[][] =
    thread === null
      ? []
      : runs(thread.stops.map((one) => one.page)).map((ids) =>
          ids
            .map((id) => nodes.find((one) => one.id === id))
            .filter((one): one is (typeof nodes)[number] => one !== undefined)
            .map((one) => one as unknown as Moving),
        );
  const spines = straightenableRuns(chains);
  if (spines.some((chain) => chain.length >= 3)) {
    for (const chain of spines) {
      for (const one of chain as unknown as Record<string, unknown>[]) {
        one["fx"] = null;
        one["fy"] = null;
        one["fz"] = null;
      }
    }
    sim.force("spine", spineForce(spines) as never);
  }

  /*
   * La fuerza de centrado, solo cuando no hay nada que recordar.
   *
   * Tira de todos los nodos hacia el origen del mundo, y eso esta bien para un
   * grafo que nace: lo junta en torno a un punto conocido. Pero cuando hay
   * posiciones conservadas, el dibujo ya no vive en el origen —vive donde lo
   * dejo la simulacion anterior— y los nodos clavados no ceden. Entonces la
   * fuerza solo actua sobre los nuevos, y se los lleva al origen, lejos de los
   * vecinos entre los que tenian que colocarse. El grafo se desgarra en dos.
   *
   * Sin ella, un nodo nuevo lo colocan sus vinculos y la repulsion de quienes ya
   * estan, que es exactamente donde deberia caer.
   */
  if (!remembered) sim.force("centre", forceCenter(0, 0, 0));

  /*
   * Si todo venía colocado no hay nada que reordenar.
   *
   * @guarantee TheMapHoldsItsPositions. Recalentar un grafo ya acomodado era lo
   * que lo hacía crecer un poco más en cada dibujo, hasta dejarlo del tamaño de
   * una mancha tras unas cuantas idas y vueltas.
   */
  /*
   * Salvo cuando el recorrido acaba de abrirse: entonces se calienta poco y se ve
   * el argumento acomodarse. 0,35 sobre un mapa ya asentado deja a los enlaces y a
   * la repulsión cerca de su equilibrio, así que lo que se mueve es lo que piden
   * los resortes nuevos y no una redistribución entera.
   */
  const settling = allPlaced && opening && spines.some((chain) => chain.length >= 3);
  if (!settling) {
    if (allPlaced) sim.alpha(0).stop();
  } else if (document.hidden) {
    /*
     * Con la pestaña de fondo no hay animación que valga, y aquí además no hay
     * *nada*: el reloj de d3 pide cuadros al navegador, y a lo que nadie mira no
     * se los dan. Sin esto el mapa se quedaba sin pintar hasta que alguien
     * volviera. Se resuelve de una vez y al volver ya está puesto.
     */
    sim.alpha(0.55).alphaDecay(0.018);
    while (sim.alpha() > 0.02) sim.tick();
    sim.alpha(0).stop();
  } else {
    sim.alpha(0.55).alphaDecay(0.018).restart();
  }

  const rememberPlaces = (): void => {
    for (const n of nodes as (GraphNode & Partial<Point>)[]) {
      if (!Number.isFinite(n.x) || !Number.isFinite(n.y) || !Number.isFinite(n.z)) continue;
      positions.set(n.id, { x: n.x as number, y: n.y as number, z: n.z as number });
    }
  };

  governGraphBalance = (value: number, final: boolean): void => {
    const next = graphBalance(value).value;
    if (!graphBalanceNeedsLayout(balance.value, next, final)) {
      rememberPlaces();
      paint();
      sortByDepth();
      return;
    }
    applyBalanceForces(next);
    for (const node of nodes) {
      Object.assign(node, { fx: null, fy: null, fz: null });
    }
    sim.stop().alpha(final ? 0.55 : 0.3);
    const ticks = final ? 140 : 28;
    for (let step = 0; step < ticks; step += 1) sim.tick();
    sim.stop();
    rememberPlaces();
    fit();
    paint();
    sortByDepth();
  };

  sim.on("tick", () => {
    fit();
    paint();
  });
  sim.on("end", () => {
    rememberPlaces();
    // El reparto asentado vuelve a quedar quieto. Durante una manipulación se
    // liberan los nodos para que respondan a los elásticos; al terminar, fijar
    // el resultado evita que una entrega o repintado posterior lo siga moviendo.
    for (const node of nodes as SpatialNode[]) {
      if (!Number.isFinite(node.x) || !Number.isFinite(node.y) || !Number.isFinite(node.z)) continue;
      node.fx = node.x as number;
      node.fy = node.y as number;
      node.fz = node.z as number;
    }
    fit();
    paint();
    sortByDepth();
  });

  /*
   * Con todo colocado la simulación no va a emitir nada: se dibuja aquí.
   *
   * También cuando se está acomodando un recorrido, aunque parezca que sobra: si
   * el reloj no llega a arrancar —la pestaña de fondo, un acomodo que se resolvió
   * de una vez— nadie más pinta, y el mapa se quedaba en blanco. Un cuadro de más
   * no se ve; ninguno, sí.
   */
  if (allPlaced) {
    fit();
    paint();
    sortByDepth();
  }

  /*
   * Una órbita optativa y lenta alrededor de Y. Se mide por tiempo y no por
   * cuadros, para que una pantalla de 144 Hz no gire más rápido que una de 60.
   * La preferencia de reducir movimiento manda incluso si quedó encendido el
   * interruptor en otra sesión.
   */
  let autoRotating: number | null = null;
  let rotationEnabled = false;
  let previousRotationFrame: number | null = null;
  let lastSorted = 0;
  const rotate = (now: number): void => {
    if (!rotationEnabled) return;
    if (previousRotationFrame !== null) {
      // Una pestaña suspendida no recupera de golpe todo el tiempo perdido.
      orbit = advanceAutoRotation(orbit, Math.min(64, now - previousRotationFrame));
      heldOrbit = orbit;
      paint();
      // Reordenar hermanos SVG es más caro que proyectarlos. A esta velocidad,
      // dos veces por segundo mantiene correcto el orden sin trabajo inútil.
      if (now - lastSorted >= 500) {
        sortByDepth();
        lastSorted = now;
      }
    }
    previousRotationFrame = now;
    autoRotating = requestAnimationFrame(rotate);
  };
  const setAutoRotation = (enabled: boolean): void => {
    const allowed = enabled && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (allowed === rotationEnabled) return;
    rotationEnabled = allowed;
    previousRotationFrame = null;
    if (allowed) {
      autoRotating = requestAnimationFrame(rotate);
    } else if (autoRotating !== null) {
      cancelAnimationFrame(autoRotating);
      autoRotating = null;
    }
  };
  governAutoRotation = setAutoRotation;
  setAutoRotation(settings.autoRotate === true);

  // ---------------------------------------------------------------------
  // La mano. Un dedo gira; dos dedos acercan y corren; la rueda acerca.
  //
  // El reparto es el de cualquier mapa de teléfono, y por eso no hay nada que
  // aprender: un dedo manipula el objeto, dos dedos manipulan la vista.
  // ---------------------------------------------------------------------

  /**
   * El gesto en curso: un dedo que gira, o dos que acercan y corren.
   *
   * El tacto se atiende aqui entero y no se le deja nada a `d3.drag`, que queda
   * solo para el raton. Dos motivos: `d3.drag` engancha el tacto unicamente si
   * detecta una pantalla tactil, asi que en un escritorio con pantalla tactil
   * dudosa el giro no llegaba; y con dos dedos abre dos arrastres a la vez, de
   * modo que el mapa giraba mientras se acercaba, que es un revoltijo del que no
   * se sale.
   */
  let spin: { x: number; y: number; travelled: number; node: Drawn | null } | null = null;
  let pinch: { spread: number; x: number; y: number } | null = null;
  let touchTap: Drawn | null = null;
  let touchPreview: string | null = null;
  /** Cuanto lleva recorrido el arrastre de raton en curso. */
  let travelled = 0;

  /**
   * Cuanto se le permite temblar a un dedo antes de dejar de ser un toque.
   *
   * Por debajo de esto no se llama a `preventDefault`, y sin `preventDefault` el
   * navegador emite el `click` con que se señala y se abre una pagina. Cortarlo
   * de raiz en `touchstart` —que es lo comodo— deja el mapa imposible de usar
   * con el dedo: se puede girar y no se puede abrir nada.
   */
  const TAP_SLOP = 8;

  /** El nodo que recibió el gesto y si la mano ya superó el umbral de clic. */
  let nodeDrag: { drawn: Drawn; active: boolean } | null = null;

  const beginNodeDrag = (drawn: Drawn): void => {
    const held = drawn.node as SpatialNode;
    if (!Number.isFinite(held.x) || !Number.isFinite(held.y) || !Number.isFinite(held.z)) return;
    nodeDrag = { drawn, active: true };
    selected = drawn.node.id;
    inspect(null);
    claimCamera();
    heldOrbit = orbit;

    // La mano fija un nodo; el resto vuelve a obedecer los resortes. Así el
    // gesto recompone la trama y no arrastra una etiqueta aislada sobre una
    // imagen congelada.
    for (const node of nodes as SpatialNode[]) {
      node.fx = null;
      node.fy = null;
      node.fz = null;
    }
    held.fx = held.x as number;
    held.fy = held.y as number;
    held.fz = held.z as number;
    sim.alphaTarget(0.18).restart();
    paint();
  };

  const moveDraggedNode = (dx: number, dy: number): void => {
    if (nodeDrag?.active !== true) return;
    const node = nodeDrag.drawn.node as SpatialNode;
    const point = { x: node.x ?? 0, y: node.y ?? 0, z: node.z ?? 0 };
    const next = moveOnViewPlane(point, dx, dy, orbit, lensNow());
    Object.assign(node, next, { fx: next.x, fy: next.y, fz: next.z });
    positions.set(node.id, next);
    paint();
    sortByDepth();
  };

  const endNodeDrag = (): void => {
    if (nodeDrag?.active === true) {
      sim.alphaTarget(0);
      rememberPlaces();
    }
    nodeDrag = null;
  };

  /** La separacion entre dos dedos y el punto medio entre ellos. */
  const measure = (touches: TouchList): { spread: number; x: number; y: number } => {
    const a = touches[0] as Touch;
    const b = touches[1] as Touch;
    return {
      spread: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY),
      x: (a.clientX + b.clientX) / 2,
      y: (a.clientY + b.clientY) / 2,
    };
  };

  const turn = (dx: number, dy: number): void => {
    orbit = {
      ...orbit,
      azimuth: orbit.azimuth - dx * TURN_PER_PIXEL,
      // Arrastrar hacia abajo mira desde arriba: la mano empuja el grafo, no la
      // camara. Es el convenio de cualquier visor y no hace falta pensarlo.
      elevation: clampElevation(orbit.elevation + dy * TURN_PER_PIXEL),
    };
    heldOrbit = orbit;
  };

  const onTouchStart = (event: TouchEvent): void => {
    if (event.touches.length >= 2) {
      // Dos dedos no son un toque: aqui si se corta, y de paso no queda un giro
      // a medias por debajo.
      event.preventDefault();
      endNodeDrag();
      pinch = measure(event.touches);
      spin = null;
      claimCamera();
      return;
    }
    const finger = event.touches[0] as Touch;
    spin = {
      x: finger.clientX,
      y: finger.clientY,
      travelled: 0,
      node: pick(finger.clientX, finger.clientY),
    };
    // Sin `preventDefault`: todavia puede ser un toque, y un toque tiene que
    // llegar como `click`.
  };

  const onTouchMove = (event: TouchEvent): void => {
    if (event.touches.length >= 2 && pinch !== null) {
      event.preventDefault();
      const now = measure(event.touches);
      // Separar los dedos acerca: la distancia de la orbita se divide por cuanto
      // se abrio el pellizco. Con la separacion en cero —dos dedos exactamente
      // encima— no hay razon que valga y se deja como estaba.
      if (pinch.spread > 0 && now.spread > 0) orbit = zoomBy(orbit, pinch.spread / now.spread);
      // Y el punto medio arrastra el mapa, asi que pellizcar y correr es un solo
      // gesto y no dos que haya que hacer por turnos.
      orbit = panBy(orbit, now.x - pinch.x, now.y - pinch.y, lensNow());
      pinch = now;
      heldOrbit = orbit;
      claimCamera();
      paint();
      sortByDepth();
      return;
    }

    if (spin === null || event.touches.length !== 1) return;
    const finger = event.touches[0] as Touch;
    const dx = finger.clientX - spin.x;
    const dy = finger.clientY - spin.y;
    spin.x = finger.clientX;
    spin.y = finger.clientY;
    spin.travelled += Math.hypot(dx, dy);
    // Pasado el temblor esto ya es un arrastre: se corta el desplazamiento de la
    // pagina, y con el, el `click` que ya no toca.
    if (spin.travelled < TAP_SLOP) return;
    event.preventDefault();
    if (spin.node !== null) {
      if (nodeDrag?.active !== true) beginNodeDrag(spin.node);
      moveDraggedNode(dx, dy);
    } else {
      claimCamera();
      turn(dx, dy);
      paint();
      sortByDepth();
    }
  };

  const onTouchEnd = (event: TouchEvent): void => {
    if (event.touches.length >= 2) {
      pinch = measure(event.touches);
      return;
    }
    if (event.touches.length === 0 && spin?.travelled !== undefined && spin.travelled < TAP_SLOP) {
      touchTap = spin.node;
    }
    pinch = null;
    endNodeDrag();
    // Levantar un dedo de un pellizco deja el otro girando, sin saltos: el gesto
    // continua desde donde esta ese dedo y no desde donde empezo el pellizco.
    spin =
      event.touches.length === 1
        ? {
            x: (event.touches[0] as Touch).clientX,
            y: (event.touches[0] as Touch).clientY,
            travelled: TAP_SLOP,
            node: null,
          }
        : null;
  };

  svg.addEventListener("touchstart", onTouchStart, { passive: false });
  svg.addEventListener("touchmove", onTouchMove, { passive: false });
  svg.addEventListener("touchend", onTouchEnd);
  svg.addEventListener("touchcancel", onTouchEnd);

  const drag = d3
    .drag<SVGSVGElement, unknown>()
    // Solo raton: el tacto lo lleva entero el bloque de arriba.
    .touchable(false)
    // El filtro de fábrica es `!event.button`, que deja fuera el botón de en
    // medio. Aquí ese botón corre el mapa, así que se admite.
    .filter((event: MouseEvent) => !event.ctrlKey && (event.button === 0 || event.button === 1))
    /*
     * Un pulso con la mano tiembla, y con el umbral en cero d3 lo llama arrastre.
     *
     * `d3.drag` se traga el `click` que sigue a un arrastre —para que soltar el
     * ratón después de mover no abra lo que hay debajo—, y el umbral por defecto
     * es cero píxeles: cualquier temblor entre pulsar y soltar contaba como
     * arrastre y el clic no llegaba nunca. Por eso pulsar un nombre no hacía
     * nada. Seis píxeles es el margen de una mano.
     */
    .clickDistance(TAP_SLOP)
    .on("start", (event: { sourceEvent: MouseEvent }) => {
      svg.style.cursor = "grabbing";
      travelled = 0;
      const source = event.sourceEvent;
      // Shift y el botón central conservan su significado de desplazar la
      // cámara incluso si el gesto empezó encima de un nombre.
      const hit = source.button === 0 && !source.shiftKey
        ? pick(source.clientX, source.clientY)
        : null;
      nodeDrag = hit === null ? null : { drawn: hit, active: false };
    })
    .on("drag", (event: { dx: number; dy: number; sourceEvent: MouseEvent }) => {
      /*
       * Un pulso tiembla, y hasta ahora ese temblor giraba el mapa.
       *
       * `d3.drag` emite arrastre en cuanto el raton se mueve un pixel, asi que
       * pulsar dos veces sobre un nombre movia el grafo por debajo entre una
       * pulsacion y la otra. El mismo margen que ya se le da al dedo, por el
       * mismo motivo: nadie apunta con precision de pixel.
       */
      travelled += Math.hypot(event.dx, event.dy);
      if (travelled < TAP_SLOP) return;
      // Girando no se senala: lo encendido se apaga, y vuelve al soltar.
      if (hovered !== null) inspect(null);
      if (nodeDrag !== null) {
        const hit = nodeDrag.drawn;
        if (!nodeDrag.active) beginNodeDrag(hit);
        moveDraggedNode(event.dx, event.dy);
        return;
      }
      claimCamera();
      /*
       * Con Shift, o con el botón de en medio, arrastrar corre el mapa en vez de
       * girarlo.
       *
       * Es lo que hace falta en un portátil: pellizcar y arrastrar con dos dedos
       * es un gesto de pantalla táctil, y en un trackpad los dos dedos ya están
       * ocupados en otra cosa. Shift y el botón de en medio son el convenio de
       * cualquier programa que muestre algo en tres dimensiones, así que no hay
       * nada que aprender.
       */
      const source = event.sourceEvent;
      if (source?.shiftKey === true || source?.buttons === 4) {
        orbit = panBy(orbit, event.dx, event.dy, lensNow());
        heldOrbit = orbit;
      } else {
        turn(event.dx, event.dy);
      }
      paint();
      sortByDepth();
    })
    .on("end", () => {
      endNodeDrag();
      svg.style.cursor = hovered === null ? "grab" : "pointer";
    });
  d3.select(svg).call(drag);

  const onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    claimCamera();

    /*
     * El pellizco de un trackpad llega como rueda con Ctrl pulsado.
     *
     * No es una tecla que nadie tenga que apretar: es lo que el navegador emite
     * cuando se juntan o se separan dos dedos sobre el trackpad, en todos los
     * sistemas. Atenderlo es hacer que el pellizco funcione igual en el portátil
     * que en el teléfono, gratis.
     */
    if (event.ctrlKey || event.metaKey) {
      // El delta del pellizco es deliberadamente pequeño en navegadores de
      // escritorio. Multiplicarlo evita repetir el gesto varias veces para
      // obtener un cambio visible sin alterar la rueda de ratón.
      orbit = zoomBy(orbit, Math.exp(event.deltaY * 0.025));
    } else {
      if (!trackpad && looksLikeTrackpad(event)) trackpad = true;
      if (trackpad) {
        // Deslizar dos dedos hacia abajo lleva el mapa hacia arriba, como se
        // desplaza cualquier documento. De ahí el signo.
        orbit = panBy(orbit, -event.deltaX, -event.deltaY, lensNow());
      } else {
        // Una rueda de ratón no tiene con qué correr el mapa, así que acerca:
        // es lo que hace en cualquier visor y lo que ya hacía aquí.
        orbit = zoomBy(orbit, event.deltaY > 0 ? 1.12 : 1 / 1.12);
      }
    }

    heldOrbit = orbit;
    paint();
    sortByDepth();
  };
  svg.addEventListener("wheel", onWheel, { passive: false });

  // ---------------------------------------------------------------------
  // Pulsar abre; arrastrar el nodo lo mueve; arrastrar el fondo gira.
  // ---------------------------------------------------------------------
  /**
   * A qué nombre se está apuntando.
   *
   * Se resuelve con una cuenta sobre las cajas que `paint` dejó apuntadas, y no
   * preguntándole al DOM quién está debajo del puntero. La diferencia importa:
   * los nombres se solapan —dos páginas vecinas caen casi en el mismo sitio— y
   * el que el DOM devuelve es el que quedó de último hermano, que es el más
   * cercano a la cámara y no el que se está señalando.
   *
   * Gana aquel a cuyo centro se apuntó más de lleno, medido en fracciones de su
   * propia caja: cero en mitad del nombre, uno en su borde. Así un nombre largo
   * no se queda con los clics de un nombre corto que cae dentro de él, que es lo
   * que pasaba midiendo sólo quién está más cerca de la cámara. Se empata por
   * cercanía, que es lo que decide cuál se ve encima.
   *
   * Se admite hasta un poco más allá del borde —de ahí que el margen pase de
   * uno—: apuntar a un nombre de ocho píxeles no debería exigir puntería de
   * cirujano.
   */
  const AIM_SLACK = 1.6;
  const pick = (clientX: number, clientY: number): Drawn | null => {
    const box = svg.getBoundingClientRect();
    const x = clientX - box.left;
    const y = clientY - box.top;

    let best: Drawn | null = null;
    let bestAim = Infinity;

    for (const d of drawn) {
      if (representation === 'node') {
        const distance = Math.hypot(x - d.sx, y - d.sy);
        const aim = distance / Math.max(d.sr, 7);
        if (aim > AIM_SLACK) continue;
        if (aim < bestAim || (aim === bestAim && best !== null && d.depth < best.depth)) {
          bestAim = aim;
          best = d;
        }
        continue;
      }
      // Media caja, nunca menor que unos pocos píxeles: un nombre lejano se
      // dibuja diminuto y aun así hay que poder señalarlo.
      const halfW = Math.max(d.sw / 2, 6);
      const halfH = Math.max(d.sh / 2, 6);
      const aim = Math.max(Math.abs(x - d.sx) / halfW, Math.abs(y - d.sy) / halfH);
      if (aim > AIM_SLACK) continue;
      if (aim < bestAim || (aim === bestAim && best !== null && d.depth < best.depth)) {
        bestAim = aim;
        best = d;
      }
    }
    return best;
  };

  /** Llevar la órbita a un nodo, conservando desde dónde y a qué distancia se mira. */
  const orbitAround = (d: Drawn): void => {
    const n = d.node as GraphNode & Partial<Point>;
    claimCamera();
    glideTo({ x: n.x ?? 0, y: n.y ?? 0, z: n.z ?? 0 });
  };

  for (const d of drawn) {
    d.group.addEventListener('focus', () => {
      focused = d.node.id;
      inspect(d.node.id);
      paint();
    });
    d.group.addEventListener('blur', () => {
      if (focused === d.node.id) focused = null;
      inspect(null);
      paint();
    });
    d.group.addEventListener('keydown', (event) => {
      if (!is('open-node', event)) return;
      event.preventDefault();
      selected = d.node.id;
      orbitAround(d);
      onClickPage(d.node.name);
    });
  }

  const onClick = (event: MouseEvent): void => {
    const d = pick(event.clientX, event.clientY);
    if (d === null) return;
    if (representation === 'node' && touchTap === d) {
      touchTap = null;
      if (touchPreview !== d.node.id) {
        touchPreview = d.node.id;
        inspect(d.node.id);
        paint();
        return;
      }
    }
    touchTap = null;
    touchPreview = null;
    selected = d.node.id;
    orbitAround(d);
    onClickPage(d.node.name);
  };

  /*
   * Pasar por encima de un nombre enciende con quien se nombra.
   *
   * @guarantee GraphNodesAreTheirNames. Es como se interroga un dibujo con
   * novecientas aristas: apagando todo menos una pagina y sus vinculos. En dos
   * dimensiones existe desde el principio y aqui faltaba.
   *
   * Se repinta solo cuando cambia el nombre senalado, no en cada pixel. Acertar
   * es una cuenta sobre las cajas que el pintado ya conoce —barata— y repintar
   * son mil cuatrocientos atributos —no tanto—, asi que la diferencia entre
   * preguntar y actuar es la que hace que esto no se note.
   *
   * Mientras la mano arrastra no hay hover: se esta girando el mapa, no
   * senalando nada, y encender un nombre distinto por cuadro seria un parpadeo.
   */
  const onMove = (event: MouseEvent): void => {
    if (pinch !== null || (event.buttons & 1) !== 0) return;
    const d = pick(event.clientX, event.clientY);
    const id = d?.node.id ?? null;
    if (id === hovered) return;
    inspect(id);
    svg.style.cursor = id === null ? "grab" : "pointer";
    paint();
  };

  const onLeave = (): void => {
    if (hovered === null) return;
    inspect(focused);
    svg.style.cursor = "grab";
    paint();
  };

  svg.addEventListener("mousemove", onMove);
  svg.addEventListener("mouseleave", onLeave);
  svg.addEventListener("click", onClick);

  // ---------------------------------------------------------------------
  // Los controles de fuera: acercar, alejar, centrar.
  // ---------------------------------------------------------------------
  const onZoom = ((event: CustomEvent<"in" | "out">) => {
    claimCamera();
    orbit = zoomBy(orbit, event.detail === "in" ? 0.67 : 1.5);
    heldOrbit = orbit;
    paint();
  }) as EventListener;

  // Centrar es olvidar lo que la mano hizo y dejar que el encuadre vuelva a
  // decidir, sin cambiar desde dónde se está mirando.
  const onCentre = (() => {
    moved = false;
    heldOrbit = null;
    if (claimedFor === (thread?.page ?? focusId)) claimedFor = null;
    fit();
    paint();
    sortByDepth();
  }) as EventListener;

  document.addEventListener("constel:zoom", onZoom);
  document.addEventListener("constel:center", onCentre);

  // El panel cambia de tamaño al plegar la columna de texto o al arrastrar el
  // divisor, y ninguna de esas dos cosas cambia el tamaño de `window`. Mirar
  // sólo `resize` dejaba las coordenadas calculadas para el panel anterior
  // dentro del SVG nuevo: el mapa parecía estirado hasta que ocurría otro
  // redibujo. Se observa el recinto que de verdad gobierna la lente y se reúne
  // cada ráfaga de cambios en un solo cuadro.
  let resizeFrame: number | null = null;
  const onResize = (): void => {
    if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = null;
      fit();
      paint();
      sortByDepth();
    });
  };
  const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onResize);
  resizeObserver?.observe(container);
  window.addEventListener("resize", onResize);

  teardown = (): void => {
    sim.stop();
    if (gliding !== null) cancelAnimationFrame(gliding);
    if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
    resizeObserver?.disconnect();
    setAutoRotation(false);
    if (governAutoRotation === setAutoRotation) governAutoRotation = null;
    governGraphBalance = null;
    document.removeEventListener("constel:zoom", onZoom);
    document.removeEventListener("constel:center", onCentre);
    window.removeEventListener("resize", onResize);
    svg.removeEventListener("wheel", onWheel);
    svg.removeEventListener("click", onClick);
    svg.removeEventListener("mousemove", onMove);
    svg.removeEventListener("mouseleave", onLeave);
    svg.removeEventListener("touchstart", onTouchStart);
    svg.removeEventListener("touchmove", onTouchMove);
    svg.removeEventListener("touchend", onTouchEnd);
    svg.removeEventListener("touchcancel", onTouchEnd);
    // Lo colocado se anota también al desmontar: cambiar a dos dimensiones antes
    // de que la simulación acabe no debe perder el sitio de los nodos.
    rememberPlaces();
  };
}

/**
 * Cuánto se desvanece algo por estar lejos.
 *
 * Uno a la distancia de la órbita, y va bajando hacia atrás sin llegar a
 * desaparecer: un nombre invisible es un nombre que no está, y el mapa dejaría
 * de decir lo que hay.
 */
function lejania(depth: number, reference: number, floor = 0.28): number {
  if (!Number.isFinite(depth) || !Number.isFinite(reference) || reference <= 0) return 1;
  const t = depth / reference;
  return Math.min(1, Math.max(floor, 1.35 - t * 0.6));
}
