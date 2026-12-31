import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
describe('unidad de lectura y árbol continuo', () => {
  it('centra el árbol completo con reserva de glosa, no cada fila', () => {
    assert.match(styles, /text_only'\] :is\(\.page-header, \.blocks\)\s*\{[^}]*margin-inline-start: max\(0px, calc\(\(100% - var\(--reading-unit-width\)\) \/ 2\)\)/s);
    assert.match(styles, /--reading-unit-width:[^;]*var\(--reading-gloss-width\)/);
    assert.match(styles, /text_only'\] \.blocks > \.block\s*\{[^}]*width: 100%;[^}]*margin-inline: 0/s);
    assert.doesNotMatch(styles, /text_only'\] \.blocks > \.block(?:\.wide-content|:not\(\.wide-content\))/);
  });
  it('limita lectura continua, deja los medios con disposición propia y alineados a la izquierda', () => {
    assert.match(styles, /\.body-text > :is\(p, ul, ol, blockquote, h1, h2, h3, h4, h5, h6, dl\)/);
    assert.match(styles, /\.editorial-image\.image-layout-column\s*\{[^}]*margin-inline: 0/s);
    assert.match(styles, /--reading-page-gutter: clamp\(3rem, 8vw, 8rem\)/);
  });
});
