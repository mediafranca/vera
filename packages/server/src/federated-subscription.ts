import { createHash, randomBytes, randomUUID } from 'node:crypto';

import type { VeraGraph } from '@vera/core';
import { saveParticipant, type Store } from '@vera/store';
import { hashBytes, putObject } from '@vera/store/objects';

import { digestOf } from './credentials.ts';
import { canonicalParticipant } from './participant-identities.ts';
import { pageBelongsToSharedSpace, type SharedSpace } from './shared-spaces.ts';
import {
  surfaceManifest,
  verifySurfaceManifest,
  type SurfaceManifest,
} from './federated-surface.ts';

export const SURFACE_SNAPSHOT_FORMAT = 'vera.surface-snapshot';
export const SURFACE_CHANGES_FORMAT = 'vera.surface-changes';
export const FEDERATION_WIRE_VERSION = 1;
export const FEDERATION_CONVERGENCE_STRATEGY = 'manifest-replace-v1';
export type FederationPermission = 'read' | 'contribute';

const readPermissions = (held: string | undefined): FederationPermission[] => {
  const values = new Set((held ?? 'read').split(','));
  return (['read', 'contribute'] as const).filter((permission) => values.has(permission));
};

class FederationRemoteError extends Error {
  readonly httpStatus: number;
  readonly body: Record<string, unknown>;
  constructor(message: string, httpStatus: number, body: Record<string, unknown> = {}) {
    super(message);
    this.name = 'FederationRemoteError';
    this.httpStatus = httpStatus;
    this.body = body;
  }
}

class FederationTransportError extends Error {
  constructor(message: string) { super(message); this.name = 'FederationTransportError'; }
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
  permissions?: FederationPermission[];
  identity?: FederationIdentityBinding | null;
  capturedAt: number;
  manifest: SurfaceManifest;
  pages: ReplicaPage[];
}

export interface SurfaceChanges {
  format: typeof SURFACE_CHANGES_FORMAT;
  version: typeof FEDERATION_WIRE_VERSION;
  invitation: string;
  permissions?: FederationPermission[];
  identity?: FederationIdentityBinding | null;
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
  permissions: FederationPermission[];
  identityRequired: boolean;
  identity: FederationIdentityBinding | null;
  status: 'active' | 'revoked' | 'expired';
  issuedAt: number;
  expiresAt: number;
  revokedAt: number | null;
  lastUsedAt: number | null;
}

export interface FederationIdentityBinding {
  link: string;
  relationship: string;
  localParticipant: string;
  localParticipantName: string;
  localSubject: string;
  remoteVera: string;
  remoteParticipant: string;
  remoteSubject: string;
}

interface InvitationRow {
  id: string;
  space_id: string;
  issued_by: string;
  pairwise_link_id: string | null;
  permissions: string;
  status: FederationInvitation['status'];
  issued_at: number;
  expires_at: number;
  revoked_at: number | null;
  last_used_at: number | null;
}

function federationIdentityBinding(store: Store, link: string | null): FederationIdentityBinding | null {
  if (link === null) return null;
  const row = store.db.prepare(`SELECT link.id,link.relationship_id,link.participant_id,p.name,
      link.local_subject,link.remote_vera,link.remote_participant,link.remote_subject
    FROM pairwise_human_identity_links link JOIN participants p ON p.id=link.participant_id
    WHERE link.graph_id=? AND link.id=? AND link.status='active'`).get(store.graphId, link) as {
      id: string; relationship_id: string; participant_id: string; name: string; local_subject: string;
      remote_vera: string; remote_participant: string; remote_subject: string;
    } | undefined;
  if (row === undefined) return null;
  return { link: row.id, relationship: row.relationship_id, localParticipant: row.participant_id,
    localParticipantName: row.name, localSubject: row.local_subject, remoteVera: row.remote_vera,
    remoteParticipant: row.remote_participant, remoteSubject: row.remote_subject };
}

export function federationIdentityLinks(store: Store): FederationIdentityBinding[] {
  const ids = store.db.prepare(`SELECT id FROM pairwise_human_identity_links
    WHERE graph_id=? AND status='active' ORDER BY linked_at DESC,id`).all(store.graphId) as Array<{ id: string }>;
  return ids.flatMap(({ id }) => {
    const binding = federationIdentityBinding(store, id);
    return binding === null ? [] : [binding];
  });
}

const invitationOf = (store: Store, row: InvitationRow): FederationInvitation => ({
  id: row.id,
  spaceId: row.space_id,
  issuedBy: row.issued_by,
  permissions: readPermissions(row.permissions),
  identityRequired: row.pairwise_link_id !== null,
  identity: federationIdentityBinding(store, row.pairwise_link_id),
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
  permissions: FederationPermission[] = ['read'],
  expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000,
  pairwiseLink: string | null = null,
): { invitation: FederationInvitation; secret: string } {
  if (space.status === 'withdrawn') throw new Error('la superficie fue retirada de la federación');
  const now = Date.now();
  if (expiresAt <= now) throw new Error('la invitación debe vencer en el futuro');
  const id = `federation-invitation:${randomUUID()}`;
  const secret = `vera_follow_${randomBytes(32).toString('base64url')}`;
  const granted = [...new Set<FederationPermission>(['read', ...permissions])]
    .filter((permission): permission is FederationPermission => permission === 'read' || permission === 'contribute');
  if (pairwiseLink !== null && federationIdentityBinding(store, pairwiseLink) === null) {
    throw new Error('el vínculo humano pareado no existe o fue revocado');
  }
  store.db.prepare(`INSERT INTO federation_invitations
    (id,space_id,issued_by,pairwise_link_id,permissions,secret_digest,status,issued_at,expires_at,revoked_at,last_used_at)
    VALUES (?,?,?,?,?,?,'active',?,?,NULL,NULL)`).run(
    id, space.id, issuedBy, pairwiseLink, granted.join(','), digestOf(secret), now, expiresAt,
  );
  const invitation = invitationOf(store, store.db.prepare('SELECT * FROM federation_invitations WHERE id=?')
    .get(id) as unknown as InvitationRow);
  return { secret, invitation };
}

export function federationInvitations(store: Store, spaceId?: string): FederationInvitation[] {
  const rows = (spaceId === undefined
    ? store.db.prepare('SELECT * FROM federation_invitations ORDER BY issued_at DESC').all()
    : store.db.prepare('SELECT * FROM federation_invitations WHERE space_id=? ORDER BY issued_at DESC').all(spaceId)
  ) as unknown as InvitationRow[];
  return rows.map((row) => invitationOf(store, row));
}

export function revokeFederationInvitation(store: Store, id: string): FederationInvitation | null {
  const now = Date.now();
  const changed = store.db.prepare(`UPDATE federation_invitations
    SET status='revoked',revoked_at=? WHERE id=? AND status='active'`).run(now, id);
  if (Number(changed.changes) === 0) return null;
  return invitationOf(store, store.db.prepare('SELECT * FROM federation_invitations WHERE id=?').get(id) as unknown as InvitationRow);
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
  const invitation = invitationOf(store, row);
  if (invitation.identityRequired && invitation.identity === null) return null;
  return { ...invitation, lastUsedAt: now };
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
    permissions: input.invitation.permissions,
    identity: input.invitation.identity,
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
    permissions: input.invitation.permissions,
    identity: input.invitation.identity,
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
  identity_relationship: string | null;
  local_identity_subject: string | null;
  remote_identity_subject: string | null;
  local_identity_participant: string | null;
  permissions: string;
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
  identity: { relationship: string; localSubject: string; remoteSubject: string; participant: string } | null;
  permissions: FederationPermission[];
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

export interface FederationConvergenceRound {
  id: string;
  subscription: string;
  strategy: typeof FEDERATION_CONVERGENCE_STRATEGY | string;
  fromCursor: number;
  toCursor: number;
  manifestDigest: string;
  operationCount: number;
  outcome: 'converged' | 'no_change' | 'withdrawn';
  checkedAt: number;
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
  identity: row.identity_relationship === null || row.local_identity_subject === null ||
      row.remote_identity_subject === null || row.local_identity_participant === null ? null : {
        relationship: row.identity_relationship,
        localSubject: row.local_identity_subject,
        remoteSubject: row.remote_identity_subject,
        participant: row.local_identity_participant,
      },
  permissions: readPermissions(row.permissions),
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

async function remoteJson<T>(origin: string, path: string, secret: string,
  write?: { method: 'POST'; body: unknown }): Promise<T> {
  const response = await remoteFetch(origin, path, {
    method: write?.method ?? 'GET',
    headers: { authorization: `Bearer ${secret}`, accept: 'application/json',
      ...(write === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(write === undefined ? {} : { body: JSON.stringify(write.body) }),
  });
  const bytes = await bytesFrom(response, 64 * 1024 * 1024);
  const body = JSON.parse(new TextDecoder().decode(bytes)) as T & { error?: string };
  if (!response.ok) throw new FederationRemoteError(
    body.error ?? `la fuente respondió HTTP ${response.status}`,
    response.status,
    body as Record<string, unknown>,
  );
  return body;
}

function transportCode(error: unknown, seen = new Set<unknown>()): string {
  if (error === null || typeof error !== 'object' || seen.has(error)) return '';
  seen.add(error);
  if ('code' in error && typeof error.code === 'string') return error.code;
  if ('cause' in error) {
    const nested = transportCode(error.cause, seen);
    if (nested !== '') return nested;
  }
  if ('errors' in error && Array.isArray(error.errors)) {
    for (const nested of error.errors) {
      const code = transportCode(nested, seen);
      if (code !== '') return code;
    }
  }
  return '';
}

function transportFailure(origin: string, error: unknown): FederationTransportError {
  const held = error instanceof Error ? error : new Error(String(error));
  const code = transportCode(held);
  const host = new URL(origin).hostname;
  if (held.name === 'TimeoutError' || held.name === 'AbortError' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT') {
    return new FederationTransportError(`la fuente ${origin} no respondió antes de 20 segundos`);
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return new FederationTransportError(`no se pudo resolver el nombre ${host} de la fuente ${origin}`);
  }
  if (code === 'ECONNREFUSED') return new FederationTransportError(`la fuente ${origin} rechazó la conexión`);
  if (code.includes('CERT') || code.includes('TLS') || code.includes('SSL') || code.includes('VERIFY')) {
    return new FederationTransportError(`no se pudo verificar la conexión HTTPS con la fuente ${origin}`);
  }
  return new FederationTransportError(`no se pudo conectar con la fuente ${origin}${code === '' ? '' : ` (${code})`}`);
}

async function remoteFetch(origin: string, path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`${origin}${path}`, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    throw transportFailure(origin, error);
  }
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
    const response = await remoteFetch(origin,
      `/federation/surfaces/${encodeURIComponent(slug)}/media/${asset.hash}`,
      { headers: { authorization: `Bearer ${secret}` } });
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
  localParticipant: string | null;
}): Promise<FederationSubscription> {
  const origin = canonicalOrigin(input.sourceOrigin);
  const slug = input.slug.trim();
  if (slug === '') throw new Error('falta la ruta de la superficie');
  const snapshot = await remoteJson<SurfaceSnapshot>(origin,
    `/federation/surfaces/${encodeURIComponent(slug)}/snapshot`, input.secret);
  validateSnapshot(snapshot);
  const paired = (() => {
    if (snapshot.identity == null) return null;
    if (input.localParticipant === null) throw new Error('la invitación pareada necesita una persona local');
    const localVera = input.store.db.prepare('SELECT federation_id FROM instances WHERE graph_id=?')
      .get(input.store.graphId) as { federation_id: string } | undefined;
    if (localVera?.federation_id !== snapshot.identity.remoteVera ||
      snapshot.identity.remoteParticipant !== input.localParticipant) {
      throw new Error('la invitación pareada está dirigida a otra persona o a otra VERA');
    }
    const link = input.store.db.prepare(`SELECT relationship_id,participant_id,local_subject,remote_vera,
        remote_participant,remote_subject FROM pairwise_human_identity_links
      WHERE graph_id=? AND relationship_id=? AND participant_id=? AND status='active'`).get(
      input.store.graphId, snapshot.identity.relationship, input.localParticipant,
    ) as { relationship_id: string; participant_id: string; local_subject: string; remote_vera: string;
      remote_participant: string; remote_subject: string } | undefined;
    if (link === undefined || link.local_subject !== snapshot.identity.remoteSubject ||
      link.remote_vera !== snapshot.manifest.source.instance ||
      link.remote_participant !== snapshot.identity.localParticipant ||
      link.remote_subject !== snapshot.identity.localSubject) {
      throw new Error('la identidad pareada de la invitación no coincide con esta persona');
    }
    return link;
  })();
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
    const permissions = snapshot.permissions ?? ['read'];
    input.store.db.prepare(`INSERT INTO federation_subscriptions
      (id,source_origin,source_instance,source_graph,source_surface,source_slug,source_name,invitation_id,
       identity_relationship,local_identity_subject,remote_identity_subject,local_identity_participant,
       permissions,status,freshness,observed_cursor,observed_operation,manifest_digest,last_checked_at,last_success_at,last_error,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?, ?,?,'active','current',?,?,?,?,?,NULL,?)`).run(
      id, origin, manifest.source.instance, manifest.source.graph, manifest.surface.id, manifest.surface.slug,
      manifest.surface.name, snapshot.invitation, paired?.relationship_id ?? null, paired?.local_subject ?? null,
      paired?.remote_subject ?? null, paired?.participant_id ?? null, permissions.join(','), manifest.revision.cursor, manifest.revision.operation,
      manifest.digest.value, now, now, now,
    );
    input.store.db.prepare(`INSERT INTO federation_subscription_secrets (subscription_id,secret,saved_at,last_used_at)
      VALUES (?,?,?,?)`).run(id, input.secret, now, now);
    replaceReplica(input.store, id, manifest, snapshot.pages);
    recordConvergenceRound(input.store, {
      subscription: id,
      fromCursor: 0,
      toCursor: manifest.revision.cursor,
      manifestDigest: manifest.digest.value,
      operations: manifest.operations,
      outcome: 'converged',
      checkedAt: now,
    });
    input.store.db.exec('COMMIT');
  } catch (error) { input.store.db.exec('ROLLBACK'); throw error; }
  return federationSubscription(input.store, id)!;
}

export function federationSubscriptions(store: Store): FederationSubscription[] {
  return (store.db.prepare("SELECT * FROM federation_subscriptions WHERE status='active' ORDER BY created_at DESC")
    .all() as unknown as SubscriptionRow[])
    .map(subscriptionOf);
}

export function federationSubscription(store: Store, id: string): FederationSubscription | null {
  const row = store.db.prepare('SELECT * FROM federation_subscriptions WHERE id=?').get(id) as SubscriptionRow | undefined;
  return row === undefined ? null : subscriptionOf(row);
}

/**
 * Reemplaza únicamente la dirección de transporte de una suscripción.
 * La capacidad ya retenida debe demostrar primero que la dirección propuesta
 * sirve la misma instancia y la misma superficie; cursores, identidad y
 * autoridad local permanecen intactos.
 */
export async function replaceFederatedSourceOrigin(input: {
  store: Store; subscription: string; sourceOrigin: string;
}): Promise<FederationSubscription> {
  const current = federationSubscription(input.store, input.subscription);
  if (current === null) throw new Error('la suscripción no existe');
  if (current.status !== 'active') throw new Error('sólo una suscripción activa puede cambiar de origen');
  const held = input.store.db.prepare('SELECT secret FROM federation_subscription_secrets WHERE subscription_id=?')
    .get(current.id) as { secret: string } | undefined;
  if (held === undefined) throw new Error('la suscripción perdió su credencial local');
  const origin = canonicalOrigin(input.sourceOrigin);
  const snapshot = await remoteJson<SurfaceSnapshot>(origin,
    `/federation/surfaces/${encodeURIComponent(current.sourceSlug)}/snapshot`, held.secret);
  validateSnapshot(snapshot);
  if (snapshot.manifest.source.instance !== current.sourceInstance ||
    snapshot.manifest.surface.id !== current.sourceSurface ||
    snapshot.manifest.surface.slug !== current.sourceSlug) {
    throw new Error('la dirección propuesta pertenece a otra VERA o a otra superficie');
  }
  if ((current.identity === null) !== (snapshot.identity == null) ||
    (current.identity !== null && snapshot.identity != null && (
      snapshot.identity.relationship !== current.identity.relationship ||
      snapshot.identity.localSubject !== current.identity.remoteSubject ||
      snapshot.identity.remoteSubject !== current.identity.localSubject ||
      snapshot.identity.remoteParticipant !== current.identity.participant
    ))) {
    throw new Error('la identidad pareada de la dirección propuesta no coincide con esta suscripción');
  }
  const now = Date.now();
  input.store.db.prepare(`UPDATE federation_subscriptions SET source_origin=?,last_checked_at=?,last_error=NULL
    WHERE id=?`).run(origin, now, current.id);
  input.store.db.prepare('UPDATE federation_subscription_secrets SET last_used_at=? WHERE subscription_id=?')
    .run(now, current.id);
  return federationSubscription(input.store, current.id)!;
}

export function federationConvergenceRounds(store: Store, subscription: string): FederationConvergenceRound[] {
  return (store.db.prepare(`SELECT id,subscription_id,strategy,from_cursor,to_cursor,manifest_digest,
    operation_count,outcome,checked_at FROM federation_convergence_rounds
    WHERE subscription_id=? ORDER BY checked_at DESC,id DESC`).all(subscription) as Array<{
      id: string; subscription_id: string; strategy: string; from_cursor: number; to_cursor: number;
      manifest_digest: string; operation_count: number;
      outcome: FederationConvergenceRound['outcome']; checked_at: number;
    }>).map((row) => ({
      id: row.id,
      subscription: row.subscription_id,
      strategy: row.strategy,
      fromCursor: row.from_cursor,
      toCursor: row.to_cursor,
      manifestDigest: row.manifest_digest,
      operationCount: row.operation_count,
      outcome: row.outcome,
      checkedAt: row.checked_at,
    }));
}

function recordConvergenceRound(store: Store, input: {
  subscription: string;
  fromCursor: number;
  toCursor: number;
  manifestDigest: string;
  operations: SurfaceManifest['operations'];
  outcome: FederationConvergenceRound['outcome'];
  checkedAt: number;
}): FederationConvergenceRound {
  if (input.toCursor < input.fromCursor) throw new Error('la convergencia no puede retroceder el cursor');
  const byId = store.db.prepare(`SELECT source_sequence FROM federation_applied_operations
    WHERE subscription_id=? AND source_operation_id=?`);
  const bySequence = store.db.prepare(`SELECT source_operation_id FROM federation_applied_operations
    WHERE subscription_id=? AND source_sequence=?`);
  for (const operation of input.operations) {
    const sameId = byId.get(input.subscription, operation.id) as { source_sequence: number } | undefined;
    if (sameId !== undefined && sameId.source_sequence !== operation.sequence) {
      throw new Error(`la operación ${operation.id} reapareció con otra secuencia`);
    }
    const sameSequence = bySequence.get(input.subscription, operation.sequence) as
      { source_operation_id: string } | undefined;
    if (sameSequence !== undefined && sameSequence.source_operation_id !== operation.id) {
      throw new Error(`la secuencia ${operation.sequence} reapareció con otra operación`);
    }
  }
  const id = `convergence:${randomUUID()}`;
  store.db.prepare(`INSERT INTO federation_convergence_rounds
    (id,subscription_id,strategy,from_cursor,to_cursor,manifest_digest,operation_count,outcome,checked_at)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(
    id, input.subscription, FEDERATION_CONVERGENCE_STRATEGY, input.fromCursor, input.toCursor,
    input.manifestDigest, input.operations.length, input.outcome, input.checkedAt,
  );
  const remember = store.db.prepare(`INSERT OR IGNORE INTO federation_applied_operations
    (subscription_id,source_operation_id,source_sequence,manifest_digest,first_round_id,applied_at)
    VALUES (?,?,?,?,?,?)`);
  for (const operation of input.operations) remember.run(
    input.subscription, operation.id, operation.sequence, input.manifestDigest, id, input.checkedAt,
  );
  return federationConvergenceRounds(store, input.subscription)[0]!;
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

export interface FederationProposalOutboxItem {
  id: string;
  subscription: string;
  originId: string;
  block: string;
  baseRevision: string;
  baseContent: string;
  proposedContent: string;
  purpose: string;
  status: 'queued' | 'sent' | 'conflicted';
  remoteProposal: string | null;
  currentRevision: string | null;
  currentContent: string | null;
  attempts: number;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

interface ProposalOutboxRow {
  id: string; subscription_id: string; origin_id: string; source_block_id: string;
  base_revision: string; base_content: string; proposed_content: string; purpose: string;
  contributor_instance: string; contributor_id: string; contributor_name: string;
  contributor_kind: 'human' | 'agent'; status: FederationProposalOutboxItem['status'];
  remote_proposal_id: string | null; current_revision: string | null; current_content: string | null;
  attempts: number; last_error: string | null; created_at: number; updated_at: number;
}

const outboxItem = (row: ProposalOutboxRow): FederationProposalOutboxItem => ({
  id: row.id,
  subscription: row.subscription_id,
  originId: row.origin_id,
  block: row.source_block_id,
  baseRevision: row.base_revision,
  baseContent: row.base_content,
  proposedContent: row.proposed_content,
  purpose: row.purpose,
  status: row.status,
  remoteProposal: row.remote_proposal_id,
  currentRevision: row.current_revision,
  currentContent: row.current_content,
  attempts: row.attempts,
  lastError: row.last_error,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export function federationProposalOutbox(store: Store, subscription: string): FederationProposalOutboxItem[] {
  return (store.db.prepare(`SELECT * FROM federation_proposal_outbox
    WHERE subscription_id=? ORDER BY created_at,id`).all(subscription) as unknown as ProposalOutboxRow[])
    .map(outboxItem);
}

export function resolveFederatedProposalConflict(input: {
  store: Store;
  subscription: string;
  item: string;
  decision: 'source' | 'local';
  content?: string;
}): FederationProposalOutboxItem | null {
  const row = input.store.db.prepare(`SELECT * FROM federation_proposal_outbox
    WHERE id=? AND subscription_id=?`).get(input.item, input.subscription) as ProposalOutboxRow | undefined;
  if (row === undefined) throw new Error('la propuesta divergente no existe en esta suscripción');
  if (row.status !== 'conflicted') throw new Error('la propuesta ya no está esperando conciliación');
  const replica = input.store.db.prepare(`SELECT source_revision,content FROM federated_replica_blocks
    WHERE subscription_id=? AND source_block_id=?`).get(input.subscription, row.source_block_id) as
    { source_revision: string | null; content: string } | undefined;
  if (replica === undefined || replica.source_revision === null) {
    throw new Error('el bloque ya no pertenece a la réplica actual');
  }
  if (row.current_revision !== replica.source_revision) {
    throw new Error('la fuente volvió a cambiar; actualiza antes de decidir');
  }
  if (input.decision === 'source') {
    input.store.db.prepare('DELETE FROM federation_proposal_outbox WHERE id=?').run(row.id);
    return null;
  }
  if (typeof input.content !== 'string') throw new Error('la versión local conciliada necesita contenido');
  if (input.content === replica.content) {
    input.store.db.prepare('DELETE FROM federation_proposal_outbox WHERE id=?').run(row.id);
    return null;
  }
  input.store.db.prepare(`UPDATE federation_proposal_outbox
    SET base_revision=?,base_content=?,proposed_content=?,status='queued',remote_proposal_id=NULL,
      current_revision=NULL,current_content=NULL,last_error=NULL,updated_at=? WHERE id=?`).run(
    replica.source_revision, replica.content, input.content, Date.now(), row.id,
  );
  return federationProposalOutbox(input.store, input.subscription).find((one) => one.id === row.id)!;
}

export function queueFederatedProposal(input: {
  store: Store;
  subscription: string;
  originId: string;
  block: string;
  revision: string;
  content: string;
  purpose: string;
  contributor: { id: string; name: string; kind: 'human' | 'agent' };
}): FederationProposalOutboxItem {
  const subscription = federationSubscription(input.store, input.subscription);
  if (subscription === null) throw new Error('la suscripción no existe');
  if (subscription.status !== 'active') throw new Error('la suscripción ya no está activa');
  if (!subscription.permissions.includes('contribute')) {
    throw new Error('esta invitación federada no concede contribuciones');
  }
  if (subscription.identity !== null && subscription.identity.participant !== input.contributor.id) {
    throw new Error('la contribución debe firmarla la persona vinculada a esta suscripción');
  }
  const replica = input.store.db.prepare(`SELECT source_revision,content FROM federated_replica_blocks
    WHERE subscription_id=? AND source_block_id=?`).get(subscription.id, input.block) as
    { source_revision: string | null; content: string } | undefined;
  if (replica === undefined) throw new Error('el bloque no pertenece a esta réplica');
  if (replica.source_revision === null || replica.source_revision !== input.revision) {
    throw new Error('la revisión propuesta no coincide con la réplica local');
  }
  const local = input.store.db.prepare('SELECT federation_id FROM instances WHERE graph_id=?').get(
    input.store.graphId,
  ) as { federation_id: string } | undefined;
  if (local === undefined) throw new Error('esta VERA no tiene identidad federada');
  const existing = input.store.db.prepare(`SELECT * FROM federation_proposal_outbox
    WHERE subscription_id=? AND origin_id=?`).get(subscription.id, input.originId) as ProposalOutboxRow | undefined;
  if (existing !== undefined) {
    if (existing.source_block_id !== input.block || existing.base_revision !== input.revision ||
      existing.proposed_content !== input.content || existing.purpose !== input.purpose ||
      existing.contributor_id !== input.contributor.id) {
      throw new Error('ese origen de propuesta ya nombra otra edición');
    }
    return outboxItem(existing);
  }
  const now = Date.now();
  const id = `federation-outbox:${randomUUID()}`;
  input.store.db.prepare(`INSERT INTO federation_proposal_outbox
    (id,subscription_id,origin_id,source_block_id,base_revision,base_content,proposed_content,purpose,
     contributor_instance,contributor_id,contributor_name,contributor_kind,status,remote_proposal_id,
     current_revision,current_content,attempts,last_error,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'queued',NULL,NULL,NULL,0,NULL,?,?)`).run(
    id, subscription.id, input.originId, input.block, input.revision, replica.content, input.content, input.purpose,
    local.federation_id, input.contributor.id, input.contributor.name, input.contributor.kind, now, now,
  );
  return federationProposalOutbox(input.store, subscription.id).find((one) => one.id === id)!;
}

export async function deliverFederatedProposalOutbox(input: {
  store: Store; item: string;
}): Promise<FederationProposalOutboxItem> {
  const row = input.store.db.prepare('SELECT * FROM federation_proposal_outbox WHERE id=?')
    .get(input.item) as ProposalOutboxRow | undefined;
  if (row === undefined) throw new Error('la propuesta en salida no existe');
  if (row.status !== 'queued') return outboxItem(row);
  const subscription = federationSubscription(input.store, row.subscription_id);
  if (subscription === null || subscription.status !== 'active') throw new Error('la suscripción ya no está activa');
  const replica = input.store.db.prepare(`SELECT source_revision,content FROM federated_replica_blocks
    WHERE subscription_id=? AND source_block_id=?`).get(row.subscription_id, row.source_block_id) as
    { source_revision: string | null; content: string } | undefined;
  if (replica === undefined || replica.source_revision !== row.base_revision) {
    input.store.db.prepare(`UPDATE federation_proposal_outbox SET status='conflicted',current_revision=?,
      current_content=?,last_error='la fuente cambió desde la revisión base',updated_at=? WHERE id=?`).run(
      replica?.source_revision ?? null, replica?.content ?? null, Date.now(), row.id,
    );
    return federationProposalOutbox(input.store, row.subscription_id).find((one) => one.id === row.id)!;
  }
  const held = input.store.db.prepare('SELECT secret FROM federation_subscription_secrets WHERE subscription_id=?')
    .get(subscription.id) as { secret: string } | undefined;
  if (held === undefined) throw new Error('la suscripción perdió su credencial local');
  try {
    const result = await remoteJson<{ status: 'awaiting_review' | 'duplicate'; proposal: string; page: string }>(
      subscription.sourceOrigin,
      `/federation/surfaces/${encodeURIComponent(subscription.sourceSlug)}/proposals`,
      held.secret,
      {
        method: 'POST',
        body: {
          originId: row.origin_id,
          block: row.source_block_id,
          revision: row.base_revision,
          content: row.proposed_content,
          purpose: row.purpose,
          contributor: { instance: row.contributor_instance, participant: row.contributor_id,
            name: row.contributor_name, kind: row.contributor_kind,
            ...(subscription.identity === null ? {} : {
              relationship: subscription.identity.relationship,
              subject: subscription.identity.localSubject,
            }) },
        },
      },
    );
    input.store.db.prepare(`UPDATE federation_proposal_outbox SET status='sent',remote_proposal_id=?,
      attempts=attempts+1,last_error=NULL,updated_at=? WHERE id=?`).run(result.proposal, Date.now(), row.id);
  } catch (error) {
    const remoteCurrent = error instanceof FederationRemoteError && error.httpStatus === 409 &&
      error.body['current'] !== null && typeof error.body['current'] === 'object'
      ? error.body['current'] as Record<string, unknown> : null;
    if (remoteCurrent !== null) {
      input.store.db.prepare(`UPDATE federation_proposal_outbox SET status='conflicted',current_revision=?,
        current_content=?,attempts=attempts+1,last_error=?,updated_at=? WHERE id=?`).run(
        typeof remoteCurrent['revision'] === 'string' ? remoteCurrent['revision'] : null,
        typeof remoteCurrent['content'] === 'string' ? remoteCurrent['content'] : null,
        error instanceof Error ? error.message : String(error), Date.now(), row.id,
      );
    } else {
      input.store.db.prepare(`UPDATE federation_proposal_outbox SET attempts=attempts+1,last_error=?,updated_at=?
        WHERE id=?`).run(error instanceof Error ? error.message : String(error), Date.now(), row.id);
    }
  }
  return federationProposalOutbox(input.store, row.subscription_id).find((one) => one.id === row.id)!;
}

export async function flushFederatedProposalOutbox(store: Store, subscription: string): Promise<FederationProposalOutboxItem[]> {
  for (const item of federationProposalOutbox(store, subscription).filter((one) => one.status === 'queued')) {
    await deliverFederatedProposalOutbox({ store, item: item.id });
  }
  return federationProposalOutbox(store, subscription);
}

export async function submitFederatedProposal(input: {
  store: Store;
  subscription: string;
  originId: string;
  block: string;
  revision: string;
  content: string;
  purpose: string;
  contributor: { id: string; name: string; kind: 'human' | 'agent' };
}): Promise<{ status: 'awaiting_review' | 'duplicate'; proposal: string; page: string }> {
  const queued = queueFederatedProposal(input);
  const delivered = await deliverFederatedProposalOutbox({ store: input.store, item: queued.id });
  if (delivered.status !== 'sent' || delivered.remoteProposal === null) {
    throw new Error(delivered.lastError ?? 'la propuesta quedó pendiente de entrega');
  }
  const page = input.store.db.prepare(`SELECT source_page_id FROM federated_replica_blocks
    WHERE subscription_id=? AND source_block_id=?`).get(input.subscription, input.block) as
    { source_page_id: string } | undefined;
  return { status: queued.status === 'sent' ? 'duplicate' : 'awaiting_review',
    proposal: delivered.remoteProposal, page: page?.source_page_id ?? '' };
}

export function admitFederatedParticipant(store: Store, graph: VeraGraph, input: {
  instance: string; participant: string; name: string; kind: 'human' | 'agent';
}): string {
  const existing = store.db.prepare(`SELECT participant_id,kind FROM federated_participants
    WHERE source_instance=? AND source_participant=?`).get(input.instance, input.participant) as
    { participant_id: string; kind: 'human' | 'agent' } | undefined;
  const now = Date.now();
  if (existing !== undefined) {
    if (existing.kind !== input.kind) throw new Error('la identidad federada cambió de clase');
    store.db.prepare(`UPDATE federated_participants SET asserted_name=?,last_seen_at=?
      WHERE participant_id=?`).run(input.name, now, existing.participant_id);
    const effective = canonicalParticipant(store, existing.participant_id);
    if (graph.participant(effective) === undefined) {
      const person = store.db.prepare('SELECT name,kind FROM participants WHERE id=?').get(effective) as
        { name: string; kind: 'human' | 'agent' };
      graph.addParticipant({ id: effective, ...person }); graph.admit(effective);
    }
    return effective;
  }
  const digest = createHash('sha256').update(`${input.instance}\0${input.participant}`).digest('hex').slice(0, 24);
  const participant = `participant:federated:${digest}`;
  saveParticipant(store, { id: participant, name: input.name, kind: input.kind });
  graph.addParticipant({ id: participant, name: input.name, kind: input.kind }); graph.admit(participant);
  store.db.prepare(`INSERT INTO federated_participants
    (participant_id,source_instance,source_participant,asserted_name,kind,first_seen_at,last_seen_at)
    VALUES (?,?,?,?,?,?,?)`).run(
    participant, input.instance, input.participant, input.name, input.kind, now, now,
  );
  return participant;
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
    if ((current.identity === null) !== (changes.identity == null) ||
      (current.identity !== null && changes.identity != null && (
        changes.identity.relationship !== current.identity.relationship ||
        changes.identity.localSubject !== current.identity.remoteSubject ||
        changes.identity.remoteSubject !== current.identity.localSubject ||
        changes.identity.remoteParticipant !== current.identity.participant
      ))) {
      throw new Error('la identidad pareada de la superficie cambió');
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
        recordConvergenceRound(input.store, {
          subscription: current.id,
          fromCursor: current.observedCursor,
          toCursor: changes.toCursor,
          manifestDigest: changes.manifest.digest.value,
          operations: changes.operations,
          outcome: 'withdrawn',
          checkedAt: changes.checkedAt,
        });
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
        recordConvergenceRound(input.store, {
          subscription: current.id,
          fromCursor: current.observedCursor,
          toCursor: advancedCursor,
          manifestDigest: changes.manifest.digest.value,
          operations: changes.operations,
          outcome: advancedCursor === current.observedCursor &&
            changes.manifest.digest.value === current.manifestDigest ? 'no_change' : 'converged',
          checkedAt: changes.checkedAt,
        });
        input.store.db.exec('COMMIT');
      } catch (error) { input.store.db.exec('ROLLBACK'); throw error; }
    }
  } catch (error) {
    // @invariant RevocationAndWithdrawalAreNotSynonyms
    const freshness = (error instanceof FederationRemoteError && (error.httpStatus === 401 || error.httpStatus === 403))
      ? 'revoked' as const
      : (error instanceof FederationTransportError || error instanceof TypeError ||
          (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')))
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
