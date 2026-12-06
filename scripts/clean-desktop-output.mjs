import { mkdirSync, rmSync } from 'node:fs';

const allowed = new Set(['release', 'release-legacy']);
const target = process.argv[2];

if (target === undefined || !allowed.has(target)) {
  throw new Error('la limpieza sólo admite release o release-legacy');
}

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
