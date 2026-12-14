import type { GraphLens } from './types.ts';

export interface GraphBalance {
  value: number;
  links: number;
  concepts: number;
  lens: GraphLens;
}

/**
 * La geometría propia de Vera: los conceptos ordenan el espacio y los enlaces
 * conservan una tensión mínima para que la topología siga siendo legible.
 */
export const VERA_GRAPH_BALANCE = 90;

/**
 * Traduce el deslizador en multiplicadores visibles de la física.
 *
 * El centro conserva ambas fuerzas; los extremos apagan una y llevan la otra
 * hasta 4× para que la diferencia pueda calibrarse sobre el corpus real.
 */
export function graphBalance(value: number): GraphBalance {
  const held = Number.isFinite(value) ? value : 50;
  const normalized = Math.min(100, Math.max(0, held));
  const proportion = normalized / 100;
  return {
    value: normalized,
    links: 4 * (1 - proportion),
    concepts: 4 * proportion,
    lens: normalized === 0 ? 'links' : normalized === 100 ? 'concepts' : 'hybrid',
  };
}

export function graphBalanceLabel(
  value: number,
  labels: Readonly<{ links: string; concepts: string }> = { links: 'Enlaces', concepts: 'Conceptos' },
): string {
  const balance = graphBalance(value);
  return `${labels.links} ${balance.links.toFixed(1)}× · ${labels.concepts} ${balance.concepts.toFixed(1)}×`;
}

/** Soltar un valor ya aplicado persiste la elección; no vuelve a mover el mapa. */
export function graphBalanceNeedsLayout(current: number, next: number, final: boolean): boolean {
  return !final || graphBalance(current).value !== graphBalance(next).value;
}
