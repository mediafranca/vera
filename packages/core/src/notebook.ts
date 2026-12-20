// La página como programa: quién depende de quién, en qué estado está cada
// bloque y qué recorre un Play.
//
// Aquí no corre nada. Este módulo no conoce el DOM, los recintos ni los
// procesos: recibe una lista de bloques ejecutables con lo que cada uno entrega
// y lo que cada uno usa, y responde tres preguntas con aritmética de grafos.
//
//   1. ¿Cómo se relacionan? — `notebookGraph`
//   2. ¿En qué estado está cada uno? — `cellStates`, `dependentsOf`
//   3. Si alguien pulsa Play aquí, ¿qué se ejecuta y en qué orden? — `playPlan`
//
// Que sea puro es deliberado. El orden de una cadena y la decisión de gastar o
// no una inferencia son las partes de un cuaderno que más conviene poder probar
// sin navegador, y son las mismas en la interfaz, en el servidor y en un agente
// que lee la página por MCP.
//
// Una decisión sigue abierta en la spec y por eso aquí es un parámetro y no una
// constante: qué hace Play cuando a un bloque le falta una entrada. `upstream:
// 'require'` lo deja bloqueado y dice qué falta; `upstream: 'pull'` ejecuta
// primero lo que falta. Ninguna de las dos es el valor por omisión.
//
// Ver specs/reactive-notebook.allium.

/** Los cuatro estados visibles de @invariant FourStatesAreVisible. */
export type CellState = 'no_input' | 'ready' | 'current' | 'stale';

/** Qué hace Play ante una entrada que falta. Pregunta abierta en la spec. */
export type UpstreamPolicy = 'require' | 'pull';

/**
 * Un bloque ejecutable visto desde fuera: una celda o un proceso.
 *
 * Los cuatro booleanos son hechos que otro módulo ya sabe y este no deduce:
 * la interfaz sabe si el bloque mostró algo, el registro sabe si su entrada
 * cambió después, y la procedencia sabe si una persona corrigió el resultado.
 */
export interface NotebookNode {
  /** Identidad estable del bloque. */
  id: string;
  /** Nombres que entrega a los demás. Una celda que sólo muestra no tiene. */
  provides: readonly string[];
  /** Nombres que necesita: de otro bloque o del espacio común. */
  uses: readonly string[];
  /** Pide una inferencia o un servicio con cuenta. Las celdas, nunca. */
  spends: boolean;
  /** Ya produjo algo que los demás pueden usar. */
  hasOutput: boolean;
  /** Algo de lo que usa cambió después de su última ejecución. */
  stale: boolean;
  /** Una persona corrigió a mano su resultado (AHandEditedResultIsRespected). */
  pinned?: boolean;
}

/** El grafo derivado de una página. Nada de esto se guarda. */
export interface NotebookGraph {
  /** Los bloques en el orden en que llegaron, que es el de la página. */
  order: readonly string[];
  /** De cada bloque, los bloques de los que toma algo. */
  upstream: ReadonlyMap<string, ReadonlySet<string>>;
  /** De cada bloque, los bloques que toman algo de él. */
  downstream: ReadonlyMap<string, ReadonlySet<string>>;
  /** Nombres que un bloque usa y nadie entrega, ni el espacio común. */
  missingNames: ReadonlyMap<string, readonly string[]>;
  /** Nombres que entregan dos o más bloques: nadie sabe cuál se quiso. */
  ambiguousNames: ReadonlyMap<string, readonly string[]>;
  /** Bloques que se necesitan mutuamente (ACycleIsExplainedAndNotRun). */
  cyclic: ReadonlySet<string>;
}

/** Lo que un Play va a hacer, dicho antes de hacerlo. */
export interface PlayPlan {
  /** Los bloques que se ejecutan, ya en orden. Vacío si no se puede partir. */
  steps: readonly string[];
  /** Cuántos de esos pasos gastan (TheCostIsAnnouncedBeforeItIsSpent). */
  spendingSteps: number;
  /** Bajo 'require': lo que hay que ejecutar antes de poder partir. */
  blockedBy: readonly string[];
  /** Dependientes que no corren porque les falta otra entrada. */
  skipped: readonly string[];
  /** Si el origen está dentro de un círculo, los bloques que lo forman. */
  cycle: readonly string[];
  /** Nombres que el origen usa y que nadie entrega. */
  missingNames: readonly string[];
}

/**
 * Construye el grafo de dependencias de una página.
 *
 * Se usa como primer paso de todo lo demás: `cellStates` y `playPlan` lo
 * llaman internamente, y la interfaz puede llamarlo sola para dibujar qué
 * bloque alimenta a cuál.
 *
 * `common` son los nombres que declara el espacio común de la página. Un
 * nombre que está ahí no crea una arista: el espacio común no se ejecuta, se
 * carga, así que nunca es un paso de la cadena.
 *
 * Un nombre que entregan dos bloques no se resuelve a favor del primero. Se
 * anota como ambiguo y quienes lo usan quedan sin esa entrada, porque elegir en
 * silencio haría que mover un bloque cambiara un resultado.
 */
export function notebookGraph(
  nodes: readonly NotebookNode[],
  common: ReadonlySet<string> = new Set(),
): NotebookGraph {
  const providers = new Map<string, string[]>();
  for (const node of nodes) {
    for (const name of node.provides) {
      const list = providers.get(name) ?? [];
      list.push(node.id);
      providers.set(name, list);
    }
  }

  const upstream = new Map<string, Set<string>>();
  const downstream = new Map<string, Set<string>>();
  const missingNames = new Map<string, string[]>();
  for (const node of nodes) {
    upstream.set(node.id, new Set());
    downstream.set(node.id, new Set());
  }

  for (const node of nodes) {
    const missing: string[] = [];
    for (const name of node.uses) {
      const from = providers.get(name) ?? [];
      const [only] = from;
      if (from.length === 1 && only !== undefined) {
        // Un bloque que usa lo que él mismo entrega no depende de nadie.
        if (only === node.id) continue;
        upstream.get(node.id)?.add(only);
        downstream.get(only)?.add(node.id);
      } else if (from.length === 0 && common.has(name)) {
        continue;
      } else {
        missing.push(name);
      }
    }
    if (missing.length > 0) missingNames.set(node.id, missing);
  }

  const ambiguousNames = new Map<string, string[]>();
  for (const [name, from] of providers) {
    if (from.length > 1) ambiguousNames.set(name, from);
  }

  return {
    order: nodes.map((node) => node.id),
    upstream,
    downstream,
    missingNames,
    ambiguousNames,
    cyclic: cyclicNodes(nodes.map((node) => node.id), upstream),
  };
}

/**
 * Encuentra los bloques que forman parte de un círculo.
 *
 * La usa `notebookGraph`. El método es quitar, vuelta tras vuelta, los bloques
 * que ya no esperan a nadie; lo que no se puede quitar nunca es exactamente lo
 * que está atrapado en un círculo o depende de uno. De ese resto se conservan
 * sólo los que además son alcanzables desde sí mismos, para no acusar de
 * círculo a un bloque que simplemente viene después de uno.
 */
function cyclicNodes(
  ids: readonly string[],
  upstream: ReadonlyMap<string, ReadonlySet<string>>,
): Set<string> {
  const waiting = new Map<string, number>();
  for (const id of ids) waiting.set(id, upstream.get(id)?.size ?? 0);
  const free = ids.filter((id) => waiting.get(id) === 0);
  const removed = new Set<string>();
  while (free.length > 0) {
    const id = free.pop() as string;
    removed.add(id);
    for (const other of ids) {
      if (removed.has(other) || !upstream.get(other)?.has(id)) continue;
      const left = (waiting.get(other) ?? 0) - 1;
      waiting.set(other, left);
      if (left === 0) free.push(other);
    }
  }
  const stuck = ids.filter((id) => !removed.has(id));
  return new Set(stuck.filter((id) => reaches(id, id, upstream, new Set(stuck))));
}

/** ¿Se llega de `from` a `target` subiendo por las dependencias, sin salir de `within`? */
function reaches(
  from: string,
  target: string,
  upstream: ReadonlyMap<string, ReadonlySet<string>>,
  within: ReadonlySet<string>,
): boolean {
  const seen = new Set<string>();
  const pending = [...(upstream.get(from) ?? [])];
  while (pending.length > 0) {
    const id = pending.pop() as string;
    if (id === target) return true;
    if (seen.has(id) || !within.has(id)) continue;
    seen.add(id);
    pending.push(...(upstream.get(id) ?? []));
  }
  return false;
}

/**
 * Recorre el grafo en una dirección y devuelve todo lo alcanzable.
 *
 * La usan `dependentsOf` (hacia abajo) y `playPlan` (hacia arriba y hacia
 * abajo). No incluye el punto de partida.
 */
function closure(
  start: string,
  edges: ReadonlyMap<string, ReadonlySet<string>>,
): Set<string> {
  const seen = new Set<string>();
  const pending = [...(edges.get(start) ?? [])];
  while (pending.length > 0) {
    const id = pending.pop() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    pending.push(...(edges.get(id) ?? []));
  }
  seen.delete(start);
  return seen;
}

/**
 * Todo lo que depende de un bloque, directa o indirectamente.
 *
 * Es la respuesta a @invariant AChangeMarksWhatDependsOnIt: cuando cambia el
 * código de una celda o el valor de un parámetro, quien guarda el estado llama
 * a esta función y marca como desactualizado cada identificador devuelto. La
 * función no marca nada por sí misma ni ejecuta nada.
 */
export function dependentsOf(graph: NotebookGraph, id: string): string[] {
  const reached = closure(id, graph.downstream);
  return graph.order.filter((other) => reached.has(other));
}

/**
 * Lo mismo que `dependentsOf`, partiendo de un nombre del espacio común.
 *
 * Se usa cuando cambia una fuente, un parámetro o una definición: el espacio
 * común no es un nodo del grafo, así que se parte de los bloques que usan ese
 * nombre y se sigue hacia abajo desde ellos.
 */
export function dependentsOfName(
  nodes: readonly NotebookNode[],
  graph: NotebookGraph,
  name: string,
): string[] {
  const reached = new Set<string>();
  for (const node of nodes) {
    if (!node.uses.includes(name)) continue;
    reached.add(node.id);
    for (const other of closure(node.id, graph.downstream)) reached.add(other);
  }
  return graph.order.filter((id) => reached.has(id));
}

/**
 * Dice en qué estado está cada bloque.
 *
 * La usa la interfaz para pintar la marca de cada celda y de cada proceso, y
 * `playPlan` para saber qué falta aguas arriba.
 *
 * - `no_input`: usa algo que nadie entrega todavía, o está en un círculo.
 * - `ready`: tiene todo lo que necesita y nunca se ejecutó.
 * - `current`: lo que muestra corresponde a su entrada.
 * - `stale`: se ejecutó, pero algo de lo que usa cambió después.
 *
 * Un bloque ya ejecutado no vuelve a `no_input` porque su entrada desaparezca:
 * queda `stale`, que es lo cierto — tiene una vista, y esa vista es vieja.
 */
export function cellStates(
  nodes: readonly NotebookNode[],
  common: ReadonlySet<string> = new Set(),
): Map<string, CellState> {
  const graph = notebookGraph(nodes, common);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const states = new Map<string, CellState>();
  for (const node of nodes) {
    if (node.hasOutput) {
      states.set(node.id, node.stale ? 'stale' : 'current');
      continue;
    }
    const lacksName = graph.missingNames.has(node.id) || graph.cyclic.has(node.id);
    const lacksOutput = [...(graph.upstream.get(node.id) ?? [])]
      .some((id) => byId.get(id)?.hasOutput !== true);
    states.set(node.id, lacksName || lacksOutput ? 'no_input' : 'ready');
  }
  return states;
}

/**
 * Calcula qué ejecuta un Play y en qué orden, sin ejecutar nada.
 *
 * La llama la interfaz dos veces: al acercarse a Play, para anunciar cuántos
 * pasos habrá y cuántos gastan, y al pulsarlo, para recorrerlos. El servidor
 * puede llamarla con los mismos datos y debe obtener lo mismo.
 *
 * El plan se arma en tres tramos:
 *
 *   arriba  — lo que al origen le falta. Bajo 'require' eso bloquea el Play y
 *             se devuelve en `blockedBy`. Bajo 'pull' se añade a los pasos. Un
 *             resultado corregido a mano nunca se añade: la cadena parte de él.
 *   origen  — siempre se ejecuta. Pulsar Play es pedirlo, esté o no al día.
 *   abajo   — todo lo que depende del origen, porque su entrada va a cambiar.
 *             Si a uno de ellos le falta otra entrada que la cadena no va a
 *             producir, ese y los que dependen de él quedan en `skipped`.
 *
 * Lo que está al día y no depende del origen no se repite
 * (@invariant WhatIsCurrentIsNotRepeated).
 */
export function playPlan(
  nodes: readonly NotebookNode[],
  origin: string,
  options: { upstream: UpstreamPolicy; common?: ReadonlySet<string> },
): PlayPlan {
  const graph = notebookGraph(nodes, options.common);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const empty: PlayPlan = {
    steps: [], spendingSteps: 0, blockedBy: [], skipped: [], cycle: [], missingNames: [],
  };
  if (!byId.has(origin)) return empty;

  // Un círculo no se rompe eligiendo un extremo: no corre y lo dice.
  const above = closure(origin, graph.upstream);
  const inCycle = graph.order.filter(
    (id) => graph.cyclic.has(id) && (id === origin || above.has(id)),
  );
  if (inCycle.length > 0) return { ...empty, cycle: inCycle };

  const missing = graph.missingNames.get(origin) ?? [];
  if (missing.length > 0) return { ...empty, missingNames: missing };

  // ¿Hay que ejecutar este bloque para que quien lo usa tenga entrada?
  const needed = new Map<string, boolean>();
  const needsRun = (id: string): boolean => {
    const known = needed.get(id);
    if (known !== undefined) return known;
    const node = byId.get(id);
    let answer = false;
    if (node !== undefined && node.pinned !== true) {
      answer = !node.hasOutput || node.stale ||
        [...(graph.upstream.get(id) ?? [])].some(needsRun);
    }
    needed.set(id, answer);
    return answer;
  };

  // Lo que hay que traer para que `id` tenga entrada. Se sube sólo a través
  // de bloques que hay que ejecutar: detrás de uno al día o corregido a mano
  // no se mira, porque la cadena parte de él.
  const toBring = (id: string, into: Set<string> = new Set()): Set<string> => {
    for (const input of graph.upstream.get(id) ?? []) {
      if (into.has(input) || !needsRun(input)) continue;
      into.add(input);
      toBring(input, into);
    }
    return into;
  };

  const bring = toBring(origin);
  const pulled = graph.order.filter((id) => bring.has(id));
  // Un bloque que hay que traer y usa un nombre que nadie entrega no se puede
  // traer: el origen queda sin entrada cualquiera sea la política.
  const unreachable = pulled.flatMap((id) => graph.missingNames.get(id) ?? []);
  if (unreachable.length > 0) return { ...empty, blockedBy: pulled, missingNames: unreachable };
  if (pulled.length > 0 && options.upstream === 'require') {
    return { ...empty, blockedBy: pulled };
  }

  const running = new Set<string>([origin, ...pulled]);
  const skipped = new Set<string>();
  for (const id of topological(graph, closure(origin, graph.downstream))) {
    const inputs = [...(graph.upstream.get(id) ?? [])];
    const ready = !graph.missingNames.has(id) && inputs.every((input) => {
      if (skipped.has(input)) return false;
      if (running.has(input)) return true;
      if (!needsRun(input)) return true;
      // Le falta una entrada que no viene del origen. Sólo 'pull' la trae.
      return false;
    });
    if (ready) {
      running.add(id);
      continue;
    }
    if (options.upstream === 'pull' && !graph.missingNames.has(id)) {
      const extra = [...toBring(id)].filter((input) => !running.has(input));
      const reachable = extra.every((input) => !graph.missingNames.has(input) && !graph.cyclic.has(input));
      const blocked = inputs.some((input) => skipped.has(input));
      if (reachable && !blocked) {
        for (const input of extra) running.add(input);
        running.add(id);
        continue;
      }
    }
    skipped.add(id);
  }

  const steps = topological(graph, running);
  return {
    steps,
    spendingSteps: steps.filter((id) => byId.get(id)?.spends === true).length,
    blockedBy: [],
    skipped: graph.order.filter((id) => skipped.has(id)),
    cycle: [],
    missingNames: [],
  };
}

/**
 * Ordena un subconjunto de bloques de modo que cada uno venga después de
 * aquellos de los que depende.
 *
 * La usa `playPlan`. Entre bloques que no dependen entre sí se conserva el
 * orden de la página, para que la cadena avance en el sentido en que se lee y
 * dos planes iguales den siempre la misma lista
 * (@invariant DependenciesDecideTheOrder dice qué manda; la página sólo
 * desempata).
 */
function topological(graph: NotebookGraph, subset: ReadonlySet<string>): string[] {
  const done = new Set<string>();
  const result: string[] = [];
  const visit = (id: string, path: Set<string>): void => {
    if (done.has(id) || path.has(id)) return;
    path.add(id);
    for (const input of graph.order) {
      if (subset.has(input) && graph.upstream.get(id)?.has(input)) visit(input, path);
    }
    path.delete(id);
    done.add(id);
    result.push(id);
  };
  for (const id of graph.order) if (subset.has(id)) visit(id, new Set());
  return result;
}
