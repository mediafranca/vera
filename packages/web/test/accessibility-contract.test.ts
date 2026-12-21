import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const d4 = readFileSync(new URL('../src/graph/renderD4.ts', import.meta.url), 'utf8');
const service = readFileSync(new URL('../src/service-page.ts', import.meta.url), 'utf8');
const tokens = readFileSync(new URL('../src/tokens.ts', import.meta.url), 'utf8');

describe('contrato transversal de accesibilidad', () => {
  it('da nombre y estado numérico al buscador y al divisor', () => {
    assert.match(html, /<label id="search-label" for="search"/);
    assert.match(html, /id="divider"[^>]+aria-valuemin="15"[^>]+aria-valuemax="85"[^>]+aria-valuenow="50"/);
    assert.match(main, /handle\.setAttribute\('aria-valuenow'/);
    assert.match(styles, /#divider::before\s*\{/);
    assert.match(styles, /#divider::before\s*\{[\s\S]*?left: 0;[\s\S]*?width: 1px;/);
    assert.doesNotMatch(styles.match(/#graph\s*\{[^}]*\}/s)?.[0] ?? '', /border-right/);
  });

  it('ofrece teclado donde también ofrece arrastre', () => {
    assert.match(main, /aria-keyshortcuts', 'ArrowLeft ArrowRight'/);
    assert.match(main, /event\.key === 'ArrowLeft' \? workspace\.divider/);
    assert.match(d4, /keydown\.d4-drag/);
    assert.match(d4, /keydown\.d4-inspector/);
    assert.match(d4, /keydown\.d4-inspector-resize/);
  });

  it('tokeniza selectores, conserva foco visible y asegura blancos táctiles', () => {
    assert.match(styles, /select \{[\s\S]*appearance: none/);
    assert.match(styles, /:focus-visible \{[\s\S]*outline: 2px solid/);
    assert.match(styles, /input:is\(\[type='checkbox'\], \[type='radio'\]\)[\s\S]*1\.5rem/);
    assert.match(styles, /#vera-root\[data-layout='split'\][\s\S]*24px/);
  });

  it('migra el contraste insuficiente sin pisar temas personalizados', () => {
    assert.match(tokens, /mine\.dark === '#a4a6969c' \? token\.dark : mine\.dark/);
    assert.match(tokens, /dark: '#a4a696c8'/);
  });

  it('permite pegar y usar gestores de claves', () => {
    assert.match(service, /field\.autocomplete = 'new-password'/);
    assert.doesNotMatch(service, /(?:paste|beforeinput)[\s\S]{0,100}preventDefault/);
  });
});
