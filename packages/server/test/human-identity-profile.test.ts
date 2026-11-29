import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { openStore, saveParticipant } from '@vera/store';
import {
  addHumanContactPoint,
  humanIdentityProfile,
  revokeHumanContactPoint,
} from '../src/human-identity-profile.ts';

describe('perfil privado de identidad humana', () => {
  it('envuelve la identidad, acceso y agentes existentes sin reemplazarlos', () => {
    const store = openStore({ path: ':memory:' });
    saveParticipant(store, { id: 'participant:herbert', name: 'Herbert', kind: 'human' });
    saveParticipant(store, { id: 'participant:cotito', name: 'Cotito', kind: 'agent' });
    store.db.prepare(`INSERT INTO agent_principals
      (agent_id,human_id,established_by,established_at,status) VALUES (?,?,?,?, 'active')`)
      .run('participant:cotito', 'participant:herbert', 'participant:herbert', 1);
    store.db.prepare(`INSERT INTO human_authenticators
      (credential_id,participant_id,public_key,counter,transports,device_type,backed_up,label,registered_at,status)
      VALUES (?, ?, X'01', 0, 'internal', 'singleDevice', 0, 'Alexei', 1, 'active')`)
      .run('credential:alexei', 'participant:herbert');
    store.db.prepare(`INSERT INTO human_sessions
      (id,participant_id,proof_digest,status,began_at,expires_at,last_seen_at)
      VALUES (?,?,?,'active',?,?,?)`)
      .run('session:1', 'participant:herbert', 'digest:1', 1, Date.now() + 60_000, 1);
    store.db.prepare(`INSERT INTO pages (id,graph_id,title,title_key,visibility,created_at)
      VALUES ('page:herbert','graph:1','Herbert Spencer','herbert spencer','private',1)`).run();
    store.db.prepare(`INSERT INTO property_assignments (id,graph_id,page_id,key,value)
      VALUES ('prop:herbert:type','graph:1','page:herbert','tipo','Persona'),
             ('prop:herbert:participant','graph:1','page:herbert','identidad participante','participant:herbert')`).run();

    const profile = humanIdentityProfile(store, 'participant:herbert');
    assert.equal(profile.participant.id, 'participant:herbert');
    assert.deepEqual(profile.authenticators, { active: 1, revoked: 0 });
    assert.equal(profile.activeSessions, 1);
    assert.deepEqual(profile.semanticPeople.map((one) => ({ ...one })),
      [{ id: 'page:herbert', title: 'Herbert Spencer' }]);
    assert.deepEqual(profile.agents.map((one) => one.id), ['participant:cotito']);
    assert.equal(profile.transition, 'existing_identity_preserved');
    store.close();
  });

  it('no confunde una Persona descrita con una cuenta ni enlaza por nombre o correo', () => {
    const store = openStore({ path: ':memory:' });
    saveParticipant(store, { id: 'participant:herbert', name: 'Herbert', kind: 'human' });
    store.db.prepare(`INSERT INTO pages (id,graph_id,title,title_key,visibility,created_at)
      VALUES ('page:otra','graph:1','Herbert','herbert','private',1),
             ('page:agente','graph:1','Agente Herbert','agente herbert','private',1)`).run();
    store.db.prepare(`INSERT INTO property_assignments (id,graph_id,page_id,key,value) VALUES
      ('prop:otra:type','graph:1','page:otra','tipo','Persona'),
      ('prop:otra:email','graph:1','page:otra','email','herbert@example.cl'),
      ('prop:agente:type','graph:1','page:agente','tipo','agente'),
      ('prop:agente:participant','graph:1','page:agente','identidad participante','participant:herbert')`).run();
    assert.deepEqual(humanIdentityProfile(store, 'participant:herbert').semanticPeople, []);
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
});
