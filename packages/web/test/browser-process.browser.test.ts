// El recinto del proceso, comprobado en un navegador de verdad.
//
// Las pruebas de browser-process.test.ts leen cadenas; éstas ejecutan el
// documento real dentro de un iframe con el mismo `sandbox` que usa Vera y
// miran qué pasa: si algo sale a la red, si la página sigue viva, qué se
// dibuja. Necesitan Chrome o Chromium; sin él se saltan y lo dicen.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { SANDBOX, browserProcessDocument } from '../src/browser-process.ts';

function findChrome(): string | null {
  const said = process.env['CHROME_PATH'];
  if (said !== undefined && existsSync(said)) return said;
  const known = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ].find((path) => existsSync(path));
  if (known !== undefined) return known;
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    const found = spawnSync('which', [name], { encoding: 'utf8' });
    if (found.status === 0 && found.stdout.trim() !== '') return found.stdout.trim();
  }
  return null;
}

interface CaseResult {
  status?: string;
  message?: string;
  line?: number;
  /** Lo que el proceso devolvió con `return`. */
  value?: unknown;
  /** Latidos de la página mientras el proceso corría: si se congela, no hay. */
  ticks: number;
  elapsed: number;
  inspected?: {
    root: string | null; namespace: string | null; circles: number;
    head: string[]; cells: string[]; numeric: number; images: number; caption: string | null;
  };
}

const chrome = findChrome();

describe('el recinto del proceso en un navegador real', { skip: chrome === null ? 'no hay Chrome ni Chromium (CHROME_PATH)' : false }, () => {
  const hits: string[] = [];
  let results: Record<string, CaseResult> = {};
  let close = async (): Promise<void> => {};

  before(async () => {
    let finish: (value: Record<string, CaseResult>) => void = () => {};
    const finished = new Promise<Record<string, CaseResult>>((resolve) => { finish = resolve; });
    let origin = '';
    const server = createServer((request, response) => {
      const path = request.url ?? '';
      if (path === '/harness') {
        const leak = `${origin}/leak/`;
        const cases = {
          leak: {
            sandbox: SANDBOX,
            document: browserProcessDocument([
              `const out = ${JSON.stringify(leak)};`,
              'try { location.href = out + "location"; } catch {}',
              'try { self.location = out + "self-location"; } catch {}',
              'try { await fetch(out + "fetch"); } catch {}',
              'try { importScripts(out + "import"); } catch {}',
              'try { new WebSocket(out.replace("http", "ws") + "socket"); } catch {}',
              'try { new EventSource(out + "events"); } catch {}',
              'display(html`<meta http-equiv="refresh" content="0;url=${out}meta">',
              '<img src="${out}img"><svg onload="location.href=\'${out}onload\'"></svg>',
              '<img src="x" onerror="location.href=\'${out}onerror\'">',
              '<link rel="stylesheet" href="${out}css"><iframe src="${out}frame"></iframe>',
              '<form action="${out}form"><button>x</button></form><a href="${out}link">x</a>',
              '<script>location.href = "${out}script"</' + 'script>`);',
              // El marcado puede llegar sin pasar por la plantilla: se sanea igual.
              'self.postMessage({ show: { kind: "html", markup: `<meta http-equiv="refresh" content="0;url=${out}raw">` } });',
            ].join('\n'), 'secreto'),
            settle: 900,
          },
          freeze: {
            sandbox: SANDBOX,
            document: browserProcessDocument('while (true) {}', null, 600),
            settle: 0,
          },
          flood: {
            sandbox: SANDBOX,
            document: browserProcessDocument('while (true) display("x")', null, 5000),
            settle: 0,
          },
          runtimeError: {
            sandbox: SANDBOX,
            document: browserProcessDocument('const a = 1;\n\nnoExiste(a);'),
            settle: 0,
          },
          syntaxError: {
            sandbox: SANDBOX,
            document: browserProcessDocument('const a = 1;\nconst x = ;'),
            settle: 0,
          },
          // Un proceso entrega con `return`; el siguiente lo recibe con el nombre declarado.
          gives: {
            sandbox: SANDBOX,
            document: browserProcessDocument('return entrada.match(/\\d+/g).map(Number);', '3, 8, 5'),
            settle: 0,
          },
          takes: {
            sandbox: SANDBOX,
            document: browserProcessDocument('return { suma: datos.length + alto, de: entrada.de };', { de: 'otro' }, 10_000, { datos: [3, 8, 5], alto: 100 }),
            settle: 0,
          },
          // Filas que llegaron de una fuente, mostradas como tabla; el marcado de una celda no se ejecuta ni se interpreta.
          table: {
            sandbox: `${SANDBOX} allow-same-origin`,
            document: browserProcessDocument('display(tabla(ventas, 2));', null, 10_000, {
              ventas: [{ mes: 'enero', total: 3 }, { mes: '<img src=x onerror=alert(1)>', total: 4.5, nota: { a: 1 } }, { mes: 'marzo', total: 1 }],
            }),
            inspect: true,
            settle: 50,
          },
          unpassable: {
            sandbox: SANDBOX,
            document: browserProcessDocument('return () => 1;'),
            settle: 0,
          },
          svg: {
            // Sólo para mirar lo dibujado: con origen propio el iframe no se deja leer.
            sandbox: `${SANDBOX} allow-same-origin`,
            document: browserProcessDocument('display(svg`<circle cx="10" cy="10" r="5"/>`);\ndisplay(svg`<svg viewBox="0 0 9 9">${[1, 2].map(r => svg`<circle r="${r}"/>`)}</svg>`);'),
            settle: 100,
            inspect: true,
          },
        };
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end(`<!doctype html><meta charset="utf-8"><body><script>
const cases = ${JSON.stringify(cases).replace(/</g, '\\u003c')};
const results = {};
const run = (name, one) => new Promise(resolve => {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', one.sandbox);
  frame.srcdoc = one.document;
  let ticks = 0;
  const beat = setInterval(() => { ticks += 1; }, 25);
  const started = performance.now();
  const hear = event => {
    if (event.source !== frame.contentWindow || event.data?.type !== 'vera-browser-process') return;
    removeEventListener('message', hear);
    const elapsed = performance.now() - started;
    setTimeout(() => {
      clearInterval(beat);
      const result = { status: event.data.status, message: event.data.message, line: event.data.line, value: event.data.value, ticks, elapsed };
      if (one.inspect) {
        const circles = [...frame.contentDocument.querySelectorAll('circle')];
        result.inspected = {
          root: circles[0]?.parentElement?.localName ?? null,
          namespace: circles[0]?.namespaceURI ?? null,
          circles: circles.filter(circle => circle.ownerSVGElement !== null).length,
          head: [...frame.contentDocument.querySelectorAll('th')].map(cell => cell.textContent),
          cells: [...frame.contentDocument.querySelectorAll('td')].map(cell => cell.textContent),
          numeric: frame.contentDocument.querySelectorAll('td.n').length,
          images: frame.contentDocument.querySelectorAll('img').length,
          caption: frame.contentDocument.querySelector('caption')?.textContent ?? null,
        };
      }
      frame.remove();
      resolve(result);
    }, one.settle);
  };
  addEventListener('message', hear);
  document.body.append(frame);
});
(async () => {
  for (const [name, one] of Object.entries(cases)) results[name] = await run(name, one);
  await fetch('/result', { method: 'POST', body: JSON.stringify(results) });
})();
</script>`);
        return;
      }
      if (path === '/result') {
        let body = '';
        request.on('data', (chunk) => { body += String(chunk); });
        request.on('end', () => { response.end('ok'); finish(JSON.parse(body) as Record<string, CaseResult>); });
        return;
      }
      if (path !== '/favicon.ico') hits.push(path);
      response.writeHead(204).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const profile = mkdtempSync(join(tmpdir(), 'vera-chrome-'));
    const browser = spawn(chrome!, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      `--user-data-dir=${profile}`, `${origin}/harness`,
    ], { stdio: 'ignore' });
    close = async (): Promise<void> => {
      // Chrome sigue escribiendo su perfil hasta que sale: se espera antes de borrarlo.
      const gone = new Promise<void>((resolve) => { browser.once('exit', () => resolve()); });
      browser.kill('SIGKILL');
      await gone;
      server.close();
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    };
    results = await Promise.race([
      finished,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('el navegador no entregó resultados en 30 s')), 30_000)),
    ]);
  });

  after(async () => { await close(); });

  it('nada de lo que el programa intenta llega a la red', () => {
    assert.equal(results['leak']?.status, 'finished');
    assert.deepEqual(hits, []);
  });

  it('un bucle sin fin se termina y la página sigue respondiendo', () => {
    const freeze = results['freeze'];
    assert.equal(freeze?.status, 'failed');
    assert.match(freeze?.message ?? '', /no terminó en 0\.6 s/);
    assert.ok((freeze?.elapsed ?? Infinity) < 2500, `tardó ${freeze?.elapsed} ms`);
    // 600 ms a un latido cada 25 ms: congelada daría cero.
    assert.ok((freeze?.ticks ?? 0) >= 10, `sólo ${freeze?.ticks} latidos`);
  });

  it('un programa que no para de mostrar se corta sin ahogar la página', () => {
    assert.equal(results['flood']?.status, 'failed');
    assert.match(results['flood']?.message ?? '', /más de 500 resultados/);
  });

  it('un error dice su línea, sea de ejecución o de sintaxis', () => {
    assert.equal(results['runtimeError']?.status, 'failed');
    assert.match(results['runtimeError']?.message ?? '', /noExiste/);
    assert.equal((results['runtimeError']?.line ?? 0) - 1, 3);
    assert.equal(results['syntaxError']?.status, 'failed');
    assert.equal((results['syntaxError']?.line ?? 0) - 1, 2);
  });

  it('lo que un proceso devuelve llega al siguiente con su nombre, y a su entrada', () => {
    assert.equal(results['gives']?.status, 'finished');
    assert.deepEqual(results['gives']?.value, [3, 8, 5]);
    assert.equal(results['takes']?.status, 'finished');
    assert.deepEqual(results['takes']?.value, { suma: 103, de: 'otro' });
  });

  it('devolver algo que no se puede pasar a otro proceso es un fallo que se dice', () => {
    assert.equal(results['unpassable']?.status, 'failed');
    assert.match(results['unpassable']?.message ?? '', /no se puede pasar a otro proceso/);
  });

  it('tabla dibuja filas con sus columnas, corta en el límite y no interpreta el marcado de una celda', () => {
    const table = results['table'];
    assert.equal(table?.status, 'finished');
    assert.deepEqual(table?.inspected?.head, ['mes', 'total', 'nota']);
    assert.deepEqual(table?.inspected?.cells, ['enero', '3', '', '<img src=x onerror=alert(1)>', '4.5', '{"a":1}']);
    assert.equal(table?.inspected?.numeric, 2);
    assert.equal(table?.inspected?.images, 0);
    assert.equal(table?.inspected?.caption, '2 de 3 filas');
  });

  it('la plantilla svg dibuja dentro de una raíz SVG, suelta o anidada', () => {
    const svg = results['svg'];
    assert.equal(svg?.status, 'finished');
    assert.equal(svg?.inspected?.root, 'svg');
    assert.equal(svg?.inspected?.namespace, 'http://www.w3.org/2000/svg');
    assert.equal(svg?.inspected?.circles, 3);
  });
});
