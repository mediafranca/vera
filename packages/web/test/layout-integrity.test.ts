import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  spatialIsotropy,
  spatialLayoutResetReason,
} from '../src/graph/layout-integrity.ts';

describe('integridad volumétrica del mapa 3D', () => {
  const volume = new Map([
    ['a', { x: 1, y: 1, z: 1 }],
    ['b', { x: -1, y: -1, z: 1 }],
    ['c', { x: -1, y: 1, z: -1 }],
    ['d', { x: 1, y: -1, z: -1 }],
  ]);

  it('descarta restos de otro mapa cuando no conoce su página focal', () => {
    assert.equal(
      spatialLayoutResetReason(['a', 'nuevo'], 'nuevo', volume, 'antes', 'ahora'),
      'unanchored',
    );
  });

  it('reconoce un plano inclinado sin depender de los ejes', () => {
    const plane = [
      { x: -2, y: -2, z: -4 },
      { x: -2, y: 2, z: 0 },
      { x: 2, y: -2, z: 0 },
      { x: 2, y: 2, z: 4 },
      { x: 0, y: 1, z: 1 },
    ];
    assert.ok(spatialIsotropy(plane) < 1e-8);
    assert.ok(spatialIsotropy([...volume.values()]) > 0.99);
  });

  it('rehace sólo un vecindario completo que heredó una lámina', () => {
    const plane = new Map([
      ['a', { x: -2, y: -2, z: -4 }],
      ['b', { x: -2, y: 2, z: 0 }],
      ['c', { x: 2, y: -2, z: 0 }],
      ['d', { x: 2, y: 2, z: 4 }],
    ]);
    assert.equal(spatialLayoutResetReason([...plane.keys()], 'a', plane, 'antes', 'ahora'), 'flat');
    assert.equal(spatialLayoutResetReason([...plane.keys()], 'a', plane, 'ahora', 'ahora'), null);
    assert.equal(spatialLayoutResetReason([...volume.keys(), 'nuevo'], 'a', volume, 'antes', 'ahora'), null);
  });

  it('conserva un vecindario volumétrico al navegar', () => {
    assert.equal(spatialLayoutResetReason([...volume.keys()], 'a', volume, 'antes', 'ahora'), null);
  });
});
