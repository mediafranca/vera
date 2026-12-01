import { readFileSync } from 'node:fs';

import {
  createPairwiseHumanLinkRevocation,
  parsePairwiseHumanLinkPackage,
} from './pairwise-human-identity.ts';
import { parsePortableHumanRootPackage } from './portable-human-identity.ts';
import { writePrivatePackage } from './private-package-file.ts';

const [rootPath, linkPath, outputPath] = process.argv.slice(2);
if ([rootPath, linkPath, outputPath].some((value) => value === undefined || value.trim() === '')) {
  console.error('uso: npm run identity:create-pairwise-revocation -- <raiz.json> <vinculo.json> <revocacion.json>');
  process.exitCode = 2;
} else {
  const kit = parsePortableHumanRootPackage(readFileSync(rootPath!, 'utf8'));
  const link = parsePairwiseHumanLinkPackage(readFileSync(linkPath!, 'utf8'));
  const revocation = createPairwiseHumanLinkRevocation(kit, link);
  writePrivatePackage(outputPath!, revocation);
  process.stdout.write(`revocación portable creada: ${outputPath}\n`);
  process.stdout.write(`relación: ${revocation.relationship}\n`);
}
