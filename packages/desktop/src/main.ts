import {
  app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, shell,
  type MenuItemConstructorOptions,
} from 'electron';
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { isNewerVersion, supportsAutomaticUpdates, UPDATE_CHECK_INTERVAL_MS } from './update-policy.ts';
import { DesktopConecta, type ConectaState, type SecureConectaStore } from './conecta.ts';
import {
  DesktopExternalEditing,
  type DesktopExternalEditInput,
} from './external-editing.ts';
import { createMCPHandler } from '../../mcp/src/http.ts';
import { VoiceConfiguration, type VoiceRuntimePaths } from '../../server/src/voice-configuration.ts';
import { transcribeAudio, transcriberDiagnosis } from '../../server/src/transcribe.ts';
import { createLocalSpeech, speechDiagnosis, type SpeechSynthesizer } from '../../server/src/speech.ts';
import { appendDiagnostic } from '../../server/src/diagnostics.ts';
import {
  inspectLibrary, migrateLibrary, readLibrarySelection, uniqueLibraries, writeLibrarySelection,
} from './library-location.ts';
import { desktopEntryUrl } from './entry-url.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '../..');
const PORT = 4173;
// WebAuthn reconoce `localhost` como relying party local segura; una dirección
// IP literal como 127.0.0.1 es loopback, pero Windows no la acepta como RP ID.
const LOCAL_VERA_URL = `http://localhost:${PORT}`;
const VERA_CONECTA_HEALTH_URL = 'https://conecta.mediafranca.net/health';
const VERA_LATEST_RELEASE_API = 'https://api.github.com/repos/mediafranca/vera/releases/latest';
const VERA_RELEASES_URL = 'https://github.com/mediafranca/vera/releases';

const portableRoot = process.env['PORTABLE_EXECUTABLE_DIR'];
const localRoot = process.platform === 'win32'
  ? process.env['LOCALAPPDATA']
  : undefined;
const originalUserDataRoot = app.getPath('userData');
const deviceRoot = localRoot === undefined ? join(originalUserDataRoot, 'device') : join(localRoot, 'Vera Desktop');
const systemDataRoot = join(localRoot ?? originalUserDataRoot, localRoot === undefined ? 'data' : 'Vera');
const librarySelectionPath = localRoot === undefined ? null : join(localRoot, 'Vera Desktop', 'library-selection.json');
const rememberedDataRoot = portableRoot === undefined && librarySelectionPath !== null
  ? readLibrarySelection(librarySelectionPath) : null;
const legacyPortableDataRoot = portableRoot === undefined ? null : join(portableRoot, 'VeraData');
const legacyPortableLibrary = legacyPortableDataRoot !== null &&
  existsSync(join(legacyPortableDataRoot, 'data', 'vera.sqlite'));
const declaredDataRoot = process.env['VERA_DATA_ROOT']?.trim();
const dataRoot = declaredDataRoot !== undefined && declaredDataRoot !== ''
  ? declaredDataRoot
  : rememberedDataRoot ?? (legacyPortableLibrary && legacyPortableDataRoot !== null ? legacyPortableDataRoot : systemDataRoot);

// En Windows la memoria no debe viajar por AppData/Roaming ni nacer en
// Descargas sólo porque allí se ejecutó la edición portable. Una biblioteca
// portable ya existente se conserva en su lugar para que actualizar no la haga
// desaparecer; una instalación nueva nace en LocalAppData. VERA_DATA_ROOT
// permite una ubicación administrada de forma explícita.
app.setPath('userData', dataRoot);

const databasePath = join(dataRoot, 'data', 'vera.sqlite');
const objectsRoot = join(dataRoot, 'objects');
const webRoot = app.isPackaged ? join(process.resourcesPath, 'web') : join(ROOT, 'packages/web/dist');
const setupPage = join(HERE, 'setup.html');
const preload = join(HERE, 'preload.cjs');
const conectaSecretPath = join(dataRoot, 'secrets', 'vera-conecta.bin');
const librarianSecretPath = join(deviceRoot, 'secrets', 'vera-librarian.bin');
const legacyLibrarianSecretPath = join(dataRoot, 'secrets', 'vera-librarian.bin');
const diagnosticLogPath = join(deviceRoot, 'logs', 'vera-desktop.log');
const legacyVoiceConfigurationPath = join(dataRoot, 'data', 'voice.json');
const voiceConfigurationPath = join(deviceRoot, 'voice', 'voice.json');
const legacyVoiceRuntimeRoot = join(dataRoot, 'voice');
const voiceRuntimeRoot = existsSync(legacyVoiceRuntimeRoot)
  ? legacyVoiceRuntimeRoot
  : join(deviceRoot, 'voice', 'runtime');
const voiceSetupRoot = app.isPackaged ? join(process.resourcesPath, 'voice-setup') : join(ROOT, 'scripts');
const externalEditsRoot = join(dataRoot, 'external-edits');
const externalEditorsPath = join(dataRoot, 'external-editors.json');
const mermaidRuntimePath = app.isPackaged
  ? join(process.resourcesPath, 'mermaid.min.js')
  : join(ROOT, 'node_modules', 'mermaid', 'dist', 'mermaid.min.js');

const recordDiagnostic = (kind: string, detail: string): void => {
  appendDiagnostic(diagnosticLogPath, {
    level: /error|fall|fail/i.test(kind) ? 'error' : 'info',
    component: `Desktop · ${kind}`,
    message: detail,
  });
};

// Las rutas a ejecutables y modelos pertenecen al equipo, no a la biblioteca.
// La primera apertura posterior a la migración conserva la configuración
// anterior, pero deja de copiarla junto al corpus a otra instalación.
if (!existsSync(voiceConfigurationPath) && existsSync(legacyVoiceConfigurationPath)) {
  try {
    mkdirSync(dirname(voiceConfigurationPath), { recursive: true });
    copyFileSync(legacyVoiceConfigurationPath, voiceConfigurationPath);
    recordDiagnostic('voice.configuration.migrated', 'configuración física trasladada al almacén del dispositivo');
  } catch (error) {
    recordDiagnostic('voice.configuration.migration_failed', error instanceof Error ? error.message : String(error));
  }
}

const EXTERNAL_EDITOR_KEYS = new Set([
  'markdown', 'mermaid', 'svg', 'html', 'javascript', 'process', 'mediawiki', 'code',
]);

const externalEditorKey = (kind: string): string => {
  if (kind === 'page_markdown' || kind === 'block_markdown') return 'markdown';
  return kind;
};

const readExternalEditors = (): Record<string, string> => {
  if (!existsSync(externalEditorsPath)) return {};
  try {
    const value = JSON.parse(readFileSync(externalEditorsPath, 'utf8')) as unknown;
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([key, path]) =>
      EXTERNAL_EDITOR_KEYS.has(key) && typeof path === 'string' && path !== ''
    ));
  } catch {
    return {};
  }
};

const writeExternalEditors = (editors: Record<string, string>): void => {
  mkdirSync(dirname(externalEditorsPath), { recursive: true });
  writeFileSync(externalEditorsPath, `${JSON.stringify(editors, null, 2)}\n`, { mode: 0o600 });
};

const launchConfiguredEditor = async (path: string, kind: string): Promise<void> => {
  const editor = readExternalEditors()[externalEditorKey(kind)];
  if (editor === undefined) {
    const failure = await shell.openPath(path);
    if (failure !== '') throw new Error(failure);
    return;
  }
  if (!existsSync(editor)) throw new Error(`el editor configurado ya no existe: ${editor}`);
  await new Promise<void>((resolve, reject) => {
    const command = process.platform === 'darwin' && editor.endsWith('.app') ? '/usr/bin/open' : editor;
    const args = command === '/usr/bin/open' ? ['-a', editor, '--args', path] : [path];
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
};

if (app.isPackaged) {
  process.env['VERA_SCHEMA'] = join(process.resourcesPath, 'schema.sql');
  process.env['VERA_P5_RUNTIME'] = join(process.resourcesPath, 'p5.min.js');
}

let running: { close(): Promise<void> } | null = null;
let window: BrowserWindow | null = null;
// Electron no acepta `undefined` como ventana: sin ventana, el diálogo va suelto.
const showMessage = (options: Electron.MessageBoxOptions) =>
  window === null ? dialog.showMessageBox(options) : dialog.showMessageBox(window, options);
let updateTimer: NodeJS.Timeout | null = null;
let installDownloadedUpdate: (() => void) | null = null;
let installOnQuit = false;
let preparingQuit = false;
let downloadingUpdate = false;
let conecta: DesktopConecta | null = null;
const pendingDeepLinks: string[] = [];
const externalEditing = new DesktopExternalEditing(
  externalEditsRoot,
  launchConfiguredEditor,
  (sessionId, content) => {
    window?.webContents.send('vera-external-editing:changed', { sessionId, content });
  },
);

const hiddenWindow = (): BrowserWindow => new BrowserWindow({
  show: false,
  webPreferences: {
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
  },
});

type DesktopUpdateCheck = {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseUrl: string;
  automaticInstallation: boolean;
};

const automaticUpdateEnvironment = () => supportsAutomaticUpdates({
  isPackaged: app.isPackaged,
  platform: process.platform,
  portableRoot,
  releaseChannel: process.env['VERA_LEGACY_DESKTOP'] === '1' ? 'legacy' : 'stable',
});

async function checkLatestDesktopRelease(): Promise<DesktopUpdateCheck> {
  const response = await fetch(VERA_LATEST_RELEASE_API, {
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': `Vera/${app.getVersion()}`,
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`GitHub respondió HTTP ${response.status}`);
  const release = await response.json() as { tag_name?: unknown; html_url?: unknown };
  const latestVersion = typeof release.tag_name === 'string' ? release.tag_name.replace(/^v/, '') : '';
  const releaseUrl = typeof release.html_url === 'string' ? release.html_url : '';
  if (latestVersion === '' || !releaseUrl.startsWith(`${VERA_RELEASES_URL}/tag/`)) {
    throw new Error('GitHub no devolvió una release estable reconocible.');
  }
  const currentVersion = app.getVersion();
  return {
    currentVersion,
    latestVersion,
    updateAvailable: isNewerVersion(currentVersion, latestVersion),
    releaseUrl,
    automaticInstallation: automaticUpdateEnvironment(),
  };
}

async function showDesktopUpdateDialog(): Promise<void> {
  try {
    const result = await checkLatestDesktopRelease();
    if (!result.updateAvailable) {
      await showMessage({
        type: 'info', title: 'Vera está al día',
        message: `Vera ${result.currentVersion} es la última versión estable.`,
        buttons: ['Entendido'], noLink: true,
      });
      return;
    }
    const choice = await showMessage({
      type: 'info', title: 'Actualización disponible',
      message: `Vera ${result.latestVersion} está disponible.`,
      detail: 'La memoria está separada del programa y no será reemplazada al actualizar.',
      buttons: ['Abrir descarga', 'Más tarde'], defaultId: 0, cancelId: 1, noLink: true,
    });
    if (choice.response === 0) await shell.openExternal(result.releaseUrl);
  } catch (error) {
    await showMessage({
      type: 'warning', title: 'No se pudo buscar la actualización',
      message: 'Vera no pudo consultar la última release estable.',
      detail: error instanceof Error ? error.message : 'Error desconocido',
      buttons: ['Entendido'], noLink: true,
    });
  }
}

function installApplicationMenu(): void {
  const update: MenuItemConstructorOptions = {
    label: 'Buscar actualizaciones…',
    click: () => { void showDesktopUpdateDialog(); },
  };
  const edit: MenuItemConstructorOptions = {
    label: 'Editar', submenu: [
      { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      { type: 'separator' },
      {
        label: 'Buscar en la página…',
        accelerator: 'CommandOrControl+F',
        click: (_item, window) => {
          if (window instanceof BrowserWindow) window.webContents.send('vera-page-search:open');
        },
      },
    ],
  };
  const view: MenuItemConstructorOptions = {
    label: 'Ver', submenu: [
      { role: 'reload' }, { role: 'forceReload' }, { type: 'separator' },
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' },
      { role: 'togglefullscreen' },
    ],
  };
  const diagnostics: MenuItemConstructorOptions = {
    label: 'Mostrar diagnóstico…',
    click: () => {
      recordDiagnostic('diagnostics', 'La persona abrió el registro desde el menú Ayuda.');
      void startVera('/diagnostico');
    },
  };
  const template: MenuItemConstructorOptions[] = process.platform === 'darwin'
    ? [
        { label: app.name, submenu: [
          { role: 'about' }, update, { type: 'separator' }, { role: 'services' },
          { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
          { type: 'separator' }, { role: 'quit' },
        ] },
        edit,
        view,
        { label: 'Ventana', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'front' }] },
        { label: 'Ayuda', submenu: [update, diagnostics] },
      ]
    : [
        { label: 'Archivo', submenu: [{ role: 'quit' }] },
        edit,
        view,
        { label: 'Ventana', submenu: [{ role: 'minimize' }, { role: 'close' }] },
        { label: 'Ayuda', submenu: [update, diagnostics] },
      ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** Compone el papel con el Chromium que Electron ya distribuye. */
const renderPdfWithElectron = async (url: string): Promise<{ pdf: Buffer } | { error: string }> => {
  const renderer = hiddenWindow();
  try {
    await renderer.loadURL(url);
    await renderer.webContents.executeJavaScript(`Promise.race([
      Promise.all([
        document.fonts ? document.fonts.ready : Promise.resolve(),
        ...Array.from(document.images).map((image) => image.complete
          ? Promise.resolve()
          : new Promise((done) => {
              image.addEventListener('load', done, { once: true });
              image.addEventListener('error', done, { once: true });
            }))
      ]),
      new Promise((_, reject) => setTimeout(() => reject(new Error('el papel no terminó de cargar')), 30000))
    ])`, true);
    const pdf = await renderer.webContents.printToPDF({
      pageSize: 'Letter',
      displayHeaderFooter: false,
      printBackground: false,
      preferCSSPageSize: true,
    });
    return { pdf };
  } catch (error) {
    return { error: `no se pudo componer el PDF con Electron: ${error instanceof Error ? error.message : String(error)}` };
  } finally {
    if (!renderer.isDestroyed()) renderer.destroy();
  }
};

/** Dibuja Mermaid en una ventana aislada del Chromium incorporado. */
const renderDiagramsWithElectron = async (
  sources: readonly string[],
): Promise<Map<string, { svg: string } | { error: string }>> => {
  const made = new Map<string, { svg: string } | { error: string }>();
  if (sources.length === 0) return made;
  if (!existsSync(mermaidRuntimePath)) {
    for (const source of sources) made.set(source, { error: 'esta edición no contiene el runtime de Mermaid' });
    return made;
  }
  const workshop = await mkdtemp(join(tmpdir(), 'vera-electron-diagramas-'));
  const page = join(workshop, 'diagramas.html');
  const renderer = hiddenWindow();
  try {
    const safeSources = JSON.stringify(sources).replace(/</g, '\\u003c');
    await writeFile(page, `<!doctype html><html><head><meta charset="utf-8"></head><body><div id="donde"></div>
      <script src="${pathToFileURL(mermaidRuntimePath).href}"></script>
      <script>
      const sources = ${safeSources};
      window.__veraDiagrams = (async () => {
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'default', fontFamily: 'IBM Plex Sans, sans-serif' });
        const results = [];
        for (let index = 0; index < sources.length; index += 1) {
          try {
            const { svg } = await mermaid.render('vera-electron-d' + index, sources[index], document.getElementById('donde'));
            results.push({ svg });
          } catch (error) {
            results.push({ error: error && error.message ? String(error.message) : 'no compila' });
          }
        }
        return results;
      })();
      </script></body></html>`, 'utf8');
    await renderer.loadFile(page);
    const results = await renderer.webContents.executeJavaScript('window.__veraDiagrams', true) as Array<{
      svg?: unknown; error?: unknown;
    }>;
    sources.forEach((source, index) => {
      const result = results[index];
      if (typeof result?.svg === 'string') made.set(source, { svg: result.svg });
      else made.set(source, { error: typeof result?.error === 'string' ? result.error : 'el compositor no devolvió el dibujo' });
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    for (const source of sources) made.set(source, { error: reason });
  } finally {
    if (!renderer.isDestroyed()) renderer.destroy();
    await rm(workshop, { recursive: true, force: true });
  }
  return made;
};

const secureConectaStore = (): SecureConectaStore => ({
  available: () =>
    safeStorage.isEncryptionAvailable() &&
    (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
  read: () => {
    if (!existsSync(conectaSecretPath) || !safeStorage.isEncryptionAvailable()) return null;
    try {
      return JSON.parse(safeStorage.decryptString(readFileSync(conectaSecretPath))) as ConectaState;
    } catch {
      return null;
    }
  },
  write: (state) => {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('no hay almacén seguro disponible');
    mkdirSync(dirname(conectaSecretPath), { recursive: true });
    writeFileSync(conectaSecretPath, safeStorage.encryptString(JSON.stringify(state)), { mode: 0o600 });
  },
  clear: () => {
    if (existsSync(conectaSecretPath)) unlinkSync(conectaSecretPath);
  },
});

interface LibrarianSecretState {
  apiKey: string;
  endpoint: string;
  model: string;
}

const secureSecretStorageAvailable = (): boolean =>
  safeStorage.isEncryptionAvailable() &&
  (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text');

const writeLibrarianSecret = (state: LibrarianSecretState): void => {
  if (!secureSecretStorageAvailable()) {
    throw new Error('este equipo no ofrece un almacén seguro para la clave de inferencia');
  }
  mkdirSync(dirname(librarianSecretPath), { recursive: true });
  writeFileSync(librarianSecretPath, safeStorage.encryptString(JSON.stringify(state)), { mode: 0o600 });
};

const desktopVoicePaths = (): VoiceRuntimePaths => {
  const kokoro = join(voiceRuntimeRoot, 'kokoro');
  return {
    ffmpeg: '',
    speechToTextEngine: process.platform === 'win32'
      ? ''
      : join(voiceRuntimeRoot, 'whisper/source/build/bin/whisper-cli'),
    speechToTextModel: process.platform === 'win32'
      ? 'small'
      : join(voiceRuntimeRoot, 'whisper/ggml-small.bin'),
    speechToTextLanguage: 'es',
    textToSpeechPython: join(kokoro, 'venv/bin/python'),
    textToSpeechWorker: join(voiceSetupRoot, 'tts-worker.py'),
    textToSpeechModelRoot: join(kokoro, 'model'),
    textToSpeechVoice: 'em_alex',
    textToSpeechCacheRoot: join(kokoro, 'cache'),
  };
};

const writeInitialVoiceConfiguration = (prepared: { speechToText: boolean; textToSpeech: boolean }): void => {
  mkdirSync(dirname(voiceConfigurationPath), { recursive: true });
  writeFileSync(voiceConfigurationPath, `${JSON.stringify({
    enabled: prepared.speechToText || prepared.textToSpeech,
    speechToText: prepared.speechToText,
    textToSpeech: prepared.textToSpeech,
    paths: desktopVoicePaths(),
  }, null, 2)}\n`, { mode: 0o600 });
};

const prepareLocalVoice = (): Promise<void> => new Promise((resolve, reject) => {
  if (process.platform === 'win32') {
    reject(new Error('la preparación automática de voz todavía no está disponible en Windows'));
    return;
  }
  const script = join(voiceSetupRoot, 'setup-local-voice.sh');
  if (!existsSync(script)) {
    reject(new Error('esta edición no contiene el preparador de voz local'));
    return;
  }
  const child = spawn('/usr/bin/env', ['bash', script, voiceRuntimeRoot], {
    env: { ...process.env, VERA_TTS_RUNTIME: join(voiceRuntimeRoot, 'kokoro') },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let error = '';
  child.stderr?.on('data', (chunk: Buffer) => { error = `${error}${chunk.toString('utf8')}`.slice(-8_000); });
  child.once('error', reject);
  child.once('exit', (code) => {
    if (code === 0) resolve();
    else reject(new Error(error.trim() || `el preparador de voz terminó con código ${String(code)}`));
  });
});

const readLibrarianSecret = (): LibrarianSecretState | null => {
  if (!safeStorage.isEncryptionAvailable()) {
    recordDiagnostic('librarian-secret', 'El almacén cifrado del sistema no está disponible.');
    return null;
  }
  for (const path of [librarianSecretPath, legacyLibrarianSecretPath]) {
    if (!existsSync(path)) continue;
    try {
      const parsed = JSON.parse(safeStorage.decryptString(readFileSync(path))) as Partial<LibrarianSecretState>;
      if (typeof parsed.apiKey !== 'string' || parsed.apiKey.trim() === '') continue;
      const state = {
        apiKey: parsed.apiKey,
        endpoint: typeof parsed.endpoint === 'string' ? parsed.endpoint : '',
        model: typeof parsed.model === 'string' ? parsed.model : '',
      };
      if (path === legacyLibrarianSecretPath && path !== librarianSecretPath) {
        writeLibrarianSecret(state);
        recordDiagnostic('librarian-secret', 'La credencial local se migró desde la ubicación antigua del dispositivo.');
      }
      return state;
    } catch {
      recordDiagnostic('librarian-secret', path === legacyLibrarianSecretPath
        ? 'La biblioteca contiene una credencial cifrada por otro dispositivo; debe guardarse nuevamente en este equipo.'
        : 'La credencial local no pudo descifrarse en este dispositivo.');
    }
  }
  recordDiagnostic('librarian-secret', 'No hay una credencial local configurada para el agente de biblioteca.');
  return null;
};

const applyLibrarianSecret = (state: LibrarianSecretState | null): void => {
  delete process.env['VERA_OPENAI_MODELS'];
  delete process.env['VERA_GEMINI_MODELS'];
  delete process.env['OPENAI_BASE_URL'];
  if (state === null) {
    delete process.env['VERA_LIBRARIAN_API_KEY'];
    return;
  }
  process.env['VERA_LIBRARIAN_API_KEY'] = state.apiKey;
  if (state.model.startsWith('gemini:')) {
    process.env['VERA_GEMINI_MODELS'] = state.model.slice('gemini:'.length).trim();
  } else {
    if (state.endpoint.trim() !== '') process.env['OPENAI_BASE_URL'] = state.endpoint.trim();
    if (state.model.trim() !== '') process.env['VERA_OPENAI_MODELS'] = state.model.replace(/^openai:/, '').trim();
  }
};

const databaseExists = (): boolean => existsSync(databasePath) && statSync(databasePath).size > 0;

const desktopVoiceConfiguration = (): VoiceConfiguration => {
  let speech: SpeechSynthesizer | null = null;
  let speechIdentity = '';
  const speechOptions = (paths: VoiceRuntimePaths) => ({
    cacheRoot: paths.textToSpeechCacheRoot,
    python: paths.textToSpeechPython,
    worker: paths.textToSpeechWorker,
    modelRoot: paths.textToSpeechModelRoot,
    voice: paths.textToSpeechVoice,
  });
  return new VoiceConfiguration({
    path: voiceConfigurationPath,
    defaults: { enabled: false, speechToText: false, textToSpeech: false },
    defaultPaths: desktopVoicePaths(),
    diagnoseSpeechToText: async (paths) => {
      const found = await transcriberDiagnosis({
        ...(paths.ffmpeg === '' ? {} : { ffmpeg: paths.ffmpeg }),
        ...(paths.speechToTextEngine === '' ? {} : { command: paths.speechToTextEngine }),
        model: paths.speechToTextModel,
        language: paths.speechToTextLanguage,
      });
      return {
        ready: found.ready,
        engine: found.dialect ?? 'Whisper',
        language: paths.speechToTextLanguage,
        paths: { ffmpeg: found.ffmpeg, engine: found.whisper, model: found.model },
        missing: [
          ...(found.ffmpeg === null ? ['ffmpeg'] : []),
          ...(found.whisper === null ? ['whisper.cpp'] : []),
          ...(found.model === null ? ['modelo'] : []),
        ],
      };
    },
    diagnoseTextToSpeech: (paths) => {
      const found = speechDiagnosis(speechOptions(paths));
      return {
        ready: found.ready,
        engine: 'Kokoro',
        voice: found.voice,
        paths: { python: found.python, worker: found.worker, model: found.modelRoot },
        missing: found.missing,
      };
    },
    transcribe: (audio, paths) => transcribeAudio(audio, {
      ...(paths.ffmpeg === '' ? {} : { ffmpeg: paths.ffmpeg }),
      ...(paths.speechToTextEngine === '' ? {} : { command: paths.speechToTextEngine }),
      model: paths.speechToTextModel,
      language: paths.speechToTextLanguage,
    }),
    speak: (text, paths, signal) => {
      const options = speechOptions(paths);
      const identity = JSON.stringify(options);
      if (speech === null || speechIdentity !== identity) {
        speech?.close();
        speech = createLocalSpeech(options);
        speechIdentity = identity;
      }
      return speech.speak(text, signal);
    },
    close: () => { speech?.close(); speech = null; speechIdentity = ''; },
  });
};

async function startVera(initialPath = '/'): Promise<void> {
  if (running === null) {
    recordDiagnostic('startup', `Vera ${app.getVersion()} · biblioteca ${dataRoot} · base ${databasePath}`);
    applyLibrarianSecret(readLibrarianSecret());
    // El starter es un registro versionado e idempotente. Al abrir una memoria
    // existente aplica únicamente las adiciones de la distribución nueva; no
    // vuelve a crear ni pisa operaciones que esa memoria ya recibió.
    const { initializeStarterMemory } = await import('../../server/src/starter-memory.ts');
    initializeStarterMemory({ databasePath });
    const { listen } = await import('../../server/src/server.ts');
    mkdirSync(dirname(databasePath), { recursive: true });
    mkdirSync(objectsRoot, { recursive: true });
    try {
      running = listen({
        port: PORT,
        host: '127.0.0.1',
        databasePath,
        diagnosticLogPath,
        objectsRoot,
        webRoot,
        voiceConfiguration: desktopVoiceConfiguration(),
        pdfRenderer: renderPdfWithElectron,
        diagramRenderer: renderDiagramsWithElectron,
        localMcpHandler: createMCPHandler(LOCAL_VERA_URL),
        mcpStatusOrigin: LOCAL_VERA_URL,
        conectaHealthUrl: VERA_CONECTA_HEALTH_URL,
      });
      recordDiagnostic('server', 'El servidor local de Vera quedó escuchando.');
    } catch (error) {
      recordDiagnostic('server-error', error instanceof Error ? error.stack ?? error.message : String(error));
      throw error;
    }
  }
  if (conecta === null) {
    conecta = new DesktopConecta(secureConectaStore(), LOCAL_VERA_URL, (status) => {
      window?.webContents.send('vera-conecta:status', status);
    });
    conecta.start();
  }
  await window?.loadURL(desktopEntryUrl(LOCAL_VERA_URL, initialPath, app.getVersion()));
}

async function closeVera(): Promise<void> {
  conecta?.stop();
  conecta = null;
  const server = running;
  running = null;
  await server?.close();
}

async function enableAutomaticUpdates(): Promise<void> {
  // La edición Catalina queda fijada a un runtime fuera de soporte. Nunca debe
  // reemplazarse sola por una release que ese sistema no abre.
  if (!automaticUpdateEnvironment()) return;

  /*
   * electron-updater es CommonJS. En el paquete ESM, Node puede exponerlo como
   * exportación nombrada o debajo de `default` según la plataforma y la versión
   * del cargador. Tratar una forma como universal dejó `autoUpdater` indefinido
   * en macOS y convirtió una capacidad secundaria en otro bloqueo de arranque.
   */
  const updaterModule = await import('electron-updater');
  const autoUpdater = updaterModule.autoUpdater ?? updaterModule.default?.autoUpdater;
  if (autoUpdater === undefined) {
    console.warn('La actualización automática no está disponible en este paquete.');
    return;
  }
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowPrerelease = false;

  autoUpdater.on('error', (error) => {
    window?.setProgressBar(-1);
    console.error('No se pudo actualizar VERA:', error);
    if (downloadingUpdate) {
      downloadingUpdate = false;
      void showMessage({
        type: 'warning',
        title: 'La actualización no se descargó',
        message: 'Vera sigue funcionando con la versión instalada.',
        detail: 'Comprueba la conexión y vuelve a intentarlo en la próxima comprobación.',
        buttons: ['Entendido'],
        noLink: true,
      });
    }
  });
  autoUpdater.on('download-progress', ({ percent }) => {
    window?.setProgressBar(Math.max(0, Math.min(1, percent / 100)));
  });
  autoUpdater.on('update-available', async ({ version }) => {
    const choice = await showMessage({
      type: 'info',
      title: 'Actualización disponible',
      message: `Vera ${version} está disponible`,
      detail: 'Puedes descargarla ahora y seguir usando Vera mientras termina.',
      buttons: ['Descargar', 'Más tarde'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (choice.response === 0) {
      downloadingUpdate = true;
      try {
        await autoUpdater.downloadUpdate();
      } catch (error) {
        downloadingUpdate = false;
        console.error('No se pudo iniciar la descarga de VERA:', error);
      }
    }
  });
  autoUpdater.on('update-downloaded', async ({ version }) => {
    downloadingUpdate = false;
    window?.setProgressBar(-1);
    installDownloadedUpdate = () => autoUpdater.quitAndInstall(false, true);
    const choice = await showMessage({
      type: 'info',
      title: 'Actualización preparada',
      message: `Vera ${version} está lista para instalarse`,
      detail: 'La memoria está separada del programa y no será reemplazada.',
      buttons: ['Reiniciar e instalar', 'Instalar al cerrar'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    installOnQuit = true;
    if (choice.response === 0) app.quit();
  });

  const check = (): void => {
    void autoUpdater.checkForUpdates().catch((error: unknown) => {
      console.error('No se pudo comprobar si hay una actualización:', error);
    });
  };
  setTimeout(check, 10_000).unref();
  updateTimer = setInterval(check, UPDATE_CHECK_INTERVAL_MS);
  updateTimer.unref();
}

function createWindow(): void {
  window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 560,
    title: 'Vera',
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('did-fail-load', (_event, code, description, url) => {
    recordDiagnostic('renderer-load-error', `${code} · ${description} · ${url}`);
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    recordDiagnostic('renderer-gone', `${details.reason} · ${details.exitCode}`);
  });

  installApplicationMenu();

  if (databaseExists()) void startVera();
  else void window.loadFile(setupPage);
}

async function handleVeraLink(raw: string): Promise<void> {
  let url: URL;
  try { url = new URL(raw); } catch { return; }
  if (url.protocol !== 'vera:' || url.hostname !== 'conecta' || url.pathname !== '/authorize') return;
  const requestId = url.searchParams.get('request');
  if (requestId === null || !/^[A-Za-z0-9_-]{32,128}$/.test(requestId)) return;
  if (!databaseExists()) {
    await showMessage({
      type: 'warning', title: 'VERA todavía no está preparada',
      message: 'Termina la instalación de VERA antes de autorizar una aplicación.',
    });
    return;
  }
  await startVera();
  window?.show();
  window?.focus();
  if (conecta === null || conecta.status().installationId === null) {
    await showMessage({
      type: 'warning', title: 'Activa VERA Conecta',
      message: 'Activa VERA Conecta en Conexiones y vuelve a intentarlo.',
    });
    return;
  }
  try {
    const pending = await conecta.oauthRequest(requestId);
    const readableScopes = pending.scopes.map((scope) =>
      scope === 'read' ? 'leer tu biblioteca' : scope === 'write' ? 'escribir con identidad y procedencia'
        : scope === 'delete' ? 'descartar contenido autorizado' : scope
    ).join('\n• ');
    const choice = await showMessage({
      type: 'question',
      title: 'Autorizar acceso a VERA',
      message: `${pending.label} solicita acceso a esta VERA`,
      detail: `• ${readableScopes}\n\nPodrás revocarlo desde VERA: Conexiones.`,
      buttons: ['Permitir', 'Denegar', 'Ahora no'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    if (choice.response === 2) return;
    await conecta.decideOAuth(requestId, choice.response === 0 ? 'aprobar' : 'denegar');
  } catch (error) {
    await showMessage({
      type: 'error', title: 'No pudimos autorizar la aplicación',
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

const windowsLibraryCandidates = () => uniqueLibraries([
  systemDataRoot,
  join(app.getPath('downloads'), 'VeraData'),
  ...(rememberedDataRoot === null ? [] : [rememberedDataRoot]),
]);

const libraryLabel = (root: string): string => root.toLowerCase() === systemDataRoot.toLowerCase()
  ? 'Biblioteca instalada' : root.toLowerCase().includes('\\downloads\\')
    ? 'Biblioteca de Descargas' : 'Biblioteca elegida';

async function chooseWindowsLibraryAtStartup(): Promise<boolean> {
  if (process.platform !== 'win32' || portableRoot !== undefined || declaredDataRoot ||
    librarySelectionPath === null || rememberedDataRoot !== null) return true;
  const candidates = windowsLibraryCandidates();
  if (candidates.length < 2) {
    if (candidates.length === 1) await writeLibrarySelection(librarySelectionPath, candidates[0]!.root);
    return true;
  }
  const buttons = candidates.map((candidate) => libraryLabel(candidate.root));
  buttons.push('Salir sin elegir');
  const choice = await dialog.showMessageBox({
    type: 'warning',
    title: 'Vera encontró dos bibliotecas',
    message: 'Elige cuál abrir. Vera no fusionará ni reemplazará memoria en silencio.',
    detail: candidates.map((candidate) =>
      `${libraryLabel(candidate.root)} · ${new Date(candidate.modifiedAt).toLocaleString('es-CL')} · ${candidate.root}`)
      .join('\n\n'),
    buttons,
    defaultId: 0,
    cancelId: buttons.length - 1,
    noLink: true,
  });
  const selected = candidates[choice.response];
  if (selected === undefined) { app.quit(); return false; }
  await writeLibrarySelection(librarySelectionPath, selected.root);
  if (selected.root.toLowerCase() !== dataRoot.toLowerCase()) {
    app.relaunch(); app.exit(0); return false;
  }
  return true;
}

ipcMain.handle('vera:initialize', async (_event, rawInput: unknown) => {
  if (typeof rawInput !== 'object' || rawInput === null) {
    throw new Error('La constitución de la biblioteca está incompleta.');
  }
  const input = rawInput as Record<string, unknown>;
  if (typeof input.personName !== 'string' || input.personName.trim().length < 2) {
    throw new Error('Escribe el nombre con que firmarás esta memoria.');
  }
  if (typeof input.libraryName !== 'string' || input.libraryName.trim().length < 2) {
    throw new Error('Escribe el nombre de la biblioteca.');
  }
  if (input.profile !== 'personal' && input.profile !== 'collective') {
    throw new Error('Elige si la biblioteca es personal o colectiva.');
  }
  if (typeof input.ownerLibrarianName !== 'string' || input.ownerLibrarianName.trim().length < 2) {
    throw new Error('Escribe el nombre de la bibliotecaria.');
  }
  if (input.profile === 'collective' &&
    (typeof input.initialCollectiveSurfaceName !== 'string' ||
      input.initialCollectiveSurfaceName.trim().length < 2)) {
    throw new Error('La biblioteca colectiva necesita una primera superficie compartida.');
  }
  if (input.inferenceChoice !== 'later' && input.inferenceChoice !== 'configure') {
    throw new Error('Elige si configurarás ahora la inferencia de la bibliotecaria.');
  }
  if (input.voiceChoice !== 'later' && input.voiceChoice !== 'install') {
    throw new Error('Elige si prepararás ahora la voz local.');
  }
  if (databaseExists()) throw new Error('Esta memoria ya fue inicializada.');
  let inference: 'deferred' | 'configured' = 'deferred';
  let inferenceEndpoint = '';
  let inferenceModel = '';
  if (input.inferenceChoice === 'configure') {
    if (input.librarianRuntime === null || typeof input.librarianRuntime !== 'object') {
      throw new Error('La configuración remota de la bibliotecaria está incompleta.');
    }
    const runtime = input.librarianRuntime as Record<string, unknown>;
    const apiKey = typeof runtime.apiKey === 'string' ? runtime.apiKey.trim() : '';
    const endpoint = typeof runtime.endpoint === 'string' ? runtime.endpoint.trim() : '';
    const model = typeof runtime.model === 'string' ? runtime.model.trim() : '';
    if (apiKey === '') throw new Error('La clave de inferencia está vacía.');
    writeLibrarianSecret({ apiKey, endpoint, model });
    inference = 'configured';
    inferenceEndpoint = endpoint;
    inferenceModel = model;
  }
  let voice: 'deferred' | 'configured' | 'unavailable' | 'failed' = 'deferred';
  let preparedVoice = { speechToText: false, textToSpeech: false };
  if (input.voiceChoice === 'install') {
    if (process.platform === 'win32') {
      const found = await transcriberDiagnosis({ model: 'small' });
      if (found.ready) {
        preparedVoice = { speechToText: true, textToSpeech: false };
        voice = 'configured';
      } else voice = 'unavailable';
    } else {
      try {
        await prepareLocalVoice();
        preparedVoice = { speechToText: true, textToSpeech: true };
        voice = 'configured';
      } catch (error) {
        console.error('No se pudo preparar la voz local durante la instalación:', error);
        voice = 'failed';
      }
    }
  }
  writeInitialVoiceConfiguration(preparedVoice);
  const name = input.personName.trim();
  const { initializeStarterMemory } = await import('../../server/src/starter-memory.ts');
  initializeStarterMemory({
    databasePath,
    owner: { id: `participant:${randomUUID()}`, name },
    libraryName: input.libraryName.trim(),
    profile: input.profile,
    ownerLibrarianName: input.ownerLibrarianName.trim(),
    ...(input.profile === 'collective'
      ? { initialCollectiveSurfaceName: (input.initialCollectiveSurfaceName as string).trim() }
      : {}),
    installation: { inference, voice, inferenceEndpoint, inferenceModel },
  });
  await startVera('/p/page:starter-installation-day');
  return { ok: true };
});

ipcMain.handle('vera:system-name', () => userInfo().username);
ipcMain.handle('vera:setup-capabilities', async () => {
  const existingVoice = await transcriberDiagnosis(process.platform === 'win32' ? { model: 'small' } : {});
  return {
    secureStorage: secureSecretStorageAvailable(),
    localVoiceInstaller: process.platform !== 'win32' && existsSync(join(voiceSetupRoot, 'setup-local-voice.sh')),
    existingSpeechToText: existingVoice.ready,
    platform: process.platform,
  };
});
ipcMain.handle('vera-updates:status', () => ({
  currentVersion: app.getVersion(),
  automaticInstallation: automaticUpdateEnvironment(),
  releaseUrl: VERA_RELEASES_URL,
}));
ipcMain.handle('vera-updates:check', () => checkLatestDesktopRelease());
ipcMain.handle('vera-updates:open-release', async (_event, rawUrl: unknown) => {
  if (typeof rawUrl !== 'string' || !rawUrl.startsWith(`${VERA_RELEASES_URL}/`)) {
    throw new Error('La dirección de la release no pertenece a Vera.');
  }
  await shell.openExternal(rawUrl);
  return { opened: true };
});
ipcMain.handle('vera-conecta:status', () => conecta?.status() ?? {
  status: 'desactivado', installationId: null, secureStorage: false,
});
ipcMain.handle('vera-conecta:pair', async (_event, relayUrl: unknown) => {
  if (typeof relayUrl !== 'string' || !/^https?:\/\//.test(relayUrl)) {
    throw new Error('La dirección de Vera Conecta no es válida.');
  }
  if (conecta === null) throw new Error('Vera todavía no está iniciada.');
  return conecta.pair(relayUrl);
});
ipcMain.handle('vera-conecta:forget', () => conecta?.forget());
ipcMain.handle('vera-conecta:clients', () => conecta?.clients() ?? []);
ipcMain.handle('vera-conecta:authorize-client', async (_event, label: unknown, scopes: unknown) => {
  if (typeof label !== 'string' || !Array.isArray(scopes) || !scopes.every((scope) => typeof scope === 'string')) {
    throw new Error('La autorización remota no es válida.');
  }
  if (conecta === null) throw new Error('Vera todavía no está iniciada.');
  return conecta.authorizeClient(label, scopes);
});
ipcMain.handle('vera-conecta:revoke-client', async (_event, principalId: unknown) => {
  if (typeof principalId !== 'string' || principalId === '') throw new Error('El cliente remoto no es válido.');
  if (conecta === null) throw new Error('Vera todavía no está iniciada.');
  await conecta.revokeClient(principalId);
  return { ok: true };
});

ipcMain.handle('vera-librarian-secret:status', () => ({
  available: readLibrarianSecret() !== null,
  secureStorage: secureSecretStorageAvailable(),
}));
ipcMain.handle('vera-librarian-secret:save', (_event, raw: unknown) => {
  if (raw === null || typeof raw !== 'object') throw new Error('la configuración del secreto está incompleta');
  const input = raw as Record<string, unknown>;
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const endpoint = typeof input.endpoint === 'string' ? input.endpoint.trim() : '';
  const model = typeof input.model === 'string' ? input.model.trim() : '';
  if (apiKey === '') throw new Error('la clave de inferencia está vacía');
  const state = { apiKey, endpoint, model };
  writeLibrarianSecret(state);
  applyLibrarianSecret(state);
  return { available: true, secureStorage: true };
});
ipcMain.handle('vera-librarian-secret:clear', () => {
  if (existsSync(librarianSecretPath)) unlinkSync(librarianSecretPath);
  applyLibrarianSecret(null);
  return { available: false, secureStorage: safeStorage.isEncryptionAvailable() };
});
ipcMain.handle('vera-librarian-secret:ollama', async () => {
  try {
    const [versionResponse, tagsResponse] = await Promise.all([
      fetch('http://127.0.0.1:11434/api/version', { signal: AbortSignal.timeout(5_000) }),
      fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(5_000) }),
    ]);
    if (!versionResponse.ok || !tagsResponse.ok) throw new Error('Ollama no respondió correctamente');
    const version = await versionResponse.json() as { version?: unknown };
    const tags = await tagsResponse.json() as { models?: Array<{ name?: unknown }> };
    const models = (tags.models ?? []).map((model) => model.name)
      .filter((name): name is string => typeof name === 'string' && name.trim() !== '');
    return {
      endpoint: 'http://127.0.0.1:11434/v1',
      version: typeof version.version === 'string' ? version.version : 'desconocida',
      models: [...new Set(models)].sort(),
    };
  } catch {
    throw new Error('No encuentro Ollama local. Ábrelo, espera que termine de cargar y vuelve a detectar.');
  }
});
ipcMain.handle('vera-librarian-secret:ollama-test', async (_event, rawModel: unknown) => {
  const model = typeof rawModel === 'string' ? rawModel.trim() : '';
  if (model === '') throw new Error('Elige un modelo de Ollama.');
  try {
    const response = await fetch('http://127.0.0.1:11434/v1/chat/completions', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ollama' },
      body: JSON.stringify({
        model, messages: [{ role: 'user', content: 'Responde solamente: listo' }], max_tokens: 8, temperature: 0,
      }),
      signal: AbortSignal.timeout(180_000),
    });
    const raw = await response.text();
    if (!response.ok) throw new Error(raw.trim() || `HTTP ${response.status}`);
    const body = JSON.parse(raw) as { choices?: Array<{ message?: { content?: string } }> };
    if ((body.choices?.[0]?.message?.content ?? '').trim() === '') throw new Error('Ollama no devolvió texto');
    return { ready: true, route: '/v1/chat/completions' };
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'error desconocido';
    throw new Error(`Ollama encontró ${model}, pero no pudo inferir: ${detail}`);
  }
});

ipcMain.handle('vera-library-location:status', () => ({
  current: resolve(dataRoot),
  system: resolve(systemDataRoot),
  portable: portableRoot !== undefined,
  candidates: process.platform === 'win32' ? windowsLibraryCandidates().map((candidate) => ({
    ...candidate, label: libraryLabel(candidate.root), current: candidate.root.toLowerCase() === resolve(dataRoot).toLowerCase(),
  })) : [],
}));
ipcMain.handle('vera-library-location:select', async (_event, rawRoot: unknown) => {
  if (process.platform !== 'win32' || librarySelectionPath === null || portableRoot !== undefined) {
    throw new Error('La selección de biblioteca pertenece a Vera instalada en Windows.');
  }
  const root = typeof rawRoot === 'string' ? resolve(rawRoot) : '';
  if (!windowsLibraryCandidates().some((candidate) => candidate.root.toLowerCase() === root.toLowerCase())) {
    throw new Error('La ubicación elegida no es una biblioteca Vera detectada.');
  }
  await writeLibrarySelection(librarySelectionPath, root);
  if (root.toLowerCase() !== resolve(dataRoot).toLowerCase()) {
    setTimeout(() => { app.relaunch(); app.quit(); }, 100).unref();
  }
  return { selected: root, relaunching: root.toLowerCase() !== resolve(dataRoot).toLowerCase() };
});
ipcMain.handle('vera-library-location:migrate-to-system', async () => {
  if (process.platform !== 'win32' || librarySelectionPath === null || portableRoot !== undefined) {
    throw new Error('Abre la Vera instalada para trasladar su biblioteca.');
  }
  if (resolve(dataRoot).toLowerCase() === resolve(systemDataRoot).toLowerCase()) {
    throw new Error('Esta biblioteca ya está en la ubicación durable de Windows.');
  }
  await closeVera();
  try {
    const result = await migrateLibrary(dataRoot, systemDataRoot);
    await writeLibrarySelection(librarySelectionPath, result.root);
    setTimeout(() => { app.relaunch(); app.quit(); }, 150).unref();
    return { ...result, relaunching: true };
  } catch (error) {
    // Una copia fallida no debe convertir el selector de biblioteca en una
    // forma indirecta de apagar Vera. La raíz original sigue intacta y vuelve
    // a abrirse en la misma ventana para poder continuar trabajando.
    await startVera();
    throw error;
  }
});

ipcMain.handle('vera-external-editing:open', async (_event, raw: unknown) => {
  if (raw === null || typeof raw !== 'object') throw new Error('la sesión externa no es válida');
  const input = raw as Partial<DesktopExternalEditInput>;
  if (
    typeof input.sessionId !== 'string'
    || typeof input.fileName !== 'string'
    || typeof input.content !== 'string'
    || input.manifest === null
    || typeof input.manifest !== 'object'
  ) throw new Error('la sesión externa está incompleta');
  return externalEditing.open(input as DesktopExternalEditInput);
});
ipcMain.handle('vera-external-editing:read', (_event, sessionId: unknown) => {
  if (typeof sessionId !== 'string') throw new Error('la sesión externa no es válida');
  return externalEditing.read(sessionId);
});
ipcMain.handle('vera-external-editing:close', (_event, sessionId: unknown, status: unknown) => {
  if (typeof sessionId !== 'string' || (status !== 'accepted' && status !== 'discarded')) {
    throw new Error('el cierre de la sesión externa no es válido');
  }
  return externalEditing.close(sessionId, status);
});
ipcMain.handle('vera-external-editing:editors', () => readExternalEditors());
ipcMain.handle('vera-external-editing:choose-editor', async (_event, key: unknown) => {
  if (typeof key !== 'string' || !EXTERNAL_EDITOR_KEYS.has(key)) {
    throw new Error('el tipo de editor externo no es válido');
  }
  const chosen = await dialog.showOpenDialog({
    title: 'Elegir aplicación externa',
    properties: ['openFile'],
  });
  if (chosen.canceled || chosen.filePaths[0] === undefined) return readExternalEditors();
  const editors = readExternalEditors();
  editors[key] = chosen.filePaths[0];
  writeExternalEditors(editors);
  return editors;
});
ipcMain.handle('vera-external-editing:clear-editor', (_event, key: unknown) => {
  if (typeof key !== 'string' || !EXTERNAL_EDITOR_KEYS.has(key)) {
    throw new Error('el tipo de editor externo no es válido');
  }
  const editors = readExternalEditors();
  delete editors[key];
  writeExternalEditors(editors);
  return editors;
});

ipcMain.handle('vera-voice:choose-path', async (_event, kind: unknown) => {
  const choices = {
    ffmpeg: { title: 'Elegir ffmpeg', directory: false },
    speechToTextEngine: { title: 'Elegir whisper.cpp', directory: false },
    speechToTextModel: { title: 'Elegir modelo de transcripción', directory: false },
    textToSpeechPython: { title: 'Elegir intérprete de Python', directory: false },
    textToSpeechWorker: { title: 'Elegir worker de síntesis', directory: false },
    textToSpeechModelRoot: { title: 'Elegir carpeta del modelo de voz', directory: true },
    textToSpeechCacheRoot: { title: 'Elegir carpeta de caché de voz', directory: true },
  } as const;
  if (typeof kind !== 'string' || !(kind in choices)) {
    throw new Error('el componente de voz no es válido');
  }
  const choice = choices[kind as keyof typeof choices];
  const chosen = await dialog.showOpenDialog({
    title: choice.title,
    properties: [choice.directory ? 'openDirectory' : 'openFile'],
  });
  return chosen.canceled ? null : chosen.filePaths[0] ?? null;
});

app.on('open-url', (event, url) => {
  event.preventDefault();
  if (app.isReady()) void handleVeraLink(url);
  else pendingDeepLinks.push(url);
});

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) app.quit();
else app.on('second-instance', (_event, argv) => {
  const link = argv.find((argument) => argument.startsWith('vera://'));
  if (link !== undefined) void handleVeraLink(link);
  window?.show();
  window?.focus();
});

app.whenReady().then(async () => {
  if (!singleInstance) return;
  if (app.isPackaged) app.setAsDefaultProtocolClient('vera');
  if (!await chooseWindowsLibraryAtStartup()) return;
  createWindow();
  const initialLink = process.argv.find((argument) => argument.startsWith('vera://'));
  if (initialLink !== undefined) pendingDeepLinks.push(initialLink);
  for (const link of pendingDeepLinks.splice(0)) await handleVeraLink(link);
  void enableAutomaticUpdates();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', (event) => {
  if (preparingQuit) return;
  if (running === null && !(installOnQuit && installDownloadedUpdate !== null)) return;

  event.preventDefault();
  preparingQuit = true;
  externalEditing.stopAll();
  if (updateTimer !== null) clearInterval(updateTimer);
  void closeVera().finally(() => {
    if (installOnQuit && installDownloadedUpdate !== null) installDownloadedUpdate();
    else app.quit();
  });
});
