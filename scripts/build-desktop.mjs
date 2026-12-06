import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const outdir = 'dist/desktop';
const desktopWeb = 'dist/desktop-web';
const desktopBuild = `${desktopWeb}/build`;
if (!existsSync(`${desktopWeb}/index.html`) || !existsSync(desktopBuild)) {
  throw new Error('falta la generación web limpia de Desktop');
}
if (!readdirSync(desktopBuild).some((name) => /^renderD4-.*\.js$/.test(name))) {
  throw new Error('la generación web de Desktop no contiene el lente D4');
}
const legacySqlite = process.env['VERA_LEGACY_SQLITE'] === '1';
const target = process.env['VERA_DESKTOP_NODE_TARGET'] ?? 'node24';
const legacySqlitePath = fileURLToPath(new URL('./sqlite-legacy.mjs', import.meta.url));
const legacySqlitePlugin = {
  name: 'legacy-sqlite',
  setup(build) {
    build.onResolve({ filter: /^node:sqlite$/ }, () => ({ path: legacySqlitePath }));
  },
};

rmSync(outdir, { recursive: true, force: true });
mkdirSync(outdir, { recursive: true });

await build({
  entryPoints: ['packages/desktop/src/main.ts'],
  outfile: `${outdir}/main.mjs`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target,
  external: ['electron', 'electron-updater', ...(legacySqlite ? ['better-sqlite3'] : [])],
  plugins: legacySqlite ? [legacySqlitePlugin] : [],
  banner: legacySqlite ? { js: "process.env.VERA_LEGACY_DESKTOP = '1';" } : undefined,
  sourcemap: true,
});

await build({
  entryPoints: ['packages/desktop/src/preload.ts'],
  outfile: `${outdir}/preload.cjs`,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target,
  external: ['electron'],
  sourcemap: true,
});

copyFileSync('packages/desktop/src/setup.html', `${outdir}/setup.html`);
// pdf.js resuelve su trabajador junto al bundle que lo invoca. Esbuild incluye
// el lector, pero no copia este módulo cargado dinámicamente; sin él, cualquier
// PDF válido termina en el diagnóstico genérico de OCR del importador.
copyFileSync(
  'node_modules/pdf-parse/dist/pdf-parse/esm/pdf.worker.mjs',
  `${outdir}/pdf.worker.mjs`,
);
