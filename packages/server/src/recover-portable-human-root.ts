import { readFileSync } from 'node:fs';

import { openStore } from '@vera/store';

import { consumePortableHumanRecovery, parsePortableHumanRecoveryPackage } from './pairwise-human-identity.ts';

const [databasePath, packagePath] = process.argv.slice(2);
if ([databasePath, packagePath].some((value) => value === undefined || value.trim() === '')) {
  console.error('uso: npm run identity:recover-portable-root -- <base.sqlite> <recuperacion.json>');
  process.exitCode = 2;
} else {
  const recovery = parsePortableHumanRecoveryPackage(readFileSync(packagePath!, 'utf8'));
  const store = openStore({ path: databasePath!, graphName: 'mind' });
  try {
    const recovered = consumePortableHumanRecovery(store, recovery);
    process.stdout.write(
      `/enroll-owner/${encodeURIComponent(recovered.enrollment)}?secret=${encodeURIComponent(recovered.secret)}\n`,
    );
    process.stdout.write(`vence: ${new Date(recovered.expiresAt).toLocaleString()}\n`);
    process.stdout.write(`huella: ${recovered.fingerprint}\n`);
    process.stdout.write(`revocados: ${recovered.revokedAuthenticators} dispositivos, ${recovered.revokedSessions} sesiones\n`);
  } finally {
    store.close();
  }
}
