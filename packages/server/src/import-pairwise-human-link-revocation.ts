import { readFileSync } from 'node:fs';

import { openStore } from '@vera/store';

import {
  importPairwiseHumanLinkRevocation,
  parsePairwiseHumanLinkRevocation,
} from './pairwise-human-identity.ts';

const [databasePath, packagePath] = process.argv.slice(2);
if ([databasePath, packagePath].some((value) => value === undefined || value.trim() === '')) {
  console.error('uso: npm run identity:import-pairwise-revocation -- <base.sqlite> <revocacion.json>');
  process.exitCode = 2;
} else {
  const revocation = parsePairwiseHumanLinkRevocation(readFileSync(packagePath!, 'utf8'));
  const store = openStore({ path: databasePath!, graphName: 'mind' });
  try {
    const revoked = importPairwiseHumanLinkRevocation(store, revocation);
    process.stdout.write(`vínculo revocado con ${revoked.remoteVera}\n`);
  } finally {
    store.close();
  }
}
