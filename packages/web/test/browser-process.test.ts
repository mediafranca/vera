import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  PRELUDE_LINES,
  browserProcessDocument,
  browserRuns,
  looksLikeBrowserProcess,
  readBrowserProcess,
  writeBrowserProcess,
} from '../src/browser-process.ts';
import { looksLikeProcess, readProcessBlock, writeProcessBlock } from '../src/process-block.ts';

const base = { language: 'js', input: null, hidden: false, code: 'const a = 1;\ndisplay(a);' };

describe('/proceso que corre en el navegador', () => {
  it('dice en su fuente dónde se ejecuta, en qué lenguaje, su entrada y si se ve', () => {
    const source = writeBrowserProcess(base);
    assert.match(source, /^```proceso\nejecutor: navegador\nlenguaje: js\nentrada: ninguna\ncódigo: visible\n---\n/);
    assert.deepEqual(readBrowserProcess(source), base);
    const chained = { ...base, input: 'block:anterior', hidden: true };
    assert.match(writeBrowserProcess(chained), /\nentrada: \(\(block:anterior\)\)\ncódigo: oculto\n/);
    assert.deepEqual(readBrowserProcess(writeBrowserProcess(chained)), chained);
  });

  it('es el mismo elemento que el proceso del servidor y ninguno se lee como el otro', () => {
    const server = writeProcessBlock('block:entrada');
    assert.equal(looksLikeBrowserProcess(server), false);
    assert.equal(looksLikeProcess(server), true);
    // Aunque el código parezca una invocación, manda el ejecutor declarado.
    const tricky = writeBrowserProcess({ ...base, code: 'definición: x\nversión: 1\nentrada: ((b))' });
    assert.equal(looksLikeBrowserProcess(tricky), true);
    assert.equal(readProcessBlock(tricky), null);
  });

  it('sólo corre lo declarado: sin ejecutor, sin separador o con una entrada ilegible no es', () => {
    assert.equal(looksLikeBrowserProcess('```js\ndisplay(1)\n```'), false);
    assert.equal(looksLikeBrowserProcess('```proceso\n---\ndisplay(1)\n```'), false);
    assert.equal(looksLikeBrowserProcess('```proceso\nejecutor: navegador\ndisplay(1)\n```'), false);
    assert.equal(looksLikeBrowserProcess('```proceso\nejecutor: navegador\nentrada: lo de arriba\n---\n```'), false);
    assert.equal(looksLikeBrowserProcess('texto\n' + writeBrowserProcess(base)), false);
  });

  it('no ejecuta un lenguaje que el recinto no conoce', () => {
    assert.equal(browserRuns('js'), true);
    assert.equal(browserRuns('python'), false);
    assert.equal(readBrowserProcess(writeBrowserProcess({ ...base, language: 'python' }))?.language, 'python');
  });

  it('encierra el código sin red y sin dejar que el código ni la entrada cierren su etiqueta', () => {
    const made = browserProcessDocument('display("</script><script>parent.x()</script>")', '</script><script>parent.y()</script>');
    assert.match(made, /connect-src 'none'/);
    assert.match(made, /default-src 'none'/);
    // La entrada, el puente y el módulo del programa: ninguna etiqueta más.
    assert.equal(made.match(/<script/g)?.length, 3 + 1);
    assert.equal(made.match(/<\/script>/g)?.length, 3);
  });

  it('entrega la entrada como dato y null cuando la cadena parte aquí', () => {
    assert.match(browserProcessDocument('', 'hola "tú"'), /globalThis\.entrada = "hola \\"tú\\"";/);
    assert.match(browserProcessDocument(''), /globalThis\.entrada = null;/);
  });

  it('sabe en qué línea del documento empieza el código, con o sin entrada', () => {
    for (const input of [null, 'dos\nlíneas']) {
      const lines = browserProcessDocument('primera\nsegunda', input).split('\n');
      assert.equal(lines[PRELUDE_LINES], 'primera');
      assert.equal(lines[PRELUDE_LINES + 1], 'segunda');
    }
  });

  it('carga el editor de código aparte y deja la fuente legible si no llega', () => {
    const source = readFileSync(new URL('../src/browser-process.ts', import.meta.url), 'utf8');
    // Import dinámico: CodeMirror no entra en el arranque de Vera.
    assert.match(source, /void import\('\.\/code-editor\.ts'\)/);
    assert.doesNotMatch(source, /^import \{[^}]*\} from '\.\/code-editor\.ts'/m);
    assert.match(source, /plain\.textContent = code\(\)/);
    const editor = readFileSync(new URL('../src/code-editor.ts', import.meta.url), 'utf8');
    assert.match(editor, /'aria-label': options\.label/);
    assert.match(editor, /key: 'Mod-Enter'/);
    assert.match(editor, /key: 'Escape'/);
  });
});
