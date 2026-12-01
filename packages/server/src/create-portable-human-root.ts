import { closeSync, openSync, unlinkSync, writeFileSync } from 'node:fs';

import { openStore } from '@vera/store';

import { adoptPortableHumanRoot, createPortableHumanRootPackage } from './portable-human-identity.ts';

const databasePath = process.argv[2];
const outputPath = process.argv[3];

if (databasePath === undefined || outputPath === undefined || databasePath.trim() === '' || outputPath.trim() === '') {
  console.error('uso: npm run identity:create-portable-root -- <base.sqlite> <raiz.json>');
  process.exitCode = 2;
} else {
  const store = openStore({ path: databasePath, graphName: 'mind' });
  try {
    const kit = createPortableHumanRootPackage();
    const descriptor = openSync(outputPath, 'wx', 0o600);
    try {
      try { writeFileSync(descriptor, `${JSON.stringify(kit, null, 2)}\n`, 'utf8'); } finally { closeSync(descriptor); }
      const adopted = adoptPortableHumanRoot(store, kit);
      process.stdout.write(`paquete portable creado: ${outputPath}\n`);
      process.stdout.write(`huella: ${kit.fingerprint}\n`);
      if (adopted.status === 'pending_device_approval') {
        process.stdout.write(`aprobación pendiente: ${adopted.intent!.id}\n`);
        process.stdout.write('abre Mi perfil desde un dispositivo activo para aprobarla\n');
      } else {
        process.stdout.write('raíz portable activa en esta Vera\n');
      }
      process.stdout.write('guarda el paquete fuera de Vera; su prueba privada no puede reconstruirse\n');
    } catch (error) {
      try { unlinkSync(outputPath); } catch { /* sólo retira el archivo que esta ejecución alcanzó a crear */ }
      throw error;
    }
  } finally {
    store.close();
  }
}
