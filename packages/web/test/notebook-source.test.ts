import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { notebookGraph, playPlan } from '@vera/core';
import { processNodes } from '../src/notebook-page.ts';
import {
  describeValue, formatOf, looksLikeSource, nameFrom, originIn, parseDelimited, parseSource, readSource,
  sourceKind, writeSource,
} from '../src/notebook-source.ts';

describe('la fuente: un dato con nombre que entra por Vera', () => {
  it('dice en su fuente su nombre, su origen y su formato', () => {
    const source = { name: 'ventas', origin: '../assets/ventas%202026.csv', format: 'csv' as const };
    assert.equal(writeSource(source), '```fuente\nnombre: ventas\norigen: ../assets/ventas%202026.csv\nformato: csv\n```');
    assert.deepEqual(readSource(writeSource(source)), source);
    // Sin formato escrito, lo dice la extensión; sin extensión, JSON.
    assert.equal(readSource('```fuente\nnombre: a\norigen: https://api.ejemplo.org/v1/datos.tsv?x=1\n```')?.format, 'tsv');
    assert.equal(readSource('```fuente\nnombre: a\norigen: https://api.ejemplo.org/v1/datos\n```')?.format, 'json');
    assert.equal(formatOf('../assets/notas.txt'), 'texto');
  });

  it('sin un nombre que el código pueda escribir no es una fuente', () => {
    assert.equal(looksLikeSource('```fuente\norigen: ../assets/a.csv\n```'), false);
    assert.equal(looksLikeSource('```fuente\nnombre: tabla\norigen: ../assets/a.csv\n```'), false);
    assert.equal(looksLikeSource('```fuente\nnombre: mis datos\norigen: ../assets/a.csv\n```'), false);
  });

  it('sólo viene de un archivo de Vera o de una dirección https sin credenciales', () => {
    assert.equal(sourceKind('../assets/ventas.csv'), 'archivo');
    assert.equal(sourceKind('https://api.ejemplo.org/datos.json'), 'remota');
    for (const bad of ['', 'http://api.ejemplo.org/a.json', 'https://u:p@api.ejemplo.org/a', '/etc/passwd',
      '../../vera.sqlite', 'file:///etc/passwd', 'javascript:alert(1)', '../assets/a b.csv']) {
      assert.equal(sourceKind(bad), null, bad);
    }
  });

  it('encuentra en lo escrito el adjunto o la dirección, y propone un nombre', () => {
    assert.deepEqual(originIn('ventas [ventas 2026.csv](../assets/ventas%202026.csv)'),
      { origin: '../assets/ventas%202026.csv', rest: 'ventas' });
    assert.deepEqual(originIn('https://api.ejemplo.org/v1/clima.json'),
      { origin: 'https://api.ejemplo.org/v1/clima.json', rest: '' });
    assert.equal(originIn('sólo texto'), null);
    assert.equal(nameFrom('../assets/ventas%202026.csv'), 'ventas_2026');
    assert.equal(nameFrom('../assets/2026.csv'), 'd_2026');
    assert.equal(nameFrom('https://api.open-meteo.com/v1/forecast'), 'open_meteo');
    assert.equal(nameFrom(''), 'datos');
  });
});

describe('los formatos de una fuente', () => {
  it('lee CSV con comillas, comas y saltos de línea dentro de un campo', () => {
    const rows = parseDelimited('\uFEFFmes,total,nota\r\nenero,3,"dijo ""hola"", y se fue"\r\nfebrero,4.5,"dos\nlíneas"\r\n\r\n', ',');
    assert.deepEqual(rows, [
      { mes: 'enero', total: 3, nota: 'dijo "hola", y se fue' },
      { mes: 'febrero', total: 4.5, nota: 'dos\nlíneas' },
    ]);
  });

  it('un número es un número, y un código con ceros sigue siendo texto', () => {
    const [row] = parseDelimited('a,b,c,d,e\n-12,007,1e3,,12 kg', ',');
    assert.deepEqual(row, { a: -12, b: '007', c: 1000, d: '', e: '12 kg' });
  });

  it('nombra las columnas sin título y rellena las celdas que faltan', () => {
    assert.deepEqual(parseDelimited('a,,c\n1', ','), [{ a: 1, columna2: '', c: '' }]);
    assert.deepEqual(parseDelimited('', ','), []);
    assert.deepEqual(parseSource('a\tb\n1\tx,y', 'tsv'), [{ a: 1, b: 'x,y' }]);
  });

  it('JSON entrega el valor y un JSON roto falla; texto llega tal cual', () => {
    assert.deepEqual(parseSource('{"filas":[1,2]}', 'json'), { filas: [1, 2] });
    assert.throws(() => parseSource('<html>no era json</html>', 'json'));
    assert.equal(parseSource('hola, mundo', 'texto'), 'hola, mundo');
  });

  it('dice cuánto llegó', () => {
    assert.equal(describeValue([{ a: 1, b: 2 }, { a: 3, b: 4 }]), '2 filas · 2 columnas');
    assert.equal(describeValue([{ a: 1 }]), '1 fila · 1 columna');
    assert.equal(describeValue({ a: 1, b: 2, c: 3 }), '3 claves');
    assert.equal(describeValue('hola'), '4 caracteres');
  });
});

describe('una fuente en la cadena', () => {
  it('quien usa su nombre depende de ella, y traer lo que falta empieza por traerla', () => {
    const facts = (loaded: boolean) => (id: string) => ({ hasOutput: id === 'f' && loaded, stale: false });
    const nodes = (loaded: boolean) => [
      ...processNodes(
        [{ id: 'p', name: null, code: 'display(tabla(ventas))', input: null }],
        new Set(), new Set(), facts(loaded), new Set(['ventas']),
      ),
      { id: 'f', provides: ['ventas'], uses: [], spends: false, ...facts(loaded)('f') },
    ];
    const common = new Set<string>();
    assert.deepEqual([...notebookGraph(nodes(false), common).upstream.get('p') ?? []], ['f']);
    assert.deepEqual(playPlan(nodes(false), 'p', { upstream: 'require', common }).blockedBy, ['f']);
    assert.deepEqual(playPlan(nodes(false), 'p', { upstream: 'pull', common }).steps, ['f', 'p']);
    assert.deepEqual(playPlan(nodes(true), 'p', { upstream: 'require', common }).steps, ['p']);
    assert.deepEqual(playPlan(nodes(false), 'f', { upstream: 'require', common }).steps, ['f', 'p']);
  });
});
