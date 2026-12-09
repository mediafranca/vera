import type { Change, FederatedReplicaView, SubmissionLineage } from './api.ts';
import { effectiveFederatedContent } from './federated-page.ts';

type ReplicaPage = FederatedReplicaView['pages'][number];

export interface FederatedForkEntry {
  change: Change;
  channel: 'import';
  lineage: SubmissionLineage;
}

export interface FederatedPageForkPlan {
  page: string;
  title: string;
  sourceReference: string;
  entries: FederatedForkEntry[];
}

const forkTitle = (source: string, occupied: ReadonlySet<string>): string => {
  const base = `${source} — copia independiente`;
  if (!occupied.has(base.toLocaleLowerCase('es'))) return base;
  for (let number = 2; ; number += 1) {
    const candidate = `${base} ${number}`;
    if (!occupied.has(candidate.toLocaleLowerCase('es'))) return candidate;
  }
};

/**
 * Convierte una página de réplica en una página privada y canónica de esta VERA.
 *
 * No reutiliza identidades federadas: el fork recibe página y bloques nuevos.
 * Cada operación conserva una referencia inmutable a la instancia, superficie,
 * página y revisión de las que deriva. Las propuestas locales visibles ganan al
 * contenido de la réplica porque son precisamente el trabajo que el fork evita
 * perder.
 */
export function planFederatedPageFork(
  view: FederatedReplicaView,
  source: ReplicaPage,
  existingTitles: readonly string[],
  mint: () => string = () => crypto.randomUUID(),
): FederatedPageForkPlan {
  const title = forkTitle(source.title, new Set(existingTitles.map((one) => one.toLocaleLowerCase('es'))));
  const page = `page:fork:${mint()}`;
  const sourceReference = `vera-federation://${encodeURIComponent(view.subscription.sourceInstance)}` +
    `/${encodeURIComponent(view.subscription.sourceSlug)}/pages/${encodeURIComponent(source.id)}` +
    `@${encodeURIComponent(source.revision ?? 'sin-revision')}`;
  const lineage: SubmissionLineage = {
    relation: 'derived', sourceKind: 'external', sourceReference,
  };
  const blocks = new Map(source.blocks.map((block) => [block.id, `block:fork:${mint()}`]));
  const entries: FederatedForkEntry[] = [
    { change: { kind: 'create_page', stableId: page, title, visibility: 'private' }, channel: 'import', lineage },
    {
      change: {
        kind: 'set_property', page, propertyKey: 'procedencia',
        propertyValue: `copia independiente de ${view.subscription.sourceName} · ${sourceReference}`,
      },
      channel: 'import', lineage,
    },
    ...source.blocks.map((block): FederatedForkEntry => ({
      change: {
        kind: 'create_block', stableId: blocks.get(block.id)!, page,
        parent: block.parent === null ? null : (blocks.get(block.parent) ?? null),
        position: block.position, content: effectiveFederatedContent(view, block),
      },
      channel: 'import', lineage,
    })),
  ];
  return { page, title, sourceReference, entries };
}
