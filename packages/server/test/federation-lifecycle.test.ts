import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { listen } from '../src/server.ts';
import { verifySurfaceManifest, type SurfaceManifest } from '../src/federated-surface.ts';
import { migrate, SCHEMA_VERSION } from '../../store/src/migrations.ts';
import { saveParticipant } from '../../store/src/store.ts';
import { createPortableHumanRootPackage } from '../src/portable-human-identity.ts';
import { createPairwiseHumanLinkPackage, importPairwiseHumanLink } from '../src/pairwise-human-identity.ts';

const roots = [
  mkdtempSync(join(tmpdir(), 'vera-lifecycle-source-')),
  mkdtempSync(join(tmpdir(), 'vera-lifecycle-subscriber-')),
];
const servers: ReturnType<typeof listen>[] = [];

async function call(base: string, path: string, method = 'GET', body?: unknown, secret?: string) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json',
      ...(secret === undefined ? {} : { authorization: `Bearer ${secret}` }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, json: await response.json() as any };
}

async function waitFor<T>(read: () => Promise<T>, accepts: (value: T) => boolean,
  timeoutMs = 2_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let value = await read();
  while (!accepts(value) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    value = await read();
  }
  assert.ok(accepts(value), 'la condición automática no se alcanzó antes del plazo');
  return value;
}

async function createSpaceWithPage(base: string, label: string, slug: string): Promise<{ manifest: SurfaceManifest; pageId: string }> {
  const page = await call(base, '/operations', 'POST', {
    originId: `${label}:page`,
    change: { kind: 'create_page', title: `Superficie ${label}`, visibility: 'private' },
  });
  assert.equal(page.status, 201, JSON.stringify(page.json));
  const pageId = page.json.subjectId as string;
  assert.equal((await call(base, '/operations', 'POST', {
    originId: `${label}:property`,
    change: { kind: 'set_property', page: pageId, propertyKey: 'espacio', propertyValue: slug },
  })).status, 201);
  assert.equal((await call(base, '/shared-spaces', 'POST', {
    name: label, slug, selectorKey: 'espacio', selectorValue: slug,
  })).status, 201);
  const manifest = await call(base, `/shared-spaces/${slug}/manifest`);
  assert.equal(manifest.status, 200, JSON.stringify(manifest.json));
  assert.equal(verifySurfaceManifest(manifest.json as SurfaceManifest), true);
  return { manifest: manifest.json as SurfaceManifest, pageId };
}

const sourceBase = 'http://127.0.0.1:4393';
const subscriberBase = 'http://127.0.0.1:4394';

before(() => {
  servers.push(
    listen({ port: 4393, databasePath: join(roots[0]!, 'vera.sqlite'), objectsRoot: join(roots[0]!, 'objects'),
      owner: { id: 'participant:source-owner', name: 'Fuente' } }),
    listen({ port: 4394, databasePath: join(roots[1]!, 'vera.sqlite'), objectsRoot: join(roots[1]!, 'objects'),
      owner: { id: 'participant:subscriber-owner', name: 'Suscriptora' } }),
  );
});

after(async () => {
  await Promise.all(servers.map((server) => server.close()));
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe('S5: freshness, revocación y detención', () => {
  let subscriptionId: string;
  let invitationId: string;

  it('sigue una superficie y arranca con freshness=current y lastSuccessAt', async () => {
    await createSpaceWithPage(sourceBase, 'Fuente', 'lifecycle');
    await createSpaceWithPage(subscriberBase, 'Suscriptora', 'local');
    const issued = await call(sourceBase, '/shared-spaces/lifecycle/federation-invitations', 'POST', {});
    assert.equal(issued.status, 201);
    invitationId = issued.json.invitation.id;

    const followed = await call(subscriberBase, '/federation/subscriptions', 'POST', {
      sourceOrigin: sourceBase, slug: 'lifecycle', secret: issued.json.secret,
    });
    assert.equal(followed.status, 201);
    subscriptionId = followed.json.subscription.id;
    assert.equal(followed.json.subscription.status, 'active');
    assert.equal(followed.json.subscription.freshness, 'current');
    assert.ok(followed.json.subscription.lastSuccessAt > 0);

    const retried = await call(subscriberBase, '/federation/subscriptions', 'POST', {
      sourceOrigin: sourceBase, slug: 'lifecycle', secret: issued.json.secret,
    });
    assert.equal(retried.status, 201, JSON.stringify(retried.json));
    assert.equal(retried.json.subscription.id, subscriptionId,
      'reintentar el mismo sobre devuelve la suscripción ya materializada');
    const subscriptions = await call(subscriberBase, '/federation/subscriptions');
    assert.equal(subscriptions.json.subscriptions.filter((one: { id: string }) => one.id === subscriptionId).length, 1);
  });

  it('un refresh exitoso mantiene freshness=current y avanza lastSuccessAt', async () => {
    const sourceManifest = await call(sourceBase, `/shared-spaces/lifecycle/manifest`);
    const sourcePage = sourceManifest.json.pages[0].id;
    await call(sourceBase, '/operations', 'POST', {
      originId: 'lifecycle:block-1',
      change: { kind: 'create_block', page: sourcePage, parent: null, position: 2, content: 'Bloque de prueba' },
    });
    const refreshed = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscriptionId)}/refresh`, 'POST', {});
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.json.subscription.status, 'active');
    assert.equal(refreshed.json.subscription.freshness, 'current');
    assert.ok(refreshed.json.subscription.lastSuccessAt > 0);
  });

  it('un refresh idempotente conserva cursor, observedOperation y freshness', async () => {
    const before = await call(subscriberBase, `/federation/subscriptions/${encodeURIComponent(subscriptionId)}`);
    const cursorBefore = before.json.subscription.observedCursor;
    const operationBefore = before.json.subscription.observedOperation;
    const refreshed = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscriptionId)}/refresh`, 'POST', {});
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.json.subscription.observedCursor, cursorBefore);
    assert.equal(refreshed.json.subscription.observedOperation, operationBefore,
      'observedOperation no retrocede cuando el cursor no avanza');
    assert.equal(refreshed.json.subscription.freshness, 'current');
  });

  it('revocar invitación marca freshness=revoked, no status=stale', async () => {
    // @invariant RevocationAndWithdrawalAreNotSynonyms
    assert.equal((await call(sourceBase,
      `/federation-invitations/${encodeURIComponent(invitationId)}`, 'DELETE')).status, 200);
    const refreshed = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscriptionId)}/refresh`, 'POST', {});
    assert.equal(refreshed.status, 409);
    assert.equal(refreshed.json.subscription.status, 'active');
    assert.equal(refreshed.json.subscription.freshness, 'revoked');
  });

  it('detener una suscripción pone status=stopped y freshness=stale', async () => {
    const stopped = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscriptionId)}/stop`, 'POST', {});
    assert.equal(stopped.status, 200);
    assert.equal(stopped.json.subscription.status, 'stopped');
    assert.equal(stopped.json.subscription.freshness, 'stale');
    const ordinary = await call(subscriberBase, '/federation/subscriptions');
    assert.equal(ordinary.json.subscriptions.some((one: { id: string }) => one.id === subscriptionId), false,
      'una superficie dejada de seguir no permanece en la administración cotidiana');
    const pages = await call(subscriberBase, '/federation/pages');
    assert.equal(pages.json.pages.some((one: { subscriptionId: string }) => one.subscriptionId === subscriptionId), false);
    const receipt = await call(subscriberBase, `/federation/subscriptions/${encodeURIComponent(subscriptionId)}`);
    assert.equal(receipt.json.subscription.status, 'stopped',
      'el recibo durable sigue disponible por su identidad explícita');
  });
});

describe('S5: los assets transitivos viajan con la página', () => {
  it('copia, sirve por la suscripción exacta y deja de servir tras el retiro', async () => {
    // PNG 1×1: basta una imagen real y pequeña para ejercer bytes, hash y MIME.
    const bytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    const uploaded = await fetch(`${sourceBase}/media`, {
      method: 'POST',
      headers: { 'content-type': 'image/png', 'x-filename': 'federada.png' },
      body: bytes,
    });
    assert.equal(uploaded.status, 201);
    const asset = await uploaded.json() as { path: string; mediaType: string };
    const { pageId } = await createSpaceWithPage(sourceBase, 'Assets', 'assets-transitivos');
    assert.equal((await call(sourceBase, '/operations', 'POST', {
      originId: 'assets-transitivos:block',
      change: { kind: 'create_block', page: pageId, parent: null, position: 0,
        content: `![Imagen federada](${asset.path})` },
    })).status, 201);

    const issued = await call(sourceBase,
      '/shared-spaces/assets-transitivos/federation-invitations', 'POST', {});
    const followed = await call(subscriberBase, '/federation/subscriptions', 'POST', {
      sourceOrigin: sourceBase, slug: 'assets-transitivos', secret: issued.json.secret,
    });
    assert.equal(followed.status, 201, JSON.stringify(followed.json));
    const subscription = followed.json.subscription.id as string;
    const detail = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscription)}`);
    assert.equal(detail.json.media.length, 1);
    const replicated = detail.json.media[0] as { url: string; path: string; mediaType: string };
    assert.equal(replicated.path, asset.path);
    assert.equal(replicated.mediaType, 'image/png');
    assert.match(replicated.url,
      new RegExp(`^/federation/subscriptions/${encodeURIComponent(subscription)}/media/[a-f0-9]{64}$`));

    const downloaded = await fetch(`${subscriberBase}${replicated.url}`);
    assert.equal(downloaded.status, 200);
    assert.equal(downloaded.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), bytes);

    assert.equal((await call(sourceBase,
      '/shared-spaces/assets-transitivos/withdraw', 'POST')).status, 200);
    assert.equal((await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscription)}/refresh`, 'POST', {})).status, 200);
    assert.equal((await fetch(`${subscriberBase}${replicated.url}`)).status, 404);
  });
});

describe('S5: retiro de páginas (left_selection)', () => {
  let subscriptionId: string;
  let sourcePage: string;

  it('una página fuera de la selección genera un retiro con left_selection', async () => {
    const { pageId } = await createSpaceWithPage(sourceBase, 'Retiro', 'retiro');
    sourcePage = pageId;
    const issued = await call(sourceBase, '/shared-spaces/retiro/federation-invitations', 'POST', {});
    const followed = await call(subscriberBase, '/federation/subscriptions', 'POST', {
      sourceOrigin: sourceBase, slug: 'retiro', secret: issued.json.secret,
    });
    assert.equal(followed.status, 201);
    subscriptionId = followed.json.subscription.id;
    assert.equal(followed.json.pages.length, 1);

    // Mover la página fuera de la selección
    await call(sourceBase, '/operations', 'POST', {
      originId: 'retiro:change-property',
      change: { kind: 'set_property', page: sourcePage, propertyKey: 'espacio', propertyValue: 'otro' },
    });
    const refreshed = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscriptionId)}/refresh`, 'POST', {});
    assert.equal(refreshed.status, 200);

    const detail = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscriptionId)}`);
    assert.equal(detail.json.pages.length, 0);
    assert.ok(detail.json.retirements.length > 0);
    assert.equal(detail.json.retirements[0].reason, 'left_selection');
    assert.equal(detail.json.retirements[0].sourcePageId, sourcePage);
  });
});

describe('S5: retiro de superficie (withdrawal)', () => {
  let subscriptionId: string;
  let invitationSecret: string;

  it('retirar la superficie marca status=withdrawn y purga autores, medios y credencial', async () => {
    // @invariant SurfaceWithdrawalPurgesBodyKeepsWitness
    const { pageId } = await createSpaceWithPage(sourceBase, 'Withdrawal', 'withdrawal');
    const issued = await call(sourceBase, '/shared-spaces/withdrawal/federation-invitations', 'POST', {});
    invitationSecret = issued.json.secret;
    const followed = await call(subscriberBase, '/federation/subscriptions', 'POST', {
      sourceOrigin: sourceBase, slug: 'withdrawal', secret: issued.json.secret,
    });
    assert.equal(followed.status, 201);
    subscriptionId = followed.json.subscription.id;
    assert.ok(followed.json.pages.length > 0);

    // Insertar datos federados reales para que la purga no sea vacía
    const sub = servers[1]!.vera.store;
    sub.db.prepare(`INSERT INTO federated_replica_authors (subscription_id,source_author_id,name,kind) VALUES (?,?,?,?)`)
      .run(subscriptionId, 'author:test', 'Autor de prueba', 'human');
    sub.db.prepare(`INSERT INTO federated_replica_media (subscription_id,source_path,hash,media_type,byte_size) VALUES (?,?,?,?,?)`)
      .run(subscriptionId, 'media/test.png', 'abc123', 'image/png', 1024);

    // Verificar que existen antes del retiro
    const authorsBefore = (sub.db.prepare('SELECT count(*) as n FROM federated_replica_authors WHERE subscription_id=?')
      .get(subscriptionId) as { n: number }).n;
    const mediaBefore = (sub.db.prepare('SELECT count(*) as n FROM federated_replica_media WHERE subscription_id=?')
      .get(subscriptionId) as { n: number }).n;
    const secretBefore = (sub.db.prepare('SELECT count(*) as n FROM federation_subscription_secrets WHERE subscription_id=?')
      .get(subscriptionId) as { n: number }).n;
    assert.ok(authorsBefore > 0, 'autores existen antes del retiro');
    assert.ok(mediaBefore > 0, 'medios existen antes del retiro');
    assert.ok(secretBefore > 0, 'credencial existe antes del retiro');
    const readable = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscriptionId)}`);
    assert.deepEqual(readable.json.media, [{
      path: 'media/test.png', hash: 'abc123', mediaType: 'image/png', byteSize: 1024,
      url: `/federation/subscriptions/${encodeURIComponent(subscriptionId)}/media/abc123`,
    }]);

    // Retirar la superficie vía endpoint de dominio (owner-only)
    const withdrawn = await call(sourceBase, '/shared-spaces/withdrawal/withdraw', 'POST');
    assert.equal(withdrawn.status, 200);
    assert.equal(withdrawn.json.status, 'withdrawn');

    const refreshed = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscriptionId)}/refresh`, 'POST', {});
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.json.subscription.status, 'withdrawn');
    assert.equal(refreshed.json.subscription.freshness, 'stale');

    const detail = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscriptionId)}`);
    assert.equal(detail.json.pages.length, 0);
    assert.ok(detail.json.retirements.some(
      (r: { reason: string }) => r.reason === 'surface_withdrawn'));

    // Verificar purga completa
    const authorsAfter = (sub.db.prepare('SELECT count(*) as n FROM federated_replica_authors WHERE subscription_id=?')
      .get(subscriptionId) as { n: number }).n;
    const mediaAfter = (sub.db.prepare('SELECT count(*) as n FROM federated_replica_media WHERE subscription_id=?')
      .get(subscriptionId) as { n: number }).n;
    const secretAfter = (sub.db.prepare('SELECT count(*) as n FROM federation_subscription_secrets WHERE subscription_id=?')
      .get(subscriptionId) as { n: number }).n;
    assert.equal(authorsAfter, 0, 'autores federados purgados');
    assert.equal(mediaAfter, 0, 'medios federados purgados');
    assert.equal(secretAfter, 0, 'credencial federada olvidada');
  });

  it('una suscripción retirada rechaza otro refresh', async () => {
    const refreshed = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscriptionId)}/refresh`, 'POST', {});
    assert.equal(refreshed.status, 409);
    assert.match(refreshed.json.error, /retirada/);
  });

  it('una superficie retirada no emite invitaciones ni admite suscripciones nuevas', async () => {
    const invitation = await call(sourceBase, '/shared-spaces/withdrawal/federation-invitations', 'POST', {});
    assert.equal(invitation.status, 400);
    assert.match(invitation.json.error, /retirada/);

    const snapshot = await call(sourceBase, '/federation/surfaces/withdrawal/snapshot', 'GET', undefined,
      invitationSecret);
    assert.equal(snapshot.status, 410);
    assert.match(snapshot.json.error, /retirada/);
  });
});

describe('S7: contribución atribuida Vera→Vera', () => {
  let subscriptionId: string;
  let sourcePage: string;
  let sourceBlock: string;
  let sourceRevision: string;

  it('la capacidad explícita viaja con la suscripción', async () => {
    const made = await createSpaceWithPage(sourceBase, 'Contribución', 'federated-write');
    sourcePage = made.pageId;
    const block = await call(sourceBase, '/operations', 'POST', {
      originId: 'federated-write:block',
      change: { kind: 'create_block', page: sourcePage, parent: null, position: 0, content: 'Versión fuente' },
    });
    assert.equal(block.status, 201, JSON.stringify(block.json));
    sourceBlock = block.json.subjectId;
    const issued = await call(sourceBase, '/shared-spaces/federated-write/federation-invitations', 'POST', {
      permissions: ['read', 'contribute'],
    });
    assert.equal(issued.status, 201, JSON.stringify(issued.json));
    assert.deepEqual(issued.json.invitation.permissions, ['read', 'contribute']);
    const followed = await call(subscriberBase, '/federation/subscriptions', 'POST', {
      sourceOrigin: sourceBase, slug: 'federated-write', secret: issued.json.secret,
    });
    assert.equal(followed.status, 201, JSON.stringify(followed.json));
    subscriptionId = followed.json.subscription.id;
    assert.deepEqual(followed.json.subscription.permissions, ['read', 'contribute']);
    sourceRevision = followed.json.pages[0].blocks.find((one: { id: string }) => one.id === sourceBlock).revision;
    assert.ok(sourceRevision);
  });

  it('envía una propuesta idempotente y conserva la identidad federada', async () => {
    const body = { originId: 'paul:edit:1', block: sourceBlock, revision: sourceRevision,
      content: 'Versión propuesta por Paul' };
    const proposed = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscriptionId)}/proposals`, 'POST', body);
    assert.equal(proposed.status, 201, JSON.stringify(proposed.json));
    const retried = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscriptionId)}/proposals`, 'POST', body);
    assert.equal(retried.status, 201, JSON.stringify(retried.json));
    assert.equal(retried.json.proposal, proposed.json.proposal);

    const spaces = await call(sourceBase, '/shared-spaces');
    const space = spaces.json.spaces.find((one: { slug: string }) => one.slug === 'federated-write');
    const pending = space.proposals.filter((one: { originId: string }) => one.originId === body.originId);
    assert.equal(pending.length, 1);
    assert.equal(pending[0].authorName, 'Suscriptora');
    assert.match(pending[0].author, /^participant:federated:/);
    assert.equal(pending[0].targetRevision, sourceRevision);

    const sourcePageView = await call(sourceBase, `/pages/${encodeURIComponent(sourcePage)}`);
    const visible = sourcePageView.json.sharedProposals.find((one: { id: string }) => one.id === proposed.json.proposal);
    assert.equal(visible.originalContent, 'Versión fuente');
    assert.equal(visible.change.content, 'Versión propuesta por Paul');
    assert.equal(visible.space, 'federated-write');

    const accepted = await call(sourceBase,
      `/shared-spaces/federated-write/proposals/${encodeURIComponent(proposed.json.proposal)}/accept`, 'POST', {});
    assert.equal(accepted.status, 200, JSON.stringify(accepted.json));
    const authorship = servers[0]!.vera.store.db.prepare('SELECT participant_id FROM block_authorship WHERE block_id=?')
      .get(sourceBlock) as { participant_id: string };
    assert.equal(authorship.participant_id, pending[0].author);

    const refreshed = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscriptionId)}/refresh`, 'POST', {});
    assert.equal(refreshed.status, 200, JSON.stringify(refreshed.json));
    const detail = await call(subscriberBase, `/federation/subscriptions/${encodeURIComponent(subscriptionId)}`);
    const replicated = detail.json.pages[0].blocks.find((one: { id: string }) => one.id === sourceBlock);
    assert.equal(replicated.content, 'Versión propuesta por Paul');
    assert.equal(replicated.authoredBy, pending[0].author);
  });

  it('admite cambios sucesivos mientras la revisión anterior sigue pendiente', async () => {
    const detail = await call(subscriberBase, `/federation/subscriptions/${encodeURIComponent(subscriptionId)}`);
    const observed = detail.json.pages[0].blocks.find((one: { id: string }) => one.id === sourceBlock);
    const first = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscriptionId)}/proposals`, 'POST', {
        originId: 'paul:successive:1', block: sourceBlock, revision: observed.revision,
        content: 'Primera edición local aún pendiente',
      });
    assert.equal(first.status, 201, JSON.stringify(first.json));
    const second = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscriptionId)}/proposals`, 'POST', {
        originId: 'paul:successive:2', block: sourceBlock, revision: observed.revision,
        content: 'Segunda edición local mientras la primera espera',
      });
    assert.equal(second.status, 201, JSON.stringify(second.json));

    const sourcePageView = await call(sourceBase, `/pages/${encodeURIComponent(sourcePage)}`);
    const received = sourcePageView.json.sharedProposals.filter((one: { id: string }) =>
      one.id === first.json.proposal || one.id === second.json.proposal);
    assert.equal(received.length, 2);

    assert.equal((await call(sourceBase,
      `/shared-spaces/federated-write/proposals/${encodeURIComponent(first.json.proposal)}/reject`, 'POST', {})).status, 200);
    assert.equal((await call(sourceBase,
      `/shared-spaces/federated-write/proposals/${encodeURIComponent(second.json.proposal)}/accept`, 'POST', {})).status, 200);
    await call(subscriberBase, `/federation/subscriptions/${encodeURIComponent(subscriptionId)}/refresh`, 'POST', {});
    const refreshed = await call(subscriberBase, `/federation/subscriptions/${encodeURIComponent(subscriptionId)}`);
    const replicated = refreshed.json.pages[0].blocks.find((one: { id: string }) => one.id === sourceBlock);
    assert.equal(replicated.content, 'Segunda edición local mientras la primera espera');
  });

  it('rechaza aceptar una propuesta si la fuente cambió después', async () => {
    const detail = await call(subscriberBase, `/federation/subscriptions/${encodeURIComponent(subscriptionId)}`);
    const observed = detail.json.pages[0].blocks.find((one: { id: string }) => one.id === sourceBlock);
    const proposed = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscriptionId)}/proposals`, 'POST', {
        originId: 'paul:edit:conflict', block: sourceBlock, revision: observed.revision,
        content: 'Propuesta que quedó atrás', purpose: 'Probar el conflicto',
      });
    assert.equal(proposed.status, 201, JSON.stringify(proposed.json));
    const changed = await call(sourceBase, '/operations', 'POST', {
      originId: 'source:edit:after-proposal',
      change: { kind: 'edit_block', block: sourceBlock, content: 'La fuente cambió entretanto' },
    });
    assert.equal(changed.status, 201, JSON.stringify(changed.json));
    const accepted = await call(sourceBase,
      `/shared-spaces/federated-write/proposals/${encodeURIComponent(proposed.json.proposal)}/accept`, 'POST', {});
    assert.equal(accepted.status, 409);
    assert.match(accepted.json.error, /cambió/);
  });

  it('una invitación de sólo lectura no puede proponer', async () => {
    const made = await createSpaceWithPage(sourceBase, 'Lectura', 'read-only-write-check');
    const block = await call(sourceBase, '/operations', 'POST', {
      originId: 'read-only:block',
      change: { kind: 'create_block', page: made.pageId, parent: null, position: 0, content: 'Quieto' },
    });
    const issued = await call(sourceBase,
      '/shared-spaces/read-only-write-check/federation-invitations', 'POST', { permissions: ['read'] });
    const followed = await call(subscriberBase, '/federation/subscriptions', 'POST', {
      sourceOrigin: sourceBase, slug: 'read-only-write-check', secret: issued.json.secret,
    });
    const replica = followed.json.pages[0].blocks.find((one: { id: string }) => one.id === block.json.subjectId);
    const refused = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(followed.json.subscription.id)}/proposals`, 'POST', {
        originId: 'read-only:attempt', block: block.json.subjectId, revision: replica.revision,
        content: 'No debe pasar', purpose: 'Probar el límite',
      });
    assert.equal(refused.status, 400);
    assert.match(refused.json.error, /no concede/);
  });
});

describe('S8c: identidad humana confirmada en federación', () => {
  it('reconoce a la persona invitada, evita duplicarla y conserva su procedencia remota', async () => {
    const sourceStore = servers[0]!.vera.store;
    const subscriberStore = servers[1]!.vera.store;
    const sourceParticipant = 'participant:paul-source';
    saveParticipant(sourceStore, { id: sourceParticipant, name: 'Paul Spencer', kind: 'human' });
    servers[0]!.vera.graph.addParticipant({ id: sourceParticipant, name: 'Paul Spencer', kind: 'human' });
    servers[0]!.vera.graph.admit(sourceParticipant);
    const sourceVera = (sourceStore.db.prepare('SELECT federation_id FROM instances WHERE graph_id=?')
      .get(sourceStore.graphId) as { federation_id: string }).federation_id;
    const subscriberVera = (subscriberStore.db.prepare('SELECT federation_id FROM instances WHERE graph_id=?')
      .get(subscriberStore.graphId) as { federation_id: string }).federation_id;
    const kit = createPortableHumanRootPackage(100);
    const link = createPairwiseHumanLinkPackage(
      kit,
      { vera: sourceVera, participant: sourceParticipant },
      { vera: subscriberVera, participant: 'participant:subscriber-owner' },
      101,
    );
    const sourceLink = importPairwiseHumanLink(sourceStore, link);
    importPairwiseHumanLink(subscriberStore, link);

    const made = await createSpaceWithPage(sourceBase, 'Identidad pareada', 'paired-identity');
    const block = await call(sourceBase, '/operations', 'POST', {
      originId: 'paired-identity:block',
      change: { kind: 'create_block', page: made.pageId, parent: null, position: 0, content: 'Versión fuente' },
    });
    const links = await call(sourceBase, '/federation/identity-links');
    assert.equal(links.status, 200, JSON.stringify(links.json));
    assert.ok(links.json.links.some((one: { link: string }) => one.link === sourceLink.id));
    const issued = await call(sourceBase, '/shared-spaces/paired-identity/federation-invitations', 'POST', {
      permissions: ['read', 'contribute'], pairwiseLink: sourceLink.id,
    });
    assert.equal(issued.status, 201, JSON.stringify(issued.json));
    assert.equal(issued.json.invitation.identity.localParticipant, sourceParticipant);
    assert.equal(issued.json.invitation.identityRequired, true);

    const followed = await call(subscriberBase, '/federation/subscriptions', 'POST', {
      sourceOrigin: sourceBase, slug: 'paired-identity', secret: issued.json.secret,
    });
    assert.equal(followed.status, 201, JSON.stringify(followed.json));
    assert.equal(followed.json.subscription.identity.participant, 'participant:subscriber-owner');
    assert.equal(followed.json.subscription.identity.relationship, sourceLink.relationship);
    const replica = followed.json.pages[0].blocks.find(
      (one: { id: string }) => one.id === block.json.subjectId,
    );
    const federatedParticipantsBefore = (sourceStore.db.prepare(`SELECT count(*) AS n FROM federated_participants
      WHERE source_instance=? AND source_participant=?`).get(
      subscriberVera, 'participant:subscriber-owner',
    ) as { n: number }).n;
    const proposed = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(followed.json.subscription.id)}/proposals`, 'POST', {
        originId: 'paired-identity:proposal', block: block.json.subjectId, revision: replica.revision,
        content: 'Versión propuesta por Paul', purpose: 'Confirmar identidad sin duplicarla',
      });
    assert.equal(proposed.status, 201, JSON.stringify(proposed.json));

    const spaces = await call(sourceBase, '/shared-spaces');
    const proposal = spaces.json.spaces.find((one: { slug: string }) => one.slug === 'paired-identity')
      .proposals.find((one: { originId: string }) => one.originId === 'paired-identity:proposal');
    assert.equal(proposal.author, sourceParticipant);
    assert.equal(proposal.authorName, 'Paul Spencer');
    assert.equal(proposal.federatedOrigin.relationship, sourceLink.relationship);
    assert.equal(proposal.federatedOrigin.instance, subscriberVera);
    assert.equal(proposal.federatedOrigin.participant, 'participant:subscriber-owner');
    const duplicate = sourceStore.db.prepare(`SELECT count(*) AS n FROM federated_participants
      WHERE source_instance=? AND source_participant=?`).get(
      subscriberVera, 'participant:subscriber-owner',
    ) as { n: number };
    assert.equal(duplicate.n, federatedParticipantsBefore,
      'la procedencia federada confirmada no crea otro participante');

    const accepted = await call(sourceBase,
      `/shared-spaces/paired-identity/proposals/${encodeURIComponent(proposed.json.proposal)}/accept`, 'POST', {});
    assert.equal(accepted.status, 200, JSON.stringify(accepted.json));
    const authorship = sourceStore.db.prepare('SELECT participant_id FROM block_authorship WHERE block_id=?')
      .get(block.json.subjectId) as { participant_id: string };
    assert.equal(authorship.participant_id, sourceParticipant);

    subscriberStore.db.prepare(`UPDATE pairwise_human_identity_links SET status='revoked',revoked_at=?
      WHERE graph_id=? AND relationship_id=?`).run(200, subscriberStore.graphId, sourceLink.relationship);
    await createSpaceWithPage(sourceBase, 'Identidad revocada', 'revoked-paired-identity');
    const revokedInvitation = await call(sourceBase,
      '/shared-spaces/revoked-paired-identity/federation-invitations', 'POST', {
        permissions: ['read', 'contribute'], pairwiseLink: sourceLink.id,
      });
    assert.equal(revokedInvitation.status, 201, JSON.stringify(revokedInvitation.json));
    const refused = await call(subscriberBase, '/federation/subscriptions', 'POST', {
      sourceOrigin: sourceBase, slug: 'revoked-paired-identity', secret: revokedInvitation.json.secret,
    });
    assert.equal(refused.status, 409);
    assert.match(refused.json.error, /identidad pareada/);
  });
});

describe('S8: ronda explícita de convergencia', () => {
  it('registra cada operación remota una vez y un reintento converge sin duplicarla', async () => {
    const made = await createSpaceWithPage(sourceBase, 'Convergencia', 'convergence');
    const block = await call(sourceBase, '/operations', 'POST', {
      originId: 'convergence:block',
      change: { kind: 'create_block', page: made.pageId, parent: null, position: 0, content: 'Estado inicial' },
    });
    assert.equal(block.status, 201, JSON.stringify(block.json));
    const issued = await call(sourceBase, '/shared-spaces/convergence/federation-invitations', 'POST', {
      permissions: ['read', 'contribute'],
    });
    const followed = await call(subscriberBase, '/federation/subscriptions', 'POST', {
      sourceOrigin: sourceBase, slug: 'convergence', secret: issued.json.secret,
    });
    assert.equal(followed.status, 201, JSON.stringify(followed.json));
    const subscription = followed.json.subscription.id as string;
    const initial = await call(subscriberBase, `/federation/subscriptions/${encodeURIComponent(subscription)}`);
    assert.equal(initial.json.convergence[0].strategy, 'manifest-replace-v1');
    assert.equal(initial.json.convergence[0].outcome, 'converged');

    const replica = initial.json.pages[0].blocks.find((one: { id: string }) => one.id === block.json.subjectId);
    const proposed = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscription)}/proposals`, 'POST', {
        originId: 'convergence:remote-edit', block: block.json.subjectId, revision: replica.revision,
        content: 'Estado convergido', purpose: 'Probar una ronda colaborativa completa',
      });
    assert.equal(proposed.status, 201, JSON.stringify(proposed.json));
    const accepted = await call(sourceBase,
      `/shared-spaces/convergence/proposals/${encodeURIComponent(proposed.json.proposal)}/accept`, 'POST', {});
    assert.equal(accepted.status, 200, JSON.stringify(accepted.json));

    const refreshed = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscription)}/refresh`, 'POST', {});
    assert.equal(refreshed.status, 200, JSON.stringify(refreshed.json));
    const converged = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscription)}`);
    assert.equal(converged.json.convergence[0].strategy, 'manifest-replace-v1');
    assert.equal(converged.json.convergence[0].outcome, 'converged');
    assert.equal(converged.json.convergence[0].operationCount, 1);
    assert.ok(converged.json.convergence[0].toCursor > converged.json.convergence[0].fromCursor);
    assert.equal(converged.json.pages[0].blocks.find(
      (one: { id: string }) => one.id === block.json.subjectId).content, 'Estado convergido');

    const sub = servers[1]!.vera.store;
    const appliedBefore = (sub.db.prepare(`SELECT count(*) AS n FROM federation_applied_operations
      WHERE subscription_id=?`).get(subscription) as { n: number }).n;
    const repeated = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscription)}/refresh`, 'POST', {});
    assert.equal(repeated.status, 200, JSON.stringify(repeated.json));
    const stable = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(subscription)}`);
    assert.equal(stable.json.convergence[0].outcome, 'no_change');
    assert.equal(stable.json.convergence[0].operationCount, 0);
    assert.equal(stable.json.convergence[0].fromCursor, stable.json.convergence[0].toCursor);
    const appliedAfter = (sub.db.prepare(`SELECT count(*) AS n FROM federation_applied_operations
      WHERE subscription_id=?`).get(subscription) as { n: number }).n;
    assert.equal(appliedAfter, appliedBefore, 'el reintento no vuelve a aplicar operaciones observadas');
  });
});

describe('S8b: salida durable y divergencia simultánea', () => {
  async function prepared(label: string, slug: string) {
    const made = await createSpaceWithPage(sourceBase, label, slug);
    const block = await call(sourceBase, '/operations', 'POST', {
      originId: `${slug}:block`,
      change: { kind: 'create_block', page: made.pageId, parent: null, position: 0, content: 'Base común' },
    });
    const issued = await call(sourceBase, `/shared-spaces/${slug}/federation-invitations`, 'POST', {
      permissions: ['read', 'contribute'],
    });
    const followed = await call(subscriberBase, '/federation/subscriptions', 'POST', {
      sourceOrigin: sourceBase, slug, secret: issued.json.secret,
    });
    const replica = followed.json.pages[0].blocks.find((one: { id: string }) => one.id === block.json.subjectId);
    return { subscription: followed.json.subscription.id as string, block: block.json.subjectId as string,
      revision: replica.revision as string };
  }

  function sourceOf(subscription: string, origin: string): void {
    servers[1]!.vera.store.db.prepare('UPDATE federation_subscriptions SET source_origin=? WHERE id=?')
      .run(origin, subscription);
  }

  it('guarda sin red, reintenta después de refrescar y entrega una sola propuesta', async () => {
    const setup = await prepared('Salida durable', 'durable-outbox');
    sourceOf(setup.subscription, 'http://127.0.0.1:1');
    const body = { originId: 'durable-outbox:edit', block: setup.block, revision: setup.revision,
      content: 'Edición hecha sin red', purpose: 'Seguir trabajando desconectada' };
    const queued = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(setup.subscription)}/proposals`, 'POST', body);
    assert.equal(queued.status, 202, JSON.stringify(queued.json));
    assert.equal(queued.json.status, 'queued');
    assert.equal(queued.json.outbox.baseContent, 'Base común');
    assert.equal(queued.json.outbox.attempts, 1);

    sourceOf(setup.subscription, sourceBase);
    const refreshed = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(setup.subscription)}/refresh`, 'POST', {});
    assert.equal(refreshed.status, 200, JSON.stringify(refreshed.json));
    assert.equal(refreshed.json.outbox[0].status, 'sent');
    const retried = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(setup.subscription)}/proposals`, 'POST', body);
    assert.equal(retried.status, 201, JSON.stringify(retried.json));
    assert.equal(retried.json.status, 'duplicate');
    const spaces = await call(sourceBase, '/shared-spaces');
    const proposals = spaces.json.spaces.find((one: { slug: string }) => one.slug === 'durable-outbox')
      .proposals.filter((one: { originId: string }) => one.originId === body.originId);
    assert.equal(proposals.length, 1);
  });

  it('refresca primero y detiene la entrega si ambas VERAS cambiaron el mismo bloque', async () => {
    const setup = await prepared('Divergencia simultánea', 'simultaneous-divergence');
    sourceOf(setup.subscription, 'http://127.0.0.1:1');
    const body = { originId: 'simultaneous-divergence:edit', block: setup.block, revision: setup.revision,
      content: 'Propuesta local divergente', purpose: 'Probar conciliación visible' };
    assert.equal((await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(setup.subscription)}/proposals`, 'POST', body)).status, 202);
    const changed = await call(sourceBase, '/operations', 'POST', {
      originId: 'simultaneous-divergence:source-edit',
      change: { kind: 'edit_block', block: setup.block, content: 'Estado nuevo de la fuente' },
    });
    assert.equal(changed.status, 201, JSON.stringify(changed.json));

    sourceOf(setup.subscription, sourceBase);
    const refreshed = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(setup.subscription)}/refresh`, 'POST', {});
    assert.equal(refreshed.status, 200, JSON.stringify(refreshed.json));
    const conflict = refreshed.json.outbox[0];
    assert.equal(conflict.status, 'conflicted');
    assert.equal(conflict.baseContent, 'Base común');
    assert.equal(conflict.currentContent, 'Estado nuevo de la fuente');
    assert.equal(conflict.proposedContent, 'Propuesta local divergente');
    const spaces = await call(sourceBase, '/shared-spaces');
    const proposals = spaces.json.spaces.find((one: { slug: string }) => one.slug === 'simultaneous-divergence')
      .proposals.filter((one: { originId: string }) => one.originId === body.originId);
    assert.equal(proposals.length, 0, 'una divergencia nunca se envía a ciegas');

    const resolved = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(setup.subscription)}/outbox/${encodeURIComponent(conflict.id)}/resolve`,
      'POST', { decision: 'local', content: 'Propuesta local conciliada y editable' });
    assert.equal(resolved.status, 200, JSON.stringify(resolved.json));
    assert.equal(resolved.json.status, 'awaiting_review');
    assert.equal(resolved.json.outbox.status, 'sent');
    const afterResolution = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(setup.subscription)}`);
    assert.equal(afterResolution.json.outbox.some((one: { status: string }) => one.status === 'conflicted'), false);
    const received = (await call(sourceBase, '/shared-spaces')).json.spaces
      .find((one: { slug: string }) => one.slug === 'simultaneous-divergence').proposals
      .find((one: { originId: string }) => one.originId === body.originId);
    assert.equal(received.change.content, 'Propuesta local conciliada y editable');

    const detail = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(setup.subscription)}`);
    const current = detail.json.pages[0].blocks.find((one: { id: string }) => one.id === setup.block);
    const continued = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(setup.subscription)}/proposals`, 'POST', {
        originId: 'simultaneous-divergence:continued', block: setup.block, revision: current.revision,
        content: 'La copia local siguió cambiando mientras concilia',
      });
    assert.equal(continued.status, 201, JSON.stringify(continued.json));
    assert.equal(continued.json.status, 'awaiting_review');
  });

  it('adopta la fuente y elimina de forma durable sólo la propuesta local divergente', async () => {
    const setup = await prepared('Adoptar fuente', 'adopt-source');
    sourceOf(setup.subscription, 'http://127.0.0.1:1');
    const body = { originId: 'adopt-source:edit', block: setup.block, revision: setup.revision,
      content: 'Copia local que se descartará' };
    assert.equal((await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(setup.subscription)}/proposals`, 'POST', body)).status, 202);
    const changed = await call(sourceBase, '/operations', 'POST', {
      originId: 'adopt-source:source-edit',
      change: { kind: 'edit_block', block: setup.block, content: 'Versión canónica elegida' },
    });
    assert.equal(changed.status, 201, JSON.stringify(changed.json));
    sourceOf(setup.subscription, sourceBase);
    const refreshed = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(setup.subscription)}/refresh`, 'POST', {});
    const conflict = refreshed.json.outbox.find((one: { status: string }) => one.status === 'conflicted');
    assert.ok(conflict);
    const resolved = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(setup.subscription)}/outbox/${encodeURIComponent(conflict.id)}/resolve`,
      'POST', { decision: 'source' });
    assert.equal(resolved.status, 200, JSON.stringify(resolved.json));
    assert.equal(resolved.json.status, 'adopted_source');
    const detail = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(setup.subscription)}`);
    assert.equal(detail.json.outbox.length, 0);
    assert.equal(detail.json.pages[0].blocks.find((one: { id: string }) => one.id === setup.block).content,
      'Versión canónica elegida');
  });
});

describe('S8d: conciliación automática conservadora', () => {
  it('incorpora cambios, reintenta la salida y conserva divergencias para decisión humana', async () => {
    const root = mkdtempSync(join(tmpdir(), 'vera-auto-reconcile-'));
    const autoBase = 'http://127.0.0.1:4395';
    const automatic = listen({
      port: 4395,
      databasePath: join(root, 'vera.sqlite'),
      objectsRoot: join(root, 'objects'),
      owner: { id: 'participant:auto-owner', name: 'Automática' },
      federationAutoReconcileIntervalMs: 25,
    });
    try {
      const made = await createSpaceWithPage(sourceBase, 'Auto conciliación', 'auto-reconcile');
      const first = await call(sourceBase, '/operations', 'POST', {
        originId: 'auto-reconcile:first',
        change: { kind: 'create_block', page: made.pageId, parent: null, position: 0, content: 'Primero' },
      });
      const second = await call(sourceBase, '/operations', 'POST', {
        originId: 'auto-reconcile:second',
        change: { kind: 'create_block', page: made.pageId, parent: null, position: 1, content: 'Segundo' },
      });
      const issued = await call(sourceBase, '/shared-spaces/auto-reconcile/federation-invitations', 'POST', {
        permissions: ['read', 'contribute'],
      });
      const followed = await call(autoBase, '/federation/subscriptions', 'POST', {
        sourceOrigin: sourceBase, slug: 'auto-reconcile', secret: issued.json.secret,
      });
      assert.equal(followed.status, 201, JSON.stringify(followed.json));
      const subscription = followed.json.subscription.id as string;

      const changed = await call(sourceBase, '/operations', 'POST', {
        originId: 'auto-reconcile:source-change',
        change: { kind: 'edit_block', block: first.json.subjectId, content: 'Primero actualizado' },
      });
      assert.equal(changed.status, 201, JSON.stringify(changed.json));
      const refreshed = await waitFor(
        () => call(autoBase, `/federation/subscriptions/${encodeURIComponent(subscription)}`),
        (view) => view.json.pages[0].blocks.some((block: { id: string; content: string }) =>
          block.id === first.json.subjectId && block.content === 'Primero actualizado'),
      );
      const policy = await call(autoBase, '/federation/subscriptions');
      assert.equal(policy.json.subscriptions[0].autoReconcileIntervalMs, 25);

      automatic.vera.store.db.prepare('UPDATE federation_subscriptions SET source_origin=? WHERE id=?')
        .run('http://127.0.0.1:1', subscription);
      const replicaSecond = refreshed.json.pages[0].blocks.find((block: { id: string }) =>
        block.id === second.json.subjectId);
      const queued = await call(autoBase,
        `/federation/subscriptions/${encodeURIComponent(subscription)}/proposals`, 'POST', {
          originId: 'auto-reconcile:offline', block: second.json.subjectId,
          revision: replicaSecond.revision, content: 'Segundo propuesto sin red',
        });
      assert.equal(queued.json.status, 'queued');
      automatic.vera.store.db.prepare('UPDATE federation_subscriptions SET source_origin=? WHERE id=?')
        .run(sourceBase, subscription);
      const delivered = await waitFor(
        () => call(autoBase, `/federation/subscriptions/${encodeURIComponent(subscription)}`),
        (view) => view.json.outbox.some((item: { originId: string; status: string }) =>
          item.originId === 'auto-reconcile:offline' && item.status === 'sent'),
      );
      assert.ok(delivered.json.outbox.some((item: { originId: string }) =>
        item.originId === 'auto-reconcile:offline'));

      automatic.vera.store.db.prepare('UPDATE federation_subscriptions SET source_origin=? WHERE id=?')
        .run('http://127.0.0.1:1', subscription);
      const replicaFirst = refreshed.json.pages[0].blocks.find((block: { id: string }) =>
        block.id === first.json.subjectId);
      const local = await call(autoBase,
        `/federation/subscriptions/${encodeURIComponent(subscription)}/proposals`, 'POST', {
          originId: 'auto-reconcile:conflict', block: first.json.subjectId,
          revision: replicaFirst.revision, content: 'Primero divergente',
        });
      assert.equal(local.json.status, 'queued');
      assert.equal((await call(sourceBase, '/operations', 'POST', {
        originId: 'auto-reconcile:second-source-change',
        change: { kind: 'edit_block', block: first.json.subjectId, content: 'Primero volvió a cambiar' },
      })).status, 201);
      automatic.vera.store.db.prepare('UPDATE federation_subscriptions SET source_origin=? WHERE id=?')
        .run(sourceBase, subscription);
      const conflicted = await waitFor(
        () => call(autoBase, `/federation/subscriptions/${encodeURIComponent(subscription)}`),
        (view) => view.json.outbox.some((item: { originId: string; status: string }) =>
          item.originId === 'auto-reconcile:conflict' && item.status === 'conflicted'),
      );
      const conflict = conflicted.json.outbox.find((item: { originId: string }) =>
        item.originId === 'auto-reconcile:conflict');
      assert.equal(conflict.proposedContent, 'Primero divergente');
      assert.equal(conflict.currentContent, 'Primero volvió a cambiar');
      const spaces = await call(sourceBase, '/shared-spaces');
      const proposals = spaces.json.spaces.find((space: { slug: string }) => space.slug === 'auto-reconcile').proposals;
      assert.equal(proposals.some((proposal: { originId: string }) =>
        proposal.originId === 'auto-reconcile:conflict'), false,
      'la conciliación automática no envía una divergencia a ciegas');
    } finally {
      await automatic.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('S8c: la persona reconciliada acepta contribuciones federadas', () => {
  it('aplica una propuesta pendiente y las futuras como la identidad canónica activa', async () => {
    const made = await createSpaceWithPage(sourceBase, 'Autor reconciliado', 'reconciled-author');
    const block = await call(sourceBase, '/operations', 'POST', {
      originId: 'reconciled-author:block',
      change: { kind: 'create_block', page: made.pageId, parent: null, position: 0, content: 'Versión fuente' },
    });
    const issued = await call(sourceBase, '/shared-spaces/reconciled-author/federation-invitations', 'POST', {
      permissions: ['read', 'contribute'],
    });
    const followed = await call(subscriberBase, '/federation/subscriptions', 'POST', {
      sourceOrigin: sourceBase, slug: 'reconciled-author', secret: issued.json.secret,
    });
    const replica = followed.json.pages[0].blocks.find((one: { id: string }) => one.id === block.json.subjectId);
    const pending = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(followed.json.subscription.id)}/proposals`, 'POST', {
        originId: 'reconciled-author:pending', block: block.json.subjectId, revision: replica.revision,
        content: 'Cambio recibido antes de reconciliar la persona',
      });
    assert.equal(pending.status, 201, JSON.stringify(pending.json));
    const spacesBefore = await call(sourceBase, '/shared-spaces');
    const proposalBefore = spacesBefore.json.spaces
      .find((one: { slug: string }) => one.slug === 'reconciled-author').proposals
      .find((one: { id: string }) => one.id === pending.json.proposal);
    assert.match(proposalBefore.author, /^participant:federated:/);

    const declared = await call(sourceBase, '/participants', 'POST', {
      name: 'Suscriptora canónica', kind: 'human',
    });
    const canonical = declared.json.participant.id as string;
    const reconciled = await call(sourceBase,
      `/participants/${encodeURIComponent(proposalBefore.author)}/reconcile`, 'POST', {
        canonical, reason: 'La identidad federada y la persona declarada son la misma',
      });
    assert.equal(reconciled.status, 200, JSON.stringify(reconciled.json));

    const accepted = await call(sourceBase,
      `/shared-spaces/reconciled-author/proposals/${encodeURIComponent(pending.json.proposal)}/accept`, 'POST', {});
    assert.equal(accepted.status, 200, JSON.stringify(accepted.json));
    const authorship = servers[0]!.vera.store.db.prepare('SELECT participant_id FROM block_authorship WHERE block_id=?')
      .get(block.json.subjectId) as { participant_id: string };
    assert.equal(authorship.participant_id, canonical);

    await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(followed.json.subscription.id)}/refresh`, 'POST', {});
    const current = (await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(followed.json.subscription.id)}`)).json.pages[0].blocks
      .find((one: { id: string }) => one.id === block.json.subjectId);
    const future = await call(subscriberBase,
      `/federation/subscriptions/${encodeURIComponent(followed.json.subscription.id)}/proposals`, 'POST', {
        originId: 'reconciled-author:future', block: block.json.subjectId, revision: current.revision,
        content: 'Cambio posterior atribuido directamente a la persona canónica',
      });
    assert.equal(future.status, 201, JSON.stringify(future.json));
    const spacesAfter = await call(sourceBase, '/shared-spaces');
    const proposalAfter = spacesAfter.json.spaces
      .find((one: { slug: string }) => one.slug === 'reconciled-author').proposals
      .find((one: { id: string }) => one.id === future.json.proposal);
    assert.equal(proposalAfter.author, canonical);
    assert.equal((await call(sourceBase,
      `/participants/${encodeURIComponent(canonical)}/suspend`, 'POST', {})).status, 200);
    const refused = await call(sourceBase,
      `/shared-spaces/reconciled-author/proposals/${encodeURIComponent(future.json.proposal)}/accept`, 'POST', {});
    assert.equal(refused.status, 422);
    assert.match(refused.json.error, /ya no participa activamente/);
    assert.doesNotMatch(refused.json.error, /active membership/);
  });
});

describe('S5: migración — transforma active, stale y stopped via migrate()', () => {
  it('las tres filas antiguas migran correctamente al modelo de dos ejes', () => {
    const db = new DatabaseSync(':memory:');
    // Base en v51: tabla federation_subscriptions con CHECK que admite stale.
    // Las migraciones de identidad 49–51 ya se aplicaron; se ejecuta la 52 real.
    db.exec(`
      CREATE TABLE federation_subscriptions (
        id TEXT PRIMARY KEY,
        source_origin TEXT NOT NULL, source_instance TEXT NOT NULL, source_graph TEXT NOT NULL,
        source_surface TEXT NOT NULL, source_slug TEXT NOT NULL, source_name TEXT NOT NULL,
        invitation_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active','stale','stopped')),
        observed_cursor INTEGER NOT NULL, observed_operation TEXT, manifest_digest TEXT NOT NULL,
        last_checked_at INTEGER NOT NULL, last_error TEXT, created_at INTEGER NOT NULL,
        UNIQUE (source_instance, source_surface)
      ) STRICT`);
    db.exec('PRAGMA user_version = 51');
    const now = Date.now();
    db.prepare(`INSERT INTO federation_subscriptions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      'sub:1','http://a','inst:1','g:1','s:1','slug-1','name-1','inv:1','active',10,'op:10','digest:1',now,null,now);
    db.prepare(`INSERT INTO federation_subscriptions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      'sub:2','http://b','inst:2','g:2','s:2','slug-2','name-2','inv:2','stale',5,'op:5','digest:2',now,'error',now);
    db.prepare(`INSERT INTO federation_subscriptions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      'sub:3','http://c','inst:3','g:3','s:3','slug-3','name-3','inv:3','stopped',8,'op:8','digest:3',now,null,now);

    // Ejecutar la migración real de producción
    migrate(db, false);

    type Row = { id: string; status: string; freshness: string; last_success_at: number | null };
    const rows = db.prepare('SELECT id,status,freshness,last_success_at FROM federation_subscriptions ORDER BY id')
      .all() as Row[];
    assert.equal(rows.length, 3);
    // active → (active, current, last_success_at = last_checked_at)
    assert.equal(rows[0]!.status, 'active');
    assert.equal(rows[0]!.freshness, 'current');
    assert.equal(rows[0]!.last_success_at, now);
    // stale → (active, stale, last_success_at = NULL)
    assert.equal(rows[1]!.status, 'active');
    assert.equal(rows[1]!.freshness, 'stale');
    assert.equal(rows[1]!.last_success_at, null);
    // stopped → (stopped, stale, last_success_at = NULL)
    assert.equal(rows[2]!.status, 'stopped');
    assert.equal(rows[2]!.freshness, 'stale');
    assert.equal(rows[2]!.last_success_at, null);

    // La migración también crea federated_replica_retirements
    const tables = db.prepare(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name='federated_replica_retirements'",
    ).all() as { name: string }[];
    assert.equal(tables.length, 1);

    const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    assert.equal(version, SCHEMA_VERSION);
    db.close();
  });

  it('la tabla federated_replica_retirements existe en bases nuevas', () => {
    const tables = (servers[0]!.vera.store.db.prepare(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name='federated_replica_retirements'",
    ).all() as { name: string }[]);
    assert.equal(tables.length, 1);
  });

  it('las bases nuevas incluyen recibos de convergencia, operaciones aplicadas y salida durable', () => {
    const tables = servers[0]!.vera.store.db.prepare(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name IN ('federation_convergence_rounds','federation_applied_operations','federation_proposal_outbox') ORDER BY name",
    ).all() as { name: string }[];
    assert.deepEqual(tables.map((one) => one.name), [
      'federation_applied_operations',
      'federation_convergence_rounds',
      'federation_proposal_outbox',
    ]);
    const invitationColumns = servers[0]!.vera.store.db.prepare('PRAGMA table_info(federation_invitations)')
      .all() as Array<{ name: string }>;
    const subscriptionColumns = servers[0]!.vera.store.db.prepare('PRAGMA table_info(federation_subscriptions)')
      .all() as Array<{ name: string }>;
    assert.ok(invitationColumns.some((one) => one.name === 'pairwise_link_id'));
    assert.ok(subscriptionColumns.some((one) => one.name === 'identity_relationship'));
    assert.ok(servers[0]!.vera.store.db.prepare(
      "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='shared_proposal_federated_origins'",
    ).get());
  });
});
