export interface JournalSlicePosition {
  page: string;
  top: number;
}

/**
 * El día que ocupa el centro de la columna de lectura.
 *
 * La página superior se extiende desde el comienzo del documento hasta el
 * primer tramo añadido. Cada tramo posterior comienza en `top`; al cruzar la
 * mitad visible pasa a ser el contexto que el mapa debe señalar. La URL y la
 * página activa no participan: desplazarse por una bitácora es leer, no
 * navegar.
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
