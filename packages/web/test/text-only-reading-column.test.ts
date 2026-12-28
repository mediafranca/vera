import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

describe('columna de lectura en modo texto', () => {
  it('centra la unidad de párrafo y glosa con márgenes simétricos', () => {
    assert.match(
      styles,
      /#vera-root\[data-layout='text_only'\] #text\s*\{[^}]*--reading-page-gutter:\s*clamp\(3rem, 8vw, 8rem\);[^}]*padding-inline:\s*var\(--reading-page-gutter\)/s,
    );
    assert.match(
      styles,
      /#vera-root\[data-layout='text_only'\] \.blocks > \.block:not\(\.wide-content\)\s*\{[^}]*width:\s*min\(100%, calc\(var\(--reading-column-width\)[^}]*margin-inline:\s*auto/s,
    );
    assert.match(styles, /var\(--reading-gloss-gap\)[^}]*var\(--reading-gloss-width\)/s);
    assert.match(
      styles,
      /@media \(min-width: 96rem\)\s*\{\s*#vera-root\[data-layout='text_only'\] \.blocks > \.block:not\(\.wide-content\)/s,
      'la columna marginal no debe activarse en un iPad apaisado de 1366 px',
    );
    assert.doesNotMatch(
      styles,
      /@media \(min-width: 80rem\)\s*\{\s*#vera-root\[data-layout='text_only'\]/s,
      '80rem no deja caber la unidad de prosa y glosa con márgenes generosos',
    );
  });

  it('da más ancho a tablas y dibujos sin llevarlos al borde', () => {
    assert.match(
      styles,
      /#vera-root\[data-layout='text_only'\] \.blocks > \.block\.wide-content\s*\{[^}]*width:\s*min\(100%, calc\(var\(--reading-column-width\) \+ var\(--reading-wide-extra\)\)\);[^}]*margin-inline:\s*auto/s,
    );
    assert.match(styles, /--reading-wide-extra:\s*clamp\(8rem, 18vw, 20rem\)/);
  });
});
