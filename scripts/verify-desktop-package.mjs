import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { listPackage } from '@electron/asar';

const archives = [];
const filesBelow = (directory, root = directory) => {
  const files = [];
  if (!existsSync(directory)) return files;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...filesBelow(path, root));
    else files.push(path.slice(root.length + 1).replaceAll('\\', '/'));
  }
  return files.sort();
};
const visit = (directory) => {
  if (!existsSync(directory)) return;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) visit(path);
    else if (entry.name === 'app.asar') archives.push(path);
  }
};

visit('release');
if (archives.length === 0) throw new Error('el paquete Desktop no dejó ningún app.asar verificable');

for (const archive of archives) {
  const files = listPackage(archive).map((path) => path.replaceAll('\\', '/'));
  if (!files.includes('/dist/desktop/pdf.worker.mjs')) {
    throw new Error(`${archive} no contiene el trabajador de PDF.js`);
  }
  const hasBridge = files.includes('/node_modules/@napi-rs/canvas/index.js');
  const native = files.filter((path) =>
    path.startsWith('/node_modules/@napi-rs/canvas-') && path.endsWith('.node')
  );
  const normalizedArchive = archive.replaceAll('\\', '/').toLowerCase();
  const expected = normalizedArchive.includes('win')
    ? ['canvas-win32-x64-msvc']
    : normalizedArchive.includes('.app/') || normalizedArchive.includes('/mac')
      ? ['canvas-darwin-arm64', 'canvas-darwin-x64']
      : ['canvas-linux-x64-gnu'];
  const missing = expected.filter((platform) => !native.some((path) => path.includes(platform)));
  if (!hasBridge || missing.length > 0) {
    throw new Error(
      `${archive} no contiene el puente y todos los binarios nativos de @napi-rs/canvas` +
      (missing.length === 0 ? '' : `: faltan ${missing.join(', ')}`),
    );
  }
  const webRoot = join(archive, '..', 'web');
  const buildRoot = join(webRoot, 'build');
  const expectedWeb = filesBelow('dist/desktop-web');
  const packagedWeb = filesBelow(webRoot);
  if (JSON.stringify(packagedWeb) !== JSON.stringify(expectedWeb)) {
    const expected = new Set(expectedWeb);
    const packaged = new Set(packagedWeb);
    const extra = packagedWeb.filter((path) => !expected.has(path));
    const missingWeb = expectedWeb.filter((path) => !packaged.has(path));
    throw new Error(
      `${archive} no contiene exactamente la generación web vigente` +
      `; sobran=${extra.join(',') || 'ninguno'}` +
      `; faltan=${missingWeb.join(',') || 'ninguno'}`,
    );
  }
  const packagedBuild = existsSync(buildRoot) ? readdirSync(buildRoot) : [];
  const currentMain = packagedBuild.filter((name) => /^main-.*\.js$/.test(name));
  const currentD4 = packagedBuild.filter((name) => /^renderD4-.*\.js$/.test(name));
  if (currentMain.length !== 1 || currentD4.length !== 1) {
    throw new Error(
      `${archive} debe llevar una sola generación web: main=${currentMain.length}, D4=${currentD4.length}`,
    );
  }
  const index = readFileSync(join(webRoot, 'index.html'), 'utf8');
  if (!index.includes(`/build/${currentMain[0]}`)) {
    throw new Error(`${archive} no enlaza la generación main empaquetada`);
  }
  process.stdout.write(`Paquete Desktop cerrado: ${archive}\n`);
}
