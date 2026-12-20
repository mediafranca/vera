import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { VeraGraph } from '@vera/core';
import type { Change } from '@vera/core';
import {
  projectPublicSite,
  projectPublicSiteAtomically,
  publicPathFor,
} from '../src/public-projection.ts';

const OWNER = 'participant:herbert';
const DESIGNS = JSON.stringify({
  format: 'vera.designs',
  version: 2,
  active: 'design:lucienne',
  common: [
    { name: '--font-body', light: "'IBM Plex Sans', system-ui, sans-serif", dark: "'IBM Plex Sans', system-ui, sans-serif" },
    { name: '--text-size', light: '15px', dark: '16px' },
  ],
  designs: [
    {
      id: 'design:vera',
      name: 'Vera Original',
      tokens: [
        { name: '--bg', light: '#e6ebe9', dark: '#2e0024' },
        { name: '--text', light: '#454f6e', dark: '#cde0cf' },
        { name: '--accent', light: '#a84a0b', dark: '#ee895d' },
      ],
    },
    {
      id: 'design:lucienne',
      name: 'Lucienne',
      tokens: [
        { name: '--bg', light: '#e1e1df', dark: '#221b21' },
        { name: '--text', light: '#37483b', dark: '#bec3b3' },
        { name: '--accent', light: '#bf4040', dark: '#fd8a58' },
      ],
    },
  ],
});
const temporary: string[] = [];
const scratch = (): string => {
  const directory = mkdtempSync(join(tmpdir(), 'vera-public-'));
  temporary.push(directory);
  return directory;
};

after(() => {
  for (const directory of temporary) rmSync(directory, { recursive: true, force: true });
});

function graph(): VeraGraph {
  const graph = VeraGraph.create({ name: 'mind' });
  graph.addParticipant({ id: OWNER, name: 'Herbert', kind: 'human' });
  graph.admit(OWNER);
  let sequence = 0;
  const write = (change: Change): string => {
    const outcome = graph.submitOperation({
      originId: `public:${++sequence}`,
      participant: OWNER,
      change,
    });
    if (outcome.status !== 'applied') throw new Error(JSON.stringify(outcome));
    return outcome.subjectId;
  };
  const visible = write({ kind: 'create_page', title: 'Página pública', visibility: 'public' });
  write({
    kind: 'create_block', page: visible, parent: null, position: 0, content: 'Texto <visible>',
  });
  const privatePage = write({
    kind: 'create_page', title: 'Secreto irrepetible', visibility: 'private',
  });
  write({
    kind: 'create_block', page: privatePage, parent: null, position: 0, content: 'No debe salir',
  });
  write({
    kind: 'create_block', page: visible, parent: null, position: 1,
    content: 'Ver [[Secreto irrepetible]]',
  });
  return graph;
}

function publicPage(corpus: VeraGraph): string {
  const page = corpus.pages().find((candidate) => candidate.title === 'Página pública');
  assert.ok(page);
  return page.id;
}

function published(
  corpus: VeraGraph,
  path = 'pagina-publica',
  entryPoint = false,
  transparentBlockTraceability = false,
) {
  const site = corpus.createSite({
    owner: OWNER, title: 'Vera', canonicalDomain: 'https://vera.mediafranca.net',
    transparentBlockTraceability,
  });
  const publication = corpus.publish({
    site: site.id, page: publicPage(corpus), path, participant: OWNER,
  });
  if (entryPoint) {
    corpus.setSiteEntryPoint({ site: site.id, page: publication.page, participant: OWNER });
  }
  return { site, publications: [publication] };
}

describe('proyección pública', () => {
  it('publica todos los diseños y nace con Lucienne sin esperar JavaScript', () => {
    const target = scratch();
    const corpus = graph();
    projectPublicSite(corpus, target, { ...published(corpus), ownerDesignLibrary: DESIGNS });
    const html = readFileSync(join(target, 'index.html'), 'utf8');

    assert.match(html, /<html lang="es" data-design="design:lucienne"/);
    assert.match(html, /--bg:#e1e1df/);
    assert.match(html, /--text:#37483b/);
    assert.match(html, /<option value="design:vera">Vera Original<\/option>/);
    assert.match(html, /<option value="design:lucienne" selected>Lucienne<\/option>/);
    assert.match(html, /aria-label="Diseño"/);
  });

  it('recuerda diseño y esquema del visitante por separado, sin escribir en Vera', () => {
    const target = scratch();
    const corpus = graph();
    projectPublicSite(corpus, target, { ...published(corpus), ownerDesignLibrary: DESIGNS });
    const html = readFileSync(join(target, 'index.html'), 'utf8');

    assert.match(html, /vera\.public\.design/);
    assert.match(html, /vera\.public\.scheme/);
    assert.match(html, /write\(designKey,designInput\.value\)/);
    assert.match(html, /write\(schemeKey,schemeInput\.value\)/);
    assert.doesNotMatch(html, /fetch\(|XMLHttpRequest|\/operations/);
    assert.match(html, /root\.dataset\.design=design\.id/);
    assert.match(html, /root\.dataset\.scheme=scheme/);
  });

  it('no permite que un nombre o token de diseño inyecte HTML o CSS', () => {
    const target = scratch();
    const corpus = graph();
    const malicious = JSON.stringify({
      format: 'vera.designs', version: 2, active: 'bad', common: [],
      designs: [{
        id: 'bad', name: '</select><script>globalThis.pwned=true</script>',
        tokens: [{ name: '--bg', light: 'red;display:none', dark: 'url(https://example.net/x)' }],
      }],
    });
    projectPublicSite(corpus, target, { ...published(corpus), ownerDesignLibrary: malicious });
    const html = readFileSync(join(target, 'index.html'), 'utf8');

    assert.doesNotMatch(html, /<script>globalThis\.pwned/);
    assert.doesNotMatch(html, /display:none|url\(https:/);
  });

  it('genera sólo publicaciones explícitas y escapa su HTML', () => {
    const target = scratch();
    const corpus = graph();
    const summary = projectPublicSite(corpus, target, published(corpus));
    assert.equal(summary.pages, 1);
    assert.deepEqual(readdirSync(target).sort(), ['index.html', 'pagina-publica']);
    const page = readFileSync(join(target, 'pagina-publica', 'index.html'), 'utf8');
    assert.match(page, /<p>Texto &lt;visible&gt;<\/p>/);
    assert.match(page, /https:\/\/vera\.mediafranca\.net\/pagina-publica\//);
  });

  it('lleva el runtime p5 local sólo cuando una página publicada lo usa', () => {
    const target = scratch();
    const corpus = graph();
    const page = publicPage(corpus);
    const created = corpus.submitOperation({
      originId: 'public:p5', participant: OWNER,
      change: {
        kind: 'create_block', page, parent: null, position: 3,
        content: '```p5js\nfunction setup(){ createCanvas(40, 40) }\n```',
      },
    });
    assert.equal(created.status, 'applied');

    const summary = projectPublicSite(corpus, target, published(corpus));
    assert.ok(summary.files.includes('p5.min.js'));
    assert.ok(summary.files.includes('p5-frame.html'));
    assert.ok(readFileSync(join(target, 'p5.min.js')).byteLength > 100_000);
    const frame = readFileSync(join(target, 'p5-frame.html'), 'utf8');
    assert.match(frame, /let reportedHeight = -1/);
    assert.match(frame, /if \(height === reportedHeight\) return/);
    assert.match(frame, /new ResizeObserver\(report\)\.observe\(document\.body\)/);
    assert.match(frame, /new MutationObserver\(report\)\.observe\(document\.body/);
    assert.match(frame, /dataset\.presentation = event\.data\.presentation === true/);
    assert.match(frame, /html\[data-presentation="true"\] canvas\{width:100%!important;height:auto!important;max-width:none;max-height:100%/);
    const publishedPage = readFileSync(join(target, 'pagina-publica', 'index.html'), 'utf8');
    assert.match(publishedPage, /src="\/p5-frame\.html#/);
    assert.match(publishedPage, /frame\.addEventListener\('load', \(\) => send\(frame\)\)/);
    assert.doesNotMatch(publishedPage, /frame\.style\.height = height;\s*send\(frame\)/);
    for (const token of [
      '--bg', '--bg-raised', '--text', '--text-dim', '--rule', '--accent',
      '--node-central', '--node-text', '--link-stroke', '--link-in', '--link-out',
      '--warm', '--voice', '--success', '--warning', '--danger', '--phone-scale',
      '--text-size', '--line-height', '--content-width', '--indent',
      '--font-body', '--font-ui', '--font-mono',
    ]) assert.match(publishedPage, new RegExp(token));
  });

  it('lleva KaTeX y sus fuentes sólo cuando una publicación contiene matemática', () => {
    const target = scratch();
    const corpus = graph();
    const page = publicPage(corpus);
    const created = corpus.submitOperation({
      originId: 'public:math', participant: OWNER,
      change: {
        kind: 'create_block', page, parent: null, position: 3,
        content: '```latex\n\\int_0^1 x^2 \\, dx\n```',
      },
    });
    assert.equal(created.status, 'applied');

    const summary = projectPublicSite(corpus, target, published(corpus));
    assert.ok(summary.files.includes('katex.min.css'));
    assert.ok(summary.files.some((file) => file.startsWith('katex-fonts/KaTeX_Main-Regular.woff2')));
    const css = readFileSync(join(target, 'katex.min.css'), 'utf8');
    assert.match(css, /url\(\/katex-fonts\/KaTeX_Main-Regular\.woff2\)/);
    const publishedPage = readFileSync(join(target, 'pagina-publica', 'index.html'), 'utf8');
    assert.match(publishedPage, /href="\/katex\.min\.css"/);
    assert.match(publishedPage, /class="mathematical-rendered mathematical-display"/);
    assert.match(publishedPage, /mathematical-formula[^}]*color:inherit;background:transparent/);
  });

  it('publica incrustaciones con el mismo consentimiento y gobierno del corpus', () => {
    const target = scratch();
    const corpus = graph();
    const submit = (originId: string, change: Change): string => {
      const result = corpus.submitOperation({ originId, participant: OWNER, change });
      assert.equal(result.status, 'applied');
      return result.status === 'applied' ? result.subjectId : '';
    };
    const governing = submit('public:embeds-page', {
      kind: 'create_page', title: 'VERA: Incrustaciones', visibility: 'private',
    });
    submit('public:embeds-kind', {
      kind: 'set_property', page: governing, propertyKey: 'special-kind', propertyValue: 'embeddings',
    });
    const host = submit('public:embeds-host', {
      kind: 'create_block', page: governing, parent: null, position: 0, content: 'Ejemplo',
    });
    submit('public:embeds-server', {
      kind: 'set_property', block: host, propertyKey: 'servidor', propertyValue: 'ejemplo.cl',
    });
    submit('public:embed', {
      kind: 'create_block', page: publicPage(corpus), parent: null, position: 3,
      content: '```incrustar\nurl: https://ejemplo.cl/herramienta\ntítulo: Herramienta\nalto: 640\npermisos: ninguno\n```',
    });

    projectPublicSite(corpus, target, published(corpus));
    const html = readFileSync(join(target, 'pagina-publica', 'index.html'), 'utf8');
    assert.match(html, /class="embed-gate"/);
    assert.match(html, /data-embed-src="https:\/\/ejemplo\.cl\/herramienta"/);
    assert.doesNotMatch(html, /<iframe[^>]+src="https:\/\/ejemplo\.cl/);
    assert.match(html, /vera\.embed\.remembered-hosts\.v1/);
    assert.match(html, /querySelector\('\.embed-load'\).*addEventListener\('click'/s);
  });

  it('no filtra título, contenido ni manifiesto de páginas privadas', () => {
    const target = scratch();
    const corpus = graph();
    projectPublicSite(corpus, target, published(corpus));
    const all = [
      readFileSync(join(target, 'index.html'), 'utf8'),
      readFileSync(join(target, 'pagina-publica', 'index.html'), 'utf8'),
    ].join('\n');
    assert.doesNotMatch(all, /data-page="Secreto irrepetible"|No debe salir|block:|page:/);
    assert.match(all, /<span class="wiki unavailable">Secreto irrepetible<\/span>/);
    assert.ok(!readdirSync(target).includes('manifest.json'));
  });

  it('propone rutas sin diacríticos cuando una persona publica', () => {
    assert.equal(publicPathFor('VERA — Instanciación'), 'vera-instanciacion');
  });

  it('conserva la dirección publicada aunque cambie el título', () => {
    const corpus = graph();
    const options = published(corpus, 'historia/vera');
    const renamed = corpus.submitOperation({
      originId: 'public:renamed', participant: OWNER,
      change: { kind: 'rename_page', page: publicPage(corpus), title: 'Otro título' },
    });
    assert.equal(renamed.status, 'applied');
    const target = scratch();
    projectPublicSite(corpus, target, options);
    assert.match(
      readFileSync(join(target, 'historia', 'vera', 'index.html'), 'utf8'),
      /https:\/\/vera\.mediafranca\.net\/historia\/vera\//,
    );
  });

  it('proyecta la marca como favicon, icono instalable y vista social', () => {
    const target = scratch();
    const branding = scratch();
    for (const filename of [
      'apple-touch-icon.png', 'favicon.ico', 'favicon.svg', 'icon-16.png', 'icon-32.png',
      'icon-192.png', 'icon-512.png', 'icon-maskable-512.png',
    ]) {
      writeFileSync(join(branding, filename), filename);
    }
    const fonts = join(branding, 'fonts');
    mkdirSync(fonts);
    for (const filename of [
      'robotoserif-latin-wghtwdthgrad-normal.woff2', 'robotoserif-latin-wghtwdthgrad-italic.woff2',
      'plex-sans-variable.woff2', 'plex-sans-variable-italic.woff2',
      'plex-mono-400.woff2', 'plex-mono-600.woff2',
    ]) writeFileSync(join(fonts, filename), filename);
    const corpus = graph();
    projectPublicSite(corpus, target, { ...published(corpus), brandingAssets: branding });

    const index = readFileSync(join(target, 'index.html'), 'utf8');
    assert.match(index, /rel="manifest" href="\/site\.webmanifest"/);
    assert.match(index, /name="theme-color" content="#202224"/);
    assert.match(index, /rel="icon" href="\/favicon\.svg" type="image\/svg\+xml"/);
    assert.match(index, /rel="apple-touch-icon" href="\/apple-touch-icon\.png"/);
    assert.match(index, /property="og:image" content="https:\/\/vera\.mediafranca\.net\/icon-512\.png"/);
    assert.equal(readFileSync(join(target, 'icon-512.png'), 'utf8'), 'icon-512.png');
    assert.equal(readFileSync(join(target, 'fonts', 'plex-sans-variable.woff2'), 'utf8'), 'plex-sans-variable.woff2');
    assert.match(index, /font-family:"IBM Plex Sans";src:url\("\/fonts\/plex-sans-variable\.woff2"\)/);
    const manifest = JSON.parse(readFileSync(join(target, 'site.webmanifest'), 'utf8')) as {
      background_color: string; theme_color: string;
    };
    assert.equal(manifest.background_color, '#262626');
    assert.equal(manifest.theme_color, '#262626');
  });

  it('proyecta la portada persistida en la raíz del sitio', () => {
    const corpus = graph();
    const target = scratch();
    projectPublicSite(corpus, target, published(corpus, 'pagina-publica', true));
    const index = readFileSync(join(target, 'index.html'), 'utf8');
    assert.match(index, /<h1>Página pública<\/h1>/);
    assert.match(index, /<p>Texto &lt;visible&gt;<\/p>/);
    assert.match(index, /rel="canonical" href="https:\/\/vera\.mediafranca\.net\/"/);
  });

  it('abre en la viñeta sólo la historia trazable desde la publicación cuando la superficie lo permite', () => {
    const corpus = graph();
    const block = corpus.blocksOf(publicPage(corpus))[0];
    assert.ok(block);
    corpus.submitOperation({
      originId: 'public:draft', participant: OWNER,
      change: { kind: 'edit_block', block: block.stableId, content: 'borrador privado' },
    });
    corpus.submitOperation({
      originId: 'public:opening', participant: OWNER,
      change: { kind: 'edit_block', block: block.stableId, content: 'versión al publicar' },
    });
    const options = published(corpus, 'pagina-publica', false, true);
    corpus.submitOperation({
      originId: 'public:later', participant: OWNER,
      change: { kind: 'edit_block', block: block.stableId, content: 'versión posterior' },
    });
    const target = scratch();
    projectPublicSite(corpus, target, options);
    const html = readFileSync(join(target, 'pagina-publica', 'index.html'), 'utf8');
    assert.match(html, /class="traceable-block"/);
    assert.match(html, /versión al publicar/);
    assert.match(html, /versión posterior/);
    assert.doesNotMatch(html, /borrador privado/);
  });

  it('rechaza una portada que no pertenece a sus publicaciones', () => {
    const corpus = graph();
    const site = corpus.createSite({
      owner: OWNER, title: 'Vera', canonicalDomain: 'https://vera.mediafranca.net',
    });
    site.entryPoint = publicPage(corpus);
    assert.throws(
      () => projectPublicSite(corpus, scratch(), { site, publications: [] }),
      /entry point must be an explicitly published public page/,
    );
  });

  it('omite una página pública no asignada a este sitio', () => {
    const corpus = graph();
    const target = scratch();
    const site = corpus.createSite({
      owner: OWNER, title: 'Vera', canonicalDomain: 'https://vera.mediafranca.net',
    });
    const summary = projectPublicSite(corpus, target, { site, publications: [] });
    assert.equal(summary.pages, 0);
    assert.deepEqual(readdirSync(target), ['index.html']);
    assert.doesNotMatch(readFileSync(join(target, 'index.html'), 'utf8'), /Página pública/);
  });

  it('reemplaza la salida sólo después de terminar el nuevo build', () => {
    const corpus = graph();
    const target = scratch();
    writeFileSync(join(target, 'anterior.txt'), 'anterior');
    projectPublicSiteAtomically(corpus, target, published(corpus));
    assert.ok(!readdirSync(target).includes('anterior.txt'));
    assert.ok(readdirSync(target).includes('index.html'));
  });
});
