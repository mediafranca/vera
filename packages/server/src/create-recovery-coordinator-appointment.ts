import { readFileSync } from 'node:fs';

import { createRecoveryCoordinatorPackage } from './pairwise-human-identity.ts';
import { parsePortableHumanRootPackage } from './portable-human-identity.ts';
import { writePrivatePackage } from './private-package-file.ts';

const [rootPath, vera, outputPath] = process.argv.slice(2);
if ([rootPath, vera, outputPath].some((value) => value === undefined || value.trim() === '')) {
  console.error('uso: npm run identity:appoint-recovery-coordinator -- <raiz.json> <vera> <designacion.json>');
  process.exitCode = 2;
} else {
  const kit = parsePortableHumanRootPackage(readFileSync(rootPath!, 'utf8'));
  const appointment = createRecoveryCoordinatorPackage(kit, vera!);
  writePrivatePackage(outputPath!, appointment);
  process.stdout.write(`coordinadora designada: ${appointment.vera}\n`);
  process.stdout.write(`paquete portable creado: ${outputPath}\n`);
}
