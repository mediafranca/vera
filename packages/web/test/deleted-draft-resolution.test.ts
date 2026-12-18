import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { api, type PageView } from '../src/api.ts';
import { pendingTouchesDeletedPage, planRestoredPage } from '../src/deleted-draft-resolution.ts';

const source = {
  id: 'page:borrada', title: 'Página recuperable', visibility: 'public',
  properties: [{ key: 'tipo', value: 'nota' }],
  blocks: [
    { stableId: 'block:padre', parent: null, position: 0, content: 'base' },
    { stableId: 'block:hijo', parent: 'block:padre', position: 0, content: 'hijo' },
  ],
  blockProperties: { 'block:hijo': [{ key: 'estado', value: 'abierto' }] },
  glosses: { 'block:padre': { content: 'glosa canónica', createdAt: 1, updatedAt: 1 } },
} as unknown as PageView;

describe('resolver una edición local cuya página fue borrada', () => {
  it('restituye como página privada con identidades nuevas y procedencia explícita', () => {
    let page = 0;
    let block = 0;
    const plan = planRestoredPage(
      source,
      new Map([['block:padre', 'borrador local']]),
      new Map([['block:padre', 'glosa local']]),
      (kind) => kind === 'page' ? `page:nueva-${++page}` : `block:nuevo-${++block}`,
    );

    assert.equal(plan.page, 'page:nueva-1');
    assert.deepEqual(plan.oldBlocks, ['block:padre', 'block:hijo']);
    assert.deepEqual([...plan.newBlocks], [
      ['block:padre', 'block:nuevo-1'], ['block:hijo', 'block:nuevo-2'],
    ]);
    assert.deepEqual(plan.entries[0], {
      change: {
        kind: 'create_page', stableId: 'page:nueva-1',
        title: 'Página recuperable', visibility: 'private',
      },
      lineage: { relation: 'direct', sourceKind: 'page', sourceReference: 'page:borrada' },
    });
    assert.ok(plan.entries.some((entry) =>
      entry.change.kind === 'create_block' && entry.change.stableId === 'block:nuevo-1' &&
      entry.change.content === 'borrador local' && entry.change.parent === null &&
      entry.lineage.sourceReference === 'block:padre'));
    assert.ok(plan.entries.some((entry) =>
      entry.change.kind === 'create_block' && entry.change.stableId === 'block:nuevo-2' &&
      entry.change.parent === 'block:nuevo-1'));
    assert.ok(plan.entries.some((entry) =>
      entry.change.kind === 'set_block_gloss' && entry.change.block === 'block:nuevo-1' &&
      entry.change.content === 'glosa local'));
    assert.ok(plan.entries.some((entry) =>
      entry.change.kind === 'set_property' && entry.change.block === 'block:nuevo-2' &&
      entry.change.propertyKey === 'estado'));
    assert.equal(
      plan.entries.some((entry) => 'page' in entry.change && entry.change.page === 'page:borrada'),
      false,
      'la identidad borrada sólo aparece como fuente, nunca como destino',
    );
  });

  it('retiene sólo el trabajo local que todavía apunta a la identidad borrada', () => {
    const blocks = new Set(['block:padre', 'block:hijo']);
    assert.equal(pendingTouchesDeletedPage({
      change: { kind: 'edit_block', block: 'block:hijo', content: 'local' },
    }, source.id, blocks), true);
    assert.equal(pendingTouchesDeletedPage({
      change: { kind: 'set_property', page: source.id, propertyKey: 'estado', propertyValue: 'x' },
    }, source.id, blocks), true);
    assert.equal(pendingTouchesDeletedPage({
      change: { kind: 'edit_block', block: 'block:otra', content: 'ajena' },
    }, source.id, blocks), false);
  });

  it('envía el linaje de cada operación en el lote canónico', async () => {
    const previousFetch = globalThis.fetch;
    let body = null as Record<string, unknown> | null;
    globalThis.fetch = async (_input, init) => {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ status: 'applied', operations: [] }), {
        status: 201, headers: { 'content-type': 'application/json' },
      });
    };
    try {
      let block = 0;
      const plan = planRestoredPage(source, new Map(), new Map(),
        (kind) => kind === 'page' ? 'page:nueva' : `block:nuevo-${++block}`);
      const result = await api.submitCanonicalBatch(plan.entries);
      assert.equal(result.status, 'applied');
      assert.equal(Array.isArray(body?.['lineages']), true);
      assert.equal((body?.['lineages'] as unknown[]).length, plan.entries.length);
      assert.deepEqual((body?.['lineages'] as Array<Record<string, unknown>>)[0], {
        relation: 'direct', sourceKind: 'page', sourceReference: 'page:borrada',
      });
    } finally {
      globalThis.fetch = previousFetch;
    }
  });
});
