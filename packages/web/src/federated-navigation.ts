/** La identidad de un destino sólo tiene sentido dentro de su suscripción. */
export interface FederatedPageDestination {
  id: string;
  title: string;
}

const sameTitle = (left: string, right: string): boolean =>
  left.trim().localeCompare(right.trim(), 'es', { sensitivity: 'base' }) === 0;

/**
 * Resuelve un enlace leído en una réplica sin consultar el índice global.
 *
 * Una página local o una segunda suscripción pueden tener el mismo título. La
 * superficie que trajo el bloque es el único ámbito capaz de decidir qué
 * destino nombraba ese texto.
 */
export function federatedDestination(
  pages: readonly FederatedPageDestination[],
  title: string,
): FederatedPageDestination | null {
  return pages.find((page) => sameTitle(page.title, title)) ?? null;
}
