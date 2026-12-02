import { closeSync, openSync, unlinkSync, writeFileSync } from 'node:fs';

export function writePrivatePackage(path: string, value: unknown): void {
  const descriptor = openSync(path, 'wx', 0o600);
  try {
    try { writeFileSync(descriptor, `${JSON.stringify(value, null, 2)}\n`, 'utf8'); } finally { closeSync(descriptor); }
  } catch (error) {
    try { unlinkSync(path); } catch { /* sólo retira el archivo creado por esta ejecución */ }
    throw error;
  }
}
