import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cellStates, notebookGraph, playPlan } from '@vera/core';
import {
  COMMON_SPACE_SOURCE, looksLikeCommonSpace, looksLikeParameter, outputOf, parameterValue,
  processNodes, readParameter, usedNames, validName, writeParameter,
} from '../src/notebook-page.ts';

const range = { name: 'alto', control: 'rango' as const, value: '120', min: 50, max: 300, step: 10 };

describe('el parámetro: un valor con nombre que se mueve con un control', () => {
  it('dice en su fuente su nombre, su control, su valor y sus límites', () => {
    const source = writeParameter(range);
    assert.equal(source, '```parámetro\nnombre: alto\ncontrol: rango\nvalor: 120\nmín: 50\nmáx: 300\npaso: 10\n```');
    assert.deepEqual(readParameter(source), range);
    assert.equal(parameterValue(range), 120);
  });

  it('entrega un número, un texto o un sí/no según el control', () => {
    assert.equal(parameterValue({ ...range, value: '999' }), 300);
    assert.equal(parameterValue({ ...range, value: '' }), 50);
    assert.equal(parameterValue({ ...range, control: 'número', value: '999' }), 999);
    assert.equal(parameterValue({ ...range, control: 'texto', value: 'Haz la cama' }), 'Haz la cama');
    assert.equal(parameterValue({ ...range, control: 'casilla', value: 'sí' }), true);
    assert.equal(parameterValue({ ...range, control: 'casilla', value: 'no' }), false);
    // Un control sin límites no los escribe.
    assert.doesNotMatch(writeParameter({ ...range, control: 'texto' }), /mín|máx|paso/);
  });

  it('sin un nombre que el código pueda escribir no es un parámetro', () => {
    assert.equal(looksLikeParameter('```parámetro\nvalor: 3\n```'), false);
    assert.equal(looksLikeParameter('```parámetro\nnombre: dos palabras\nvalor: 3\n```'), false);
    assert.equal(looksLikeParameter('```parámetro\nnombre: display\nvalor: 3\n```'), false);
    assert.equal(readParameter('```parámetro\nnombre: año\nvalor: 2026\n```')?.control, 'número');
    assert.equal(validName('año'), true);
    assert.equal(validName('self'), false);
  });

  it('el espacio común es un bloque que sólo se declara a sí mismo', () => {
    assert.equal(looksLikeCommonSpace(COMMON_SPACE_SOURCE), true);
    assert.equal(looksLikeCommonSpace('```común'), false);
    assert.equal(looksLikeCommonSpace(writeParameter(range)), false);
  });
});

describe('la página como grafo de procesos', () => {
  it('reconoce los nombres que el código escribe, y no los que sólo se parecen', () => {
    assert.deepEqual(usedNames('display(alto * datos.length)', ['alto', 'datos', 'ancho']), ['alto', 'datos']);
    assert.deepEqual(usedNames('const altos = objeto.alto + alto2', ['alto']), []);
    assert.deepEqual(usedNames('año + $total', ['año', '$total']), ['año', '$total']);
  });

  const facts = (ran: Set<string>) => (id: string) => ({ hasOutput: ran.has(id), stale: false });
  const page = [
    { id: 'a', name: 'datos', code: 'return entrada.match(/\\d+/g).map(Number);', input: 'texto' },
    { id: 'b', name: null, code: 'display(datos.map(d => d * alto));', input: null },
    { id: 'c', name: null, code: 'display(entrada);', input: 'a' },
    { id: 'd', name: null, code: 'display(entrada);', input: 'perdido' },
  ];
  const nodes = (ran: Set<string>) => processNodes(page, new Set(['alto']), new Set(['texto']), facts(ran));
  const common = new Set(['alto']);

  it('un nombre y una entrada declarada crean la misma dependencia; un bloque corriente, ninguna', () => {
    const graph = notebookGraph(nodes(new Set()), common);
    assert.deepEqual([...graph.upstream.get('a') ?? []], []);
    assert.deepEqual([...graph.upstream.get('b') ?? []], ['a']);
    assert.deepEqual([...graph.upstream.get('c') ?? []], ['a']);
    assert.deepEqual(graph.missingNames.get('d'), [outputOf('perdido')]);
    assert.deepEqual(nodes(new Set()).find((node) => node.id === 'b')?.uses, ['alto', 'datos']);
  });

  it('un Play avanza por lo que depende de él, y lo que falta se puede traer', () => {
    assert.deepEqual(playPlan(nodes(new Set()), 'a', { upstream: 'require', common }).steps, ['a', 'b', 'c']);
    const blocked = playPlan(nodes(new Set()), 'b', { upstream: 'require', common });
    assert.deepEqual(blocked.steps, []);
    assert.deepEqual(blocked.blockedBy, ['a']);
    // Traer lo que falta ejecuta el antecesor, y con él todo lo que de él depende.
    assert.deepEqual(playPlan(nodes(new Set()), 'b', { upstream: 'pull', common }).steps.slice(0, 2), ['a', 'b']);
    assert.deepEqual(playPlan(nodes(new Set(['a'])), 'b', { upstream: 'require', common }).steps, ['b']);
    assert.equal(cellStates(nodes(new Set()), common).get('b'), 'no_input');
    assert.equal(cellStates(nodes(new Set(['a'])), common).get('b'), 'ready');
    assert.equal(cellStates(nodes(new Set()), common).get('d'), 'no_input');
  });

  it('un proceso no depende del nombre que él mismo entrega', () => {
    const own = processNodes(
      [{ id: 'a', name: 'total', code: 'const total = 3; return total;', input: null }],
      new Set(), new Set(), facts(new Set()),
    );
    assert.deepEqual(own[0]?.uses, []);
  });
});
