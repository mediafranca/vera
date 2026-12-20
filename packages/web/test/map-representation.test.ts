import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { graphSizeReference, planarNodeRadius } from '../src/graph/render.ts';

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
    assert.match(handler, /applyLayout\('reuse'\)/);
    assert.doesNotMatch(handler, /forgetPositions|forgetCamera|refreshGraph/);
  });

  it('permite comparar un nodo radial con uno plano sin volver a pedir el mapa', () => {
    assert.match(html, /id="map-node-finish-field"/);
    assert.match(html, /data-node-finish="radial"/);
    assert.match(html, /data-node-finish="flat"/);
    assert.match(main, /session\.setGraphNodeFinish\(finish\)/);
    assert.match(main, /map-node-finish-field'\)\.hidden[\s\S]*?graphRepresentation !== 'node'/);
    assert.match(main, /setGraphNodeFinish\(finish\)[\s\S]*?applyLayout\('reuse'\)/);
    assert.match(graph2d, /nodeFinish === 'flat'/);
    assert.match(graph3d, /nodeFinish === 'flat'/);
  });

  it('usa todo el rango visible sin dejar que la cola larga aplaste las diferencias', () => {
    const reference = graphSizeReference([0, 2, 6, 20, 54, 104, 1148].map((blockCount) => ({ blockCount })));
    assert.equal(reference, 104);
    assert.equal(planarNodeRadius(0, reference), 4);
    assert.equal(planarNodeRadius(reference, reference), 28);
    assert.equal(planarNodeRadius(1148, reference), 28);
    assert.ok(planarNodeRadius(6, reference) < planarNodeRadius(20, reference));
    assert.ok(planarNodeRadius(20, reference) < planarNodeRadius(54, reference));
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

  it('difumina la nube sin filtros y define el foco y su vecindario', () => {
    assert.match(graph2d, /append\('radialGradient'\)/);
    assert.match(graph3d, /createElementNS\(SVG_NS, 'radialGradient'\)/);
    assert.doesNotMatch(graph2d, /attr\('filter'|style\('filter'|feGaussianBlur/);
    assert.doesNotMatch(graph3d, /setAttribute\('filter'|feGaussianBlur/);
    assert.match(graph2d, /stroke-width', \(n\) => connected\.has\(n\.id\) \? mapStyle\.nodeOutlineWidth : 0/);
    assert.match(graph2d, /role === 'out'\) return colors\.linkOut/);
    assert.match(graph3d, /const outlined = isSelected \|\| \(hovered !== null && lit\.has\(d\.node\.id\)\)/);
    assert.match(graph3d, /role === 'in'[\s\S]*?colors\.linkIn/);
    assert.match(graph3d, /outlined \|\| nodeFinish === 'flat' \? fill : cloudFill\(fill\)/);
    assert.match(graph2d, /connected\.has\(n\.id\) \|\| nodeFinish === 'flat' \? color : cloudFill\(color\)/);
  });

  it('agrupa las aristas espaciales en trazados y amplifica el pellizco del trackpad', () => {
    assert.match(graph3d, /const edgeBuckets = \[0\.16, 0\.3, 0\.45, 0\.6\]/);
    assert.doesNotMatch(graph3d, /const edges = links\.map\(\(l\) => \{[\s\S]*?createElementNS\(SVG_NS, "line"\)/);
    assert.match(graph3d, /path\.setAttribute\('d', neutral\[index\]/);
    assert.match(graph3d, /Math\.exp\(event\.deltaY \* 0\.025\)/);
  });

  it('comparte gradiente y grosores gobernados entre 2D y 3D', () => {
    for (const source of [graph2d, graph3d]) {
      assert.match(source, /--map-cloud-core-opacity/);
      assert.match(source, /--map-cloud-middle-offset/);
      assert.match(source, /--map-cloud-middle-opacity/);
      assert.match(source, /--map-edge-width/);
      assert.match(source, /--map-node-outline-width/);
    }
    assert.match(graph2d, /--map-focused-edge-width/);
  });

  it('redondea los extremos de las aristas en 2D y 3D', () => {
    assert.match(graph2d, /\.attr\("stroke-linecap", "round"\)/);
    assert.match(graph3d, /edgeLayer\.setAttribute\("stroke-linecap", "round"\)/);
  });

  it('usa para la etiqueta emergente la misma escala del modo Título', () => {
    assert.match(graph2d, /const fs = scaledTitleFontSize\(d, fontSize\)/);
    assert.match(graph2d, /const labelSize = scaledTitleFontSize\(d, fontSize\)/);
  });
});
