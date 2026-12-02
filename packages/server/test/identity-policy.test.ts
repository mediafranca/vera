import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { listen } from '../src/server.ts';
import { beginDeviceEnrollment, issueSession } from '../src/human-auth.ts';
import { addHumanContactPoint, beginHumanContactVerification } from '../src/human-identity-profile.ts';
import { adoptPortableHumanRoot, createPortableHumanRootPackage } from '../src/portable-human-identity.ts';

const PORT = 4403;
const OWNER = 'participant:herbert';
let running: ReturnType<typeof listen>;
let base: string;

before(() => {
  running = listen({ port: PORT, databasePath: ':memory:', owner: { id: OWNER, name: 'Herbert' } });
  base = `http://127.0.0.1:${PORT}`;
});

after(async () => running.close());

describe('política temporal gobernada por cada Vera', () => {
  it('nace habitable y puede cambiarse desde Esta biblioteca', async () => {
    const initial = await fetch(`${base}/instance-profile`).then((response) => response.json()) as any;
    assert.equal(initial.identityPolicy.enrollmentLifetimeMs, 24 * 60 * 60 * 1000);
    assert.equal(initial.identityPolicy.contactVerificationLifetimeMs, 24 * 60 * 60 * 1000);

    const policy = {
      enrollmentLifetimeMs: 12 * 60 * 60 * 1000,
      contactVerificationLifetimeMs: 3 * 24 * 60 * 60 * 1000,
      portableIntentLifetimeMs: 7 * 24 * 60 * 60 * 1000,
      sessionLifetimeMs: 90 * 24 * 60 * 60 * 1000,
      invitationLifetimeMs: 30 * 24 * 60 * 60 * 1000,
    };
    const changed = await fetch(`${base}/instance-profile/identity-policy`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(policy),
    });
    const body = await changed.json() as any;
    assert.equal(changed.status, 200, JSON.stringify(body));
    assert.deepEqual(body.identityPolicy, policy);
  });

  it('aplica la política a matrícula, contacto, raíz portable y sesión', () => {
    const store = running.vera.store;
    const beforeEnrollment = Date.now();
    const enrollment = beginDeviceEnrollment(store, OWNER);
    assert.ok(enrollment.expiresAt >= beforeEnrollment + 12 * 60 * 60 * 1000);
    assert.ok(enrollment.expiresAt < beforeEnrollment + 12 * 60 * 60 * 1000 + 1_000);

    const contact = addHumanContactPoint(store, OWNER, 'herbert@example.cl', ['recovery']);
    const verification = beginHumanContactVerification(store, OWNER, contact.id, 100);
    assert.equal(verification.expiresAt, 100 + 3 * 24 * 60 * 60 * 1000);

    store.db.prepare(`INSERT INTO human_authenticators
      (credential_id,participant_id,public_key,counter,transports,device_type,backed_up,label,registered_at,status)
      VALUES ('credential:policy',?,X'01',0,'internal','singleDevice',0,'Computador',1,'active')`).run(OWNER);
    const portable = adoptPortableHumanRoot(store, createPortableHumanRootPackage(1), 200);
    assert.equal(portable.intent?.expiresAt, 200 + 7 * 24 * 60 * 60 * 1000);

    const beforeSession = Date.now();
    const session = issueSession(store, OWNER, 'credential:policy');
    assert.ok(session.expiresAt >= beforeSession + 90 * 24 * 60 * 60 * 1000);
    assert.ok(session.expiresAt < beforeSession + 90 * 24 * 60 * 60 * 1000 + 1_000);
  });

  it('rechaza duraciones accidentales o ilimitadas', async () => {
    const response = await fetch(`${base}/instance-profile/identity-policy`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enrollmentLifetimeMs: 1 }),
    });
    assert.equal(response.status, 400);
    assert.match(String((await response.json() as any).error), /intervalo/);
  });
});
