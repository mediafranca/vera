import { randomBytes } from 'node:crypto';

import type { Store } from '@vera/store';
import { participantAliases } from './participant-identities.ts';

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

export interface HumanIdentityProfile {
  participant: { id: string; name: string; status: 'active' | 'suspended' };
  semanticPeople: Array<{ id: string; title: string }>;
  authenticators: { active: number; revoked: number };
  activeSessions: number;
  contacts: HumanContactPoint[];
  agents: Array<{ id: string; name: string; status: 'active' | 'suspended' }>;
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

export function humanIdentityProfile(store: Store, participant: string): HumanIdentityProfile {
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
  const authenticators = store.db.prepare(`SELECT
      sum(CASE WHEN status='active' THEN 1 ELSE 0 END) AS active,
      sum(CASE WHEN status='revoked' THEN 1 ELSE 0 END) AS revoked
    FROM human_authenticators WHERE participant_id=?`).get(participant) as
    { active: number | null; revoked: number | null };
  const sessions = store.db.prepare(`SELECT count(*) AS amount FROM human_sessions
    WHERE participant_id=? AND status='active' AND expires_at>?`).get(participant, Date.now()) as { amount: number };
  const contacts = (store.db.prepare(`SELECT id,kind,value,purposes,status,created_at,verified_at
    FROM participant_contact_points WHERE participant_id=? AND status<>'revoked'
    ORDER BY created_at,id`).all(participant) as Parameters<typeof contactRow>[0][]).map(contactRow);
  const agents = store.db.prepare(`SELECT p.id,p.name,p.status FROM agent_principals ap
    JOIN participants p ON p.id=ap.agent_id
    WHERE ap.human_id=? AND ap.status='active' ORDER BY lower(p.name),p.id`).all(participant) as HumanIdentityProfile['agents'];
  return {
    participant: identity,
    semanticPeople,
    authenticators: { active: authenticators.active ?? 0, revoked: authenticators.revoked ?? 0 },
    activeSessions: sessions.amount,
    contacts,
    agents,
    transition: 'existing_identity_preserved',
  };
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
