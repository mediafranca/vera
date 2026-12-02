import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
} from 'node:crypto';

import type { Store } from '@vera/store';
import { identityPolicy } from './identity-policy.ts';

const FORMAT = 'vera-portable-human-root';
const PROOF_MESSAGE = Buffer.from('VERA portable human root v1', 'utf8');

export interface PortableHumanRootPackage {
  format: typeof FORMAT;
  version: 1;
  publicKey: string;
  privateKey: string;
  fingerprint: string;
  createdAt: number;
}

export interface PortableHumanIdentityView {
  id: string;
  fingerprint: string;
  status: 'active';
  establishedAt: number;
}

export interface PortableIdentityIntentView {
  id: string;
  fingerprint: string;
  status: 'pending';
  requestedAt: number;
  expiresAt: number;
}

export interface PortableIdentityAdoption {
  identity: PortableHumanIdentityView;
  status: 'active' | 'pending_device_approval';
  intent: PortableIdentityIntentView | null;
}

function digest(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function portableRootFingerprint(publicKey: string): string {
  const short = digest(publicKey).slice(0, 20).toUpperCase();
  return short.match(/.{1,4}/g)!.join('-');
}

export function portableIdentityId(publicKey: string): string {
  return `portable:${digest(publicKey)}`;
}

function ownerOf(store: Store): string {
  const row = store.db.prepare('SELECT owner_id FROM instances WHERE graph_id=?').get(store.graphId) as
    { owner_id: string } | undefined;
  if (row?.owner_id === undefined) throw new Error('esta instancia no tiene una persona propietaria');
  return row.owner_id;
}

export function verifyPortableHumanRootPackage(kit: PortableHumanRootPackage): void {
  if (portableRootFingerprint(kit.publicKey) !== kit.fingerprint) throw new Error('el paquete está alterado');
  try {
    const privateKey = createPrivateKey({ key: Buffer.from(kit.privateKey, 'base64url'), format: 'der', type: 'pkcs8' });
    const publicKey = createPublicKey({ key: Buffer.from(kit.publicKey, 'base64url'), format: 'der', type: 'spki' });
    const proof = sign(null, PROOF_MESSAGE, privateKey);
    if (!verify(null, PROOF_MESSAGE, publicKey, proof)) throw new Error('la prueba privada no corresponde a la raíz');
  } catch (error) {
    throw new Error(error instanceof Error && error.message === 'la prueba privada no corresponde a la raíz'
      ? error.message
      : 'el paquete no contiene una raíz válida');
  }
}

export function createPortableHumanRootPackage(now: number = Date.now()): PortableHumanRootPackage {
  const pair = generateKeyPairSync('ed25519');
  const publicKey = pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
  const privateKey = pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url');
  return {
    format: FORMAT,
    version: 1,
    publicKey,
    privateKey,
    fingerprint: portableRootFingerprint(publicKey),
    createdAt: now,
  };
}

export function parsePortableHumanRootPackage(raw: string): PortableHumanRootPackage {
  let candidate: unknown;
  try { candidate = JSON.parse(raw); } catch { throw new Error('el paquete no es JSON válido'); }
  if (candidate === null || typeof candidate !== 'object') throw new Error('el paquete no tiene una forma válida');
  const kit = candidate as Record<string, unknown>;
  if (kit['format'] !== FORMAT || kit['version'] !== 1 ||
      typeof kit['publicKey'] !== 'string' || typeof kit['privateKey'] !== 'string' ||
      typeof kit['fingerprint'] !== 'string' || typeof kit['createdAt'] !== 'number') {
    throw new Error('el paquete no tiene una forma válida');
  }
  const parsed = kit as unknown as PortableHumanRootPackage;
  verifyPortableHumanRootPackage(parsed);
  return parsed;
}

function identityView(store: Store, participant: string): PortableHumanIdentityView | null {
  const row = store.db.prepare(`SELECT identity.id,identity.fingerprint,identity.established_at
    FROM local_portable_identity_bindings binding
    JOIN portable_human_identities identity ON identity.id=binding.identity_id
    WHERE binding.graph_id=? AND binding.participant_id=? AND binding.status='active'
      AND identity.status='active'`).get(store.graphId, participant) as {
      id: string; fingerprint: string; established_at: number;
    } | undefined;
  return row === undefined ? null : {
    id: row.id,
    fingerprint: row.fingerprint,
    status: 'active',
    establishedAt: row.established_at,
  };
}

export function portableHumanIdentityProfile(store: Store, participant: string, now = Date.now()): {
  identity: PortableHumanIdentityView | null;
  intents: PortableIdentityIntentView[];
} {
  store.db.prepare(`UPDATE portable_identity_intents SET status='expired',decided_at=?
    WHERE graph_id=? AND participant_id=? AND status='pending' AND expires_at<=?`)
    .run(now, store.graphId, participant, now);
  const intents = (store.db.prepare(`SELECT intent.id,identity.fingerprint,intent.requested_at,intent.expires_at
    FROM portable_identity_intents intent
    JOIN portable_human_identities identity ON identity.id=intent.identity_id
    WHERE intent.graph_id=? AND intent.participant_id=? AND intent.status='pending'
    ORDER BY intent.requested_at DESC,intent.id DESC`).all(store.graphId, participant) as Array<{
      id: string; fingerprint: string; requested_at: number; expires_at: number;
    }>).map((row): PortableIdentityIntentView => ({
      id: row.id,
      fingerprint: row.fingerprint,
      status: 'pending',
      requestedAt: row.requested_at,
      expiresAt: row.expires_at,
    }));
  return { identity: identityView(store, participant), intents };
}

export function rememberPortablePublicIdentity(
  store: Store,
  publicKey: string,
  fingerprint: string,
  establishedAt: number,
): PortableHumanIdentityView {
  if (portableRootFingerprint(publicKey) !== fingerprint) throw new Error('la huella no corresponde a la raíz portable');
  const id = portableIdentityId(publicKey);
  const existing = store.db.prepare(`SELECT public_key,fingerprint,established_at,status
    FROM portable_human_identities WHERE id=?`).get(id) as {
      public_key: string; fingerprint: string; established_at: number; status: string;
    } | undefined;
  if (existing === undefined) {
    store.db.prepare(`INSERT INTO portable_human_identities
      (id,public_key,fingerprint,status,established_at) VALUES (?,?,?,'active',?)`)
      .run(id, publicKey, fingerprint, establishedAt);
    return { id, fingerprint, status: 'active', establishedAt };
  }
  if (existing.public_key !== publicKey || existing.fingerprint !== fingerprint ||
      existing.status !== 'active') throw new Error('la raíz portable no coincide con su registro');
  return { id, fingerprint: existing.fingerprint, status: 'active', establishedAt: existing.established_at };
}

export function adoptPortableHumanRoot(
  store: Store,
  kit: PortableHumanRootPackage,
  now: number = Date.now(),
): PortableIdentityAdoption {
  verifyPortableHumanRootPackage(kit);
  const participant = ownerOf(store);
  const current = identityView(store, participant);
  const nextId = portableIdentityId(kit.publicKey);
  if (current !== null) {
    if (current.id !== nextId) throw new Error('esta persona ya tiene otra raíz portable activa');
    return { identity: current, status: 'active', intent: null };
  }

  const activeDevices = Number((store.db.prepare(`SELECT count(*) AS amount FROM human_authenticators
    WHERE participant_id=? AND status='active'`).get(participant) as { amount: number }).amount);
  const intentId = `portable-intent:${randomBytes(10).toString('hex')}`;
  const expiresAt = now + identityPolicy(store).portableIntentLifetimeMs;

  store.db.exec('BEGIN IMMEDIATE');
  try {
    const identity = rememberPortablePublicIdentity(store, kit.publicKey, kit.fingerprint, now);
    store.db.prepare(`UPDATE portable_identity_intents SET status='revoked',decided_at=?
      WHERE graph_id=? AND participant_id=? AND status='pending'`).run(now, store.graphId, participant);
    store.db.prepare(`UPDATE local_portable_identity_bindings SET status='revoked',revoked_at=?
      WHERE graph_id=? AND participant_id=? AND status='pending'`).run(now, store.graphId, participant);
    if (activeDevices === 0) {
      store.db.prepare(`INSERT INTO local_portable_identity_bindings
        (identity_id,graph_id,participant_id,status,created_at,activated_at,revoked_at)
        VALUES (?,?,?,'active',?,?,NULL)
        ON CONFLICT(identity_id,graph_id,participant_id) DO UPDATE SET
          status='active',created_at=excluded.created_at,activated_at=excluded.activated_at,revoked_at=NULL`)
        .run(identity.id, store.graphId, participant, now, now);
      store.db.exec('COMMIT');
      return { identity, status: 'active', intent: null };
    }
    store.db.prepare(`INSERT INTO local_portable_identity_bindings
      (identity_id,graph_id,participant_id,status,created_at,activated_at,revoked_at)
      VALUES (?,?,?,'pending',?,NULL,NULL)
      ON CONFLICT(identity_id,graph_id,participant_id) DO UPDATE SET
        status='pending',created_at=excluded.created_at,activated_at=NULL,revoked_at=NULL`)
      .run(identity.id, store.graphId, participant, now);
    store.db.prepare(`INSERT INTO portable_identity_intents
      (id,identity_id,graph_id,participant_id,package_fingerprint,status,requested_at,expires_at)
      VALUES (?,?,?,?,?,'pending',?,?)`)
      .run(intentId, identity.id, store.graphId, participant, kit.fingerprint, now, expiresAt);
    store.db.exec('COMMIT');
    return {
      identity,
      status: 'pending_device_approval',
      intent: { id: intentId, fingerprint: kit.fingerprint, status: 'pending', requestedAt: now, expiresAt },
    };
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
}

export function approvePortableIdentityIntent(
  store: Store,
  participant: string,
  intentId: string,
  authenticator: string,
  now: number = Date.now(),
): PortableHumanIdentityView {
  const intent = store.db.prepare(`SELECT identity_id,expires_at,status FROM portable_identity_intents
    WHERE id=? AND graph_id=? AND participant_id=?`).get(intentId, store.graphId, participant) as {
      identity_id: string; expires_at: number; status: string;
    } | undefined;
  if (intent === undefined) throw new Error('la intención no existe en este perfil');
  if (intent.status !== 'pending') throw new Error('la intención ya fue decidida');
  if (intent.expires_at <= now) {
    store.db.prepare(`UPDATE portable_identity_intents SET status='expired',decided_at=?
      WHERE id=? AND status='pending'`).run(now, intentId);
    throw new Error('la intención caducó');
  }
  const device = store.db.prepare(`SELECT 1 FROM human_authenticators
    WHERE credential_id=? AND participant_id=? AND status='active'`).get(authenticator, participant);
  if (device === undefined) throw new Error('la aprobación necesita un dispositivo activo de esta persona');

  store.db.exec('BEGIN IMMEDIATE');
  try {
    const existing = identityView(store, participant);
    if (existing !== null && existing.id !== intent.identity_id) {
      throw new Error('esta persona ya tiene otra raíz portable activa');
    }
    store.db.prepare(`UPDATE local_portable_identity_bindings
      SET status='active',activated_at=?,revoked_at=NULL
      WHERE identity_id=? AND graph_id=? AND participant_id=? AND status='pending'`)
      .run(now, intent.identity_id, store.graphId, participant);
    store.db.prepare(`UPDATE portable_identity_intents
      SET status='approved',decided_at=?,approved_by_authenticator=?
      WHERE id=? AND status='pending'`).run(now, authenticator, intentId);
    store.db.exec('COMMIT');
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
  const activated = identityView(store, participant);
  if (activated === null) throw new Error('la raíz portable no quedó activa');
  return activated;
}
