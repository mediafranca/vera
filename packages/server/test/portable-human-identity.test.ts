import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { openStore, saveParticipant, type Store } from '@vera/store';

import {
  adoptPortableHumanRoot,
  approvePortableIdentityIntent,
  createPortableHumanRootPackage,
  parsePortableHumanRootPackage,
  portableHumanIdentityProfile,
} from '../src/portable-human-identity.ts';

function ownedStore(owner: string, path = ':memory:'): Store {
  const store = openStore({ path, graphName: 'mind' });
  saveParticipant(store, { id: owner, name: owner, kind: 'human' });
  store.db.prepare(`INSERT INTO instances (id,federation_id,graph_id,owner_id,library_name,profile)
    VALUES (?,?,?,?,?,'personal')`)
    .run(`instance:${owner}`, `vera:${owner}`, store.graphId, owner, 'Vera de prueba');
  return store;
}

function addDevice(store: Store, participant: string, id = 'credential:active'): void {
  store.db.prepare(`INSERT INTO human_authenticators
    (credential_id,participant_id,public_key,counter,transports,device_type,backed_up,label,registered_at,status)
    VALUES (?,?,X'01',0,'internal','singleDevice',0,'Computador',1,'active')`).run(id, participant);
}

describe('raíz humana portable', () => {
  it('activa por vía local cuando no queda un dispositivo y nunca guarda la prueba privada', () => {
    const store = ownedStore('participant:one');
    const kit = createPortableHumanRootPackage(10);
    const adopted = adoptPortableHumanRoot(store, parsePortableHumanRootPackage(JSON.stringify(kit)), 20);
    assert.equal(adopted.status, 'active');
    assert.equal(adopted.intent, null);
    assert.equal(adopted.identity.fingerprint, kit.fingerprint);
    assert.deepEqual(portableHumanIdentityProfile(store, 'participant:one', 21), {
      identity: adopted.identity,
      intents: [],
    });
    const dump = store.db.prepare(`SELECT public_key,fingerprint FROM portable_human_identities`).get() as {
      public_key: string; fingerprint: string;
    };
    assert.equal(dump.public_key, kit.publicKey);
    assert.equal(dump.fingerprint, kit.fingerprint);
    assert.equal(JSON.stringify(dump).includes(kit.privateKey), false);
    store.close();
  });

  it('exige coaprobación de un dispositivo activo y consume la intención una sola vez', () => {
    const owner = 'participant:two';
    const store = ownedStore(owner);
    addDevice(store, owner);
    const kit = createPortableHumanRootPackage(100);
    const adopted = adoptPortableHumanRoot(store, kit, 200);
    assert.equal(adopted.status, 'pending_device_approval');
    assert.equal(portableHumanIdentityProfile(store, owner, 201).identity, null);
    assert.equal(portableHumanIdentityProfile(store, owner, 201).intents.length, 1);
    const retried = adoptPortableHumanRoot(store, kit, 250);
    assert.equal(retried.status, 'pending_device_approval');
    assert.notEqual(retried.intent!.id, adopted.intent!.id);
    assert.equal(portableHumanIdentityProfile(store, owner, 251).intents.length, 1);
    assert.throws(() => approvePortableIdentityIntent(
      store, owner, retried.intent!.id, 'credential:unknown', 300,
    ), /dispositivo activo/);
    const active = approvePortableIdentityIntent(store, owner, retried.intent!.id, 'credential:active', 301);
    assert.equal(active.fingerprint, kit.fingerprint);
    assert.equal(portableHumanIdentityProfile(store, owner, 302).identity?.id, active.id);
    assert.throws(() => approvePortableIdentityIntent(
      store, owner, retried.intent!.id, 'credential:active', 303,
    ), /ya fue decidida/);
    store.close();
  });

  it('permite adoptar la misma raíz en dos Veras sin copiar el participante local', () => {
    const kit = createPortableHumanRootPackage(1);
    const first = ownedStore('participant:first');
    const second = ownedStore('participant:second');
    const one = adoptPortableHumanRoot(first, kit, 2);
    const two = adoptPortableHumanRoot(second, kit, 3);
    assert.equal(one.identity.id, two.identity.id);
    assert.equal(portableHumanIdentityProfile(first, 'participant:first', 4).identity?.fingerprint, kit.fingerprint);
    assert.equal(portableHumanIdentityProfile(second, 'participant:second', 4).identity?.fingerprint, kit.fingerprint);
    assert.equal(portableHumanIdentityProfile(second, 'participant:first', 4).identity, null);
    first.close(); second.close();
  });

  it('los comandos escriben un paquete privado e importan la misma raíz', () => {
    const directory = mkdtempSync(join(tmpdir(), 'vera-portable-root-'));
    const firstDatabase = join(directory, 'first.sqlite');
    const secondDatabase = join(directory, 'second.sqlite');
    const packagePath = join(directory, 'portable-root.json');
    ownedStore('participant:first', firstDatabase).close();
    ownedStore('participant:second', secondDatabase).close();
    const created = execFileSync(process.execPath, [
      'packages/server/src/create-portable-human-root.ts', firstDatabase, packagePath,
    ], { cwd: process.cwd(), encoding: 'utf8' });
    const kit = parsePortableHumanRootPackage(readFileSync(packagePath, 'utf8'));
    assert.equal(statSync(packagePath).mode & 0o777, 0o600);
    assert.match(created, new RegExp(kit.fingerprint));
    assert.equal(created.includes(kit.privateKey), false);
    const imported = execFileSync(process.execPath, [
      'packages/server/src/import-portable-human-root.ts', secondDatabase, packagePath,
    ], { cwd: process.cwd(), encoding: 'utf8' });
    assert.match(imported, new RegExp(kit.fingerprint));
    assert.equal(imported.includes(kit.privateKey), false);
    const first = openStore({ path: firstDatabase, graphName: 'mind' });
    const second = openStore({ path: secondDatabase, graphName: 'mind' });
    assert.equal(portableHumanIdentityProfile(first, 'participant:first').identity?.fingerprint, kit.fingerprint);
    assert.equal(portableHumanIdentityProfile(second, 'participant:second').identity?.fingerprint, kit.fingerprint);
    first.close(); second.close();
  });

  it('rechaza un paquete alterado y no lo reinterpreta como kit local', () => {
    const kit = createPortableHumanRootPackage();
    assert.throws(() => parsePortableHumanRootPackage(JSON.stringify({
      ...kit, privateKey: `x${kit.privateKey.slice(1)}`,
    })), /raíz válida/);
    assert.throws(() => parsePortableHumanRootPackage(JSON.stringify({
      ...kit, format: 'vera-owner-recovery-kit',
    })), /forma válida/);
  });
});
