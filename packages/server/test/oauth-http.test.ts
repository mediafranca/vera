import { createServer, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createVeraServer } from '../src/server.ts';

const listen = (server: Server): Promise<number> => new Promise((resolve, reject) => {
  server.once('error', reject); server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    if (address === null || typeof address === 'string') reject(new Error('sin puerto'));
    else resolve(address.port);
  });
});
const close = (server: Server): Promise<void> => new Promise((resolve) => server.close(() => resolve()));

describe('descubrimiento OAuth público', () => {
  let server: Server; let port: number;
  before(async () => {
    const vera = createVeraServer({ databasePath: ':memory:', owner: { id: 'participant:herbert', name: 'Herbert' },
      publicSite: { title: 'Vera', canonicalDomain: 'https://vera.example' }, reachableAt: 'https://privada.example',
      googleConnectedAppsVerificationTokens: ['google-desafio-1', 'google-desafio-2'] });
    server = createServer((request, response) => vera.handlePublic(request, response));
    server.once('close', () => vera.close()); port = await listen(server);
  });
  after(async () => close(server));

  it('publica metadatos, registra Gemini y exige PKCE antes del consentimiento', async () => {
    const metadata = await fetch(`http://127.0.0.1:${port}/.well-known/oauth-authorization-server`).then((one) => one.json());
    assert.equal(metadata.issuer, 'https://vera.example');
    assert.equal(metadata.registration_endpoint, 'https://vera.example/oauth/register');
    assert.deepEqual(metadata.code_challenge_methods_supported, ['S256']);
    const registered = await fetch(`http://127.0.0.1:${port}/oauth/register`, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Gemini',
        redirect_uris: ['https://oauth-redirect.googleusercontent.com/r/vera'], token_endpoint_auth_method: 'none' }) });
    assert.equal(registered.status, 201);
    const client = await registered.json();
    const authorize = new URL(`http://127.0.0.1:${port}/oauth/authorize`);
    authorize.search = new URLSearchParams({ client_id: client.client_id, redirect_uri: client.redirect_uris[0],
      response_type: 'code', state: 'abc', scope: 'read', code_challenge_method: 'S256',
      code_challenge: 'a'.repeat(43) }).toString();
    const begun = await fetch(authorize, { redirect: 'manual' });
    assert.equal(begun.status, 302);
    assert.match(begun.headers.get('location') ?? '', /^https:\/\/privada\.example\/oauth\/consent\?id=oauth-request%3A/);
  });

  it('declara el recurso MCP y su servidor de autorización', async () => {
    const resource = await fetch(`http://127.0.0.1:${port}/.well-known/oauth-protected-resource/mcp`).then((one) => one.json());
    assert.equal(resource.resource, 'https://vera.example/mcp');
    assert.deepEqual(resource.authorization_servers, ['https://vera.example']);
  });

  it('publica sin redirección los desafíos de dominio para Google Connected Apps', async () => {
    const response = await fetch(`http://127.0.0.1:${port}/.well-known/google-connected-apps`);
    assert.equal(response.status, 200);
    assert.equal(response.redirected, false);
    assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
    assert.deepEqual(await response.json(), {
      verification_tokens: ['google-desafio-1', 'google-desafio-2'],
    });
  });
});

describe('verificación de Google no configurada', () => {
  it('no inventa una prueba de autoridad sobre el dominio', async () => {
    const vera = createVeraServer({ databasePath: ':memory:', owner: { id: 'participant:herbert', name: 'Herbert' },
      publicSite: { title: 'Vera', canonicalDomain: 'https://vera.example' } });
    const server = createServer((request, response) => vera.handlePublic(request, response));
    const port = await listen(server);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/.well-known/google-connected-apps`);
      assert.equal(response.status, 404);
    } finally {
      await close(server); vera.close();
    }
  });
});
