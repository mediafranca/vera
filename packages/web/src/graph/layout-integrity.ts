import type { Point } from './camera3d.ts';

/**
 * Cuánto ocupa una nube sus tres dimensiones, entre 0 (línea/plano) y 1
 * (distribución isotrópica).
 *
 * Es el determinante normalizado de su covarianza. A diferencia de comparar
 * los rangos X/Y/Z, detecta también un plano inclinado respecto de los ejes.
 */
export function spatialIsotropy(points: Point[]): number {
  if (points.length < 4) return 1;

  const mean = points.reduce(
    (sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y, z: sum.z + point.z }),
    { x: 0, y: 0, z: 0 },
  );
  mean.x /= points.length;
  mean.y /= points.length;
  mean.z /= points.length;

  let xx = 0;
  let yy = 0;
  let zz = 0;
  let xy = 0;
  let xz = 0;
  let yz = 0;
  for (const point of points) {
    const x = point.x - mean.x;
    const y = point.y - mean.y;
    const z = point.z - mean.z;
    xx += x * x;
    yy += y * y;
    zz += z * z;
    xy += x * y;
    xz += x * z;
    yz += y * z;
  }

  const trace = xx + yy + zz;
  if (!Number.isFinite(trace) || trace <= 1e-9) return 0;
  const determinant =
    xx * yy * zz + 2 * xy * xz * yz - xx * yz * yz - yy * xz * xz - zz * xy * xy;
  // Para tres autovalores iguales, 27·det / tr³ = 1. El redondeo puede dejar
  // un determinante apenas negativo en una nube exactamente plana.
  return Math.min(1, Math.max(0, (27 * determinant) / (trace * trace * trace)));
}

export type SpatialResetReason = 'unanchored' | 'flat';

/**
 * Decide si las coordenadas conservadas todavía describen el mapa que llega.
 *
 * Un nodo compartido no basta para fijar dos vecindarios distintos. Si la
 * página en foco no estaba en el reparto anterior, esos puntos son restos de
 * otro mapa. Y si el nuevo vecindario completo sólo recoge una lámina de aquel
 * reparto, conservarla convertiría una simulación 3D en una raya al mirarla de
 * canto. En ambos casos se rehace el reparto; el mismo mapa y las entregas
 * parciales conservan sus posiciones.
 */
export function spatialLayoutResetReason(
  ids: string[],
  focusId: string | null,
  positions: ReadonlyMap<string, Point>,
  previousSignature: string | null,
  signature: string,
): SpatialResetReason | null {
  if (positions.size === 0) return null;
  if (focusId === null || !positions.has(focusId)) return 'unanchored';
  if (previousSignature === null || previousSignature === signature) return null;

  const points: Point[] = [];
  for (const id of ids) {
    const point = positions.get(id);
    // Una entrega enriquecida todavía tiene nodos por colocar: sus fuerzas le
    // darán volumen. El caso peligroso es el subconjunto entero ya fijado.
    if (point === undefined) return null;
    points.push(point);
  }
  return spatialIsotropy(points) < 0.16 ? 'flat' : null;
}
