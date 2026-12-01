import { readFileSync } from 'node:fs';

import { createPortableHumanRecoveryPackage } from './pairwise-human-identity.ts';
import { parsePortableHumanRootPackage } from './portable-human-identity.ts';
import { writePrivatePackage } from './private-package-file.ts';

const [rootPath, vera, participant, outputPath] = process.argv.slice(2);
if ([rootPath, vera, participant, outputPath].some((value) => value === undefined || value.trim() === '')) {
  console.error('uso: npm run identity:create-portable-recovery -- <raiz.json> <vera> <participante> <recuperacion.json>');
  process.exitCode = 2;
} else {
  const kit = parsePortableHumanRootPackage(readFileSync(rootPath!, 'utf8'));
  const recovery = createPortableHumanRecoveryPackage(kit, vera!, participant!);
  writePrivatePackage(outputPath!, recovery);
  process.stdout.write(`recuperación portable creada: ${outputPath}\n`);
  process.stdout.write(`huella: ${recovery.rootFingerprint}\n`);
}
