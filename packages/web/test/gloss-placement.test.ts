import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { glossPlacement } from '../src/gloss-placement.ts';
const base = { fullText: true, wide: false, sourceRight: 800, rowRight: 1200, fontSize: 16, desiredWidth: 432 };
describe('geometría de glosas según espacio real', () => {
  it('aprovecha el margen incluso en tableta sin depender de 96rem', () => {
    assert.deepEqual(glossPlacement(base), { mode: 'margin', left: 820, width: 380 });
  });
  it('usa icono y flotante para columna estrecha, medios y modo mixto', () => {
    for (const change of [{ rowRight: 950 }, { wide: true }, { fullText: false }, { fontSize: 32 }]) {
      assert.equal(glossPlacement({ ...base, ...change }).mode, 'compact');
    }
  });
  it('repite tres ciclos amplio/estrecho sin estado ni deriva', () => {
    for (let cycle = 0; cycle < 3; cycle++) {
      assert.equal(glossPlacement(base).mode, 'margin');
      assert.equal(glossPlacement({ ...base, rowRight: 900 }).mode, 'compact');
    }
  });
  it('respeta la medida elegida y no produce anchos negativos', () => {
    assert.equal(glossPlacement({ ...base, desiredWidth: 200 }).width, 200);
    assert.equal(glossPlacement({ ...base, rowRight: 700 }).width, 0);
  });
});
