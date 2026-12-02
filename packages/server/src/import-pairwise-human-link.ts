import { readFileSync } from 'node:fs';

import { openStore } from '@vera/store';

import { importPairwiseHumanLink, parsePairwiseHumanLinkPackage } from './pairwise-human-identity.ts';

const [databasePath, packagePath] = process.argv.slice(2);
if ([databasePath, packagePath].some((value) => value === undefined || value.trim() === '')) {
  console.error('uso: npm run identity:import-pairwise-link -- <base.sqlite> <vinculo.json>');
  process.exitCode = 2;
} else {
  const link = parsePairwiseHumanLinkPackage(readFileSync(packagePath!, 'utf8'));
  const store = openStore({ path: databasePath!, graphName: 'mind' });
  try {
    const imported = importPairwiseHumanLink(store, link);
    process.stdout.write(`vínculo activo con ${imported.remoteVera}\n`);
    process.stdout.write(`presentación local: ${imported.localSubject}\n`);
  } finally {
    store.close();
  }
}
