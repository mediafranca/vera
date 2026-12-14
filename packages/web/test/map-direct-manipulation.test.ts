import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const planar = readFileSync(new URL('../src/graph/render.ts', import.meta.url), 'utf8');
const spatial = readFileSync(new URL('../src/graph/render3d.ts', import.meta.url), 'utf8');

describe('manipulación directa del mapa', () => {
  it('abre una página con un clic breve en 2D y conserva el arrastre del nodo', () => {
    assert.match(planar, /node\.on\("click", \(event, d: any\) => \{[\s\S]*?open\(d\);[\s\S]*?\}\)/);
    assert.match(planar, /representation === 'node' && touchInput[\s\S]*?touchPreview !== d\.id/);
    assert.match(planar, /\.clickDistance\(8\)[\s\S]*?\.on\("drag"/);
    assert.doesNotMatch(planar, /node\.on\("dblclick"|node-open|arrow-up-right/);
  });

  it('separa nodo y fondo en 3D y suprime el clic después de arrastrar', () => {
    assert.match(spatial, /\.clickDistance\(TAP_SLOP\)/);
    assert.match(spatial, /const hit = source\.button === 0[\s\S]*?pick\(source\.clientX, source\.clientY\)/);
    assert.match(spatial, /if \(nodeDrag !== null\)[\s\S]*?moveDraggedNode\(event\.dx, event\.dy\)[\s\S]*?return/);
    assert.match(spatial, /const onClick = \(event: MouseEvent\)[\s\S]*?orbitAround\(d\);[\s\S]*?onClickPage\(d\.node\.name\)/);
    assert.doesNotMatch(spatial, /dblclick|map3d-open|arrow-up-right/);
  });

  it('mantiene una entrada equivalente por foco y teclado en 3D', () => {
    assert.match(spatial, /group\.setAttribute\('role', 'link'\)/);
    assert.match(spatial, /group\.setAttribute\('tabindex', '0'\)/);
    assert.match(spatial, /if \(!is\('open-node', event\)\) return/);
  });
});
