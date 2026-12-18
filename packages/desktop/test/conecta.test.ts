import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

import { DesktopConecta, type ConectaState, type SecureConectaStore } from '../src/conecta.ts';

class MemoryStore implements SecureConectaStore {
  state: ConectaState | null = null;
  private readonly secure: boolean;
  constructor(secure = true) { this.secure = secure; }
  available(): boolean { return this.secure; }
  read(): ConectaState | null { return this.state === null ? null : structuredClone(this.state); }
  write(state: ConectaState): void { this.state = structuredClone(state); }
  clear(): void { this.state = null; }
}

class FakeSocket extends EventTarget {
  sent: string[] = [];
  readonly url: string;
  constructor(url: string) { super(); this.url = url; }
  send(value: string): void { this.sent.push(value); }
  close(): void { this.dispatchEvent(new Event('close')); }
}

const originalFetch = globalThis.fetch;
const originalWebSocket = globalThis.WebSocket;

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.WebSocket = originalWebSocket;
});

describe('Vera Conecta dentro de Desktop', () => {
  it('rechaza activar si el sistema no ofrece custodia segura real', async () => {
    const conecta = new DesktopConecta(new MemoryStore(false), 'http://127.0.0.1:4173');
    await assert.rejects(() => conecta.pair('https://conecta.example'), /almacén seguro/);
    assert.equal(conecta.status().status, 'bloqueado');
  });

  it('empareja, guarda el secreto fuera del corpus y abre un enlace saliente', async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      return url.endsWith('/pairings')
        ? Response.json({ codigo: 'una-vez' }, { status: 201 })
        : Response.json({ id_publico: 'instalacion-1', secreto_de_enlace: 'secreto' }, { status: 201 });
    }) as typeof fetch;
    let socket = null as FakeSocket | null;
    globalThis.WebSocket = class {
      constructor(url: string | URL) {
        socket = new FakeSocket(String(url));
        return socket as unknown as WebSocket;
      }
    } as unknown as typeof WebSocket;

    const store = new MemoryStore();
    const conecta = new DesktopConecta(store, 'http://127.0.0.1:4173');
    const paired = await conecta.pair('https://conecta.example');

    assert.equal(paired.installationId, 'instalacion-1');
    assert.equal(store.state?.linkSecret, 'secreto');
    assert.deepEqual(calls, [
      'https://conecta.example/pairings',
      'https://conecta.example/pairings/una-vez/claim',
    ]);
    assert.match(socket?.url ?? '', /^wss:\/\/conecta\.example\/v\/instalacion-1\/link\?/);
    assert.doesNotMatch(JSON.stringify(conecta.status()), /secreto/);
    conecta.stop();
  });

  it('olvidar detiene el enlace y elimina el material cifrado', () => {
    const store = new MemoryStore();
    store.state = {
      relayUrl: 'https://conecta.example', installationId: 'i', linkSecret: 's', credentials: {},
    };
    globalThis.WebSocket = class {
      constructor(url: string | URL) { return new FakeSocket(String(url)) as unknown as WebSocket; }
    } as unknown as typeof WebSocket;
    const conecta = new DesktopConecta(store, 'http://127.0.0.1:4173');
    conecta.start();
    conecta.forget();
    assert.equal(store.state, null);
    assert.equal(conecta.status().status, 'desactivado');
  });

  it('autoriza, lista y revoca una IA sin exponer el secreto de enlace a la web', async () => {
    const store = new MemoryStore();
    store.state = {
      relayUrl: 'https://conecta.example', installationId: 'instalacion-1', linkSecret: 'secreto-enlace', credentials: {},
    };
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.endsWith('/clients') && init?.method === 'POST') {
        return Response.json({ principal_id: 'principal-1' }, { status: 201 });
      }
      if (url.endsWith('/principal-1/claim')) {
        return Response.json({
          secreto_de_cliente: 'bearer-remoto', alcances: ['read', 'write'], expira_en: '2027-01-03T00:00:00.000Z',
        }, { status: 201 });
      }
      if (url.endsWith('/clients') && init?.method === undefined) {
        return Response.json({ clientes: [{
          principal_id: 'principal-1', etiqueta_de_aplicacion: 'Claude', estado: 'autorizado',
          alcances: ['read', 'write'], expira_en: '2027-01-03T00:00:00.000Z',
        }] });
      }
      return Response.json({ ok: true });
    }) as typeof fetch;

    const conecta = new DesktopConecta(store, 'http://127.0.0.1:4173');
    const invitation = await conecta.authorizeClient('Claude', ['read', 'write']);
    assert.deepEqual(invitation, {
      principalId: 'principal-1', label: 'Claude',
      mcpUrl: 'https://conecta.example/v/instalacion-1/mcp', token: 'bearer-remoto',
      scopes: ['read', 'write'], expiresAt: '2027-01-03T00:00:00.000Z',
    });
    assert.match(String(calls[0]?.init?.body), /"prueba_de_secreto":"secreto-enlace"/);
    assert.doesNotMatch(JSON.stringify(invitation), /secreto-enlace/);

    const clients = await conecta.clients();
    assert.equal(clients[0]?.label, 'Claude');
    assert.equal((calls[2]?.init?.headers as Record<string, string>).authorization, 'Bearer secreto-enlace');

    await conecta.revokeClient('principal-1');
    assert.match(String(calls[3]?.init?.body), /"prueba_de_secreto":"secreto-enlace"/);
  });

  it('abre una solicitud OAuth y registra la decisión usando sólo la custodia de Desktop', async () => {
    const store = new MemoryStore();
    store.state = {
      relayUrl: 'https://conecta.example', installationId: 'instalacion-1',
      linkSecret: 'secreto-enlace', credentials: {},
    };
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      if (init?.method === 'POST') return Response.json({ estado: 'aprobada' });
      return Response.json({
        request_id: 'solicitud-1', etiqueta_de_aplicacion: 'ChatGPT',
        alcances: ['read', 'write'], expira_en: '2027-01-03T00:00:00.000Z',
      });
    }) as typeof fetch;

    const conecta = new DesktopConecta(store, 'http://127.0.0.1:4173');
    assert.deepEqual(await conecta.oauthRequest('solicitud-1'), {
      requestId: 'solicitud-1', label: 'ChatGPT', scopes: ['read', 'write'],
      expiresAt: '2027-01-03T00:00:00.000Z',
    });
    assert.equal((calls[0]?.init?.headers as Record<string, string>).authorization, 'Bearer secreto-enlace');

    await conecta.decideOAuth('solicitud-1', 'aprobar');
    assert.match(String(calls[1]?.init?.body), /"decision":"aprobar"/);
    assert.match(String(calls[1]?.init?.body), /"prueba_de_secreto":"secreto-enlace"/);
  });

  it('entrega una captura del relay a la puerta estrecha local', async () => {
    const store = new MemoryStore();
    store.state = {
      relayUrl: 'https://conecta.example', installationId: 'i', linkSecret: 's', credentials: {},
    };
    let socket = null as FakeSocket | null;
    globalThis.WebSocket = class {
      constructor(url: string | URL) {
        socket = new FakeSocket(String(url));
        return socket as unknown as WebSocket;
      }
    } as unknown as typeof WebSocket;
    const calls: Array<{ url: string; authorization: string; body: string }> = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/mcp/connections')) {
        assert.match(String(init?.body), /"deal":"capturar"/);
        return Response.json({ secret: 'capture-secret', client: 'conecta-clip' }, { status: 201 });
      }
      calls.push({
        url,
        authorization: String((init?.headers as Record<string, string>)?.authorization),
        body: String(init?.body),
      });
      return Response.json({ status: 'accepted', page: 'page:day', block: 'block:capture' }, { status: 202 });
    }) as typeof fetch;

    const conecta = new DesktopConecta(store, 'http://127.0.0.1:4173');
    conecta.start();
    socket?.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
      tipo: 'captura', request_id: 'r1', principal_id: 'clip-a',
      identificador_de_idempotencia: 'capture-a',
      cuerpo: JSON.stringify({ idempotencyKey: 'capture-a', content: 'Texto' }),
    }) }));
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.deepEqual(calls, [{
      url: 'http://127.0.0.1:4173/captures',
      authorization: 'Bearer capture-secret',
      body: JSON.stringify({ idempotencyKey: 'capture-a', content: 'Texto' }),
    }]);
    assert.equal(JSON.parse(socket?.sent.at(-1) ?? '{}').tipo, 'captura_aceptada');
    conecta.stop();
  });
});
