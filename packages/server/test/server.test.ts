// Pruebas del servidor contra HTTP real, no contra el manejador en aislamiento.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { listen } from '../src/server.ts';

let base: string;
let running: ReturnType<typeof listen>;
let renderedPdfUrl: string | null = null;
let renderedPaperHtml: string | null = null;

const PORT = 4271;
const OWNER = 'participant:herbert';

before(() => {
  running = listen({
    port: PORT,
    databasePath: ':memory:',
    owner: { id: OWNER, name: 'Dueña' },
    speech: {
      speak: async (text) => ({ bytes: Buffer.from(`voz:${text}`), mediaType: 'audio/wav', cached: false }),
      close: () => undefined,
    },
    transcribe: async () => ({ text: 'Una banda tiene integrantes que son personas' }),
    pdfRenderer: async (url) => {
      renderedPdfUrl = url;
      renderedPaperHtml = await fetch(url).then((response) => response.text());
      return { pdf: Buffer.from('%PDF-1.4\n% prueba') };
    },
  });
  base = `http://localhost:${PORT}`;
});

after(async () => {
  await running.close();
});

let counter = 0;
async function post(body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const response = await fetch(`${base}/operations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

async function postBatch(body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const response = await fetch(`${base}/operations/batch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

async function write(change: unknown, origin?: string): Promise<string> {
  counter += 1;
  const { status, json } = await post({
    originId: origin ?? `http:${counter}`,
    participant: OWNER,
    channel: 'typed_text',
    change,
  });
  assert.equal(status, 201, `esperaba 201, fue ${status}: ${JSON.stringify(json)}`);
  return json['subjectId'] as string;
}

async function get(path: string): Promise<unknown> {
  const response = await fetch(`${base}${path}`);
  return response.json();
}

describe('mapas de Google pegados', () => {
  it('redirige una dirección completa al visor sin clave sólo cuando el corpus lo autorizó', async () => {
    const governing = await write({
      kind: 'create_page',
      stableId: 'page:test-embeddings-governing',
      title: 'VERA: Incrustaciones',
      visibility: 'private',
    });
    await write({ kind: 'set_property', page: governing, propertyKey: 'special-kind', propertyValue: 'embeddings' });
    const google = await write({
      kind: 'create_block',
      stableId: 'block:test-embeddings-google',
      page: governing,
      parent: null,
      position: 0,
      content: 'Google Maps',
    });
    await write({ kind: 'set_property', block: google, propertyKey: 'servidor', propertyValue: 'google.com' });

    const source = 'https://www.google.com/maps/place/x/@-32.9696873,-71.3848611,14z/data=!3m1!1e3';
    const response = await fetch(`${base}/embeds/google-map?url=${encodeURIComponent(source)}`, {
      redirect: 'manual',
    });
    assert.equal(response.status, 302);
    const destination = new URL(response.headers.get('location') ?? '');
    assert.equal(destination.origin + destination.pathname, 'https://www.google.com/maps');
    assert.equal(destination.searchParams.get('q'), '-32.9696873,-71.3848611');
    assert.equal(destination.searchParams.get('output'), 'embed');
    assert.equal(destination.searchParams.has('key'), false);
  });
});

describe('fuentes remotas de un cuaderno', () => {
  const ask = async (url: unknown): Promise<{ status: number; error: string }> => {
    const response = await fetch(`${base}/sources/fetch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    return { status: response.status, error: ((await response.json()) as { error?: string }).error ?? '' };
  };

  it('no trae nada de un servidor que el corpus no autorizó como fuente de datos', async () => {
    assert.equal((await ask('https://api.ejemplo.org/datos.json')).status, 403);
    // Estar autorizado para incrustarse no lo autoriza como fuente: son permisos distintos.
    const google = await ask('https://www.google.com/datos.json');
    assert.equal(google.status, 403);
    assert.match(google.error, /no autorizó a www\.google\.com como fuente de datos/);
  });

  it('sólo acepta direcciones https sin credenciales', async () => {
    assert.equal((await ask('http://api.ejemplo.org/datos.json')).status, 400);
    assert.equal((await ask('https://alguien:clave@api.ejemplo.org/datos.json')).status, 400);
    assert.equal((await ask('file:///etc/passwd')).status, 400);
    assert.equal((await ask(undefined)).status, 400);
  });

  it('un servidor autorizado que apunta a la red interna tampoco se alcanza', async () => {
    const host = await write({
      kind: 'create_block',
      stableId: 'block:test-data-host-internal',
      page: 'page:test-embeddings-governing',
      parent: null,
      position: 1,
      content: 'datos.internal',
    });
    await write({ kind: 'set_property', block: host, propertyKey: 'fuente de datos', propertyValue: 'datos.internal' });
    const inside = await ask('https://datos.internal/secreto.json');
    assert.equal(inside.status, 502);
    assert.notEqual(inside.error, '');
  });
});

describe('lectura local', () => {
  it('sirve el audio derivado sin convertirlo en contenido del grafo', async () => {
    const before = await get('/health') as { operations: number };
    const response = await fetch(`${base}/speech`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Una memoria continua.' }),
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'audio/wav');
    assert.equal(await response.text(), 'voz:Una memoria continua.');
    const after = await get('/health') as { operations: number };
    assert.equal(after.operations, before.operations);
  });

  it('rechaza fragmentos que exceden la unidad gobernada', async () => {
    const response = await fetch(`${base}/speech`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'x'.repeat(301) }),
    });
    assert.equal(response.status, 422);
  });
});

describe('equivalencias canónicas de páginas', () => {
  it('conserva ambas superficies, permite abrir el equivalente y comprime su grado en el mapa', async () => {
    const source = await write({
      kind: 'create_page', stableId: 'page:test-redirect-source',
      title: 'Origen de redirección', visibility: 'private',
    });
    const bridge = await write({
      kind: 'create_page', stableId: 'page:test-redirect-bridge',
      title: 'Sigla histórica', visibility: 'private',
    });
    const canonical = await write({
      kind: 'create_page', stableId: 'page:test-redirect-canonical',
      title: 'Nombre canónico completo', visibility: 'private',
    });
    const alternative = await write({
      kind: 'create_page', stableId: 'page:test-redirect-alternative',
      title: 'Otra expresión', visibility: 'private',
    });
    await write({
      kind: 'create_block', stableId: 'block:test-redirect-link',
      page: source, parent: null, position: 0, content: 'ver [[Sigla histórica]]',
    });
    // La interfaz crea primero el nombre de la propiedad y pide el destino en
    // el gesto siguiente. Ese estado vacío todavía no es una redirección.
    await write({
      kind: 'set_property', page: bridge,
      propertyKey: 'es lo mismo que', propertyValue: '',
    });
    const unfinished = await get(`/pages/${encodeURIComponent(bridge)}?stage=readable`) as {
      id: string; redirection: null;
    };
    assert.equal(unfinished.id, bridge);
    assert.equal(unfinished.redirection, null);
    await write({
      kind: 'set_property', page: bridge,
      propertyKey: 'es lo mismo que', propertyValue: 'Nombre canónico completo, Otra expresión',
    });

    // Reconocer el destino es parte de la escritura mínima: la lista llega con
    // la página legible y no depende de un repintado posterior de la PWA.
    const editable = await get(`/pages/${encodeURIComponent(bridge)}?stage=readable`) as {
      domains: Record<string, { value: string; uses: number; declared?: boolean }[]>;
    };
    const equivalentTitles = editable.domains['es lo mismo que'] ?? [];
    assert.equal(equivalentTitles.some((one) => one.value === 'Nombre canónico completo'), true);
    assert.equal(equivalentTitles.some((one) => one.value === 'Otra expresión'), true);
    assert.equal(equivalentTitles.some((one) => one.value === 'Sigla histórica'), false);
    assert.equal(equivalentTitles.every((one) => one.declared !== true), true);

    const raw = await get(`/pages/${encodeURIComponent(bridge)}?stage=readable`) as {
      id: string; redirection: { followed: boolean; from: { id: string }; target: { id: string } };
    };
    assert.equal(raw.id, bridge);
    assert.deepEqual(raw.redirection, {
      followed: false,
      from: { id: bridge, title: 'Sigla histórica' },
      target: { id: canonical, title: 'Nombre canónico completo' },
      equivalents: [
        { id: canonical, title: 'Nombre canónico completo' },
        { id: alternative, title: 'Otra expresión' },
      ],
      chain: [
        { id: bridge, title: 'Sigla histórica' },
        { id: canonical, title: 'Nombre canónico completo' },
      ],
    });

    const followed = await get(`/pages/${encodeURIComponent(bridge)}?stage=readable&redirect=yes`) as {
      id: string; redirection: { followed: boolean; from: { id: string }; target: { id: string } };
    };
    assert.equal(followed.id, canonical);
    assert.deepEqual(followed.redirection, {
      followed: true,
      from: { id: bridge, title: 'Sigla histórica' },
      target: { id: canonical, title: 'Nombre canónico completo' },
      equivalents: [
        { id: canonical, title: 'Nombre canónico completo' },
        { id: alternative, title: 'Otra expresión' },
      ],
      chain: [
        { id: bridge, title: 'Sigla histórica' },
        { id: canonical, title: 'Nombre canónico completo' },
      ],
    });

    const fromAlternative = await get(`/pages/${encodeURIComponent(alternative)}?stage=readable`) as {
      id: string; redirection: { equivalents: { id: string }[] };
    };
    assert.equal(fromAlternative.id, alternative);
    assert.deepEqual(
      new Set(fromAlternative.redirection.equivalents.map((one) => one.id)),
      new Set([bridge, canonical]),
    );

    const map = await get(`/graph/${encodeURIComponent(source)}?depth=1`) as {
      nodes: { id: string; distance: number }[];
      links: { source: string; target: string }[];
    };
    assert.equal(map.nodes.some((node) => node.id === bridge), false);
    assert.equal(map.nodes.find((node) => node.id === canonical)?.distance, 1);
    assert.ok(map.links.some((link) => link.source === source && link.target === canonical));
  });
});

describe('papel y PDF respetan el plegado de la página', () => {
  it('conserva el bloque cerrado, omite su rama y fotografía ese estado para el compositor', async () => {
    const page = await write({
      kind: 'create_page', stableId: 'page:test-paper-folded',
      title: 'Papel plegado', visibility: 'private',
    });
    const root = await write({
      kind: 'create_block', stableId: 'block:test-paper-folded-root',
      page, parent: null, position: 0, content: 'Resumen visible',
    });
    await write({
      kind: 'create_block', stableId: 'block:test-paper-folded-child',
      page, parent: root, position: 0, content: 'Detalle que no viaja',
    });
    const folded = await fetch(`${base}/folds`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ block: root, folded: true }),
    });
    assert.equal(folded.status, 200, await folded.text());

    const paper = await fetch(`${base}/pages/${encodeURIComponent(page)}/paper`);
    assert.equal(paper.status, 200, await paper.clone().text());
    const html = await paper.text();
    assert.match(html, /Resumen visible/);
    assert.doesNotMatch(html, /Detalle que no viaja/);

    renderedPdfUrl = null;
    renderedPaperHtml = null;
    const pdf = await fetch(`${base}/pages/${encodeURIComponent(page)}/pdf`);
    assert.equal(pdf.status, 200, await pdf.clone().text());
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.ok(renderedPdfUrl !== null);
    const source = new URL(renderedPdfUrl);
    assert.ok(source.searchParams.get('fold-snapshot'));
    assert.match(renderedPaperHtml ?? '', /Resumen visible/);
    assert.doesNotMatch(renderedPaperHtml ?? '', /Detalle que no viaja/);
  });
});

describe('recibo de contexto para agentes externos', () => {
  it('resuelve título, conserva la identidad efectiva y declara el presupuesto', async () => {
    const page = await write({
      kind: 'create_page', stableId: 'page:test-context', title: 'Contexto verificable', visibility: 'private',
    });
    const block = await write({
      kind: 'create_block', stableId: 'block:test-context', page, parent: null, position: 0,
      content: 'Una evidencia con revisión y procedencia.',
    });
    const response = await fetch(`${base}/context`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-vera-client': 'server-context-test' },
      body: JSON.stringify({
        page: 'Contexto verificable', request: '¿Cuál es la evidencia?', focus: block,
        budgetCharacters: 8000, neighbourDepth: 0, searchLimit: 0,
        allowedRelations: ['respalda', 'respalda', '', 3], maxDegree: 7,
      }),
    });
    assert.equal(response.status, 200, await response.clone().text());
    const receipt = await response.json() as {
      version: number; participant: string; within: string[]; page: { id: string };
      focus: { id: string } | null; used: { characters: number };
      selection: {
        budgetCharacters: number; usedCharacters: number;
        allowedRelations: string[]; maxDegree: number;
      };
      items: Array<{ id: string; revision: string | null; authoredBy: string | null }>;
    };
    assert.equal(receipt.version, 6);
    assert.equal(receipt.participant, OWNER);
    assert.deepEqual(receipt.within, [page]);
    assert.equal(receipt.page.id, page);
    assert.equal(receipt.focus?.id, block);
    assert.equal(receipt.selection.budgetCharacters, 8000);
    assert.deepEqual(receipt.selection.allowedRelations, ['respalda']);
    assert.equal(receipt.selection.maxDegree, 7);
    assert.equal(receipt.used.characters, receipt.selection.usedCharacters);
    assert.ok(receipt.items.every((item) => item.revision !== null && item.authoredBy !== null));
  });

  it('no acepta un foco ajeno a la página', async () => {
    const other = await write({
      kind: 'create_page', stableId: 'page:test-context-other', title: 'Otro contexto', visibility: 'private',
    });
    const foreign = await write({
      kind: 'create_block', stableId: 'block:test-context-other', page: other, parent: null, position: 0,
      content: 'Una evidencia de otra página.',
    });
    const response = await fetch(`${base}/context`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        page: 'Contexto verificable', request: '¿Qué dice?', focus: foreign,
      }),
    });
    assert.equal(response.status, 404);
  });

  it('lee el corpus as of sequence y no introduce revisiones futuras', async () => {
    const page = await write({
      kind: 'create_page', stableId: 'page:test-context-temporal', title: 'Contexto temporal', visibility: 'private',
    });
    const block = await write({
      kind: 'create_block', stableId: 'block:test-context-temporal', page, parent: null, position: 0,
      content: 'estado:: propuesto',
    });
    const anchor = (await get('/health') as { lastSequence: number }).lastSequence;
    await write({ kind: 'edit_block', block, content: 'estado:: aprobado' });
    const current = (await get('/health') as { lastSequence: number }).lastSequence;

    const response = await fetch(`${base}/context`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        page, focus: block, request: '¿Qué se sabía entonces?', asOfSequence: anchor,
        budgetCharacters: 8000, neighbourDepth: 0, searchLimit: 0,
      }),
    });
    assert.equal(response.status, 200, await response.clone().text());
    const receipt = await response.json() as {
      blocks: Array<{ content: string }>;
      temporal: { mode: string; effectiveSequence: number; currentSequence: number; history: unknown[] };
    };
    assert.equal(receipt.temporal.mode, 'as_of_sequence');
    assert.equal(receipt.temporal.effectiveSequence, anchor);
    assert.equal(receipt.temporal.currentSequence, current);
    assert.equal(receipt.blocks[0]?.content, 'estado:: propuesto');
    assert.equal(JSON.stringify(receipt).includes('estado:: aprobado'), false);

    const future = await fetch(`${base}/context`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ page, request: 'futuro', asOfSequence: current + 1 }),
    });
    assert.equal(future.status, 422);
  });

  it('reanuda con cursor opaco y lo invalida legiblemente cuando cambia la fuente', async () => {
    const page = await write({
      kind: 'create_page', stableId: 'page:test-context-pages', title: 'Contexto por tramos', visibility: 'private',
    });
    for (let index = 0; index < 6; index += 1) await write({
      kind: 'create_block', stableId: `block:test-context-pages:${index}`, page, parent: null, position: index,
      content: `Unidad completa ${index} ` + String(index).repeat(1_800),
    });
    const request = {
      page, request: 'Lee todas las unidades.', budgetCharacters: 4_000,
      neighbourDepth: 0, searchLimit: 0,
    };
    const firstResponse = await fetch(`${base}/context`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request),
    });
    assert.equal(firstResponse.status, 200);
    const first = await firstResponse.json() as {
      items: Array<{ id: string }>; continuation: { cursor: string; anchor: { sequence: number } } | null;
    };
    assert.ok(first.continuation?.cursor);
    const secondResponse = await fetch(`${base}/context`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...request, cursor: first.continuation?.cursor }),
    });
    assert.equal(secondResponse.status, 200);
    const second = await secondResponse.json() as { items: Array<{ id: string }> };
    assert.deepEqual(
      first.items.map((item) => item.id).filter((id) => second.items.some((item) => item.id === id)),
      [],
    );

    await write({
      kind: 'create_block', stableId: 'block:test-context-pages:new', page, parent: null, position: 6,
      content: 'La fuente avanzó.',
    });
    const staleResponse = await fetch(`${base}/context`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...request, cursor: first.continuation?.cursor }),
    });
    assert.equal(staleResponse.status, 409);
    assert.deepEqual(await staleResponse.json(), {
      error: 'stale_context_cursor',
      reason: `el contexto cambió desde la secuencia ${first.continuation?.anchor.sequence}; solicita un recibo nuevo`,
    });
  });
});

describe('ontología rectora de relaciones', () => {
  it('lee tipos estructurados desde VERA: Relaciones sin exigir restricciones', async () => {
    const page = await write({
      kind: 'create_page',
      stableId: 'page:test-relations-governing',
      title: 'VERA: Relaciones',
      visibility: 'private',
    });
    await write({ kind: 'set_property', page, propertyKey: 'special-kind', propertyValue: 'relations' });
    const block = await write({
      kind: 'create_block',
      stableId: 'block:test-relation-contradice',
      page,
      parent: null,
      position: 0,
      content: 'contradice',
    });
    await write({ kind: 'set_property', block, propertyKey: 'inversa', propertyValue: 'es contradicha por' });
    await write({ kind: 'set_property', block, propertyKey: 'dominio', propertyValue: 'Afirmación, Publicación' });
    await write({ kind: 'set_property', block, propertyKey: 'estado', propertyValue: 'aprobada' });
    const starter = await write({
      kind: 'create_block',
      stableId: 'block:test-relation-profundiza',
      page,
      parent: null,
      position: 1,
      content: 'profundiza',
    });
    await write({ kind: 'set_property', block: starter, propertyKey: 'inversa', propertyValue: 'es profundizada por' });

    const ontology = await get('/ontology') as {
      relations: { name: string; inverse: string; domain: string[]; range: string[] }[];
    };
    const contradice = ontology.relations.find((relation) => relation.name === 'contradice');
    assert.deepEqual(contradice, {
      block,
      name: 'contradice',
      labels: {},
      labelKeys: {},
      inverse: 'es contradicha por',
      domain: ['Afirmación', 'Publicación'],
      range: [],
      symmetric: null,
      transitive: null,
      status: 'aprobada',
      role: null,
      function: 'descriptiva',
      scope: 'directo',
      inheritedThrough: null,
      verifiedBy: null,
      says: null,
      external: [],
    });
  });
});

describe('dominios declarados de propiedades', () => {
  it('ofrece el vocabulario gobernado antes de que todas sus palabras tengan uso', async () => {
    const ontology = await write({
      kind: 'create_page',
      stableId: 'page:test-properties-governing',
      title: 'VERA: Propiedades',
      visibility: 'private',
    });
    await write({ kind: 'set_property', page: ontology, propertyKey: 'special-kind', propertyValue: 'properties' });
    const declaration = await write({
      kind: 'create_block',
      stableId: 'block:test-epistemic-role-property',
      page: ontology,
      parent: null,
      position: 0,
      content: 'rol epistémico',
    });
    await write({ kind: 'set_property', block: declaration, propertyKey: 'campo', propertyValue: 'una de' });
    await write({
      kind: 'set_property',
      block: declaration,
      propertyKey: 'valores',
      propertyValue: 'fuente, testimonio, análisis, síntesis, pregunta, afirmación',
    });

    const page = await write({ kind: 'create_page', title: 'Con un papel', visibility: 'private' });
    await write({ kind: 'set_property', page, propertyKey: 'rol epistémico', propertyValue: 'análisis' });

    const detail = (await get(`/pages/${encodeURIComponent(page)}`)) as {
      domains: Record<string, { value: string; uses: number; declared?: boolean }[]>;
    };
    assert.deepEqual(detail.domains['rol epistémico'], [
      { value: 'fuente', uses: 0, declared: true },
      { value: 'testimonio', uses: 0, declared: true },
      { value: 'análisis', uses: 1, declared: true },
      { value: 'síntesis', uses: 0, declared: true },
      { value: 'pregunta', uses: 0, declared: true },
      { value: 'afirmación', uses: 0, declared: true },
    ]);
  });

  it('reconcilia un rótulo lingüístico con la identidad declarada', async () => {
    const declaration = await write({
      kind: 'create_block',
      stableId: 'block:test-multilingual-author',
      page: 'page:test-properties-governing',
      parent: null,
      position: 8,
      content: 'autor',
    });
    await write({ kind: 'set_property', block: declaration, propertyKey: 'rótulo es', propertyValue: 'autor' });
    await write({ kind: 'set_property', block: declaration, propertyKey: 'label en', propertyValue: 'author' });
    await write({ kind: 'set_property', block: declaration, propertyKey: 'campo', propertyValue: 'una de' });
    await write({ kind: 'set_property', block: declaration, propertyKey: 'valores', propertyValue: 'Herbert, Ward' });
    const page = await write({ kind: 'create_page', title: 'A multilingual reference', visibility: 'private' });
    await write({ kind: 'set_property', page, propertyKey: 'author', propertyValue: 'Herbert' });

    const ontology = await get('/ontology') as {
      properties: { name: string; uses: number }[];
      undeclared: { key: string; uses: number }[];
    };
    assert.equal(ontology.properties.find((one) => one.name === 'autor')?.uses, 1);
    assert.equal(ontology.undeclared.some((one) => one.key === 'author'), false);

    const detail = await get(`/pages/${encodeURIComponent(page)}`) as {
      domains: Record<string, { value: string; uses: number; declared?: boolean }[]>;
    };
    assert.deepEqual(detail.domains['author'], [
      { value: 'Herbert', uses: 1, declared: true },
      { value: 'Ward', uses: 0, declared: true },
    ]);
  });

  it('previsualiza y aplica un renombrado por identidad sin tocar la prosa', async () => {
    const objectsPage = await write({
      kind: 'create_page',
      stableId: 'page:test-kind-objects',
      title: 'VERA: Objetos',
      visibility: 'private',
    });
    await write({ kind: 'set_property', page: objectsPage, propertyKey: 'special-kind', propertyValue: 'objects' });
    const declaration = await write({
      kind: 'create_block',
      stableId: 'block:test-property-start-year',
      page: 'page:test-properties-governing',
      parent: null,
      position: 9,
      content: 'año de partida — una clave migrable',
    });
    await write({ kind: 'set_property', block: declaration, propertyKey: 'campo', propertyValue: 'fecha' });
    const object = await write({
      kind: 'create_block',
      stableId: 'block:test-object-with-start-year',
      page: 'page:test-kind-objects',
      parent: null,
      position: 9,
      content: 'Iniciativa',
    });
    await write({
      kind: 'set_property', block: object,
      propertyKey: 'propiedades', propertyValue: 'año de partida, responsable',
    });
    const page = await write({ kind: 'create_page', title: 'Iniciativa migrable', visibility: 'private' });
    await write({ kind: 'set_property', page, propertyKey: 'año de partida', propertyValue: '2026' });
    await write({
      kind: 'create_block', page, parent: null, position: 0,
      content: 'El año de partida se discute aquí y esta frase no se reescribe.',
    });

    const impact = await get(
      `/ontology/properties/${encodeURIComponent(declaration)}/rename?to=${encodeURIComponent('fecha de inicio')}&language=es`,
    ) as {
      from: string;
      to: string;
      assignments: { pages: number; blocks: number };
      templates: number;
      conflicts: unknown[];
      changes: unknown[];
      ifRevisions: Record<string, string>;
    };
    assert.equal(impact.from, 'año de partida');
    assert.equal(impact.to, 'fecha de inicio');
    assert.deepEqual(impact.assignments, { pages: 1, blocks: 0 });
    assert.equal(impact.templates, 1);
    assert.deepEqual(impact.conflicts, []);

    const applied = await postBatch({
      originId: 'rename-property-start-year',
      participant: OWNER,
      changes: impact.changes,
      ifRevisions: impact.ifRevisions,
    });
    assert.equal(applied.status, 201, JSON.stringify(applied.json));

    const detail = await get(`/pages/${encodeURIComponent(page)}`) as {
      properties: { key: string; value: string }[];
      blocks: { content: string }[];
    };
    assert.equal(detail.properties.some((one) => one.key === 'año de partida'), false);
    assert.equal(detail.properties.find((one) => one.key === 'fecha de inicio')?.value, '2026');
    assert.equal(detail.blocks.some((one) => one.content.includes('El año de partida')), true);

    const ontology = await get('/ontology') as {
      properties: { block: string; name: string; labels: Record<string, string> }[];
      objects: { block: string; properties: string[] }[];
    };
    const renamed = ontology.properties.find((one) => one.block === declaration);
    assert.equal(renamed?.name, 'fecha de inicio');
    assert.deepEqual(renamed?.labels, { es: 'fecha de inicio' });
    assert.deepEqual(
      ontology.objects.find((one) => one.block === object)?.properties,
      ['fecha de inicio', 'responsable'],
    );
  });

  it('toma todos los tipos de Objetos y colapsa sus variantes de caja', async () => {
    const kind = await write({
      kind: 'create_block',
      stableId: 'block:test-kind-property',
      page: 'page:test-properties-governing',
      parent: null,
      position: 0,
      content: 'tipo',
    });
    await write({ kind: 'set_property', block: kind, propertyKey: 'campo', propertyValue: 'una de' });
    await write({ kind: 'set_property', block: kind, propertyKey: 'papel', propertyValue: 'kind' });

    const objects = 'page:test-kind-objects';
    for (const [position, name] of ['Nota', 'Persona', 'Proyecto', 'Argumento'].entries()) {
      const declaration = await write({
        kind: 'create_block',
        stableId: `block:test-kind-${name.toLowerCase()}`,
        page: objects,
        parent: null,
        position,
        content: name,
      });
      await write({ kind: 'set_property', block: declaration, propertyKey: 'qué', propertyValue: name });
      if (name === 'Argumento') {
        await write({ kind: 'set_property', block: declaration, propertyKey: 'forma', propertyValue: 'composición' });
        await write({ kind: 'set_property', block: declaration, propertyKey: 'ordenada', propertyValue: 'sí' });
        await write({ kind: 'set_property', block: declaration, propertyKey: 'etapa', propertyValue: 'madurez argumental' });
      }
    }

    const page = await write({ kind: 'create_page', title: 'Una nota', visibility: 'private' });
    await write({ kind: 'set_property', page, propertyKey: 'tipo', propertyValue: 'Nota' });
    const another = await write({ kind: 'create_page', title: 'Otra nota', visibility: 'private' });
    await write({ kind: 'set_property', page: another, propertyKey: 'tipo', propertyValue: 'nota' });

    const detail = (await get(`/pages/${encodeURIComponent(page)}`)) as {
      domains: Record<string, { value: string; uses: number; declared?: boolean }[]>;
    };
    assert.deepEqual(detail.domains['tipo']?.filter((one) => ['Nota', 'Persona', 'Proyecto'].includes(one.value)), [
      { value: 'Nota', uses: 2, declared: true },
      { value: 'Persona', uses: 0, declared: true },
      { value: 'Proyecto', uses: 0, declared: true },
    ]);
  });

  it('resuelve una propiedad referencial por rango sin reescribir su valor', async () => {
    const author = 'block:test-multilingual-author';
    await write({ kind: 'set_property', block: author, propertyKey: 'campo', propertyValue: 'enlace' });
    await write({ kind: 'set_property', block: author, propertyKey: 'varios', propertyValue: 'sí' });
    await write({ kind: 'set_property', block: author, propertyKey: 'rango', propertyValue: 'Persona' });

    const ivana = await write({ kind: 'create_page', title: 'Ivana de prueba', visibility: 'private' });
    await write({ kind: 'set_property', page: ivana, propertyKey: 'tipo', propertyValue: 'Persona' });
    const project = await write({ kind: 'create_page', title: 'Proyecto que no es persona', visibility: 'private' });
    await write({ kind: 'set_property', page: project, propertyKey: 'tipo', propertyValue: 'Proyecto' });
    const method = await write({ kind: 'create_page', title: 'METHOD de prueba', visibility: 'private' });
    const portable = 'Ivana de prueba, Proyecto que no es persona, Persona aún no escrita';
    await write({ kind: 'set_property', page: method, propertyKey: 'autor', propertyValue: portable });

    const detail = await get(`/pages/${encodeURIComponent(method)}`) as {
      properties: { key: string; value: string; definition?: { field: string; range: string[] } }[];
      domains: Record<string, { value: string; uses: number; declared?: boolean }[]>;
      propertyReferences: {
        targetTitle: string; targetPage: string | null; expectedTypes: string[];
        actualTypes: string[]; status: string;
      }[];
    };
    const written = detail.properties.find((one) => one.key === 'autor');
    assert.equal(written?.value, portable);
    assert.deepEqual(written?.definition, {
      block: author, field: 'enlace', input: null, many: true, range: ['Persona'], values: ['Herbert', 'Ward'],
    });
    assert.deepEqual(detail.propertyReferences, [
      {
        property: 'autor', definition: author, targetTitle: 'Ivana de prueba', targetPage: ivana,
        expectedTypes: ['Persona'], actualTypes: ['Persona'], status: 'resolved',
      },
      {
        property: 'autor', definition: author, targetTitle: 'Proyecto que no es persona', targetPage: project,
        expectedTypes: ['Persona'], actualTypes: ['Proyecto'], status: 'incompatible',
      },
      {
        property: 'autor', definition: author, targetTitle: 'Persona aún no escrita', targetPage: null,
        expectedTypes: ['Persona'], actualTypes: [], status: 'unresolved',
      },
    ]);
    assert.equal(detail.domains.autor?.some((one) => one.value === 'Ivana de prueba' && one.declared), true);

    const map = await get(`/graph/${encodeURIComponent(method)}?depth=1`) as {
      nodes: { id: string }[];
      links: { source: string; target: string; kind?: string; label?: string }[];
    };
    assert.equal(map.nodes.some((one) => one.id === ivana), true);
    assert.equal(map.links.some((one) =>
      one.source === method && one.target === ivana &&
      one.kind === 'property-reference' && one.label === 'autor'), true);
  });

  it('proyecta un mismo diagnóstico portable para los campos escalares', async () => {
    const properties = 'page:test-properties-governing';
    const date = await write({
      kind: 'create_block', stableId: 'block:test-date-property', page: properties,
      parent: null, position: 3, content: 'fecha de prueba',
    });
    await write({ kind: 'set_property', block: date, propertyKey: 'campo', propertyValue: 'fecha' });
    const location = await write({
      kind: 'create_block', stableId: 'block:test-geo-property', page: properties,
      parent: null, position: 4, content: 'coordenadas de prueba',
    });
    await write({
      kind: 'set_property', block: location, propertyKey: 'campo', propertyValue: 'posición geográfica',
    });

    const page = await write({ kind: 'create_page', title: 'Campos habitables', visibility: 'private' });
    await write({ kind: 'set_property', page, propertyKey: 'fecha de prueba', propertyValue: '15/11/2026' });
    await write({
      kind: 'set_property', page, propertyKey: 'coordenadas de prueba',
      propertyValue: 'geo:-33.0472,-71.6127',
    });

    const detail = await get(`/pages/${encodeURIComponent(page)}`) as {
      properties: Array<{
        key: string; valueState?: string; canonicalValue?: string | null; valueProblem?: string | null;
        definition?: { field: string | null; values: string[] };
      }>;
    };
    assert.deepEqual(
      detail.properties.find((one) => one.key === 'fecha de prueba'),
      {
        key: 'fecha de prueba', value: '15/11/2026', valueState: 'invalid', canonicalValue: null,
        valueProblem: 'se esperaba una fecha AAAA, AAAA-MM o AAAA-MM-DD',
        definition: { block: date, field: 'fecha', input: null, many: false, range: [], values: [] },
      },
    );
    assert.deepEqual(
      detail.properties.find((one) => one.key === 'coordenadas de prueba'),
      {
        key: 'coordenadas de prueba', value: 'geo:-33.0472,-71.6127', valueState: 'valid',
        canonicalValue: 'geo:-33.0472,-71.6127', valueProblem: null,
        definition: { block: location, field: 'posición geográfica', input: null, many: false, range: [], values: [] },
      },
    );
  });

  it('separa el impacto real del ejemplo hipotético sin escribir', async () => {
    const object = await write({
      kind: 'create_block', stableId: 'block:test-impact-project-object',
      page: 'page:test-kind-objects', parent: null, position: 20, content: 'Proyecto de impacto',
    });
    await write({
      kind: 'set_property', block: object,
      propertyKey: 'propiedades', propertyValue: 'fecha de término',
    });
    const property = await write({
      kind: 'create_block', stableId: 'block:test-impact-end-date',
      page: 'page:test-properties-governing', parent: null, position: 20, content: 'fecha de término',
    });
    await write({ kind: 'set_property', block: property, propertyKey: 'campo', propertyValue: 'fecha' });
    const valid = await write({ kind: 'create_page', title: 'Proyecto conforme', visibility: 'private' });
    await write({ kind: 'set_property', page: valid, propertyKey: 'tipo', propertyValue: 'Proyecto de impacto' });
    await write({ kind: 'set_property', page: valid, propertyKey: 'fecha de término', propertyValue: '2026-12-05' });
    const invalid = await write({ kind: 'create_page', title: 'Proyecto incompatible', visibility: 'private' });
    await write({ kind: 'set_property', page: invalid, propertyKey: 'tipo', propertyValue: 'Proyecto de impacto' });
    await write({ kind: 'set_property', page: invalid, propertyKey: 'fecha de término', propertyValue: 'mañana' });
    const missing = await write({ kind: 'create_page', title: 'Proyecto incompleto', visibility: 'private' });
    await write({ kind: 'set_property', page: missing, propertyKey: 'tipo', propertyValue: 'Proyecto de impacto' });

    const before = await get('/health') as { operations: number };
    const query = new URLSearchParams({
      object: 'Proyecto de impacto', property: 'fecha de término', many: 'false',
      targetKind: 'field', target: 'fecha',
    });
    const impact = await get(`/ontology/axiom-impact?${query}`) as {
      observedSequence: number;
      total: number;
      counts: { conforming: number; missing: number; incompatible: number };
      pages: { id: string; state: string; says: string }[];
      truncated: boolean;
    };
    const after = await get('/health') as { operations: number };
    assert.equal(impact.total, 3);
    assert.deepEqual(impact.counts, { conforming: 1, missing: 1, incompatible: 1 });
    assert.equal(impact.pages.find((one) => one.id === valid)?.state, 'conforming');
    assert.match(impact.pages.find((one) => one.id === invalid)?.says ?? '', /fecha AAAA/);
    assert.equal(impact.pages.find((one) => one.id === missing)?.state, 'missing');
    assert.equal(impact.truncated, false);
    assert.equal(after.operations, before.operations);
    assert.ok(impact.observedSequence > 0);
  });

  it('contrasta una relación y su inversa contra usos reales sin escribir', async () => {
    for (const [position, name] of ['Banda de impacto', 'Persona de impacto'].entries()) {
      await write({
        kind: 'create_block', stableId: `block:test-relation-impact-${position}`,
        page: 'page:test-kind-objects', parent: null, position: 30 + position, content: name,
      });
    }
    const band = await write({ kind: 'create_page', title: 'Banda conforme', visibility: 'private' });
    await write({ kind: 'set_property', page: band, propertyKey: 'tipo', propertyValue: 'Banda de impacto' });
    const person = await write({ kind: 'create_page', title: 'Persona conforme', visibility: 'private' });
    await write({ kind: 'set_property', page: person, propertyKey: 'tipo', propertyValue: 'Persona de impacto' });
    const project = await write({ kind: 'create_page', title: 'Destino incompatible', visibility: 'private' });
    await write({ kind: 'set_property', page: project, propertyKey: 'tipo', propertyValue: 'Proyecto de impacto' });
    await write({
      kind: 'create_crossing', stableId: 'crossing:test-relation-impact-direct',
      fromPage: band, toPage: person, content: 'Integra la banda.', term: 'tiene integrante',
    });
    await write({
      kind: 'create_crossing', stableId: 'crossing:test-relation-impact-inverse',
      fromPage: person, toPage: band, content: 'Forma parte de la banda.', term: 'integra',
    });
    await write({
      kind: 'create_crossing', stableId: 'crossing:test-relation-impact-wrong-range',
      fromPage: band, toPage: project, content: 'Destino incorrecto.', term: 'tiene integrante',
    });

    const before = await get('/health') as { operations: number };
    const query = new URLSearchParams({
      name: 'tiene integrante', inverse: 'integra',
      domain: 'Banda de impacto', range: 'Persona de impacto',
    });
    const impact = await get(`/ontology/relation-impact?${query}`) as {
      observedSequence: number;
      total: number;
      counts: { conforming: number; incompatible: number; unresolved: number };
      uses: { id: string; state: string; says: string }[];
      truncated: boolean;
    };
    const after = await get('/health') as { operations: number };
    assert.equal(impact.total, 3);
    assert.deepEqual(impact.counts, { conforming: 2, incompatible: 1, unresolved: 0 });
    assert.equal(impact.uses.find((one) => one.id === 'crossing:test-relation-impact-direct')?.state, 'conforming');
    assert.equal(impact.uses.find((one) => one.id === 'crossing:test-relation-impact-inverse')?.state, 'conforming');
    assert.match(impact.uses.find((one) => one.id === 'crossing:test-relation-impact-wrong-range')?.says ?? '', /Banda de impacto.*Persona de impacto/);
    assert.equal(impact.truncated, false);
    assert.equal(after.operations, before.operations);
    assert.ok(impact.observedSequence > 0);
  });

  it('transcribe una intención axiomática sin guardar audio ni operación', async () => {
    const before = await get('/health') as { lastSequence: number };
    const response = await fetch(`${base}/ontology/axiom-dictation`, {
      method: 'POST',
      headers: { 'content-type': 'audio/webm' },
      body: Buffer.from('audio efímero'),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      text: 'Una banda tiene integrantes que son personas',
      persisted: false,
    });
    const after = await get('/health') as { lastSequence: number };
    assert.equal(after.lastSequence, before.lastSequence);

    const empty = await fetch(`${base}/ontology/axiom-dictation`, {
      method: 'POST', headers: { 'content-type': 'audio/webm' }, body: Buffer.alloc(0),
    });
    assert.equal(empty.status, 400);
  });

  it('ofrece el dominio de una propiedad constitutiva antes de que tenga valor', async () => {
    const maturity = await write({
      kind: 'create_block',
      stableId: 'block:test-argument-maturity',
      page: 'page:test-properties-governing',
      parent: null,
      position: 2,
      content: 'madurez argumental',
    });
    await write({ kind: 'set_property', block: maturity, propertyKey: 'campo', propertyValue: 'una de' });
    await write({
      kind: 'set_property', block: maturity, propertyKey: 'valores',
      propertyValue: 'contexto, estructura, composición, validación, argumento',
    });
    const argument = await write({
      kind: 'create_block',
      stableId: 'block:test-argument-object',
      page: 'page:test-kind-objects',
      parent: null,
      position: 3,
      content: 'Argumento',
    });
    await write({
      kind: 'set_property', block: argument, propertyKey: 'propiedades',
      propertyValue: 'madurez argumental',
    });

    const page = await write({ kind: 'create_page', title: 'Argumento naciente', visibility: 'private' });
    await write({ kind: 'set_property', page, propertyKey: 'tipo', propertyValue: 'Argumento' });

    const detail = (await get(`/pages/${encodeURIComponent(page)}`)) as {
      domains: Record<string, { value: string; uses: number; declared?: boolean }[]>;
    };
    assert.deepEqual(detail.domains['madurez argumental'], [
      { value: 'contexto', uses: 0, declared: true },
      { value: 'estructura', uses: 0, declared: true },
      { value: 'composición', uses: 0, declared: true },
      { value: 'validación', uses: 0, declared: true },
      { value: 'argumento', uses: 0, declared: true },
    ]);
  });
});

describe('modelos de procesamiento', () => {
  it('ofrece sólo identidades presentables y nunca rutas ni secretos', async () => {
    const result = await get('/processing/models') as {
      models: { id: string; name: string; provider: string; location: string; path?: string; key?: string }[];
    };
    assert.ok(Array.isArray(result.models));
    for (const model of result.models) {
      assert.match(model.id, /^(codex|local|openai):/);
      assert.ok(model.name.length > 0);
      assert.ok(['codex', 'local', 'openai', 'gemini'].includes(model.provider));
      assert.ok(['this_device', 'external'].includes(model.location));
      assert.equal(model.path, undefined);
      assert.equal(model.key, undefined);
    }
  });
});

describe('POST /operations', () => {
  it('aplica una operación válida y devuelve su secuencia', async () => {
    const { status, json } = await post({
      originId: 'op-uno',
      participant: OWNER,
      change: { kind: 'create_page', title: 'Amereida', visibility: 'private' },
    });
    assert.equal(status, 201);
    assert.equal(json['status'], 'applied');
    assert.equal(typeof json['sequence'], 'number');
  });

  it('devuelve duplicate al reenviar el mismo origin_id, sin aplicar dos veces', async () => {
    const change = { kind: 'create_page', title: 'Idempotente', visibility: 'private' };
    const first = await post({ originId: 'op-fijo', participant: OWNER, change });
    const second = await post({ originId: 'op-fijo', participant: OWNER, change });

    assert.equal(first.status, 201);
    assert.equal(second.status, 200);
    assert.equal(second.json['status'], 'duplicate');
    assert.equal(second.json['sequence'], first.json['sequence']);

    const pages = (await get('/pages')) as { title: string }[];
    assert.equal(pages.filter((p) => p.title === 'Idempotente').length, 1);
  });

  it('rechaza con 422 lo que el dominio no acepta', async () => {
    const { status, json } = await post({
      originId: 'op-sin-pagina',
      participant: OWNER,
      change: { kind: 'edit_block', block: 'no-existe', content: 'x' },
    });
    assert.equal(status, 422);
    assert.equal(json['status'], 'rejected');
  });

  it('rechaza con 400 un cuerpo malformado', async () => {
    assert.equal((await post({ participant: OWNER })).status, 400);
    assert.equal((await post({ originId: 'x', participant: OWNER })).status, 400);
    assert.equal(
      (await post({ originId: 'x', participant: OWNER, change: { kind: 'link_pages' } })).status,
      400,
      'link_pages ya no es parte del vocabulario',
    );
    assert.equal(
      (await post({
        originId: 'propiedad-malformada',
        participant: OWNER,
        change: { kind: 'set_property', page: 'page:algo', key: 'tipo', value: 'nota' },
      })).status,
      400,
      'una propiedad con nombres de campo ajenos se rechaza sin tumbar el servidor',
    );
    assert.equal(
      (await post({
        originId: 'movimiento-sin-bloque',
        change: { kind: 'move_block', page: 'page:algo', parent: null, position: 0 },
      })).status,
      400,
      'un move_block incompleto se rechaza antes de tocar la puerta de mutación',
    );
  });

  it('protege una página especial de borrado, recorrido y procesamiento', async () => {
    const page = await write({
      kind: 'create_page',
      title: 'VERA: Configuración protegida',
      visibility: 'private',
    });
    await write({
      kind: 'set_property',
      page,
      propertyKey: 'tipo',
      propertyValue: 'página especial',
    });

    const remove = await post({
      originId: 'special:remove',
      participant: OWNER,
      channel: 'typed_text',
      change: { kind: 'remove_page', page },
    });
    assert.equal(remove.status, 422);
    assert.match(String(remove.json['reason']), /no se puede eliminar/);

    const trail = await post({
      originId: 'special:trail',
      participant: OWNER,
      channel: 'typed_text',
      change: { kind: 'set_property', page, propertyKey: 'tipo', propertyValue: 'argumento' },
    });
    assert.equal(trail.status, 422);
    assert.match(String(trail.json['reason']), /no se puede leer como recorrido/);

    const processed = await fetch(`${base}/pages/${encodeURIComponent(page)}/process`, {
      method: 'POST',
    });
    assert.equal(processed.status, 422);
    assert.match(String(((await processed.json()) as { error: string }).error), /no se procesa/);
  });

  it('rechaza voz autenticada sin evidencia', async () => {
    const { status } = await post({
      originId: 'op-voz',
      participant: OWNER,
      channel: 'authenticated_voice',
      change: { kind: 'create_page', title: 'Dicha', visibility: 'private' },
    });
    assert.equal(status, 422);
  });

  it('acepta voz autenticada con evidencia', async () => {
    const { status } = await post({
      originId: 'op-voz-ok',
      participant: OWNER,
      channel: 'authenticated_voice',
      evidence: { reference: 'audio:sha256-abc', capturedAt: 1_754_000_000_000 },
      change: { kind: 'create_page', title: 'Dicha con prueba', visibility: 'private' },
    });
    assert.equal(status, 201);
  });

  // Antes esto llegaba al dominio y volvía 422 por falta de membresía. Ahora ni
  // llega: sin credencial sólo se escribe como el dueño, así que nombrar a otro
  // es un intento de suplantación y se rechaza en la frontera
  // (@invariant IdentityComesFromTheCredential). Que un desconocido no pueda
  // escribir sigue siendo cierto; lo que cambia es dónde se le dice que no.
  it('rechaza a quien dice ser otro participante', async () => {
    const { status, json } = await post({
      originId: 'op-ajeno',
      participant: 'participant:desconocido',
      change: { kind: 'create_page', title: 'Ajena', visibility: 'private' },
    });
    assert.equal(status, 403, JSON.stringify(json));
    assert.match(json['reason'] as string, /credencial/);
  });

  it('expone en el historial el linaje y su fuente causal', async () => {
    const page = await write({ kind: 'create_page', title: 'Linaje HTTP', visibility: 'private' });
    const response = await post({
      originId: 'http:lineage', participant: OWNER, channel: 'typed_text',
      lineage: { relation: 'direct', sourceKind: 'document', sourceReference: 'document:1' },
      change: { kind: 'create_block', page, parent: null, position: 0, content: 'Con fuente' },
    });
    assert.equal(response.status, 201, JSON.stringify(response.json));
    const history = await get(`/blocks/${encodeURIComponent(String(response.json['subjectId']))}/history`) as {
      states: Array<{ lineage: { relation: string; sourceKind: string; sourceReference: string } }>;
    };
    assert.deepEqual(history.states[0]?.lineage, {
      relation: 'direct', relatedParticipant: null, relatedName: null,
      sourceKind: 'document', sourceReference: 'document:1',
    });
  });

  it('agrupa operaciones atómicas en revisiones estables sin perder sus ids', async () => {
    const page = await write({ kind: 'create_page', title: 'Historia habitable', visibility: 'private' });
    const block = await write({ kind: 'create_block', page, parent: null, position: 0, content: 'Uno' });
    await write({ kind: 'edit_block', block, content: 'Uno y dos' });
    const history = await get(`/blocks/${encodeURIComponent(block)}/history`) as {
      revisions: Array<{ id: string; operationIds: string[]; sequences: number[] }>;
      states: Array<{ operationId: string; sequence: number }>;
    };
    assert.equal(history.revisions.length, 1);
    assert.match(history.revisions[0]?.id ?? '', /^revision:op:/);
    assert.deepEqual(history.revisions[0]?.operationIds, history.states.map((state) => state.operationId));
    assert.deepEqual(history.revisions[0]?.sequences, history.states.map((state) => state.sequence));
  });
});

describe('POST /operations/batch', () => {
  it('crea una página estructurada en una sola transacción y se reintenta entera', async () => {
    const body = {
      originId: 'batch:structured',
      participant: OWNER,
      changes: [
        { kind: 'create_page', stableId: 'page:batch-structured', title: 'Página por lote', visibility: 'private' },
        { kind: 'set_property', page: 'page:batch-structured', propertyKey: 'tipo', propertyValue: 'Nota' },
        { kind: 'create_block', stableId: 'block:batch-root', page: 'page:batch-structured', parent: null, position: 0, content: 'Raíz' },
        { kind: 'create_block', stableId: 'block:batch-child', page: 'page:batch-structured', parent: 'block:batch-root', position: 0, content: 'Hijo' },
      ],
    };
    const first = await postBatch(body);
    const second = await postBatch(body);
    assert.equal(first.status, 201, JSON.stringify(first.json));
    assert.equal(second.status, 200, JSON.stringify(second.json));
    assert.equal(first.json['status'], 'applied');
    assert.equal(second.json['status'], 'duplicate');
    assert.equal((first.json['operations'] as unknown[]).length, 4);
    const page = (await get('/pages/page%3Abatch-structured')) as { blocks: { stableId: string; parent: string | null }[] };
    assert.deepEqual(page.blocks.map((block) => [block.stableId, block.parent]), [
      ['block:batch-root', null],
      ['block:batch-child', 'block:batch-root'],
    ]);
  });

  it('conserva el canal propio de cada cambio del lote', async () => {
    const result = await postBatch({
      originId: 'batch:channels',
      participant: OWNER,
      changes: [
        { kind: 'create_page', stableId: 'page:batch-channels', title: 'Canales del lote', visibility: 'private' },
        { kind: 'set_property', page: 'page:batch-channels', propertyKey: 'tipo', propertyValue: 'preparación argumental' },
        { kind: 'create_block', stableId: 'block:batch-walked', page: 'page:batch-channels', parent: null, position: 0, content: '[[Amereida]]' },
        { kind: 'set_property', block: 'block:batch-walked', propertyKey: 'cruzado', propertyValue: 'se llegó desde el mapa' },
      ],
      channels: ['typed_text', 'typed_text', 'typed_text', 'walked'],
    });
    assert.equal(result.status, 201, JSON.stringify(result.json));
    const activity = await get('/activity') as { activity: { subjectId: string; channel: string }[] };
    const testimony = activity.activity.find((one) => one.subjectId === 'block:batch-walked');
    assert.equal(testimony?.channel, 'walked');
  });

  it('conserva una fuente de linaje distinta para cada cambio del lote', async () => {
    const result = await postBatch({
      originId: 'batch:lineage', participant: OWNER,
      changes: [
        { kind: 'create_page', stableId: 'page:batch-lineage', title: 'Linaje del lote', visibility: 'private' },
        { kind: 'create_block', stableId: 'block:batch-lineage', page: 'page:batch-lineage', parent: null, position: 0, content: 'Desde un documento' },
      ],
      lineages: [
        { relation: 'direct' },
        { relation: 'direct', sourceKind: 'document', sourceReference: 'document:batch' },
      ],
    });
    assert.equal(result.status, 201, JSON.stringify(result.json));
    const history = await get('/blocks/block%3Abatch-lineage/history') as {
      states: Array<{ lineage: { sourceReference: string | null } }>;
    };
    assert.equal(history.states[0]?.lineage.sourceReference, 'document:batch');
  });

  it('rechaza canales desalineados sin aplicar el lote', async () => {
    const result = await postBatch({
      originId: 'batch:bad-channels',
      participant: OWNER,
      changes: [
        { kind: 'create_page', stableId: 'page:batch-bad-channels', title: 'No debe nacer por canales', visibility: 'private' },
      ],
      channels: [],
    });
    assert.equal(result.status, 400);
    const pages = await get('/pages') as { id: string }[];
    assert.equal(pages.some((page) => page.id === 'page:batch-bad-channels'), false);
  });

  it('no aplica el prefijo cuando un cambio posterior falla', async () => {
    const result = await postBatch({
      originId: 'batch:rejected',
      participant: OWNER,
      changes: [
        { kind: 'create_page', stableId: 'page:batch-never', title: 'No debe quedar', visibility: 'private' },
        { kind: 'create_page', stableId: 'page:batch-duplicate', title: 'Amereida', visibility: 'private' },
      ],
    });
    assert.equal(result.status, 422);
    const pages = (await get('/pages')) as { title: string }[];
    assert.equal(pages.some((page) => page.title === 'No debe quedar'), false);
  });

  it('rechaza entero un lote preparado sobre una secuencia que ya no es actual', async () => {
    const before = await post({
      originId: 'batch:fence:base',
      participant: OWNER,
      channel: 'typed_text',
      change: { kind: 'create_page', stableId: 'page:batch-fence-base', title: 'Base del lote cercado', visibility: 'private' },
    });
    assert.equal(before.status, 201, JSON.stringify(before.json));
    const expectedSequence = before.json['sequence'] as number;

    await write({ kind: 'create_page', stableId: 'page:batch-fence-concurrent', title: 'Cambio concurrente', visibility: 'private' });
    const result = await postBatch({
      originId: 'batch:fence:stale',
      participant: OWNER,
      expectedSequence,
      changes: [
        { kind: 'create_page', stableId: 'page:batch-fence-never', title: 'No debe nacer tras conflicto', visibility: 'private' },
      ],
    });

    assert.equal(result.status, 409, JSON.stringify(result.json));
    assert.match(result.json['reason'] as string, /hay que conciliar/);
    const pages = (await get('/pages')) as { id: string }[];
    assert.equal(pages.some((page) => page.id === 'page:batch-fence-never'), false);
  });

  it('permite reintentar un lote ya aplicado aunque la secuencia base haya quedado atrás', async () => {
    const activity = await get('/activity') as { activity: { sequence: number }[] };
    const expectedSequence = Math.max(0, ...activity.activity.map((one) => one.sequence));
    const body = {
      originId: 'batch:fence:retry',
      participant: OWNER,
      expectedSequence,
      changes: [
        { kind: 'create_page', stableId: 'page:batch-fence-retry', title: 'Reintento cercado', visibility: 'private' },
      ],
    };
    const first = await postBatch(body);
    assert.equal(first.status, 201, JSON.stringify(first.json));
    await write({ kind: 'create_page', stableId: 'page:batch-fence-after', title: 'Después del lote cercado', visibility: 'private' });
    const retry = await postBatch(body);
    assert.equal(retry.status, 200, JSON.stringify(retry.json));
    assert.equal(retry.json['status'], 'duplicate');
  });

  it('retira una página no vacía de hojas a raíz como un solo lote', async () => {
    const page = await write({
      kind: 'create_page', stableId: 'page:batch-delete-tree',
      title: 'Página que se retira entera', visibility: 'private',
    });
    const parent = await write({
      kind: 'create_block', stableId: 'block:batch-delete-parent',
      page, parent: null, position: 0, content: 'Padre',
    });
    const leaf = await write({
      kind: 'create_block', stableId: 'block:batch-delete-leaf',
      page, parent, position: 0, content: 'Hoja',
    });
    const before = await get(`/pages/${encodeURIComponent(page)}`) as {
      blocks: { stableId: string; revision: string }[];
    };
    const revisions = Object.fromEntries(before.blocks.map((one) => [one.stableId, one.revision]));

    const removed = await postBatch({
      originId: 'batch:delete-tree', participant: OWNER,
      changes: [
        { kind: 'remove_block', block: leaf },
        { kind: 'remove_block', block: parent },
        { kind: 'remove_page', page },
      ],
      ifRevisions: revisions,
    });

    assert.equal(removed.status, 201, JSON.stringify(removed.json));
    assert.equal((removed.json['operations'] as unknown[]).length, 3);
    assert.equal((await fetch(`${base}/pages/${encodeURIComponent(page)}`)).status, 404);
  });

  it('un conflicto de revisión conserva completa la página que se quería retirar', async () => {
    const page = await write({
      kind: 'create_page', stableId: 'page:batch-delete-conflict',
      title: 'Página que cambió antes de borrar', visibility: 'private',
    });
    const block = await write({
      kind: 'create_block', stableId: 'block:batch-delete-conflict',
      page, parent: null, position: 0, content: 'Versión confirmada',
    });
    const before = await get(`/pages/${encodeURIComponent(page)}`) as {
      blocks: { stableId: string; revision: string }[];
    };
    const staleRevision = before.blocks[0]?.revision;
    assert.ok(staleRevision);
    await write({ kind: 'edit_block', block, content: 'Cambio concurrente' });

    const refused = await postBatch({
      originId: 'batch:delete-conflict', participant: OWNER,
      changes: [
        { kind: 'remove_block', block },
        { kind: 'remove_page', page },
      ],
      ifRevisions: { [block]: staleRevision },
    });

    assert.equal(refused.status, 409, JSON.stringify(refused.json));
    const after = await get(`/pages/${encodeURIComponent(page)}`) as {
      blocks: { stableId: string; content: string }[];
    };
    assert.equal(after.blocks.length, 1);
    assert.equal(after.blocks[0]?.stableId, block);
    assert.equal(after.blocks[0]?.content, 'Cambio concurrente');
  });
});

describe('POST /captures', () => {
  let captureSecret: string;

  before(async () => {
    const door = await write({
      kind: 'create_page',
      title: 'Puerta de capturas',
      visibility: 'private',
    });
    await write({
      kind: 'set_property',
      page: door,
      propertyKey: 'special-kind',
      propertyValue: 'connections',
    });
    const response = await fetch(`${base}/mcp/connections`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Vera Clip', client: 'vera-clip', deal: 'capturar' }),
    });
    const made = await response.json() as Record<string, unknown>;
    assert.equal(response.status, 201, JSON.stringify(made));
    assert.equal(made['participant'], OWNER);
    captureSecret = made['secret'] as string;
  });

  it('no acepta una captura sin la capacidad delegada', async () => {
    const response = await fetch(`${base}/captures`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(response.status, 401);
  });

  it('expone sólo el vocabulario gobernado necesario para clasificar la captura', async () => {
    const response = await fetch(`${base}/captures/schema`, {
      headers: { authorization: `Bearer ${captureSecret}`, 'x-vera-client': 'vera-clip' },
    });
    const schema = await response.json() as {
      defaultType: string; types: string[]; properties: { kind: string; concepts: string };
    };
    assert.equal(response.status, 200, JSON.stringify(schema));
    assert.equal(schema.defaultType, 'Referencia');
    for (const type of ['Referencia', 'Web', 'Libro', 'Repositorio']) assert.ok(schema.types.includes(type));
    assert.ok(schema.types.includes('Organización'));
    assert.deepEqual(schema.properties, { kind: 'tipo', concepts: 'concepto' });
    assert.equal('pages' in schema, false, 'capture no abre títulos del corpus');
  });

  it('deposita una referencia citable y un reintento no duplica el fragmento', async () => {
    const capture = {
      kind: 'selection',
      title: 'Una fuente',
      url: 'https://example.com/articulo',
      content: 'Fragmento capturado',
      capturedAt: '2026-09-16T12:00:00.000Z',
      idempotencyKey: 'capture-server-test',
    };
    const sendCapture = async () => {
      const response = await fetch(`${base}/captures`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${captureSecret}`,
          'x-vera-client': 'vera-clip',
        },
        body: JSON.stringify(capture),
      });
      return { status: response.status, json: await response.json() as Record<string, unknown> };
    };
    const first = await sendCapture();
    const second = await sendCapture();
    assert.equal(first.status, 202, JSON.stringify(first.json));
    assert.equal(second.status, 200, JSON.stringify(second.json));
    assert.equal(second.json['status'], 'duplicate');
    const page = await get(`/pages/${encodeURIComponent(String(first.json['page']))}`) as {
      title: string;
      properties: { key: string; value: string }[];
      blocks: { content: string }[];
    };
    assert.equal(page.blocks.filter((block) => block.content === 'Fragmento capturado').length, 1);
    assert.ok(page.properties.some((property) =>
      property.key === 'tipo' && property.value === 'Referencia'));
    assert.ok(page.properties.some((property) =>
      property.key === 'url' && property.value === 'https://example.com/articulo'));
    assert.ok(page.properties.some((property) =>
      property.key === 'consultado' && property.value === '2026-09-16T12:00:00.000Z'));

    const history = await get(`/blocks/${encodeURIComponent(String(first.json['block']))}/history`) as {
      origin: { kind: string; route: string; source: string; sourceKind: string; capturedAt: string } | null;
      states: { participant: string; channel: string; originId: string; route: string | null }[];
    };
    assert.deepEqual(history.origin, {
      kind: 'capture',
      route: 'Vera Clip',
      source: 'https://example.com/articulo',
      sourceKind: 'selection',
      capturedAt: '2026-09-16T12:00:00.000Z',
    });
    assert.equal(history.states[0]?.participant, OWNER);
    assert.equal(history.states[0]?.channel, 'import');
    assert.match(history.states[0]?.originId ?? '', /^capture:/);
    assert.equal(history.states[0]?.route, 'Vera Clip');

    await write({
      kind: 'edit_block',
      block: String(first.json['block']),
      content: 'Una fuente comentada después de capturarla',
    });
    const editedHistory = await get(`/blocks/${encodeURIComponent(String(first.json['block']))}/history`) as {
      origin: { route: string; source: string } | null;
      states: { participant: string; channel: string; route: string | null }[];
    };
    assert.equal(editedHistory.origin?.route, 'Vera Clip', 'una edición posterior no borra el origen');
    assert.equal(editedHistory.origin?.source, 'https://example.com/articulo');
    assert.equal(editedHistory.states.at(-1)?.participant, OWNER);
    assert.equal(editedHistory.states.at(-1)?.channel, 'typed_text');
    assert.equal(editedHistory.states.at(-1)?.route, null);
  });

  it('rechaza una captura demasiado grande antes de escribir', async () => {
    const response = await fetch(`${base}/captures`, {
      method: 'POST', headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${captureSecret}`,
        'x-vera-client': 'vera-clip',
      },
      body: JSON.stringify({
        kind: 'article', title: 'Grande', url: 'https://example.com',
        content: 'x'.repeat(2_000_001), capturedAt: '2026-09-16T12:00:00Z', idempotencyKey: 'too-large',
      }),
    });
    assert.equal(response.status, 413);
  });

  it('asienta tipo y conceptos elegidos y muestra la captura como un solo gesto', async () => {
    const response = await fetch(`${base}/captures`, {
      method: 'POST', headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${captureSecret}`,
        'x-vera-client': 'vera-clip',
      },
      body: JSON.stringify({
        kind: 'article', title: 'Una organización capturada', url: 'https://organisation.example',
        content: 'Descripción institucional', capturedAt: '2026-12-20T12:00:00Z',
        idempotencyKey: 'classified-capture-server-test',
        classification: { type: 'Organización', concepts: ['accesibilidad', ' diseño ', 'accesibilidad'] },
      }),
    });
    const accepted = await response.json() as { page: string };
    assert.equal(response.status, 202, JSON.stringify(accepted));
    const page = await get(`/pages/${encodeURIComponent(accepted.page)}`) as {
      properties: { key: string; value: string }[];
    };
    assert.ok(page.properties.some((one) => one.key === 'tipo' && one.value === 'Organización'));
    assert.ok(page.properties.some((one) => one.key === 'concepto' && one.value === 'accesibilidad, diseño'));

    const activity = await get('/activity') as {
      activity: { originId: string; summary: string; page: { id: string } | null }[];
    };
    const captured = activity.activity.filter((one) => one.page?.id === accepted.page);
    assert.equal(captured.length, 1);
    assert.match(captured[0]?.originId ?? '', /^capture:/);
    assert.equal(captured[0]?.summary, 'capturó «Una organización capturada» con Vera Clip');
  });

  it('anexa artículos y selecciones de una URL sin reemplazar ediciones ni fechas anteriores', async () => {
    const url = 'https://append.example/article';
    const sendCapture = async (key: string, kind: string, content: string, capturedAt: string, title: string, concepts: string[], type = 'Referencia') => {
      const response = await fetch(`${base}/captures`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${captureSecret}`, 'x-vera-client': 'vera-clip' },
        body: JSON.stringify({ kind, title, url, content, capturedAt, idempotencyKey: key,
          source: { title: 'Título original detectado' }, classification: { type, concepts } }),
      });
      const json = await response.json() as { page: string; block: string; status: string };
      assert.ok(response.ok, JSON.stringify(json));
      return json;
    };
    const first = await sendCapture('append-first', 'article', 'Primer párrafo.\n\nSegundo párrafo.', '2026-12-20T10:00:00Z', 'Título elegido', ['uno'], 'Web');
    type CapturedPage = { title: string; blocks: { stableId: string; parent: string | null; position: number; content: string }[]; properties: { key: string; value: string }[] };
    const original = await get(`/pages/${encodeURIComponent(first.page)}`) as CapturedPage;
    const paragraph = original.blocks.find((block) => block.content === 'Primer párrafo.')!;
    assert.ok(paragraph);
    await write({ kind: 'edit_block', block: paragraph.stableId, content: 'Mi edición posterior.' });
    const selection = await sendCapture('append-selection', 'selection', 'Otra sección.', '2026-12-20T11:00:00Z', 'No renombrar', ['DOS', 'UNO']);
    const repeated = await sendCapture('append-selection', 'selection', 'Otra sección.', '2026-12-20T11:00:00Z', 'No renombrar', ['DOS', 'UNO']);
    const crossKindRetry = await sendCapture('append-first', 'selection', 'No importa.', '2026-12-20T10:00:00Z', 'Tampoco renombrar', []);
    const secondArticle = await sendCapture('append-second-article', 'article', 'Una versión posterior.', '2026-12-20T12:00:00Z', 'Otro título', []);
    assert.equal(selection.page, first.page);
    assert.equal(secondArticle.page, first.page);
    assert.notEqual(secondArticle.block, first.block);
    assert.equal(repeated.block, selection.block);
    assert.equal(repeated.status, 'duplicate');
    assert.equal(crossKindRetry.block, first.block);
    assert.equal(crossKindRetry.status, 'duplicate');
    const page = await get(`/pages/${encodeURIComponent(first.page)}`) as CapturedPage;
    assert.equal(page.title, 'Título elegido');
    assert.equal(page.blocks.filter((block) => block.parent === null).length, 3);
    assert.equal(page.blocks.filter((block) => block.content === 'Otra sección.').length, 1);
    assert.ok(page.blocks.some((block) => block.content === 'Mi edición posterior.'));
    assert.ok(page.blocks.some((block) => block.content === 'Segundo párrafo.'));
    assert.ok(page.blocks.some((block) => block.content === 'Título original: Título original detectado'));
    assert.ok(page.properties.some((one) => one.key === 'tipo' && one.value === 'Web'));
    assert.ok(page.properties.some((one) => one.key === 'concepto' && one.value === 'uno, DOS'));
    for (const block of [first.block, paragraph.stableId]) {
      const history = await get(`/blocks/${encodeURIComponent(block)}/history`) as { origin: { capturedAt: string; source: string; sourceKind: string } };
      assert.deepEqual(history.origin, { kind: 'capture', route: 'Vera Clip', source: url, sourceKind: 'article', capturedAt: '2026-12-20T10:00:00.000Z' });
    }
  });

  it('materializa párrafos y listas anidadas sin aplanarlos dentro de un bloque', async () => {
    const response = await fetch(`${base}/captures`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${captureSecret}`, 'x-vera-client': 'vera-clip' },
      body: JSON.stringify({ kind: 'article', title: 'Árbol', url: 'https://outline.example',
        content: '# Sección\n\nUno.\n\nDos.\n\n- padre\n    - hijo\n        - nieto\n- hermano',
        capturedAt: '2026-12-20T12:00:00Z', idempotencyKey: 'structured-capture' }),
    });
    const accepted = await response.json() as { page: string; block: string };
    assert.equal(response.status, 202, JSON.stringify(accepted));
    const page = await get(`/pages/${encodeURIComponent(accepted.page)}`) as { blocks: { stableId: string; parent: string | null; content: string }[] };
    const block = (content: string) => page.blocks.find((one) => one.content === content)!;
    assert.equal(block('# Sección').parent, accepted.block);
    assert.equal(block('Uno.').parent, block('# Sección').stableId);
    assert.equal(block('Dos.').parent, block('# Sección').stableId);
    assert.equal(block('hijo').parent, block('padre').stableId);
    assert.equal(block('nieto').parent, block('hijo').stableId);
    assert.equal(block('hermano').parent, block('padre').parent);
  });

  it('rechaza una captura de más de 500 bloques sin crear una página parcial', async () => {
    const response = await fetch(`${base}/captures`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${captureSecret}`, 'x-vera-client': 'vera-clip' },
      body: JSON.stringify({ kind: 'article', title: 'Captura excesiva', url: 'https://too-many.example',
        content: Array.from({ length: 501 }, (_, index) => `Párrafo ${index}`).join('\n\n'),
        capturedAt: '2026-12-20T12:00:00Z', idempotencyKey: 'too-many-blocks' }),
    });
    assert.equal(response.status, 413);
    const pages = await get('/pages') as { title: string }[];
    assert.ok(!pages.some((page) => page.title === 'Captura excesiva'));
  });

});

describe('GET /activity', () => {
  it('conserva una tumba restaurable con la identidad y el árbol borrados', async () => {
    const page = await write({
      kind: 'create_page', title: 'Página que vuelve', visibility: 'private', stableId: 'page:returns',
    });
    const root = await write({
      kind: 'create_block', page, parent: null, position: 0, content: 'raíz', stableId: 'block:returns-root',
    });
    const child = await write({
      kind: 'create_block', page, parent: root, position: 0, content: 'hijo', stableId: 'block:returns-child',
    });
    await write({ kind: 'set_property', page, propertyKey: 'estado', propertyValue: 'recordada' });
    await write({ kind: 'set_block_gloss', block: child, content: 'una glosa' });
    await write({ kind: 'remove_block', block: child });
    await write({ kind: 'remove_block', block: root });
    await write({ kind: 'remove_page', page });

    const view = (await get('/activity')) as {
      activity: { summary: string; excerpt: string | null; page: { id: string; title: string } | null }[];
      deletedPages: { page: string; restorable: boolean; changes: unknown[] }[];
    };
    const tomb = view.deletedPages.find((one) => one.page === page);
    assert.ok(tomb);
    assert.equal(tomb.restorable, true);
    assert.equal(
      view.activity.some((one) => one.page?.id === page),
      false,
      'la página borrada vive sólo en la pestaña de eliminaciones',
    );

    for (const change of tomb.changes) await write(change);
    const restored = (await get(`/pages/${encodeURIComponent(page)}`)) as {
      title: string;
      blocks: { stableId: string; parent: string | null; content: string }[];
      properties: { key: string; value: string }[];
      blockProperties: { block: string; key: string; value: string }[];
    };
    assert.equal(restored.title, 'Página que vuelve');
    assert.deepEqual(
      restored.blocks.map((one) => [one.stableId, one.parent, one.content]),
      [[root, null, 'raíz'], [child, root, 'hijo']],
    );
    assert.ok(restored.properties.some((one) => one.key === 'estado' && one.value === 'recordada'));

    await write({ kind: 'edit_block', block: child, content: 'contenido renovado para el registro' });
    const after = (await get('/activity')) as {
      activity: { excerpt: string | null; page: { id: string; title: string } | null }[];
    };
    assert.equal(after.activity[0]?.excerpt, 'contenido renovado para el registro');
    assert.deepEqual(after.activity[0]?.page, { id: page, title: 'Página que vuelve' });

    const mine = (await get(`/activity?participant=${encodeURIComponent(OWNER)}`)) as {
      participant: { id: string; name: string; kind: string; status: string } | null;
      activity: { participant: string; participantKind: string | null; block: string | null }[];
      deletedPages: { participant: string }[];
    };
    assert.deepEqual(mine.participant, { id: OWNER, name: 'Dueña', kind: 'human', status: 'active' });
    assert.ok(mine.activity.length > 0);
    assert.ok(mine.activity.every((one) => one.participant === OWNER));
    assert.ok(mine.activity.every((one) => one.participantKind === 'human'));
    assert.equal(mine.activity[0]?.block, child);
    assert.ok(mine.deletedPages.every((one) => one.participant === OWNER));
  });
});

describe('POST /mcp/discards', () => {
  it('aplica en una petición decisiones distintas sobre páginas marcadas', async () => {
    const gone = await write({
      kind: 'create_page',
      title: `Marcada para borrar ${Date.now()}`,
      visibility: 'private',
    });
    const parent = await write({
      kind: 'create_block',
      page: gone,
      parent: null,
      position: 0,
      content: 'padre',
    });
    await write({ kind: 'create_block', page: gone, parent, position: 0, content: 'hijo' });
    await write({
      kind: 'set_property',
      page: gone,
      propertyKey: 'por borrar',
      propertyValue: 'duplicada',
    });

    const kept = await write({
      kind: 'create_page',
      title: `Marcada para quedarse ${Date.now()}`,
      visibility: 'private',
    });
    await write({
      kind: 'set_property',
      page: kept,
      propertyKey: 'por borrar',
      propertyValue: 'duda resuelta',
    });

    const response = await fetch(`${base}/mcp/discards`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        decisions: [
          { page: gone, decision: 'delete' },
          { page: kept, decision: 'keep' },
        ],
      }),
    });
    assert.equal(response.status, 200, await response.text());

    const pages = (await get('/pages')) as { id: string }[];
    assert.equal(pages.some((page) => page.id === gone), false);
    const keptView = (await get(`/pages/${encodeURIComponent(kept)}`)) as {
      properties: { key: string }[];
    };
    assert.equal(keptView.properties.some((one) => one.key === 'por borrar'), false);
  });

  it('permite retirar una página especial heredada sólo si está obsoleta y marcada', async () => {
    const retired = await write({
      kind: 'create_page',
      title: `Página especial obsoleta ${Date.now()}`,
      visibility: 'private',
    });
    await write({ kind: 'set_property', page: retired, propertyKey: 'tipo', propertyValue: 'página especial' });
    await write({ kind: 'set_property', page: retired, propertyKey: 'estado', propertyValue: 'obsoleta' });
    await write({ kind: 'set_property', page: retired, propertyKey: 'por borrar', propertyValue: 'sí' });

    const response = await fetch(`${base}/mcp/discards`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decisions: [{ page: retired, decision: 'delete' }] }),
    });
    assert.equal(response.status, 200, await response.text());
    const pages = (await get('/pages')) as { id: string }[];
    assert.equal(pages.some((page) => page.id === retired), false);
  });

  it('no retira una página rectora aunque esté obsoleta y marcada', async () => {
    const governing = await write({
      kind: 'create_page',
      title: `Página rectora marcada ${Date.now()}`,
      visibility: 'private',
    });
    await write({ kind: 'set_property', page: governing, propertyKey: 'special-kind', propertyValue: 'test' });
    await write({ kind: 'set_property', page: governing, propertyKey: 'tipo', propertyValue: 'página especial' });
    await write({ kind: 'set_property', page: governing, propertyKey: 'estado', propertyValue: 'obsoleta' });
    await write({ kind: 'set_property', page: governing, propertyKey: 'por borrar', propertyValue: 'sí' });

    const response = await fetch(`${base}/mcp/discards`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decisions: [{ page: governing, decision: 'delete' }] }),
    });
    assert.equal(response.status, 422);
  });
});

describe('lecturas', () => {
  it('cuenta una vez el índice completo y conserva entradas, salidas y autoenlaces', async () => {
    const source = await write({
      kind: 'create_page', stableId: 'page:test-fast-index-source',
      title: 'Fuente del índice rápido', visibility: 'private',
    });
    const target = await write({
      kind: 'create_page', stableId: 'page:test-fast-index-target',
      title: 'Destino del índice rápido', visibility: 'private',
    });
    await write({
      kind: 'create_block', page: source, parent: null, position: 0,
      content: 'Va a [[Destino del índice rápido]].',
    });
    await write({
      kind: 'create_block', page: source, parent: null, position: 1,
      content: 'También vuelve a [[Fuente del índice rápido]].',
    });

    const pages = await get('/pages') as Array<{ id: string; linkCount: number }>;
    assert.equal(pages.find((page) => page.id === source)?.linkCount, 3);
    assert.equal(pages.find((page) => page.id === target)?.linkCount, 1);
  });

  it('entrega una página con sus bloques, propiedades y backlinks', async () => {
    const page = await write({ kind: 'create_page', title: 'Travesia', visibility: 'private' });
    await write({ kind: 'create_block', page, parent: null, position: 0, content: 'al desierto' });
    await write({ kind: 'set_property', page, propertyKey: 'lang', propertyValue: 'es' });

    const origin = await write({ kind: 'create_page', title: 'Origen', visibility: 'private' });
    await write({
      kind: 'create_block',
      page: origin,
      parent: null,
      position: 0,
      content: 'ver [[Travesia]]',
    });

    const detail = (await get(`/pages/${encodeURIComponent(page)}`)) as {
      title: string;
      blocks: { content: string }[];
      properties: { key: string; value: string }[];
      backlinks: { page: string; block: string }[];
    };

    assert.equal(detail.title, 'Travesia');
    assert.equal(detail.blocks.length, 1);
    assert.deepEqual(detail.properties, [{ key: 'lang', value: 'es' }]);
    assert.equal(detail.backlinks.length, 1);
    assert.equal(detail.backlinks[0]?.page, origin);
  });

  it('entrega la escritura antes que las lecturas derivadas del resto del grafo', async () => {
    const page = await write({ kind: 'create_page', title: 'Legible primero', visibility: 'private' });
    const block = await write({
      kind: 'create_block', page, parent: null, position: 0, content: 'texto que ya se puede editar',
    });
    await write({ kind: 'set_property', page, propertyKey: 'lang', propertyValue: 'es' });
    const origin = await write({ kind: 'create_page', title: 'La nombra', visibility: 'private' });
    await write({
      kind: 'create_block', page: origin, parent: null, position: 0, content: 'ver [[Legible primero]]',
    });

    const readable = (await get(`/pages/${encodeURIComponent(page)}?stage=readable`)) as {
      blocks: {
        stableId: string;
        parent: string | null;
        position: number;
        content: string;
        depth: number;
        revision: string;
      }[];
      properties: { key: string; value: string }[];
      authorship: Record<string, unknown>;
      backlinks: unknown[];
      crossingsOut: unknown[];
    };

    assert.equal(readable.blocks.length, 1);
    const readableBlock = readable.blocks[0];
    assert.deepEqual({
      stableId: readableBlock?.stableId,
      parent: readableBlock?.parent,
      position: readableBlock?.position,
      content: readableBlock?.content,
      depth: readableBlock?.depth,
    }, {
      stableId: block,
      parent: null,
      position: 0,
      content: 'texto que ya se puede editar',
      depth: 0,
    });
    assert.match(readableBlock?.revision ?? '', /^op:/);
    assert.deepEqual(readable.properties, [{ key: 'lang', value: 'es' }]);
    assert.ok(readable.authorship[block], 'la procedencia necesaria para leer viaja en la primera fase');
    assert.deepEqual(readable.backlinks, []);
    assert.deepEqual(readable.crossingsOut, []);

    const complete = (await get(`/pages/${encodeURIComponent(page)}`)) as { backlinks: { page: string }[] };
    assert.ok(complete.backlinks.some((one) => one.page === origin));

    const enrichment = (await get(`/pages/${encodeURIComponent(page)}?stage=enrichment`)) as Record<string, unknown>;
    assert.ok((enrichment['backlinks'] as { page: string }[]).some((one) => one.page === origin));
    assert.equal('blocks' in enrichment, false, 'el enriquecimiento no retransmite la escritura');
    assert.equal('authorship' in enrichment, false, 'la procedencia legible tampoco viaja dos veces');
  });

  it('responde 404 para una página que no existe', async () => {
    const response = await fetch(`${base}/pages/no-existe`);
    assert.equal(response.status, 404);
  });

  it('busca sobre el grafo', async () => {
    await write({ kind: 'create_page', title: 'Buscable', visibility: 'private' });
    const hits = (await get('/search?q=Buscable')) as Array<{
      page: string; field: string; score: number;
      signals: Array<{ kind: string; contribution: number }>;
    }>;
    assert.ok(hits.length >= 1);
    assert.equal(hits[0]?.field, 'page_title');
    assert.equal(hits[0]?.score,
      hits[0]?.signals.reduce((sum, signal) => sum + signal.contribution, 0));
    assert.ok(hits[0]?.signals.some((signal) => signal.kind === 'exact_phrase'));
  });

  it('resuelve una frase alternativa gobernada y permite medirla por ablación', async () => {
    const wanted = await write({ kind: 'create_page', title: 'Página bilingüe', visibility: 'private' });
    const block = await write({
      kind: 'create_block', page: wanted, parent: null, position: 0,
      content: 'Al editar una página ajena, la copia se bifurca.',
    });
    await write({
      kind: 'set_property', block, propertyKey: 'frase alternativa', propertyValue: 'fork on edit',
    });
    const noise = await write({ kind: 'create_page', title: 'Ruido de benchmark', visibility: 'private' });
    await write({
      kind: 'create_block', page: noise, parent: null, position: 0,
      content: 'Una prueba menciona fork on edit.',
    });

    const resolved = (await get('/search?q=fork%20on%20edit')) as Array<{
      page: string; block: string; signals: Array<{ kind: string }>;
    }>;
    assert.deepEqual(resolved.map((hit) => [hit.page, hit.block]), [[wanted, block]]);
    assert.deepEqual(resolved[0]?.signals.map((signal) => signal.kind), ['alias_exact']);

    const ablated = (await get('/search?q=fork%20on%20edit&without=alias_exact')) as Array<{
      page: string; signals: Array<{ kind: string }>;
    }>;
    assert.ok(ablated.some((hit) => hit.page === noise));
    assert.ok(ablated.every((hit) => !hit.signals.some((signal) => signal.kind === 'alias_exact')));
  });

  it('resume la búsqueda interactiva en una evidencia por página', async () => {
    const page = await write({ kind: 'create_page', title: 'Página resumida', visibility: 'private' });
    await write({ kind: 'create_block', page, parent: null, position: 0, content: 'aguja indexada una' });
    await write({ kind: 'create_block', page, parent: null, position: 1, content: 'aguja indexada dos' });

    const hits = (await get('/search/pages?q=aguja')) as Array<{
      page: string; excerpt: string; matches: number;
    }>;
    assert.equal(hits.filter((hit) => hit.page === page).length, 1);
    assert.equal(hits.find((hit) => hit.page === page)?.matches, 2);
    assert.match(hits.find((hit) => hit.page === page)?.excerpt ?? '', /aguja/);
  });

  it('escribe, entrega y busca una glosa por la vía canónica', async () => {
    const page = await write({ kind: 'create_page', title: 'Glosada', visibility: 'private' });
    const block = await write({ kind: 'create_block', page, parent: null, position: 0, content: 'pasaje' });
    await write({ kind: 'set_block_gloss', block, content: 'hilván hospitalario' });

    const detail = (await get(`/pages/${encodeURIComponent(page)}`)) as {
      glosses: Record<string, { content: string }>;
    };
    assert.equal(detail.glosses[block]?.content, 'hilván hospitalario');

    const hits = (await get('/search?q=hospitalario')) as { block: string; field: string }[];
    assert.ok(hits.some((hit) => hit.block === block && hit.field === 'gloss_content'));

    const onlyGlosses = (await get('/glosses?q=hilv%C3%A1n')) as {
      count: number;
      matches: { block: string }[];
    };
    assert.ok(onlyGlosses.count >= 1);
    assert.ok(onlyGlosses.matches.some((match) => match.block === block));
  });

  it('deriva una relación cuando la glosa enlaza otra página', async () => {
    const target = await write({ kind: 'create_page', title: 'Destino glosado', visibility: 'private' });
    const source = await write({ kind: 'create_page', title: 'Origen glosado', visibility: 'private' });
    const block = await write({ kind: 'create_block', page: source, parent: null, position: 0, content: 'pasaje fuente' });
    await write({ kind: 'set_block_gloss', block, content: 'esta observación conduce a [[Destino glosado]]' });

    const outgoing = (await get(`/pages/${encodeURIComponent(source)}`)) as {
      crossingsOut: { toPage: string | null; said: string }[];
    };
    const incoming = (await get(`/pages/${encodeURIComponent(target)}`)) as {
      crossingsIn: { fromPage: string; said: string }[];
    };
    assert.ok(outgoing.crossingsOut.some((one) => one.toPage === target && /observación/.test(one.said)));
    assert.ok(incoming.crossingsIn.some((one) => one.fromPage === source && /observación/.test(one.said)));
  });

  it('una página concepto reúne declaraciones, enlaces y menciones potenciales', async () => {
    const concept = await write({ kind: 'create_page', title: 'Hospitalidad radical', visibility: 'private' });
    await write({ kind: 'set_property', page: concept, propertyKey: 'tipo', propertyValue: 'concepto' });

    const declared = await write({ kind: 'create_page', title: 'Declaración conceptual', visibility: 'private' });
    await write({ kind: 'set_property', page: declared, propertyKey: 'concepto', propertyValue: 'Hospitalidad radical' });
    const linked = await write({ kind: 'create_page', title: 'Enlace conceptual', visibility: 'private' });
    await write({ kind: 'create_block', page: linked, parent: null, position: 0, content: 'ver [[Hospitalidad radical]]' });
    const mentioned = await write({ kind: 'create_page', title: 'Mención conceptual', visibility: 'private' });
    await write({ kind: 'create_block', page: mentioned, parent: null, position: 0, content: 'la hospitalidad radical aparece sin enlace' });

    const detail = (await get(`/pages/${encodeURIComponent(concept)}`)) as {
      concept: { members: {
        page: string;
        declared: boolean;
        linked: boolean;
        mentioned: boolean;
        formalization: { block: string; next: string } | null;
      }[] };
    };
    assert.equal(detail.concept.members.find((one) => one.page === declared)?.declared, true);
    assert.equal(detail.concept.members.find((one) => one.page === linked)?.linked, true);
    assert.equal(detail.concept.members.find((one) => one.page === mentioned)?.mentioned, true);
    assert.match(
      detail.concept.members.find((one) => one.page === mentioned)?.formalization?.next ?? '',
      /\[\[hospitalidad radical\]\]/,
    );
    assert.equal(
      detail.concept.members.find((one) => one.page === linked)?.formalization,
      null,
    );
  });

  it('una página valor conserva la propiedad que contesta y reúne sus usos', async () => {
    const language = await write({
      kind: 'create_block', page: 'page:test-properties-governing', parent: null, position: 20, content: 'idioma',
    });
    await write({ kind: 'set_property', block: language, propertyKey: 'campo', propertyValue: 'una de' });
    await write({ kind: 'set_property', block: language, propertyKey: 'valores', propertyValue: 'es, en' });

    const value = await write({ kind: 'create_page', title: 'es', visibility: 'private' });
    const first = await write({ kind: 'create_page', title: 'Página castellana de valor', visibility: 'private' });
    await write({ kind: 'set_property', page: first, propertyKey: 'idioma', propertyValue: 'es' });
    const several = await write({ kind: 'create_page', title: 'Página bilingüe de valor', visibility: 'private' });
    await write({ kind: 'set_property', page: several, propertyKey: 'idioma', propertyValue: 'en, es' });

    const detail = (await get(`/pages/${encodeURIComponent(value)}`)) as {
      propertyValue: { properties: {
        key: string; declared: boolean; members: { page: string }[];
      }[] };
    };
    const membership = detail.propertyValue.properties.find((one) => one.key === 'idioma');
    assert.equal(membership?.declared, true);
    assert.deepEqual(membership?.members.map((one) => one.page).sort(), [first, several].sort());
  });

  it('entrega el grafo en la forma que consume constel', async () => {
    const a = await write({ kind: 'create_page', title: 'NodoA', visibility: 'private' });
    await write({ kind: 'set_property', page: a, propertyKey: 'tipo', propertyValue: 'argumento' });
    const b = await write({ kind: 'create_page', title: 'NodoB', visibility: 'private' });
    await write({
      kind: 'set_property', page: a, propertyKey: 'concepto',
      propertyValue: 'cartografía, conocimiento',
    });
    await write({
      kind: 'set_property', page: b, propertyKey: 'concepto', propertyValue: 'cartografía',
    });
    await write({
      kind: 'create_block',
      page: a,
      parent: null,
      position: 0,
      content: 'ver [[NodoB]] y https://example.com/articulo; no https://alice:secret@example.com/private',
    });
    const crossing = await write({
      kind: 'create_crossing', fromPage: a, toPage: b,
      content: 'La relación tiene una raíz.', term: 'desarrolla',
    });
    await write({
      kind: 'create_block', page: a, crossing, parent: null, position: 1,
      content: 'Y puede crecer como outline.',
    });

    const data = (await get(`/graph/${encodeURIComponent(a)}?depth=1`)) as {
      nodes: { id: string; name: string; central: boolean; trail: boolean; degree: number; blockCount: number; concepts?: string[]; lines?: unknown[] }[];
      links: {
        source: string; target: string; kind?: string; crossing?: string;
        blocks?: { stableId: string; parent: string | null; position: number; content: string }[];
      }[];
      resources: { id: string; url: string; domain: string; page: string }[];
    };
    const byTitle = (await get(`/graph/${encodeURIComponent('NodoA')}?depth=1`)) as typeof data;

    const centre = data.nodes.find((n) => n.central);
    assert.equal(centre?.id, a);
    assert.equal(centre?.name, 'NodoA');
    assert.equal(centre?.trail, true);
    assert.deepEqual(centre?.concepts, ['cartografía', 'conocimiento']);
    assert.ok(data.nodes.some((n) => n.name === 'NodoB'));
    assert.deepEqual(byTitle.nodes.map((node) => node.id), data.nodes.map((node) => node.id));
    assert.deepEqual(data.nodes.find((n) => n.id === b)?.concepts, ['cartografía']);
    assert.equal(data.links.length, 2);
    assert.deepEqual(data.resources.map(({ url, domain, page }) => ({ url, domain, page })), [{
      url: 'https://example.com/articulo', domain: 'example.com', page: a,
    }]);
    const explained = data.links.find((link) => link.kind === 'crossing');
    assert.equal(explained?.crossing, crossing);
    assert.deepEqual(explained?.blocks?.map((block) => block.content), [
      'La relación tiene una raíz.',
      'Y puede crecer como outline.',
    ]);
    for (const node of data.nodes) {
      assert.equal(typeof node.degree, 'number');
      assert.equal(typeof node.blockCount, 'number');
      assert.equal(node.lines, undefined, '2D/3D no cargan las frases que sólo D4 dibuja');
    }
  });

  it('mantiene el hilo de una preparación e incorpora la página de una perla de bloque', async () => {
    const source = await write({
      kind: 'create_page', title: 'Fuente precisa', visibility: 'private',
    });
    const sourceBlock = await write({
      kind: 'create_block', page: source, parent: null, position: 0,
      content: 'La perla precisa.',
    });
    const workbench = await write({
      kind: 'create_page', title: 'Preparación cartografiable', visibility: 'private',
    });
    await write({
      kind: 'set_property', page: workbench, propertyKey: 'tipo',
      propertyValue: 'Argumento',
    });
    await write({
      kind: 'create_block', page: workbench, parent: null, position: 0,
      content: `Primero ((${sourceBlock}))`,
    });

    const detail = await get(`/pages/${encodeURIComponent(workbench)}`) as {
      trail: { route: {
        ordinal: number; block: string; title: string;
        page: string | null; targetBlock?: string;
      }[] } | null;
    };
    assert.notEqual(detail.trail, null);
    const route = detail.trail?.route ?? [];
    assert.deepEqual(route, [{
      ordinal: 1,
      block: route[0]?.block,
      title: 'Fuente precisa',
      page: source,
      targetBlock: sourceBlock,
    }]);

    const data = await get(`/graph/${encodeURIComponent(workbench)}?depth=0&detail=d4`) as {
      nodes: { id: string; lines: { block: string }[] }[];
    };
    assert.ok(data.nodes.some((node) => node.id === source));
    assert.ok(data.nodes.find((node) => node.id === source)?.lines.some(
      (line) => line.block === sourceBlock,
    ));
  });

  it('entrega el log desde una secuencia', async () => {
    const all = (await get('/ops?since=0')) as { sequence: number }[];
    assert.ok(all.length > 0);
    const tail = (await get(`/ops?since=${all.length - 1}`)) as { sequence: number }[];
    assert.ok(tail.length < all.length);
    assert.ok(tail.every((op) => op.sequence > all.length - 1));
  });

  it('entrega la lápida de una página después de que dejó de ser legible', async () => {
    const before = (await get('/ops?since=0') as { sequence: number }[]).at(-1)?.sequence ?? 0;
    const page = await write({
      kind: 'create_page', title: 'Lápida sincronizada', visibility: 'private',
    });
    await write({ kind: 'remove_page', page });

    const after = await get(`/ops?since=${before}`) as Array<{
      kind: string; page: string | null; subjectId: string | null;
    }>;
    assert.ok(after.some((operation) =>
      operation.kind === 'remove_page' && operation.page === page && operation.subjectId === page
    ));
  });

  it('no reporta ninguna violación de invariante', async () => {
    assert.deepEqual(await get('/invariants'), []);
  });

  it('rechaza cualquier método que no sea GET o POST', async () => {
    const response = await fetch(`${base}/pages`, { method: 'DELETE' });
    assert.equal(response.status, 405);
  });
});

describe('persistencia entre arranques', () => {
  it('reconstruye el grafo del log al volver a abrir la base', async () => {
    const path = `${process.env['TMPDIR'] ?? '/tmp'}/vera-restart-${Date.now()}.sqlite`;
    const first = listen({ port: PORT + 1, databasePath: path, owner: { id: OWNER, name: 'Dueña' } });
    const response = await fetch(`http://localhost:${PORT + 1}/operations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        originId: 'persistente',
        participant: OWNER,
        change: { kind: 'create_page', title: 'Sobrevive', visibility: 'private' },
      }),
    });
    assert.equal(response.status, 201);
    await first.close();

    const second = listen({ port: PORT + 2, databasePath: path, owner: { id: OWNER, name: 'Dueña' } });
    const pages = (await (await fetch(`http://localhost:${PORT + 2}/pages`)).json()) as {
      title: string;
    }[];
    assert.ok(
      pages.some((p) => p.title === 'Sobrevive'),
      'lo escrito antes del cierre sigue ahí',
    );
    await second.close();
  });
});

/*
 * Preguntarle al grafo por HTTP.
 *
 * El evaluador llevaba meses construido y sin puerta; esto es la puerta. Ver
 * query-language.allium: la pregunta viaja en el cuerpo y no en la dirección,
 * porque una dirección se guarda y una consulta puede nombrar a una persona.
 */
describe('POST /query', () => {
  async function ask(source: string): Promise<Record<string, unknown>> {
    const response = await fetch(`${base}/query`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source }),
    });
    assert.equal(response.status, 200, `esperaba 200 para «${source}»`);
    return (await response.json()) as Record<string, unknown>;
  }

  it('contesta con las páginas que la cumplen', async () => {
    const page = await write({ kind: 'create_page', title: 'Consultada', visibility: 'private' });
    // La pregunta usa la clave tal como está escrita en la página: no hay
    // traducción, y por eso un corpus en otra lengua se pregunta en la suya.
    await write({ kind: 'set_property', page, propertyKey: 'tipo', propertyValue: 'proyecto' });

    const answer = await ask('? tipo=proyecto');
    const pages = answer['pages'] as {
      id: string; title: string;
      properties: { key: string; value: string; valueState?: string; definition?: { field: string | null } }[];
    }[];
    assert.ok(Number(answer['count']) >= 1);
    const consulted = pages.find((candidate) => candidate.id === page);
    assert.equal(consulted?.title, 'Consultada');
    assert.deepEqual(consulted?.properties.map((property) => ({
      key: property.key,
      value: property.value,
      state: property.valueState,
      field: property.definition?.field,
    })), [{ key: 'tipo', value: 'proyecto', state: 'valid', field: 'una de' }]);
  });

  it('dice cómo se lee la respuesta sin cambiar lo que selecciona', async () => {
    const lista = await ask('? tipo=proyecto');
    const tabla = await ask('? tipo=proyecto ; tabla');
    assert.equal(lista['view'], 'list');
    assert.equal(tabla['view'], 'table');
    assert.equal(lista['count'], tabla['count']);
  });

  it('puede contestar con cada bloque coincidente en vez de agrupar por página', async () => {
    const page = await write({ kind: 'create_page', title: 'Con dos pasajes', visibility: 'private' });
    const first = await write({ kind: 'create_block', page, parent: null, position: 0, content: 'factura uno' });
    const second = await write({ kind: 'create_block', page, parent: null, position: 1, content: 'factura dos' });

    const answer = await ask('? ~factura ; bloques');
    const blocks = answer['blocks'] as { id: string; content: string; page: { id: string } }[];
    assert.equal(answer['view'], 'blocks');
    assert.equal(answer['count'], 2);
    assert.deepEqual(blocks.map((block) => block.id), [first, second]);
    assert.ok(blocks.every((block) => block.page.id === page));
  });

  it('acota tareas a un proyecto y entrega sus tres columnas kanban', async () => {
    const project = await write({ kind: 'create_page', title: 'Proyecto consultable', visibility: 'private' });
    const todo = await write({
      kind: 'create_block', page: project, parent: null, position: 0, content: '[ ] preparar',
    });
    const doing = await write({
      kind: 'create_block', page: project, parent: null, position: 1, content: '[/] construir',
    });
    const done = await write({
      kind: 'create_block', page: project, parent: null, position: 2, content: '[x] entregar',
    });
    const elsewhere = await write({ kind: 'create_page', title: 'Otro proyecto consultable', visibility: 'private' });
    await write({
      kind: 'create_block', page: elsewhere, parent: null, position: 0, content: '[ ] ajena',
    });

    const response = await fetch(`${base}/query`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source: '? ^. + [*] ; kanban', contextPage: project }),
    });
    assert.equal(response.status, 200);
    const answer = await response.json() as { view: string; count: number; blocks: { id: string }[] };
    assert.equal(answer.view, 'kanban');
    assert.equal(answer.count, 3);
    assert.deepEqual(answer.blocks.map((block) => block.id), [todo, doing, done]);
  });

  it('atraviesa relaciones explicadas y puede reunir los bloques por su página', async () => {
    const work = await write({ kind: 'create_page', title: 'Obra consultable', visibility: 'private' });
    const firstPage = await write({ kind: 'create_page', title: 'Proyecto Alfa consultable', visibility: 'private' });
    const secondPage = await write({ kind: 'create_page', title: 'Proyecto Beta consultable', visibility: 'private' });
    await write({
      kind: 'create_crossing', fromPage: firstPage, toPage: work,
      content: 'Alfa forma parte de la obra.', term: 'forma parte de',
    });
    await write({
      kind: 'create_crossing', fromPage: secondPage, toPage: work,
      content: 'Beta sólo dialoga con la obra.', term: 'dialoga con',
    });
    const first = await write({
      kind: 'create_block', page: firstPage, parent: null, position: 0,
      content: '[ ] tarea relacional consultable uno',
    });
    const second = await write({
      kind: 'create_block', page: firstPage, parent: null, position: 1,
      content: '[ ] tarea relacional consultable dos',
    });
    await write({
      kind: 'create_block', page: secondPage, parent: null, position: 0,
      content: '[ ] tarea relacional consultable ajena',
    });

    const answer = await ask(
      '? ~"tarea relacional consultable" + -[forma parte de]->[[Obra consultable]] ; bloques por página',
    );
    const blocks = answer['blocks'] as { id: string; page: { id: string } }[];
    assert.equal(answer['view'], 'blocks-by-page');
    assert.deepEqual(blocks.map((block) => block.id), [first, second]);
    assert.ok(blocks.every((block) => block.page.id === firstPage));
  });

  it('cada página trae su tipo y cuándo se tocó por última vez', async () => {
    const page = await write({ kind: 'create_page', title: 'Fechada', visibility: 'private' });
    // «tipo» y no «type»: la clave la nombra el corpus, y sin ontología que diga
    // otra cosa rige la que Vera trae.
    await write({ kind: 'set_property', page, propertyKey: 'tipo', propertyValue: 'nota' });
    await write({ kind: 'set_property', page, propertyKey: 'sello', propertyValue: 'sí' });

    const answer = await ask('? sello=sí');
    const [first] = answer['pages'] as { type: string; updated: number }[];
    assert.equal(first?.type, 'nota');
    assert.equal(typeof first?.updated, 'number');
    assert.ok((first?.updated ?? 0) > 0);
  });

  it('una pregunta por texto dice dónde lo dice', async () => {
    const page = await write({ kind: 'create_page', title: 'Con pasaje', visibility: 'private' });
    await write({
      kind: 'create_block',
      page,
      parent: null,
      position: 0,
      content: 'hablamos de pictogramas y de otras cosas',
    });

    const answer = await ask('? ~pictogramas');
    const [first] = answer['pages'] as { says: { excerpt: string } | null }[];
    assert.match(first?.says?.excerpt ?? '', /pictogramas/);
  });

  it('una negación no enseña el bloque que niega', async () => {
    const page = await write({ kind: 'create_page', title: 'Sin nada', visibility: 'private' });
    await write({ kind: 'set_property', page, propertyKey: 'mudo', propertyValue: 'sí' });

    const answer = await ask('? mudo=sí + !~pictogramas');
    const [first] = answer['pages'] as { says: unknown }[];
    assert.equal(first?.says, null);
  });

  it('una pregunta que no se entiende dice qué y dónde, y no contesta cero', async () => {
    const answer = await ask('? tipo=a + tipo=b * tipo=c');
    assert.match(String(answer['error']), /paréntesis/);
    assert.equal(answer['count'], undefined);
    assert.equal(typeof answer['at'], 'number');
  });

  it('un texto que no se presenta como pregunta tampoco se contesta', async () => {
    const answer = await ask('tipo=proyecto');
    assert.match(String(answer['error']), /empieza por/);
  });

  it('preguntar no escribe nada', async () => {
    const before = (await get('/health')) as { lastSequence: number };
    await ask('? tipo=proyecto');
    await ask('? no se entiende esto');
    const after = (await get('/health')) as { lastSequence: number };
    assert.equal(after.lastSequence, before.lastSequence);
  });

  it('quien no es de este grafo no pregunta', async () => {
    const response = await fetch(`${base}/query`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source: '? tipo=proyecto', participant: 'participant:ajena' }),
    });
    assert.equal(response.status, 403);
  });
});

/*
 * Las dos columnas al pie de una página. Ver «La relación explicada» en
 * specs/trail.allium: entrantes y salientes, y la diferencia entre ellas es
 * quién lo dijo.
 */
describe('relaciones explicadas', () => {
  async function explain(page: string, from: string, said: string, target: string, term?: string) {
    const connective = await write({
      kind: 'create_block',
      page,
      parent: from,
      position: 0,
      content: said,
    });
    await write({
      kind: 'set_property',
      block: connective,
      propertyKey: 'explica',
      propertyValue: `[[${target}]]`,
    });
    if (term !== undefined) {
      await write({
        kind: 'set_property',
        block: connective,
        propertyKey: 'término',
        propertyValue: term,
      });
    }
    return connective;
  }

  it('la página que afirma la lleva como saliente, y la nombrada como entrante', async () => {
    const from = await write({ kind: 'create_page', title: 'PICTOS red', visibility: 'private' });
    const to = await write({ kind: 'create_page', title: 'Guemil red', visibility: 'private' });
    const said = await write({
      kind: 'create_block',
      page: from,
      parent: null,
      position: 0,
      content: 'toma la rejilla y la lleva a generación',
    });
    await explain(from, said, 'profundiza lo que aquél dejó planteado', 'Guemil red', 'profundiza');

    const salen = (await get(`/pages/${encodeURIComponent(from)}`)) as {
      crossingsOut: { title: string; reads: string; says: string }[];
      crossingsIn: unknown[];
    };
    assert.equal(salen.crossingsOut.length, 1);
    assert.equal(salen.crossingsOut[0]?.title, 'Guemil red');
    assert.equal(salen.crossingsOut[0]?.reads, 'profundiza');
    // La fila enseña el bloque desde el que se afirma: una relación sin su frase
    // es una flecha sin sujeto.
    assert.match(salen.crossingsOut[0]?.says ?? '', /rejilla/);
    assert.equal(salen.crossingsIn.length, 0);

    const entran = (await get(`/pages/${encodeURIComponent(to)}`)) as {
      crossingsIn: { title: string; reads: string }[];
    };
    assert.equal(entran.crossingsIn.length, 1);
    assert.equal(entran.crossingsIn[0]?.title, 'PICTOS red');
    // Un entrante se lee con el recíproco: lo que A afirma es que profundiza a
    // B, y lo que B lee es que es profundizada por A.
    assert.equal(entran.crossingsIn[0]?.reads, 'es profundizada por');
  });

  it('admite declarar primero la relación y explicar después, si hiciera falta', async () => {
    const from = await write({ kind: 'create_page', title: 'Origen estructural', visibility: 'private' });
    const to = await write({ kind: 'create_page', title: 'Destino estructural', visibility: 'private' });
    const crossing = await write({
      kind: 'create_crossing', fromPage: from, toPage: to, content: '', term: null,
    });
    const declared = (await get(`/pages/${encodeURIComponent(from)}`)) as {
      crossingsOut: { stableId: string; reads: string | null; says: string }[];
    };
    assert.equal(declared.crossingsOut.find((one) => one.stableId === crossing)?.says, '');
    assert.equal(declared.crossingsOut.find((one) => one.stableId === crossing)?.reads, null);

    await write({ kind: 'edit_crossing', crossing, content: '', term: 'acompaña' });
    const classified = (await get(`/pages/${encodeURIComponent(from)}`)) as typeof declared;
    assert.equal(classified.crossingsOut.find((one) => one.stableId === crossing)?.reads, 'acompaña');
    assert.equal(classified.crossingsOut.find((one) => one.stableId === crossing)?.says, '');
  });

  it('explicar es escribir: no hay operación propia', async () => {
    // Todo lo anterior pasó por POST /operations, como cualquier edición. Si
    // hubiera un camino propio, esta cuenta no cuadraría.
    const before = (await get('/health')) as { lastSequence: number };
    const page = await write({ kind: 'create_page', title: 'Cuenta red', visibility: 'private' });
    const said = await write({
      kind: 'create_block',
      page,
      parent: null,
      position: 0,
      content: 'algo',
    });
    await explain(page, said, 'se parece a aquello', 'Guemil red');
    const after = (await get('/health')) as { lastSequence: number };
    assert.equal(after.lastSequence - before.lastSequence, 4);
  });
});

/*
 * La identidad la puede acuñar quien crea, y por eso una mano no espera.
 *
 * Un cliente que aplica un cambio antes de enviarlo necesita saber cómo se llama
 * lo que ese cambio crea. Puede: `change-application.allium:189` admite que el
 * cambio traiga su `stable_id` y el dominio lo hace cumplir. Lo que faltaba era
 * que nada lo fijara: `readOperation` pasa el cambio entero sin mirarlo, así que
 * esto funcionaba por omisión y cualquier validación de forma que se añadiera
 * mañana lo tiraría sin que nadie se enterase.
 *
 * Ver specs/offline-reconciliation.allium y docs/plan-local-first.md.
 */
describe('la identidad que trae quien crea', () => {
  it('el bloque nace con el nombre que se le dio, y la respuesta lo confirma', async () => {
    const page = await write({ kind: 'create_page', title: 'Acuñada', visibility: 'private' });
    const said = await write({
      kind: 'create_block',
      page,
      parent: null,
      position: 0,
      content: 'lo escribí antes de preguntar',
      stableId: 'block:acunado-en-el-cliente',
    });
    assert.equal(said, 'block:acunado-en-el-cliente');

    // Y está donde dice estar: el nombre no es un eco de la petición.
    const view = (await get(`/pages/${page}`)) as { blocks: { stableId: string }[] };
    assert.ok(view.blocks.some((one) => one.stableId === 'block:acunado-en-el-cliente'));
  });

  it('una página también puede traer la suya', async () => {
    const said = await write({
      kind: 'create_page',
      title: 'Página acuñada',
      visibility: 'private',
      stableId: 'page:acunada-en-el-cliente',
    });
    assert.equal(said, 'page:acunada-en-el-cliente');
  });

  it('el nombre de una página tomado también se rechaza', async () => {
    await write({
      kind: 'create_page',
      title: 'Primera acuñada',
      visibility: 'private',
      stableId: 'page:repetida',
    });
    const { status, json } = await post({
      originId: 'http:pagina-repetida',
      channel: 'typed_text',
      change: {
        kind: 'create_page',
        title: 'Segunda acuñada',
        visibility: 'private',
        stableId: 'page:repetida',
      },
    });
    assert.equal(status, 422);
    assert.match(String(json['reason']), /page:repetida/);
  });

  it('sin nombre propio lo pone el servidor, que es lo que pasaba hasta ahora', async () => {
    const page = await write({ kind: 'create_page', title: 'Sin acuñar', visibility: 'private' });
    const said = await write({
      kind: 'create_block',
      page,
      parent: null,
      position: 0,
      content: 'x',
    });
    assert.match(said, /^block:/);
  });

  it('un nombre ya tomado se rechaza, y dice cuál', async () => {
    // @invariant StableIdentityAcrossApplication: ninguna regla asigna identidad
    // a un bloque que ya existe. Aceptar un nombre tomado sería crear escribiendo
    // encima, que es la manera de perder algo sin que quede en el registro.
    const page = await write({ kind: 'create_page', title: 'Repetida', visibility: 'private' });
    await write({
      kind: 'create_block',
      page,
      parent: null,
      position: 0,
      content: 'el primero',
      stableId: 'block:repetido',
    });
    const { status, json } = await post({
      originId: 'http:repetido',
      channel: 'typed_text',
      change: {
        kind: 'create_block',
        page,
        parent: null,
        position: 1,
        content: 'el segundo',
        stableId: 'block:repetido',
      },
    });
    assert.equal(status, 422);
    assert.equal(json['status'], 'rejected');
    assert.match(String(json['reason']), /block:repetido/);
  });

  it('reenviar el mismo origen no crea un segundo bloque con otro nombre', async () => {
    // Es lo que hace segura una bandeja de salida: el cliente puede reintentar
    // sin saber si lo anterior llegó. @invariant OriginIdentityIsTheIdempotencyKey.
    const page = await write({ kind: 'create_page', title: 'Reenviada', visibility: 'private' });
    const change = {
      kind: 'create_block',
      page,
      parent: null,
      position: 0,
      content: 'una sola vez',
      stableId: 'block:reenviado',
    };
    const first = await post({ originId: 'http:reenvio', channel: 'typed_text', change });
    const again = await post({ originId: 'http:reenvio', channel: 'typed_text', change });
    assert.equal(first.json['status'], 'applied');
    assert.equal(again.json['status'], 'duplicate');
    assert.equal(again.json['subjectId'], 'block:reenviado');

    const view = (await get(`/pages/${page}`)) as { blocks: unknown[] };
    assert.equal(view.blocks.length, 1);
  });
});
