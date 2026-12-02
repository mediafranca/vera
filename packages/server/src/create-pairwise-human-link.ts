import { readFileSync } from 'node:fs';

import { createPairwiseHumanLinkPackage } from './pairwise-human-identity.ts';
import { parsePortableHumanRootPackage } from './portable-human-identity.ts';
import { writePrivatePackage } from './private-package-file.ts';

const [rootPath, firstVera, firstParticipant, secondVera, secondParticipant, outputPath] = process.argv.slice(2);
if ([rootPath, firstVera, firstParticipant, secondVera, secondParticipant, outputPath]
  .some((value) => value === undefined || value.trim() === '')) {
  console.error('uso: npm run identity:create-pairwise-link -- <raiz.json> <vera-a> <participante-a> <vera-b> <participante-b> <vinculo.json>');
  process.exitCode = 2;
} else {
  const kit = parsePortableHumanRootPackage(readFileSync(rootPath!, 'utf8'));
  const link = createPairwiseHumanLinkPackage(
    kit,
    { vera: firstVera!, participant: firstParticipant! },
    { vera: secondVera!, participant: secondParticipant! },
  );
  writePrivatePackage(outputPath!, link);
  process.stdout.write(`vínculo pareado creado: ${outputPath}\n`);
  process.stdout.write(`relación: ${link.relationship}\n`);
  process.stdout.write('impórtalo una vez en cada Vera; no contiene la prueba privada de la raíz\n');
}
