import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { openStore, saveParticipant } from '@vera/store';
import {
  addHumanContactPoint,
  beginHumanContactVerification,
  humanIdentityProfile,
  renameRegisteredDevice,
  revokeHumanContactPoint,
  revokeHumanSession,
  revokeRegisteredDevice,
  verifyHumanContactPoint,
} from '../src/human-identity-profile.ts';
import { issueCredential } from '../src/credentials.ts';
import { expireHumanSessions } from '../src/human-auth.ts';

describe('perfil privado de identidad humana', () => {
  it('envuelve la identidad, acceso y agentes existentes sin reemplazarlos', () => {
    const store = openStore({ path: ':memory:' });
    saveParticipant(store, { id: 'participant:herbert', name: 'Herbert', kind: 'human' });
    saveParticipant(store, { id: 'participant:cotito', name: 'Cotito', kind: 'agent' });
    store.db.prepare(`INSERT INTO agent_principals
      (agent_id,human_id,established_by,established_at,status) VALUES (?,?,?,?, 'active')`)
      .run('participant:cotito', 'participant:herbert', 'participant:herbert', 1);
    issueCredential(store, {
      participant: 'participant:cotito', scopes: ['read', 'write', 'discard'],
      label: 'Cotito', issuedBy: 'participant:herbert',
    });
    store.db.prepare(`INSERT INTO human_authenticators
      (credential_id,participant_id,public_key,counter,transports,device_type,backed_up,label,registered_at,status)
      VALUES (?, ?, X'01', 0, 'internal', 'singleDevice', 0, 'Alexei', 1, 'active')`)
      .run('credential:alexei', 'participant:herbert');
    store.db.prepare(`INSERT INTO human_sessions
      (id,participant_id,authenticator_id,proof_digest,status,began_at,expires_at,last_seen_at)
      VALUES (?,?,?,?,'active',?,?,?)`)
      .run('session:1', 'participant:herbert', 'credential:alexei', 'digest:1', 1, Date.now() + 60_000, 1);
    store.db.prepare(`INSERT INTO pages (id,graph_id,title,title_key,visibility,created_at)
      VALUES ('page:herbert','graph:1','Herbert Spencer','herbert spencer','private',1)`).run();
    store.db.prepare(`INSERT INTO property_assignments (id,graph_id,page_id,key,value)
      VALUES ('prop:herbert:type','graph:1','page:herbert','tipo','Persona'),
             ('prop:herbert:participant','graph:1','page:herbert','identidad participante','participant:herbert')`).run();

    const profile = humanIdentityProfile(store, 'participant:herbert', 'credential:alexei', 'session:1');
    assert.equal(profile.participant.id, 'participant:herbert');
    assert.equal(profile.veraIdentifier, null);
    assert.deepEqual(profile.authenticators, { active: 1, revoked: 0 });
    assert.equal(profile.activeSessions, 1);
    assert.deepEqual(profile.sessions.map((one) => ({ id: one.id, deviceLabel: one.deviceLabel,
      current: one.current })), [{ id: 'session:1', deviceLabel: 'Alexei', current: true }]);
    assert.deepEqual(profile.devices.map((one) => ({ label: one.label, current: one.current,
      activeSessions: one.activeSessions })), [{ label: 'Alexei', current: true, activeSessions: 1 }]);
    assert.deepEqual(profile.semanticPeople.map((one) => ({ ...one })),
      [{ id: 'page:herbert', title: 'Herbert Spencer' }]);
    assert.deepEqual(profile.semanticCandidates.map((one) => ({ ...one })),
      [{ id: 'page:herbert', title: 'Herbert Spencer' }]);
    assert.deepEqual(profile.agents.map((one) => ({
      id: one.id,
      scopes: one.scopes,
      credentials: one.credentials.map((credential) => ({
        label: credential.label,
        status: credential.status,
        scopes: credential.scopes,
      })),
    })), [{
      id: 'participant:cotito',
      scopes: ['read', 'write', 'discard'],
      credentials: [{ label: 'Cotito', status: 'active', scopes: ['discard', 'read', 'write'] }],
    }]);
    assert.deepEqual(profile.recoveryPackages, []);
    assert.deepEqual(profile.portableIdentity, { identity: null, intents: [] });
    assert.deepEqual(profile.pairwiseLinks, []);
    assert.equal(profile.recoveryCoordinator, null);
    assert.deepEqual(profile.portableRecoveryEvents, []);
    assert.equal(profile.transition, 'existing_identity_preserved');
    store.close();
  });

  it('cierra una sola sesión del mismo perfil sin revocar el dispositivo', () => {
    const store = openStore({ path: ':memory:' });
    saveParticipant(store, { id: 'participant:herbert', name: 'Herbert', kind: 'human' });
    saveParticipant(store, { id: 'participant:otra', name: 'Otra', kind: 'human' });
    store.db.prepare(`INSERT INTO human_sessions
      (id,participant_id,authenticator_id,proof_digest,status,began_at,expires_at,last_seen_at)
      VALUES ('session:own','participant:herbert',NULL,'digest:own','active',1,?,2),
             ('session:other','participant:otra',NULL,'digest:other','active',1,?,2)`)
      .run(Date.now() + 60_000, Date.now() + 60_000);
    assert.equal(revokeHumanSession(store, 'participant:herbert', 'session:other'), false);
    assert.equal(revokeHumanSession(store, 'participant:herbert', 'session:own'), true);
    assert.equal(revokeHumanSession(store, 'participant:herbert', 'session:own'), false);
    assert.equal((store.db.prepare(`SELECT status FROM human_sessions WHERE id='session:own'`)
      .get() as { status: string }).status, 'revoked');
    assert.equal((store.db.prepare(`SELECT status FROM human_sessions WHERE id='session:other'`)
      .get() as { status: string }).status, 'active');
    store.close();
  });

  it('materializa la caducidad de una sesión en vez de esconderla sólo por fecha', () => {
    const store = openStore({ path: ':memory:' });
    saveParticipant(store, { id: 'participant:herbert', name: 'Herbert', kind: 'human' });
    store.db.prepare(`INSERT INTO human_sessions
      (id,participant_id,authenticator_id,proof_digest,status,began_at,expires_at,last_seen_at)
      VALUES ('session:expired','participant:herbert',NULL,'digest:expired','active',1,2,1)`).run();
    assert.equal(expireHumanSessions(store, 3), 1);
    assert.deepEqual({ ...(store.db.prepare(`SELECT status,revoked_at FROM human_sessions WHERE id='session:expired'`)
      .get() as { status: string; revoked_at: number }) }, { status: 'expired', revoked_at: 3 });
    assert.equal(expireHumanSessions(store, 4), 0);
    store.close();
  });

  it('nombra y revoca un dispositivo junto con sus sesiones sin permitir quitar el último', () => {
    const store = openStore({ path: ':memory:' });
    saveParticipant(store, { id: 'participant:herbert', name: 'Herbert', kind: 'human' });
    for (const [credential, label] of [
      ['credential:alexei', 'Alexei'], ['credential:phone', 'Teléfono'],
    ] as Array<[string, string]>) {
      store.db.prepare(`INSERT INTO human_authenticators
        (credential_id,participant_id,public_key,counter,transports,device_type,backed_up,label,registered_at,status)
        VALUES (?, ?, X'01', 0, 'internal', 'singleDevice', 0, ?, 1, 'active')`)
        .run(credential, 'participant:herbert', label);
    }
    store.db.prepare(`INSERT INTO human_sessions
      (id,participant_id,authenticator_id,proof_digest,status,began_at,expires_at,last_seen_at)
      VALUES ('session:phone','participant:herbert','credential:phone','digest:phone','active',1,?,1)`)
      .run(Date.now() + 60_000);
    assert.equal(renameRegisteredDevice(store, 'participant:herbert', 'credential:phone', ' Mi Pixel '), true);
    assert.equal(humanIdentityProfile(store, 'participant:herbert').devices[1]?.label, 'Mi Pixel');
    assert.deepEqual(revokeRegisteredDevice(store, 'participant:herbert', 'credential:phone'), { revokedSessions: 1 });
    assert.throws(() => revokeRegisteredDevice(store, 'participant:herbert', 'credential:alexei'), /último/);
    assert.throws(() => renameRegisteredDevice(store, 'participant:herbert', 'credential:alexei', ' '), /nombre breve/);
    store.close();
  });

  it('no confunde una Persona descrita con una cuenta ni enlaza por nombre o correo', () => {
    const store = openStore({ path: ':memory:' });
    saveParticipant(store, { id: 'participant:herbert', name: 'Herbert', kind: 'human' });
    saveParticipant(store, { id: 'participant:otra', name: 'Otra', kind: 'human' });
    store.db.prepare(`INSERT INTO pages (id,graph_id,title,title_key,visibility,created_at)
      VALUES ('page:otra','graph:1','Herbert','herbert','private',1),
             ('page:agente','graph:1','Agente Herbert','agente herbert','private',1),
             ('page:ajena','graph:1','Otra persona','otra persona','private',1)`).run();
    store.db.prepare(`INSERT INTO property_assignments (id,graph_id,page_id,key,value) VALUES
      ('prop:otra:type','graph:1','page:otra','tipo','Persona'),
      ('prop:otra:email','graph:1','page:otra','email','herbert@example.cl'),
      ('prop:agente:type','graph:1','page:agente','tipo','agente'),
      ('prop:agente:participant','graph:1','page:agente','identidad participante','participant:herbert'),
      ('prop:ajena:type','graph:1','page:ajena','tipo','Persona'),
      ('prop:ajena:participant','graph:1','page:ajena','identidad participante','participant:otra')`).run();
    assert.deepEqual(humanIdentityProfile(store, 'participant:herbert').semanticPeople, []);
    assert.deepEqual(humanIdentityProfile(store, 'participant:herbert').semanticCandidates.map((one) => ({ ...one })),
      [{ id: 'page:otra', title: 'Herbert' }]);
    store.close();
  });

  it('mantiene el correo pendiente y privado hasta que exista verificación', () => {
    const store = openStore({ path: ':memory:' });
    saveParticipant(store, { id: 'participant:herbert', name: 'Herbert', kind: 'human' });
    saveParticipant(store, { id: 'participant:otra', name: 'Otra persona', kind: 'human' });

    const contact = addHumanContactPoint(store, 'participant:herbert', ' Herbert@Example.cl ',
      ['contact', 'recovery']);
    assert.equal(contact.status, 'pending');
    assert.deepEqual(contact.purposes, ['contact', 'recovery']);
    assert.equal(humanIdentityProfile(store, 'participant:otra').contacts.length, 0);
    assert.throws(() => addHumanContactPoint(store, 'participant:herbert', 'herbert@example.cl', ['contact']),
      /ya pertenece/);
    assert.throws(() => addHumanContactPoint(store, 'participant:herbert', 'otro@example.cl', []),
      /propósitos de contacto no son válidos/);
    assert.equal(revokeHumanContactPoint(store, 'participant:otra', contact.id), false);
    assert.equal(revokeHumanContactPoint(store, 'participant:herbert', contact.id), true);
    assert.equal(humanIdentityProfile(store, 'participant:herbert').contacts.length, 0);
    store.close();
  });

  it('verifica el control del correo sólo con el código entregado y limita intentos', () => {
    const store = openStore({ path: ':memory:' });
    saveParticipant(store, { id: 'participant:herbert', name: 'Herbert', kind: 'human' });
    const contact = addHumanContactPoint(store, 'participant:herbert', 'herbert@example.cl', ['recovery']);
    const first = beginHumanContactVerification(store, 'participant:herbert', contact.id, 100);
    assert.equal(first.value, 'herbert@example.cl');
    assert.equal(first.code.length, 8);
    const wrong = `${first.code[0] === '0' ? '1' : '0'}${first.code.slice(1)}`;
    assert.throws(() => verifyHumanContactPoint(store, 'participant:herbert', contact.id, wrong, 101),
      /no coincide/);
    const second = beginHumanContactVerification(store, 'participant:herbert', contact.id, 200);
    assert.notEqual(second.id, first.id);
    assert.equal((store.db.prepare(`SELECT status FROM participant_contact_verifications WHERE id=?`)
      .get(first.id) as { status: string }).status, 'expired');
    const verified = verifyHumanContactPoint(store, 'participant:herbert', contact.id, second.code, 202);
    assert.equal(verified.status, 'verified');
    assert.equal(verified.verifiedAt, 202);
    assert.throws(() => beginHumanContactVerification(store, 'participant:herbert', contact.id, 203),
      /ya está verificado/);
    const limited = addHumanContactPoint(store, 'participant:herbert', 'otro@example.cl', ['contact']);
    const challenge = beginHumanContactVerification(store, 'participant:herbert', limited.id, 300);
    const otherWrong = `${challenge.code[0] === '0' ? '1' : '0'}${challenge.code.slice(1)}`;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      assert.throws(() => verifyHumanContactPoint(
        store, 'participant:herbert', limited.id, otherWrong, 301 + attempt,
      ), attempt === 4 ? /solicita una verificación nueva/ : /no coincide/);
    }
    assert.throws(() => verifyHumanContactPoint(store, 'participant:herbert', limited.id, challenge.code, 306),
      /no hay una verificación pendiente/);
    store.close();
  });

  it('separa concesiones recibidas de credenciales emitidas sin volverlas identidad', () => {
    const store = openStore({ path: ':memory:' });
    saveParticipant(store, { id: 'participant:herbert', name: 'Herbert', kind: 'human' });
    saveParticipant(store, { id: 'participant:paul', name: 'Paul', kind: 'human' });
    saveParticipant(store, { id: 'participant:cotito', name: 'Cotito', kind: 'agent' });
    store.db.prepare(`INSERT INTO instances
      (id,federation_id,graph_id,owner_id,library_name,profile)
      VALUES ('instance:one','vera:one','graph:1','participant:paul','Vera de Paul','collective')`).run();
    store.db.prepare(`INSERT INTO shared_spaces
      (id,graph_id,owner_id,name,slug,selector_key,selector_value,criterion_combination,audience,status,created_at)
      VALUES ('space:one','graph:1','participant:paul','Taller compartido','taller','tipo','Nota','any','restricted','active',1)`).run();
    store.db.prepare(`INSERT INTO access_grants
      (id,space_id,participant_id,permissions,status,granted_by,granted_at)
      VALUES ('grant:space','space:one','participant:herbert','read,write','active','participant:paul',2)`).run();
    store.db.prepare(`INSERT INTO instance_governance_grants
      (id,instance_id,participant_id,role,status,granted_by,granted_at)
      VALUES ('grant:role','instance:one','participant:herbert','editor','active','participant:paul',3)`).run();
    store.db.prepare(`INSERT INTO agent_principals
      (agent_id,human_id,established_by,established_at,status)
      VALUES ('participant:cotito','participant:herbert','participant:herbert',1,'active')`).run();
    const issued = issueCredential(store, {
      participant: 'participant:cotito', scopes: ['read', 'write'], label: 'Cotito local',
      issuedBy: 'participant:herbert', expiresAt: 1,
    });

    const grants = humanIdentityProfile(store, 'participant:herbert').grants;
    assert.deepEqual(grants.incoming.map((grant) => ({
      id: grant.id, kind: grant.kind, title: grant.title, counterpart: grant.counterpart,
      permissions: grant.permissions, status: grant.status,
    })), [
      { id: 'grant:role', kind: 'instance_role', title: 'Vera de Paul',
        counterpart: { id: 'participant:paul', name: 'Paul' }, permissions: ['editor'], status: 'active' },
      { id: 'grant:space', kind: 'space_access', title: 'Taller compartido',
        counterpart: { id: 'participant:paul', name: 'Paul' }, permissions: ['read', 'write'], status: 'active' },
    ]);
    assert.deepEqual(grants.outgoing.map((grant) => ({
      id: grant.id, direction: grant.direction, counterpart: grant.counterpart,
      permissions: grant.permissions, status: grant.status,
    })), [{
      id: issued.credential.id,
      direction: 'outbound',
      counterpart: { id: 'participant:cotito', name: 'Cotito' },
      permissions: ['read', 'write'],
      status: 'expired',
    }]);
    store.close();
  });
});
