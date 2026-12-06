import type { FederatedReplicaView, PageView } from './api.ts';

type ReplicaPage = FederatedReplicaView['pages'][number];
type ReplicaBlock = ReplicaPage['blocks'][number];

export function latestFederatedContribution(
  view: FederatedReplicaView,
  block: string,
): FederatedReplicaView['outbox'][number] | null {
  return view.outbox
    .filter((item) => item.block === block)
    .sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt)[0] ?? null;
}

export function effectiveFederatedContent(
  view: FederatedReplicaView,
  block: ReplicaBlock,
): string {
  return latestFederatedContribution(view, block.id)?.proposedContent ?? block.content;
}

export function federatedPageSynchronization(
  view: FederatedReplicaView,
  page: ReplicaPage,
): string {
  const blocks = new Set(page.blocks.map((block) => block.id));
  const local = view.outbox.filter((item) => blocks.has(item.block));
  if (local.some((item) => item.status === 'conflicted')) {
    return 'copia local divergente · conciliación pendiente';
  }
  if (local.some((item) => item.status === 'queued')) {
    return 'cambios locales pendientes de conexión';
  }
  if (local.some((item) => item.status === 'sent')) {
    return 'cambios enviados · revisión pendiente en la fuente';
  }
  if (view.subscription.status === 'withdrawn') return 'superficie retirada por la fuente';
  if (view.subscription.status === 'stopped') return 'sincronización detenida · copia local';
  if (view.subscription.freshness === 'current') return 'sincronizada';
  if (view.subscription.freshness === 'unreachable') return 'fuente inalcanzable · copia local';
  if (view.subscription.freshness === 'revoked') return 'acceso revocado · copia local';
  return 'copia local desactualizada';
}

export function federatedPageProperties(
  view: FederatedReplicaView,
  page: ReplicaPage,
): PageView['properties'] {
  const contribution = view.subscription.permissions.includes('contribute');
  return [
    { key: 'visibilidad', value: 'otra VERA' },
    { key: 'procedencia', value: view.subscription.sourceName },
    { key: 'dirección de origen', value: view.subscription.sourceOrigin },
    { key: 'instancia de origen', value: view.subscription.sourceInstance },
    { key: 'superficie de origen', value: view.subscription.sourceSlug },
    { key: 'función', value: contribution ? 'contribución revisada' : 'sólo lectura' },
    { key: 'revisión de origen', value: page.revision ?? 'sin revisión' },
    ...(view.subscription.identity === null ? [] : [
      { key: 'identidad federada', value: view.subscription.identity.participant },
    ]),
    { key: 'sincronización', value: federatedPageSynchronization(view, page) },
    {
      key: 'gobierno',
      value: 'Administrar superficie',
      href: `/compartir?subscription=${encodeURIComponent(view.subscription.id)}`,
    },
  ];
}
