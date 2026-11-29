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

    const profile = humanIdentityProfile(store, 'participant:herbert');
    assert.equal(profile.participant.id, 'participant:herbert');
    assert.deepEqual(profile.authenticators, { active: 1, revoked: 0 });
    assert.equal(profile.activeSessions, 1);
    assert.deepEqual(profile.agents.map((one) => one.id), ['participant:cotito']);
    assert.equal(profile.transition, 'existing_identity_preserved');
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
