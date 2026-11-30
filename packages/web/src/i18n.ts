/**
 * Locale global de Vera.
 *
 * Por ahora monolingüe es-CL. El módulo centraliza el locale para que,
 * cuando llegue soporte multilingüe, haya un solo lugar que cambiar.
 */

export const LOCALE = 'es-CL';

const dateShort = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium' });
const dateLong = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'long' });
const dateTime = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });
const relTime = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' });

export function formatDate(d: Date | number): string { return dateShort.format(d); }
export function formatDateLong(d: Date | number): string { return dateLong.format(d); }
export function formatDateTime(d: Date | number): string { return dateTime.format(d); }

export function formatRelative(value: number, unit: Intl.RelativeTimeFormatUnit): string {
  return relTime.format(value, unit);
}

export function formatNumber(n: number, opts?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(LOCALE, opts).format(n);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${formatNumber(bytes / 1024, { maximumFractionDigits: 1 })} KB`;
  return `${formatNumber(bytes / (1024 * 1024), { maximumFractionDigits: 1 })} MB`;
}
