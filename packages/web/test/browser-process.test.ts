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

const base = { language: 'js', name: null, input: null, hidden: false, code: 'const a = 1;\ndisplay(a);' };

describe('/proceso que corre en el navegador', () => {
  it('dice en su fuente dónde se ejecuta, en qué lenguaje, su entrada y si se ve', () => {
    const source = writeBrowserProcess(base);
    assert.match(source, /^```proceso\nejecutor: navegador\nlenguaje: js\nnombre: ninguno\nentrada: ninguna\ncódigo: visible\n---\n/);
    assert.deepEqual(readBrowserProcess(source), base);
    const chained = { ...base, input: 'block:anterior', hidden: true };
    assert.match(writeBrowserProcess(chained), /\nentrada: \(\(block:anterior\)\)\ncódigo: oculto\n/);
    assert.deepEqual(readBrowserProcess(writeBrowserProcess(chained)), chained);
  });

  it('declara con qué nombre entrega lo que devuelve, y sin esa línea no entrega nada', () => {
    const named = { ...base, name: 'datos' };
    assert.match(writeBrowserProcess(named), /\nnombre: datos\n/);
    assert.deepEqual(readBrowserProcess(writeBrowserProcess(named)), named);
    // Una fuente escrita antes de que existieran los nombres se sigue leyendo.
    const before = '```proceso\nejecutor: navegador\nlenguaje: js\nentrada: ninguna\ncódigo: visible\n---\ndisplay(1)\n```';
    assert.equal(readBrowserProcess(before)?.name, null);
    // Un nombre que el código no podría escribir, o que el recinto ya ocupa, no es un nombre.
    for (const bad of ['dos palabras', '1dato', 'display', 'entrada']) {
      assert.equal(readBrowserProcess(writeBrowserProcess({ ...base, name: bad }))?.name, null);
    }
  });

  it('entrega al programa los valores de otros bloques como datos, sin dejarlos cerrar nada', () => {
    const script = workerScript('return alto * 2;', { filas: [1, 2] }, { alto: 120, texto: '</script>"; self.x = 1; "' });
    assert.match(script, /self\.entrada = \{"filas":\[1,2\]\};/);
    assert.match(script, /for \(const \[name, value\] of \[\["alto",120\],\["texto","<\/script>\\"; self\.x = 1; \\""\]\]\) self\[name\] = value;/);
    // El preludio sigue en una línea: los errores del programa conservan su número.
    assert.equal(script.split('\n')[WORKER_PRELUDE_LINES], 'return alto * 2;');
    assert.match(script, /value => \{ try \{ self\.postMessage\(\{ done: true, value \}\)/);
    assert.equal(browserProcessDocument('1', null, 10_000, { t: '</script>' }).match(/<\/script>/g)?.length, 1);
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
    assert.match(source, /fallback\.textContent = code\(\)/);
    const editor = readFileSync(new URL('../src/code-editor.ts', import.meta.url), 'utf8');
    assert.match(editor, /'aria-label': options\.label/);
    assert.match(editor, /key: 'Mod-Enter'/);
    assert.match(editor, /key: 'Escape'/);
  });
});
