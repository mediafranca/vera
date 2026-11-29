import { readFileSync } from 'node:fs';

import { openStore } from '@vera/store';

import { consumeOwnerRecoveryPackage, parseOwnerRecoveryKit } from './owner-recovery-kit.ts';

const databasePath = process.argv[2];
const packagePath = process.argv[3];

if (databasePath === undefined || packagePath === undefined || databasePath.trim() === '' || packagePath.trim() === '') {
  console.error('uso: npm run owner:recover-from-kit -- <base.sqlite> <paquete.json>');
  process.exitCode = 2;
} else {
  const kit = parseOwnerRecoveryKit(readFileSync(packagePath, 'utf8'));
  const store = openStore({ path: databasePath, graphName: 'mind' });
  try {
    const recovered = consumeOwnerRecoveryPackage(store, kit);
    process.stdout.write(
      `/enroll-owner/${encodeURIComponent(recovered.enrollment)}?secret=${encodeURIComponent(recovered.enrollmentSecret)}\n`,
    );
    process.stdout.write(`vence: ${new Date(recovered.expiresAt).toLocaleString()}\n`);
    process.stdout.write(`huella consumida: ${recovered.fingerprint}\n`);
    process.stdout.write(`revocados: ${recovered.revokedAuthenticators} dispositivos, ${recovered.revokedSessions} sesiones\n`);
  } finally {
    store.close();
  }
}
