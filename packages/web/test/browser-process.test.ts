import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  WORKER_PRELUDE_LINES,
  browserProcessDocument,
  browserRuns,
  looksLikeBrowserProcess,
  readBrowserProcess,
  workerScript,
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

  it('el documento del recinto sólo deja correr su propio guion, sin red ni navegación declarada', () => {
    const made = browserProcessDocument('display("</script><script>parent.x()</script>")', '</script><script>parent.y()</script>');
    assert.match(made, /default-src 'none'/);
    assert.match(made, /connect-src 'none'/);
    assert.match(made, /form-action 'none'/);
    assert.match(made, /worker-src blob:/);
    assert.doesNotMatch(made, /unsafe-inline'; style/);
    const nonce = /script-src 'nonce-([0-9a-f]{32})'/.exec(made)?.[1];
    assert.ok(nonce);
    // Un solo guion, el del nonce: ni el código ni la entrada abren o cierran otro.
    assert.equal(made.match(/<script/g)?.length, 1);
    assert.equal(made.match(/<\/script>/g)?.length, 1);
    assert.match(made, new RegExp(`<script nonce="${nonce}">`));
    assert.notEqual(nonce, /nonce-([0-9a-f]{32})/.exec(browserProcessDocument(''))?.[1]);
  });

  it('el programa corre en un Worker que el recinto termina', () => {
    const made = browserProcessDocument('while (true) {}', null, 750);
    assert.match(made, /new Worker\(URL\.createObjectURL\(new Blob\(/);
    assert.match(made, /veraWorker\.terminate\(\)/);
    assert.match(made, /no terminó en 0\.75 s y se detuvo'\), 750\)/);
  });

  it('entrega la entrada como dato y null cuando la cadena parte aquí', () => {
    assert.match(workerScript('', 'hola "tú"'), /self\.entrada = "hola \\"tú\\"";/);
    assert.match(workerScript(''), /self\.entrada = null;/);
  });

  it('sabe en qué línea del guion empieza el programa, con o sin entrada', () => {
    for (const input of [null, 'dos\nlíneas']) {
      const lines = workerScript('primera\nsegunda', input).split('\n');
      assert.equal(lines[WORKER_PRELUDE_LINES], 'primera');
      assert.equal(lines[WORKER_PRELUDE_LINES + 1], 'segunda');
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
