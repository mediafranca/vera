import type { Store } from '@vera/store';

export interface IdentityPolicy {
  enrollmentLifetimeMs: number;
  contactVerificationLifetimeMs: number;
  portableIntentLifetimeMs: number;
  sessionLifetimeMs: number;
  invitationLifetimeMs: number;
}

export const DEFAULT_IDENTITY_POLICY: IdentityPolicy = {
  enrollmentLifetimeMs: 24 * 60 * 60 * 1000,
  contactVerificationLifetimeMs: 24 * 60 * 60 * 1000,
  portableIntentLifetimeMs: 24 * 60 * 60 * 1000,
  sessionLifetimeMs: 30 * 24 * 60 * 60 * 1000,
  invitationLifetimeMs: 7 * 24 * 60 * 60 * 1000,
};

const limits: Record<keyof IdentityPolicy, readonly [number, number]> = {
  enrollmentLifetimeMs: [10 * 60 * 1000, 30 * 24 * 60 * 60 * 1000],
  contactVerificationLifetimeMs: [10 * 60 * 1000, 30 * 24 * 60 * 60 * 1000],
  portableIntentLifetimeMs: [10 * 60 * 1000, 30 * 24 * 60 * 60 * 1000],
  sessionLifetimeMs: [60 * 60 * 1000, 365 * 24 * 60 * 60 * 1000],
  invitationLifetimeMs: [60 * 60 * 1000, 365 * 24 * 60 * 60 * 1000],
};

const columns: Record<keyof IdentityPolicy, string> = {
  enrollmentLifetimeMs: 'enrollment_lifetime_ms',
  contactVerificationLifetimeMs: 'contact_verification_lifetime_ms',
  portableIntentLifetimeMs: 'portable_intent_lifetime_ms',
  sessionLifetimeMs: 'human_session_lifetime_ms',
  invitationLifetimeMs: 'invitation_lifetime_ms',
};

export function identityPolicy(store: Store): IdentityPolicy {
  const row = store.db.prepare(`SELECT enrollment_lifetime_ms,contact_verification_lifetime_ms,
    portable_intent_lifetime_ms,human_session_lifetime_ms,invitation_lifetime_ms
    FROM instances WHERE graph_id=?`).get(store.graphId) as {
      enrollment_lifetime_ms: number;
      contact_verification_lifetime_ms: number;
      portable_intent_lifetime_ms: number;
      human_session_lifetime_ms: number;
      invitation_lifetime_ms: number;
    } | undefined;
  return row === undefined ? { ...DEFAULT_IDENTITY_POLICY } : {
    enrollmentLifetimeMs: row.enrollment_lifetime_ms,
    contactVerificationLifetimeMs: row.contact_verification_lifetime_ms,
    portableIntentLifetimeMs: row.portable_intent_lifetime_ms,
    sessionLifetimeMs: row.human_session_lifetime_ms,
    invitationLifetimeMs: row.invitation_lifetime_ms,
  };
}

export function updateIdentityPolicy(store: Store, input: Record<string, unknown>): IdentityPolicy {
  const current = identityPolicy(store);
  const next = { ...current };
  for (const key of Object.keys(columns) as Array<keyof IdentityPolicy>) {
    const value = input[key];
    if (value === undefined) continue;
    const [minimum, maximum] = limits[key];
    if (!Number.isSafeInteger(value) || Number(value) < minimum || Number(value) > maximum) {
      throw new Error(`el plazo ${key} queda fuera del intervalo permitido`);
    }
    next[key] = Number(value);
  }
  const assignments = (Object.keys(columns) as Array<keyof IdentityPolicy>)
    .map((key) => `${columns[key]}=?`).join(',');
  const values = (Object.keys(columns) as Array<keyof IdentityPolicy>).map((key) => next[key]);
  const changed = store.db.prepare(`UPDATE instances SET ${assignments} WHERE graph_id=?`)
    .run(...values, store.graphId).changes;
  if (changed !== 1) throw new Error('esta instancia todavía no tiene una política de identidad');
  return next;
}
