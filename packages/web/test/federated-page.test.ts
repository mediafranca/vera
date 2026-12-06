import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FederatedReplicaView } from '../src/api.ts';
import {
  effectiveFederatedContent,
  federatedPageProperties,
  federatedPageSynchronization,
} from '../src/federated-page.ts';

const replica = (): FederatedReplicaView => ({
  subscription: {
    id: 'subscription:irigates', sourceOrigin: 'https://vera.example', sourceInstance: 'VERA de Herbert',
    sourceSlug: 'irigates', sourceName: 'IRIGATES', permissions: ['read', 'contribute'], identity: null,
    status: 'active', freshness: 'current', observedCursor: 4, lastCheckedAt: 10,
    lastSuccessAt: 10, lastError: null, createdAt: 1,
  },
  pages: [{
    id: 'page:irigates', title: 'IRIGATES', visibility: 'private', revision: 'revision:page',
    blocks: [{ id: 'block:one', parent: null, position: 0, content: 'Versión fuente',
      revision: 'revision:block', authoredBy: 'participant:herbert' }],
  }],
  media: [], retirements: [], outbox: [],
});

describe('página federada como página corriente con custodia visible', () => {
  it('proyecta origen, superficie, visibilidad y sincronización como propiedades', () => {
    const view = replica();
    assert.deepEqual(federatedPageProperties(view, view.pages[0]!), [
      { key: 'visibilidad', value: 'otra VERA' },
      { key: 'procedencia', value: 'IRIGATES' },
      { key: 'dirección de origen', value: 'https://vera.example' },
      { key: 'instancia de origen', value: 'VERA de Herbert' },
      { key: 'superficie de origen', value: 'irigates' },
      { key: 'función', value: 'contribución revisada' },
      { key: 'revisión de origen', value: 'revision:page' },
      { key: 'sincronización', value: 'sincronizada' },
      { key: 'gobierno', value: 'Administrar superficie',
        href: '/compartir?subscription=subscription%3Airigates' },
    ]);
  });

  it('proyecta también la identidad federada pareada cuando existe', () => {
    const view = replica();
    view.subscription.identity = {
      relationship: 'relationship:one', localSubject: 'participant:paul',
      remoteSubject: 'participant:paul-remote', participant: 'participant:paul',
    };
    assert.ok(federatedPageProperties(view, view.pages[0]!).some((property) =>
      property.key === 'identidad federada' && property.value === 'participant:paul'));
  });

  it('conserva visible el último cambio local aunque siga esperando o diverja', () => {
    const view = replica();
    const block = view.pages[0]!.blocks[0]!;
    view.outbox.push({
      id: 'outbox:one', subscription: view.subscription.id, originId: 'edit:one', block: block.id,
      baseRevision: block.revision!, baseContent: block.content, proposedContent: 'Versión de Paul', purpose: '',
      status: 'sent', remoteProposal: 'proposal:one', currentRevision: null, currentContent: null,
      attempts: 1, lastError: null, createdAt: 20, updatedAt: 20,
    });
    assert.equal(effectiveFederatedContent(view, block), 'Versión de Paul');
    assert.equal(federatedPageSynchronization(view, view.pages[0]!),
      'cambios enviados · revisión pendiente en la fuente');

    view.outbox[0]!.status = 'conflicted';
    view.outbox[0]!.proposedContent = 'Segunda versión de Paul';
    view.outbox[0]!.updatedAt = 21;
    assert.equal(effectiveFederatedContent(view, block), 'Segunda versión de Paul');
    assert.equal(federatedPageSynchronization(view, view.pages[0]!),
      'copia local divergente · conciliación pendiente');
  });
});
