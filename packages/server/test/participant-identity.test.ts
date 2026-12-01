import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { listen } from '../src/server.ts';
import {
  canonicalParticipant,
  reconcileParticipants,
} from '../src/participant-identities.ts';
import { issueSession } from '../src/human-auth.ts';
import { digestOf } from '../src/credentials.ts';
import { adoptPortableHumanRoot, createPortableHumanRootPackage } from '../src/portable-human-identity.ts';

const PORT = 4321;
const OWNER = 'participant:herbert';
let running: ReturnType<typeof listen>;
let base: string;

before(() => {
  running = listen({
    port: PORT,
    databasePath: ':memory:',
    owner: { id: OWNER, name: 'Herbert' },
    webRoot: new URL('../../web/dist', import.meta.url).pathname,
  });
  base = `http://localhost:${PORT}`;
});
after(async () => running.close());

async function call(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, json: await response.json() as Record<string, any> };
}

describe('identidad estable de participantes', () => {
  it('declara la persona antes del acceso y el canje no crea otra identidad', async () => {
    const declared = await call('/participants', 'POST', { name: 'Arturo Chicano', kind: 'human' });
    assert.equal(declared.status, 201, JSON.stringify(declared.json));
    const participant = declared.json['participant'].id as string;

    const made = await call('/shared-spaces', 'POST', {
      name: 'Postgrado', slug: 'postgrado', selectorKey: 'espacio', selectorValue: 'postgrado',
    });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const before = Number((running.vera.store.db.prepare('SELECT count(*) AS n FROM participants')
      .get() as { n: number }).n);
    const invitation = await call('/shared-spaces/postgrado/invitations', 'POST', {
      participant,
      permissions: ['read'],
    });
    assert.equal(invitation.status, 201, JSON.stringify(invitation.json));
    const redeemed = await call(`/invitations/${encodeURIComponent(invitation.json['id'])}/redeem`,
      'POST', { secret: invitation.json['secret'] });
    assert.equal(redeemed.status, 201, JSON.stringify(redeemed.json));
    assert.equal(redeemed.json['participant'], participant);
    assert.equal(Number((running.vera.store.db.prepare('SELECT count(*) AS n FROM participants')
      .get() as { n: number }).n), before);
  });

  it('rechaza una invitación sin identidad destinataria', async () => {
    const invitation = await call('/shared-spaces/postgrado/invitations', 'POST', {
      permissions: ['read'],
      intendedContact: 'otro-arturo@example.net',
    });
    assert.equal(invitation.status, 400);
    assert.match(String(invitation.json['error']), /persona activa ya declarada/);
  });

  it('reconcilia un duplicado sin borrar su credencial ni su historia', async () => {
    const canonical = await call('/participants', 'POST', { name: 'Arturo Chicano', kind: 'human' });
    const duplicate = await call('/participants', 'POST', { name: 'Arturo Chicano Jiménez', kind: 'human' });
    const canonicalId = canonical.json['participant'].id as string;
    const duplicateId = duplicate.json['participant'].id as string;
    running.vera.store.db.prepare(`INSERT INTO human_authenticators
      (credential_id,participant_id,public_key,counter,transports,device_type,backed_up,registered_at,status)
      VALUES (?,?,X'01',0,'internal','singleDevice',0,?,'active')`)
      .run('credential:historical-arturo', duplicateId, Date.now());

    reconcileParticipants(running.vera.store, OWNER, duplicateId, canonicalId,
      'Dos accesos creados para la misma persona');

    assert.equal(canonicalParticipant(running.vera.store, duplicateId), canonicalId);
    const credential = running.vera.store.db.prepare(`SELECT participant_id,status FROM human_authenticators
      WHERE credential_id='credential:historical-arturo'`).get() as { participant_id: string; status: string };
    assert.equal(credential.participant_id, duplicateId);
    assert.equal(credential.status, 'active');
    assert.equal((running.vera.store.db.prepare('SELECT status FROM participants WHERE id=?')
      .get(duplicateId) as { status: string }).status, 'suspended');
    assert.equal((running.vera.store.db.prepare(`SELECT reason FROM participant_reconciliations
      WHERE duplicate_id=?`).get(duplicateId) as { reason: string }).reason,
    'Dos accesos creados para la misma persona');
  });

  it('resume el padrón canónico y permite renombrar con historia', async () => {
    const declared = await call('/participants', 'POST', { name: 'Nombre provisional', kind: 'human' });
    const participant = declared.json['participant'].id as string;
    const renamed = await call(`/participants/${encodeURIComponent(participant)}`, 'PATCH', { name: 'Nombre definitivo' });
    assert.equal(renamed.status, 200, JSON.stringify(renamed.json));
    const directory = await call('/participants');
    const row = (directory.json['participants'] as any[]).find((one) => one.id === participant);
    assert.equal(row.name, 'Nombre definitivo');
    assert.deepEqual(row.roles, []);
    assert.equal(row.canErase, false, 'la historia del nombre impide borrar la identidad');
    assert.ok(row.retainedBy.includes('historia de nombres'));
  });

  it('renueva el acceso humano sin retirar superficies, permisos ni identidad', async () => {
    const declared = await call('/participants', 'POST', { name: 'Participante con dispositivo perdido', kind: 'human' });
    const participant = declared.json['participant'].id as string;
    for (const slug of ['taller-a', 'taller-b']) {
      const space = await call('/shared-spaces', 'POST', {
        name: slug, slug, selectorKey: 'espacio', selectorValue: slug,
      });
      assert.equal(space.status, 201, JSON.stringify(space.json));
      const invitation = await call(`/shared-spaces/${slug}/invitations`, 'POST', {
        participant, permissions: ['read', 'contribute'],
      });
      const redeemed = await call(`/invitations/${encodeURIComponent(invitation.json['id'])}/redeem`,
        'POST', { secret: invitation.json['secret'] });
      assert.equal(redeemed.status, 201, JSON.stringify(redeemed.json));
    }
    running.vera.store.db.prepare(`INSERT INTO human_authenticators
      (credential_id,participant_id,public_key,counter,transports,device_type,backed_up,registered_at,status)
      VALUES (?,?,X'01',0,'internal','singleDevice',0,?,'active')`)
      .run('credential:lost-device', participant, Date.now());

    const beforeGrants = Number((running.vera.store.db.prepare(`SELECT count(*) AS n FROM access_grants
      WHERE participant_id=? AND status='active'`).get(participant) as { n: number }).n);
    const renewed = await call(`/participants/${encodeURIComponent(participant)}/replace-access`, 'POST');
    assert.equal(renewed.status, 201, JSON.stringify(renewed.json));
    assert.match(String(renewed.json['url']), /\/enroll-device\/enrollment%3A/);
    assert.equal(renewed.json['revokedAuthenticators'], 1);
    assert.ok(Number(renewed.json['revokedSessions']) >= 2);
    assert.equal((running.vera.store.db.prepare(`SELECT status FROM human_authenticators
      WHERE credential_id='credential:lost-device'`).get() as { status: string }).status, 'revoked');
    assert.equal(Number((running.vera.store.db.prepare(`SELECT count(*) AS n FROM access_grants
      WHERE participant_id=? AND status='active'`).get(participant) as { n: number }).n), beforeGrants);
    assert.equal((running.vera.store.db.prepare(`SELECT status FROM memberships
      WHERE participant_id=?`).get(participant) as { status: string }).status, 'active');
    assert.equal((running.vera.store.db.prepare(`SELECT status FROM participants
      WHERE id=?`).get(participant) as { status: string }).status, 'active');
    assert.equal(Number((running.vera.store.db.prepare(`SELECT count(*) AS n FROM authenticator_enrollments
      WHERE participant_id=? AND status='pending'`).get(participant) as { n: number }).n), 1);
  });

  it('mantiene todos los agentes personales bajo la autoridad de la persona dueña', async () => {
    const human = await call('/participants', 'POST', { name: 'Profesora guía', kind: 'human' });
    const refused = await call('/participants', 'POST', {
      name: 'Bibliotecario de tesis',
      kind: 'agent',
      principal: human.json['participant'].id,
    });
    assert.equal(refused.status, 403, JSON.stringify(refused.json));
    const agent = await call('/participants', 'POST', {
      name: 'Bibliotecario de tesis',
      kind: 'agent',
    });
    assert.equal(agent.status, 201, JSON.stringify(agent.json));
    assert.deepEqual(agent.json['participant'].principal, {
      id: OWNER,
      name: 'Herbert',
      status: 'active',
    });
  });

  it('expone el perfil privado del dueño sin exigir correo para conservar acceso', async () => {
    const before = await call('/human-identity');
    assert.equal(before.status, 200, JSON.stringify(before.json));
    assert.equal(before.json['participant'].id, OWNER);
    assert.equal(before.json['transition'], 'existing_identity_preserved');
    assert.deepEqual(before.json['access'], { mode: 'local-owner' });
    assert.ok((before.json['agents'] as any[]).every((one) => typeof one.id === 'string'));

    const added = await call('/human-identity/contacts', 'POST', {
      value: 'herbert@example.net', purposes: ['contact', 'recovery'],
    });
    assert.equal(added.status, 201, JSON.stringify(added.json));
    assert.equal(added.json['contact'].status, 'pending');
    const after = await call('/human-identity');
    assert.deepEqual(after.json['contacts'].map((one: any) => one.value), ['herbert@example.net']);
    const revoked = await call(`/human-identity/contacts/${encodeURIComponent(added.json['contact'].id)}`, 'DELETE');
    assert.equal(revoked.status, 200, JSON.stringify(revoked.json));
    assert.equal((await call('/human-identity')).json['contacts'].length, 0);
  });

  it('crea localmente la matrícula que convierte loopback en sesión humana', async () => {
    const made = await call('/human-auth/local-enrollment', 'POST');
    assert.equal(made.status, 201, JSON.stringify(made.json));
    assert.match(String(made.json['enrollment']), /^enrollment:/);
    assert.match(String(made.json['secret']), /^vera_enroll_/);
    const row = running.vera.store.db.prepare(`SELECT participant_id,authorized_by,status
      FROM authenticator_enrollments WHERE id=?`).get(made.json['enrollment']) as {
      participant_id: string; authorized_by: string; status: string;
    };
    assert.equal(row.participant_id, OWNER);
    assert.equal(row.authorized_by, OWNER);
    assert.equal(row.status, 'pending');

    const current = issueSession(running.vera.store, OWNER);
    const protectedRequest = await fetch(`${base}/human-auth/local-enrollment`, {
      method: 'POST', headers: { cookie: `vera_session=${current.secret}` },
    });
    assert.equal(protectedRequest.status, 409);
    const profile = await fetch(`${base}/human-identity`, {
      headers: { cookie: `vera_session=${current.secret}` },
    }).then((response) => response.json()) as any;
    assert.deepEqual(profile.access, { mode: 'human-session' });
  });

  it('administra dispositivos sólo desde una sesión humana y cierra las sesiones del dispositivo quitado', async () => {
    for (const [credential, label] of [
      ['credential:owner-current', 'Computador'], ['credential:owner-other', 'Teléfono'],
    ] as Array<[string, string]>) {
      running.vera.store.db.prepare(`INSERT INTO human_authenticators
        (credential_id,participant_id,public_key,counter,transports,device_type,backed_up,label,registered_at,status)
        VALUES (?, ?, X'01', 0, 'internal', 'singleDevice', 0, ?, ?, 'active')`)
        .run(credential, OWNER, label, Date.now());
    }
    const current = issueSession(running.vera.store, OWNER, 'credential:owner-current');
    const other = issueSession(running.vera.store, OWNER, 'credential:owner-other');
    const cookie = `vera_session=${current.secret}`;
    const rename = await fetch(`${base}/human-identity/devices/${encodeURIComponent('credential:owner-other')}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ label: 'Mi teléfono' }),
    });
    assert.equal(rename.status, 200, await rename.text());
    const removed = await fetch(`${base}/human-identity/devices/${encodeURIComponent('credential:owner-other')}`, {
      method: 'DELETE', headers: { cookie },
    });
    assert.equal(removed.status, 200, await removed.text());
    assert.equal((running.vera.store.db.prepare(`SELECT status FROM human_sessions WHERE proof_digest=?`)
      .get(digestOf(other.secret)) as { status: string }).status, 'revoked');
    const last = await fetch(`${base}/human-identity/devices/${encodeURIComponent('credential:owner-current')}`, {
      method: 'DELETE', headers: { cookie },
    });
    assert.equal(last.status, 409);

    const second = issueSession(running.vera.store, OWNER, 'credential:owner-current');
    const profile = await fetch(`${base}/human-identity`, { headers: { cookie } });
    const profileText = await profile.text();
    assert.equal(profile.status, 200, profileText);
    const sessions = (JSON.parse(profileText) as { sessions: Array<{ id: string; current: boolean }> }).sessions;
    const currentId = sessions.find((session) => session.current)?.id;
    const secondId = (running.vera.store.db.prepare(`SELECT id FROM human_sessions WHERE proof_digest=?`)
      .get(digestOf(second.secret)) as { id: string }).id;
    assert.ok(currentId);
    const closedOther = await fetch(`${base}/human-identity/sessions/${encodeURIComponent(secondId)}`, {
      method: 'DELETE', headers: { cookie },
    });
    const closedOtherText = await closedOther.text();
    assert.equal(closedOther.status, 200, closedOtherText);
    assert.deepEqual(JSON.parse(closedOtherText), { status: 'revoked', current: false });
    const closedCurrent = await fetch(`${base}/human-identity/sessions/${encodeURIComponent(currentId)}`, {
      method: 'DELETE', headers: { cookie },
    });
    const closedCurrentText = await closedCurrent.text();
    assert.equal(closedCurrent.status, 200, closedCurrentText);
    assert.deepEqual(JSON.parse(closedCurrentText), { status: 'revoked', current: true });
    assert.match(String(closedCurrent.headers.get('set-cookie')), /Max-Age=0/);
  });

  it('aprueba por HTTP una raíz portable pendiente desde un dispositivo activo', async () => {
    const kit = createPortableHumanRootPackage(10);
    const adopted = adoptPortableHumanRoot(running.vera.store, kit);
    assert.equal(adopted.status, 'pending_device_approval');
    const session = issueSession(running.vera.store, OWNER, 'credential:owner-current');
    const approved = await fetch(`${base}/human-identity/portable-intents/${encodeURIComponent(
      adopted.intent!.id,
    )}/approve`, {
      method: 'POST', headers: { cookie: `vera_session=${session.secret}` },
    });
    const body = await approved.json() as any;
    assert.equal(approved.status, 200, JSON.stringify(body));
    assert.equal(body.identity.fingerprint, kit.fingerprint);
    const profile = await fetch(`${base}/human-identity`, {
      headers: { cookie: `vera_session=${session.secret}` },
    }).then((response) => response.json()) as any;
    assert.equal(profile.portableIdentity.identity.fingerprint, kit.fingerprint);
    assert.deepEqual(profile.portableIdentity.intents, []);
  });

  it('borra sólo identidades realmente vacías', async () => {
    const empty = await call('/participants', 'POST', { name: 'Prueba fallida', kind: 'agent' });
    const emptyId = empty.json['participant'].id as string;
    const erased = await call(`/participants/${encodeURIComponent(emptyId)}`, 'DELETE');
    assert.equal(erased.status, 200, JSON.stringify(erased.json));
    assert.equal(running.vera.graph.participant(emptyId), undefined);

    const residue = await call('/participants', 'POST', { name: 'Agente con credencial fallida', kind: 'agent' });
    const residueId = residue.json['participant'].id as string;
    running.vera.store.db.prepare(`INSERT INTO access_tokens
      (id,graph_id,participant_id,secret_digest,scopes,status,label,issued_by,issued_at)
      VALUES (?,?,?,?,?,'active',?,?,?)`)
      .run('token:empty-participant', running.vera.store.graphId, residueId, 'digest-empty', '["read"]',
        'prueba', OWNER, Date.now());
    const erasedResidue = await call(`/participants/${encodeURIComponent(residueId)}`, 'DELETE');
    assert.equal(erasedResidue.status, 200, JSON.stringify(erasedResidue.json));
    assert.equal(running.vera.store.db.prepare(`SELECT 1 FROM access_tokens WHERE id='token:empty-participant'`).get(), undefined);

    const held = await call('/participants', 'POST', { name: 'Agente con exposición', kind: 'agent' });
    const heldId = held.json['participant'].id as string;
    running.vera.store.db.prepare(`INSERT INTO exposures
      (id,graph_id,participant_id,credential_id,client,surface,subject,outcome,volume,delivered_count,at)
      VALUES (?,?,?,NULL,NULL,'prueba','directorio','served',1,1,?)`)
      .run('exposure:held-participant', running.vera.store.graphId, heldId, Date.now());
    const refused = await call(`/participants/${encodeURIComponent(heldId)}`, 'DELETE');
    assert.equal(refused.status, 409);
    assert.match(String(refused.json['error']), /exposiciones/);
  });

  it('fusiona desde la superficie y conserva un solo renglón canónico', async () => {
    const canonical = await call('/participants', 'POST', { name: 'Cristián Mella', kind: 'human' });
    const duplicate = await call('/participants', 'POST', { name: 'Cristian Mella', kind: 'human' });
    const canonicalId = canonical.json['participant'].id as string;
    const duplicateId = duplicate.json['participant'].id as string;
    const merged = await call(`/participants/${encodeURIComponent(duplicateId)}/reconcile`, 'POST', {
      canonical: canonicalId, reason: 'La misma persona fue declarada dos veces',
    });
    assert.equal(merged.status, 200, JSON.stringify(merged.json));
    const directory = await call('/participants');
    const rows = (directory.json['participants'] as any[]).filter((one) =>
      one.id === canonicalId || one.id === duplicateId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, canonicalId);
    assert.equal(rows[0].aliases[0].id, duplicateId);
  });
});
