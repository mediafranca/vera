import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';

import {
  containsTallPresentationMedium,
  presentationLocation,
  presentationRevision,
} from '../src/presentation.ts';
import {
  DEFAULT_PRESENTATION_BLOCK,
  DEFAULT_PRESENTATION_SOURCE,
  presentationThemeTitle,
  isPresentationStylesheetPage,
  scopedPresentationStylesheet,
  validateStylesheetSource,
} from '../src/presentation-style.ts';

describe('páginas que se pueden presentar', () => {
  it('reconoce la hoja como página especial de configuración, no como objeto bibliotecario', () => {
    const configured = {
      properties: [
        { key: 'tipo', value: 'Página especial' },
        { key: 'special-kind', value: 'presentation-stylesheet' },
      ],
    };
    assert.equal(isPresentationStylesheetPage(configured as never), true);
    assert.equal(isPresentationStylesheetPage({
      properties: [{ key: 'tipo', value: 'Hoja de estilo' }],
    } as never), false);
  });

  it('la reserva gobernada consume los tokens finos de Apariencia', () => {
    for (const token of [
      '--presentation-font-size',
      '--presentation-line-height',
      '--presentation-heading-weight',
      '--presentation-slide-inline',
      '--presentation-content-width',
      '--presentation-media-max-height',
    ]) assert.match(DEFAULT_PRESENTATION_SOURCE, new RegExp(token));
    assert.match(DEFAULT_PRESENTATION_BLOCK, /^```css\n[\s\S]+\n```$/);
  });

  it('ofrece presentar cualquier página desde su menú y no desde el encabezado', () => {
    const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');
    const icons = readFileSync(new URL('../src/icons.ts', import.meta.url), 'utf8');
    assert.match(outliner, /label: 'Presentar',\s*\n\s*icon: 'presentation'/);
    assert.doesNotMatch(outliner, /className = 'present-page'/);
    assert.doesNotMatch(outliner, /canPresentPage|declaredPresentation/);
    assert.match(outliner, /run: \(\) => void presentOutlinerPage\(page, callbacks\)/);
    assert.match(outliner, /esta página todavía no contiene ninguna lámina/);
    assert.match(icons, /presentation:\s*\n\s*'<path d="M2 3h20"\/>'/);
  });

  it('conserva la entrada profunda sin depender del antiguo botón', () => {
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    assert.match(main, /presentOutlinerPage\(openView, callbacksFor\(openView\), presentationBlock\)/);
    assert.doesNotMatch(main, /querySelector<HTMLButtonElement>\('\.present-page'\)/);
  });

  it('retira los procesadores automáticos de los menús de página y bloque', () => {
    const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(outliner, /label: 'Procesar la página'/);
    assert.doesNotMatch(outliner, /label: 'Procesar el bloque'/);
    assert.match(outliner, /label: librarianActor\(callbacks\.librarianName\)\.requestLabel/);
  });

  it('da a cada lámina una dirección estable y vuelve a la fuente señalada', () => {
    const source = new URL('https://vera.example/p/Una?focus=block%3A1#block%3Aold');
    assert.equal(
      presentationLocation(source, 'block:2', true),
      '/p/Una?focus=block%3A1&present=block%3A2',
    );
    assert.equal(
      presentationLocation(source, 'block:2', false),
      '/p/Una?focus=block%3A1#block%3A2',
    );
  });

  it('distingue una revisión nueva aunque conserve el mismo número de bloques', () => {
    const blocks = [{ stableId: 'block:1' }] as never[];
    assert.notEqual(
      presentationRevision({ lastEditedAt: 1, blocks }),
      presentationRevision({ lastEditedAt: 2, blocks }),
    );
  });

  it('alinea arriba y deja desplazar verticalmente una lámina que no cabe', () => {
    const source = readFileSync(new URL('../src/presentation.ts', import.meta.url), 'utf8');
    const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
    assert.match(source, /center: false/);
    assert.match(styles, /\.vera-presentation \.reveal \.slides section \{[\s\S]*?overflow-y: auto;[\s\S]*?touch-action: pan-y;/);
  });

  it('usa todo el escenario y deja que los medios crezcan sin márgenes heredados', () => {
    const source = readFileSync(new URL('../src/presentation.ts', import.meta.url), 'utf8');
    const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
    assert.match(source, /width: '100%',\s*\n\s*height: '100%',\s*\n\s*margin: 0,/);
    assert.match(styles, /\.vera-presentation \.reveal \{[^}]*--content-width: min\(44em, 100%\);/);
    assert.match(styles, /max-height: var\(--presentation-media-max-height, calc\(100dvh - clamp\(5\.5rem, 11vh, 7\.5rem\)\)\);/);
    assert.doesNotMatch(styles, /\.vera-presentation \.body svg \{[^}]*max-height: 64vh;/);
    assert.match(source, /classifySpatialSlides\(slides\)/);
    assert.match(styles, /section\.presentation-spatial \{[\s\S]*?overflow: hidden;/);
    assert.match(styles, /width: calc\(100vw - var\(--presentation-slide-inline-effective\) - var\(--presentation-slide-inline-effective\)\) !important;/);
    assert.match(styles, /height: calc\(100dvh - var\(--presentation-slide-top\) - var\(--presentation-slide-bottom\)\) !important;/);
    assert.match(styles, /--presentation-slide-top: clamp\(4rem, 7vh, 5\.5rem\);/);
    assert.match(styles, /--presentation-slide-bottom: clamp\(4rem, 7vh, 5\.5rem\);/);
    assert.match(styles, /> \.presentation-block > \.body \{[\s\S]*?display: flex;[\s\S]*?overflow: hidden;/);
    assert.match(styles, /\.body > \.presentation-primary-medium \{[\s\S]*?flex: 1 1 0;[\s\S]*?min-height: 0 !important;/);
    assert.match(styles, /\.presentation-spatial \.body :is\(img, video\) \{[\s\S]*?width: auto !important;[\s\S]*?height: auto !important;[\s\S]*?max-width: calc\(100vw[\s\S]*?max-height: calc\(100dvh/);
    assert.match(styles, /\.presentation-spatial \.body \.executable iframe \{[\s\S]*?height: 100% !important;/);
    assert.match(styles, /\.presentation-spatial \.body \.embed :is\(iframe, \.embed-gate\) \{[\s\S]*?height: 100% !important;/);
    assert.match(styles, /\.presentation-spatial \.body \.embedded-map iframe \{[\s\S]*?height: 100% !important;/);
    assert.match(styles, /\.presentation-spatial > \.presentation-block > \.body:hover \{\s*background: transparent !important;/);
    assert.match(styles, /\.presentation-spatial \.body \.executable iframe \{[\s\S]*?border: 0 !important;[\s\S]*?box-shadow: none !important;/);
  });

  it('la presentación ya es el modo maximizado y no ofrece otro fullscreen', () => {
    const source = readFileSync(new URL('../src/presentation.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /requestFullscreen|exitFullscreen|Pantalla completa/);
    assert.doesNotMatch(source, /control\('Pantalla completa', 'maximize'\)/);
  });

  it('trata imágenes, dibujos, diagramas y ejecutables como láminas espaciales', () => {
    const source = readFileSync(new URL('../src/presentation.ts', import.meta.url), 'utf8');
    for (const kind of ['executable', 'embedded-map', 'drawn', 'mermaid-figure']) {
      assert.match(source, new RegExp(`medium\\.matches\\('\\.${kind}'\\)`));
    }
    assert.match(
      source,
      /medium\.matches\('\.embed'\)[\s\S]*?querySelector\(':scope > :is\(iframe, \.presentation-frame-placeholder\)'\)/,
    );
    assert.match(source, /medium\.matches\('\.table-scroll, table'\)/);
    assert.match(source, /medium\.matches\('img, svg'\)/);
    assert.match(source, /medium\.matches\('\.executable-svg'\)\) return 'svg'/);
    assert.match(source, /accessories\.length > 2/);
    assert.match(source, /presentation-primary-medium/);
    assert.match(
      readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8'),
      /presentation-medium="table"[\s\S]*?overflow: auto;[\s\S]*?\.body table \{[\s\S]*?font-size: clamp\(0\.9rem, 1\.5vw, 1\.2rem\) !important;[\s\S]*?word-break: normal !important;[\s\S]*?min-width: clamp\(8rem, 12vw, 10rem\);/,
    );
  });

  it('deja completos y desplazables los diagramas y SVG altos, incluso entre otros bloques', () => {
    const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
    const nestedMermaid = {
      querySelector: (selector: string) => selector === '.mermaid-figure, .executable-svg' ? {} : null,
    };
    const proseOnly = { querySelector: () => null };
    assert.equal(containsTallPresentationMedium(nestedMermaid as never), true);
    assert.equal(containsTallPresentationMedium(proseOnly as never), false);
    assert.match(
      styles,
      /section\.presentation-spatial:is\([\s\S]*?presentation-medium="diagram"[\s\S]*?presentation-medium="svg"[\s\S]*?\) \{\s*overflow-y: auto;/,
    );
    assert.match(
      styles,
      /presentation-tall-medium \.mermaid-figure iframe \{\s*max-height: none !important;/,
    );
    assert.match(
      styles,
      /presentation-tall-medium \.executable\.executable-svg iframe \{[\s\S]*?height: auto !important;[\s\S]*?max-height: none !important;/,
    );
    assert.match(
      styles,
      /> \.presentation-block > \.body \{\s*height: auto !important;[\s\S]*?min-height: calc\(100dvh/,
    );
  });

  it('convierte cada bloque raíz en una lámina y conserva dentro sus descendientes', () => {
    const source = readFileSync(new URL('../src/presentation.ts', import.meta.url), 'utf8');
    assert.match(source, /slide\.append\(renderNode\(root, options\)\)/);
    assert.doesNotMatch(source, /dataset\['presentationColumn'\]/);
    assert.match(source, /deck\.on\('overviewshown'/);
    assert.doesNotMatch(source, /frame\.loading = 'eager'/);
    assert.doesNotMatch(source, /viewDistance: 1_000/);
  });

  it('mantiene un solo recinto visual activo y suspende la copia de la página', () => {
    const source = readFileSync(new URL('../src/presentation.ts', import.meta.url), 'utf8');
    assert.match(source, /const parkedFrameMarkers = new WeakMap/);
    assert.match(source, /const framesByMarker = new WeakMap/);
    assert.match(source, /frame\.replaceWith\(frameMarker\(frame\)\)/);
    assert.match(source, /marker\.replaceWith\(frame\)/);
    assert.doesNotMatch(source, /frame\.removeAttribute\('src(?:doc)?'\)/);
    assert.match(source, /\.presentation-frame-placeholder/);
    assert.match(source, /if \(sourceSurface !== null\) parkFrames\(sourceSurface\)/);
    assert.match(source, /sourceFrameWatch\?\.observe\(sourceSurface!, \{ childList: true, subtree: true \}\)/);
    assert.match(source, /sourceFrameWatch\?\.disconnect\(\)/);
    assert.match(source, /parkFrames\(slide\);\s*\n\s*slides\.append\(slide\)/);
    assert.match(source, /if \(slide === current\) activateFrames\(slide\);\s*\n\s*else parkFrames\(slide\)/);
    assert.match(source, /sourceSurface\.isConnected\) activateFrames\(sourceSurface\)/);
    assert.match(source, /deck\.on\('slidechanged'.*syncCurrentSlideFrames/);
  });

  it('vuelve a resolver la hoja gobernada al actualizar y detecta sus cambios', () => {
    const source = readFileSync(new URL('../src/presentation.ts', import.meta.url), 'utf8');
    assert.match(source, /governedStyle = await presentationStyles\(newer\)/);
    assert.match(source, /style\.textContent = scopedPresentationStylesheet\(heldStyle\)/);
    assert.match(source, /newerStyle\.css === heldStyle/);
  });

  it('da ancho útil a tablas y reserva un pie legible para medios', () => {
    const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
    assert.match(styles, /\.vera-presentation \.body-text table \{[^}]*width: 100%;[^}]*max-width: none;/);
    assert.match(styles, /\.vera-presentation \.body figure:has\(iframe\) \{[^}]*width: 100%;/);
    assert.match(styles, /\.vera-presentation \.body figure:has\(iframe\) iframe \{[^}]*width: 100%;/);
    assert.match(styles, /\.vera-presentation \.body figcaption \{[^}]*font: 0\.72rem\/1\.35 var\(--font-ui\);/);
  });

  it('mantiene el destino de una tarjeta de enlace a la escala de la lámina', () => {
    const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
    assert.match(
      styles,
      /\.vera-presentation \.body \.linked-resource figcaption,[\s\S]*?\.linked-resource a \{\s*font: inherit;/,
    );
    assert.match(
      styles,
      /\.vera-presentation \.body \.linked-resource figcaption > span \{[^}]*font-size: var\(--presentation-caption-scale, 0\.5em\);/,
    );
  });

  it('permite presentar una publicación anónima desde el menú o su dirección profunda', () => {
    const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    assert.match(outliner, /if \(readOnly\) \{[\s\S]*?\.\.\.presentationActions,/);
    assert.match(main, /const presentationBlock = here\.searchParams\.get\('present'\)/);
    assert.match(main, /if \(presentationBlock !== null\) \{[\s\S]*?presentOutlinerPage\(openView/);
  });

  it('lleva el cambio claro y oscuro a la barra superior', () => {
    const source = readFileSync(new URL('../src/presentation.ts', import.meta.url), 'utf8');
    assert.match(source, /toolbar\.append\([^\n]*scheme/);
    assert.match(source, /Cambiar a modo claro/);
    assert.match(source, /Cambiar a modo oscuro/);
  });

  it('usa la familia de iconos de Vera en vez de píldoras de texto', () => {
    const source = readFileSync(new URL('../src/presentation.ts', import.meta.url), 'utf8');
    const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
    for (const name of ['chevron-left', 'chevron-right', 'grid', 'feather', 'refresh-cw']) {
      assert.match(source, new RegExp(`['"]${name}['"]`));
    }
    assert.match(source, /icon\(dark \? 'sun' : 'moon'\)/);
    assert.match(styles, /\.presentation-toolbar button \{[^}]*width: 2\.15rem;[^}]*border-radius: 0\.45rem;/);
    assert.doesNotMatch(styles, /\.presentation-toolbar button \{[^}]*border-radius: 999px;/);
  });
});

describe('hojas gobernadas de presentación', () => {
  it('lee el tema enlazado sin convertir Reveal en ontología', () => {
    assert.equal(presentationThemeTitle([{ key: 'tema', value: '[[Mi tema.css]]' }]), 'Mi tema.css');
    assert.equal(presentationThemeTitle([]), null);
  });

  it('rechaza dependencias remotas y reglas capaces de importar otra hoja', () => {
    assert.equal(validateStylesheetSource('@import "fuera.css";').valid, false);
    assert.equal(validateStylesheetSource('.reveal { background: url(https://example.test/x); }').valid, false);
    assert.equal(validateStylesheetSource('@keyframes fuera { to { opacity: 0 } }').valid, false);
    assert.equal(validateStylesheetSource('.reveal { color: var(--text); }').valid, true);
  });

  it('confina la hoja al escenario de la presentación', () => {
    assert.equal(
      scopedPresentationStylesheet('* { color: red; }'),
      '@scope (.vera-presentation .presentation-stage) {\n* { color: red; }\n}',
    );
  });

  it('deja la base en una capa inferior y la hoja gobernada fuera de ella', () => {
    const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
    assert.match(styles, /@layer vera-presentation-base \{[\s\S]*?\.vera-presentation \.reveal \{/);
    assert.doesNotMatch(scopedPresentationStylesheet('.reveal { font-size: 1rem; }'), /@layer/);
  });

  it('ningún tema encoge un encabezado por debajo de la prosa ni le quita jerarquía de peso', () => {
    const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
    assert.match(
      styles,
      /@layer vera-presentation-base \{[\s\S]*?\.vera-presentation \.reveal h1,[\s\S]*?\.reveal h6 \{[\s\S]*?font-size: max\(1em, var\(--presentation-heading-size, 1em\)\) !important;[\s\S]*?font-weight: clamp\(500, var\(--presentation-heading-weight, 650\), 900\) !important;/,
    );
    assert.match(styles, /\.vera-presentation \.reveal :is\(h1, h2\) \{\s*--presentation-heading-size: 1\.45em;/);
    assert.match(styles, /\.vera-presentation \.reveal h3 \{\s*--presentation-heading-size: 1\.25em;/);
    assert.match(styles, /\.vera-presentation \.reveal h4 \{\s*--presentation-heading-size: 1\.1em;/);
  });
});
