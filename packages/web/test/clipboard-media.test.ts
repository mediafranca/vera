import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { clipboardDataImages, filesFromClipboardDataImages } from '../src/clipboard-media.ts';

const redPixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFhQGAWjR9WQAAAABJRU5ErkJggg==';

describe('imágenes codificadas en el portapapeles', () => {
  it('reconoce Markdown compuesto sólo por imágenes y deduplica HTML equivalente', () => {
    assert.deepEqual(clipboardDataImages(
      `![](${redPixel})\n\n![segunda](${redPixel})`,
      `<p><img src="${redPixel}"></p>`,
    ), [redPixel]);
  });

  it('no descarta prosa vecina para rescatar una imagen', () => {
    assert.deepEqual(clipboardDataImages(`Una nota\n![](${redPixel})`, ''), []);
  });

  it('convierte la imagen de transporte en un archivo ordinario', async () => {
    const [file] = await filesFromClipboardDataImages([redPixel]);
    assert.ok(file);
    assert.equal(file.type, 'image/png');
    assert.equal(file.name, 'imagen-pegada-1.png');
    assert.ok(file.size > 0);
  });
});
