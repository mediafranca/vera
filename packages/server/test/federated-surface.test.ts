import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';

import { listen } from '../src/server.ts';
import { verifySurfaceManifest, type SurfaceManifest } from '../src/federated-surface.ts';

const roots = [
  mkdtempSync(join(tmpdir(), 'vera-federation-source-')),
  mkdtempSync(join(tmpdir(), 'vera-federation-subscriber-')),
];
const servers: ReturnType<typeof listen>[] = [];
const sourceAlias = createServer(async (request, response) => {
  const upstream = await fetch(`http://127.0.0.1:4391${request.url ?? '/'}`, {
    method: request.method ?? 'GET',
    headers: request.headers.authorization === undefined ? {} : { authorization: request.headers.authorization },
  });
  response.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json' });
  response.end(Buffer.from(await upstream.arrayBuffer()));
});
let sourceAliasOrigin = '';

async function call(base: string, path: string, method = 'GET', body?: unknown, secret?: string) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json',
      ...(secret === undefined ? {} : { authorization: `Bearer ${secret}` }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, json: await response.json() as any };
}

async function constitute(base: string, label: string): Promise<SurfaceManifest> {
  const page = await call(base, '/operations', 'POST', {
    originId: `${label}:page`,
    change: { kind: 'create_page', title: `Superficie ${label}`, visibility: 'private' },
  });
  assert.equal(page.status, 201, JSON.stringify(page.json));
  const pageId = page.json.subjectId as string;
  assert.equal((await call(base, '/operations', 'POST', {
    originId: `${label}:property`,
    change: { kind: 'set_property', page: pageId, propertyKey: 'espacio', propertyValue: 'piloto' },
  })).status, 201);
  assert.equal((await call(base, '/shared-spaces', 'POST', {
    name: 'Piloto', slug: 'piloto', selectorKey: 'espacio', selectorValue: 'piloto',
  })).status, 201);
  const manifest = await call(base, '/shared-spaces/piloto/manifest');
  assert.equal(manifest.status, 200, JSON.stringify(manifest.json));
  assert.equal(verifySurfaceManifest(manifest.json as SurfaceManifest), true);
  return manifest.json as SurfaceManifest;
}

before(async () => {
  servers.push(
    listen({ port: 4391, databasePath: join(roots[0]!, 'vera.sqlite'), objectsRoot: join(roots[0]!, 'objects'),
      owner: { id: 'participant:source-owner', name: 'Fuente' } }),
    listen({ port: 4392, databasePath: join(roots[1]!, 'vera.sqlite'), objectsRoot: join(roots[1]!, 'objects'),
      owner: { id: 'participant:subscriber-owner', name: 'Suscriptora' } }),
  );
  await new Promise<void>((resolve) => sourceAlias.listen(0, '127.0.0.1', resolve));
  const address = sourceAlias.address();
  assert.ok(address !== null && typeof address !== 'string');
  sourceAliasOrigin = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await Promise.all(servers.map((server) => server.close()));
  sourceAlias.closeAllConnections();
  await new Promise<void>((resolve, reject) => sourceAlias.close((error) => error == null ? resolve() : reject(error)));
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe('banco reproducible de dos VERAs para F1', () => {
  it('mantiene identidades de fuente distintas en bases, almacenes y puertos separados', async () => {
    const source = await constitute('http://127.0.0.1:4391', 'fuente');
    const subscriber = await constitute('http://127.0.0.1:4392', 'suscriptora');
    assert.match(source.source.instance, /^vera:[0-9a-f-]{36}$/);
    assert.match(subscriber.source.instance, /^vera:[0-9a-f-]{36}$/);
    assert.notEqual(source.source.instance, subscriber.source.instance);
    assert.notEqual(source.digest.value, subscriber.digest.value);
    assert.equal(source.pages.length, 1);
    assert.equal(subscriber.pages.length, 1);
  });

  it('F2 acepta una invitación, materializa una réplica separada y avanza por cursor', async () => {
    // @invariant InvitationCapabilityDoesNotBecomeCorpusCredential
    // @invariant ReplicaRemainsOutsideTheLocalGraph
    // @invariant FreshnessIsVisible
    const sourceBase = 'http://127.0.0.1:4391';
    const subscriberBase = 'http://127.0.0.1:4392';
    const sourceManifest = await call(sourceBase, '/shared-spaces/piloto/manifest');
    const sourcePage = sourceManifest.json.pages[0].id as string;
    const issued = await call(sourceBase, '/shared-spaces/piloto/federation-invitations', 'POST', {});
    assert.equal(issued.status, 201, JSON.stringify(issued.json));
    assert.match(issued.json.secret, /^vera_follow_/);
    assert.equal((await call(sourceBase, '/pages', 'GET', undefined, issued.json.secret)).status, 401,
      'la capacidad federada no abre el corpus general');
    const listedInvitations = await call(sourceBase, '/shared-spaces/piloto/federation-invitations');
    assert.equal(JSON.stringify(listedInvitations.json).includes(issued.json.secret), false,
      'el secreto no vuelve a salir del listado');

    const followed = await call(subscriberBase, '/federation/subscriptions', 'POST', {
      sourceOrigin: sourceBase,
      slug: 'piloto',
      secret: issued.json.secret,
    });
    assert.equal(followed.status, 201, JSON.stringify(followed.json));
    assert.equal(followed.json.subscription.sourceInstance, sourceManifest.json.source.instance);
    assert.equal(followed.json.pages[0].id, sourcePage);
    const subscription = followed.json.subscription.id as string;

    const localPages = await call(subscriberBase, '/pages');
    assert.equal(localPages.json.some((page: { title: string }) => page.title === 'Superficie fuente'), false,
      'la réplica federada no se hace pasar por una página local aunque sus IDs puedan coincidir entre grafos');
    assert.equal(followed.json.pages[0].title, 'Superficie fuente');

    const changed = await call(sourceBase, '/operations', 'POST', {
      originId: 'f2:new-block',
      change: { kind: 'create_block', page: sourcePage, parent: null, position: 2, content: 'Cambio después del snapshot' },
    });
    assert.equal(changed.status, 201, JSON.stringify(changed.json));
    const delta = await call(sourceBase,
      `/federation/surfaces/piloto/changes?after=${followed.json.subscription.observedCursor}`,
      'GET', undefined, issued.json.secret);
    assert.equal(delta.status, 200, JSON.stringify(delta.json));
    assert.ok(delta.json.operations.length > 0);
    assert.ok(delta.json.operations.every((operation: { sequence: number }) =>
      operation.sequence > followed.json.subscription.observedCursor));
    const refreshed = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscription)}/refresh`, 'POST', {});
    assert.equal(refreshed.status, 200, JSON.stringify(refreshed.json));
    assert.ok(refreshed.json.subscription.observedCursor > followed.json.subscription.observedCursor);
    assert.ok(refreshed.json.pages[0].blocks.some((block: { content: string }) =>
      block.content === 'Cambio después del snapshot'));

    // @invariant ASourceOriginChangesOnlyAfterIdentityProof
    const previousCursor = refreshed.json.subscription.observedCursor;
    const moved = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscription)}/source`, 'POST', {
        sourceOrigin: sourceAliasOrigin,
      });
    assert.equal(moved.status, 200, JSON.stringify(moved.json));
    assert.equal(moved.json.subscription.sourceOrigin, sourceAliasOrigin);
    assert.equal(moved.json.subscription.sourceInstance, followed.json.subscription.sourceInstance);
    assert.equal(moved.json.subscription.sourceSurface, followed.json.subscription.sourceSurface);
    assert.equal(moved.json.subscription.observedCursor, previousCursor);
    assert.equal((await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscription)}/refresh`, 'POST', {})).status, 200);

    // @invariant NetworkFailureNamesTheUnreachableOrigin
    const unreachable = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscription)}/source`, 'POST', {
        sourceOrigin: 'http://127.0.0.1:4399',
      });
    assert.equal(unreachable.status, 409);
    assert.match(unreachable.json.error, /fuente http:\/\/127\.0\.0\.1:4399 rechazó la conexión/);
    assert.doesNotMatch(unreachable.json.error, /fetch failed/i);
    assert.equal(unreachable.json.subscription.sourceOrigin, sourceAliasOrigin,
      'una dirección no verificada no reemplaza el origen vigente');

    const invitation = issued.json.invitation.id as string;
    assert.equal((await call(sourceBase,
      `/federation-invitations/${encodeURIComponent(invitation)}`, 'DELETE')).status, 200);
    const refused = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscription)}/refresh`, 'POST', {});
    assert.equal(refused.status, 409);
    assert.equal(refused.json.subscription.status, 'active');
    assert.equal(refused.json.subscription.freshness, 'revoked');
  });
});
