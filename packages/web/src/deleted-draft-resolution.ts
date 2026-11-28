import { mint, type Change, type PageView, type SubmissionLineage } from './api.ts';
import type { Pending } from './outbox.ts';

export interface RestoredPageEntry {
  change: Change;
  channel?: 'typed_text' | 'drawn' | 'walked';
  lineage: SubmissionLineage;
}

export interface RestoredPagePlan {
  page: string;
  entries: RestoredPageEntry[];
  oldBlocks: string[];
  newBlocks: Map<string, string>;
}

function orderedBlocks(page: PageView): PageView['blocks'] {
  const waiting = [...page.blocks];
  const ordered: PageView['blocks'] = [];
  const placed = new Set<string>();
  while (waiting.length > 0) {
    const ready = waiting.filter((block) => block.parent === null || placed.has(block.parent));
    if (ready.length === 0) throw new Error('la copia local contiene un árbol de bloques incompleto');
    ready.sort((a, b) => a.position - b.position || a.stableId.localeCompare(b.stableId));
    for (const block of ready) {
      ordered.push(block);
      placed.add(block.stableId);
      waiting.splice(waiting.indexOf(block), 1);
    }
  }
  return ordered;
}

/**
 * Restituir no es deshacer el borrado.
 *
 * La página y cada bloque reciben identidades nuevas. La identidad borrada sólo
 * aparece como fuente de procedencia y sigue siendo una lápida en el registro.
 * La página nace privada: recuperar un borrador no vuelve a publicarlo por
 * accidente.
 */
export function planRestoredPage(
  source: PageView,
  drafts: ReadonlyMap<string, string> = new Map(),
  glossDrafts: ReadonlyMap<string, string> = new Map(),
  mintIdentity: (kind: 'page' | 'block') => string = mint,
): RestoredPagePlan {
  const page = mintIdentity('page');
  const newBlocks = new Map(source.blocks.map((block) => [block.stableId, mintIdentity('block')]));
  const pageLineage: SubmissionLineage = {
    relation: 'direct', sourceKind: 'page', sourceReference: source.id,
  };
  const entries: RestoredPageEntry[] = [{
    change: { kind: 'create_page', stableId: page, title: source.title, visibility: 'private' },
    lineage: pageLineage,
  }];

  for (const property of source.properties) {
    entries.push({
      change: {
        kind: 'set_property', page, propertyKey: property.key, propertyValue: property.value,
      },
      lineage: pageLineage,
    });
  }

  for (const block of orderedBlocks(source)) {
    const stableId = newBlocks.get(block.stableId);
    if (stableId === undefined) throw new Error('no se pudo acuñar la identidad de un bloque');
    const parent = block.parent === null ? null : newBlocks.get(block.parent);
    if (block.parent !== null && parent === undefined) {
      throw new Error('la copia local nombra un padre que ya no está');
    }
    const lineage: SubmissionLineage = {
      relation: 'direct', sourceKind: 'block', sourceReference: block.stableId,
    };
    entries.push({
      change: {
        kind: 'create_block', stableId, page, parent: parent ?? null,
        position: block.position, content: drafts.get(block.stableId) ?? block.content,
      },
      lineage,
    });
    for (const property of source.blockProperties?.[block.stableId] ?? []) {
      entries.push({
        change: {
          kind: 'set_property', block: stableId,
          propertyKey: property.key, propertyValue: property.value,
        },
        lineage,
      });
    }
    const gloss = glossDrafts.get(block.stableId) ?? source.glosses?.[block.stableId]?.content;
    if (gloss !== undefined && gloss !== '') {
      entries.push({ change: { kind: 'set_block_gloss', block: stableId, content: gloss }, lineage });
    }
  }

  return { page, entries, oldBlocks: source.blocks.map((block) => block.stableId), newBlocks };
}

/** Qué trabajo local pertenece a la identidad que seguirá borrada. */
export function pendingTouchesDeletedPage(
  pending: Pick<Pending, 'change'>,
  page: string,
  blocks: ReadonlySet<string>,
): boolean {
  const change = pending.change;
  if ('page' in change && change.page === page) return true;
  if ('block' in change && typeof change.block === 'string' && blocks.has(change.block)) return true;
  if (change.kind === 'create_crossing') {
    return change.fromPage === page || change.toPage === page;
  }
  return false;
}
