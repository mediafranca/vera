import type { PageView } from './api.ts';

export const DEFAULT_PRESENTATION_STYLESHEET = 'VERA: Presentaciones.css';
export const PRESENTATION_STYLESHEET_KIND = 'presentation-stylesheet';

/** Reserva recuperable de la hoja gobernada que trae Vera. */
export const DEFAULT_PRESENTATION_SOURCE = `.reveal {
  background: var(--bg);
  color: var(--text);
  font-family: var(--font-body);
  font-size: var(--presentation-font-size, 1.45rem);
  line-height: var(--presentation-line-height, 1.67);
}

.reveal h1,
.reveal h2,
.reveal h3 {
  color: var(--text);
  font-family: var(--font-body);
  font-weight: var(--presentation-heading-weight, 650);
  letter-spacing: var(--presentation-heading-spacing, -0.02em);
  text-transform: none;
}

.reveal p { margin-block: 0.45em; }
.reveal a { color: var(--accent); }
.reveal .progress { color: var(--accent); }
.reveal .controls { color: var(--accent); }
.reveal .slides section { padding-inline: var(--presentation-slide-inline, clamp(2rem, 6vw, 5rem)); }

.presentation-block { max-width: var(--presentation-content-width, min(48em, 88vw)); }
.presentation-children { margin-top: var(--presentation-children-gap, 0.8rem); }

.body img,
.body iframe,
.body video,
.body svg {
  max-height: var(--presentation-media-max-height, 58vh);
}
.body iframe { width: 100%; }

/* Una dirección es contenido de la lámina, no pie de medio. */
.linked-resource figcaption,
.linked-resource a { font: inherit; }
.linked-resource figcaption > span {
  font-size: var(--presentation-caption-scale, 0.5em);
  line-height: 1.3;
}`;

export const DEFAULT_PRESENTATION_BLOCK = `\`\`\`css\n${DEFAULT_PRESENTATION_SOURCE}\n\`\`\``;

const normal = (value: string): string =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

/**
 * Una hoja gobernada es configuración editable de Vera, no un tipo de objeto
 * de la biblioteca. Ambas declaraciones son explícitas para que una página de
 * contenido con un bloque CSS no adquiera autoridad por accidente.
 */
export function isPresentationStylesheetPage(
  page: Pick<PageView, 'properties'>,
): boolean {
  const properties = new Map(page.properties.map((one) => [normal(one.key), normal(one.value)]));
  return properties.get('tipo') === 'pagina especial' &&
    properties.get('special-kind') === PRESENTATION_STYLESHEET_KIND;
}

/** La página enlazada por `tema`, si la presentación escogió una propia. */
export function presentationThemeTitle(
  properties: readonly { key: string; value: string }[],
): string | null {
  const value = properties.find((property) => normal(property.key) === 'tema')?.value.trim();
  if (value === undefined || value === '') return null;
  const linked = /^\[\[([^\]]+)\]\]$/.exec(value);
  return (linked?.[1] ?? value).trim() || null;
}

/**
 * Una hoja CSS es una página ordinaria. El primer bloque cercado como CSS es
 * su fuente; si no hay cerca, todos los bloques raíz forman la hoja. Así la
 * página puede explicar el tema en descendientes sin convertir esa prosa en CSS.
 */
export function stylesheetSource(page: PageView): string {
  const ordered = [...page.blocks].sort((a, b) => a.position - b.position);
  for (const block of ordered) {
    const fenced = /^\s*```css\s*\n([\s\S]*?)\n```\s*$/i.exec(block.content);
    if (fenced !== null) return fenced[1]?.trim() ?? '';
  }
  return ordered.filter((block) => block.parent === null).map((block) => block.content).join('\n').trim();
}

export interface StylesheetValidation {
  valid: boolean;
  reason: string | null;
}

/** Lo que una hoja gobernada nunca puede traer desde fuera ni sacar del recinto. */
export function validateStylesheetSource(source: string): StylesheetValidation {
  if (new TextEncoder().encode(source).byteLength > 64 * 1024) {
    return { valid: false, reason: 'la hoja supera 64 KB' };
  }
  const forbidden: [RegExp, string][] = [
    [/@import\b/i, '`@import` no está permitido'],
    [/@namespace\b/i, '`@namespace` no está permitido'],
    [/url\s*\(/i, '`url(…)` no está permitido'],
    [/expression\s*\(/i, '`expression(…)` no está permitido'],
    [/-moz-binding\s*:/i, '`-moz-binding` no está permitido'],
    [/(?:https?:|data:|blob:|\/\/)/i, 'las direcciones externas no están permitidas'],
  ];
  for (const [pattern, reason] of forbidden) {
    if (pattern.test(source)) return { valid: false, reason };
  }
  const allowedAtRules = new Set(['media', 'supports', 'container', 'layer']);
  for (const match of source.matchAll(/@([a-z-]+)/gi)) {
    const name = match[1]?.toLowerCase() ?? '';
    if (!allowedAtRules.has(name)) return { valid: false, reason: `\`@${name}\` no está permitido` };
  }
  return { valid: true, reason: null };
}

/** El navegador confina incluso selectores universales al escenario del visor. */
export function scopedPresentationStylesheet(source: string): string {
  return `@scope (.vera-presentation .presentation-stage) {\n${source}\n}`;
}
