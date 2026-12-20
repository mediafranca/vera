import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

describe('notación matemática en las superficies', () => {
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

  it('carga KaTeX como dependencia explícita antes de los estilos de Vera', () => {
    const katex = main.indexOf("import 'katex/dist/katex.min.css'");
    const vera = main.indexOf("import './styles.css'");
    assert.ok(katex >= 0 && vera > katex);
  });

  it('deja el fondo transparente y la tinta en manos del tema', () => {
    assert.match(styles, /\.mathematical-formula,[\s\S]*?color: inherit;[\s\S]*?background: transparent;/);
    assert.doesNotMatch(styles, /\.mathematical[^}]*background:\s*(?:#|rgb|white|black)/);
  });

  it('mantiene la fórmula como objeto ancho y evita recortarla', () => {
    assert.match(styles, /\.mathematical-formula \{[\s\S]*?overflow-x: auto;/);
  });
});
