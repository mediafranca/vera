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

  it('convierte párrafos y listas del mismo texto en bloques independientes', () => {
    const source = `Les escribo para que consideren a Casiopea en la planificación del próximo año, y les traigo una propuesta.

Me incomoda tener que plantearlo yo, porque podría leerse como la defensa de algo propio. Lo hago por el cuidado de lo que la wiki sostiene: el registro público en común.

Son tres cosas:

1. **Registro**: el rigor del recorrido, la comprensión del estudio como una continuidad. Es una dimensión formativa fundamental, vinculada con la memoria, la documentación y la capacidad de elaborar un discurso propio.
2. **Lo público**: el exponerse, como aquello que la escuela se propuso hacer cada diez años y que ahora es permanente. Y es un exponer, no un exhibir, porque muchas veces se llega a la profundidad íntima del decurso que llega a proposición.
3. **Lo en común**: lo que nos permite participar de algo mayor e incidir horizontalmente, cuidando una forma hecha por todos.

—-`;
    assert.deepEqual(parseOutlineClipboard(source), [
      { content: 'Les escribo para que consideren a Casiopea en la planificación del próximo año, y les traigo una propuesta.', depth: 0 },
      { content: 'Me incomoda tener que plantearlo yo, porque podría leerse como la defensa de algo propio. Lo hago por el cuidado de lo que la wiki sostiene: el registro público en común.', depth: 0 },
      { content: 'Son tres cosas:', depth: 0 },
      { content: '**Registro**: el rigor del recorrido, la comprensión del estudio como una continuidad. Es una dimensión formativa fundamental, vinculada con la memoria, la documentación y la capacidad de elaborar un discurso propio.', depth: 0 },
      { content: '**Lo público**: el exponerse, como aquello que la escuela se propuso hacer cada diez años y que ahora es permanente. Y es un exponer, no un exhibir, porque muchas veces se llega a la profundidad íntima del decurso que llega a proposición.', depth: 0 },
      { content: '**Lo en común**: lo que nos permite participar de algo mayor e incidir horizontalmente, cuidando una forma hecha por todos.', depth: 0 },
      { content: '—-', depth: 0 },
    ]);
  });

  it('separa párrafos aunque no contengan una lista', () => {
    assert.deepEqual(parseOutlineClipboard('primer párrafo\n\nsegundo párrafo'), [
      { content: 'primer párrafo', depth: 0 },
      { content: 'segundo párrafo', depth: 0 },
    ]);
  });

  it('conserva títulos, citas y cercados como unidades propias', () => {
    assert.deepEqual(parseOutlineClipboard('# Título\nProsa seguida\n\n> una cita\n> continuada\n\n```js\nconst uno = 1;\n```'), [
      { content: '# Título', depth: 0 },
      { content: 'Prosa seguida', depth: 0 },
      { content: '> una cita\n> continuada', depth: 0 },
      { content: '```js\nconst uno = 1;\n```', depth: 0 },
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

  it('conserva inmediatamente el texto completo si la estructuración no puede salir', () => {
    const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');
    const paste = outliner.slice(
      outliner.indexOf("editor.addEventListener('paste'"),
      outliner.indexOf("editor.addEventListener('dragover'"),
    );
    const preserveAt = paste.indexOf("editor.setRangeText(clipboardText");
    const batchAt = paste.indexOf('await api.submitCanonicalBatch(changes)');
    assert.ok(preserveAt >= 0 && preserveAt < batchAt);
    assert.match(paste, /session\.type\(editor\.value\)/);
    assert.match(paste, /preserveDraft\(\)/);
    assert.match(paste, /texto pegado; separando en bloques…/);
    assert.match(paste, /api\.history\(block\.stableId\)/);
    assert.match(paste, /pegué el texto completo/);
  });
});
