import { randomBytes, randomUUID } from 'node:crypto';

import type { VeraGraph } from '@vera/core';
import type { Store } from '@vera/store';
import { hashBytes, putObject } from '@vera/store/objects';

import { digestOf } from './credentials.ts';
import { pageBelongsToSharedSpace, type SharedSpace } from './shared-spaces.ts';
import {
  surfaceManifest,
  verifySurfaceManifest,
  type SurfaceManifest,
} from './federated-surface.ts';

export const SURFACE_SNAPSHOT_FORMAT = 'vera.surface-snapshot';
export const SURFACE_CHANGES_FORMAT = 'vera.surface-changes';
export const FEDERATION_WIRE_VERSION = 1;

class FederationRemoteError extends Error {
  readonly httpStatus: number;
  constructor(message: string, httpStatus: number) {
    super(message);
    this.name = 'FederationRemoteError';
    this.httpStatus = httpStatus;
  }
}

export interface ReplicaBlock {
  id: string;
  parent: string | null;
  position: number;
  content: string;
  revision: string | null;
  authoredBy: string | null;
}

export interface ReplicaPage {
  id: string;
  title: string;
  visibility: 'private' | 'public';
  revision: string | null;
  blocks: ReplicaBlock[];
}

export interface SurfaceSnapshot {
  format: typeof SURFACE_SNAPSHOT_FORMAT;
  version: typeof FEDERATION_WIRE_VERSION;
  invitation: string;
  capturedAt: number;
  manifest: SurfaceManifest;
  pages: ReplicaPage[];
}

export interface SurfaceChanges {
  format: typeof SURFACE_CHANGES_FORMAT;
  version: typeof FEDERATION_WIRE_VERSION;
  invitation: string;
  checkedAt: number;
  fromCursor: number;
  toCursor: number;
  manifest: SurfaceManifest;
  operations: SurfaceManifest['operations'];
  currentPageIds: string[];
  pages: ReplicaPage[];
}

export interface FederationInvitation {
  id: string;
  spaceId: string;
  issuedBy: string;
  status: 'active' | 'revoked' | 'expired';
  issuedAt: number;
  expiresAt: number;
  revokedAt: number | null;
  lastUsedAt: number | null;
}

interface InvitationRow {
  id: string;
  space_id: string;
  issued_by: string;
  status: FederationInvitation['status'];
  issued_at: number;
  expires_at: number;
  revoked_at: number | null;
  last_used_at: number | null;
}

const invitationOf = (row: InvitationRow): FederationInvitation => ({
  id: row.id,
  spaceId: row.space_id,
  issuedBy: row.issued_by,
  status: row.status,
  issuedAt: row.issued_at,
  expiresAt: row.expires_at,
  revokedAt: row.revoked_at,
  lastUsedAt: row.last_used_at,
});

export function issueFederationInvitation(
  store: Store,
  space: SharedSpace,
  issuedBy: string,
  expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000,
): { invitation: FederationInvitation; secret: string } {
  if (space.status === 'withdrawn') throw new Error('la superficie fue retirada de la federación');
  const now = Date.now();
  if (expiresAt <= now) throw new Error('la invitación debe vencer en el futuro');
  const id = `federation-invitation:${randomUUID()}`;
  const secret = `vera_follow_${randomBytes(32).toString('base64url')}`;
  store.db.prepare(`INSERT INTO federation_invitations
    (id,space_id,issued_by,secret_digest,status,issued_at,expires_at,revoked_at,last_used_at)
    VALUES (?,?,?,?,'active',?,?,NULL,NULL)`).run(
    id, space.id, issuedBy, digestOf(secret), now, expiresAt,
  );
  return {
    secret,
    invitation: { id, spaceId: space.id, issuedBy, status: 'active', issuedAt: now,
      expiresAt, revokedAt: null, lastUsedAt: null },
  };
}

export function federationInvitations(store: Store, spaceId?: string): FederationInvitation[] {
  const rows = (spaceId === undefined
    ? store.db.prepare('SELECT * FROM federation_invitations ORDER BY issued_at DESC').all()
    : store.db.prepare('SELECT * FROM federation_invitations WHERE space_id=? ORDER BY issued_at DESC').all(spaceId)
  ) as unknown as InvitationRow[];
  return rows.map(invitationOf);
}

export function revokeFederationInvitation(store: Store, id: string): FederationInvitation | null {
  const now = Date.now();
  const changed = store.db.prepare(`UPDATE federation_invitations
    SET status='revoked',revoked_at=? WHERE id=? AND status='active'`).run(now, id);
  if (Number(changed.changes) === 0) return null;
  return invitationOf(store.db.prepare('SELECT * FROM federation_invitations WHERE id=?').get(id) as unknown as InvitationRow);
}

export function resolveFederationInvitation(
  store: Store,
  secret: string,
  spaceId: string,
): FederationInvitation | null {
  const now = Date.now();
  const row = store.db.prepare('SELECT * FROM federation_invitations WHERE secret_digest=?')
    .get(digestOf(secret)) as InvitationRow | undefined;
  if (row === undefined || row.space_id !== spaceId || row.status !== 'active') return null;
  if (row.expires_at <= now) {
    store.db.prepare("UPDATE federation_invitations SET status='expired' WHERE id=?").run(row.id);
    return null;
  }
  store.db.prepare('UPDATE federation_invitations SET last_used_at=? WHERE id=?').run(now, row.id);
  return { ...invitationOf(row), lastUsedAt: now };
}

function selection(graph: VeraGraph, space: SharedSpace): ReadonlySet<string> {
  return new Set(graph.pages().filter((page) => pageBelongsToSharedSpace(graph, space, page.id)).map((page) => page.id));
}

function replicaPage(graph: VeraGraph, manifest: SurfaceManifest, pageId: string): ReplicaPage {
  const page = graph.page(pageId);
  const projected = manifest.pages.find((one) => one.id === pageId);
  if (page === undefined || projected === undefined) throw new Error(`la página ${pageId} salió de la superficie`);
  const projectedBlocks = new Map(projected.blocks.map((block) => [block.id, block]));
  return {
    id: page.id,
    title: page.title,
    visibility: page.visibility,
    revision: projected.revision,
    blocks: graph.blocksOf(page.id).map((block) => {
      const inventory = projectedBlocks.get(block.stableId);
      if (inventory === undefined) throw new Error(`el bloque ${block.stableId} falta en el manifiesto`);
      return {
        id: block.stableId,
        parent: block.parent,
        position: block.position,
        content: block.content,
        revision: inventory.revision,
        authoredBy: inventory.authoredBy,
      };
    }),
  };
}

export function snapshotForSurface(input: {
  store: Store; graph: VeraGraph; space: SharedSpace; invitation: FederationInvitation;
}): SurfaceSnapshot {
  const readablePages = selection(input.graph, input.space);
  const manifest = surfaceManifest({ ...input, readablePages });
  return {
    format: SURFACE_SNAPSHOT_FORMAT,
    version: FEDERATION_WIRE_VERSION,
    invitation: input.invitation.id,
    capturedAt: Date.now(),
    manifest,
    pages: manifest.pages.map((page) => replicaPage(input.graph, manifest, page.id)),
  };
}

export function changesForSurface(input: {
  store: Store; graph: VeraGraph; space: SharedSpace; invitation: FederationInvitation; after: number;
}): SurfaceChanges {
  const readablePages = selection(input.graph, input.space);
  const manifest = surfaceManifest({ ...input, readablePages });
  const allOps = input.graph.operations();
  const globalMax = allOps.length > 0 ? allOps[allOps.length - 1]!.sequence : 0;
  // subscriber cursor may exceed manifest cursor (pages left selection) but not the global sequence
  if (!Number.isSafeInteger(input.after) || input.after < 0 || input.after > globalMax) {
    throw new RangeError('el cursor no pertenece a esta revisión de la superficie');
  }
  const current = new Set(manifest.pages.map((page) => page.id));
  const touched = new Set<string>();
  let uncertain = false;
  const operations = manifest.operations.filter((one) => one.sequence > input.after);
  for (const operation of operations) {
    if (current.has(operation.subject)) { touched.add(operation.subject); continue; }
    const block = input.graph.block(operation.subject);
    if (block !== undefined && current.has(block.page)) { touched.add(block.page); continue; }
    uncertain = true;
  }
  if (uncertain) for (const page of current) touched.add(page);
  return {
    format: SURFACE_CHANGES_FORMAT,
    version: FEDERATION_WIRE_VERSION,
    invitation: input.invitation.id,
    checkedAt: Date.now(),
    fromCursor: input.after,
    toCursor: Math.max(input.after, manifest.revision.cursor),
    manifest,
    operations,
    currentPageIds: [...current].sort(),
    pages: [...touched].sort().map((page) => replicaPage(input.graph, manifest, page)),
  };
}

interface SubscriptionRow {
  id: string;
  source_origin: string;
  source_instance: string;
  source_graph: string;
  source_surface: string;
  source_slug: string;
  source_name: string;
  invitation_id: string;
  status: 'active' | 'stopped' | 'withdrawn';
  freshness: 'current' | 'stale' | 'unreachable' | 'revoked';
  observed_cursor: number;
  observed_operation: string | null;
  manifest_digest: string;
  last_checked_at: number;
  last_success_at: number | null;
  last_error: string | null;
  created_at: number;
}

export interface FederationSubscription {
  id: string;
  sourceOrigin: string;
  sourceInstance: string;
  sourceGraph: string;
  sourceSurface: string;
  sourceSlug: string;
  sourceName: string;
  invitationId: string;
  status: SubscriptionRow['status'];
  freshness: SubscriptionRow['freshness'];
  observedCursor: number;
  observedOperation: string | null;
  manifestDigest: string;
  lastCheckedAt: number;
  lastSuccessAt: number | null;
  lastError: string | null;
  createdAt: number;
}

const subscriptionOf = (row: SubscriptionRow): FederationSubscription => ({
  id: row.id,
  sourceOrigin: row.source_origin,
  sourceInstance: row.source_instance,
  sourceGraph: row.source_graph,
  sourceSurface: row.source_surface,
  sourceSlug: row.source_slug,
  sourceName: row.source_name,
  invitationId: row.invitation_id,
  status: row.status,
  freshness: row.freshness,
  observedCursor: row.observed_cursor,
  observedOperation: row.observed_operation,
  manifestDigest: row.manifest_digest,
  lastCheckedAt: row.last_checked_at,
  lastSuccessAt: row.last_success_at,
  lastError: row.last_error,
  createdAt: row.created_at,
});

function canonicalOrigin(raw: string): string {
  const url = new URL(raw);
  const loopback = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !loopback) throw new Error('la fuente debe usar HTTPS; HTTP sólo se admite en loopback');
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    throw new Error('el origen no admite credenciales, consulta ni fragmento');
  }
  return url.origin;
}

async function bytesFrom(response: Response, maximum: number): Promise<Uint8Array> {
  const announced = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(announced) && announced > maximum) throw new Error('la respuesta federada excede el límite');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > maximum) throw new Error('la respuesta federada excede el límite');
  return bytes;
}

async function remoteJson<T>(origin: string, path: string, secret: string): Promise<T> {
  const response = await fetch(`${origin}${path}`, {
    headers: { authorization: `Bearer ${secret}`, accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  const bytes = await bytesFrom(response, 64 * 1024 * 1024);
  const body = JSON.parse(new TextDecoder().decode(bytes)) as T & { error?: string };
  if (!response.ok) throw new FederationRemoteError(body.error ?? `la fuente respondió HTTP ${response.status}`, response.status);
  return body;
}

function validateSnapshot(snapshot: SurfaceSnapshot): void {
  if (snapshot.format !== SURFACE_SNAPSHOT_FORMAT || snapshot.version !== FEDERATION_WIRE_VERSION) {
    throw new Error('la fuente usa un formato de snapshot incompatible');
  }
  if (!verifySurfaceManifest(snapshot.manifest)) throw new Error('el digest del manifiesto no coincide');
  const inventory = new Set(snapshot.manifest.pages.map((page) => page.id));
  if (snapshot.pages.length !== inventory.size || snapshot.pages.some((page) => !inventory.has(page.id))) {
    throw new Error('el snapshot no coincide con el inventario del manifiesto');
  }
}

async function retainMedia(
  objectsRoot: string | null,
  origin: string,
  slug: string,
  secret: string,
  manifest: SurfaceManifest,
): Promise<void> {
  if (manifest.media.length === 0) return;
  if (objectsRoot === null) throw new Error('esta VERA no tiene almacén de objetos para la réplica');
  for (const asset of manifest.media) {
    const response = await fetch(`${origin}/federation/surfaces/${encodeURIComponent(slug)}/media/${asset.hash}`, {
      headers: { authorization: `Bearer ${secret}` }, redirect: 'error', signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`la fuente no entregó el medio ${asset.path}`);
    const bytes = await bytesFrom(response, Math.max(asset.byteSize, 1));
    if (bytes.byteLength !== asset.byteSize || hashBytes(bytes) !== asset.hash) {
      throw new Error(`el medio ${asset.path} no coincide con su manifiesto`);
    }
    putObject(objectsRoot, bytes);
  }
}

function replaceReplica(store: Store, subscription: string, manifest: SurfaceManifest, pages: ReplicaPage[]): void {
  const insertPage = store.db.prepare(`INSERT INTO federated_replica_pages
    (subscription_id,source_page_id,title,visibility,source_revision) VALUES (?,?,?,?,?)
    ON CONFLICT(subscription_id,source_page_id) DO UPDATE SET
      title=excluded.title,visibility=excluded.visibility,source_revision=excluded.source_revision`);
  const insertBlock = store.db.prepare(`INSERT INTO federated_replica_blocks
    (subscription_id,source_block_id,source_page_id,parent_source_block_id,position,content,source_revision,authored_by)
    VALUES (?,?,?,?,?,?,?,?)`);
  for (const page of pages) {
    insertPage.run(subscription, page.id, page.title, page.visibility, page.revision);
    store.db.prepare('DELETE FROM federated_replica_blocks WHERE subscription_id=? AND source_page_id=?')
      .run(subscription, page.id);
    for (const block of page.blocks) insertBlock.run(subscription, block.id, page.id, block.parent,
      block.position, block.content, block.revision, block.authoredBy);
  }
  store.db.prepare('DELETE FROM federated_replica_authors WHERE subscription_id=?').run(subscription);
  const author = store.db.prepare(`INSERT INTO federated_replica_authors
    (subscription_id,source_author_id,name,kind) VALUES (?,?,?,?)`);
  for (const one of manifest.authors) author.run(subscription, one.id, one.name, one.kind);
  store.db.prepare('DELETE FROM federated_replica_media WHERE subscription_id=?').run(subscription);
  const medium = store.db.prepare(`INSERT INTO federated_replica_media
    (subscription_id,source_path,hash,media_type,byte_size) VALUES (?,?,?,?,?)`);
  for (const one of manifest.media) medium.run(subscription, one.path, one.hash, one.mediaType, one.byteSize);
}

export async function followFederatedSurface(input: {
  store: Store; objectsRoot: string | null; sourceOrigin: string; slug: string; secret: string;
}): Promise<FederationSubscription> {
  const origin = canonicalOrigin(input.sourceOrigin);
  const slug = input.slug.trim();
  if (slug === '') throw new Error('falta la ruta de la superficie');
  const snapshot = await remoteJson<SurfaceSnapshot>(origin,
    `/federation/surfaces/${encodeURIComponent(slug)}/snapshot`, input.secret);
  validateSnapshot(snapshot);
  const known = input.store.db.prepare(`SELECT * FROM federation_subscriptions
    WHERE source_instance=? AND source_surface=?`).get(
    snapshot.manifest.source.instance, snapshot.manifest.surface.id,
  ) as SubscriptionRow | undefined;
  if (known !== undefined) {
    const subscription = subscriptionOf(known);
    if (subscription.invitationId === snapshot.invitation) return subscription;
    throw new Error('esta VERA ya sigue esa superficie');
  }
  await retainMedia(input.objectsRoot, origin, slug, input.secret, snapshot.manifest);
  const now = Date.now();
  const id = `subscription:${randomUUID()}`;
  const manifest = snapshot.manifest;
  input.store.db.exec('BEGIN');
  try {
    input.store.db.prepare(`INSERT INTO federation_subscriptions
      (id,source_origin,source_instance,source_graph,source_surface,source_slug,source_name,invitation_id,
       status,freshness,observed_cursor,observed_operation,manifest_digest,last_checked_at,last_success_at,last_error,created_at)
      VALUES (?,?,?,?,?,?,?,?,'active','current',?,?,?,?,?,NULL,?)`).run(
      id, origin, manifest.source.instance, manifest.source.graph, manifest.surface.id, manifest.surface.slug,
      manifest.surface.name, snapshot.invitation, manifest.revision.cursor, manifest.revision.operation,
      manifest.digest.value, now, now, now,
    );
    input.store.db.prepare(`INSERT INTO federation_subscription_secrets (subscription_id,secret,saved_at,last_used_at)
      VALUES (?,?,?,?)`).run(id, input.secret, now, now);
    replaceReplica(input.store, id, manifest, snapshot.pages);
    input.store.db.exec('COMMIT');
  } catch (error) { input.store.db.exec('ROLLBACK'); throw error; }
  return federationSubscription(input.store, id)!;
}

export function federationSubscriptions(store: Store): FederationSubscription[] {
  return (store.db.prepare('SELECT * FROM federation_subscriptions ORDER BY created_at DESC').all() as unknown as SubscriptionRow[])
    .map(subscriptionOf);
}

export function federationSubscription(store: Store, id: string): FederationSubscription | null {
  const row = store.db.prepare('SELECT * FROM federation_subscriptions WHERE id=?').get(id) as SubscriptionRow | undefined;
  return row === undefined ? null : subscriptionOf(row);
}

export function replicaPages(store: Store, subscription: string): ReplicaPage[] {
  const pages = store.db.prepare(`SELECT source_page_id,title,visibility,source_revision
    FROM federated_replica_pages WHERE subscription_id=? ORDER BY title,source_page_id`).all(subscription) as
    { source_page_id: string; title: string; visibility: 'private' | 'public'; source_revision: string | null }[];
  const blocks = store.db.prepare(`SELECT source_block_id,source_page_id,parent_source_block_id,position,content,
    source_revision,authored_by FROM federated_replica_blocks WHERE subscription_id=?
    ORDER BY source_page_id,position,source_block_id`).all(subscription) as {
      source_block_id: string; source_page_id: string; parent_source_block_id: string | null; position: number;
      content: string; source_revision: string | null; authored_by: string | null;
    }[];
  return pages.map((page) => ({
    id: page.source_page_id, title: page.title, visibility: page.visibility, revision: page.source_revision,
    blocks: blocks.filter((block) => block.source_page_id === page.source_page_id).map((block) => ({
      id: block.source_block_id, parent: block.parent_source_block_id, position: block.position,
      content: block.content, revision: block.source_revision, authoredBy: block.authored_by,
    })),
  }));
}

export function replicaMedia(store: Store, subscription: string): {
  path: string; hash: string; mediaType: string; byteSize: number;
}[] {
  return (store.db.prepare(`SELECT source_path,hash,media_type,byte_size
    FROM federated_replica_media WHERE subscription_id=? ORDER BY source_path`)
    .all(subscription) as { source_path: string; hash: string; media_type: string; byte_size: number }[])
    .map((row) => ({ path: row.source_path, hash: row.hash, mediaType: row.media_type, byteSize: row.byte_size }));
}

export async function refreshFederatedSurface(input: {
  store: Store; objectsRoot: string | null; subscription: string;
}): Promise<FederationSubscription> {
  const current = federationSubscription(input.store, input.subscription);
  if (current === null) throw new Error('la suscripción no existe');
  if (current.status === 'stopped') throw new Error('la suscripción está detenida');
  if (current.status === 'withdrawn') throw new Error('la suscripción fue retirada por la fuente');
  const held = input.store.db.prepare('SELECT secret FROM federation_subscription_secrets WHERE subscription_id=?')
    .get(current.id) as { secret: string } | undefined;
  if (held === undefined) throw new Error('la suscripción perdió su credencial local');
  try {
    const changes = await remoteJson<SurfaceChanges>(current.sourceOrigin,
      `/federation/surfaces/${encodeURIComponent(current.sourceSlug)}/changes?after=${current.observedCursor}`, held.secret);
    if (changes.format !== SURFACE_CHANGES_FORMAT || changes.version !== FEDERATION_WIRE_VERSION ||
      !verifySurfaceManifest(changes.manifest)) throw new Error('la actualización federada no es verificable');
    if (changes.manifest.source.instance !== current.sourceInstance ||
      changes.manifest.surface.id !== current.sourceSurface || changes.fromCursor !== current.observedCursor) {
      throw new Error('la actualización no pertenece a esta suscripción');
    }
    if (changes.toCursor < changes.manifest.revision.cursor || changes.operations.some((operation) =>
      operation.sequence <= changes.fromCursor || operation.sequence > changes.manifest.revision.cursor)) {
      throw new Error('el lote incremental no corresponde a su cursor');
    }

    if (changes.manifest.surface.status === 'withdrawn') {
      // @invariant SurfaceWithdrawalPurgesBodyKeepsWitness — no descarga medios de una superficie retirada
      input.store.db.exec('BEGIN');
      try {
        for (const page of replicaPages(input.store, current.id)) {
          retireReplicaPage(input.store, current.id, page.id, 'surface_withdrawn');
        }
        input.store.db.prepare('DELETE FROM federated_replica_authors WHERE subscription_id=?').run(current.id);
        input.store.db.prepare('DELETE FROM federated_replica_media WHERE subscription_id=?').run(current.id);
        input.store.db.prepare('DELETE FROM federation_subscription_secrets WHERE subscription_id=?').run(current.id);
        input.store.db.prepare(`UPDATE federation_subscriptions SET status='withdrawn',freshness='stale',
          observed_cursor=?,observed_operation=?,manifest_digest=?,last_checked_at=?,last_error=NULL WHERE id=?`).run(
          changes.toCursor, changes.manifest.revision.operation, changes.manifest.digest.value,
          changes.checkedAt, current.id,
        );
        input.store.db.exec('COMMIT');
      } catch (error) { input.store.db.exec('ROLLBACK'); throw error; }
    } else {
      await retainMedia(input.objectsRoot, current.sourceOrigin, current.sourceSlug, held.secret, changes.manifest);
      input.store.db.exec('BEGIN');
      try {
        replaceReplica(input.store, current.id, changes.manifest, changes.pages);
        const keep = new Set(changes.currentPageIds);
        for (const page of replicaPages(input.store, current.id)) {
          if (!keep.has(page.id)) retireReplicaPage(input.store, current.id, page.id, 'left_selection');
        }
        // @invariant CursorIsMonotonic — toCursor >= observedCursor; max preserves this
        const advancedCursor = Math.max(changes.toCursor, current.observedCursor);
        const advancedOperation = advancedCursor > current.observedCursor
          ? changes.manifest.revision.operation : (current.observedOperation ?? changes.manifest.revision.operation);
        input.store.db.prepare(`UPDATE federation_subscriptions SET status='active',freshness='current',observed_cursor=?,
          observed_operation=?,manifest_digest=?,last_checked_at=?,last_success_at=?,last_error=NULL WHERE id=?`).run(
          advancedCursor, advancedOperation, changes.manifest.digest.value,
          changes.checkedAt, changes.checkedAt, current.id,
        );
        input.store.db.prepare('UPDATE federation_subscription_secrets SET last_used_at=? WHERE subscription_id=?')
          .run(changes.checkedAt, current.id);
        input.store.db.exec('COMMIT');
      } catch (error) { input.store.db.exec('ROLLBACK'); throw error; }
    }
  } catch (error) {
    // @invariant RevocationAndWithdrawalAreNotSynonyms
    const freshness = (error instanceof FederationRemoteError && (error.httpStatus === 401 || error.httpStatus === 403))
      ? 'revoked' as const
      : (error instanceof TypeError || (error instanceof Error && error.name === 'AbortError'))
        ? 'unreachable' as const : 'stale' as const;
    const msg = error instanceof Error ? error.message : String(error);
    input.store.db.prepare(`UPDATE federation_subscriptions SET freshness=?,last_checked_at=?,last_error=? WHERE id=?`)
      .run(freshness, Date.now(), msg, current.id);
    throw error;
  }
  return federationSubscription(input.store, current.id)!;
}

export function stopFederatedSurface(store: Store, id: string): FederationSubscription | null {
  if (federationSubscription(store, id) === null) return null;
  store.db.exec('BEGIN');
  try {
    store.db.prepare("UPDATE federation_subscriptions SET status='stopped',freshness='stale' WHERE id=?").run(id);
    store.db.prepare('DELETE FROM federation_subscription_secrets WHERE subscription_id=?').run(id);
    store.db.exec('COMMIT');
  } catch (error) { store.db.exec('ROLLBACK'); throw error; }
  return federationSubscription(store, id);
}

function retireReplicaPage(store: Store, subscriptionId: string, pageId: string, reason: 'left_selection' | 'surface_withdrawn'): void {
  const page = store.db.prepare('SELECT source_revision FROM federated_replica_pages WHERE subscription_id=? AND source_page_id=?')
    .get(subscriptionId, pageId) as { source_revision: string | null } | undefined;
  store.db.prepare(`INSERT INTO federated_replica_retirements (id,subscription_id,source_page_id,reason,observed_at,source_revision) VALUES (?,?,?,?,?,?)`)
    .run(`retirement:${randomUUID()}`, subscriptionId, pageId, reason, Date.now(), page?.source_revision ?? null);
  store.db.prepare('DELETE FROM federated_replica_pages WHERE subscription_id=? AND source_page_id=?')
    .run(subscriptionId, pageId);
}

export function replicaRetirements(store: Store, subscription: string): {
  id: string; sourcePageId: string | null; reason: string; observedAt: number; sourceRevision: string | null;
}[] {
  return (store.db.prepare('SELECT id,source_page_id,reason,observed_at,source_revision FROM federated_replica_retirements WHERE subscription_id=? ORDER BY observed_at DESC')
    .all(subscription) as { id: string; source_page_id: string | null; reason: string; observed_at: number; source_revision: string | null }[])
    .map((row) => ({ id: row.id, sourcePageId: row.source_page_id, reason: row.reason, observedAt: row.observed_at, sourceRevision: row.source_revision }));
}
