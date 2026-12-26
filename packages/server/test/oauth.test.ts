import { createHash } from 'node:crypto';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { openStore, saveParticipant, type Store } from '@vera/store';
import { establishAgentPrincipal } from '../src/agent-manifests.ts';
import { resolveSecret } from '../src/credentials.ts';
import {
  approveOAuthAuthorization,
  beginOAuthAuthorization,
  exchangeOAuthCode,
  pendingOAuthAuthorizations,
  refreshOAuthToken,
  registerOAuthClient,
  revokeOAuthToken,
} from '../src/oauth.ts';

describe('OAuth 2.1 para MCP', () => {
  let store: Store | null = null;
  afterEach(() => { store?.close(); store = null; });

  it('vincula Gemini a un agente existente, rota el acceso y revoca la concesión', () => {
    store = openStore({ path: ':memory:' });
    saveParticipant(store, { id: 'participant:herbert', name: 'Herbert', kind: 'human' });
    saveParticipant(store, { id: 'participant:gemini', name: 'Gemini', kind: 'agent' });
    establishAgentPrincipal(store, 'participant:gemini', 'participant:herbert', 'participant:herbert');
    const client = registerOAuthClient(store, { clientName: 'Gemini',
      redirectUris: ['https://oauth-redirect.googleusercontent.com/r/prueba'] });
    const verifier = 'a'.repeat(48);
    const pending = beginOAuthAuthorization(store, { clientId: client.id,
      redirectUri: client.redirectUris[0]!, state: 'estado', scope: 'read write', responseType: 'code',
      codeChallengeMethod: 'S256', codeChallenge: createHash('sha256').update(verifier).digest('base64url') });
    assert.deepEqual(pendingOAuthAuthorizations(store).map((request) => ({
      id: request.id, client: request.client.name, scopes: request.scopes,
    })), [{ id: pending.id, client: 'Gemini', scopes: ['read', 'write'] }]);
    const approved = approveOAuthAuthorization(store, { request: pending.id, human: 'participant:herbert',
      agent: 'participant:gemini', scopes: ['read', 'write'] });
    assert.deepEqual(pendingOAuthAuthorizations(store), []);
    const code = new URL(approved.redirect).searchParams.get('code')!;
    const tokens = exchangeOAuthCode(store, { code, clientId: client.id,
      redirectUri: client.redirectUris[0]!, verifier });
    const access = String(tokens.access_token); const refresh = String(tokens.refresh_token);
    const first = resolveSecret(store, access);
    if (!first.ok) throw new Error(first.detail);
    assert.equal(first.credential.participant, 'participant:gemini');
    assert.deepEqual(first.credential.scopes, ['read', 'write']);

    const renewed = refreshOAuthToken(store, { refreshToken: refresh, clientId: client.id });
    assert.equal(renewed.refresh_token, refresh);
    assert.equal(resolveSecret(store, access).ok, false);
    const next = String(renewed.access_token);
    const second = resolveSecret(store, next);
    if (!second.ok) throw new Error(second.detail);
    assert.equal(second.credential.participant, 'participant:gemini');
    revokeOAuthToken(store, refresh);
    assert.equal(resolveSecret(store, next).ok, false);
  });

  it('rechaza redirecciones inseguras y PKCE ausente', () => {
    store = openStore({ path: ':memory:' });
    assert.throws(() => registerOAuthClient(store!, { clientName: 'Malo',
      redirectUris: ['http://example.com/robo'] }), /redirect_uris/);
    const client = registerOAuthClient(store, { clientName: 'Local', redirectUris: ['http://127.0.0.1/callback'] });
    assert.throws(() => beginOAuthAuthorization(store!, { clientId: client.id,
      redirectUri: client.redirectUris[0]!, state: 'x', scope: 'read', responseType: 'code',
      codeChallenge: '', codeChallengeMethod: '' }), /PKCE/);
  });
});
