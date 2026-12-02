import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { issueSession } from '../src/human-auth.ts';
import { addHumanContactPoint } from '../src/human-identity-profile.ts';
import { listen } from '../src/server.ts';

const PORT = 4401;
const OWNER = 'participant:herbert';
let running: ReturnType<typeof listen>;
let base: string;
let delivered: { contact: string; value: string; code: string; expiresAt: number } | null = null;

before(() => {
  running = listen({
    port: PORT,
    databasePath: ':memory:',
    owner: { id: OWNER, name: 'Herbert' },
    contactVerification: {
      deliver: async (message) => { delivered = message; },
    },
  });
  base = `http://127.0.0.1:${PORT}`;
});

after(async () => running.close());

describe('verificación HTTP de contactos', () => {
  it('entrega el código sólo al adaptador y exige una sesión humana para confirmarlo', async () => {
    const contact = addHumanContactPoint(running.vera.store, OWNER, 'herbert@example.cl', ['recovery']);
    const session = issueSession(running.vera.store, OWNER);
    const withoutSession = await fetch(`${base}/human-identity/contacts/${encodeURIComponent(contact.id)}/verification`, {
      method: 'POST',
    });
    assert.equal(withoutSession.status, 401);

    const requested = await fetch(`${base}/human-identity/contacts/${encodeURIComponent(contact.id)}/verification`, {
      method: 'POST', headers: { cookie: `vera_session=${encodeURIComponent(session.secret)}` },
    });
    assert.equal(requested.status, 202);
    const receipt = await requested.json() as Record<string, unknown>;
    assert.deepEqual(Object.keys(receipt), ['expiresAt']);
    assert.equal(delivered?.value, 'herbert@example.cl');
    assert.match(delivered?.code ?? '', /^\d{8}$/);

    const verified = await fetch(`${base}/human-identity/contacts/${encodeURIComponent(contact.id)}/verify`, {
      method: 'POST',
      headers: { cookie: `vera_session=${encodeURIComponent(session.secret)}`, 'content-type': 'application/json' },
      body: JSON.stringify({ code: delivered?.code }),
    });
    assert.equal(verified.status, 200);
    const body = await verified.json() as { contact: { status: string; value: string } };
    assert.equal(body.contact.status, 'verified');
    assert.equal(body.contact.value, 'herbert@example.cl');
  });
});
