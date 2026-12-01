import { readFileSync } from 'node:fs';

import { openStore } from '@vera/store';

import { adoptPortableHumanRoot, parsePortableHumanRootPackage } from './portable-human-identity.ts';

const databasePath = process.argv[2];
const packagePath = process.argv[3];

if (databasePath === undefined || packagePath === undefined || databasePath.trim() === '' || packagePath.trim() === '') {
  console.error('uso: npm run identity:import-portable-root -- <base.sqlite> <raiz.json>');
  process.exitCode = 2;
} else {
  const kit = parsePortableHumanRootPackage(readFileSync(packagePath, 'utf8'));
  const store = openStore({ path: databasePath, graphName: 'mind' });
  try {
    const adopted = adoptPortableHumanRoot(store, kit);
    process.stdout.write(`huella: ${adopted.identity.fingerprint}\n`);
    if (adopted.status === 'pending_device_approval') {
      process.stdout.write(`aprobación pendiente: ${adopted.intent!.id}\n`);
      process.stdout.write('abre Mi perfil desde un dispositivo activo para aprobarla\n');
    } else {
      process.stdout.write('raíz portable activa en esta Vera\n');
    }
  } finally {
    store.close();
  }
}
