import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { planarNodeRadius } from '../src/graph/render.ts';
import { spatialNodeRadius } from '../src/graph/render3d.ts';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const graph2d = readFileSync(new URL('../src/graph/render.ts', import.meta.url), 'utf8');
const graph3d = readFileSync(new URL('../src/graph/render3d.ts', import.meta.url), 'utf8');

describe('representación del mapa', () => {
  it('pone Título y Nodo primero en el menú del ojo y los retira de D4', () => {
    const representation = html.indexOf('id="map-representation-field"');
    const dimension = html.indexOf('data-i18n="shell.dimension"');
    assert.ok(representation >= 0 && representation < dimension);
    assert.match(html, /data-representation="title"[^>]+aria-label="Título"/);
    assert.match(html, /data-representation="node"[^>]+aria-label="Nodo"/);
    assert.match(main, /icon\(representation === 'title' \? 'letter-t' : 'circle-small'\)/);
    assert.match(main, /map-representation-field'\)\.hidden = workspace\.graphView === 'graph_d4'/);
  });

  it('recuerda una preferencia compartida sin cambiar posiciones ni cámara', () => {
    assert.match(main, /session\.setGraphRepresentation\(representation\)/);
    const handler = main.match(/button\.addEventListener\('click', \(\) => \{[\s\S]*?setGraphRepresentation[\s\S]*?\n    \}\);/)?.[0] ?? '';
    assert.match(handler, /applyLayout\(\)/);
    assert.doesNotMatch(handler, /forgetPositions|forgetCamera|refreshGraph/);
  });

  it('usa área en 2D y volumen en 3D, con límites honestos', () => {
    assert.equal(planarNodeRadius(1), 5);
    assert.equal(planarNodeRadius(400), 24);
    assert.equal(spatialNodeRadius(1), 5);
    assert.equal(spatialNodeRadius(1000), 18);
    assert.ok(Math.abs(planarNodeRadius(100) / planarNodeRadius(25) - 2) < 0.02);
    assert.ok(Math.abs(spatialNodeRadius(125) / spatialNodeRadius(15.625) - 2) < 0.02);
  });

  it('revela el nombre y colorea conexiones por dirección al señalar', () => {
    assert.match(graph2d, /text\.node-title/);
    assert.match(graph2d, /role === 'out'[^\n]+colors\.linkOut/);
    assert.match(graph2d, /role === 'in'[^\n]+colors\.linkIn/);
    assert.match(graph2d, /\.on\('focus',[\s\S]*?highlight\(d\)/);
    assert.match(graph3d, /d\.node\.id === hovered \|\| d\.node\.id === focused/);
    assert.match(graph3d, /role === 'out'[^\n]+colors\.linkOut/);
    assert.match(graph3d, /role === 'in'[^\n]+colors\.linkIn/);
    assert.match(graph3d, /touchPreview !== d\.node\.id/);
  });
});
