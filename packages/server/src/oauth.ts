import { createHash, randomBytes } from 'node:crypto';

import type { Store } from '@vera/store';
import { issueCredential, revokeCredential, rotateCredential, type Scope } from './credentials.ts';
import { humanPrincipal } from './agent-manifests.ts';

export const OAUTH_SCOPES = ['read', 'write', 'discard'] as const satisfies readonly Scope[];
export function isOAuthScope(value: string): value is Scope {
  return value === 'read' || value === 'write' || value === 'discard';
}
const CODE_LIFETIME = 5 * 60_000;
const ACCESS_LIFETIME = 60 * 60_000;
const REFRESH_LIFETIME = 90 * 24 * 60 * 60_000;

const digest = (value: string): string => createHash('sha256').update(value).digest('hex');
const secret = (prefix: string): string => `${prefix}${randomBytes(32).toString('base64url')}`;

export interface OAuthClient {
  id: string;
  name: string;
  redirectUris: string[];
}

export interface PendingAuthorization {
  id: string;
  client: OAuthClient;
  redirectUri: string;
  state: string;
  scopes: Scope[];
  codeChallenge: string;
  expiresAt: number;
}

export interface PendingAuthorizationNotice {
  id: string;
  client: OAuthClient;
  scopes: Scope[];
  createdAt: number;
  expiresAt: number;
}

function redirectUriAllowed(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.hash !== '' || url.username !== '' || url.password !== '') return false;
    if (url.protocol === 'https:') return true;
    return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  } catch { return false; }
}

function scopesOf(value: string): Scope[] {
  const values = [...new Set(value.split(/\s+/).filter(Boolean))];
  if (values.length === 0 || values.some((one) => !isOAuthScope(one))) {
    throw new Error('scope debe elegir read, write o discard');
  }
  if (values.includes('discard') && !values.includes('write')) throw new Error('discard necesita write');
  return values.sort() as Scope[];
}

export function registerOAuthClient(store: Store, input: {
  clientName: string; redirectUris: string[];
}): OAuthClient {
  const name = input.clientName.trim().slice(0, 160);
  const redirects = [...new Set(input.redirectUris)];
  if (name === '' || redirects.length === 0 || redirects.length > 12 || redirects.some((one) => !redirectUriAllowed(one))) {
    throw new Error('el cliente necesita nombre y redirect_uris HTTPS válidas');
  }
  const repeated = store.db.prepare(`SELECT id,name,redirect_uris FROM oauth_clients
    WHERE graph_id=? AND name=? AND redirect_uris=? AND status='active'`).get(
      store.graphId, name, JSON.stringify(redirects),
    ) as { id: string; name: string; redirect_uris: string } | undefined;
  if (repeated !== undefined) return { id: repeated.id, name: repeated.name,
    redirectUris: JSON.parse(repeated.redirect_uris) as string[] };
  const count = store.db.prepare("SELECT count(*) AS count FROM oauth_clients WHERE graph_id=? AND status='active'")
    .get(store.graphId) as { count: number };
  if (count.count >= 256) throw new Error('el registro dinámico alcanzó su límite; revoca clientes antiguos');
  const id = `oauth-client:${randomBytes(18).toString('base64url')}`;
  store.db.prepare(`INSERT INTO oauth_clients
    (id,graph_id,name,redirect_uris,status,created_at) VALUES (?,?,?,?,'active',?)`)
    .run(id, store.graphId, name, JSON.stringify(redirects), Date.now());
  return { id, name, redirectUris: redirects };
}

function clientById(store: Store, id: string): OAuthClient | null {
  const row = store.db.prepare(`SELECT id,name,redirect_uris FROM oauth_clients
    WHERE id=? AND graph_id=? AND status='active'`).get(id, store.graphId) as
    { id: string; name: string; redirect_uris: string } | undefined;
  if (row === undefined) return null;
  return { id: row.id, name: row.name, redirectUris: JSON.parse(row.redirect_uris) as string[] };
}

export function beginOAuthAuthorization(store: Store, input: {
  clientId: string; redirectUri: string; state: string; scope: string;
  codeChallenge: string; codeChallengeMethod: string; responseType: string;
}): PendingAuthorization {
  const client = clientById(store, input.clientId);
  if (client === null) throw new Error('cliente OAuth desconocido');
  if (!client.redirectUris.includes(input.redirectUri)) throw new Error('redirect_uri no registrada');
  if (input.responseType !== 'code') throw new Error('response_type debe ser code');
  if (input.codeChallengeMethod !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(input.codeChallenge)) {
    throw new Error('PKCE S256 es obligatorio');
  }
  if (input.state === '') throw new Error('state es obligatorio');
  const scopes = scopesOf(input.scope);
  store.db.prepare("DELETE FROM oauth_authorization_requests WHERE status='pending' AND expires_at<=?").run(Date.now());
  const pendingCount = store.db.prepare("SELECT count(*) AS count FROM oauth_authorization_requests WHERE graph_id=? AND status='pending'")
    .get(store.graphId) as { count: number };
  if (pendingCount.count >= 256) throw new Error('hay demasiadas autorizaciones pendientes');
  const id = `oauth-request:${randomBytes(18).toString('base64url')}`;
  const expiresAt = Date.now() + CODE_LIFETIME;
  store.db.prepare(`INSERT INTO oauth_authorization_requests
    (id,graph_id,client_id,redirect_uri,state,scopes,code_challenge,status,created_at,expires_at)
    VALUES (?,?,?,?,?,?,?,'pending',?,?)`).run(
      id, store.graphId, client.id, input.redirectUri, input.state, scopes.join(' '), input.codeChallenge,
      Date.now(), expiresAt,
    );
  return { id, client, redirectUri: input.redirectUri, state: input.state, scopes, codeChallenge: input.codeChallenge, expiresAt };
}

export function pendingOAuthAuthorization(store: Store, id: string): PendingAuthorization | null {
  const row = store.db.prepare(`SELECT r.id,r.redirect_uri,r.state,r.scopes,r.code_challenge,r.expires_at,
      c.id AS client_id,c.name,c.redirect_uris
    FROM oauth_authorization_requests r JOIN oauth_clients c ON c.id=r.client_id
    WHERE r.id=? AND r.graph_id=? AND r.status='pending' AND r.expires_at>?`).get(id, store.graphId, Date.now()) as
    { id: string; redirect_uri: string; state: string; scopes: string; code_challenge: string; expires_at: number;
      client_id: string; name: string; redirect_uris: string } | undefined;
  if (row === undefined) return null;
  return { id: row.id, client: { id: row.client_id, name: row.name, redirectUris: JSON.parse(row.redirect_uris) as string[] },
    redirectUri: row.redirect_uri, state: row.state, scopes: scopesOf(row.scopes), codeChallenge: row.code_challenge,
    expiresAt: row.expires_at };
}

/**
 * Solicitudes que todavía necesitan una decisión humana.
 *
 * La vista administrativa recibe sólo metadatos y nunca el desafío PKCE ni el
 * `state`: ambos pertenecen al intercambio con el cliente y no ayudan a decidir
 * si se le abre la puerta. La solicitud conserva su ruta de consentimiento para
 * que el Centro de Vera pueda llevar a la ceremonia existente sin duplicarla.
 */
export function pendingOAuthAuthorizations(store: Store): PendingAuthorizationNotice[] {
  const now = Date.now();
  store.db.prepare("DELETE FROM oauth_authorization_requests WHERE status='pending' AND expires_at<=?").run(now);
  const rows = store.db.prepare(`SELECT r.id,r.redirect_uri,r.scopes,r.expires_at,r.created_at,
      c.id AS client_id,c.name,c.redirect_uris
    FROM oauth_authorization_requests r JOIN oauth_clients c ON c.id=r.client_id
    WHERE r.graph_id=? AND r.status='pending' AND r.expires_at>?
    ORDER BY r.created_at DESC,r.id`).all(store.graphId, now) as Array<{
      id: string; redirect_uri: string; scopes: string; expires_at: number; created_at: number;
      client_id: string; name: string; redirect_uris: string;
    }>;
  return rows.map((row) => ({
    id: row.id,
    client: { id: row.client_id, name: row.name, redirectUris: JSON.parse(row.redirect_uris) as string[] },
    scopes: scopesOf(row.scopes),
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  }));
}

export function agentsGovernedBy(store: Store, human: string): Array<{ id: string; name: string }> {
  return store.db.prepare(`SELECT p.id,p.name FROM participants p JOIN agent_principals a ON a.agent_id=p.id
    WHERE a.human_id=? AND a.status='active' AND p.status='active' AND p.kind='agent'
    ORDER BY lower(p.name),p.id`).all(human) as Array<{ id: string; name: string }>;
}

export function approveOAuthAuthorization(store: Store, input: {
  request: string; human: string; agent: string; scopes: Scope[];
}): { redirect: string } {
  const pending = pendingOAuthAuthorization(store, input.request);
  if (pending === null) throw new Error('la autorización venció o ya fue decidida');
  if (humanPrincipal(store, input.agent) !== input.human) throw new Error('sólo el principal humano autoriza este agente');
  const scopes = [...new Set(input.scopes)].sort();
  if (scopes.length === 0 || scopes.some((one) => !pending.scopes.includes(one))) throw new Error('los alcances exceden la solicitud');
  if (scopes.includes('discard') && !scopes.includes('write')) throw new Error('discard necesita write');
  const code = secret('vera_oc_');
  const changed = store.db.prepare(`UPDATE oauth_authorization_requests SET status='approved',decided_at=?
    WHERE id=? AND status='pending' AND expires_at>?`).run(Date.now(), pending.id, Date.now());
  if (changed.changes !== 1) throw new Error('la autorización ya fue decidida');
  store.db.prepare(`INSERT INTO oauth_authorization_codes
    (code_digest,request_id,participant_id,approved_by,scopes,expires_at,consumed_at)
    VALUES (?,?,?,?,?,?,NULL)`).run(digest(code), pending.id, input.agent, input.human, scopes.join(' '), Date.now() + CODE_LIFETIME);
  const redirect = new URL(pending.redirectUri);
  redirect.searchParams.set('code', code);
  redirect.searchParams.set('state', pending.state);
  return { redirect: redirect.toString() };
}

export function denyOAuthAuthorization(store: Store, request: string): { redirect: string } {
  const pending = pendingOAuthAuthorization(store, request);
  if (pending === null) throw new Error('la autorización venció o ya fue decidida');
  store.db.prepare("UPDATE oauth_authorization_requests SET status='denied',decided_at=? WHERE id=? AND status='pending'")
    .run(Date.now(), pending.id);
  const redirect = new URL(pending.redirectUri);
  redirect.searchParams.set('error', 'access_denied');
  redirect.searchParams.set('state', pending.state);
  return { redirect: redirect.toString() };
}

export function exchangeOAuthCode(store: Store, input: {
  code: string; clientId: string; redirectUri: string; verifier: string;
}): Record<string, unknown> {
  const row = store.db.prepare(`SELECT c.request_id,c.participant_id,c.approved_by,c.scopes,c.expires_at,c.consumed_at,
      r.client_id,r.redirect_uri,r.code_challenge,cl.name
    FROM oauth_authorization_codes c JOIN oauth_authorization_requests r ON r.id=c.request_id
    JOIN oauth_clients cl ON cl.id=r.client_id WHERE c.code_digest=?`).get(digest(input.code)) as
    { request_id: string; participant_id: string; approved_by: string; scopes: string; expires_at: number;
      consumed_at: number | null; client_id: string; redirect_uri: string; code_challenge: string; name: string } | undefined;
  if (row === undefined || row.consumed_at !== null || row.expires_at <= Date.now() || row.client_id !== input.clientId ||
      row.redirect_uri !== input.redirectUri) throw new Error('authorization code inválido');
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(input.verifier)) throw new Error('code_verifier inválido');
  const challenge = createHash('sha256').update(input.verifier).digest('base64url');
  if (challenge !== row.code_challenge) throw new Error('code_verifier no satisface PKCE');
  const now = Date.now();
  store.db.exec('BEGIN');
  try {
    const consumed = store.db.prepare('UPDATE oauth_authorization_codes SET consumed_at=? WHERE code_digest=? AND consumed_at IS NULL')
      .run(now, digest(input.code));
    if (consumed.changes !== 1) throw new Error('authorization code ya consumido');
    const scopes = scopesOf(row.scopes);
    const issued = issueCredential(store, { participant: row.participant_id, scopes,
      label: `OAuth · ${row.name}`, issuedBy: row.approved_by, expiresAt: now + ACCESS_LIFETIME });
    const refresh = secret('vera_or_');
    const grant = `oauth-grant:${randomBytes(16).toString('base64url')}`;
    store.db.prepare(`INSERT INTO oauth_grants
      (id,graph_id,client_id,participant_id,approved_by,scopes,refresh_digest,credential_id,status,created_at,last_used_at,expires_at,revoked_at)
      VALUES (?,?,?,?,?,?,?,?, 'active',?,?,?,NULL)`).run(
        grant, store.graphId, row.client_id, row.participant_id, row.approved_by, scopes.join(' '), digest(refresh),
        issued.credential.id, now, now, now + REFRESH_LIFETIME,
      );
    store.db.exec('COMMIT');
    return { access_token: issued.secret, token_type: 'Bearer', expires_in: ACCESS_LIFETIME / 1000,
      refresh_token: refresh, scope: scopes.join(' ') };
  } catch (error) { store.db.exec('ROLLBACK'); throw error; }
}

export function refreshOAuthToken(store: Store, input: { refreshToken: string; clientId: string }): Record<string, unknown> {
  const row = store.db.prepare(`SELECT g.id,g.participant_id,g.approved_by,g.scopes,g.credential_id,g.expires_at,c.name
    FROM oauth_grants g JOIN oauth_clients c ON c.id=g.client_id
    WHERE g.refresh_digest=? AND g.client_id=? AND g.status='active'`).get(digest(input.refreshToken), input.clientId) as
    { id: string; participant_id: string; approved_by: string; scopes: string; credential_id: string;
      expires_at: number; name: string } | undefined;
  if (row === undefined || row.expires_at <= Date.now()) throw new Error('refresh token inválido o vencido');
  const now = Date.now();
  store.db.exec('BEGIN');
  try {
    const rotated = rotateCredential(store, row.credential_id, row.approved_by,
      { label: `OAuth · ${row.name}`, scopes: scopesOf(row.scopes), expiresAt: now + ACCESS_LIFETIME });
    store.db.prepare('UPDATE oauth_grants SET credential_id=?,last_used_at=?,expires_at=? WHERE id=?')
      .run(rotated.credential.id, now, now + REFRESH_LIFETIME, row.id);
    store.db.exec('COMMIT');
    return { access_token: rotated.secret, token_type: 'Bearer', expires_in: ACCESS_LIFETIME / 1000,
      refresh_token: input.refreshToken, scope: row.scopes };
  } catch (error) { store.db.exec('ROLLBACK'); throw error; }
}

export function revokeOAuthToken(store: Store, token: string): void {
  const byRefresh = store.db.prepare(`SELECT id,credential_id FROM oauth_grants
    WHERE refresh_digest=? AND status='active'`).get(digest(token)) as { id: string; credential_id: string } | undefined;
  const access = byRefresh ?? store.db.prepare(`SELECT g.id,g.credential_id FROM oauth_grants g
    JOIN access_tokens a ON a.id=g.credential_id WHERE a.secret_digest=? AND g.status='active'`)
    .get(digest(token)) as { id: string; credential_id: string } | undefined;
  if (access === undefined) return;
  store.db.exec('BEGIN');
  try {
    revokeCredential(store, access.credential_id);
    store.db.prepare("UPDATE oauth_grants SET status='revoked',revoked_at=? WHERE id=? AND status='active'")
      .run(Date.now(), access.id);
    store.db.exec('COMMIT');
  } catch (error) { store.db.exec('ROLLBACK'); throw error; }
}
