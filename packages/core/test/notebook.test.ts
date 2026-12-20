// La página como programa.
//
// Lo que se fija aquí es la aritmética de una cadena: que el orden lo den las
// dependencias y no la posición, que un Play alcance exactamente lo que debe, y
// que el costo se sepa antes de gastarlo. El caso que recorre casi todas las
// pruebas es el de PICTOS, porque es el que motivó la regla: comprender y
// componer piden una inferencia, producir es cálculo.
//
// Ver specs/reactive-notebook.allium.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as fc from 'fast-check';

import {
  cellStates,
  dependentsOf,
  dependentsOfName,
  notebookGraph,
  playPlan,
} from '../src/notebook.ts';
import type { NotebookNode } from '../src/notebook.ts';

/** Un bloque que nunca se ejecutó, con lo mínimo que una prueba quiere decir. */
function node(
  id: string,
  uses: string[],
  provides: string[],
  extra: Partial<NotebookNode> = {},
): NotebookNode {
  return { id, uses, provides, spends: false, hasOutput: false, stale: false, ...extra };
}

/** La cadena de PICTOS sobre un texto que vive en el espacio común. */
function pictos(extra: Record<string, Partial<NotebookNode>> = {}): NotebookNode[] {
  return [
    node('comprender', ['frase'], ['nlu'], { spends: true, ...extra['comprender'] }),
    node('componer', ['nlu'], ['composicion'], { spends: true, ...extra['componer'] }),
    node('producir', ['composicion'], ['svg'], extra['producir']),
  ];
}

const COMMON = new Set(['frase']);
const RAN = { hasOutput: true };

describe('el grafo', () => {
  it('une a quien entrega un nombre con quien lo usa', () => {
    const graph = notebookGraph(pictos(), COMMON);
    assert.deepEqual([...(graph.upstream.get('componer') ?? [])], ['comprender']);
    assert.deepEqual([...(graph.downstream.get('componer') ?? [])], ['producir']);
  });

  it('no hace del espacio común un paso de la cadena', () => {
    const graph = notebookGraph(pictos(), COMMON);
    assert.equal(graph.upstream.get('comprender')?.size, 0);
    assert.equal(graph.missingNames.size, 0);
  });

  it('anota el nombre que nadie entrega', () => {
    const graph = notebookGraph(pictos());
    assert.deepEqual(graph.missingNames.get('comprender'), ['frase']);
  });

  it('no elige entre dos bloques que entregan el mismo nombre', () => {
    const graph = notebookGraph([
      node('a', [], ['datos']),
      node('b', [], ['datos']),
      node('c', ['datos'], []),
    ]);
    assert.deepEqual(graph.ambiguousNames.get('datos'), ['a', 'b']);
    assert.deepEqual(graph.missingNames.get('c'), ['datos']);
    assert.equal(graph.upstream.get('c')?.size, 0);
  });

  it('reconoce un círculo y no acusa a quien sólo viene después', () => {
    const graph = notebookGraph([
      node('a', ['y'], ['x']),
      node('b', ['x'], ['y']),
      node('c', ['y'], ['z']),
    ]);
    assert.deepEqual([...graph.cyclic].sort(), ['a', 'b']);
  });
});

describe('los estados', () => {
  it('nada se ha ejecutado: el primero está listo y los demás sin entrada', () => {
    const states = cellStates(pictos(), COMMON);
    assert.equal(states.get('comprender'), 'ready');
    assert.equal(states.get('componer'), 'no_input');
    assert.equal(states.get('producir'), 'no_input');
  });

  it('lo ejecutado está al día, y lo siguiente pasa a estar listo', () => {
    const states = cellStates(pictos({ comprender: RAN }), COMMON);
    assert.equal(states.get('comprender'), 'current');
    assert.equal(states.get('componer'), 'ready');
  });

  it('una vista vieja se dice vieja, no ausente', () => {
    const states = cellStates(pictos({ comprender: RAN, componer: { ...RAN, stale: true } }), COMMON);
    assert.equal(states.get('componer'), 'stale');
  });

  it('sin el nombre del espacio común, ni el primero puede partir', () => {
    assert.equal(cellStates(pictos()).get('comprender'), 'no_input');
  });
});

describe('lo que un cambio deja atrás', () => {
  it('cambiar un bloque alcanza a todo lo que depende de él, en orden', () => {
    const graph = notebookGraph(pictos(), COMMON);
    assert.deepEqual(dependentsOf(graph, 'comprender'), ['componer', 'producir']);
    assert.deepEqual(dependentsOf(graph, 'producir'), []);
  });

  it('cambiar un nombre del espacio común alcanza a quien lo usa y a lo que sigue', () => {
    const nodes = pictos();
    const graph = notebookGraph(nodes, COMMON);
    assert.deepEqual(dependentsOfName(nodes, graph, 'frase'), ['comprender', 'componer', 'producir']);
  });
});

describe('Play', () => {
  it('en el primero recorre la cadena entera y anuncia cuánto gasta', () => {
    const plan = playPlan(pictos(), 'comprender', { upstream: 'require', common: COMMON });
    assert.deepEqual(plan.steps, ['comprender', 'componer', 'producir']);
    assert.equal(plan.spendingSteps, 2);
  });

  it('en el del medio no repite lo que ya está al día', () => {
    const plan = playPlan(pictos({ comprender: RAN }), 'componer', { upstream: 'require', common: COMMON });
    assert.deepEqual(plan.steps, ['componer', 'producir']);
    assert.equal(plan.spendingSteps, 1);
  });

  it('exigiendo la entrada, el último no parte y dice qué falta', () => {
    const plan = playPlan(pictos(), 'producir', { upstream: 'require', common: COMMON });
    assert.deepEqual(plan.steps, []);
    assert.deepEqual(plan.blockedBy, ['comprender', 'componer']);
  });

  it('trayendo la entrada, el último ejecuta primero lo que falta', () => {
    const plan = playPlan(pictos(), 'producir', { upstream: 'pull', common: COMMON });
    assert.deepEqual(plan.steps, ['comprender', 'componer', 'producir']);
    assert.equal(plan.spendingSteps, 2);
  });

  it('trae también lo que quedó desactualizado', () => {
    const nodes = pictos({ comprender: { ...RAN, stale: true }, componer: { ...RAN, stale: true } });
    const plan = playPlan(nodes, 'producir', { upstream: 'pull', common: COMMON });
    assert.deepEqual(plan.steps, ['comprender', 'componer', 'producir']);
  });

  it('parte desde un resultado corregido a mano sin volver a generarlo', () => {
    const nodes = pictos({ comprender: { ...RAN, stale: true }, componer: { ...RAN, stale: true, pinned: true } });
    const plan = playPlan(nodes, 'producir', { upstream: 'pull', common: COMMON });
    assert.deepEqual(plan.steps, ['producir']);
    assert.equal(plan.spendingSteps, 0);
  });

  it('ejecuta el origen aunque esté al día: pulsar es pedirlo', () => {
    const nodes = pictos({ comprender: RAN, componer: RAN, producir: RAN });
    const plan = playPlan(nodes, 'producir', { upstream: 'require', common: COMMON });
    assert.deepEqual(plan.steps, ['producir']);
  });

  it('ordena por dependencias y no por posición en la página', () => {
    const [comprender, componer, producir] = pictos();
    const moved = [producir, componer, comprender] as NotebookNode[];
    const plan = playPlan(moved, 'comprender', { upstream: 'require', common: COMMON });
    assert.deepEqual(plan.steps, ['comprender', 'componer', 'producir']);
  });

  it('no corre un círculo, y dice quiénes lo forman', () => {
    const nodes = [node('a', ['y'], ['x']), node('b', ['x'], ['y'])];
    const plan = playPlan(nodes, 'a', { upstream: 'pull' });
    assert.deepEqual(plan.steps, []);
    assert.deepEqual(plan.cycle, ['a', 'b']);
  });

  it('no parte si usa un nombre que nadie entrega', () => {
    const plan = playPlan(pictos(), 'comprender', { upstream: 'pull' });
    assert.deepEqual(plan.steps, []);
    assert.deepEqual(plan.missingNames, ['frase']);
  });

  it('deja fuera al dependiente que espera otra entrada, y a los que lo siguen', () => {
    const nodes = [
      node('ventas', [], ['ventas']),
      node('metas', [], ['metas']),
      node('cruce', ['ventas', 'metas'], ['cruce']),
      node('grafico', ['cruce'], []),
      node('tabla', ['ventas'], []),
    ];
    const plan = playPlan(nodes, 'ventas', { upstream: 'require' });
    assert.deepEqual(plan.steps, ['ventas', 'tabla']);
    assert.deepEqual(plan.skipped, ['cruce', 'grafico']);
  });

  it('trayendo la entrada, completa al dependiente que esperaba otra', () => {
    const nodes = [
      node('ventas', [], ['ventas']),
      node('metas', [], ['metas']),
      node('cruce', ['ventas', 'metas'], ['cruce']),
      node('grafico', ['cruce'], []),
    ];
    const plan = playPlan(nodes, 'ventas', { upstream: 'pull' });
    assert.deepEqual(plan.steps, ['ventas', 'metas', 'cruce', 'grafico']);
    assert.deepEqual(plan.skipped, []);
  });

  it('un bloque desconocido no produce plan', () => {
    assert.deepEqual(playPlan(pictos(), 'nadie', { upstream: 'pull', common: COMMON }).steps, []);
  });
});

describe('propiedades de cualquier cadena', () => {
  // Grafos sin círculos por construcción: el bloque i sólo usa nombres de
  // bloques anteriores. El orden de la página se baraja aparte.
  const acyclic = fc
    .integer({ min: 1, max: 9 })
    .chain((size) => fc.tuple(
      fc.array(fc.array(fc.nat(), { maxLength: 3 }), { minLength: size, maxLength: size }),
      fc.array(fc.boolean(), { minLength: size, maxLength: size }),
      fc.shuffledSubarray([...Array(size).keys()], { minLength: size }),
      fc.nat({ max: size - 1 }),
    ))
    .map(([uses, ran, order, origin]) => {
      const nodes = uses.map((list, i) => node(
        `b${i}`,
        i === 0 ? [] : [...new Set(list.map((n) => `v${n % i}`))],
        [`v${i}`],
        { hasOutput: ran[i] === true, spends: i % 2 === 0 },
      ));
      return { nodes: order.map((i) => nodes[i] as NotebookNode), origin: `b${origin}` };
    });

  it('cada paso viene después de aquellos de los que depende', () => {
    fc.assert(fc.property(acyclic, ({ nodes, origin }) => {
      const graph = notebookGraph(nodes);
      const { steps } = playPlan(nodes, origin, { upstream: 'pull' });
      steps.forEach((id, at) => {
        for (const input of graph.upstream.get(id) ?? []) {
          const where = steps.indexOf(input);
          assert.ok(where === -1 || where < at, `${input} debe ir antes que ${id}`);
        }
      });
    }));
  });

  it('trayendo la entrada, el origen siempre corre y nada queda fuera', () => {
    fc.assert(fc.property(acyclic, ({ nodes, origin }) => {
      const plan = playPlan(nodes, origin, { upstream: 'pull' });
      assert.ok(plan.steps.includes(origin));
      assert.deepEqual(plan.skipped, []);
      for (const id of dependentsOf(notebookGraph(nodes), origin)) assert.ok(plan.steps.includes(id));
    }));
  });

  it('ningún paso corre sin que sus entradas existan o vayan antes', () => {
    fc.assert(fc.property(acyclic, fc.constantFrom('pull' as const, 'require' as const), ({ nodes, origin }, upstream) => {
      const graph = notebookGraph(nodes);
      const byId = new Map(nodes.map((n) => [n.id, n]));
      const { steps } = playPlan(nodes, origin, { upstream });
      for (const id of steps) {
        for (const input of graph.upstream.get(id) ?? []) {
          assert.ok(steps.includes(input) || byId.get(input)?.hasOutput === true);
        }
      }
    }));
  });

  it('el gasto anunciado es el de los pasos que gastan', () => {
    fc.assert(fc.property(acyclic, ({ nodes, origin }) => {
      const byId = new Map(nodes.map((n) => [n.id, n]));
      const plan = playPlan(nodes, origin, { upstream: 'pull' });
      assert.equal(plan.spendingSteps, plan.steps.filter((id) => byId.get(id)?.spends).length);
    }));
  });
});
