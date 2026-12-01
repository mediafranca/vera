// Publicar por HTTP persiste el sitio y mantiene su proyección estática al día.

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { connect } from 'node:net';

import { listen } from '../src/server.ts';

const PORT = 4284;
const PREVIEW_PORT = 4285;
const OWNER = 'participant:herbert';
const PUBLIC_DESIGNS = JSON.stringify({
  format: 'vera.designs', version: 2, active: 'design:lucienne', common: [],
  designs: [
    { id: 'design:vera', name: 'Vera Original', tokens: [{ name: '--bg', light: '#eeeeee', dark: '#111111' }] },
    { id: 'design:lucienne', name: 'Lucienne', tokens: [{ name: '--bg', light: '#e1e1df', dark: '#221b21' }] },
  ],
});
const output = mkdtempSync(join(tmpdir(), 'vera-public-http-'));
const web = mkdtempSync(join(tmpdir(), 'vera-public-web-'));
let base: string;
let running: ReturnType<typeof listen>;
let sequence = 0;

before(() => {
  writeFileSync(join(web, 'index.html'), '<!doctype html><title>La misma Vera</title><div id="vera-root"></div>');
  mkdirSync(join(web, 'assets'));
  writeFileSync(join(web, 'assets', 'vera-logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  running = listen({
    port: PORT,
    databasePath: ':memory:',
    owner: { id: OWNER, name: 'Herbert' },
    webRoot: web,
    publicSite: { title: 'Vera', canonicalDomain: 'https://vera.mediafranca.net' },
    reachableAt: 'https://vera.tuatara-carat.ts.net',
    publicOutput: output,
    publicPreviewPort: PREVIEW_PORT,
  });
  base = `http://localhost:${PORT}`;
});

after(async () => {
  await running.close();
  rmSync(output, { recursive: true, force: true });
  rmSync(web, { recursive: true, force: true });
});

async function write(change: unknown): Promise<{
  httpStatus: number;
  subjectId: string;
  reason?: string;
}> {
  sequence += 1;
  const response = await fetch(`${base}/operations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      originId: `publication-http:${sequence}`,
      participant: OWNER,
      channel: 'typed_text',
      change,
    }),
  });
  const result = await response.json() as Record<string, unknown>;
  return { ...result, httpStatus: response.status } as {
    httpStatus: number;
    subjectId: string;
    reason?: string;
  };
}

async function throughCanonical(
  path: string,
  method = 'GET',
): Promise<{ status: number; body: string; headers: Record<string, string | string[] | undefined> }> {
  return new Promise((resolve, reject) => {
    const asked = request(
      { host: 'publica.example', port: PORT, path, method, createConnection: () => connect(PORT, '127.0.0.1') },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        response.on('end', () => resolve({
          status: response.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf8'),
          headers: response.headers,
        }));
      },
    );
    asked.on('error', reject);
    asked.end();
  });
}

describe('publicación del sitio personal', () => {
  it('publica, reconstruye al editar y retira sin borrar la página', async () => {
    const appearance = await fetch(`${base}/workspace`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ designTokens: PUBLIC_DESIGNS }),
    });
    assert.equal(appearance.status, 200);
    const configuredResponse = await fetch(`${base}/publication-site`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Vera publicada',
        canonicalDomain: 'https://publica.example',
        entryPoint: null,
        transparentBlockTraceability: true,
      }),
    });
    assert.equal(configuredResponse.status, 200);
    const configured = await configuredResponse.json() as {
      title: string;
      canonicalDomain: string;
      transparentBlockTraceability: boolean;
      previewUrl: string;
      publications: unknown[];
    };
    assert.equal(configured.title, 'Vera publicada');
    assert.equal(configured.canonicalDomain, 'https://publica.example');
    assert.equal(configured.transparentBlockTraceability, true);
    assert.equal(
      configured.previewUrl,
      `https://${hostname().split('.')[0]?.toLowerCase()}.tuatara-carat.ts.net:${PREVIEW_PORT}/`,
    );
    assert.deepEqual(configured.publications, []);
    const publicDesignsResponse = await throughCanonical('/public-designs');
    assert.equal(publicDesignsResponse.status, 200);
    const publicDesigns = JSON.parse(publicDesignsResponse.body) as { designTokens: string };
    const publicDesignLibrary = JSON.parse(publicDesigns.designTokens) as {
      format: string;
      version: number;
      active: string;
      designs: { id: string; name: string }[];
    };
    assert.equal(publicDesignLibrary.format, 'vera.designs');
    assert.equal(publicDesignLibrary.version, 3);
    assert.equal(publicDesignLibrary.active, 'design:lucienne');
    assert.deepEqual(publicDesignLibrary.designs.map(({ id, name }) => ({ id, name })), [
      { id: 'design:vera', name: 'Vera Original' },
      { id: 'design:lucienne', name: 'Lucienne' },
    ]);
    const territories = await fetch(`${base}/territories`).then((response) => response.json()) as {
      surfaces: { kind: string; stewards: { participant: string; name: string }[] }[];
    };
    const publicSurface = territories.surfaces.find((surface) => surface.kind === 'public');
    assert.deepEqual(publicSurface?.stewards, [{ participant: OWNER, name: 'Herbert' }]);

    const created = await write({
      kind: 'create_page',
      title: 'Vera',
      visibility: 'public',
    });
    assert.equal(created.httpStatus, 201);
    const page = created.subjectId;
    const block = (
      await write({
        kind: 'create_block',
        page,
        parent: null,
        position: 0,
        content: 'Primera versión',
      })
    ).subjectId;
    await write({
      kind: 'create_block', page, parent: block, position: 0,
      content: 'Detalle inicialmente plegado',
    });
    const folded = await fetch(`${base}/folds`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ block, folded: true }),
    });
    assert.equal(folded.status, 200, await folded.text());
    await write({ kind: 'set_block_gloss', block, content: 'nota privada para presentar' });

    const eligible = await fetch(`${base}/pages/${encodeURIComponent(page)}`).then((response) =>
      response.json(),
    ) as { publication: { publishedAt: number | null; path: string } };
    assert.equal(eligible.publication.publishedAt, null);
    assert.equal(eligible.publication.path, 'vera');

    const publishedResponse = await fetch(`${base}/publications/${encodeURIComponent(page)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: 'vera', entryPoint: true }),
    });
    assert.equal(publishedResponse.status, 201);
    const published = await publishedResponse.json() as {
      path: string;
      entryPoint: boolean;
      publishedAt: number;
    };
    assert.equal(published.path, 'vera');
    assert.equal(published.entryPoint, true);
    const publicIndex = readFileSync(join(output, 'index.html'), 'utf8');
    assert.match(publicIndex, /data-design="design:lucienne"/);
    assert.match(publicIndex, />Vera Original<\/option>/);
    assert.match(publicIndex, />Lucienne<\/option>/);
    assert.equal(typeof published.publishedAt, 'number');
    const governed = await fetch(`${base}/publication-site`).then((response) => response.json()) as {
      entryPoint: string;
      publications: { page: string; url: string; firstRevision: string }[];
    };
    assert.equal(governed.entryPoint, page);
    assert.equal(governed.publications[0]?.page, page);
    assert.equal(governed.publications[0]?.url, 'https://publica.example/vera/');
    assert.equal(typeof governed.publications[0]?.firstRevision, 'string');
    assert.match(readFileSync(join(output, 'index.html'), 'utf8'), /Primera versión/);
    const hidden = await write({
      kind: 'create_page',
      title: 'Secreta',
      visibility: 'private',
    });
    await write({
      kind: 'create_block',
      page: hidden.subjectId,
      parent: null,
      position: 0,
      content: 'arsenal privado',
    });
    await write({ kind: 'edit_block', block, content: 'Segunda versión y [[Secreta]]' });

    const previewBase = `http://localhost:${PREVIEW_PORT}`;
    const preview = await fetch(`${previewBase}/`);
    assert.equal(preview.status, 200);
    assert.match(await preview.text(), /La misma Vera/);
    const publicAsset = await fetch(`${previewBase}/assets/vera-logo.svg`);
    assert.equal(publicAsset.status, 200);
    assert.equal(publicAsset.headers.get('content-type'), 'image/svg+xml');

    const health = await fetch(`${previewBase}/health`).then((response) => response.json()) as {
      access: string;
      entryPoint: string;
      pages: number;
      transparentBlockTraceability: boolean;
    };
    assert.equal(health.access, 'anybody');
    assert.equal(health.entryPoint, page);
    assert.equal(health.pages, 1);
    assert.equal(health.transparentBlockTraceability, true);

    const visible = await fetch(`${previewBase}/pages`).then((response) => response.json()) as {
      id: string;
      title: string;
      publicationPath: string | null;
    }[];
    assert.deepEqual(visible.map((one) => one.id), [page]);
    assert.equal(visible[0]?.publicationPath, 'vera');
    assert.equal((await fetch(`${previewBase}/vera/`)).status, 200);
    assert.equal(
      (await fetch(`${previewBase}/p/Vera`)).status,
      404,
      'el prefijo técnico de la aplicación privada no es una dirección pública',
    );
    assert.equal((await fetch(`${previewBase}/pages/${encodeURIComponent(hidden.subjectId)}`)).status, 404);
    assert.equal((await fetch(`${previewBase}/exposures`)).status, 404);
    const history = await fetch(`${previewBase}/blocks/${encodeURIComponent(block)}/history`);
    assert.equal(history.status, 200);
    const publicHistory = await history.json() as { states: { content: string | null }[] };
    assert.deepEqual(
      publicHistory.states.map((state) => state.content).filter((content) => content !== null),
      ['Primera versión', 'Segunda versión y [[Secreta]]'],
    );
    assert.equal((await fetch(`${previewBase}/operations`, { method: 'POST' })).status, 405);

    const publicQuery = await fetch(`${previewBase}/query`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source: '? ~Segunda ; bloques', participant: OWNER }),
    });
    assert.equal(publicQuery.status, 200);
    const publicAnswer = await publicQuery.json() as {
      view: string;
      count: number;
      blocks: { content: string; page: { id: string } }[];
    };
    assert.equal(publicAnswer.view, 'blocks');
    assert.equal(publicAnswer.count, 1);
    assert.equal(publicAnswer.blocks[0]?.page.id, page);
    assert.match(publicAnswer.blocks[0]?.content ?? '', /Segunda/);

    const privateQuery = await fetch(`${previewBase}/query`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source: '? ~arsenal ; bloques', participant: OWNER }),
    }).then((response) => response.json()) as { count: number; blocks: unknown[] };
    assert.equal(privateQuery.count, 0, 'ni declarar al dueño amplía la consulta pública');
    assert.deepEqual(privateQuery.blocks, []);

    // La cookie de la antigua previsualización no puede dejar al dueño pegado
    // en sólo lectura: el ojo ahora filtra el mapa, no la identidad.
    const ownerWithOldCookie = await fetch(`${base}/health`, {
      headers: { cookie: 'vera-view=anybody' },
    }).then((response) => response.json()) as { access: string; canViewOwner: boolean; pages: number };
    assert.equal(ownerWithOldCookie.access, 'owner');

    const publishedMap = await fetch(
      `${base}/graph/${encodeURIComponent(page)}?depth=2&published=1`,
    ).then((response) => response.json()) as { nodes: { id: string }[] };
    assert.deepEqual(publishedMap.nodes.map((node) => node.id), [page]);
    assert.equal(
      (await write({ kind: 'edit_block', block, content: 'Segunda versión y [[Secreta]]' })).httpStatus,
      201,
      'filtrar el mapa no quita la autoridad para editar',
    );

    const canonical = await throughCanonical('/health');
    const canonicalHealth = JSON.parse(canonical.body) as {
      access: string;
      canViewOwner: boolean;
      pages: number;
    };
    assert.equal(canonicalHealth.access, 'anybody');
    assert.equal(canonicalHealth.canViewOwner, false);
    assert.equal(canonicalHealth.pages, 1);
    const freshShell = await throughCanonical('/index.html?fresh=1');
    assert.equal(freshShell.status, 200, 'la PWA pública puede comprobar si cambió el build');
    assert.match(freshShell.body, /La misma Vera/);
    assert.equal((await throughCanonical('/p/Vera')).status, 404);
    assert.equal(
      (await throughCanonical('/operations', 'POST')).status,
      405,
    );

    const publicShell = await throughCanonical('/');
    const publicPolicy = publicShell.headers['content-security-policy'];
    assert.equal(typeof publicPolicy, 'string');
    assert.match(publicPolicy as string, /frame-src 'self' data: https:/);
    assert.match(publicPolicy as string, /script-src 'self'/);
    assert.match(publicPolicy as string, /object-src 'none'/);

    const publicPage = await fetch(`${previewBase}/pages/${encodeURIComponent(page)}`).then(
      (response) => response.json(),
    ) as {
      pendingLinks: string[];
      references: { title: string; page: string | null }[];
      glosses: Record<string, unknown>;
      folded: string[];
    };
    assert.deepEqual(publicPage.folded, [block], 'la proyección pública comienza con el plegado editorial del dueño');
    assert.deepEqual(publicPage.pendingLinks, ['Secreta']);
    assert.equal(publicPage.references.find((one) => one.title === 'Secreta')?.page, null);
    assert.deepEqual(publicPage.glosses, {}, 'publicar una presentación no publica sus glosas');
    const publicReadable = await fetch(
      `${previewBase}/pages/${encodeURIComponent(page)}?stage=readable`,
    ).then((response) => response.json()) as { glosses: Record<string, unknown> };
    assert.deepEqual(publicReadable.glosses, {}, 'la entrega rápida tampoco filtra notas privadas');

    const search = await fetch(`${previewBase}/search?q=arsenal`).then((response) => response.json()) as unknown[];
    assert.deepEqual(search, []);

    const edited = await write({ kind: 'edit_block', block, content: 'Tercera versión' });
    assert.equal(edited.httpStatus, 201);
    assert.match(readFileSync(join(output, 'index.html'), 'utf8'), /Tercera versión/);
    assert.match(readFileSync(join(output, 'index.html'), 'utf8'), /class="traceable-block"/);

    const opaque = await fetch(`${base}/publication-site`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Vera publicada', canonicalDomain: 'https://publica.example', entryPoint: page,
        transparentBlockTraceability: false,
      }),
    });
    assert.equal(opaque.status, 200);
    assert.equal(
      (await fetch(`${previewBase}/blocks/${encodeURIComponent(block)}/history`)).status,
      404,
    );
    assert.doesNotMatch(readFileSync(join(output, 'index.html'), 'utf8'), /class="traceable-block"/);

    const refused = await write({ kind: 'set_page_visibility', page, visibility: 'private' });
    assert.equal(refused.httpStatus, 422);
    assert.match(refused.reason ?? '', /withdrawn/i);

    const withdrawnResponse = await fetch(`${base}/publications/${encodeURIComponent(page)}`, {
      method: 'DELETE',
    });
    assert.equal(withdrawnResponse.status, 200);
    const withdrawn = await withdrawnResponse.json() as {
      publishedAt: number | null;
      entryPoint: boolean;
    };
    assert.equal(withdrawn.publishedAt, null);
    assert.equal(withdrawn.entryPoint, false);
    assert.doesNotMatch(readFileSync(join(output, 'index.html'), 'utf8'), /Tercera versión/);

    const privateNow = await write({ kind: 'set_page_visibility', page, visibility: 'private' });
    assert.equal(privateNow.httpStatus, 201);
  });

  it('entrega el recorrido publicado sin revelar las paradas privadas', async () => {
    const makePage = async (title: string, visibility: 'public' | 'private') => (
      await write({ kind: 'create_page', title, visibility })
    ).subjectId;
    const objects = await makePage('VERA: Objetos publicados', 'private');
    await write({ kind: 'set_property', page: objects, propertyKey: 'special-kind', propertyValue: 'objects' });
    const template = (await write({
      kind: 'create_block', page: objects, parent: null, position: 0, content: 'Argumento',
    })).subjectId;
    await write({ kind: 'set_property', block: template, propertyKey: 'forma', propertyValue: 'composición' });
    await write({ kind: 'set_property', block: template, propertyKey: 'ordenada', propertyValue: 'sí' });
    const argument = await makePage('Argumento público', 'public');
    const first = await makePage('Primera parada pública', 'public');
    const hidden = await makePage('Parada privada', 'private');
    const last = await makePage('Última parada pública', 'public');
    await write({
      kind: 'set_property', page: argument, propertyKey: 'tipo', propertyValue: 'argumento',
    });
    await write({
      kind: 'create_block', page: argument, parent: null, position: 0,
      content: '[[Primera parada pública]] atraviesa [[Parada privada]] y llega a [[Última parada pública]]',
    });
    for (const [page, path] of [[argument, 'argumento'], [first, 'primera'], [last, 'ultima']] as const) {
      const response = await fetch(`${base}/publications/${encodeURIComponent(page)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path, entryPoint: false }),
      });
      assert.equal(response.status, 201);
    }

    const publicPage = await fetch(
      `http://localhost:${PREVIEW_PORT}/pages/${encodeURIComponent(argument)}`,
    ).then((response) => response.json()) as {
      trail: {
        route: { page: string | null; ordinal: number; title: string }[];
        crossings: { kind: string; connective: string; citation: unknown }[];
      } | null;
    };
    assert.notEqual(publicPage.trail, null);
    assert.deepEqual(publicPage.trail?.route.map((stop) => stop.page), [first, null, last]);
    assert.deepEqual(publicPage.trail?.route.map((stop) => stop.ordinal), [1, 2, 3]);
    assert.equal(publicPage.trail?.route[1]?.title, 'Parada privada');
    assert.deepEqual(
      publicPage.trail?.crossings.map((crossing) => crossing.kind),
      ['across_open_ground', 'across_open_ground'],
    );
    assert.ok(publicPage.trail?.crossings.every(
      (crossing) => crossing.connective === '' && crossing.citation === null,
    ));
    const publicGraph = await fetch(
      `http://localhost:${PREVIEW_PORT}/graph/${encodeURIComponent(argument)}?depth=2`,
    ).then((response) => response.json()) as { nodes: { id: string }[] };
    assert.deepEqual(
      new Set(publicGraph.nodes.map((node) => node.id)),
      new Set([argument, first, last]),
    );
    assert.ok(!publicGraph.nodes.some((node) => node.id === hidden));
  });
});
