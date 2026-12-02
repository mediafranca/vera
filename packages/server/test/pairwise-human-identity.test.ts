import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { openStore, saveParticipant, type Store } from '@vera/store';

import {
  createPairwiseHumanLinkPackage,
  createPairwiseHumanLinkRevocation,
  createPortableHumanRecoveryPackage,
  createRecoveryCoordinatorPackage,
  importPairwiseHumanLink,
  importPairwiseHumanLinkRevocation,
  importRecoveryCoordinator,
  consumePortableHumanRecovery,
  pairwiseHumanLinks,
  parsePairwiseHumanLinkPackage,
  recoveryCoordinator,
  portableHumanRecoveryEvents,
} from '../src/pairwise-human-identity.ts';
import {
  createPortableHumanRootPackage,
  portableHumanIdentityProfile,
} from '../src/portable-human-identity.ts';

function ownedStore(owner: string, vera: string, path = ':memory:'): Store {
  const store = openStore({ path, graphName: 'mind' });
  saveParticipant(store, { id: owner, name: owner, kind: 'human' });
  store.db.prepare(`INSERT INTO instances (id,federation_id,graph_id,owner_id,library_name,profile)
    VALUES (?,?,?,?,?,'personal')`).run(`instance:${owner}`, vera, store.graphId, owner, 'Vera de prueba');
  return store;
}

function addDevice(store: Store, participant: string): void {
  store.db.prepare(`INSERT INTO human_authenticators
    (credential_id,participant_id,public_key,counter,transports,device_type,backed_up,label,registered_at,status)
    VALUES ('credential:active',?,X'01',0,'internal','singleDevice',0,'Computador',1,'active')`).run(participant);
}

describe('vínculo humano pareado entre Veras', () => {
  it('presenta sujetos opacos distintos, conserva la raíz en privado y no concede autoridad', () => {
    const kit = createPortableHumanRootPackage(10);
    const link = createPairwiseHumanLinkPackage(
      kit,
      { vera: 'vera:first', participant: 'participant:first' },
      { vera: 'vera:second', participant: 'participant:second' },
      20,
    );
    assert.notEqual(link.endpoints[0].subject, link.endpoints[1].subject);
    assert.equal(JSON.stringify(link).includes(kit.privateKey), false);

    const first = ownedStore('participant:first', 'vera:first');
    const second = ownedStore('participant:second', 'vera:second');
    const firstView = importPairwiseHumanLink(first, link);
    const secondView = importPairwiseHumanLink(second, link);
    assert.equal(firstView.localSubject, link.endpoints[0].subject);
    assert.equal(firstView.remoteSubject, link.endpoints[1].subject);
    assert.equal(secondView.localSubject, link.endpoints[1].subject);
    assert.equal(secondView.remoteSubject, link.endpoints[0].subject);
    assert.equal(firstView.relationship, secondView.relationship);
    assert.equal(portableHumanIdentityProfile(first, 'participant:first').identity?.id,
      portableHumanIdentityProfile(second, 'participant:second').identity?.id);
    assert.equal((first.db.prepare('SELECT count(*) AS n FROM instance_governance_grants').get() as { n: number }).n, 0);
    assert.equal((second.db.prepare('SELECT count(*) AS n FROM instance_governance_grants').get() as { n: number }).n, 0);

    assert.deepEqual(importPairwiseHumanLink(first, link), firstView);
    first.close(); second.close();
  });

  it('revoca el vínculo en ambas Veras sin retirar la raíz, la persona ni su historia', () => {
    const kit = createPortableHumanRootPackage(1);
    const link = createPairwiseHumanLinkPackage(
      kit,
      { vera: 'vera:first', participant: 'participant:first' },
      { vera: 'vera:second', participant: 'participant:second' },
      2,
    );
    const first = ownedStore('participant:first', 'vera:first');
    const second = ownedStore('participant:second', 'vera:second');
    importPairwiseHumanLink(first, link);
    importPairwiseHumanLink(second, link);
    const before = portableHumanIdentityProfile(first, 'participant:first').identity;
    const revocation = createPairwiseHumanLinkRevocation(kit, link, 30);
    assert.equal(JSON.stringify(revocation).includes(kit.privateKey), false);
    assert.equal(importPairwiseHumanLinkRevocation(first, revocation).status, 'revoked');
    assert.equal(importPairwiseHumanLinkRevocation(second, revocation).status, 'revoked');
    assert.equal(pairwiseHumanLinks(first, 'participant:first')[0]?.revokedAt, 30);
    assert.deepEqual(portableHumanIdentityProfile(first, 'participant:first').identity, before);
    assert.equal((first.db.prepare(`SELECT count(*) AS n FROM participants WHERE id='participant:first'`).get() as { n: number }).n, 1);
    assert.throws(() => importPairwiseHumanLink(first, link), /ya fue revocado/);
    first.close(); second.close();
  });

  it('reemplaza la Vera coordinadora mediante una prueba offline sin cambiar la raíz', () => {
    const kit = createPortableHumanRootPackage(1);
    const link = createPairwiseHumanLinkPackage(
      kit,
      { vera: 'vera:first', participant: 'participant:first' },
      { vera: 'vera:second', participant: 'participant:second' },
      2,
    );
    const first = ownedStore('participant:first', 'vera:first');
    importPairwiseHumanLink(first, link);
    const root = portableHumanIdentityProfile(first, 'participant:first').identity?.id;
    const initial = importRecoveryCoordinator(first, createRecoveryCoordinatorPackage(kit, 'vera:first', 10));
    assert.equal(initial.vera, 'vera:first');
    const next = importRecoveryCoordinator(first, createRecoveryCoordinatorPackage(kit, 'vera:second', 20));
    assert.equal(next.vera, 'vera:second');
    assert.deepEqual(recoveryCoordinator(first, 'participant:first'), next);
    assert.equal(portableHumanIdentityProfile(first, 'participant:first').identity?.id, root);
    assert.equal((first.db.prepare(`SELECT count(*) AS n FROM recovery_coordinators WHERE status='replaced'`).get() as { n: number }).n, 1);
    first.close();
  });

  it('recupera el acceso tras pérdida total, conserva la raíz y no permite repetir el paquete', () => {
    const kit = createPortableHumanRootPackage(1);
    const link = createPairwiseHumanLinkPackage(
      kit,
      { vera: 'vera:first', participant: 'participant:first' },
      { vera: 'vera:second', participant: 'participant:second' },
      2,
    );
    const first = ownedStore('participant:first', 'vera:first');
    importPairwiseHumanLink(first, link);
    const root = portableHumanIdentityProfile(first, 'participant:first').identity?.id;
    const recovery = createPortableHumanRecoveryPackage(kit, 'vera:first', 'participant:first', 10);
    assert.equal(JSON.stringify(recovery).includes(kit.privateKey), false);
    addDevice(first, 'participant:first');
    assert.throws(() => consumePortableHumanRecovery(first, recovery, 20), /coaprobación/);
    first.db.prepare(`UPDATE human_authenticators SET status='revoked' WHERE credential_id='credential:active'`).run();
    const recovered = consumePortableHumanRecovery(first, recovery, 20);
    assert.match(recovered.secret, /^vera_enroll_/);
    assert.equal(recovered.event.status, 'completed');
    assert.equal(portableHumanRecoveryEvents(first, 'participant:first').length, 1);
    assert.equal(portableHumanIdentityProfile(first, 'participant:first').identity?.id, root);
    assert.throws(() => consumePortableHumanRecovery(first, recovery, 21), /ya fue usada/);
    first.close();
  });

  it('rechaza alteraciones y paquetes dirigidos a otra Vera', () => {
    const kit = createPortableHumanRootPackage(1);
    const link = createPairwiseHumanLinkPackage(
      kit,
      { vera: 'vera:first', participant: 'participant:first' },
      { vera: 'vera:second', participant: 'participant:second' },
      2,
    );
    assert.throws(() => parsePairwiseHumanLinkPackage(JSON.stringify({
      ...link,
      endpoints: [{ ...link.endpoints[0], participant: 'participant:attacker' }, link.endpoints[1]],
    })), /firma/);
    const third = ownedStore('participant:third', 'vera:third');
    assert.throws(() => importPairwiseHumanLink(third, link), /no nombra esta Vera/);
    third.close();
  });

  it('recorre creación, importación, coordinadora y revocación con paquetes de modo privado', () => {
    const directory = mkdtempSync(join(tmpdir(), 'vera-pairwise-'));
    const firstDatabase = join(directory, 'first.sqlite');
    const secondDatabase = join(directory, 'second.sqlite');
    const rootPath = join(directory, 'root.json');
    const linkPath = join(directory, 'link.json');
    const coordinatorPath = join(directory, 'coordinator.json');
    const recoveryPath = join(directory, 'recovery.json');
    const revocationPath = join(directory, 'revocation.json');
    ownedStore('participant:first', 'vera:first', firstDatabase).close();
    ownedStore('participant:second', 'vera:second', secondDatabase).close();
    const kit = createPortableHumanRootPackage(1);
    writeFileSync(rootPath, JSON.stringify(kit), { mode: 0o600 });

    execFileSync(process.execPath, [
      'packages/server/src/create-pairwise-human-link.ts', rootPath,
      'vera:first', 'participant:first', 'vera:second', 'participant:second', linkPath,
    ], { cwd: process.cwd() });
    assert.equal(statSync(linkPath).mode & 0o777, 0o600);
    assert.equal(readFileSync(linkPath, 'utf8').includes(kit.privateKey), false);
    for (const database of [firstDatabase, secondDatabase]) {
      execFileSync(process.execPath, [
        'packages/server/src/import-pairwise-human-link.ts', database, linkPath,
      ], { cwd: process.cwd() });
    }

    execFileSync(process.execPath, [
      'packages/server/src/create-recovery-coordinator-appointment.ts', rootPath, 'vera:second', coordinatorPath,
    ], { cwd: process.cwd() });
    execFileSync(process.execPath, [
      'packages/server/src/import-recovery-coordinator-appointment.ts', firstDatabase, coordinatorPath,
    ], { cwd: process.cwd() });
    execFileSync(process.execPath, [
      'packages/server/src/create-portable-human-recovery.ts', rootPath,
      'vera:first', 'participant:first', recoveryPath,
    ], { cwd: process.cwd() });
    assert.equal(statSync(recoveryPath).mode & 0o777, 0o600);
    execFileSync(process.execPath, [
      'packages/server/src/recover-portable-human-root.ts', firstDatabase, recoveryPath,
    ], { cwd: process.cwd() });
    execFileSync(process.execPath, [
      'packages/server/src/create-pairwise-human-link-revocation.ts', rootPath, linkPath, revocationPath,
    ], { cwd: process.cwd() });
    for (const database of [firstDatabase, secondDatabase]) {
      execFileSync(process.execPath, [
        'packages/server/src/import-pairwise-human-link-revocation.ts', database, revocationPath,
      ], { cwd: process.cwd() });
    }
    const first = openStore({ path: firstDatabase, graphName: 'mind' });
    assert.equal(pairwiseHumanLinks(first, 'participant:first')[0]?.status, 'revoked');
    assert.equal(recoveryCoordinator(first, 'participant:first')?.vera, 'vera:second');
    assert.equal(portableHumanRecoveryEvents(first, 'participant:first').length, 1);
    first.close();
  });
});
