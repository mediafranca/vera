import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export type DiagnosticLevel = 'info' | 'warning' | 'error';

export interface DiagnosticEntry {
  at: number;
  level: DiagnosticLevel;
  component: string;
  message: string;
}

const MAX_BYTES = 2_000_000;
const MAX_ENTRIES = 500;

const redacted = (value: string): string => value
  .replace(/[\r\n\t]+/g, ' ')
  .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [oculto]')
  .replace(/\b(api[_-]?key|token|secret|password)\s*[:=]\s*\S+/gi, '$1=[oculto]')
  .trim()
  .slice(0, 2_000);

const normalLevel = (value: unknown): DiagnosticLevel =>
  value === 'warning' || value === 'error' ? value : 'info';

const parseLine = (line: string): DiagnosticEntry | null => {
  if (line.trim() === '') return null;
  try {
    const value = JSON.parse(line) as Partial<DiagnosticEntry>;
    if (typeof value.at !== 'number' || typeof value.message !== 'string') return null;
    return {
      at: value.at,
      level: normalLevel(value.level),
      component: redacted(typeof value.component === 'string' ? value.component : 'Vera'),
      message: redacted(value.message),
    };
  } catch {
    // Compatibilidad con el registro TSV de Vera Desktop 0.10.8.
    const [stamp, component, ...message] = line.split('\t');
    const at = Date.parse(stamp ?? '');
    if (!Number.isFinite(at) || message.length === 0) return null;
    const named = component ?? 'Desktop';
    return {
      at,
      level: /error|fall|fail/i.test(named) ? 'error' : 'info',
      component: redacted(named),
      message: redacted(message.join(' ')),
    };
  }
};

export function readDiagnostics(path: string): DiagnosticEntry[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n')
    .map(parseLine)
    .filter((entry): entry is DiagnosticEntry => entry !== null)
    .slice(-MAX_ENTRIES)
    .sort((left, right) => right.at - left.at);
}

export function appendDiagnostic(
  path: string,
  entry: Omit<DiagnosticEntry, 'at'> & { at?: number },
): void {
  try {
    mkdirSync(dirname(path), { recursive: true });
    if (existsSync(path) && statSync(path).size > MAX_BYTES) {
      const previous = `${path}.previous`;
      if (existsSync(previous)) unlinkSync(previous);
      renameSync(path, previous);
    }
    const safe: DiagnosticEntry = {
      at: entry.at ?? Date.now(),
      level: normalLevel(entry.level),
      component: redacted(entry.component || 'Vera'),
      message: redacted(entry.message),
    };
    appendFileSync(path, `${JSON.stringify(safe)}\n`, { mode: 0o600 });
  } catch {
    // El diagnóstico ayuda a reparar Vera; nunca debe impedir que Vera abra.
  }
}

export function clearDiagnostics(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '', { mode: 0o600 });
  const previous = `${path}.previous`;
  if (existsSync(previous)) unlinkSync(previous);
}
