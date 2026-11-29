import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { veraMarkDataUrl, veraMarkSvg } from '../src/vera-mark.ts';

const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const manifest = JSON.parse(
  readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'),
) as { background_color: string; theme_color: string };

describe('color de arranque de la PWA', () => {
  it('usa un gris neutro mientras todavía no conoce el diseño local', () => {
    assert.match(index, /name="theme-color" content="#262626"/);
    assert.equal(manifest.background_color, '#262626');
    assert.equal(manifest.theme_color, '#262626');
  });

  it('no confunde el respaldo instalable con el morado del tema Vera', () => {
    assert.doesNotMatch(index, /#2e0024/);
    assert.notEqual(manifest.theme_color, '#2e0024');
  });

  it('pinta la marca con los colores entregados por el sistema de diseño', () => {
    const mark = veraMarkSvg('#112233', '#fefefe');
    assert.match(mark, /<rect[^>]+fill="#112233"/);
    assert.match(mark, /M24\.5 27 L50 73 L75\.5 27/);
    assert.equal((mark.match(/<circle/g) ?? []).length, 3);
    assert.match(decodeURIComponent(veraMarkDataUrl('#112233', '#fefefe')), /fill="#fefefe"/);
  });

  it('declara un favicon dinámico y conserva respaldos raster', () => {
    assert.match(index, /href="\/favicon\.svg"[^>]+data-theme-favicon/);
    assert.match(index, /href="\/favicon\.ico"/);
  });
});
