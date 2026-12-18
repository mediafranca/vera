import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { parseOutlineClipboard } from '../src/outline-clipboard.ts';

describe('portapapeles estructural', () => {
  it('reconstruye orden y profundidad de un outline Markdown', () => {
    assert.deepEqual(
      parseOutlineClipboard('- uno\n  - hijo\n    - nieto\n- dos'),
      [
        { content: 'uno', depth: 0 },
        { content: 'hijo', depth: 1 },
        { content: 'nieto', depth: 2 },
        { content: 'dos', depth: 0 },
      ],
    );
  });

  it('acepta la lista numerada como estructura sin guardar sus ordinales', () => {
    assert.deepEqual(
      parseOutlineClipboard('1. primero\n   1. hijo\n2. segundo'),
      [
        { content: 'primero', depth: 0 },
        { content: 'hijo', depth: 1 },
        { content: 'segundo', depth: 0 },
      ],
    );
  });

  it('acepta la sangría Markdown común de cuatro espacios y tabuladores', () => {
    assert.deepEqual(parseOutlineClipboard('- raíz\n    - hija\n        - nieta'), [
      { content: 'raíz', depth: 0 },
      { content: 'hija', depth: 1 },
      { content: 'nieta', depth: 2 },
    ]);
    assert.deepEqual(parseOutlineClipboard('- raíz\n\t- hija\n\t\t- nieta'), [
      { content: 'raíz', depth: 0 },
      { content: 'hija', depth: 1 },
      { content: 'nieta', depth: 2 },
    ]);
  });

  it('ignora blancos entre ítems y conserva continuaciones sangradas', () => {
    assert.deepEqual(parseOutlineClipboard('- uno\n\n- dos\n  segunda línea\n\n  otro párrafo'), [
      { content: 'uno', depth: 0 },
      { content: 'dos\nsegunda línea\n\notro párrafo', depth: 0 },
    ]);
  });

  it('reconoce viñetas tipográficas y normaliza una sangría común', () => {
    assert.deepEqual(parseOutlineClipboard('  • uno\n    ◦ hijo\n  • dos'), [
      { content: 'uno', depth: 0 },
      { content: 'hijo', depth: 1 },
      { content: 'dos', depth: 0 },
    ]);
    assert.deepEqual(parseOutlineClipboard('• una sola viñeta inequívoca'), [
      { content: 'una sola viñeta inequívoca', depth: 0 },
    ]);
  });

  it('reconstruye el formato que Vera misma copia para un bloque y sus hijos', () => {
    assert.deepEqual(parseOutlineClipboard('raíz\n- hijo\n  - nieto'), [
      { content: 'raíz', depth: 0 },
      { content: 'hijo', depth: 1 },
      { content: 'nieto', depth: 2 },
    ]);
  });

  it('no confunde texto corriente ni un guion aislado con un outline', () => {
    assert.equal(parseOutlineClipboard('una frase\ncon otra línea'), null);
    assert.equal(parseOutlineClipboard('- un solo guion que pertenece al texto'), null);
    assert.equal(parseOutlineClipboard('- uno\ncontinuación sin viñeta'), null);
  });

  it('rechaza una dedentación hacia una columna que nunca fue un nivel', () => {
    assert.equal(parseOutlineClipboard('- raíz\n    - hija\n  - nivel desconocido'), null);
  });

  it('entrega la edición y todos los bloques como un único lote canónico', () => {
    const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');
    const paste = outliner.slice(
      outliner.indexOf("editor.addEventListener('paste'"),
      outliner.indexOf("editor.addEventListener('dragover'"),
    );
    assert.match(paste, /const changes: Array<Parameters<typeof api\.submitCanonicalBatch>/);
    assert.match(paste, /stableId: created/);
    assert.match(paste, /await api\.submitCanonicalBatch\(changes\)/);
    assert.doesNotMatch(paste, /await api\.submit\(/);
  });
});
