export interface JournalSlicePosition {
  page: string;
  top: number;
}

/**
 * El día que ocupa el centro de la columna de lectura.
 *
 * El día abierto sigue siendo la identidad ancla, pero todos los días visibles
 * —incluido el ancla envuelta como tramo— declaran su comienzo en `top`. Al
 * cruzar la mitad visible pasan a ser el contexto que el mapa debe señalar, ya
 * estén antes o después del ancla. La URL y la página activa no participan:
 * desplazarse por una bitácora es leer, no navegar.
 */
export function journalPageAtViewport(
  leadingPage: string,
  viewportTop: number,
  viewportHeight: number,
  slices: readonly JournalSlicePosition[],
): string {
  const middle = viewportTop + Math.max(0, viewportHeight) / 2;
  let current = leadingPage;
  for (const slice of slices) {
    if (slice.top > middle) break;
    current = slice.page;
  }
  return current;
}
