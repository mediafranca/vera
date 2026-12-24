import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

describe('columna de lectura en modo texto', () => {
  it('centra ópticamente el documento sin estrechar los bloques anchos', () => {
    assert.match(
      styles,
      /#vera-root\[data-layout='text_only'\] #text\s*\{[^}]*--reading-column-width:\s*min\(var\(--content-width, 45em\), calc\(100% - 5rem\)\);[^}]*padding-left:\s*max\(/s,
    );

    const rule = styles.match(/#vera-root\[data-layout='text_only'\] #text\s*\{(?<body>[^}]*)\}/s)?.groups?.['body'] ?? '';
    assert.doesNotMatch(rule, /(?:^|;)\s*(?:max-)?width\s*:/, 'el panel conserva ancho para tablas y dibujos');
    assert.match(rule, /--reading-column-shift:\s*clamp\(/);
  });
});
