import { cp, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export interface LibraryLocation {
  root: string;
  database: string;
  modifiedAt: number;
  bytes: number;
}

export const libraryDatabase = (root: string): string => join(root, 'data', 'vera.sqlite');

export function inspectLibrary(root: string): LibraryLocation | null {
  const database = libraryDatabase(root);
  if (!existsSync(database)) return null;
  const info = statSync(database);
  if (!info.isFile() || info.size === 0) return null;
  return { root: resolve(root), database, modifiedAt: info.mtimeMs, bytes: info.size };
}

export function readLibrarySelection(path: string): string | null {
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { root?: unknown };
    return typeof parsed.root === 'string' && inspectLibrary(parsed.root) !== null
      ? resolve(parsed.root) : null;
  } catch {
    return null;
  }
}

export async function writeLibrarySelection(path: string, root: string): Promise<void> {
  if (inspectLibrary(root) === null) throw new Error('la ubicación elegida no contiene una biblioteca Vera legible');
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify({ version: 1, root: resolve(root) }, null, 2)}\n`, { mode: 0o600 });
}

export function uniqueLibraries(roots: readonly string[]): LibraryLocation[] {
  const seen = new Set<string>();
  const libraries: LibraryLocation[] = [];
  for (const root of roots) {
    const found = inspectLibrary(root);
    if (found === null || seen.has(found.root.toLowerCase())) continue;
    seen.add(found.root.toLowerCase()); libraries.push(found);
  }
  return libraries.sort((a, b) => b.modifiedAt - a.modifiedAt || a.root.localeCompare(b.root));
}

async function inventory(root: string): Promise<{ files: number; bytes: number }> {
  let files = 0; let bytes = 0;
  const visit = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile()) { const info = await stat(path); files += 1; bytes += info.size; }
    }
  };
  await visit(root); return { files, bytes };
}

export async function migrateLibrary(sourceRoot: string, targetRoot: string,
  timestamp = Date.now()): Promise<{ root: string; backup: string | null; files: number; bytes: number }> {
  const source = resolve(sourceRoot); const target = resolve(targetRoot);
  if (source.toLowerCase() === target.toLowerCase()) throw new Error('la biblioteca ya ocupa la ubicación durable');
  if (inspectLibrary(source) === null) throw new Error('la biblioteca de origen no es legible');
  const suffix = new Date(timestamp).toISOString().replace(/[:.]/g, '-');
  const staging = `${target}.incoming-${suffix}`;
  const backup = inspectLibrary(target) === null ? null : `${target}.backup-${suffix}`;
  await rm(staging, { recursive: true, force: true });
  let targetMoved = false;
  try {
    await cp(source, staging, { recursive: true, errorOnExist: true, force: false });
    const [before, after] = await Promise.all([inventory(source), inventory(staging)]);
    if (inspectLibrary(staging) === null || before.files !== after.files || before.bytes !== after.bytes) {
      throw new Error('la copia de la biblioteca no coincide con el origen');
    }
    if (backup !== null) { await rename(target, backup); targetMoved = true; }
    await rename(staging, target);
    return { root: target, backup, ...after };
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    if (targetMoved && backup !== null && !existsSync(target)) await rename(backup, target);
    throw error;
  }
}
