// Pruebas de specs/agent-participation.allium contra HTTP real.
//
// Lo que se comprueba aquí no es que la ruta responda, sino que las dos
// promesas del contrato se sostengan bajo intento: que la identidad salga de la
// credencial y no de lo que el cuerpo afirme, y que lo generado quede siempre
// distinguible de lo escrito.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { listen } from '../src/server.ts';

const PORT = 4277;
const OWNER = 'participant:herbert';
const COTITO = 'participant:cotito';

let base: string;
let running: ReturnType<typeof listen>;

before(() => {
  running = listen({ port: PORT, databasePath: ':memory:', owner: { id: OWNER, name: 'Dueña' } });
  base = `http://localhost:${PORT}`;
});

after(async () => {
  await running.close();
});

let counter = 0;

interface Reply {
  status: number;
  json: Record<string, unknown>;
}

async function call(
  path: string,
  options: { method?: string; body?: unknown; secret?: string } = {},
): Promise<Reply> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (options.secret !== undefined) headers['authorization'] = `Bearer ${options.secret}`;
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

/** Una escritura, con o sin credencial. */
async function submit(
  change: unknown,
  options: { secret?: string; participant?: string; channel?: string; ifRevision?: string } = {},
): Promise<Reply> {
  counter += 1;
  return call('/operations', {
    method: 'POST',
    ...(options.secret === undefined ? {} : { secret: options.secret }),
    body: {
      originId: `agent-test:${counter}`,
      ...(options.participant === undefined ? {} : { participant: options.participant }),
      ...(options.channel === undefined ? {} : { channel: options.channel }),
      ...(options.ifRevision === undefined ? {} : { ifRevision: options.ifRevision }),
      change,
    },
  });
}

async function makePage(title: string): Promise<string> {
  const reply = await submit({ kind: 'create_page', title, visibility: 'private' });
  assert.equal(reply.status, 201, JSON.stringify(reply.json));
  return reply.json['subjectId'] as string;
}

describe('admisión de un agente', () => {
  it('el dueño admite a Cotito como participante agente', async () => {
    const reply = await call('/agents', {
      method: 'POST',
      body: { id: COTITO, name: 'Cotito' },
    });
    assert.equal(reply.status, 201, JSON.stringify(reply.json));
    assert.equal(reply.json['kind'], 'agent');
  });

  it('no se admite dos veces al mismo agente', async () => {
    const reply = await call('/agents', { method: 'POST', body: { id: COTITO, name: 'Cotito' } });
    assert.equal(reply.status, 409);
  });
});

describe('credenciales', () => {
  it('emitir devuelve el secreto una sola vez', async () => {
    const issued = await call('/agents/credentials', {
      method: 'POST',
      body: { participant: COTITO, scopes: ['read', 'write'], label: 'bibliotecario' },
    });
    assert.equal(issued.status, 201, JSON.stringify(issued.json));
    assert.match(issued.json['secret'] as string, /^vera_ag_/);

    // @guarantee TheSecretIsShownOnce: al listarlas no vuelve a aparecer.
    const listed = await call('/agents/credentials');
    const rows = listed.json as unknown as Record<string, unknown>[];
    const mine = rows.find((row) => row['id'] === issued.json['id']);
    assert.ok(mine !== undefined, 'la credencial debería estar listada');
    assert.equal(mine['secret'], undefined, 'el secreto no puede volver a leerse');
  });

  it('el dueño puede cambiar el alias sin cambiar identidad ni permisos', async () => {
    const issued = await call('/agents/credentials', {
      method: 'POST',
      body: { participant: COTITO, scopes: ['read'], label: 'alias anterior' },
    });
    const id = issued.json['id'] as string;
    const renamed = await call(`/agents/credentials/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { label: 'Cotito lector' },
    });
    assert.equal(renamed.status, 200, JSON.stringify(renamed.json));
    assert.equal(renamed.json['label'], 'Cotito lector');
    assert.equal(renamed.json['participant'], COTITO);
    assert.deepEqual(renamed.json['scopes'], ['read']);
    assert.equal(renamed.json['id'], id);
  });

  it('el alias no puede quedar vacío', async () => {
    const issued = await call('/agents/credentials', {
      method: 'POST',
      body: { participant: COTITO, scopes: ['read'], label: 'con nombre' },
    });
    const renamed = await call(`/agents/credentials/${encodeURIComponent(String(issued.json['id']))}`, {
      method: 'PATCH',
      body: { label: '   ' },
    });
    assert.equal(renamed.status, 400);
  });

  it('el dueño puede ampliar y reducir alcances sin repartir otro secreto', async () => {
    const issued = await call('/agents/credentials', {
      method: 'POST',
      body: { participant: COTITO, scopes: ['read', 'write'], label: 'editable' },
    });
    const id = String(issued.json['id']);
    const secret = String(issued.json['secret']);
    const expanded = await call(`/agents/credentials/${encodeURIComponent(id)}`, {
      method: 'PATCH', body: { scopes: ['read', 'write', 'discard'] },
    });
    assert.equal(expanded.status, 200, JSON.stringify(expanded.json));
    assert.deepEqual(expanded.json['scopes'], ['discard', 'read', 'write']);
    assert.deepEqual((await call('/agents/whoami', { secret })).json['scopes'], ['discard', 'read', 'write']);

    const reduced = await call(`/agents/credentials/${encodeURIComponent(id)}`, {
      method: 'PATCH', body: { scopes: ['read'] },
    });
    assert.equal(reduced.status, 200, JSON.stringify(reduced.json));
    assert.deepEqual(reduced.json['scopes'], ['read']);
  });

  it('cada escritura conserva la concesión que la admitió aunque después cambie', async () => {
    const issued = await call('/agents/credentials', {
      method: 'POST',
      body: { participant: COTITO, scopes: ['read', 'write'], label: 'dictado mediado' },
    });
    const id = String(issued.json['id']);
    const secret = String(issued.json['secret']);
    const page = await makePage('Autorización histórica');
    const written = await submit({
      kind: 'create_block', page, parent: null, position: 0, content: 'Herbert por Cotito',
    }, { secret });
    assert.equal(written.status, 201, JSON.stringify(written.json));

    assert.equal((await call(`/agents/credentials/${encodeURIComponent(id)}`, {
      method: 'PATCH', body: { label: 'nombre posterior', scopes: ['read'] },
    })).status, 200);
    assert.equal((await call(`/agents/credentials/${encodeURIComponent(id)}/revoke`, {
      method: 'POST',
    })).status, 200);

    const history = await call(`/blocks/${encodeURIComponent(String(written.json['subjectId']))}/history`);
    assert.equal(history.status, 200, JSON.stringify(history.json));
    const state = (history.json['states'] as Array<Record<string, unknown>>)[0];
    const authorization = state?.['authorization'] as Record<string, unknown>;
    assert.deepEqual(authorization, {
      credentialId: id,
      credentialLabel: 'dictado mediado',
      scopes: ['read', 'write'],
      authorizedBy: OWNER,
      authorizedByName: 'Dueña',
      oauthGrantId: null,
      oauthClientId: null,
      oauthClientName: null,
      recordedAt: authorization['recordedAt'],
    });
    assert.equal(typeof authorization['recordedAt'], 'number');
  });

  it('discard no se concede sin write ni se deja una credencial vacía', async () => {
    const issued = await call('/agents/credentials', {
      method: 'POST',
      body: { participant: COTITO, scopes: ['read'], label: 'lector' },
    });
    const path = `/agents/credentials/${encodeURIComponent(String(issued.json['id']))}`;
    assert.equal((await call(path, { method: 'PATCH', body: { scopes: ['discard'] } })).status, 400);
    assert.equal((await call(path, { method: 'PATCH', body: { scopes: [] } })).status, 400);
  });

  it('una llave de captura no se convierte en una credencial MCP', async () => {
    const issued = await call('/agents/credentials', {
      method: 'POST',
      body: { participant: COTITO, scopes: ['capture'], label: 'Vera Clip' },
    });
    const path = `/agents/credentials/${encodeURIComponent(String(issued.json['id']))}`;
    const changed = await call(path, { method: 'PATCH', body: { scopes: ['read', 'write'] } });
    assert.equal(changed.status, 400);
    assert.match(String(changed.json['error']), /captura/);
  });

  it('capture deposita por su puerta pero no abre páginas ni operaciones', async () => {
    const designs = JSON.stringify({
      format: 'vera.designs', version: 3, active: 'design:clip', common: [],
      designs: [{ id: 'design:clip', name: 'Clip', tokens: [
        { name: '--bg', light: '#f4f1ec', dark: '#181614' },
      ] }],
    });
    assert.equal((await call('/workspace', { method: 'PUT', body: { designTokens: designs } })).status, 200);
    const issued = await call('/agents/credentials', {
      method: 'POST',
      body: { participant: COTITO, scopes: ['capture'], label: 'clipper' },
    });
    assert.equal(issued.status, 201, JSON.stringify(issued.json));
    const secret = issued.json['secret'] as string;
    const captured = await call('/captures', {
      method: 'POST', secret,
      body: {
        kind: 'selection', title: 'Fuente capturada', url: 'https://example.com/capture',
        content: 'Texto capturado', capturedAt: '2026-09-16T12:00:00Z', idempotencyKey: 'capture-authority-test',
      },
    });
    assert.equal(captured.status, 202, JSON.stringify(captured.json));
    const referencePage = await call(`/pages/${encodeURIComponent(String(captured.json['page']))}`);
    const properties = referencePage.json['properties'] as Array<{ key: string; value: string }>;
    assert.equal(properties.find((one) => one.key === 'tipo')?.value, 'Referencia');
    assert.equal(properties.find((one) => one.key === 'clase')?.value, 'página web');
    assert.equal(properties.find((one) => one.key === 'fuente')?.value, 'vera-clip');
    assert.equal(properties.find((one) => one.key === 'url')?.value, 'https://example.com/capture');
    const appearance = await call('/public-designs', { secret });
    assert.equal(appearance.status, 200, JSON.stringify(appearance.json));
    assert.deepEqual(JSON.parse(String(appearance.json['designTokens'])), JSON.parse(designs));
    assert.equal((await call('/pages', { secret })).status, 403);
    assert.equal((await submit(
      { kind: 'create_page', title: 'No autorizada por capture', visibility: 'private' },
      { secret, participant: COTITO },
    )).status, 403);
  });

  it('reúne por DOI el artículo y sus fragmentos en una referencia bibliográfica', async () => {
    const issued = await call('/agents/credentials', {
      method: 'POST', body: { participant: COTITO, scopes: ['capture'], label: 'clip bibliográfico' },
    });
    const secret = String(issued.json['secret']);
    const article = await call('/captures', {
      method: 'POST', secret,
      body: {
        kind: 'article', title: 'Título del navegador', url: 'https://publisher.example/paper?utm_source=mail',
        content: 'Cuerpo completo del artículo', capturedAt: '2026-12-12T12:00:00Z', idempotencyKey: 'academic-page',
        reference: {
          kind: 'academic-article', title: 'A citable paper', url: 'https://publisher.example/paper',
          canonicalUrl: 'https://publisher.example/paper', authors: ['Ada Lovelace', 'Alan Kay'],
          publication: 'Journal of Humane Computing', publisher: 'Example Press', publishedAt: '2026-11-01',
          doi: '10.1234/vera.1', abstract: 'A concise abstract.', keywords: ['HCI', 'sovereignty'],
          language: 'en', accessedAt: '2026-12-12T12:00:00Z',
        },
      },
    });
    assert.equal(article.status, 202, JSON.stringify(article.json));
    const fragment = await call('/captures', {
      method: 'POST', secret,
      body: {
        kind: 'selection', title: 'Otra representación', url: 'https://doi.org/10.1234/vera.1',
        content: 'Una afirmación citable', capturedAt: '2026-12-12T12:05:00Z', idempotencyKey: 'academic-fragment',
        reference: {
          kind: 'academic-article', title: 'A citable paper', url: 'https://doi.org/10.1234/vera.1',
          authors: ['Ada Lovelace', 'Alan Kay'], doi: '10.1234/vera.1', keywords: [],
          accessedAt: '2026-12-12T12:05:00Z',
        },
      },
    });
    assert.equal(fragment.status, 202, JSON.stringify(fragment.json));
    assert.equal(fragment.json['page'], article.json['page']);

    const page = await call(`/pages/${encodeURIComponent(String(article.json['page']))}`);
    const properties = page.json['properties'] as Array<{ key: string; value: string }>;
    const blocks = page.json['blocks'] as Array<{ content: string }>;
    assert.equal(properties.find((one) => one.key === 'clase')?.value, 'artículo académico');
    assert.equal(properties.find((one) => one.key === 'doi')?.value, '10.1234/vera.1');
    assert.equal(properties.find((one) => one.key === 'autor')?.value, 'Ada Lovelace, Alan Kay');
    assert.equal(properties.find((one) => one.key === 'consultado')?.value, '2026-12-12T12:05:00.000Z');
    assert.ok(properties.some((one) => one.key === 'resumen' && one.value === 'A concise abstract.'));
    assert.ok(blocks.some((one) => one.content === 'Cuerpo completo del artículo'));
    assert.ok(blocks.some((one) => one.content === 'Una afirmación citable'));
  });

  it('una persona no recibe credencial: no se autentica con un token', async () => {
    const reply = await call('/agents/credentials', {
      method: 'POST',
      body: { participant: OWNER, scopes: ['read'] },
    });
    assert.equal(reply.status, 400);
  });

  it('un alcance inventado no se acepta en silencio', async () => {
    const reply = await call('/agents/credentials', {
      method: 'POST',
      body: { participant: COTITO, scopes: ['read', 'publicar'] },
    });
    assert.equal(reply.status, 400);
  });

  // @invariant SovereignOwnerCredentials: el consentimiento del dueño no es
  // transitivo. Si un agente pudiera emitir credenciales, no significaría nada.
  it('un agente no puede emitirse otra credencial', async () => {
    const issued = await call('/agents/credentials', {
      method: 'POST',
      body: { participant: COTITO, scopes: ['read', 'write'] },
    });
    const secret = issued.json['secret'] as string;

    const reply = await call('/agents/credentials', {
      method: 'POST',
      secret,
      body: { participant: COTITO, scopes: ['read', 'write', 'discard'] },
    });
    assert.equal(reply.status, 403);
  });
});

describe('preferencias visuales por identidad', () => {
  it('cada participante recupera sus propias elecciones en cualquier cliente', async () => {
    const agent = 'participant:visual-agent';
    const admitted = await call('/agents', {
      method: 'POST',
      body: { id: agent, name: 'Agente visual' },
    });
    assert.equal(admitted.status, 201, JSON.stringify(admitted.json));
    const issued = await call('/agents/credentials', {
      method: 'POST',
      body: { participant: agent, scopes: ['read'], label: 'preferencias' },
    });
    const secret = issued.json['secret'] as string;

    const ownerSaved = await call('/workspace', {
      method: 'PUT',
      body: { graphJournals: false, frontMatterOpen: true },
    });
    assert.equal(ownerSaved.status, 200, JSON.stringify(ownerSaved.json));
    const agentSaved = await call('/workspace', {
      method: 'PUT', secret,
      body: { graphJournals: true, frontMatterOpen: false },
    });
    assert.equal(agentSaved.status, 200, JSON.stringify(agentSaved.json));

    const ownerWorkspace = await call('/workspace');
    const agentWorkspace = await call('/workspace', { secret });
    assert.equal(ownerWorkspace.json['graphJournals'], false);
    assert.equal(ownerWorkspace.json['frontMatterOpen'], true);
    assert.equal(agentWorkspace.json['graphJournals'], true);
    assert.equal(agentWorkspace.json['frontMatterOpen'], false);
  });
});

describe('la identidad sale de la credencial', () => {
  let secret: string;

  before(async () => {
    const issued = await call('/agents/credentials', {
      method: 'POST',
      body: { participant: COTITO, scopes: ['read', 'write'], label: 'para escribir' },
    });
    secret = issued.json['secret'] as string;
  });

  it('quien presenta la credencial es quien ella nombra', async () => {
    const reply = await call('/agents/whoami', { secret });
    assert.equal(reply.json['participant'], COTITO);
    assert.equal(reply.json['kind'], 'agent');
    assert.deepEqual(reply.json['scopes'], ['read', 'write']);
  });

  // El agujero que esto cierra: antes, el cuerpo declaraba su participante.
  it('una credencial no puede escribir como otro participante', async () => {
    const reply = await submit(
      { kind: 'create_page', title: 'Suplantada', visibility: 'private' },
      { secret, participant: OWNER },
    );
    assert.equal(reply.status, 403, JSON.stringify(reply.json));
    assert.match(reply.json['reason'] as string, /no como/);
  });

  it('sin credencial tampoco se puede escribir como el agente', async () => {
    const reply = await submit(
      { kind: 'create_page', title: 'Falsa autoría', visibility: 'private' },
      { participant: COTITO },
    );
    assert.equal(reply.status, 403, JSON.stringify(reply.json));
  });

  it('un secreto que no existe no escribe', async () => {
    const reply = await submit(
      { kind: 'create_page', title: 'Sin credencial', visibility: 'private' },
      { secret: 'vera_ag_inventado' },
    );
    assert.equal(reply.status, 401);
  });

  // @invariant ChannelFollowsParticipantKind: la procedencia no se elige.
  it('un agente no puede presentar su generación como texto tecleado', async () => {
    const page = await makePage('Canal del agente');
    const reply = await submit(
      { kind: 'create_block', page, parent: null, position: 0, content: 'generado' },
      { secret, channel: 'typed_text' },
    );
    assert.equal(reply.status, 201, JSON.stringify(reply.json));

    // No se rechaza: se corrige. El canal lo decide qué es quien escribe.
    const ops = (await call('/ops')) as Reply;
    const rows = ops.json as unknown as Record<string, unknown>[];
    const mine = rows.find((row) => row['subjectId'] === reply.json['subjectId']);
    assert.equal(mine?.['channel'], 'agent_generation');
  });
});

describe('el alcance se comprueba en cada cambio', () => {
  let sinBorrar: string;
  let conBorrar: string;
  let page: string;

  before(async () => {
    page = await makePage('Alcances');
    sinBorrar = (
      await call('/agents/credentials', {
        method: 'POST',
        body: { participant: COTITO, scopes: ['read', 'write'], label: 'sin borrar' },
      })
    ).json['secret'] as string;
    conBorrar = (
      await call('/agents/credentials', {
        method: 'POST',
        body: { participant: COTITO, scopes: ['read', 'write', 'discard'], label: 'con borrar' },
      })
    ).json['secret'] as string;
  });

  it('escribir no implica borrar', async () => {
    const created = await submit(
      { kind: 'create_block', page, parent: null, position: 0, content: 'efímero' },
      { secret: sinBorrar },
    );
    const block = created.json['subjectId'] as string;

    const refused = await submit({ kind: 'remove_block', block }, { secret: sinBorrar });
    assert.equal(refused.status, 403, JSON.stringify(refused.json));
    assert.match(refused.json['reason'] as string, /discard/);

    // @guarantee RefusalsSayWhy: la misma credencial con alcance sí puede.
    const allowed = await submit({ kind: 'remove_block', block }, { secret: conBorrar });
    assert.equal(allowed.status, 201, JSON.stringify(allowed.json));
  });

  it('una credencial sin write no escribe', async () => {
    const soloLeer = (
      await call('/agents/credentials', {
        method: 'POST',
        body: { participant: COTITO, scopes: ['read'], label: 'sólo lectura' },
      })
    ).json['secret'] as string;

    const reply = await submit(
      { kind: 'create_block', page, parent: null, position: 0, content: 'no' },
      { secret: soloLeer },
    );
    assert.equal(reply.status, 403);
    assert.match(reply.json['reason'] as string, /write/);
  });
});

describe('la escritura agente conserva el árbol de bloques', () => {
  let secret: string;
  let page: string;

  before(async () => {
    secret = (
      await call('/agents/credentials', {
        method: 'POST',
        body: { participant: COTITO, scopes: ['read', 'write'], label: 'estructura' },
      })
    ).json['secret'] as string;
    page = await makePage('Gramática estructural');
  });

  it('rechaza un outline Markdown escondido dentro de un bloque generado', async () => {
    const reply = await submit({
      kind: 'create_block', page, parent: null, position: 0,
      content: '# Sección\n- primera idea\n- segunda idea',
    }, { secret });
    assert.equal(reply.status, 422, JSON.stringify(reply.json));
    assert.match(reply.json['reason'] as string, /outline Markdown|parent/);
  });

  it('acepta la misma estructura como bloques estables con padre y posición', async () => {
    const root = await submit({
      kind: 'create_block', page, parent: null, position: 0, content: '# Sección',
    }, { secret });
    assert.equal(root.status, 201, JSON.stringify(root.json));
    const child = await submit({
      kind: 'create_block', page, parent: root.json['subjectId'], position: 0, content: 'Primera idea',
    }, { secret });
    assert.equal(child.status, 201, JSON.stringify(child.json));
  });

  it('permite ejemplos estructurales dentro de código cercado', async () => {
    const reply = await submit({
      kind: 'create_block', page, parent: null, position: 1,
      content: '```markdown\n# Ejemplo\n- no es estructura de Vera\n```',
    }, { secret });
    assert.equal(reply.status, 201, JSON.stringify(reply.json));
  });

  it('tampoco puede aplanar al corregir un bloque propio', async () => {
    const created = await submit({
      kind: 'create_block', page, parent: null, position: 2, content: 'Texto corregible',
    }, { secret });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const block = created.json['subjectId'] as string;
    const read = await call(`/pages/${encodeURIComponent(page)}?stage=readable`);
    const revision = (read.json['blocks'] as { stableId: string; revision: string }[])
      .find((one) => one.stableId === block)?.revision;
    assert.ok(revision !== undefined, JSON.stringify(read.json));
    const edited = await submit({
      kind: 'edit_block', block, content: '## Uno\n- Dos',
    }, { secret, ifRevision: revision });
    assert.equal(edited.status, 422, JSON.stringify(edited.json));
    assert.match(edited.json['reason'] as string, /outline Markdown|parent/);
  });

  it('rechaza el lote entero si uno de sus bloques aplana el outline', async () => {
    const before = (await call(`/pages/${encodeURIComponent(page)}`)).json['blocks'] as Record<string, unknown>[];
    const reply = await call('/operations/batch', {
      method: 'POST', secret,
      body: {
        originId: 'agent-structure:atomic-refusal',
        changes: [
          { kind: 'create_block', page, parent: null, position: 2, content: 'No debe quedar' },
          { kind: 'create_block', page, parent: null, position: 3, content: '## Uno\n## Dos' },
        ],
      },
    });
    assert.equal(reply.status, 422, JSON.stringify(reply.json));
    const after = (await call(`/pages/${encodeURIComponent(page)}`)).json['blocks'] as Record<string, unknown>[];
    assert.equal(after.length, before.length, 'ningún prefijo del lote rechazado debe aplicarse');
    assert.ok(!after.some((block) => block['content'] === 'No debe quedar'));
  });

  it('no impone la gramática del operador a la escritura humana', async () => {
    const reply = await submit({
      kind: 'create_block', page, parent: null, position: 2,
      content: '## Apunte literal\n- conservado tal como Herbert lo escribió',
    });
    assert.equal(reply.status, 201, JSON.stringify(reply.json));
  });
});

describe('retirar una credencial', () => {
  it('la primera escritura posterior ya no pasa, y lo escrito antes sigue', async () => {
    const issued = await call('/agents/credentials', {
      method: 'POST',
      body: { participant: COTITO, scopes: ['read', 'write'], label: 'a retirar' },
    });
    const secret = issued.json['secret'] as string;
    const page = await makePage('Retirada');

    const before = await submit(
      { kind: 'create_block', page, parent: null, position: 0, content: 'escrito antes' },
      { secret },
    );
    assert.equal(before.status, 201);

    const revoked = await call(`/agents/credentials/${issued.json['id'] as string}/revoke`, {
      method: 'POST',
    });
    assert.equal(revoked.status, 200);
    assert.equal(revoked.json['status'], 'revoked');

    // @invariant RevocationTakesEffectAtOnce
    const after = await submit(
      { kind: 'create_block', page, parent: null, position: 1, content: 'escrito después' },
      { secret },
    );
    assert.equal(after.status, 401, JSON.stringify(after.json));

    // @invariant WithdrawalLeavesTheWorkStanding: lo aplicado no se retracta.
    const view = await call(`/pages/${encodeURIComponent(page)}`);
    const blocks = view.json['blocks'] as Record<string, unknown>[];
    assert.ok(
      blocks.some((block) => block['content'] === 'escrito antes'),
      'retirar el acceso no deshace lo que ya se escribió',
    );

    /*
     * Y tampoco lee.
     *
     * Retirar una credencial no reducía nada: la lectura caía al dueño cuando el
     * secreto no resolvía, así que el cliente retirado seguía leyendo el corpus
     * entero, y el registro de exposición atribuía esas lecturas al dueño. La
     * revocación era una operación sin efecto sobre lo único que esa credencial
     * podía hacer.
     */
    const read = await call(`/pages/${encodeURIComponent(page)}`, { secret });
    assert.equal(read.status, 401, JSON.stringify(read.json));
  });

  it('renueva una llave de forma atómica y muestra el secreto sustituto una sola vez', async () => {
    // @invariant RotationReplacesRatherThanReveals
    const issued = await call('/agents/credentials', {
      method: 'POST', body: { participant: COTITO, scopes: ['read', 'write'], label: 'rotatoria' },
    });
    const previousSecret = String(issued.json['secret']);
    const selfRotation = await call(`/agents/credentials/${encodeURIComponent(String(issued.json['id']))}/rotate`, {
      method: 'POST', body: {}, secret: previousSecret,
    });
    assert.equal(selfRotation.status, 403, 'el agente no renueva su propia autoridad');
    const rotated = await call(`/agents/credentials/${encodeURIComponent(String(issued.json['id']))}/rotate`, {
      method: 'POST', body: {},
    });
    assert.equal(rotated.status, 201, JSON.stringify(rotated.json));
    assert.equal((rotated.json['revoked'] as any).status, 'revoked');
    assert.deepEqual((rotated.json['credential'] as any).scopes, ['read', 'write']);
    const nextSecret = String(rotated.json['secret']);
    assert.notEqual(nextSecret, previousSecret);
    assert.equal((await call('/pages', { secret: previousSecret })).status, 401);
    assert.equal((await call('/pages', { secret: nextSecret })).status, 200);
    const listed = await call('/agents/credentials');
    assert.equal(JSON.stringify(listed.json).includes(nextSecret), false);
  });
});

describe('perfil navegable del participante', () => {
  it('separa la identidad operativa, la página semántica y la autoridad humana', async () => {
    const semantic = await makePage('Cotito');
    const typed = await submit({
      kind: 'set_property', page: semantic, propertyKey: 'tipo', propertyValue: 'agente',
    });
    assert.equal(typed.status, 201, JSON.stringify(typed.json));
    const linked = await submit({
      kind: 'set_property',
      page: semantic,
      propertyKey: 'identidad participante',
      propertyValue: COTITO,
    });
    assert.equal(linked.status, 201, JSON.stringify(linked.json));

    const reply = await call(`/participants/${encodeURIComponent(COTITO)}`);
    assert.equal(reply.status, 200, JSON.stringify(reply.json));
    assert.deepEqual(reply.json['participant'], {
      id: COTITO,
      name: 'Cotito',
      kind: 'agent',
      status: 'active',
    });
    assert.deepEqual(reply.json['semanticPages'], [{ id: semantic, title: 'Cotito' }]);
    assert.deepEqual(reply.json['semanticCandidates'], [{ id: semantic, title: 'Cotito' }]);
    assert.equal(reply.json['canLinkSemanticIdentity'], true);
    const authorization = reply.json['authorization'] as {
      authorizedBy: { id: string; name: string; kind: string; status: string }[];
      credentials: { active: number; revoked: number };
      credentialList: Array<{ participant: string; scopes: string[]; secret?: string }>;
      canManage: boolean;
    };
    assert.deepEqual(authorization.authorizedBy, [{
      id: OWNER, name: 'Dueña', kind: 'human', status: 'active',
    }]);
    assert.ok(authorization.credentials.active > 0);
    assert.ok(authorization.credentials.revoked > 0);
    assert.equal(authorization.canManage, true);
    assert.ok(authorization.credentialList.every((one) => one.participant === COTITO));
    assert.ok(authorization.credentialList.some((one) => one.scopes.includes('read')));
    assert.ok(authorization.credentialList.every((one) => one.secret === undefined));

    const humanPage = await makePage('Dueña');
    const humanTyped = await submit({
      kind: 'set_property', page: humanPage, propertyKey: 'tipo', propertyValue: 'Persona',
    });
    assert.equal(humanTyped.status, 201, JSON.stringify(humanTyped.json));
    const human = await call(`/participants/${encodeURIComponent(OWNER)}`);
    assert.equal(human.status, 200);
    assert.equal(human.json['authorization'], null);
    assert.deepEqual(human.json['semanticCandidates'], [{ id: humanPage, title: 'Dueña' }]);
    assert.equal(human.json['canLinkSemanticIdentity'], true);
  });

  it('no inventa perfiles para identidades desconocidas', async () => {
    const reply = await call(`/participants/${encodeURIComponent('participant:nadie')}`);
    assert.equal(reply.status, 404);
  });
});

describe('una credencial que no vale se rechaza, no asciende', () => {
  // El agujero era éste: presentar una llave que no abre daba lo mismo que no
  // presentar ninguna, y no presentar ninguna es el dueño. Leer se pone al día
  // con escribir, que devuelve 401 desde el primer día.
  it('un secreto inventado no lee como el dueño', async () => {
    const answer = await call('/pages', { secret: 'vera_ag_esto_no_existe' });
    assert.equal(answer.status, 401, JSON.stringify(answer.json));
  });

  it('sin credencial se sigue leyendo, que es lo que hoy es cierto en casa', async () => {
    const answer = await call('/pages');
    assert.equal(answer.status, 200);
  });

  it('con una credencial buena se lee', async () => {
    const issued = await call('/agents/credentials', {
      method: 'POST',
      body: { participant: COTITO, scopes: ['read'], label: 'para leer' },
    });
    const answer = await call('/pages', { secret: issued.json['secret'] as string });
    assert.equal(answer.status, 200, JSON.stringify(answer.json));
  });
});

describe('lo generado se distingue de lo escrito', () => {
  let secret: string;
  let page: string;

  before(async () => {
    secret = (
      await call('/agents/credentials', {
        method: 'POST',
        body: { participant: COTITO, scopes: ['read', 'write'], label: 'autoría' },
      })
    ).json['secret'] as string;
    page = await makePage('Autoría');
  });

  // @invariant GeneratedContentIsAlwaysDistinguishable
  it('cada bloque dice de qué mano salió', async () => {
    const mine = await submit(
      { kind: 'create_block', page, parent: null, position: 0, content: 'lo escribí yo' },
      {},
    );
    const theirs = await submit(
      { kind: 'create_block', page, parent: null, position: 1, content: 'lo generó Cotito' },
      { secret },
    );

    const view = await call(`/pages/${encodeURIComponent(page)}`);
    const hands = view.json['authorship'] as Record<string, { participant: string; channel: string }>;

    assert.equal(hands[mine.json['subjectId'] as string]?.participant, OWNER);
    assert.equal(hands[mine.json['subjectId'] as string]?.channel, 'typed_text');
    assert.equal(hands[theirs.json['subjectId'] as string]?.participant, COTITO);
    assert.equal(hands[theirs.json['subjectId'] as string]?.channel, 'agent_generation');
  });

  // @invariant AuthorshipFollowsTheLastWord
  it('reescribir traspasa la mano a quien reescribió', async () => {
    const created = await submit(
      { kind: 'create_block', page, parent: null, position: 2, content: 'mío al nacer' },
      {},
    );
    const block = created.json['subjectId'] as string;

    const before = await call(`/pages/${encodeURIComponent(page)}?stage=readable`);
    const revision = (before.json['blocks'] as { stableId: string; revision: string }[])
      .find((one) => one.stableId === block)?.revision;
    assert.ok(revision !== undefined, JSON.stringify(before.json));

    await submit(
      { kind: 'edit_block', block, content: 'reescrito por el bibliotecario' },
      { secret, ifRevision: revision },
    );

    const view = await call(`/pages/${encodeURIComponent(page)}`);
    const hands = view.json['authorship'] as Record<string, { participant: string }>;
    assert.equal(
      hands[block]?.participant,
      COTITO,
      'esas ya son palabras de Cotito, y el bloque tiene que decirlo',
    );
  });

  // rule MovingLeavesTheHandAlone: ordenar no es escribir.
  it('mover un bloque no cambia de quién son las palabras', async () => {
    const created = await submit(
      { kind: 'create_block', page, parent: null, position: 3, content: 'ordenable' },
      {},
    );
    const block = created.json['subjectId'] as string;

    const before = await call(`/pages/${encodeURIComponent(page)}?stage=readable`);
    const revision = (before.json['blocks'] as { stableId: string; revision: string }[])
      .find((one) => one.stableId === block)?.revision;
    assert.ok(revision !== undefined, JSON.stringify(before.json));

    const moved = await submit(
      { kind: 'move_block', block, page, parent: null, position: 0 },
      { secret, ifRevision: revision },
    );
    assert.equal(moved.status, 201, JSON.stringify(moved.json));

    const view = await call(`/pages/${encodeURIComponent(page)}`);
    const hands = view.json['authorship'] as Record<string, { participant: string }>;
    assert.equal(
      hands[block]?.participant,
      OWNER,
      'un bibliotecario que archiva no ha escrito una palabra',
    );
  });
});
