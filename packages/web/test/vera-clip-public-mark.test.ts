import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const mark = readFileSync(new URL('../public/assets/vera-vera-logo-adaptive.svg', import.meta.url), 'utf8');

describe('marca pública de Vera Clip', () => {
  it('usa el isotipo vigente y responde al esquema de color', () => {
    assert.match(mark, /viewBox="0 0 64 64"/);
    assert.match(mark, /circle cx="18" cy="20" r="6"/);
    assert.match(mark, /circle cx="32" cy="44" r="6"/);
    assert.match(mark, /circle cx="46" cy="20" r="6"/);
    assert.match(mark, /prefers-color-scheme: dark/);
  });

  it('lo presenta pequeño, centrado y con el acento de la Vera conectada', () => {
    assert.match(styles, /p:has\(> img\[alt='Isotipo de VERA'\]\)\s*\{[^}]*width:\s*3rem;/s);
    assert.match(styles, /p:has\(> img\[alt='Isotipo de VERA'\]\)\s*\{[^}]*margin:\s*0\.75rem auto 1\.5rem;/s);
    assert.match(styles, /p:has\(> img\[alt='Isotipo de VERA'\]\)\s*\{[^}]*background:\s*var\(--accent\);/s);
    assert.match(styles, /mask:\s*url\('\/assets\/vera-vera-logo-adaptive\.svg'\)/);
  });
});
