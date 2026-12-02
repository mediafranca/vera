import { randomBytes } from 'node:crypto';

import type { Store } from '@vera/store';

import { digestOf } from './credentials.ts';
import { identityPolicy } from './identity-policy.ts';

const RECOVERY_PREFIX = 'vera_recovery_';

export interface OwnerRecoveryKitFile {
  format: 'vera-owner-recovery-kit';
  version: 1;
  instance: string;
  participant: string;
  package: string;
  secret: string;
  fingerprint: string;
  createdAt: number;
}

export interface OwnerRecoveryPackageView {
  id: string;
  fingerprint: string;
  status: 'active' | 'consumed' | 'revoked';
  createdAt: number;
  consumedAt: number | null;
  revokedAt: number | null;
}

function id(prefix: string): string {
  return `${prefix}:${randomBytes(8).toString('hex')}`;
}

function secret(): string {
  return `${RECOVERY_PREFIX}${randomBytes(32).toString('base64url')}`;
}

function fingerprintOf(proof: string): string {
  const digest = digestOf(proof).slice(0, 16).toUpperCase();
  return digest.match(/.{1,4}/g)!.join('-');
}

function ownerOf(store: Store): string {
  const row = store.db.prepare('SELECT owner_id FROM instances WHERE graph_id=?').get(store.graphId) as
    { owner_id: string } | undefined;
  if (row?.owner_id === undefined) throw new Error('esta instancia no tiene una persona propietaria');
  return row.owner_id;
}

export function listOwnerRecoveryPackages(store: Store, participant: string): OwnerRecoveryPackageView[] {
  return (store.db.prepare(`SELECT id,fingerprint,status,created_at,consumed_at,revoked_at
    FROM owner_recovery_packages WHERE graph_id=? AND participant_id=?
    ORDER BY created_at DESC,id DESC`).all(store.graphId, participant) as Array<{
      id: string; fingerprint: string; status: OwnerRecoveryPackageView['status'];
      created_at: number; consumed_at: number | null; revoked_at: number | null;
    }>).map((row) => ({
      id: row.id,
      fingerprint: row.fingerprint,
      status: row.status,
      createdAt: row.created_at,
      consumedAt: row.consumed_at,
      revokedAt: row.revoked_at,
    }));
}

/**
 * Crea el único paquete activo del dueño y devuelve su secreto una sola vez.
 * Volver a emitir uno revoca el anterior para que una copia olvidada no siga
 * siendo una segunda raíz silenciosa.
 */
export function draftOwnerRecoveryPackage(store: Store): OwnerRecoveryKitFile {
  const participant = ownerOf(store);
  const recoverySecret = secret();
  const packageId = id('recovery');
  const fingerprint = fingerprintOf(recoverySecret);
  const createdAt = Date.now();
  return {
    format: 'vera-owner-recovery-kit',
    version: 1,
    instance: store.graphId,
    participant,
    package: packageId,
    secret: recoverySecret,
    fingerprint,
    createdAt,
  };
}

export function activateOwnerRecoveryPackage(store: Store, kit: OwnerRecoveryKitFile): void {
  if (kit.instance !== store.graphId || kit.participant !== ownerOf(store) ||
      fingerprintOf(kit.secret) !== kit.fingerprint) {
    throw new Error('el paquete no pertenece a la persona dueña de esta instancia');
  }
  store.db.exec('BEGIN IMMEDIATE');
  try {
    store.db.prepare(`UPDATE owner_recovery_packages SET status='revoked',revoked_at=?
      WHERE graph_id=? AND participant_id=? AND status='active'`)
      .run(kit.createdAt, store.graphId, kit.participant);
    store.db.prepare(`INSERT INTO owner_recovery_packages
      (id,graph_id,participant_id,proof_digest,fingerprint,status,created_at)
      VALUES (?,?,?,?,?,'active',?)`)
      .run(kit.package, store.graphId, kit.participant, digestOf(kit.secret), kit.fingerprint, kit.createdAt);
    store.db.exec('COMMIT');
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
}

export function createOwnerRecoveryPackage(store: Store): OwnerRecoveryKitFile {
  const kit = draftOwnerRecoveryPackage(store);
  activateOwnerRecoveryPackage(store, kit);
  return kit;
}

export function parseOwnerRecoveryKit(raw: string): OwnerRecoveryKitFile {
  let candidate: unknown;
  try { candidate = JSON.parse(raw); } catch { throw new Error('el paquete no es JSON válido'); }
  if (candidate === null || typeof candidate !== 'object') throw new Error('el paquete no tiene una forma válida');
  const kit = candidate as Record<string, unknown>;
  if (kit['format'] !== 'vera-owner-recovery-kit' || kit['version'] !== 1 ||
      typeof kit['instance'] !== 'string' || typeof kit['participant'] !== 'string' ||
      typeof kit['package'] !== 'string' || typeof kit['secret'] !== 'string' ||
      typeof kit['fingerprint'] !== 'string' || typeof kit['createdAt'] !== 'number' ||
      !kit['secret'].startsWith(RECOVERY_PREFIX)) {
    throw new Error('el paquete no tiene una forma válida');
  }
  if (fingerprintOf(kit['secret']) !== kit['fingerprint']) throw new Error('el paquete está alterado');
  return kit as unknown as OwnerRecoveryKitFile;
}

/** Consume un paquete desde la máquina y abre una matrícula para la misma persona. */
export function consumeOwnerRecoveryPackage(store: Store, kit: OwnerRecoveryKitFile): {
  enrollment: string;
  enrollmentSecret: string;
  expiresAt: number;
  revokedAuthenticators: number;
  revokedSessions: number;
  fingerprint: string;
} {
  const owner = ownerOf(store);
  if (kit.instance !== store.graphId || kit.participant !== owner) {
    throw new Error('el paquete pertenece a otra instancia o persona');
  }
  const held = store.db.prepare(`SELECT id,fingerprint,status FROM owner_recovery_packages
    WHERE id=? AND graph_id=? AND participant_id=? AND proof_digest=?`).get(
      kit.package, store.graphId, owner, digestOf(kit.secret),
    ) as { id: string; fingerprint: string; status: string } | undefined;
  if (held === undefined || held.fingerprint !== kit.fingerprint) throw new Error('el paquete no coincide con esta Vera');
  if (held.status === 'consumed') throw new Error('el paquete ya fue usado');
  if (held.status !== 'active') throw new Error('el paquete fue reemplazado o revocado');

  const enrollment = id('enrollment');
  const enrollmentSecret = `vera_enroll_${randomBytes(32).toString('base64url')}`;
  const now = Date.now();
  const expiresAt = now + identityPolicy(store).enrollmentLifetimeMs;
  store.db.exec('BEGIN IMMEDIATE');
  try {
    store.db.prepare(`UPDATE owner_recovery_packages SET status='consumed',consumed_at=?
      WHERE id=? AND status='active'`).run(now, held.id);
    const revokedAuthenticators = Number(store.db.prepare(`UPDATE human_authenticators SET status='revoked'
      WHERE participant_id=? AND status='active'`).run(owner).changes);
    const revokedSessions = Number(store.db.prepare(`UPDATE human_sessions SET status='revoked',revoked_at=?
      WHERE participant_id=? AND status='active'`).run(now, owner).changes);
    store.db.prepare(`UPDATE authenticator_enrollments SET status='revoked'
      WHERE participant_id=? AND status='pending'`).run(owner);
    store.db.prepare('DELETE FROM webauthn_challenges WHERE participant_id=?').run(owner);
    store.db.prepare(`INSERT INTO authenticator_enrollments
      (id,graph_id,participant_id,authorized_by,proof_digest,status,expires_at)
      VALUES (?,?,?,?,?,'pending',?)`).run(enrollment, store.graphId, owner, owner,
        digestOf(enrollmentSecret), expiresAt);
    store.db.exec('COMMIT');
    return { enrollment, enrollmentSecret, expiresAt, revokedAuthenticators, revokedSessions,
      fingerprint: held.fingerprint };
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
}
