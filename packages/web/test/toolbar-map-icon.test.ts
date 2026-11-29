import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { icon } from '../src/icons.ts';

describe('ícono del mapa en la barra', () => {
  it('usa la geometría canónica entregada para el mapa', () => {
    const affiliate = icon('affiliate');
    assert.match(affiliate, /M8\.771 11\.260 L4 4\.5/);
    assert.match(affiliate, /cx="10" cy="13" r="2\.130"/);
    assert.equal((affiliate.match(/fill="currentColor"/g) ?? []).length, 5);
    assert.match(affiliate, /stroke-linecap="butt"/);
  });
});
