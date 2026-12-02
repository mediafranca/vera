import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const mark = readFileSync(new URL('../public/assets/vera-vera-logo-adaptive.svg', import.meta.url), 'utf8');

describe('marca pública de Vera Clip', () => {
  it('usa el nuevo isotipo vectorial de nodos llenos', () => {
    assert.match(mark, /viewBox="0 0 24 24"/);
    assert.match(mark, /path d="M5\.88 6\.48 12 17\.52 18\.12 6\.48"/);
    assert.match(mark, /circle cx="5\.88" cy="6\.48" r="1\.92"/);
    assert.match(mark, /circle cx="12" cy="17\.52" r="1\.92"/);
    assert.match(mark, /circle cx="18\.12" cy="6\.48" r="1\.92"/);
    assert.match(mark, /currentColor/);
  });

  it('lo presenta pequeño, centrado y con el acento de la Vera conectada', () => {
    assert.match(styles, /p:has\(> img\[alt='Isotipo de VERA'\]\)\s*\{[^}]*width:\s*5rem;/s);
    assert.match(styles, /p:has\(> img\[alt='Isotipo de VERA'\]\)\s*\{[^}]*padding:\s*0\.5rem;/s);
    assert.match(styles, /p:has\(> img\[alt='Isotipo de VERA'\]\)\s*\{[^}]*margin:\s*1\.25rem auto 2rem;/s);
    assert.match(styles, /p:has\(> img\[alt='Isotipo de VERA'\]\)\s*\{[^}]*background:\s*var\(--accent\);/s);
    assert.match(styles, /mask:\s*url\('\/assets\/vera-vera-logo-adaptive\.svg'\)/);
  });
});
