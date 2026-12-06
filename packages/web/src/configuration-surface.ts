// Gramática común para las proyecciones administrativas de Vera.
//
// Estas superficies no son páginas del corpus: carecen de una página focal y,
// por ello, no muestran un mapa sin ancla. Sí comparten una estructura legible
// y nombran la relación de cada campo con el estado operativo.

import { icon } from './icons.ts';

export type ConfigurationFieldState = 'effective' | 'derived' | 'pending';

const STATE_LABELS: Record<ConfigurationFieldState, string> = {
  effective: 'Efectivo',
  derived: 'Derivado',
  pending: 'Pendiente',
};

export interface ConfigurationSurfaceOptions {
  title: string;
  introduction: string;
  className?: string;
  section?: 'biblioteca' | 'gobierno' | 'personas' | 'bibliotecario' | 'conexiones' | 'apariencia';
  ancestors?: readonly AdministrationBreadcrumbEntry[];
}

export interface AdministrationBreadcrumbEntry {
  label: string;
  href: string;
}

export interface ConfigurationSurface {
  root: HTMLElement;
  title: HTMLHeadingElement;
  breadcrumbCurrent: HTMLSpanElement;
  introduction: HTMLParagraphElement;
  body: HTMLDivElement;
}

/**
 * Ruta común para superficies operativas que no son páginas del corpus.
 *
 * El primer tramo abre el Centro de Vera en la sección de origen. Su `href`
 * sigue ofreciendo una salida segura si JavaScript no intercepta el gesto.
 * Los ancestros usan rutas reales y el último tramo sólo declara el lugar
 * actual, como corresponde a un breadcrumb.
 */
export function administrationBreadcrumb(
  current: string,
  section: ConfigurationSurfaceOptions['section'] = 'biblioteca',
  ancestors: readonly AdministrationBreadcrumbEntry[] = [],
): { nav: HTMLElement; current: HTMLSpanElement } {
  const nav = document.createElement('nav');
  nav.className = 'administration-breadcrumb configuration-surface-kind';
  nav.setAttribute('aria-label', 'Ruta de administración');
  const list = document.createElement('ol');
  const centreItem = document.createElement('li');
  const centre = document.createElement('a');
  centre.href = '/';
  centre.textContent = 'Centro de Vera';
  centre.addEventListener('click', (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    document.dispatchEvent(new CustomEvent('vera:open-centre', { detail: { section } }));
  });
  centreItem.append(centre); list.append(centreItem);
  for (const ancestor of ancestors) {
    const item = document.createElement('li');
    const link = document.createElement('a'); link.href = ancestor.href; link.textContent = ancestor.label;
    item.append(link); list.append(item);
  }
  const currentItem = document.createElement('li');
  const held = document.createElement('span'); held.textContent = current; held.setAttribute('aria-current', 'page');
  currentItem.append(held); list.append(currentItem); nav.append(list);
  return { nav, current: held };
}

export function configurationState(state: ConfigurationFieldState): HTMLSpanElement {
  const badge = document.createElement('span');
  badge.className = 'configuration-field-state';
  badge.dataset['state'] = state;
  badge.textContent = STATE_LABELS[state];
  return badge;
}

export function configurationField(
  label: string,
  control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  state: ConfigurationFieldState = 'effective',
  note?: string,
): HTMLLabelElement {
  const field = document.createElement('label');
  field.className = 'configuration-field';
  const heading = document.createElement('span');
  heading.className = 'configuration-field-heading';
  const name = document.createElement('span'); name.textContent = label;
  heading.append(name, configurationState(state));
  field.append(heading, control);
  if (note !== undefined) {
    const explanation = document.createElement('small'); explanation.textContent = note;
    field.append(explanation);
  }
  return field;
}

/**
 * Un valor que explica estado derivado sin fingir que puede editarse.
 *
 * Un control deshabilitado sigue pareciendo un control y obliga a descubrir
 * por qué no responde. Los valores calculados por VERA se leen como texto;
 * sólo lo efectivo se representa con input, select o textarea.
 */
export function configurationValue(
  label: string,
  value: string,
  note?: string,
): HTMLDivElement {
  const field = document.createElement('div');
  field.className = 'configuration-field configuration-derived-value';
  const heading = document.createElement('span');
  heading.className = 'configuration-field-heading';
  const name = document.createElement('span'); name.textContent = label;
  heading.append(name, configurationState('derived'));
  const output = document.createElement('p');
  output.className = 'configuration-value';
  output.textContent = value;
  field.append(heading, output);
  if (note !== undefined) {
    const explanation = document.createElement('small'); explanation.textContent = note;
    field.append(explanation);
  }
  return field;
}

export function createConfigurationSurface(
  host: HTMLElement,
  options: ConfigurationSurfaceOptions,
): ConfigurationSurface {
  host.replaceChildren();
  const root = document.createElement('article');
  root.className = ['configuration-surface', options.className].filter(Boolean).join(' ');
  const header = document.createElement('header'); header.className = 'configuration-surface-header';
  const heading = document.createElement('div');
  heading.className = 'configuration-surface-heading';
  const breadcrumb = administrationBreadcrumb(options.title, options.section, options.ancestors);
  const titleLine = document.createElement('div'); titleLine.className = 'surface-title-line';
  const back = document.createElement('button'); back.type = 'button'; back.className = 'surface-back configuration-surface-back';
  back.innerHTML = icon('chevron-left'); back.title = 'Volver'; back.setAttribute('aria-label', back.title);
  back.addEventListener('click', () => window.history.back());
  const title = document.createElement('h1'); title.className = 'page-title'; title.textContent = options.title;
  titleLine.append(back, title);
  heading.append(breadcrumb.nav, titleLine);
  header.append(heading);
  const introduction = document.createElement('p'); introduction.className = 'configuration-surface-introduction';
  introduction.textContent = options.introduction;
  const boundary = document.createElement('p'); boundary.className = 'configuration-surface-boundary';
  boundary.textContent = 'Esta vista administra estado operativo. Las páginas del corpus conservan su mapa, procedencia e historia.';
  const body = document.createElement('div'); body.className = 'configuration-surface-body';
  root.append(header, introduction, boundary, body); host.append(root);
  return { root, title, breadcrumbCurrent: breadcrumb.current, introduction, body };
}
