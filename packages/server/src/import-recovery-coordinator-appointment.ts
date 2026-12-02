import { readFileSync } from 'node:fs';

import { openStore } from '@vera/store';

import { importRecoveryCoordinator, parseRecoveryCoordinatorPackage } from './pairwise-human-identity.ts';

const [databasePath, packagePath] = process.argv.slice(2);
if ([databasePath, packagePath].some((value) => value === undefined || value.trim() === '')) {
  console.error('uso: npm run identity:import-recovery-coordinator -- <base.sqlite> <designacion.json>');
  process.exitCode = 2;
} else {
  const appointment = parseRecoveryCoordinatorPackage(readFileSync(packagePath!, 'utf8'));
  const store = openStore({ path: databasePath!, graphName: 'mind' });
  try {
    const imported = importRecoveryCoordinator(store, appointment);
    process.stdout.write(`coordinadora activa: ${imported.vera}\n`);
  } finally {
    store.close();
  }
}
