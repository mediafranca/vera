import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CELL_PRELUDE_LINES,
  cellDocument,
  cellRuns,
  looksLikeCell,
  readCell,
  writeCell,
} from '../src/notebook-cell.ts';

describe('/celda', () => {
  it('conserva lenguaje, código y visibilidad en su fuente portable', () => {
    const cell = { language: 'js', code: 'const a = 1;\ndisplay(a);', hidden: true };
    assert.deepEqual(readCell(writeCell(cell)), cell);
    assert.deepEqual(readCell(writeCell({ ...cell, hidden: false })), { ...cell, hidden: false });
  });

  it('sólo es celda lo declarado como celda', () => {
    assert.equal(looksLikeCell('```js\ndisplay(1)\n```'), false);
    assert.equal(looksLikeCell('```celda js\ndisplay(1)'), false);
    assert.equal(looksLikeCell('texto y luego\n```celda js\ndisplay(1)\n```'), false);
    assert.equal(looksLikeCell('```celdas\n```'), false);
    assert.deepEqual(readCell('```celda\n```'), { language: 'js', code: '', hidden: false });
  });

  it('no ejecuta un lenguaje que el recinto no conoce', () => {
    assert.equal(cellRuns('js'), true);
    assert.equal(cellRuns('python'), false);
    assert.equal(readCell('```celda python\nprint(1)\n```')?.language, 'python');
  });

  it('encierra el código sin red y sin dejarlo cerrar su propia etiqueta', () => {
    const made = cellDocument('display("</script><script>parent.x()</script>")');
    assert.match(made, /connect-src 'none'/);
    assert.match(made, /default-src 'none'/);
    // Tres etiquetas: el puente, el módulo de la celda y ninguna más.
    assert.equal(made.match(/<script/g)?.length, 2 + 1);
    assert.equal(made.match(/<\/script>/g)?.length, 2);
  });

  it('sabe en qué línea del documento empieza el código', () => {
    const lines = cellDocument('primera\nsegunda').split('\n');
    assert.equal(lines[CELL_PRELUDE_LINES], 'primera');
    assert.equal(lines[CELL_PRELUDE_LINES + 1], 'segunda');
  });
});
