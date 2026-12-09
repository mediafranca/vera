import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { FederatedReplicaView } from '../src/api.ts';
import { planFederatedPageFork } from '../src/federated-fork.ts';

const view = (): FederatedReplicaView => ({
  subscription: {
    id: 'subscription:one', sourceOrigin: 'https://source.test', sourceInstance: 'instance:source',
    sourceSlug: 'shared argument', sourceName: 'Vera fuente', permissions: ['read', 'contribute'],
    identity: null, status: 'active', freshness: 'current', observedCursor: 4,
    lastCheckedAt: 1, lastSuccessAt: 1, lastError: null, createdAt: 1,
  },
  pages: [{
    id: 'page:source', title: 'Argumento compartido', visibility: 'private', revision: 'operation:4',
    blocks: [
      { id: 'block:root', parent: null, position: 1, content: 'Base', revision: 'operation:3', authoredBy: null },
      { id: 'block:child', parent: 'block:root', position: 1, content: 'Hijo', revision: 'operation:4', authoredBy: null },
    ],
  }],
  media: [], retirements: [],
  outbox: [{
    id: 'outbox:one', subscription: 'subscription:one', originId: 'edit:one', block: 'block:root',
    baseRevision: 'operation:3', baseContent: 'Base', proposedContent: 'Trabajo local divergente',
    purpose: '', status: 'conflicted', remoteProposal: null, currentRevision: 'operation:4',
    currentContent: 'Fuente nueva', attempts: 1, lastError: null, createdAt: 1, updatedAt: 2,
  }],
});

describe('fork consciente de una página federada', () => {
  it('crea identidades nuevas, conserva jerarquía y prefiere el trabajo local visible', () => {
    const held = view();
    let sequence = 0;
    const plan = planFederatedPageFork(held, held.pages[0]!, [], () => String(++sequence));
    assert.equal(plan.page, 'page:fork:1');
    assert.equal(plan.title, 'Argumento compartido — copia independiente');
    assert.match(plan.sourceReference, /instance%3Asource\/shared%20argument\/pages\/page%3Asource@operation%3A4$/);
    assert.deepEqual(plan.entries.slice(2).map((entry) => entry.change), [
      { kind: 'create_block', stableId: 'block:fork:2', page: 'page:fork:1', parent: null,
        position: 1, content: 'Trabajo local divergente' },
      { kind: 'create_block', stableId: 'block:fork:3', page: 'page:fork:1', parent: 'block:fork:2',
        position: 1, content: 'Hijo' },
    ]);
    assert.ok(plan.entries.every((entry) => entry.channel === 'import'));
    assert.ok(plan.entries.every((entry) => entry.lineage.relation === 'derived'));
  });

  it('no colisiona con otro fork ya existente', () => {
    const held = view();
    const plan = planFederatedPageFork(held, held.pages[0]!, [
      'Argumento compartido — copia independiente', 'Argumento compartido — copia independiente 2',
    ], () => 'id');
    assert.equal(plan.title, 'Argumento compartido — copia independiente 3');
  });
});
