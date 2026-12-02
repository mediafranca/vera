import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign,
  verify,
} from 'node:crypto';

import type { Store } from '@vera/store';

import {
  portableIdentityId,
  portableRootFingerprint,
  rememberPortablePublicIdentity,
  type PortableHumanRootPackage,
  verifyPortableHumanRootPackage,
} from './portable-human-identity.ts';
import { replaceHumanAccessInTransaction, type HumanAccessReplacement } from './human-auth.ts';
import { participantAliases } from './participant-identities.ts';

const LINK_FORMAT = 'vera-pairwise-human-link';
const REVOCATION_FORMAT = 'vera-pairwise-human-link-revocation';
const COORDINATOR_FORMAT = 'vera-recovery-coordinator-appointment';
const RECOVERY_FORMAT = 'vera-portable-human-recovery';

export interface PairwiseHumanEndpoint {
  vera: string;
  participant: string;
  subject: string;
}

export interface PairwiseHumanLinkPackage {
  format: typeof LINK_FORMAT;
  version: 1;
  rootPublicKey: string;
  rootFingerprint: string;
  relationship: string;
  endpoints: [PairwiseHumanEndpoint, PairwiseHumanEndpoint];
  createdAt: number;
  signature: string;
}

export interface PairwiseHumanLinkRevocationPackage {
  format: typeof REVOCATION_FORMAT;
  version: 1;
  rootPublicKey: string;
  rootFingerprint: string;
  relationship: string;
  revokedAt: number;
  signature: string;
}

export interface RecoveryCoordinatorPackage {
  format: typeof COORDINATOR_FORMAT;
  version: 1;
  rootPublicKey: string;
  rootFingerprint: string;
  vera: string;
  appointedAt: number;
  nonce: string;
  signature: string;
}

export interface PortableHumanRecoveryPackage {
  format: typeof RECOVERY_FORMAT;
  version: 1;
  rootPublicKey: string;
  rootFingerprint: string;
  vera: string;
  participant: string;
  requestedAt: number;
  nonce: string;
  signature: string;
}

export interface PortableHumanRecoveryEventView {
  id: string;
  vera: string;
  status: 'completed';
  requestedAt: number;
  decidedAt: number;
  revokedAuthenticators: number;
  revokedSessions: number;
}

export interface PairwiseHumanLinkView {
  id: string;
  relationship: string;
  localSubject: string;
  remoteVera: string;
  remoteParticipant: string;
  remoteSubject: string;
  status: 'active' | 'revoked';
  linkedAt: number;
  revokedAt: number | null;
}

export interface RecoveryCoordinatorView {
  id: string;
  vera: string;
  status: 'active';
  appointedAt: number;
}

function digest(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function nonempty(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${label} no es válido`);
  return value;
}

function finiteTime(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`${label} no es válido`);
  return value;
}

function endpoint(value: unknown): PairwiseHumanEndpoint {
  if (value === null || typeof value !== 'object') throw new Error('el extremo del vínculo no es válido');
  const row = value as Record<string, unknown>;
  return {
    vera: nonempty(row['vera'], 'la Vera del extremo'),
    participant: nonempty(row['participant'], 'el participante del extremo'),
    subject: nonempty(row['subject'], 'la presentación pareada'),
  };
}

function signingKey(kit: PortableHumanRootPackage) {
  verifyPortableHumanRootPackage(kit);
  return createPrivateKey({ key: Buffer.from(kit.privateKey, 'base64url'), format: 'der', type: 'pkcs8' });
}

function publicKey(value: string) {
  return createPublicKey({ key: Buffer.from(value, 'base64url'), format: 'der', type: 'spki' });
}

function linkPayload(link: Omit<PairwiseHumanLinkPackage, 'signature'>): Buffer {
  return Buffer.from(JSON.stringify({
    format: link.format,
    version: link.version,
    rootPublicKey: link.rootPublicKey,
    rootFingerprint: link.rootFingerprint,
    relationship: link.relationship,
    endpoints: link.endpoints,
    createdAt: link.createdAt,
  }), 'utf8');
}

function revocationPayload(revocation: Omit<PairwiseHumanLinkRevocationPackage, 'signature'>): Buffer {
  return Buffer.from(JSON.stringify({
    format: revocation.format,
    version: revocation.version,
    rootPublicKey: revocation.rootPublicKey,
    rootFingerprint: revocation.rootFingerprint,
    relationship: revocation.relationship,
    revokedAt: revocation.revokedAt,
  }), 'utf8');
}

function coordinatorPayload(appointment: Omit<RecoveryCoordinatorPackage, 'signature'>): Buffer {
  return Buffer.from(JSON.stringify({
    format: appointment.format,
    version: appointment.version,
    rootPublicKey: appointment.rootPublicKey,
    rootFingerprint: appointment.rootFingerprint,
    vera: appointment.vera,
    appointedAt: appointment.appointedAt,
    nonce: appointment.nonce,
  }), 'utf8');
}

function recoveryPayload(recovery: Omit<PortableHumanRecoveryPackage, 'signature'>): Buffer {
  return Buffer.from(JSON.stringify({
    format: recovery.format,
    version: recovery.version,
    rootPublicKey: recovery.rootPublicKey,
    rootFingerprint: recovery.rootFingerprint,
    vera: recovery.vera,
    participant: recovery.participant,
    requestedAt: recovery.requestedAt,
    nonce: recovery.nonce,
  }), 'utf8');
}

function verifySignature(payload: Buffer, rootPublicKey: string, signature: string): void {
  try {
    if (!verify(null, payload, publicKey(rootPublicKey), Buffer.from(signature, 'base64url'))) {
      throw new Error('la firma no corresponde a la raíz portable');
    }
  } catch (error) {
    if (error instanceof Error && error.message === 'la firma no corresponde a la raíz portable') throw error;
    throw new Error('la firma del paquete no es válida');
  }
}

function verifyLink(link: PairwiseHumanLinkPackage): void {
  if (portableRootFingerprint(link.rootPublicKey) !== link.rootFingerprint) {
    throw new Error('la huella no corresponde a la raíz portable');
  }
  if (link.endpoints[0].vera === link.endpoints[1].vera) throw new Error('el vínculo necesita dos Veras distintas');
  if (link.endpoints[0].subject === link.endpoints[1].subject) {
    throw new Error('cada Vera necesita una presentación opaca distinta');
  }
  const { signature, ...unsigned } = link;
  verifySignature(linkPayload(unsigned), link.rootPublicKey, signature);
}

export function createPairwiseHumanLinkPackage(
  kit: PortableHumanRootPackage,
  first: Omit<PairwiseHumanEndpoint, 'subject'>,
  second: Omit<PairwiseHumanEndpoint, 'subject'>,
  now: number = Date.now(),
): PairwiseHumanLinkPackage {
  const key = signingKey(kit);
  const unsigned: Omit<PairwiseHumanLinkPackage, 'signature'> = {
    format: LINK_FORMAT,
    version: 1,
    rootPublicKey: kit.publicKey,
    rootFingerprint: kit.fingerprint,
    relationship: `pair:${randomBytes(18).toString('base64url')}`,
    endpoints: [
      { vera: nonempty(first.vera, 'la primera Vera'), participant: nonempty(first.participant, 'el primer participante'), subject: `subject:${randomBytes(20).toString('base64url')}` },
      { vera: nonempty(second.vera, 'la segunda Vera'), participant: nonempty(second.participant, 'el segundo participante'), subject: `subject:${randomBytes(20).toString('base64url')}` },
    ],
    createdAt: finiteTime(now, 'la fecha del vínculo'),
  };
  if (unsigned.endpoints[0].vera === unsigned.endpoints[1].vera) throw new Error('el vínculo necesita dos Veras distintas');
  return { ...unsigned, signature: sign(null, linkPayload(unsigned), key).toString('base64url') };
}

export function parsePairwiseHumanLinkPackage(raw: string): PairwiseHumanLinkPackage {
  let candidate: unknown;
  try { candidate = JSON.parse(raw); } catch { throw new Error('el paquete pareado no es JSON válido'); }
  if (candidate === null || typeof candidate !== 'object') throw new Error('el paquete pareado no tiene una forma válida');
  const row = candidate as Record<string, unknown>;
  if (row['format'] !== LINK_FORMAT || row['version'] !== 1 || !Array.isArray(row['endpoints']) || row['endpoints'].length !== 2) {
    throw new Error('el paquete pareado no tiene una forma válida');
  }
  const link: PairwiseHumanLinkPackage = {
    format: LINK_FORMAT,
    version: 1,
    rootPublicKey: nonempty(row['rootPublicKey'], 'la raíz pública'),
    rootFingerprint: nonempty(row['rootFingerprint'], 'la huella'),
    relationship: nonempty(row['relationship'], 'la relación'),
    endpoints: [endpoint(row['endpoints'][0]), endpoint(row['endpoints'][1])],
    createdAt: finiteTime(row['createdAt'], 'la fecha del vínculo'),
    signature: nonempty(row['signature'], 'la firma'),
  };
  verifyLink(link);
  return link;
}

function instanceIdentifier(store: Store): string {
  const row = store.db.prepare('SELECT federation_id FROM instances WHERE graph_id=?').get(store.graphId) as
    { federation_id: string } | undefined;
  if (row?.federation_id === undefined || row.federation_id === '') throw new Error('esta Vera no tiene identidad de instancia');
  return row.federation_id;
}

function linkView(row: {
  id: string; relationship_id: string; local_subject: string; remote_vera: string;
  remote_participant: string; remote_subject: string; status: 'active' | 'revoked';
  linked_at: number; revoked_at: number | null;
}): PairwiseHumanLinkView {
  return {
    id: row.id,
    relationship: row.relationship_id,
    localSubject: row.local_subject,
    remoteVera: row.remote_vera,
    remoteParticipant: row.remote_participant,
    remoteSubject: row.remote_subject,
    status: row.status,
    linkedAt: row.linked_at,
    revokedAt: row.revoked_at,
  };
}

export function importPairwiseHumanLink(store: Store, link: PairwiseHumanLinkPackage): PairwiseHumanLinkView {
  verifyLink(link);
  const vera = instanceIdentifier(store);
  const localIndex = link.endpoints.findIndex((one) => one.vera === vera);
  if (localIndex < 0) throw new Error('el paquete no nombra esta Vera');
  const local = link.endpoints[localIndex]!;
  const remote = link.endpoints[localIndex === 0 ? 1 : 0]!;
  const person = store.db.prepare(`SELECT kind,status FROM participants WHERE id=?`).get(local.participant) as
    { kind: string; status: string } | undefined;
  if (person?.kind !== 'human' || person.status !== 'active') throw new Error('el participante local no es una persona activa');
  const id = `pairwise-link:${digest(`${link.relationship}\0${vera}`)}`;
  const proofDigest = digest(JSON.stringify(link));

  store.db.exec('BEGIN IMMEDIATE');
  try {
    const identity = rememberPortablePublicIdentity(store, link.rootPublicKey, link.rootFingerprint, link.createdAt);
    const current = store.db.prepare(`SELECT identity_id,status FROM local_portable_identity_bindings
      WHERE graph_id=? AND participant_id=? AND status IN ('pending','active')
      ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END,created_at DESC LIMIT 1`)
      .get(store.graphId, local.participant) as
      { identity_id: string; status: string } | undefined;
    if (current !== undefined && current.identity_id !== identity.id) {
      throw new Error('el participante local ya tiene otra raíz portable pendiente o activa');
    }
    const same = store.db.prepare(`SELECT status FROM local_portable_identity_bindings
      WHERE identity_id=? AND graph_id=? AND participant_id=?`).get(identity.id, store.graphId, local.participant) as
      { status: string } | undefined;
    if (same?.status === 'revoked') {
      throw new Error('la raíz local fue revocada y necesita recuperación antes de volver a vincularse');
    }
    if (same === undefined) {
      store.db.prepare(`INSERT INTO local_portable_identity_bindings
        (identity_id,graph_id,participant_id,status,created_at,activated_at,revoked_at)
        VALUES (?,?,?,'active',?,?,NULL)`).run(identity.id, store.graphId, local.participant, link.createdAt, link.createdAt);
    } else if (same.status === 'pending') {
      store.db.prepare(`UPDATE local_portable_identity_bindings SET status='active',activated_at=?,revoked_at=NULL
        WHERE identity_id=? AND graph_id=? AND participant_id=?`)
        .run(link.createdAt, identity.id, store.graphId, local.participant);
    }

    const prior = store.db.prepare(`SELECT id,relationship_id,local_subject,remote_vera,remote_participant,
      remote_subject,status,linked_at,revoked_at,proof_digest FROM pairwise_human_identity_links
      WHERE graph_id=? AND relationship_id=?`).get(store.graphId, link.relationship) as
      Parameters<typeof linkView>[0] & { proof_digest: string } | undefined;
    if (prior !== undefined) {
      if (prior.status === 'revoked') throw new Error('el vínculo ya fue revocado');
      if (prior.proof_digest !== proofDigest) throw new Error('la relación ya existe con otra prueba');
      store.db.exec('COMMIT');
      return linkView(prior);
    }
    store.db.prepare(`INSERT INTO pairwise_human_identity_links
      (id,relationship_id,identity_id,graph_id,participant_id,local_subject,remote_vera,remote_participant,
       remote_subject,proof_digest,status,linked_at,revoked_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,'active',?,NULL)`)
      .run(id, link.relationship, identity.id, store.graphId, local.participant, local.subject,
        remote.vera, remote.participant, remote.subject, proofDigest, link.createdAt);
    store.db.exec('COMMIT');
    return {
      id,
      relationship: link.relationship,
      localSubject: local.subject,
      remoteVera: remote.vera,
      remoteParticipant: remote.participant,
      remoteSubject: remote.subject,
      status: 'active',
      linkedAt: link.createdAt,
      revokedAt: null,
    };
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
}

export function pairwiseHumanLinks(store: Store, participant: string): PairwiseHumanLinkView[] {
  return (store.db.prepare(`SELECT id,relationship_id,local_subject,remote_vera,remote_participant,
    remote_subject,status,linked_at,revoked_at FROM pairwise_human_identity_links
    WHERE graph_id=? AND participant_id=? ORDER BY linked_at DESC,id`).all(store.graphId, participant) as
    Array<Parameters<typeof linkView>[0]>).map(linkView);
}

export function createPairwiseHumanLinkRevocation(
  kit: PortableHumanRootPackage,
  link: PairwiseHumanLinkPackage,
  now: number = Date.now(),
): PairwiseHumanLinkRevocationPackage {
  verifyLink(link);
  verifyPortableHumanRootPackage(kit);
  if (kit.publicKey !== link.rootPublicKey || kit.fingerprint !== link.rootFingerprint) {
    throw new Error('la raíz privada no corresponde al vínculo');
  }
  const unsigned: Omit<PairwiseHumanLinkRevocationPackage, 'signature'> = {
    format: REVOCATION_FORMAT,
    version: 1,
    rootPublicKey: kit.publicKey,
    rootFingerprint: kit.fingerprint,
    relationship: link.relationship,
    revokedAt: finiteTime(now, 'la fecha de revocación'),
  };
  return { ...unsigned, signature: sign(null, revocationPayload(unsigned), signingKey(kit)).toString('base64url') };
}

export function parsePairwiseHumanLinkRevocation(raw: string): PairwiseHumanLinkRevocationPackage {
  let candidate: unknown;
  try { candidate = JSON.parse(raw); } catch { throw new Error('la revocación no es JSON válido'); }
  if (candidate === null || typeof candidate !== 'object') throw new Error('la revocación no tiene una forma válida');
  const row = candidate as Record<string, unknown>;
  if (row['format'] !== REVOCATION_FORMAT || row['version'] !== 1) throw new Error('la revocación no tiene una forma válida');
  const revocation: PairwiseHumanLinkRevocationPackage = {
    format: REVOCATION_FORMAT,
    version: 1,
    rootPublicKey: nonempty(row['rootPublicKey'], 'la raíz pública'),
    rootFingerprint: nonempty(row['rootFingerprint'], 'la huella'),
    relationship: nonempty(row['relationship'], 'la relación'),
    revokedAt: finiteTime(row['revokedAt'], 'la fecha de revocación'),
    signature: nonempty(row['signature'], 'la firma'),
  };
  if (portableRootFingerprint(revocation.rootPublicKey) !== revocation.rootFingerprint) {
    throw new Error('la huella no corresponde a la raíz portable');
  }
  const { signature, ...unsigned } = revocation;
  verifySignature(revocationPayload(unsigned), revocation.rootPublicKey, signature);
  return revocation;
}

export function importPairwiseHumanLinkRevocation(
  store: Store,
  revocation: PairwiseHumanLinkRevocationPackage,
): PairwiseHumanLinkView {
  const parsed = parsePairwiseHumanLinkRevocation(JSON.stringify(revocation));
  const row = store.db.prepare(`SELECT link.id,link.relationship_id,link.local_subject,link.remote_vera,
    link.remote_participant,link.remote_subject,link.status,link.linked_at,link.revoked_at,identity.public_key
    FROM pairwise_human_identity_links link
    JOIN portable_human_identities identity ON identity.id=link.identity_id
    WHERE link.graph_id=? AND link.relationship_id=?`).get(store.graphId, parsed.relationship) as
    (Parameters<typeof linkView>[0] & { public_key: string }) | undefined;
  if (row === undefined) throw new Error('el vínculo no existe en esta Vera');
  if (row.public_key !== parsed.rootPublicKey) throw new Error('la revocación pertenece a otra raíz portable');
  if (row.status === 'active') {
    store.db.prepare(`UPDATE pairwise_human_identity_links SET status='revoked',revoked_at=?
      WHERE id=? AND status='active'`).run(parsed.revokedAt, row.id);
    row.status = 'revoked';
    row.revoked_at = parsed.revokedAt;
  }
  return linkView(row);
}

export function createRecoveryCoordinatorPackage(
  kit: PortableHumanRootPackage,
  vera: string,
  now: number = Date.now(),
): RecoveryCoordinatorPackage {
  const unsigned: Omit<RecoveryCoordinatorPackage, 'signature'> = {
    format: COORDINATOR_FORMAT,
    version: 1,
    rootPublicKey: kit.publicKey,
    rootFingerprint: kit.fingerprint,
    vera: nonempty(vera, 'la Vera coordinadora'),
    appointedAt: finiteTime(now, 'la fecha de designación'),
    nonce: randomBytes(18).toString('base64url'),
  };
  return { ...unsigned, signature: sign(null, coordinatorPayload(unsigned), signingKey(kit)).toString('base64url') };
}

export function parseRecoveryCoordinatorPackage(raw: string): RecoveryCoordinatorPackage {
  let candidate: unknown;
  try { candidate = JSON.parse(raw); } catch { throw new Error('la designación no es JSON válido'); }
  if (candidate === null || typeof candidate !== 'object') throw new Error('la designación no tiene una forma válida');
  const row = candidate as Record<string, unknown>;
  if (row['format'] !== COORDINATOR_FORMAT || row['version'] !== 1) throw new Error('la designación no tiene una forma válida');
  const appointment: RecoveryCoordinatorPackage = {
    format: COORDINATOR_FORMAT,
    version: 1,
    rootPublicKey: nonempty(row['rootPublicKey'], 'la raíz pública'),
    rootFingerprint: nonempty(row['rootFingerprint'], 'la huella'),
    vera: nonempty(row['vera'], 'la Vera coordinadora'),
    appointedAt: finiteTime(row['appointedAt'], 'la fecha de designación'),
    nonce: nonempty(row['nonce'], 'el nonce'),
    signature: nonempty(row['signature'], 'la firma'),
  };
  if (portableRootFingerprint(appointment.rootPublicKey) !== appointment.rootFingerprint) {
    throw new Error('la huella no corresponde a la raíz portable');
  }
  const { signature, ...unsigned } = appointment;
  verifySignature(coordinatorPayload(unsigned), appointment.rootPublicKey, signature);
  return appointment;
}

export function importRecoveryCoordinator(
  store: Store,
  appointment: RecoveryCoordinatorPackage,
): RecoveryCoordinatorView {
  const parsed = parseRecoveryCoordinatorPackage(JSON.stringify(appointment));
  const identity = portableIdentityId(parsed.rootPublicKey);
  const binding = store.db.prepare(`SELECT participant_id FROM local_portable_identity_bindings
    WHERE identity_id=? AND graph_id=? AND status='active' LIMIT 1`).get(identity, store.graphId);
  if (binding === undefined) throw new Error('esta Vera no conserva un vínculo activo con la raíz portable');
  const id = `recovery-coordinator:${digest(`${identity}\0${parsed.vera}\0${parsed.appointedAt}\0${parsed.nonce}`)}`;
  const proofDigest = digest(JSON.stringify(parsed));

  store.db.exec('BEGIN IMMEDIATE');
  try {
    const existing = store.db.prepare(`SELECT id,vera_identifier,appointed_at FROM recovery_coordinators
      WHERE identity_id=? AND graph_id=? AND status='active'`).get(identity, store.graphId) as
      { id: string; vera_identifier: string; appointed_at: number } | undefined;
    if (existing?.id === id) {
      store.db.exec('COMMIT');
      return { id, vera: existing.vera_identifier, status: 'active', appointedAt: existing.appointed_at };
    }
    if (existing !== undefined && parsed.appointedAt <= existing.appointed_at) {
      throw new Error('la designación es anterior a la coordinadora activa');
    }
    if (existing !== undefined) {
      store.db.prepare(`UPDATE recovery_coordinators SET status='replaced',replaced_at=?
        WHERE id=? AND status='active'`).run(parsed.appointedAt, existing.id);
    }
    store.db.prepare(`INSERT INTO recovery_coordinators
      (id,identity_id,graph_id,vera_identifier,proof_digest,status,appointed_at,replaced_at)
      VALUES (?,?,?,?,?,'active',?,NULL)`)
      .run(id, identity, store.graphId, parsed.vera, proofDigest, parsed.appointedAt);
    store.db.exec('COMMIT');
    return { id, vera: parsed.vera, status: 'active', appointedAt: parsed.appointedAt };
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
}

export function recoveryCoordinator(store: Store, participant: string): RecoveryCoordinatorView | null {
  const row = store.db.prepare(`SELECT coordinator.id,coordinator.vera_identifier,coordinator.appointed_at
    FROM recovery_coordinators coordinator
    JOIN local_portable_identity_bindings binding ON binding.identity_id=coordinator.identity_id
      AND binding.graph_id=coordinator.graph_id
    WHERE coordinator.graph_id=? AND binding.participant_id=? AND binding.status='active'
      AND coordinator.status='active'`).get(store.graphId, participant) as
    { id: string; vera_identifier: string; appointed_at: number } | undefined;
  return row === undefined ? null : { id: row.id, vera: row.vera_identifier, status: 'active', appointedAt: row.appointed_at };
}

export function createPortableHumanRecoveryPackage(
  kit: PortableHumanRootPackage,
  vera: string,
  participant: string,
  now: number = Date.now(),
): PortableHumanRecoveryPackage {
  const unsigned: Omit<PortableHumanRecoveryPackage, 'signature'> = {
    format: RECOVERY_FORMAT,
    version: 1,
    rootPublicKey: kit.publicKey,
    rootFingerprint: kit.fingerprint,
    vera: nonempty(vera, 'la Vera de recuperación'),
    participant: nonempty(participant, 'el participante que se recupera'),
    requestedAt: finiteTime(now, 'la fecha de recuperación'),
    nonce: randomBytes(18).toString('base64url'),
  };
  return { ...unsigned, signature: sign(null, recoveryPayload(unsigned), signingKey(kit)).toString('base64url') };
}

export function parsePortableHumanRecoveryPackage(raw: string): PortableHumanRecoveryPackage {
  let candidate: unknown;
  try { candidate = JSON.parse(raw); } catch { throw new Error('la recuperación no es JSON válido'); }
  if (candidate === null || typeof candidate !== 'object') throw new Error('la recuperación no tiene una forma válida');
  const row = candidate as Record<string, unknown>;
  if (row['format'] !== RECOVERY_FORMAT || row['version'] !== 1) {
    throw new Error('la recuperación no tiene una forma válida');
  }
  const recovery: PortableHumanRecoveryPackage = {
    format: RECOVERY_FORMAT,
    version: 1,
    rootPublicKey: nonempty(row['rootPublicKey'], 'la raíz pública'),
    rootFingerprint: nonempty(row['rootFingerprint'], 'la huella'),
    vera: nonempty(row['vera'], 'la Vera de recuperación'),
    participant: nonempty(row['participant'], 'el participante que se recupera'),
    requestedAt: finiteTime(row['requestedAt'], 'la fecha de recuperación'),
    nonce: nonempty(row['nonce'], 'el nonce'),
    signature: nonempty(row['signature'], 'la firma'),
  };
  if (portableRootFingerprint(recovery.rootPublicKey) !== recovery.rootFingerprint) {
    throw new Error('la huella no corresponde a la raíz portable');
  }
  const { signature, ...unsigned } = recovery;
  verifySignature(recoveryPayload(unsigned), recovery.rootPublicKey, signature);
  return recovery;
}

export function consumePortableHumanRecovery(
  store: Store,
  recovery: PortableHumanRecoveryPackage,
  now: number = Date.now(),
): HumanAccessReplacement & { event: PortableHumanRecoveryEventView; fingerprint: string } {
  const parsed = parsePortableHumanRecoveryPackage(JSON.stringify(recovery));
  if (parsed.vera !== instanceIdentifier(store)) throw new Error('la recuperación pertenece a otra Vera');
  const identity = portableIdentityId(parsed.rootPublicKey);
  const binding = store.db.prepare(`SELECT 1 FROM local_portable_identity_bindings
    WHERE identity_id=? AND graph_id=? AND participant_id=? AND status='active'`)
    .get(identity, store.graphId, parsed.participant);
  if (binding === undefined) throw new Error('la recuperación no corresponde a un vínculo portable activo');
  const aliases = participantAliases(store, parsed.participant);
  const places = aliases.map(() => '?').join(',');
  const activeDevices = Number((store.db.prepare(`SELECT count(*) AS amount FROM human_authenticators
    WHERE participant_id IN (${places}) AND status='active'`).get(...aliases) as { amount: number }).amount);
  if (activeDevices > 0) {
    throw new Error('todavía existe un dispositivo activo; la recuperación necesita su coaprobación');
  }
  const proofDigest = digest(JSON.stringify(parsed));
  const eventId = `portable-recovery:${digest(`${identity}\0${parsed.vera}\0${parsed.participant}\0${parsed.nonce}`)}`;
  const replay = store.db.prepare('SELECT status FROM portable_human_recovery_events WHERE id=? OR evidence_digest=?')
    .get(eventId, proofDigest);
  if (replay !== undefined) throw new Error('esta recuperación ya fue usada');

  store.db.exec('BEGIN IMMEDIATE');
  try {
    store.db.prepare(`INSERT INTO portable_human_recovery_events
      (id,identity_id,graph_id,participant_id,target_vera,evidence_digest,status,requested_at,decided_at,
       revoked_authenticators,revoked_sessions)
      VALUES (?,?,?,?,?,?,'proposed',?,NULL,0,0)`)
      .run(eventId, identity, store.graphId, parsed.participant, parsed.vera, proofDigest, parsed.requestedAt);
    const replaced = replaceHumanAccessInTransaction(store, parsed.participant, parsed.participant);
    store.db.prepare(`UPDATE portable_human_recovery_events
      SET status='completed',decided_at=?,revoked_authenticators=?,revoked_sessions=? WHERE id=?`)
      .run(now, replaced.revokedAuthenticators, replaced.revokedSessions, eventId);
    store.db.exec('COMMIT');
    return {
      ...replaced,
      fingerprint: parsed.rootFingerprint,
      event: {
        id: eventId,
        vera: parsed.vera,
        status: 'completed',
        requestedAt: parsed.requestedAt,
        decidedAt: now,
        revokedAuthenticators: replaced.revokedAuthenticators,
        revokedSessions: replaced.revokedSessions,
      },
    };
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
}

export function portableHumanRecoveryEvents(
  store: Store,
  participant: string,
): PortableHumanRecoveryEventView[] {
  return (store.db.prepare(`SELECT id,target_vera,status,requested_at,decided_at,
      revoked_authenticators,revoked_sessions
    FROM portable_human_recovery_events
    WHERE graph_id=? AND participant_id=? AND status='completed'
    ORDER BY decided_at DESC,id DESC`).all(store.graphId, participant) as Array<{
      id: string; target_vera: string; status: 'completed'; requested_at: number; decided_at: number;
      revoked_authenticators: number; revoked_sessions: number;
    }>).map((row) => ({
    id: row.id,
    vera: row.target_vera,
    status: row.status,
    requestedAt: row.requested_at,
    decidedAt: row.decided_at,
    revokedAuthenticators: row.revoked_authenticators,
    revokedSessions: row.revoked_sessions,
  }));
}
