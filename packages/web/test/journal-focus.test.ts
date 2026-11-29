import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { journalPageAtViewport } from '../src/journal-focus.ts';

describe('foco del mapa durante la lectura continua de la bitácora', () => {
  const slices = [
    { page: 'lunes', top: 500 },
    { page: 'domingo', top: 1100 },
    { page: 'sábado', top: 1600 },
  ];

  it('conserva el día superior mientras el siguiente no cruza el centro visible', () => {
    assert.equal(journalPageAtViewport('martes', 0, 800, slices), 'martes');
  });

  it('cambia al día que cruza el centro de la columna', () => {
    assert.equal(journalPageAtViewport('martes', 300, 800, slices), 'lunes');
    assert.equal(journalPageAtViewport('martes', 800, 800, slices), 'domingo');
  });

  it('avanza por varios días sin cambiar la identidad de la página superior', () => {
    assert.equal(journalPageAtViewport('martes', 1300, 800, slices), 'sábado');
    assert.equal(journalPageAtViewport('martes', 0, 0, slices), 'martes');
  });
});
