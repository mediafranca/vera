import { randomBytes } from 'node:crypto';

import type { Store } from '@vera/store';
import { participantAliases } from './participant-identities.ts';
import { SCOPES, type Scope } from './credentials.ts';
import { listOwnerRecoveryPackages, type OwnerRecoveryPackageView } from './owner-recovery-kit.ts';
import { expireHumanSessions } from './human-auth.ts';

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

export interface HumanIdentityProfile {
  participant: { id: string; name: string; status: 'active' | 'suspended' };
  semanticPeople: Array<{ id: string; title: string }>;
  semanticCandidates: Array<{ id: string; title: string }>;
  authenticators: { active: number; revoked: number };
  activeSessions: number;
  sessions: HumanSessionView[];
  devices: RegisteredDevice[];
  contacts: HumanContactPoint[];
  recoveryPackages: OwnerRecoveryPackageView[];
  agents: Array<{ id: string; name: string; status: 'active' | 'suspended'; scopes: Scope[] }>;
  transition: 'existing_identity_preserved';
}

const identifier = (): string => `contact:${randomBytes(10).toString('hex')}`;
const allowedPurposes = new Set<ContactPurpose>(['contact', 'notification', 'recovery']);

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
  const agents = store.db.prepare(`SELECT p.id,p.name,p.status FROM agent_principals ap
    JOIN participants p ON p.id=ap.agent_id
    WHERE ap.human_id=? AND ap.status='active' ORDER BY lower(p.name),p.id`).all(participant) as
    Array<Omit<HumanIdentityProfile['agents'][number], 'scopes'>>;
  const agentIds = agents.map((agent) => agent.id);
  const scopeRows = agentIds.length === 0 ? [] : store.db.prepare(`SELECT participant_id,scopes FROM access_tokens
    WHERE participant_id IN (${agentIds.map(() => '?').join(',')}) AND status='active'
      AND (expires_at IS NULL OR expires_at>?)`).all(...agentIds, Date.now()) as
    Array<{ participant_id: string; scopes: string }>;
  const scopesByAgent = new Map<string, Set<Scope>>();
  for (const row of scopeRows) {
    const collected = scopesByAgent.get(row.participant_id) ?? new Set<Scope>();
    for (const scope of row.scopes.split(',')) {
      if ((SCOPES as readonly string[]).includes(scope)) collected.add(scope as Scope);
    }
    scopesByAgent.set(row.participant_id, collected);
  }
  return {
    participant: identity,
    semanticPeople,
    semanticCandidates,
    authenticators: { active: authenticators.active ?? 0, revoked: authenticators.revoked ?? 0 },
    activeSessions: sessions.length,
    sessions,
    devices,
    contacts,
    recoveryPackages: listOwnerRecoveryPackages(store, participant),
    agents: agents.map((agent) => ({ ...agent, scopes: SCOPES.filter((scope) =>
      scopesByAgent.get(agent.id)?.has(scope) === true) })),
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
  const result = store.db.prepare(`UPDATE participant_contact_points
    SET status='revoked',revoked_at=? WHERE id=? AND participant_id=? AND status<>'revoked'`)
    .run(Date.now(), contact, participant);
  return result.changes === 1;
}
