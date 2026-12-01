import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { openStore, saveParticipant, type Store } from '@vera/store';

import { digestOf } from '../src/credentials.ts';
import {
  consumeOwnerRecoveryPackage,
  createOwnerRecoveryPackage,
  listOwnerRecoveryPackages,
  parseOwnerRecoveryKit,
} from '../src/owner-recovery-kit.ts';

const OWNER = 'participant:herbert';

function ownedStore(path = ':memory:'): Store {
  const store = openStore({ path, graphName: 'mind' });
  saveParticipant(store, { id: OWNER, name: 'Herbert', kind: 'human' });
  store.db.prepare(`INSERT INTO instances (id,federation_id,graph_id,owner_id,library_name,profile)
    VALUES ('instance:test','vera:test-recovery',?,?, 'Vera de prueba','personal')`).run(store.graphId, OWNER);
  return store;
}

describe('paquete offline de recuperación del dueño', () => {
  it('muestra el secreto una vez y guarda sólo digest, huella y estado', () => {
    const store = ownedStore();
    const kit = createOwnerRecoveryPackage(store);
    assert.match(kit.secret, /^vera_recovery_/);
    assert.match(kit.fingerprint, /^[A-F0-9]{4}(?:-[A-F0-9]{4}){3}$/);
    const row = store.db.prepare(`SELECT proof_digest,fingerprint,status FROM owner_recovery_packages
      WHERE id=?`).get(kit.package) as { proof_digest: string; fingerprint: string; status: string };
    assert.equal(row.proof_digest, digestOf(kit.secret));
    assert.notEqual(row.proof_digest, kit.secret);
    assert.equal(row.fingerprint, kit.fingerprint);
    assert.equal(row.status, 'active');
    store.close();
  });

  it('crear otro paquete revoca el anterior en vez de acumular raíces ocultas', () => {
    const store = ownedStore();
    const first = createOwnerRecoveryPackage(store);
    const second = createOwnerRecoveryPackage(store);
    assert.notEqual(first.package, second.package);
    assert.deepEqual(listOwnerRecoveryPackages(store, OWNER).map((one) => one.status).sort(), ['active', 'revoked']);
    assert.throws(() => consumeOwnerRecoveryPackage(store, first), /reemplazado o revocado/);
    store.close();
  });

  it('un paquete válido rota pruebas de acceso sin cambiar persona, autoría ni agentes', () => {
    const store = ownedStore();
    saveParticipant(store, { id: 'participant:cotito', name: 'Cotito', kind: 'agent' });
    store.db.prepare(`INSERT INTO agent_principals
      (agent_id,human_id,established_by,established_at,status) VALUES (?,?,?,?, 'active')`)
      .run('participant:cotito', OWNER, OWNER, 1);
    store.db.prepare(`INSERT INTO human_authenticators
      (credential_id,participant_id,public_key,counter,transports,device_type,backed_up,label,registered_at,status)
      VALUES ('credential:one',?,X'01',0,'internal','singleDevice',0,'Computador',1,'active'),
             ('credential:two',?,X'02',0,'internal','singleDevice',0,'Teléfono',2,'active')`)
      .run(OWNER, OWNER);
    store.db.prepare(`INSERT INTO human_sessions
      (id,participant_id,authenticator_id,proof_digest,status,began_at,expires_at,last_seen_at)
      VALUES ('session:one',?,'credential:one','session-digest','active',1,?,1)`)
      .run(OWNER, Date.now() + 60_000);
    const kit = createOwnerRecoveryPackage(store);

    const recovered = consumeOwnerRecoveryPackage(store, parseOwnerRecoveryKit(JSON.stringify(kit)));
    assert.equal(recovered.revokedAuthenticators, 2);
    assert.equal(recovered.revokedSessions, 1);
    assert.equal(listOwnerRecoveryPackages(store, OWNER)[0]?.status, 'consumed');
    assert.equal((store.db.prepare('SELECT status FROM participants WHERE id=?').get(OWNER) as any).status, 'active');
    assert.equal((store.db.prepare('SELECT human_id FROM agent_principals WHERE agent_id=?')
      .get('participant:cotito') as any).human_id, OWNER);
    assert.equal((store.db.prepare(`SELECT participant_id,status FROM authenticator_enrollments
      WHERE id=?`).get(recovered.enrollment) as any).participant_id, OWNER);
    assert.throws(() => consumeOwnerRecoveryPackage(store, kit), /ya fue usado/);
    store.close();
  });

  it('rechaza paquetes alterados o de otra Vera antes de rotar nada', () => {
    const store = ownedStore();
    const kit = createOwnerRecoveryPackage(store);
    assert.throws(() => parseOwnerRecoveryKit(JSON.stringify({ ...kit, secret: `${kit.secret}x` })), /alterado/);
    assert.throws(() => consumeOwnerRecoveryPackage(store, { ...kit, instance: 'graph:otra' }), /otra instancia/);
    assert.equal(listOwnerRecoveryPackages(store, OWNER)[0]?.status, 'active');
    store.close();
  });

  it('el comando escribe un archivo privado y nunca imprime el secreto', () => {
    const directory = mkdtempSync(join(tmpdir(), 'vera-recovery-kit-'));
    const database = join(directory, 'vera.sqlite');
    const output = join(directory, 'recuperacion.json');
    const store = ownedStore(database); store.close();
    const printed = execFileSync(process.execPath,
      ['packages/server/src/create-owner-recovery-kit.ts', database, output],
      { cwd: process.cwd(), encoding: 'utf8' });
    const kit = parseOwnerRecoveryKit(readFileSync(output, 'utf8'));
    assert.doesNotMatch(printed, /vera_recovery_/);
    assert.match(printed, new RegExp(kit.fingerprint));
    assert.equal(statSync(output).mode & 0o777, 0o600);

    const recovered = execFileSync(process.execPath,
      ['packages/server/src/recover-owner-from-kit.ts', database, output],
      { cwd: process.cwd(), encoding: 'utf8' });
    assert.match(recovered, /^\/enroll-owner\/enrollment%3A[0-9a-f]+\?secret=vera_enroll_/);
    const reopened = openStore({ path: database, graphName: 'mind' });
    assert.equal(listOwnerRecoveryPackages(reopened, OWNER)[0]?.status, 'consumed');
    reopened.close();
  });
});
