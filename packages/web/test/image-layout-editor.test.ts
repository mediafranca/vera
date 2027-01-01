import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';

const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');
const dialog = readFileSync(new URL('../src/image-layout-dialog.ts', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

describe('editor editorial de imágenes', () => {
  it('abre desde un lápiz sobre cualquier aparición y guarda edit_block', () => {
    assert.match(outliner, /\.editorial-image/);
    assert.match(outliner, /edit\.innerHTML = icon\('edit-2'\)/);
    assert.match(outliner, /openImageLayoutDialog\([\s\S]*kind: 'edit_block'/);
  });

  it('ofrece seis roles, pie independiente y muestra de texto no persistida', () => {
    for (const role of ['column', 'small', 'left', 'right', 'wide', 'bleed']) {
      assert.match(dialog, new RegExp(`value: '${role}'`));
    }
    assert.match(dialog, /Pie de foto \(opcional\)/);
    assert.match(dialog, /Texto alternativo/);
    assert.match(dialog, /Fuente o asset/);
    assert.doesNotMatch(dialog, /Mostrar pie de foto|showCaption/);
    assert.match(dialog, /no se añade al documento/);
    assert.match(dialog, /caption: caption.value.trim\(\)/);
  });

  it('degrada los flotantes a columna completa en móvil', () => {
    assert.match(
      styles,
      /@media \(max-width: 44rem\)[\s\S]*?\.editorial-image:is\(\.image-layout-left, \.image-layout-right\)[\s\S]*?float: none;[\s\S]*?width: 100%;/,
    );
  });
});


describe('descubrimiento del lápiz según dispositivo', () => {
  it('reutiliza las reglas del dibujo para hover, foco y táctil', () => {
    assert.match(styles, /:is\(\.drawn-edit, \.image-layout-edit\) \{[\s\S]*?opacity: 0;/);
    assert.match(styles, /\.block:hover :is\(\.drawn-edit, \.image-layout-edit\)/);
    assert.match(styles, /\.block:focus-within :is\(\.drawn-edit, \.image-layout-edit\)/);
    assert.match(styles, /@media \(hover: none\), \(pointer: coarse\) \{\s*:is\(\.drawn-edit, \.image-layout-edit\) \{\s*opacity: 1;/);
  });
});
