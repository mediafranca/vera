import { closeSync, openSync, unlinkSync, writeFileSync } from 'node:fs';

import { openStore } from '@vera/store';

import { activateOwnerRecoveryPackage, draftOwnerRecoveryPackage } from './owner-recovery-kit.ts';

const databasePath = process.argv[2];
const outputPath = process.argv[3];

if (databasePath === undefined || outputPath === undefined || databasePath.trim() === '' || outputPath.trim() === '') {
  console.error('uso: npm run owner:create-recovery-kit -- <base.sqlite> <paquete.json>');
  process.exitCode = 2;
} else {
  const store = openStore({ path: databasePath, graphName: 'mind' });
  try {
    const kit = draftOwnerRecoveryPackage(store);
    const descriptor = openSync(outputPath, 'wx', 0o600);
    try {
      try { writeFileSync(descriptor, `${JSON.stringify(kit, null, 2)}\n`, 'utf8'); } finally { closeSync(descriptor); }
      activateOwnerRecoveryPackage(store, kit);
    } catch (error) {
      try { unlinkSync(outputPath); } catch { /* sólo retira el archivo recién creado si alcanzó a existir */ }
      throw error;
    }
    process.stdout.write(`paquete creado: ${outputPath}\n`);
    process.stdout.write(`huella: ${kit.fingerprint}\n`);
    process.stdout.write('guárdalo fuera de este equipo; Vera no puede volver a mostrar su secreto\n');
  } finally {
    store.close();
  }
}
