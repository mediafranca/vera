import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const root = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as {
  dependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  build?: {
    asar?: { unpack?: string[] };
    mac?: { universal?: { x64ArchFiles?: string } };
    win?: { icon?: string };
    nsis?: {
      installerIcon?: string;
      uninstallerIcon?: string;
      installerHeaderIcon?: string;
    };
    extraResources?: Array<{ from?: string; to?: string }>;
  };
};
const documentReader = readFileSync(
  new URL('../../importer/src/document.ts', import.meta.url),
  'utf8',
);
const packageVerifier = readFileSync(
  new URL('../../../scripts/verify-desktop-package.mjs', import.meta.url),
  'utf8',
);
const desktopBuilder = readFileSync(
  new URL('../../../scripts/build-desktop.mjs', import.meta.url),
  'utf8',
);
const desktopMain = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const desktopEntry = readFileSync(new URL('../src/entry-url.ts', import.meta.url), 'utf8');
const preload = readFileSync(new URL('../src/preload.ts', import.meta.url), 'utf8');
const desktopWorkflow = readFileSync(
  new URL('../../../.github/workflows/desktop.yml', import.meta.url),
  'utf8',
);
const webPackage = JSON.parse(readFileSync(
  new URL('../../web/package.json', import.meta.url),
  'utf8',
)) as { scripts?: Record<string, string> };

test('Desktop lleva el canvas nativo que PDF.js resuelve en ejecución', () => {
  assert.equal(root.dependencies?.['@napi-rs/canvas'], '0.1.80');
  assert.ok(root.build?.asar?.unpack?.includes('node_modules/@napi-rs/canvas*/**/*'));
  assert.equal(
    root.build?.mac?.universal?.x64ArchFiles,
    'Contents/Resources/app.asar.unpacked/node_modules/@napi-rs/canvas-*/**/*.node',
  );
  assert.match(packageVerifier, /canvas-win32-x64-msvc/);
  assert.match(packageVerifier, /canvas-darwin-arm64/);
  assert.match(packageVerifier, /canvas-darwin-x64/);
  assert.match(packageVerifier, /canvas-linux-x64-gnu/);
  assert.match(desktopWorkflow, /canvas-darwin-arm64@0\.1\.80/);
  assert.match(desktopWorkflow, /canvas-darwin-x64@0\.1\.80/);
});

test('Windows empaqueta el isotipo de Vera en la aplicación y el instalador', () => {
  assert.equal(root.build?.win?.icon, 'build/icon.ico');
  assert.equal(root.build?.nsis?.installerIcon, 'build/icon.ico');
  assert.equal(root.build?.nsis?.uninstallerIcon, 'build/icon.ico');
  assert.equal(root.build?.nsis?.installerHeaderIcon, 'build/icon.ico');
});

test('una portable nueva no convierte Descargas en ubicación durable', () => {
  assert.match(desktopMain, /const originalUserDataRoot = app\.getPath\('userData'\)/);
  assert.match(desktopMain, /const systemDataRoot = join\(localRoot \?\? originalUserDataRoot/);
  assert.match(desktopMain, /legacyPortableLibrary/);
  assert.match(desktopMain, /VERA_DATA_ROOT/);
  assert.match(desktopMain, /rememberedDataRoot \?\? \(legacyPortableLibrary && legacyPortableDataRoot !== null \? legacyPortableDataRoot : systemDataRoot\)/);
});

test('Windows hace explícita la biblioteca y conserva un traslado recuperable', () => {
  assert.match(desktopMain, /Vera encontró dos bibliotecas/);
  assert.match(desktopMain, /vera-library-location:migrate-to-system/);
  assert.match(desktopMain, /writeLibrarySelection/);
  assert.match(preload, /contextBridge\.exposeInMainWorld\('veraLibraryLocation'/);
});

test('Desktop detecta y prueba Ollama antes de guardar el preset', () => {
  assert.match(desktopMain, /127\.0\.0\.1:11434\/api\/tags/);
  assert.match(desktopMain, /127\.0\.0\.1:11434\/v1\/chat\/completions/);
  assert.match(preload, /vera-librarian-secret:ollama-test/);
});

test('la lectura de PDF no condiciona el arranque de una biblioteca', () => {
  assert.doesNotMatch(documentReader, /^import .* from 'pdf-parse';/m);
  assert.match(documentReader, /const \{ PDFParse \} = await import\('pdf-parse'\)/);
});

test('Desktop conserva junto al bundle el trabajador que PDF.js carga en ejecución', () => {
  assert.match(desktopBuilder, /pdf-parse\/dist\/pdf-parse\/esm\/pdf\.worker\.mjs/);
  assert.match(desktopBuilder, /`\$\{outdir\}\/pdf\.worker\.mjs`/);
  assert.match(packageVerifier, /\/dist\/desktop\/pdf\.worker\.mjs/);
});

test('Desktop compone PDF y Mermaid con el Chromium incorporado', () => {
  assert.match(desktopMain, /webContents\.printToPDF/);
  assert.match(desktopMain, /pdfRenderer: renderPdfWithElectron/);
  assert.match(desktopMain, /diagramRenderer: renderDiagramsWithElectron/);
  assert.ok(root.build?.extraResources?.some((resource) => resource.to === 'mermaid.min.js'));
});

test('Desktop observa su MCP local y la disponibilidad del relay comunitario', () => {
  assert.match(desktopMain, /mcpStatusOrigin:\s*LOCAL_VERA_URL/);
  assert.match(desktopMain, /conectaHealthUrl:\s*VERA_CONECTA_HEALTH_URL/);
  assert.match(desktopMain, /https:\/\/conecta\.mediafranca\.net\/health/);
});

test('Desktop arranca el armazón empaquetado de su propia versión', () => {
  assert.match(desktopMain, /desktopEntryUrl\(LOCAL_VERA_URL, initialPath, app\.getVersion\(\)\)/);
  assert.match(desktopEntry, /searchParams\.set\('fresh', version\)/);
});

test('Desktop empaqueta una generación web limpia, no el historial de la PWA', () => {
  assert.equal(webPackage.scripts?.['build:desktop'], 'vite build --outDir ../../dist/desktop-web --emptyOutDir');
  assert.ok(root.build?.extraResources?.some((resource) =>
    resource.from === 'dist/desktop-web' && resource.to === 'web'
  ));
  assert.match(desktopBuilder, /dist\/desktop-web/);
  assert.match(packageVerifier, /filesBelow\('dist\/desktop-web'\)/);
  assert.match(packageVerifier, /no contiene exactamente la generación web vigente/);
});

test('cada paquete nace en un directorio de artefactos vacío', () => {
  for (const name of ['pack:windows', 'pack:mac', 'pack:linux']) {
    assert.match(root.scripts?.[name] ?? '', /clean-desktop-output\.mjs release/);
  }
  assert.match(root.scripts?.['pack:mac:legacy'] ?? '', /clean-desktop-output\.mjs release-legacy/);
});

test('un cargador CommonJS distinto no convierte el actualizador en pantalla blanca', () => {
  assert.match(desktopMain, /updaterModule\.autoUpdater \?\? updaterModule\.default\?\.autoUpdater/);
  assert.match(desktopMain, /if \(autoUpdater === undefined\)/);
});

test('el botón de actualización cruza un puente limitado y sólo abre releases de Vera', () => {
  assert.match(desktopMain, /ipcMain\.handle\('vera-updates:check'/);
  assert.match(desktopMain, /rawUrl\.startsWith\(`\$\{VERA_RELEASES_URL\}\/`\)/);
  assert.match(preload, /contextBridge\.exposeInMainWorld\('veraUpdates'/);
  assert.match(preload, /ipcRenderer\.invoke\('vera-updates:open-release', url\)/);
});

test('el menú nativo expone la actualización sin retirar los menús estándar', () => {
  assert.match(desktopMain, /BrowserWindow, dialog, ipcMain, Menu, safeStorage, shell/);
  assert.match(desktopMain, /label: 'Buscar actualizaciones…'/);
  assert.match(desktopMain, /process\.platform === 'darwin'/);
  assert.match(desktopMain, /label: 'Ayuda'/);
  assert.match(desktopMain, /Menu\.setApplicationMenu\(Menu\.buildFromTemplate\(template\)\)/);
  assert.match(desktopMain, /showDesktopUpdateDialog/);
});

test('Desktop entrega Buscar en la página al buscador propio de Vera', () => {
  assert.match(desktopMain, /label: 'Buscar en la página…'/);
  assert.match(desktopMain, /accelerator: 'CommandOrControl\+F'/);
  assert.match(desktopMain, /webContents\.send\('vera-page-search:open'\)/);
  assert.match(preload, /contextBridge\.exposeInMainWorld\('veraPageSearch'/);
  assert.match(preload, /ipcRenderer\.on\('vera-page-search:open'/);
});
