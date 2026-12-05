import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pendingSharedChangeSummary, proposedSharedContent } from '../src/shared-change-summary.ts';

const proposal = (id: string, proposedAt: number, status: 'awaiting_review' | 'accepted' | 'rejected' = 'awaiting_review') => ({
  id, page: `page:${id}`, authorName: `Persona ${id}`, originalContent: `antes ${id}`,
  change: { kind: 'edit_block', content: `después ${id}` }, status, proposedAt,
});

describe('resumen de cambios federados', () => {
  it('cuenta todos los pendientes y muestra sólo los cinco más recientes entre superficies', () => {
    const summary = pendingSharedChangeSummary([
      { id: 'one', name: 'Una', slug: 'una', proposals: [proposal('a', 1), proposal('f', 6), proposal('accepted', 9, 'accepted')] },
      { id: 'two', name: 'Dos', slug: 'dos', proposals: [proposal('b', 2), proposal('c', 3), proposal('d', 4), proposal('e', 5)] },
    ]);
    assert.equal(summary.total, 6);
    assert.deepEqual(summary.recent.map(({ proposal: item }) => item.id), ['f', 'e', 'd', 'c', 'b']);
  });

  it('permite un límite explícito sin confundirlo con el total', () => {
    const summary = pendingSharedChangeSummary([
      { id: 'one', name: 'Una', slug: 'una', proposals: [proposal('a', 1), proposal('b', 2)] },
    ], 1);
    assert.equal(summary.total, 2);
    assert.equal(summary.recent.length, 1);
  });

  it('verbaliza el contenido efectivo de una edición de bloque', () => {
    assert.equal(proposedSharedContent(proposal('a', 1)), 'después a');
  });
});
