import Reveal from 'reveal.js';
import RevealNotes from 'reveal.js/plugin/notes';

import { renderMarkdown, type RenderOptions } from '@vera/core';
import { api, type BlockView, type PageView } from './api.ts';
import { decorateCodeBlocks } from './code-copy.ts';
import { icon, type IconName } from './icons.ts';
import { renderMermaid } from './mermaid.ts';
import { wireRemoteEmbeds } from './remote-embeds.ts';
import {
  DEFAULT_PRESENTATION_STYLESHEET,
  presentationThemeTitle,
  isPresentationStylesheetPage,
  scopedPresentationStylesheet,
  stylesheetSource,
  validateStylesheetSource,
} from './presentation-style.ts';

interface PresentationNode {
  block: BlockView;
  children: PresentationNode[];
}

const STYLE_CACHE_PREFIX = 'vera.presentation.stylesheet.';

interface LoadedPresentationStyle {
  css: string;
  warnings: string[];
}

/**
 * Los recintos ejecutables viven en procesos separados del navegador. Una
 * presentación larga no debe arrancarlos todos a la vez —menos aún mientras
 * la misma página sigue montada detrás del escenario— porque Chrome puede
 * terminar mostrando su «carita triste» en SVG y p5 perfectamente válidos.
 *
 * Quitar `src` o `srcdoc` no basta: el iframe sigue montado y Chrome conserva
 * su contexto de navegación. Se reemplaza por un marcador inerte y se conserva
 * el elemento —con su fuente— fuera del DOM. Al volver a la lámina, reinsertarlo
 * crea un contexto nuevo; no queda un renderer invisible acumulándose detrás.
 */
const parkedFrameMarkers = new WeakMap<HTMLIFrameElement, HTMLElement>();
const framesByMarker = new WeakMap<HTMLElement, HTMLIFrameElement>();

function frameMarker(frame: HTMLIFrameElement): HTMLElement {
  const held = parkedFrameMarkers.get(frame);
  if (held !== undefined) return held;
  const marker = document.createElement('span');
  marker.className = 'presentation-frame-placeholder';
  marker.hidden = true;
  marker.setAttribute('aria-hidden', 'true');
  parkedFrameMarkers.set(frame, marker);
  framesByMarker.set(marker, frame);
  return marker;
}

function framesWithin(root: ParentNode): HTMLIFrameElement[] {
  const direct = root instanceof HTMLIFrameElement ? [root] : [];
  return [...direct, ...root.querySelectorAll<HTMLIFrameElement>('iframe')];
}

function markersWithin(root: ParentNode): HTMLElement[] {
  const direct = root instanceof HTMLElement && root.matches('.presentation-frame-placeholder') ? [root] : [];
  return [...direct, ...root.querySelectorAll<HTMLElement>('.presentation-frame-placeholder')];
}

function parkFrames(root: ParentNode): void {
  for (const frame of framesWithin(root)) {
    if (frame.parentNode === null) continue;
    frame.replaceWith(frameMarker(frame));
  }
}

function activateFrames(root: ParentNode): void {
  for (const marker of markersWithin(root)) {
    const frame = framesByMarker.get(marker);
    if (frame === undefined || marker.parentNode === null) continue;
    marker.replaceWith(frame);
  }
}

export function presentationRevision(page: Pick<PageView, 'lastEditedAt' | 'blocks'>): string {
  return `${page.lastEditedAt ?? 0}:${page.blocks.length}`;
}

export function presentationLocation(source: URL, block: string, active: boolean): string {
  const url = new URL(source);
  url.searchParams.delete('present');
  url.hash = '';
  if (active) url.searchParams.set('present', block);
  else if (block !== '') url.hash = encodeURIComponent(block);
  return `${url.pathname}${url.search}${url.hash}`;
}

async function loadStylesheet(title: string): Promise<{ css: string; warning: string | null }> {
  const cacheKey = `${STYLE_CACHE_PREFIX}${title}`;
  try {
    const page = await api.page(title, 4_000);
    if (!isPresentationStylesheetPage(page)) {
      return {
        css: localStorage.getItem(cacheKey) ?? '',
        warning: `${title}: no está declarada como página especial de configuración; se conserva la última versión válida`,
      };
    }
    const source = stylesheetSource(page);
    const validation = validateStylesheetSource(source);
    if (!validation.valid) {
      return {
        css: localStorage.getItem(cacheKey) ?? '',
        warning: `${title}: ${validation.reason}; se conserva la última versión válida`,
      };
    }
    localStorage.setItem(cacheKey, source);
    return { css: source, warning: null };
  } catch {
    const held = localStorage.getItem(cacheKey);
    return {
      css: held ?? '',
      warning: held === null ? `${title}: no se pudo leer la hoja` : `${title}: se usa la última versión disponible`,
    };
  }
}

async function presentationStyles(page: PageView): Promise<LoadedPresentationStyle> {
  const chosen = presentationThemeTitle(page.properties);
  const titles = chosen === null || chosen === DEFAULT_PRESENTATION_STYLESHEET
    ? [DEFAULT_PRESENTATION_STYLESHEET]
    : [DEFAULT_PRESENTATION_STYLESHEET, chosen];
  const loaded = await Promise.all(titles.map(loadStylesheet));
  return {
    css: loaded.map((one) => one.css).filter(Boolean).join('\n'),
    warnings: loaded.flatMap((one) => one.warning === null ? [] : [one.warning]),
  };
}

function treeOf(blocks: readonly BlockView[]): PresentationNode[] {
  const nodes = new Map<string, PresentationNode>();
  for (const block of blocks) nodes.set(block.stableId, { block, children: [] });
  const roots: PresentationNode[] = [];
  for (const block of blocks) {
    const node = nodes.get(block.stableId)!;
    const parent = block.parent === null ? undefined : nodes.get(block.parent);
    if (parent === undefined) roots.push(node);
    else parent.children.push(node);
  }
  const sort = (held: PresentationNode[]): void => {
    held.sort((a, b) => a.block.position - b.block.position);
    for (const node of held) sort(node.children);
  };
  sort(roots);
  return roots;
}

function renderNode(node: PresentationNode, options: RenderOptions, depth = 0): HTMLElement {
  const host = document.createElement('div');
  host.className = `presentation-block presentation-depth-${Math.min(depth, 4)}`;
  host.dataset['block'] = node.block.stableId;
  const body = document.createElement('div');
  body.className = 'body';
  body.innerHTML = renderMarkdown(node.block.content, options);
  host.append(body);
  if (node.children.length > 0) {
    const children = document.createElement('div');
    children.className = 'presentation-children';
    for (const child of node.children) children.append(renderNode(child, options, depth + 1));
    host.append(children);
  }
  return host;
}

type SpatialMedium = 'image' | 'drawing' | 'diagram' | 'executable' | 'iframe' | 'map' | 'svg' | 'table' | 'video';

function spatialKind(host: HTMLElement): SpatialMedium | null {
  let medium = host;
  if (medium.matches('.executable-svg')) return 'svg';
  if (medium.matches('.executable')) return 'executable';
  if (
    medium.matches('.embed') &&
    medium.querySelector(':scope > :is(iframe, .presentation-frame-placeholder)') !== null
  ) return 'iframe';
  if (medium.matches('.embedded-map')) return 'map';
  if (medium.matches('.drawn')) return 'drawing';
  if (medium.matches('.mermaid-figure')) return 'diagram';
  if (medium.matches('.table-scroll, table')) return 'table';
  if (medium.matches('video')) return 'video';
  if (medium.matches('img, svg')) return 'image';

  for (const wrapper of ['P', 'A']) {
    if (medium.tagName !== wrapper || medium.children.length !== 1) continue;
    if ([...medium.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== '')) {
      return null;
    }
    medium = medium.firstElementChild as HTMLElement;
  }

  if (medium.matches('.executable-svg')) return 'svg';
  if (medium.matches('img, svg')) return 'image';
  if (medium.matches('video')) return 'video';
  return null;
}

/**
 * Reconoce una superficie visual única, sola o acompañada por un título y un
 * pie breves. Más de un medio, listas o descendientes mantienen la lámina en
 * lectura documental: maximizarla inventaría una composición que no fue escrita.
 */
function spatialMedium(body: HTMLElement): SpatialMedium | null {
  if (body.parentElement?.querySelector(':scope > .presentation-children') !== null) return null;
  const children = [...body.children] as HTMLElement[];
  const candidates = children.flatMap((host) => {
    const kind = spatialKind(host);
    return kind === null ? [] : [{ host, kind }];
  });
  if (candidates.length !== 1) return null;
  const { host, kind } = candidates[0]!;
  const accessories = children.filter((child) => child !== host);
  if (accessories.length > 2 || accessories.some((child) => !child.matches('h1, h2, h3, h4, h5, h6, p'))) {
    return null;
  }
  host.classList.add('presentation-primary-medium');
  return kind;
}

/** Un esquema alto puede vivir dentro de una lámina documental, no sólo serla. */
export function containsTallPresentationMedium(slide: Pick<ParentNode, 'querySelector'>): boolean {
  return slide.querySelector('.mermaid-figure, .executable-svg') !== null;
}

/** Marca sólo las láminas cuyo medio debe medir contra el viewport. */
function classifySpatialSlides(slides: HTMLElement): void {
  for (const slide of slides.querySelectorAll<HTMLElement>(':scope > section')) {
    const body = slide.querySelector<HTMLElement>(':scope > .presentation-block > .body');
    const medium = body === null ? null : spatialMedium(body);
    slide.classList.toggle(
      'presentation-tall-medium',
      containsTallPresentationMedium(slide),
    );
    slide.classList.toggle('presentation-spatial', medium !== null);
    if (medium === null) delete slide.dataset['presentationMedium'];
    else slide.dataset['presentationMedium'] = medium;
  }
}

export async function presentPage(
  page: PageView,
  options: RenderOptions,
  onNavigate: (title: string) => void,
  initialBlock: string | null = null,
  appearance: {
    scheme?: (() => 'light' | 'dark') | undefined;
    onScheme?: ((scheme: 'light' | 'dark') => void) | undefined;
  } = {},
): Promise<void> {
  // @invariant ThePageRemainsTheSource
  // @invariant PresentationDoesNotFlattenTheOutline
  // @invariant PresenterNotesAreGlosses
  document.querySelector('.vera-presentation')?.remove();
  let sourcePage = page;
  let roots = treeOf(sourcePage.blocks);
  if (roots.length === 0) return;
  let governedStyle = await presentationStyles(sourcePage);
  const syncFrames = (): void => { dispatchEvent(new Event('vera-sync-executable-frames')); };

  // La página ordinaria permanece detrás del escenario. Suspender sus recintos
  // evita ejecutar dos veces cada SVG, p5 e iframe durante la presentación.
  const sourceSurface = document.querySelector<HTMLElement>('#text');
  if (sourceSurface !== null) parkFrames(sourceSurface);
  const sourceFrameWatch = sourceSurface === null ? null : new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node instanceof HTMLElement) parkFrames(node);
      }
    }
  });
  sourceFrameWatch?.observe(sourceSurface!, { childList: true, subtree: true });

  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const overlay = document.createElement('div');
  overlay.className = 'vera-presentation';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', `Presentación: ${page.title}`);

  const style = document.createElement('style');
  style.dataset['veraPresentationStyle'] = 'governed';
  style.textContent = scopedPresentationStylesheet(governedStyle.css);
  overlay.append(style);

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'presentation-close';
  close.innerHTML = icon('x');
  close.title = 'Salir';
  close.setAttribute('aria-label', 'Salir de la presentación');

  const toolbar = document.createElement('div');
  toolbar.className = 'presentation-toolbar';
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', 'Controles de la presentación');
  const control = (label: string, symbol: IconName): HTMLButtonElement => {
    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = icon(symbol);
    button.title = label;
    button.setAttribute('aria-label', label);
    return button;
  };
  const previous = control('Anterior', 'chevron-left');
  const next = control('Siguiente', 'chevron-right');
  const overview = control('Vista general', 'grid');
  const notesToggle = control('Notas', 'feather');
  notesToggle.setAttribute('aria-pressed', 'false');
  const scheme = control('Modo claro', 'sun');
  scheme.className = 'presentation-scheme';
  const showScheme = (): void => {
    const dark = (appearance.scheme?.() ?? document.documentElement.dataset['scheme']) === 'dark';
    const label = dark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro';
    scheme.innerHTML = icon(dark ? 'sun' : 'moon');
    scheme.title = label;
    scheme.setAttribute('aria-label', label);
    scheme.setAttribute('aria-pressed', String(dark));
  };
  showScheme();
  const refresh = control('Actualizar', 'refresh-cw');
  refresh.hidden = true;

  const reveal = document.createElement('div');
  reveal.className = 'reveal';
  const stage = document.createElement('div');
  stage.className = 'presentation-stage';
  const slides = document.createElement('div');
  slides.className = 'slides';
  reveal.append(slides);
  stage.append(reveal);
  const privateNotes = document.createElement('aside');
  privateNotes.className = 'presentation-private-notes';
  privateNotes.hidden = true;
  privateNotes.setAttribute('aria-label', 'Glosa de la lámina');
  toolbar.append(previous, next, overview, notesToggle, scheme, refresh, close);
  overlay.append(stage, privateNotes, toolbar);
  if (governedStyle.warnings.length > 0) {
    const warning = document.createElement('p');
    warning.className = 'presentation-style-warning';
    warning.setAttribute('role', 'status');
    warning.textContent = governedStyle.warnings.join(' · ');
    overlay.append(warning);
  }
  const fillSlides = (): void => {
    slides.replaceChildren();
    for (const root of roots) {
      // La estructura de autoría ya es suficiente: cada raíz es una lámina y
      // sus descendientes son su contenido. Reveal sólo mueve entre ellas.
      const slide = document.createElement('section');
      slide.dataset['block'] = root.block.stableId;
      slide.append(renderNode(root, options));
      const gloss = sourcePage.glosses?.[root.block.stableId]?.content.trim() ?? '';
      if (gloss !== '') {
        const notes = document.createElement('aside');
        notes.className = 'notes';
        notes.innerHTML = renderMarkdown(gloss, options);
        slide.append(notes);
      }
      wireRemoteEmbeds(slide);
      // El slide aún está desconectado: aparcar aquí impide incluso el primer
      // arranque fugaz de un iframe oculto al incorporarlo a la presentación.
      parkFrames(slide);
      slides.append(slide);
    }
  };
  fillSlides();

  document.body.append(overlay);

  decorateCodeBlocks(overlay);
  await renderMermaid(overlay);
  classifySpatialSlides(slides);

  const deck = new Reveal(reveal, {
    embedded: true,
    // El escenario de Vera ya es el viewport completo. Reveal no necesita
    // imponer además su lienzo histórico de 960 × 700 ni reservar otro margen:
    // hacerlo encoge y desplaza contenido que debería aprovechar la pantalla.
    width: '100%',
    height: '100%',
    margin: 0,
    controls: true,
    progress: true,
    // Una lámina es una página legible, no una tarjeta que siempre quepa. El
    // centrado de Reveal convertía el exceso de altura de SVG, p5.js e iframes
    // en un gran vacío superior y dejaba el comienzo fuera de alcance.
    center: false,
    hash: false,
    history: false,
    transition: 'slide',
    backgroundTransition: 'fade',
    plugins: [RevealNotes],
  });

  let closed = false;
  let revisionWatch = 0;
  let heldRevision = presentationRevision(sourcePage);
  let heldStyle = governedStyle.css;
  const sourceUrl = new URL(window.location.href);
  sourceUrl.searchParams.delete('present');
  const currentBlock = (): string | null => deck.getCurrentSlide()?.dataset['block'] ?? null;
  const syncCurrentSlideFrames = (): void => {
    const current = deck.getCurrentSlide();
    for (const slide of deck.getSlides()) {
      if (slide === current) activateFrames(slide);
      else parkFrames(slide);
    }
    syncFrames();
  };
  const updateNotes = (): void => {
    const block = currentBlock();
    const gloss = block === null ? '' : sourcePage.glosses?.[block]?.content.trim() ?? '';
    privateNotes.innerHTML = gloss === '' ? '<p>Esta lámina no tiene glosa.</p>' : renderMarkdown(gloss, options);
  };
  const writeDeepLink = (): void => {
    const block = currentBlock();
    if (block === null) return;
    history.replaceState(history.state, '', presentationLocation(sourceUrl, block, true));
  };
  const leave = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    window.clearInterval(revisionWatch);
    sourceFrameWatch?.disconnect();
    removeEventListener('keydown', onKey, true);
    const block = currentBlock();
    await deck.destroy();
    overlay.remove();
    if (sourceSurface !== null && sourceSurface.isConnected) activateFrames(sourceSurface);
    document.documentElement.classList.remove('presenting');
    history.replaceState(history.state, '', presentationLocation(sourceUrl, block ?? '', false));
    const source = block === null ? null : document.querySelector<HTMLElement>(`[data-block="${CSS.escape(block)}"]`);
    if (source !== null) {
      source.scrollIntoView({ block: 'center' });
      source.focus({ preventScroll: true });
    } else previousFocus?.focus({ preventScroll: true });
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void leave();
  };

  close.addEventListener('click', () => void leave());
  previous.addEventListener('click', () => deck.prev());
  next.addEventListener('click', () => deck.next());
  overview.addEventListener('click', () => deck.toggleOverview());
  scheme.addEventListener('click', () => {
    const current = (appearance.scheme?.() ?? document.documentElement.dataset['scheme']) === 'dark'
      ? 'dark'
      : 'light';
    appearance.onScheme?.(current === 'dark' ? 'light' : 'dark');
    showScheme();
    void renderMermaid(overlay);
  });
  notesToggle.addEventListener('click', () => {
    privateNotes.hidden = !privateNotes.hidden;
    notesToggle.setAttribute('aria-pressed', String(!privateNotes.hidden));
    updateNotes();
  });
  refresh.addEventListener('click', () => {
    const block = currentBlock();
    void api.page(sourcePage.id, 4_000).then(async (newer) => {
      const newerRoots = treeOf(newer.blocks);
      if (newerRoots.length === 0) {
        refresh.title = 'Actualización rechazada: página vacía';
        refresh.setAttribute('aria-label', refresh.title);
        return;
      }
      sourcePage = newer;
      roots = newerRoots;
      heldRevision = presentationRevision(newer);
      governedStyle = await presentationStyles(newer);
      heldStyle = governedStyle.css;
      style.textContent = scopedPresentationStylesheet(heldStyle);
      fillSlides();
      decorateCodeBlocks(overlay);
      await renderMermaid(overlay);
      classifySpatialSlides(slides);
      deck.sync();
      if (block !== null) {
        const index = roots.findIndex((root) => root.block.stableId === block);
        if (index >= 0) deck.slide(index);
      }
      syncCurrentSlideFrames();
      refresh.hidden = true;
      refresh.title = 'Actualizar';
      refresh.setAttribute('aria-label', refresh.title);
      updateNotes();
    }).catch(() => {
      refresh.title = 'No se pudo actualizar';
      refresh.setAttribute('aria-label', refresh.title);
    });
  });
  overlay.addEventListener('click', (event) => {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a.wiki');
    if (link === null) return;
    event.preventDefault();
    const title = link.dataset['page'] ?? '';
    void leave().then(() => onNavigate(title));
  });
  addEventListener('keydown', onKey, true);
  document.documentElement.classList.add('presenting');
  await deck.initialize();
  deck.on('overviewshown', syncCurrentSlideFrames);
  deck.on('overviewhidden', syncCurrentSlideFrames);
  if (initialBlock !== null) {
    const initial = deck.getSlides().find((slide) => slide.dataset['block'] === initialBlock);
    if (initial !== undefined) {
      const indices = deck.getIndices(initial);
      deck.slide(indices.h, indices.v);
    }
  }
  deck.on('slidechanged', () => { updateNotes(); writeDeepLink(); syncCurrentSlideFrames(); });
  syncCurrentSlideFrames();
  updateNotes();
  writeDeepLink();
  revisionWatch = window.setInterval(() => {
    void Promise.all([api.page(sourcePage.id, 4_000), presentationStyles(sourcePage)]).then(([newer, newerStyle]) => {
      refresh.hidden = presentationRevision(newer) === heldRevision && newerStyle.css === heldStyle;
    }).catch(() => undefined);
  }, 15_000);
  close.focus({ preventScroll: true });
}
