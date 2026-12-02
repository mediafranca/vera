import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

import type { Store } from '@vera/store';
import { participantAliases } from './participant-identities.ts';
import { SCOPES, type Scope } from './credentials.ts';
import { listOwnerRecoveryPackages, type OwnerRecoveryPackageView } from './owner-recovery-kit.ts';
import { expireHumanSessions } from './human-auth.ts';
import { portableHumanIdentityProfile } from './portable-human-identity.ts';
import { pairwiseHumanLinks, portableHumanRecoveryEvents, recoveryCoordinator } from './pairwise-human-identity.ts';
import { identityPolicy } from './identity-policy.ts';

export type ContactPurpose = 'contact' | 'notification' | 'recovery';
export type ContactStatus = 'pending' | 'verified' | 'revoked';

export interface HumanContactPoint {
  id: string;
  kind: 'email';
  value: string;
  purposes: ContactPurpose[];
  status: ContactStatus;
  createdAt: number;
  verifiedAt: number | null;
}

export interface RegisteredDevice {
  id: string;
  label: string;
  registeredAt: number;
  lastSeenAt: number | null;
  activeSessions: number;
  current: boolean;
  backedUp: boolean;
}

export interface HumanSessionView {
  id: string;
  deviceId: string | null;
  deviceLabel: string;
  beganAt: number;
  lastSeenAt: number;
  expiresAt: number;
  current: boolean;
}

export interface HumanGrantView {
  id: string;
  direction: 'inbound' | 'outbound';
  kind: 'space_access' | 'instance_role' | 'agent_credential';
  title: string;
  counterpart: { id: string; name: string };
  permissions: string[];
  status: 'active' | 'revoked' | 'expired';
  grantedAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
}

export interface HumanIdentityProfile {
  participant: { id: string; name: string; status: 'active' | 'suspended' };
  veraIdentifier: string | null;
  semanticPeople: Array<{ id: string; title: string }>;
  semanticCandidates: Array<{ id: string; title: string }>;
  authenticators: { active: number; revoked: number };
  activeSessions: number;
  sessions: HumanSessionView[];
  devices: RegisteredDevice[];
  contacts: HumanContactPoint[];
  grants: { incoming: HumanGrantView[]; outgoing: HumanGrantView[] };
  recoveryPackages: OwnerRecoveryPackageView[];
  portableIdentity: ReturnType<typeof portableHumanIdentityProfile>;
  pairwiseLinks: ReturnType<typeof pairwiseHumanLinks>;
  recoveryCoordinator: ReturnType<typeof recoveryCoordinator>;
  portableRecoveryEvents: ReturnType<typeof portableHumanRecoveryEvents>;
  agents: Array<{
    id: string;
    name: string;
    status: 'active' | 'suspended';
    scopes: Scope[];
    credentials: Array<{
      id: string;
      label: string;
      scopes: Scope[];
      status: 'active' | 'revoked';
      issuedAt: number;
      expiresAt: number | null;
      revokedAt: number | null;
      lastUsedAt: number | null;
    }>;
  }>;
  transition: 'existing_identity_preserved';
}

const identifier = (): string => `contact:${randomBytes(10).toString('hex')}`;
const verificationIdentifier = (): string => `contact-verification:${randomBytes(10).toString('hex')}`;
const allowedPurposes = new Set<ContactPurpose>(['contact', 'notification', 'recovery']);

const verificationDigest = (verification: string, code: string): Buffer =>
  createHash('sha256').update(`${verification}:${code}`).digest();

function person(store: Store, participant: string): HumanIdentityProfile['participant'] {
  const row = store.db.prepare(`SELECT id,name,status FROM participants
    WHERE id=? AND kind='human'`).get(participant) as HumanIdentityProfile['participant'] | undefined;
  if (row === undefined) throw new Error('el perfil personal necesita una identidad humana');
  return row;
}

function normalizedEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('el correo no tiene una forma válida');
  }
  return email;
}

function purposesOf(raw: unknown): ContactPurpose[] {
  if (!Array.isArray(raw)) throw new Error('el contacto necesita al menos un propósito');
  const purposes = [...new Set(raw.filter((one): one is ContactPurpose =>
    typeof one === 'string' && allowedPurposes.has(one as ContactPurpose)))];
  if (purposes.length === 0 || purposes.length !== raw.length) {
    throw new Error('los propósitos de contacto no son válidos');
  }
  return purposes.sort();
}

function contactRow(row: {
  id: string; kind: 'email'; value: string; purposes: string; status: ContactStatus;
  created_at: number; verified_at: number | null;
}): HumanContactPoint {
  return {
    id: row.id,
    kind: row.kind,
    value: row.value,
    purposes: JSON.parse(row.purposes) as ContactPurpose[],
    status: row.status,
    createdAt: row.created_at,
    verifiedAt: row.verified_at,
  };
}

export function humanIdentityProfile(store: Store, participant: string,
  currentAuthenticator: string | null = null, currentSession: string | null = null): HumanIdentityProfile {
  expireHumanSessions(store);
  const identity = person(store, participant);
  const vera = store.db.prepare('SELECT federation_id FROM instances WHERE graph_id=?').get(store.graphId) as
    { federation_id: string } | undefined;
  const aliases = participantAliases(store, participant);
  const placeholders = aliases.map(() => '?').join(',');
  const semanticPeople = store.db.prepare(`SELECT DISTINCT page.id,page.title FROM pages page
    JOIN property_assignments identity ON identity.page_id=page.id
    JOIN property_assignments type ON type.page_id=page.id
    WHERE lower(trim(identity.key))='identidad participante'
      AND trim(identity.value) IN (${placeholders})
      AND lower(trim(type.key))='tipo' AND lower(trim(type.value))='persona'
    ORDER BY lower(page.title),page.id`).all(...aliases) as HumanIdentityProfile['semanticPeople'];
  const semanticCandidates = store.db.prepare(`SELECT DISTINCT page.id,page.title FROM pages page
    JOIN property_assignments type ON type.page_id=page.id
    WHERE page.graph_id=?
      AND lower(trim(type.key))='tipo' AND lower(trim(type.value))='persona'
      AND NOT EXISTS (
        SELECT 1 FROM property_assignments claimed
        WHERE claimed.page_id=page.id
          AND lower(trim(claimed.key))='identidad participante'
          AND trim(claimed.value) NOT IN (${placeholders})
      )
    ORDER BY lower(page.title),page.id`).all(store.graphId, ...aliases) as
    HumanIdentityProfile['semanticCandidates'];
  const authenticators = store.db.prepare(`SELECT
      sum(CASE WHEN status='active' THEN 1 ELSE 0 END) AS active,
      sum(CASE WHEN status='revoked' THEN 1 ELSE 0 END) AS revoked
    FROM human_authenticators WHERE participant_id IN (${placeholders})`).get(...aliases) as
    { active: number | null; revoked: number | null };
  const sessions = (store.db.prepare(`SELECT s.id,s.authenticator_id,a.label,
      s.began_at,s.last_seen_at,s.expires_at
    FROM human_sessions s
    LEFT JOIN human_authenticators a ON a.credential_id=s.authenticator_id
    WHERE s.participant_id IN (${placeholders}) AND s.status='active' AND s.expires_at>?
    ORDER BY s.last_seen_at DESC,s.began_at DESC,s.id`).all(...aliases, Date.now()) as Array<{
      id: string; authenticator_id: string | null; label: string | null;
      began_at: number; last_seen_at: number; expires_at: number;
    }>).map((session): HumanSessionView => ({
      id: session.id,
      deviceId: session.authenticator_id,
      deviceLabel: session.label?.trim() || (session.authenticator_id === null
        ? 'Acceso sin dispositivo' : 'Dispositivo registrado'),
      beganAt: session.began_at,
      lastSeenAt: session.last_seen_at,
      expiresAt: session.expires_at,
      current: session.id === currentSession,
    }));
  const devices = (store.db.prepare(`SELECT a.credential_id,a.label,a.registered_at,a.backed_up,
      count(s.id) AS active_sessions,max(s.last_seen_at) AS last_seen_at
    FROM human_authenticators a
    LEFT JOIN human_sessions s ON s.authenticator_id=a.credential_id
      AND s.status='active' AND s.expires_at>?
    WHERE a.participant_id IN (${placeholders}) AND a.status='active'
    GROUP BY a.credential_id,a.label,a.registered_at,a.backed_up
    ORDER BY a.registered_at,a.credential_id`).all(Date.now(), ...aliases) as Array<{
      credential_id: string; label: string | null; registered_at: number; backed_up: number;
      active_sessions: number; last_seen_at: number | null;
    }>).map((device): RegisteredDevice => ({
      id: device.credential_id,
      label: device.label?.trim() || 'Dispositivo registrado',
      registeredAt: device.registered_at,
      lastSeenAt: device.last_seen_at,
      activeSessions: device.active_sessions,
      current: device.credential_id === currentAuthenticator,
      backedUp: device.backed_up === 1,
    }));
  const contacts = (store.db.prepare(`SELECT id,kind,value,purposes,status,created_at,verified_at
    FROM participant_contact_points WHERE participant_id=? AND status<>'revoked'
    ORDER BY created_at,id`).all(participant) as Parameters<typeof contactRow>[0][]).map(contactRow);
  const incomingSpaceGrants = store.db.prepare(`SELECT grant.id,space.name AS title,
      owner.id AS counterpart_id,owner.name AS counterpart_name,grant.permissions,grant.status,
      grant.granted_at,grant.revoked_at
    FROM access_grants grant
    JOIN shared_spaces space ON space.id=grant.space_id
    JOIN participants owner ON owner.id=space.owner_id
    WHERE grant.participant_id IN (${placeholders})
    ORDER BY grant.granted_at DESC,grant.id`).all(...aliases) as Array<{
      id: string; title: string; counterpart_id: string; counterpart_name: string;
      permissions: string; status: 'active' | 'revoked'; granted_at: number; revoked_at: number | null;
    }>;
  const incomingInstanceRoles = store.db.prepare(`SELECT grant.id,instance.library_name AS title,
      owner.id AS counterpart_id,owner.name AS counterpart_name,grant.role,grant.status,
      grant.granted_at,grant.revoked_at
    FROM instance_governance_grants grant
    JOIN instances instance ON instance.id=grant.instance_id
    JOIN participants owner ON owner.id=instance.owner_id
    WHERE grant.participant_id IN (${placeholders})
    ORDER BY grant.granted_at DESC,grant.id`).all(...aliases) as Array<{
      id: string; title: string; counterpart_id: string; counterpart_name: string;
      role: string; status: 'active' | 'revoked'; granted_at: number; revoked_at: number | null;
    }>;
  const agents = store.db.prepare(`SELECT p.id,p.name,p.status FROM agent_principals ap
    JOIN participants p ON p.id=ap.agent_id
    WHERE ap.human_id=? AND ap.status='active' ORDER BY lower(p.name),p.id`).all(participant) as
    Array<{ id: string; name: string; status: 'active' | 'suspended' }>;
  const agentIds = agents.map((agent) => agent.id);
  const credentialRows = agentIds.length === 0 ? [] : store.db.prepare(`SELECT
      id,participant_id,label,scopes,status,issued_at,expires_at,revoked_at,last_used_at
    FROM access_tokens WHERE participant_id IN (${agentIds.map(() => '?').join(',')})
    ORDER BY issued_at DESC,id DESC`).all(...agentIds) as Array<{
      id: string; participant_id: string; label: string; scopes: string;
      status: 'active' | 'revoked'; issued_at: number; expires_at: number | null;
      revoked_at: number | null; last_used_at: number | null;
    }>;
  const issuedCredentialRows = store.db.prepare(`SELECT token.id,token.label,token.scopes,token.status,
      token.issued_at,token.expires_at,token.revoked_at,subject.id AS counterpart_id,
      subject.name AS counterpart_name
    FROM access_tokens token JOIN participants subject ON subject.id=token.participant_id
    WHERE token.issued_by IN (${placeholders})
    ORDER BY token.issued_at DESC,token.id DESC`).all(...aliases) as Array<{
      id: string; label: string; scopes: string; status: 'active' | 'revoked'; issued_at: number;
      expires_at: number | null; revoked_at: number | null; counterpart_id: string; counterpart_name: string;
    }>;
  const scopesByAgent = new Map<string, Set<Scope>>();
  const credentialsByAgent = new Map<string, HumanIdentityProfile['agents'][number]['credentials']>();
  for (const row of credentialRows) {
    const scopes = row.scopes.split(',').filter((scope): scope is Scope =>
      (SCOPES as readonly string[]).includes(scope));
    const credentials = credentialsByAgent.get(row.participant_id) ?? [];
    credentials.push({
      id: row.id,
      label: row.label,
      scopes,
      status: row.status,
      issuedAt: row.issued_at,
      expiresAt: row.expires_at,
      revokedAt: row.revoked_at,
      lastUsedAt: row.last_used_at,
    });
    credentialsByAgent.set(row.participant_id, credentials);
    if (row.status !== 'active' || (row.expires_at !== null && row.expires_at <= Date.now())) continue;
    const collected = scopesByAgent.get(row.participant_id) ?? new Set<Scope>();
    for (const scope of scopes) collected.add(scope);
    scopesByAgent.set(row.participant_id, collected);
  }
  return {
    participant: identity,
    veraIdentifier: vera?.federation_id ?? null,
    semanticPeople,
    semanticCandidates,
    authenticators: { active: authenticators.active ?? 0, revoked: authenticators.revoked ?? 0 },
    activeSessions: sessions.length,
    sessions,
    devices,
    contacts,
    grants: {
      incoming: [
        ...incomingSpaceGrants.map((grant): HumanGrantView => ({
          id: grant.id,
          direction: 'inbound',
          kind: 'space_access',
          title: grant.title,
          counterpart: { id: grant.counterpart_id, name: grant.counterpart_name },
          permissions: grant.permissions.split(',').filter(Boolean),
          status: grant.status,
          grantedAt: grant.granted_at,
          expiresAt: null,
          revokedAt: grant.revoked_at,
        })),
        ...incomingInstanceRoles.map((grant): HumanGrantView => ({
          id: grant.id,
          direction: 'inbound',
          kind: 'instance_role',
          title: grant.title,
          counterpart: { id: grant.counterpart_id, name: grant.counterpart_name },
          permissions: [grant.role],
          status: grant.status,
          grantedAt: grant.granted_at,
          expiresAt: null,
          revokedAt: grant.revoked_at,
        })),
      ].sort((left, right) => right.grantedAt - left.grantedAt || left.id.localeCompare(right.id)),
      outgoing: issuedCredentialRows.map((grant): HumanGrantView => ({
        id: grant.id,
        direction: 'outbound',
        kind: 'agent_credential',
        title: grant.label,
        counterpart: { id: grant.counterpart_id, name: grant.counterpart_name },
        permissions: grant.scopes.split(',').filter(Boolean),
        status: grant.status === 'active' && grant.expires_at !== null && grant.expires_at <= Date.now()
          ? 'expired' : grant.status,
        grantedAt: grant.issued_at,
        expiresAt: grant.expires_at,
        revokedAt: grant.revoked_at,
      })),
    },
    recoveryPackages: listOwnerRecoveryPackages(store, participant),
    portableIdentity: portableHumanIdentityProfile(store, participant),
    pairwiseLinks: pairwiseHumanLinks(store, participant),
    recoveryCoordinator: recoveryCoordinator(store, participant),
    portableRecoveryEvents: portableHumanRecoveryEvents(store, participant),
    agents: agents.map((agent) => ({
      ...agent,
      scopes: SCOPES.filter((scope) => scopesByAgent.get(agent.id)?.has(scope) === true),
      credentials: credentialsByAgent.get(agent.id) ?? [],
    })),
    transition: 'existing_identity_preserved',
  };
}

export function revokeHumanSession(store: Store, participant: string, session: string): boolean {
  const aliases = participantAliases(store, participant);
  const placeholders = aliases.map(() => '?').join(',');
  return Number(store.db.prepare(`UPDATE human_sessions SET status='revoked',revoked_at=?
    WHERE id=? AND participant_id IN (${placeholders}) AND status='active'`)
    .run(Date.now(), session, ...aliases).changes) === 1;
}

function normalizedDeviceLabel(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('el dispositivo necesita un nombre');
  const label = raw.trim();
  if (label.length === 0 || label.length > 80) throw new Error('el dispositivo necesita un nombre breve');
  return label;
}

export function renameRegisteredDevice(store: Store, participant: string,
  credential: string, rawLabel: unknown): boolean {
  const aliases = participantAliases(store, participant);
  const placeholders = aliases.map(() => '?').join(',');
  return store.db.prepare(`UPDATE human_authenticators SET label=?
    WHERE credential_id=? AND participant_id IN (${placeholders}) AND status='active'`)
    .run(normalizedDeviceLabel(rawLabel), credential, ...aliases).changes === 1;
}

export function revokeRegisteredDevice(store: Store, participant: string, credential: string): {
  revokedSessions: number;
} {
  const aliases = participantAliases(store, participant);
  const placeholders = aliases.map(() => '?').join(',');
  const device = store.db.prepare(`SELECT 1 FROM human_authenticators
    WHERE credential_id=? AND participant_id IN (${placeholders}) AND status='active'`)
    .get(credential, ...aliases);
  if (device === undefined) throw new Error('el dispositivo no existe en este perfil');
  const active = Number((store.db.prepare(`SELECT count(*) AS amount FROM human_authenticators
    WHERE participant_id IN (${placeholders}) AND status='active'`).get(...aliases) as { amount: number }).amount);
  if (active <= 1) throw new Error('registra otro dispositivo antes de quitar el último');
  const now = Date.now();
  store.db.exec('BEGIN IMMEDIATE');
  try {
    store.db.prepare(`UPDATE human_authenticators SET status='revoked'
      WHERE credential_id=? AND participant_id IN (${placeholders}) AND status='active'`)
      .run(credential, ...aliases);
    const revokedSessions = Number(store.db.prepare(`UPDATE human_sessions
      SET status='revoked',revoked_at=? WHERE authenticator_id=? AND status='active'`)
      .run(now, credential).changes);
    store.db.exec('COMMIT');
    return { revokedSessions };
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
}

export function addHumanContactPoint(
  store: Store,
  participant: string,
  value: string,
  rawPurposes: unknown,
): HumanContactPoint {
  person(store, participant);
  const email = normalizedEmail(value);
  const purposes = purposesOf(rawPurposes);
  const existing = store.db.prepare(`SELECT 1 FROM participant_contact_points
    WHERE participant_id=? AND kind='email' AND normalized_value=? AND status<>'revoked'`)
    .get(participant, email);
  if (existing !== undefined) throw new Error('ese correo ya pertenece al perfil');
  const id = identifier();
  const now = Date.now();
  store.db.prepare(`INSERT INTO participant_contact_points
    (id,participant_id,kind,value,normalized_value,purposes,status,created_at)
    VALUES (?,?,'email',?,?,?,'pending',?)`)
    .run(id, participant, value.trim(), email, JSON.stringify(purposes), now);
  return {
    id, kind: 'email', value: value.trim(), purposes, status: 'pending', createdAt: now, verifiedAt: null,
  };
}

export function revokeHumanContactPoint(store: Store, participant: string, contact: string): boolean {
  const now = Date.now();
  store.db.exec('BEGIN IMMEDIATE');
  try {
    const result = store.db.prepare(`UPDATE participant_contact_points
      SET status='revoked',revoked_at=? WHERE id=? AND participant_id=? AND status<>'revoked'`)
      .run(now, contact, participant);
    if (result.changes === 1) store.db.prepare(`UPDATE participant_contact_verifications
      SET status='revoked',decided_at=? WHERE contact_id=? AND status='pending'`).run(now, contact);
    store.db.exec('COMMIT');
    return result.changes === 1;
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
}

export function beginHumanContactVerification(
  store: Store,
  participant: string,
  contact: string,
  now = Date.now(),
): { id: string; contact: string; value: string; code: string; expiresAt: number } {
  const point = store.db.prepare(`SELECT id,value,status FROM participant_contact_points
    WHERE id=? AND participant_id=?`).get(contact, participant) as
    { id: string; value: string; status: ContactStatus } | undefined;
  if (point === undefined || point.status === 'revoked') throw new Error('el contacto no existe en este perfil');
  if (point.status === 'verified') throw new Error('el contacto ya está verificado');
  const id = verificationIdentifier();
  const code = String(randomInt(0, 100_000_000)).padStart(8, '0');
  const expiresAt = now + identityPolicy(store).contactVerificationLifetimeMs;
  store.db.exec('BEGIN IMMEDIATE');
  try {
    store.db.prepare(`UPDATE participant_contact_verifications SET status='expired',decided_at=?
      WHERE contact_id=? AND status='pending'`).run(now, contact);
    store.db.prepare(`INSERT INTO participant_contact_verifications
      (id,contact_id,secret_digest,status,requested_at,expires_at,attempts)
      VALUES (?,?,?,'pending',?,?,0)`).run(id, contact, verificationDigest(id, code).toString('hex'), now, expiresAt);
    store.db.exec('COMMIT');
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
  return { id, contact, value: point.value, code, expiresAt };
}

export function cancelHumanContactVerification(store: Store, verification: string, now = Date.now()): void {
  store.db.prepare(`UPDATE participant_contact_verifications SET status='revoked',decided_at=?
    WHERE id=? AND status='pending'`).run(now, verification);
}

export function verifyHumanContactPoint(
  store: Store,
  participant: string,
  contact: string,
  code: string,
  now = Date.now(),
): HumanContactPoint {
  if (!/^\d{8}$/.test(code)) throw new Error('el código de verificación no es válido');
  const challenge = store.db.prepare(`SELECT verification.id,verification.secret_digest,
      verification.expires_at,verification.attempts
    FROM participant_contact_verifications verification
    JOIN participant_contact_points contact ON contact.id=verification.contact_id
    WHERE verification.contact_id=? AND contact.participant_id=? AND contact.status='pending'
      AND verification.status='pending'`).get(contact, participant) as
    { id: string; secret_digest: string; expires_at: number; attempts: number } | undefined;
  if (challenge === undefined) throw new Error('no hay una verificación pendiente para ese contacto');
  if (challenge.expires_at <= now) {
    store.db.prepare(`UPDATE participant_contact_verifications SET status='expired',decided_at=?
      WHERE id=? AND status='pending'`).run(now, challenge.id);
    throw new Error('el código de verificación caducó');
  }
  const actual = verificationDigest(challenge.id, code);
  const expected = Buffer.from(challenge.secret_digest, 'hex');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    const attempts = challenge.attempts + 1;
    store.db.prepare(`UPDATE participant_contact_verifications SET attempts=?,
      status=CASE WHEN ? >= 5 THEN 'revoked' ELSE status END,
      decided_at=CASE WHEN ? >= 5 THEN ? ELSE decided_at END WHERE id=? AND status='pending'`)
      .run(attempts, attempts, attempts, now, challenge.id);
    throw new Error(attempts >= 5
      ? 'el código no coincide; solicita una verificación nueva'
      : 'el código de verificación no coincide');
  }
  store.db.exec('BEGIN IMMEDIATE');
  try {
    store.db.prepare(`UPDATE participant_contact_verifications SET status='verified',decided_at=?
      WHERE id=? AND status='pending'`).run(now, challenge.id);
    store.db.prepare(`UPDATE participant_contact_points SET status='verified',verified_at=?
      WHERE id=? AND participant_id=? AND status='pending'`).run(now, contact, participant);
    store.db.exec('COMMIT');
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
  const verified = store.db.prepare(`SELECT id,kind,value,purposes,status,created_at,verified_at
    FROM participant_contact_points WHERE id=? AND participant_id=?`).get(contact, participant) as
    Parameters<typeof contactRow>[0] | undefined;
  if (verified === undefined) throw new Error('el contacto verificado desapareció');
  return contactRow(verified);
}
