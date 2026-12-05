export interface SharedChangeProposal {
  id: string;
  page: string;
  authorName: string;
  originalContent: string | null;
  change: Record<string, unknown>;
  status: 'awaiting_review' | 'accepted' | 'rejected';
  proposedAt: number;
}

export interface SharedChangeSpace<T extends SharedChangeProposal = SharedChangeProposal> {
  id: string;
  name: string;
  slug: string;
  proposals: T[];
}

export interface PendingSharedChange<T extends SharedChangeProposal = SharedChangeProposal> {
  space: SharedChangeSpace<T>;
  proposal: T;
}

export interface PendingSharedChangeSummary<T extends SharedChangeProposal = SharedChangeProposal> {
  total: number;
  recent: PendingSharedChange<T>[];
}

/**
 * La portada de gobierno necesita atención, no un volcado de actividad.
 * Conservamos el total, pero enseñamos sólo los pendientes más recientes.
 */
export function pendingSharedChangeSummary<T extends SharedChangeProposal>(
  spaces: SharedChangeSpace<T>[],
  limit = 5,
): PendingSharedChangeSummary<T> {
  const pending = spaces.flatMap((space) => space.proposals
    .filter((proposal) => proposal.status === 'awaiting_review')
    .map((proposal) => ({ space, proposal })))
    .sort((left, right) => right.proposal.proposedAt - left.proposal.proposedAt
      || left.proposal.id.localeCompare(right.proposal.id));
  return { total: pending.length, recent: pending.slice(0, Math.max(0, limit)) };
}

export function proposedSharedContent(proposal: SharedChangeProposal): string {
  return proposal.change['kind'] === 'edit_block'
    ? String(proposal.change['content'] ?? '')
    : JSON.stringify(proposal.change);
}
