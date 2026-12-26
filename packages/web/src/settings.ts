// La configuración de Vera.
//
// El Centro de Vera reúne ajustes y gobierno. La documentación permanece en la
// biblioteca: una página puede explicar una decisión, pero aquí cada decisión
// aparece como un control con estado efectivo o como un pendiente explícito.
//
// @guarantee EditableDesignSystem: los tokens siguen siendo fuente legible y
// editable desde dentro de Vera. Lo que cambia es el control: un color se elige
// con un selector de color y una tipografía de una lista, en vez de escribir el
// valor a ciegas en un campo de texto.

import {
  api,
  type CatalogAsset,
  type ObservedServiceStatus,
  type PageSummary,
  type ParticipantIdentityView,
  type PublicationSiteView,
  type VoiceRuntimePaths,
} from './api.ts';
import { veraAlert, veraConfirm } from './confirm-dialog.ts';
import { formatDateTime, locale, setLocale, t, tn, type InterfaceLocale, type MessageKey } from './i18n.ts';
import { icon, type IconName } from './icons.ts';
import { administrationIconButton } from './administration-controls.ts';
import { pendingSharedChangeSummary, proposedSharedContent } from './shared-change-summary.ts';
import { openMediaDetails } from './media-dialog.ts';
import { configurationField, configurationValue, createConfigurationSurface } from './configuration-surface.ts';
import {
  createServiceStatusIndicator,
  createServiceStatusViewer,
  type ServiceStatus,
  type ServiceStatusViewer,
} from './service-status.ts';
import { toDataURL } from 'qrcode';
import {
  clearTokenImportBackup,
  MAP_TOKEN_NAMES,
  FONT_STACKS,
  kindOf,
  loadTokenImportBackup,
  parseDesignTokenPackage,
  planDesignTokenImport,
  PRESENTATION_TOKEN_NAMES,
  saveTokenImportBackup,
  serialiseDesignTokenPackage,
  TOKEN_LABELS,
  type ColourScheme,
  type DesignToken,
  type DesignTokenImportPlan,
  type DesignLibrary,
  type ParsedDesignTokenPackage,
  type TokenImportMode,
} from './tokens.ts';

export type Section =
  | 'biblioteca'
  | 'gobierno'
  | 'personas'
  | 'bibliotecario'
  | 'conexiones'
  | 'apariencia';

export interface SettingsHandlers {
  scheme(): ColourScheme;
  /** Cambiar entre el esquema claro y el oscuro. */
  onScheme(next: ColourScheme): void;
  onTokenChange(token: DesignToken, value: string): void;
  onTokensImported(tokens: DesignToken[]): void;
  designs(): DesignLibrary;
  onDesignSelected(id: string): void;
  onDesignCreated(copyCurrent: boolean): void;
  onDesignImported(name: string, tokens: DesignToken[]): void;
  onDesignRenamed(name: string): void;
  onDesignRemoved(): void;
  onReset(): void;
  onTokenGroupReset(names: readonly string[]): void;
  onPresentationStylesheetReset(): Promise<boolean>;
  onClose(): void;
  onSectionChange(section: Section): void;
  onOpenPage(title: string): void;
  onImportDocuments(): void;
  sharedSpace(): { slug: string; name: string } | null;
  onOpenFiles(): void;
  onOpenIdentity(): void;
  onOpenPeople(): void;
  onOpenAgents(): void;
  onOpenParticipant(participant: string): void;
  onOpenSharing(): void;
  onOpenActivity(): void;
  onOpenDiagnostics(): void;
  /**
   * Dibuja el estado del corpus y su índice.
   *
   * Lo pone quien tiene los datos —main.ts, que ya los pide al servidor— en vez
   * de que esta página los pida por su cuenta: abrir los ajustes no debería
   * costar una petición más.
   */
  drawMemory?(host: HTMLElement): void;
}

const SECTIONS: { id: Section; label: MessageKey }[] = [
  { id: 'biblioteca', label: 'settings.section.library' },
  { id: 'gobierno', label: 'settings.section.governance' },
  { id: 'personas', label: 'settings.section.people' },
  { id: 'bibliotecario', label: 'settings.section.librarian' },
  { id: 'conexiones', label: 'settings.section.connections' },
  { id: 'apariencia', label: 'settings.section.appearance' },
];

type CentreDestination = {
  section: Section;
  label: MessageKey;
  note: MessageKey;
  terms?: string;
  open?: (handlers: SettingsHandlers) => void;
};

const CENTRE_DESTINATIONS: CentreDestination[] = [
  { section: 'biblioteca', label: 'settings.destination.files', note: 'settings.destination.filesNote', open: (h) => h.onOpenFiles() },
  { section: 'biblioteca', label: 'settings.destination.activity', note: 'settings.destination.activityNote', open: (h) => h.onOpenActivity() },
  { section: 'biblioteca', label: 'settings.destination.diagnostics', note: 'settings.destination.diagnosticsNote', terms: 'errores errors logs windows depuración debugging', open: (h) => h.onOpenDiagnostics() },
  { section: 'personas', label: 'settings.destination.profile', note: 'settings.destination.profileNote', terms: 'dispositivo device acceso access correo email identidad identity recuperación recovery agentes agents', open: (h) => h.onOpenIdentity() },
  { section: 'personas', label: 'settings.destination.directory', note: 'settings.destination.directoryNote', open: (h) => h.onOpenPeople() },
  { section: 'bibliotecario', label: 'settings.section.librarian', note: 'settings.destination.agentNote' },
  { section: 'bibliotecario', label: 'settings.destination.runtime', note: 'settings.destination.runtimeNote', open: (h) => h.onOpenAgents() },
  { section: 'bibliotecario', label: 'settings.destination.voice', note: 'settings.destination.voiceNote', terms: 'audio whisper kokoro micrófono microphone transcripción transcription' },
  { section: 'personas', label: 'settings.destination.sharing', note: 'settings.destination.sharingNote', open: (h) => h.onOpenSharing() },
  { section: 'conexiones', label: 'settings.destination.zotero', note: 'settings.destination.zoteroNote', terms: 'Zotero bibliografía bibliography citas citations servicio service' },
  { section: 'conexiones', label: 'settings.destination.embeds', note: 'settings.destination.embedsNote', terms: 'iframe contenido content externo external servidores servers' },
  { section: 'conexiones', label: 'settings.destination.editors', note: 'settings.destination.editorsNote', terms: 'markdown pdf imagen image audio' },
  { section: 'gobierno', label: 'settings.section.governance', note: 'settings.destination.governanceNote', terms: 'ontología ontology plantillas templates composiciones compositions' },
  { section: 'apariencia', label: 'settings.section.appearance', note: 'settings.destination.appearanceNote' },
  { section: 'biblioteca', label: 'settings.destination.backup', note: 'settings.destination.backupNote', terms: 'backup importar import exportar export vera' },
  { section: 'biblioteca', label: 'settings.destination.library', note: 'settings.destination.libraryNote', terms: 'instancia instance identidad identity' },
  { section: 'biblioteca', label: 'settings.destination.updates', note: 'settings.destination.updatesNote', terms: 'buscar check descargar download actualizar update software' },
];

const waitingService = (id: ObservedServiceStatus['id']): ServiceStatus => ({
  service: id === 'mcp' ? 'MCP' : 'Conecta',
  condition: 'checking',
});

const visibleService = (status: ObservedServiceStatus): ServiceStatus => ({
  service: status.service,
  condition: status.condition,
  detail: status.detail,
  checkedAt: new Date(status.checkedAt),
  ...(status.latencyMs === null ? {} : { latencyMs: status.latencyMs }),
});

/** Las dos señales de servicio que Herbert situó en la barra del Centro. */
function serviceStatusBar(): HTMLElement {
  const bar = document.createElement('div');
  bar.className = 'settings-service-status';
  bar.setAttribute('aria-label', 'Estado de los servicios de Vera');
  const slots = new Map<ObservedServiceStatus['id'], {
    indicator: HTMLElement;
    checked: HTMLTimeElement;
    recheck: HTMLButtonElement;
    viewer: ServiceStatusViewer;
  }>();
  let refresh = async (_only?: ObservedServiceStatus['id']): Promise<void> => undefined;

  for (const id of ['mcp', 'conecta'] as const) {
    const waiting = waitingService(id);
    const slot = document.createElement('div');
    slot.className = 'settings-service';
    const service = document.createElement('details');
    service.className = 'settings-service-details';
    const summary = document.createElement('summary');
    summary.className = 'settings-service-summary';
    const name = document.createElement('span');
    name.className = 'settings-service-name';
    name.textContent = waiting.service;
    const indicator = document.createElement('span');
    indicator.className = 'settings-service-indicator';
    // El botón vecino ya comunica la comprobación con sus flechas giratorias.
    // Repetir aquí otro `refresh` producía dos indicadores para una sola acción.
    // Esta ranura conserva el último resultado observado y nace vacía hasta que
    // exista uno: verde si respondió, amarillo si está degradado o rojo si no.
    indicator.hidden = true;
    const checked = document.createElement('time');
    checked.className = 'settings-service-checked';
    checked.textContent = '—';
    const recheck = document.createElement('button');
    recheck.type = 'button';
    recheck.className = 'settings-service-recheck';
    recheck.innerHTML = icon('refresh-cw');
    recheck.title = `Volver a comprobar ${waiting.service}`;
    recheck.setAttribute('aria-label', recheck.title);
    recheck.addEventListener('click', (event) => {
      event.preventDefault(); event.stopPropagation();
      void refresh(id);
    });
    summary.append(name, indicator, checked);
    const viewer = createServiceStatusViewer(waiting, { onCheck: () => refresh(id) });
    service.append(summary, viewer.element);
    service.addEventListener('toggle', () => {
      if (!service.open) return;
      for (const other of bar.querySelectorAll<HTMLDetailsElement>('.settings-service-details[open]')) {
        if (other !== service) other.open = false;
      }
    });
    slot.append(service, recheck);
    bar.append(slot);
    slots.set(id, { indicator, checked, recheck, viewer });
  }

  const show = (status: ObservedServiceStatus): void => {
    const slot = slots.get(status.id);
    if (slot === undefined) return;
    const visible = visibleService(status);
    slot.indicator.replaceChildren(createServiceStatusIndicator(visible));
    slot.indicator.hidden = false;
    const checkedAt = new Date(status.checkedAt);
    slot.checked.dateTime = checkedAt.toISOString();
    slot.checked.textContent = new Intl.DateTimeFormat('es-CL', {
      day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(checkedAt);
    slot.viewer.update(visible);
  };

  refresh = async (only?: ObservedServiceStatus['id']): Promise<void> => {
    const ids = only === undefined ? ['mcp', 'conecta'] as const : [only];
    for (const id of ids) {
      const slot = slots.get(id);
      if (slot === undefined) continue;
      // La recomprobación vive en el botón: su animación no borra ni duplica la
      // última señal observada. En la primera comprobación la ranura sigue vacía.
      slot.recheck.disabled = true;
      slot.recheck.dataset['checking'] = 'true';
    }
    try {
      for (const status of await api.serviceStatus()) {
        if (only === undefined || status.id === only) show(status);
      }
    } catch {
      for (const id of ids) {
        show({
          id,
          service: id === 'mcp' ? 'MCP' : 'Conecta',
          condition: 'unknown',
          detail: 'No se pudo completar la comprobación desde esta Vera.',
          checkedAt: Date.now(),
          latencyMs: null,
        });
      }
    } finally {
      for (const id of ids) {
        const recheck = slots.get(id)?.recheck;
        if (recheck === undefined || !recheck.isConnected) continue;
        recheck.disabled = false;
        delete recheck.dataset['checking'];
      }
    }
  };
  void refresh();
  return bar;
}

/**
 * Decisiones que requieren una persona, derivadas de su estado efectivo.
 *
 * No compite con Actividad: aquí no hay historia ni mensajes informativos. Una
 * fila desaparece cuando se atiende, vence o la federación vuelve a converger.
 */
function attentionCenter(handlers: SettingsHandlers): HTMLDetailsElement {
  const details = document.createElement('details');
  details.className = 'settings-attention';
  const summary = document.createElement('summary');
  summary.className = 'settings-attention-summary';
  summary.innerHTML = icon('bell');
  const label = document.createElement('span'); label.textContent = 'Atención';
  const count = document.createElement('span'); count.className = 'settings-attention-count'; count.hidden = true;
  summary.append(label, count);
  const panel = document.createElement('div'); panel.className = 'settings-attention-panel';
  panel.setAttribute('aria-live', 'polite');
  const state = document.createElement('p'); state.className = 'settings-note'; state.textContent = 'Leyendo decisiones pendientes…';
  panel.append(state);
  details.append(summary, panel);

  const openSharing = (label: string): HTMLButtonElement => {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
    button.addEventListener('click', () => handlers.onOpenSharing());
    return button;
  };
  const row = (title: string, note: string, action: HTMLElement): HTMLElement => {
    const item = document.createElement('article'); item.className = 'settings-attention-item';
    const text = document.createElement('div');
    const heading = document.createElement('strong'); heading.textContent = title;
    const explanation = document.createElement('small'); explanation.textContent = note;
    text.append(heading, explanation); item.append(text, action); return item;
  };
  let loading = false;
  const load = async (): Promise<void> => {
    if (loading) return;
    loading = true;
    try {
      const attention = await api.attention();
      const total = attention.oauth.length + attention.shared.total + attention.federation.length;
      count.textContent = String(total); count.hidden = total === 0;
      panel.replaceChildren();
      if (total === 0) {
        const empty = document.createElement('p'); empty.className = 'settings-attention-empty';
        empty.textContent = 'Nada requiere una decisión.'; panel.append(empty);
      }
      for (const request of attention.oauth) {
        const attend = document.createElement('a');
        attend.href = request.consentPath; attend.target = '_blank'; attend.rel = 'noopener'; attend.textContent = 'Atender';
        const scopes = request.scopes.map((scope) => ({ read: 'leer', write: 'escribir', discard: 'descartar' })[scope]).join(', ');
        panel.append(row(
          `${request.client} quiere entrar por OAuth`,
          `${scopes} · vence ${formatDateTime(request.expiresAt)}`,
          attend,
        ));
      }
      for (const proposal of attention.shared.recent) {
        panel.append(row(
          `Cambio de ${proposal.author} en «${proposal.page}»`,
          `${proposal.spaceName} · ${formatDateTime(proposal.proposedAt)}`,
          openSharing('Revisar'),
        ));
      }
      if (attention.shared.total > attention.shared.recent.length) {
        const remaining = document.createElement('p'); remaining.className = 'settings-attention-more';
        remaining.textContent = `${attention.shared.total - attention.shared.recent.length} cambios más esperan en Espacios compartidos.`;
        panel.append(remaining);
      }
      for (const issue of attention.federation) {
        const facts = [
          issue.conflicted > 0 ? `${issue.conflicted} ${issue.conflicted === 1 ? 'conflicto' : 'conflictos'}` : '',
          issue.lastError ?? '',
        ].filter(Boolean).join(' · ');
        panel.append(row(`Federación con ${issue.sourceName}`, facts, openSharing('Resolver')));
      }
      const refresh = document.createElement('button'); refresh.type = 'button'; refresh.className = 'settings-attention-refresh';
      refresh.textContent = 'Actualizar'; refresh.addEventListener('click', () => void load()); panel.append(refresh);
    } catch {
      count.hidden = true;
      panel.replaceChildren();
      const failed = document.createElement('p'); failed.className = 'settings-note';
      failed.textContent = 'No se pudo leer lo que requiere atención.';
      const retry = document.createElement('button'); retry.type = 'button'; retry.textContent = 'Reintentar';
      retry.addEventListener('click', () => void load()); panel.append(failed, retry);
    } finally {
      loading = false;
    }
  };
  details.addEventListener('toggle', () => { if (details.open) void load(); });
  void load();
  return details;
}

export function renderSettings(
  host: HTMLElement,
  tokens: DesignToken[],
  active: Section,
  handlers: SettingsHandlers,
): void {
  host.innerHTML = '';
  host.hidden = false;

  const head = document.createElement('div');
  head.className = 'settings-head';

  const title = document.createElement('h2');
  title.textContent = t('settings.title');
  head.append(title);

  head.append(serviceStatusBar());
  head.append(attentionCenter(handlers));

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'settings-close';
  close.setAttribute('aria-label', t('common.close'));
  close.title = t('common.close');
  close.innerHTML = icon('x');
  close.addEventListener('click', () => handlers.onClose());
  head.append(close);
  host.append(head);
  void greetHuman(head, title, close);

  const tabs = document.createElement('nav');
  tabs.className = 'settings-pills';
  tabs.setAttribute('aria-label', t('settings.sections'));
  for (const section of SECTIONS) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = section.id === active ? 'settings-pill selected' : 'settings-pill';
    tab.textContent = t(section.label);
    tab.setAttribute('aria-pressed', String(section.id === active));
    tab.addEventListener('click', () => {
      handlers.onSectionChange(section.id);
      renderSettings(host, tokens, section.id, handlers);
    });
    tabs.append(tab);
  }
  host.append(tabs);

  const search = document.createElement('div');
  search.className = 'settings-search';
  const query = document.createElement('input');
  query.type = 'search';
  query.placeholder = t('settings.search');
  query.setAttribute('aria-label', t('settings.searchAria'));
  const matches = document.createElement('div');
  matches.className = 'settings-search-results';
  matches.hidden = true;
  search.append(query, matches);
  host.append(search);

  const drawMatches = (): void => {
    const asked = query.value.trim().toLocaleLowerCase(locale());
    matches.innerHTML = '';
    matches.hidden = asked === '';
    if (asked === '') return;
    const found = CENTRE_DESTINATIONS.filter((entry) =>
      `${t(entry.label)} ${t(entry.note)} ${entry.terms ?? ''} ${t(SECTIONS.find((one) => one.id === entry.section)?.label ?? 'settings.title')}`
        .toLocaleLowerCase(locale()).includes(asked),
    );
    if (found.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'settings-note';
      empty.textContent = t('settings.searchEmpty');
      matches.append(empty);
      return;
    }
    for (const entry of found) {
      const section = SECTIONS.find((one) => one.id === entry.section);
      const button = destination(t(entry.label), `${section === undefined ? '' : t(section.label)} · ${t(entry.note)}`, () => {
        if (entry.open !== undefined) {
          entry.open(handlers);
          return;
        }
        handlers.onSectionChange(entry.section);
        renderSettings(host, tokens, entry.section, handlers);
      });
      matches.append(button);
    }
  };
  query.addEventListener('input', drawMatches);

  const body = document.createElement('div');
  body.className = 'settings-body';
  host.append(body);

  if (active === 'biblioteca') void drawLibrary(body, handlers);
  else if (active === 'gobierno') drawGovernment(body, handlers);
  else if (active === 'personas') drawPeople(body, handlers);
  else if (active === 'bibliotecario') void drawLibrarian(body, handlers);
  else if (active === 'conexiones') void drawConnections(body, handlers);
  else drawAppearance(body, tokens, handlers);
}

type ExternalEditorsBridge = {
  editors(): Promise<Record<string, string>>;
  chooseEditor(kind: string): Promise<Record<string, string>>;
  clearEditor(kind: string): Promise<Record<string, string>>;
};

const externalEditorsBridge = (): ExternalEditorsBridge | null =>
  (window as unknown as { veraExternalEditing?: ExternalEditorsBridge }).veraExternalEditing ?? null;

const EXTERNAL_EDITOR_ROWS = [
  { key: 'markdown', label: 'Markdown', note: 'Páginas y bloques comunes (.md)' },
  { key: 'mermaid', label: 'Mermaid', note: 'Fuente de diagramas (.mmd)' },
  { key: 'svg', label: 'SVG', note: 'Gráficos vectoriales (.svg)' },
  { key: 'html', label: 'HTML', note: 'Recintos HTML ejecutables (.html)' },
  { key: 'javascript', label: 'p5.js / JavaScript', note: 'Bocetos y programas (.js)' },
  { key: 'process', label: 'Proceso', note: 'Definiciones declarativas (.yaml)' },
  { key: 'mediawiki', label: 'MediaWiki', note: 'Fuente wiki (.wiki)' },
  { key: 'code', label: 'Código', note: 'Otros lenguajes según su extensión' },
] as const;

async function drawExternalEditors(host: HTMLElement): Promise<void> {
  heading(
    host,
    'Editores externos',
    'Estas asociaciones pertenecen a este dispositivo; no se guardan en el grafo ni se sincronizan.',
  );
  const bridge = externalEditorsBridge();
  if (bridge === null) {
    const note = document.createElement('p');
    note.className = 'settings-note';
    note.textContent = 'La PWA usa Descargar borrador / Importar resultado. Las aplicaciones directas se configuran en Vera Desktop.';
    host.append(note);
    return;
  }

  let editors = await bridge.editors();
  const list = document.createElement('div');
  list.className = 'external-editor-settings';
  for (const row of EXTERNAL_EDITOR_ROWS) {
    const item = document.createElement('section');
    item.className = 'external-editor-setting';
    const description = document.createElement('div');
    const label = document.createElement('strong');
    label.textContent = row.label;
    const note = document.createElement('span');
    note.textContent = row.note;
    const selected = document.createElement('code');
    const refresh = (): void => {
      selected.textContent = editors[row.key] ?? 'Aplicación predeterminada del sistema';
    };
    refresh();
    description.append(label, note, selected);
    const actions = document.createElement('div');
    const choose = document.createElement('button');
    choose.type = 'button';
    choose.textContent = 'Elegir aplicación';
    choose.onclick = () => {
      choose.disabled = true;
      void bridge.chooseEditor(row.key).then((next) => {
        editors = next;
        refreshControls();
      }).finally(() => { choose.disabled = false; });
    };
    const useSystem = document.createElement('button');
    useSystem.type = 'button';
    useSystem.textContent = 'Usar la del sistema';
    const refreshControls = (): void => {
      refresh();
      useSystem.disabled = editors[row.key] === undefined;
    };
    refreshControls();
    useSystem.onclick = () => {
      useSystem.disabled = true;
      void bridge.clearEditor(row.key).then((next) => {
        editors = next;
        refreshControls();
      });
    };
    actions.append(choose, useSystem);
    item.append(description, actions);
    list.append(item);
  }
  host.append(list);
}

export interface HumanIdentity {
  participant: string;
  name: string;
  authenticators: number;
  activeSessions: number;
}

/**
 * La configuración recibe a la persona, no a la credencial que trajo consigo.
 * Una sesión humana demuestra la identidad en red. En Desktop, el dueño local
 * ya autenticado por la instancia recibe el mismo saludo desde su perfil.
 */
async function greetHuman(head: HTMLElement, title: HTMLHeadingElement, close: HTMLButtonElement): Promise<void> {
  const session = await fetch('/human-auth/me').catch(() => null);
  const hasHumanSession = session !== null && session.ok;
  let identity: HumanIdentity | null = hasHumanSession
    ? await session.json() as HumanIdentity
    : null;
  if (identity === null) {
    const local = await fetch('/human-identity').catch(() => null);
    if (local !== null && local.ok) {
      const profile = await local.json() as { participant: { id: string; name: string } };
      identity = {
        participant: profile.participant.id,
        name: profile.participant.name,
        authenticators: 0,
        activeSessions: 0,
      };
    }
  }
  if (identity === null) return;
  const familiar = identity.name.trim().split(/\s+/)[0] || identity.name;
  title.replaceChildren('Hola, ');
  const identityLink = document.createElement('a');
  identityLink.className = 'settings-identity-link';
  identityLink.href = '/mi-perfil';
  identityLink.textContent = familiar;
  identityLink.title = 'Abrir mi identidad en Vera';
  title.append(identityLink);

  // El QR concede otro autenticador a la misma persona. La presencia local
  // permite editar una Vera personal, pero no sustituye una sesión humana.
  if (!hasHumanSession) return;

  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'settings-add-device';
  add.setAttribute('aria-label', 'Abrir Vera en otro dispositivo');
  add.title = 'Abrir Vera en otro dispositivo';
  add.innerHTML = icon('qrcode');
  add.addEventListener('click', () => void openDeviceEnrollment(identity));
  head.insertBefore(add, close);
}

export async function openDeviceEnrollment(identity: HumanIdentity): Promise<void> {
  const dialog = document.createElement('dialog');
  dialog.className = 'device-enrollment-dialog';
  const heading = document.createElement('h2'); heading.textContent = 'Abrir Vera en otro dispositivo';
  const explanation = document.createElement('p');
  explanation.textContent = `Escanea este código con el dispositivo que quieres añadir a la identidad de ${identity.name}.`;
  const state = document.createElement('p'); state.className = 'device-enrollment-state';
  state.textContent = 'Creando un código de un solo uso…';
  const qr = document.createElement('img'); qr.alt = ''; qr.hidden = true;
  const actions = document.createElement('div'); actions.className = 'dialog-actions';
  const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = 'Copiar enlace'; copy.disabled = true;
  const close = document.createElement('button'); close.type = 'button'; close.textContent = 'Cerrar';
  close.addEventListener('click', () => dialog.close());
  actions.append(copy, close);
  dialog.append(heading, explanation, qr, state, actions);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();

  try {
    const response = await fetch('/human-auth/device-enrollments', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ returnTo: location.pathname }),
    });
    const made = await response.json() as { url?: string; expiresAt?: number; error?: string };
    if (!response.ok || made.url === undefined || made.expiresAt === undefined) {
      throw new Error(made.error ?? `HTTP ${response.status}`);
    }
    qr.src = await toDataURL(made.url, { width: 280, margin: 1,
      color: { dark: '#111111', light: '#ffffff' }, errorCorrectionLevel: 'M' });
    qr.hidden = false;
    state.textContent = `Este código vence a las ${new Date(made.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`;
    copy.disabled = false;
    copy.addEventListener('click', async () => {
      await navigator.clipboard.writeText(made.url!);
      copy.textContent = 'Enlace copiado';
      window.setTimeout(() => { copy.textContent = 'Copiar enlace'; }, 1200);
    });
  } catch (error) {
    state.dataset['bad'] = 'true';
    state.textContent = error instanceof Error ? error.message : 'No se pudo crear el código.';
  }
}

type SharedPermission = 'read' | 'contribute' | 'edit';
const invitationUrlKey = (id: string): string => `vera-invitation-url:${id}`;
const rememberInvitationUrl = (id: string, url: string): void => {
  try { localStorage.setItem(invitationUrlKey(id), url); } catch { /* La invitación sigue sirviendo; sólo no se recuerda aquí. */ }
};
const rememberedInvitationUrl = (id: string): string | null => {
  try { return localStorage.getItem(invitationUrlKey(id)); } catch { return null; }
};
const forgetInvitationUrl = (id: string): void => {
  try { localStorage.removeItem(invitationUrlKey(id)); } catch { /* Nada que impedir. */ }
};
interface SharedAdministration {
  id: string; name: string; slug: string; selectorKey: string; selectorValue: string;
  criterionCombination: 'any' | 'all';
  criteria: { id: string; key: string; value: string; status: 'active' | 'removed' }[];
  manualPages: string[];
  audience: 'restricted' | 'anybody';
  status: 'active' | 'withdrawn'; entryPoint: string | null; pageCount: number;
  effectivePages: { page: string; reasons: string[] }[];
  invitations: { id: string; participant: string | null; participantName: string | null;
    permissions: SharedPermission[]; intendedContact: string | null;
    status: 'pending' | 'redeemed' | 'revoked' | 'expired'; issuedAt: number; expiresAt: number }[];
  participants: { grant: string; participant: string; name: string; permissions: SharedPermission[];
    status: 'active' | 'revoked'; grantedAt: number; authenticators: number; activeSessions: number }[];
  proposals: { id: string; page: string; author: string; authorName: string; originId: string;
    channel: 'typed_text' | 'drawn' | 'walked'; change: Record<string, unknown>;
    targetRevision: string | null; originalContent: string | null;
    status: 'awaiting_review' | 'accepted' | 'rejected';
    proposedAt: number; reviewedBy: string | null; reviewedAt: number | null;
    federatedOrigin: { relationship: string; instance: string; participant: string; subject: string } | null }[];
  people: ParticipantIdentity[];
}

interface ParticipantIdentity {
  id: string; name: string; kind: 'human' | 'agent'; status: 'active' | 'suspended'; canonical: string;
  credentials?: { active: number; revoked: number };
}

interface FederationSubscriptionView {
  id: string; sourceOrigin: string; sourceInstance: string; sourceGraph: string; sourceSurface: string;
  sourceSlug: string; sourceName: string; status: 'active' | 'stopped' | 'withdrawn';
  permissions: Array<'read' | 'contribute'>;
  identity: { relationship: string; localSubject: string; remoteSubject: string; participant: string } | null;
  freshness: 'current' | 'stale' | 'unreachable' | 'revoked';
  observedCursor: number; observedOperation: string | null; manifestDigest: string;
  lastCheckedAt: number; lastSuccessAt: number | null; lastError: string | null;
  createdAt: number; pages?: number;
  autoReconcileIntervalMs?: number;
  outbox?: { queued: number; sent: number; conflicted: number };
  convergence?: null | {
    id: string; strategy: string; fromCursor: number; toCursor: number;
    manifestDigest: string; operationCount: number;
    outcome: 'converged' | 'no_change' | 'withdrawn'; checkedAt: number;
  };
}

/**
 * El catálogo completo de páginas no cambia al administrar una superficie.
 * Conservarlo durante la vida de esta vista evita volver a leer todo el corpus
 * después de cada criterio, persona o permiso modificado.
 */
const sharingPageCatalogues = new WeakMap<HTMLElement, PageSummary[]>();

interface SharingViewState {
  scrollContainer: HTMLElement;
  scrollTop: number;
  open: Set<string>;
  restoreOpen: boolean;
}

function sharingViewState(host: HTMLElement): SharingViewState {
  const scrollContainer = host.closest<HTMLElement>('#text') ?? host;
  const keyed = Array.from(host.querySelectorAll<HTMLDetailsElement>('details[data-sharing-key]'));
  const open = new Set(keyed
    .filter((details) => details.open)
    .map((details) => details.dataset['sharingKey'])
    .filter((key): key is string => key !== undefined));
  return { scrollContainer, scrollTop: scrollContainer.scrollTop, open, restoreOpen: keyed.length > 0 };
}

function restoreSharingViewState(host: HTMLElement, state: SharingViewState): void {
  if (state.restoreOpen) {
    for (const details of host.querySelectorAll<HTMLDetailsElement>('details[data-sharing-key]')) {
      const key = details.dataset['sharingKey'];
      if (key !== undefined) details.open = state.open.has(key);
    }
  }
  // `replaceChildren` evita el colapso intermedio; restaurar también en el
  // siguiente frame absorbe cualquier ajuste de geometría hecho por el motor.
  state.scrollContainer.scrollTop = state.scrollTop;
  requestAnimationFrame(() => { state.scrollContainer.scrollTop = state.scrollTop; });
}

function subscriptionLabel(s: FederationSubscriptionView): string {
  if (s.status === 'withdrawn') return 'retirada';
  if (s.status === 'stopped') return 'detenida';
  if (s.freshness === 'revoked') return 'revocada';
  if (s.freshness === 'unreachable') return 'sin conexión';
  if (s.freshness === 'stale') return 'obsoleta';
  return 'vigente';
}

interface FederatedReplicaPage {
  id: string; title: string; visibility: 'private' | 'public'; revision: string | null;
  blocks: { id: string; parent: string | null; position: number; content: string;
    revision: string | null; authoredBy: string | null }[];
}

interface FederatedReplicaRetirement {
  id: string; sourcePageId: string; reason: 'left_selection' | 'surface_withdrawn';
  observedAt: number; sourceRevision: string | null;
}

type CollectiveRole = 'root_custodian' | 'administrator' | 'editor' | 'contributor' | 'reader' | 'publisher';
interface CollectiveGovernance {
  profile: 'personal' | 'collective'; participant: string; roles: CollectiveRole[];
  people: { participant: string; name: string; roles: CollectiveRole[];
    authenticators: number; activeSessions: number }[];
  invitations: { id: string; participant: string | null; participantName: string | null;
    role: 'administrator' | 'editor' | 'reader'; intendedContact: string | null;
    status: 'pending' | 'redeemed' | 'revoked' | 'expired'; issuedAt: number; expiresAt: number;
    redeemedBy: string | null }[];
}

async function sharingRequest(path: string, method = 'GET', body?: unknown): Promise<any> {
  const response = await fetch(path, { method, headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error ?? `HTTP ${response.status}`);
  return value;
}

const field = (label: string, value: string, placeholder = ''): { label: HTMLLabelElement; input: HTMLInputElement } => {
  const input = document.createElement('input'); input.value = value; input.placeholder = placeholder;
  const held = configurationField(label, input); held.classList.add('sharing-field');
  return { label: held, input };
};

const plainControlField = <T extends HTMLInputElement | HTMLSelectElement>(
  label: string, control: T,
): HTMLLabelElement => {
  const held = document.createElement('label'); held.className = 'sharing-field';
  const named = document.createElement('span'); named.textContent = label;
  held.append(named, control); return held;
};

/**
 * Dibuja la administración canónica de todas las formas de compartir.
 *
 * La exportamos porque `VERA:Publicación` y Configuración → Compartir son dos
 * puertas hacia la misma decisión. Mantener dos paneles fue precisamente lo
 * que permitió que la página especial siguiera enseñando sólo el sitio público.
 */
export async function drawSharing(host: HTMLElement): Promise<void> {
  const state = sharingViewState(host);
  const previousStatus = host.querySelector<HTMLElement>('.sharing-refresh-status');
  if (previousStatus !== null) previousStatus.textContent = 'Actualizando espacios compartidos…';
  host.setAttribute('aria-busy', 'true');
  const intro = document.createElement('p'); intro.className = 'settings-note';
  intro.textContent = 'Cada espacio comparte exactamente las páginas que cumplen un criterio de propiedad. Las invitaciones son de un solo uso, tienen duración elegible y pueden revocarse mientras estén pendientes.';
  const status = document.createElement('p'); status.className = 'settings-note sharing-refresh-status';
  status.setAttribute('aria-live', 'polite'); status.textContent = 'Leyendo espacios compartidos…';
  let spaces: SharedAdministration[];
  let publicSite: PublicationSiteView;
  let pages: PageSummary[];
  let participants: ParticipantIdentity[];
  let subscriptions: FederationSubscriptionView[];
  try {
    [spaces, publicSite, pages, participants, subscriptions] = await Promise.all([
      sharingRequest('/shared-spaces').then((value) => value.spaces as SharedAdministration[]),
      api.publicationSite(),
      sharingPageCatalogues.has(host)
        ? Promise.resolve(sharingPageCatalogues.get(host) as PageSummary[])
        : api.pages().then((catalogue) => { sharingPageCatalogues.set(host, catalogue); return catalogue; }),
      sharingRequest('/participants').then((value) => value.participants as ParticipantIdentity[]),
      sharingRequest('/federation/subscriptions').then((value) => value.subscriptions as FederationSubscriptionView[]),
    ]);
  }
  catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo leer la configuración.';
    host.removeAttribute('aria-busy');
    if (previousStatus !== null) previousStatus.textContent = message;
    else { status.textContent = message; host.replaceChildren(intro, status); }
    restoreSharingViewState(host, state);
    return;
  }
  status.textContent = `${spaces.length + 1} ${spaces.length === 0 ? 'forma' : 'formas'} de compartir: una pública y ${spaces.length} con acceso autenticado.`;
  const next = document.createDocumentFragment();
  next.append(intro, status);
  next.append(pendingSharedChangesOverview(spaces, pages));
  next.append(participantDirectory(host, participants));
  next.append(publicSiteAdministration(host, publicSite, pages));
  next.append(federationSubscriptionsAdministration(host, subscriptions, pages));
  for (const space of spaces) {
    next.append(spaceAdministration(host, space, pages, publicSite.canonicalDomain));
  }
  const add = document.createElement('button'); add.type = 'button'; add.className = 'sharing-add';
  add.textContent = 'Agregar espacio compartido'; add.setAttribute('aria-expanded', 'false');
  const creation = document.createElement('section'); creation.className = 'sharing-new-space'; creation.hidden = true;
  const heading = document.createElement('h3'); heading.textContent = 'Nuevo espacio compartido';
  creation.append(heading, newSpaceForm(host, spaces.length === 0));
  add.onclick = () => {
    creation.hidden = !creation.hidden; add.setAttribute('aria-expanded', String(!creation.hidden));
    add.textContent = creation.hidden ? 'Agregar espacio compartido' : 'Cerrar nuevo espacio';
    if (!creation.hidden) creation.querySelector<HTMLInputElement>('input')?.focus();
  };
  next.append(add, creation);
  host.replaceChildren(next);
  host.removeAttribute('aria-busy');
  restoreSharingViewState(host, state);
}

function pendingSharedChangesOverview(spaces: SharedAdministration[], pages: PageSummary[]): HTMLElement {
  const summary = pendingSharedChangeSummary(spaces);
  const section = document.createElement('section'); section.className = 'shared-change-overview';
  section.hidden = summary.total === 0;
  const heading = document.createElement('h3'); heading.textContent = `Cambios recibidos · ${summary.total}`;
  const explanation = document.createElement('p'); explanation.className = 'settings-note';
  explanation.textContent = summary.total > summary.recent.length
    ? `Los ${summary.recent.length} más recientes. Los demás siguen disponibles dentro de cada superficie.`
    : 'Cambios pendientes entre todas las superficies, ordenados del más reciente al más antiguo.';
  const list = document.createElement('ol'); list.className = 'shared-change-overview-list';
  for (const { space, proposal } of summary.recent) {
    const item = document.createElement('li');
    const pageTitle = pages.find((page) => page.id === proposal.page)?.title ?? proposal.page;
    const link = document.createElement('a'); link.href = `/p/${encodeURIComponent(pageTitle)}`;
    link.textContent = pageTitle;
    const context = document.createElement('span');
    context.textContent = `${proposal.authorName} · ${space.name} · ${new Date(proposal.proposedAt).toLocaleString()}`;
    const difference = document.createElement('span'); difference.className = 'shared-change-overview-difference';
    const before = proposal.originalContent ?? '';
    const after = proposedSharedContent(proposal);
    difference.textContent = before === after ? after : `${before || '∅'} → ${after || '∅'}`;
    item.append(link, context, difference); list.append(item);
  }
  section.append(heading, explanation, list);
  return section;
}

/** Compartir tiene suficiente profundidad para ser una página, no una pestaña. */
export async function renderSharingAdministration(host: HTMLElement): Promise<void> {
  const { body } = createConfigurationSurface(host, {
    title: 'Espacios compartidos',
    introduction: 'Gobierna la publicación y los espacios con acceso autenticado desde una sola superficie.',
    className: 'sharing-administration',
    section: 'personas',
  });
  body.classList.add('sharing-administration-body');
  await drawSharing(body);
}

/** Gobierno humano de la instancia: identidad primero; subgrafos después. */
export async function renderCollectiveAdministration(host: HTMLElement): Promise<void> {
  const { body } = createConfigurationSurface(host, {
    title: 'Personas e identidad',
    introduction: 'Administra identidades humanas, roles, sesiones e invitaciones de la instancia.',
    className: 'sharing-administration',
    section: 'personas',
  });
  body.classList.add('sharing-administration-body');
  await drawCollectiveAdministration(body);
}

async function drawCollectiveAdministration(host: HTMLElement): Promise<void> {
  host.innerHTML = '';
  const status = document.createElement('p'); status.className = 'settings-note';
  status.textContent = 'Leyendo el gobierno de la instancia…'; host.append(status);
  let view: CollectiveGovernance;
  try { view = await sharingRequest('/collective-governance') as CollectiveGovernance; }
  catch (error) { status.textContent = error instanceof Error ? error.message : 'No se pudo leer el gobierno.'; return; }
  status.textContent = view.profile === 'collective'
    ? `Instancia colectiva · tus roles: ${view.roles.join(', ') || 'ninguno'}.`
    : 'Instancia personal · una sola persona gobierna el corpus y el acceso local sigue funcionando sin iniciar sesión.';
  if (view.profile !== 'collective') {
    const boundary = document.createElement('section'); boundary.className = 'sharing-group';
    const title = document.createElement('h4'); title.textContent = 'Conversión a una Vera colectiva';
    const explanation = document.createElement('p'); explanation.className = 'settings-note';
    explanation.textContent = 'La arquitectura está definida, pero esta versión todavía no ejecuta la migración. No es un interruptor sobre este corpus: la conversión creará otra instancia, conservará el linaje y exigirá comprobar una passkey administrativa antes de trasladar contenido.';
    const sharing = document.createElement('p'); sharing.className = 'settings-note';
    sharing.textContent = 'Para colaborar sin cambiar el gobierno de esta Vera, usa Espacios compartidos.';
    boundary.append(title, explanation, sharing); host.append(boundary);
    return;
  }

  const people = document.createElement('section'); people.className = 'sharing-group';
  const peopleTitle = document.createElement('h4'); peopleTitle.textContent = 'Personas'; people.append(peopleTitle);
  const list = document.createElement('ul'); list.className = 'sharing-list';
  for (const person of view.people) {
    const row = document.createElement('li');
    const identity = document.createElement('span'); identity.textContent = person.name;
    const facts = document.createElement('small');
    facts.textContent = `${person.roles.join(', ') || 'sin acceso'} · ${person.authenticators} dispositivos · ${person.activeSessions} sesiones`;
    identity.append(facts); row.append(identity);
    const actions = document.createElement('span'); actions.className = 'sharing-permissions';
    if (person.activeSessions > 0) {
      const close = administrationIconButton('circle-x', `Cerrar sesiones de ${person.name}`);
      close.onclick = () => void sharingRequest(`/collective-participants/${encodeURIComponent(person.participant)}/sessions`, 'DELETE')
        .then(() => drawCollectiveAdministration(host)).catch((error: unknown) => void veraAlert(error instanceof Error ? error.message : 'No se pudo revocar.'));
      actions.append(close);
    }
    for (const role of person.roles.filter((one) => one !== 'root_custodian')) {
      const revoke = administrationIconButton('x', `Revocar rol ${role} de ${person.name}`, { danger: true });
      revoke.onclick = () => void sharingRequest(`/collective-participants/${encodeURIComponent(person.participant)}/roles/${encodeURIComponent(role)}`, 'DELETE')
        .then(() => drawCollectiveAdministration(host)).catch((error: unknown) => void veraAlert(error instanceof Error ? error.message : 'No se pudo revocar.'));
      actions.append(revoke);
    }
    row.append(actions); list.append(row);
  }
  people.append(list); host.append(people);

  const declaration = document.createElement('section'); declaration.className = 'sharing-group';
  const declarationTitle = document.createElement('h4'); declarationTitle.textContent = 'Declarar persona';
  const declarationNote = document.createElement('p'); declarationNote.className = 'settings-note';
  declarationNote.textContent = 'Primero crea la identidad estable. Después podrás emitirle invitaciones, roles y dispositivos de acceso sin duplicarla.';
  const declarationForm = document.createElement('form'); declarationForm.className = 'sharing-publish';
  const personName = document.createElement('input'); personName.placeholder = 'Nombre de la persona'; personName.autocomplete = 'name';
  const declare = document.createElement('button'); declare.type = 'submit'; declare.textContent = 'Declarar';
  declarationForm.append(plainControlField('Nombre de la persona', personName), declare);
  declaration.append(declarationTitle, declarationNote, declarationForm);
  host.append(declaration);
  declarationForm.onsubmit = (event) => void (async () => {
    event.preventDefault(); if (personName.value.trim() === '') { personName.focus(); return; }
    declare.disabled = true;
    try {
      await sharingRequest('/participants', 'POST', { name: personName.value.trim(), kind: 'human' });
      await drawCollectiveAdministration(host);
    } catch (error) {
      void veraAlert(error instanceof Error ? error.message : 'No se pudo declarar la identidad.');
      declare.disabled = false;
    }
  })();

  const invite = document.createElement('section'); invite.className = 'sharing-group';
  const inviteTitle = document.createElement('h4'); inviteTitle.textContent = 'Nueva invitación';
  const explanation = document.createElement('p'); explanation.className = 'settings-note';
  explanation.textContent = 'El enlace es secreto, vence y se usa una sola vez. Al aceptarlo, la persona entra y puede registrar su dispositivo.';
  const form = document.createElement('form'); form.className = 'sharing-publish';
  const participant = document.createElement('select');
  for (const person of view.people) {
    const option = document.createElement('option'); option.value = person.participant; option.textContent = person.name;
    participant.append(option);
  }
  const contact = document.createElement('input'); contact.placeholder = 'contacto de entrega (opcional)';
  const role = document.createElement('select');
  for (const [value, label] of [['reader', 'Lectura'], ['editor', 'Edición'],
    ['administrator', 'Administración']] as const) {
    const option = document.createElement('option'); option.value = value; option.textContent = label; role.append(option);
  }
  const create = document.createElement('button'); create.type = 'submit'; create.textContent = 'Crear invitación';
  const result = document.createElement('div'); result.className = 'sharing-invitation-result';
  form.append(
    plainControlField('Persona', participant),
    plainControlField('Contacto de entrega (opcional)', contact),
    plainControlField('Rol', role),
    create,
  );
  invite.append(inviteTitle, explanation, form, result); host.append(invite);
  form.onsubmit = (event) => void (async () => {
    event.preventDefault(); create.disabled = true;
    try {
      const made = await sharingRequest('/collective-invitations', 'POST', {
        participant: participant.value, role: role.value, intendedContact: contact.value.trim() || undefined,
      });
      const url = new URL(String(made.url), location.origin).href;
      rememberInvitationUrl(String(made.id), url);
      const output = document.createElement('input'); output.readOnly = true; output.value = url;
      const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = 'Copiar enlace';
      copy.onclick = () => void navigator.clipboard.writeText(url).then(() => { copy.textContent = 'Copiado'; })
        .catch(() => { output.focus(); output.select(); copy.textContent = 'Enlace seleccionado'; });
      const warning = document.createElement('p'); warning.className = 'settings-note';
      warning.textContent = `Sólo se muestra ahora. Vence ${new Date(made.expiresAt).toLocaleString()}.`;
      result.replaceChildren(output, copy, warning); contact.value = '';
      await drawCollectiveInvitationList(host);
    } catch (error) { void veraAlert(error instanceof Error ? error.message : 'No se pudo crear.'); }
    finally { create.disabled = false; }
  })();
  await drawCollectiveInvitationList(host, view);
}

async function drawCollectiveInvitationList(host: HTMLElement, initial?: CollectiveGovernance): Promise<void> {
  host.querySelector('#collective-invitations')?.remove();
  const view = initial ?? await sharingRequest('/collective-governance') as CollectiveGovernance;
  const box = document.createElement('section'); box.id = 'collective-invitations'; box.className = 'sharing-group';
  const title = document.createElement('h4'); title.textContent = 'Invitaciones'; box.append(title);
  const list = document.createElement('ul'); list.className = 'sharing-list';
  for (const invitation of view.invitations) {
    const row = document.createElement('li');
    const text = document.createElement('span');
    text.textContent = `${invitation.intendedContact ?? 'Sin destinatario'} · ${invitation.role} · ${invitation.status}`;
    if (invitation.status === 'pending') {
      const expiry = document.createElement('small'); expiry.textContent = `vence ${new Date(invitation.expiresAt).toLocaleString()}`;
      text.append(expiry);
    }
    row.append(text);
    if (invitation.status === 'pending') {
      const held = rememberedInvitationUrl(invitation.id);
      if (held !== null) {
        const copy = administrationIconButton('copy', 'Copiar enlace de invitación');
        copy.onclick = () => void navigator.clipboard.writeText(held); row.append(copy);
      }
      const revoke = administrationIconButton('x', 'Revocar invitación', { danger: true });
      revoke.onclick = () => void sharingRequest(`/collective-invitations/${encodeURIComponent(invitation.id)}`, 'DELETE')
        .then(() => { forgetInvitationUrl(invitation.id); void drawCollectiveAdministration(host); })
        .catch((error: unknown) => void veraAlert(error instanceof Error ? error.message : 'No se pudo revocar.'));
      row.append(revoke);
    }
    list.append(row);
  }
  if (view.invitations.length === 0) { const empty = document.createElement('li'); empty.textContent = 'Ninguna todavía.'; list.append(empty); }
  box.append(list); host.append(box);
}

interface PrivatePageShare {
  id: string;
  page: string;
  status: 'active' | 'revoked' | 'expired';
  issuedAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
  lastUsedAt: number | null;
}

const privatePageShares = async (page: string): Promise<PrivatePageShare[]> =>
  (await sharingRequest(`/page-shares?page=${encodeURIComponent(page)}`)).shares as PrivatePageShare[];

/** Las pertenencias visibles en la cabecera; cada ficha conserva su semántica. */
export async function drawPageDestinationBadges(host: HTMLElement, page: string): Promise<void> {
  host.innerHTML = '';
  try {
    const [spaces, shares, site] = await Promise.all([
      sharingRequest('/shared-spaces').then((value) => value.spaces as SharedAdministration[]),
      privatePageShares(page),
      api.publicationSite(),
    ]);
    for (const space of spaces.filter((one) => one.effectivePages.some((candidate) => candidate.page === page))) {
      const badge = document.createElement('span'); badge.className = 'page-destination';
      badge.textContent = space.name; host.append(badge);
    }
    const publication = site.publications.find((one) => one.page === page);
    if (publication !== undefined) {
      const badge = document.createElement('span'); badge.className = 'page-destination public';
      badge.textContent = `${site.title} · /${publication.path}`; host.append(badge);
    }
    const activeShares = shares.filter((one) => one.status === 'active');
    if (activeShares.length > 0) {
      const badge = document.createElement('span'); badge.className = 'page-destination private-link';
      badge.textContent = `${activeShares.length} ${activeShares.length === 1 ? 'enlace privado' : 'enlaces privados'}`;
      host.append(badge);
    }
    if (host.childElementCount === 0) {
      const empty = document.createElement('span'); empty.className = 'page-destinations-empty';
      empty.textContent = 'ningún destino'; host.append(empty);
    }
  } catch {
    const failure = document.createElement('span'); failure.className = 'page-destinations-empty';
    failure.textContent = 'no se pudieron leer'; host.append(failure);
  }
}

function showPrivatePageShare(url: string, expiresAt: number | null): void {
  const dialog = document.createElement('dialog'); dialog.className = 'page-share-secret';
  const heading = document.createElement('h2'); heading.textContent = 'Enlace privado creado';
  const note = document.createElement('p');
  note.textContent = expiresAt === null
    ? 'El secreto se muestra una sola vez y seguirá abriendo hasta que revoques el enlace.'
    : `El secreto se muestra una sola vez y vence el ${new Date(expiresAt).toLocaleString()}.`;
  const address = document.createElement('input'); address.readOnly = true; address.value = url;
  const actions = document.createElement('div'); actions.className = 'dialog-actions';
  const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = 'Copiar enlace';
  copy.onclick = () => void navigator.clipboard.writeText(url)
    .then(() => { copy.textContent = 'Enlace copiado'; })
    .catch(() => { address.focus(); address.select(); copy.textContent = 'Selecciona y copia'; });
  const close = document.createElement('button'); close.type = 'button'; close.textContent = 'Cerrar';
  close.onclick = () => dialog.close(); actions.append(copy, close);
  dialog.append(heading, note, address, actions);
  dialog.addEventListener('close', () => dialog.remove()); document.body.append(dialog); dialog.showModal();
  address.select();
}

function pageSharingAction(name: IconName, label: string): HTMLButtonElement {
  const button = document.createElement('button'); button.type = 'button';
  button.className = 'page-sharing-action'; button.innerHTML = icon(name);
  button.setAttribute('aria-label', label); button.title = label;
  return button;
}

function setPageSharingAction(button: HTMLButtonElement, name: IconName, label: string): void {
  button.innerHTML = icon(name); button.setAttribute('aria-label', label); button.title = label;
}

/** Control contextual: todas las salidas de una página, sin aplanar permisos. */
export async function drawPageSharing(host: HTMLElement, page: string, title: string,
  onChange?: () => void): Promise<void> {
  host.innerHTML = '';
  const head = document.createElement('header'); head.className = 'settings-head';
  const heading = document.createElement('h2'); heading.textContent = `Compartir · ${title}`;
  const close = document.createElement('button'); close.type = 'button'; close.className = 'settings-close';
  close.innerHTML = icon('x'); close.setAttribute('aria-label', 'Cerrar destinos');
  close.onclick = () => {
    if (host instanceof HTMLDialogElement) host.close();
    else host.remove();
  };
  head.append(heading, close); host.append(head);
  const body = document.createElement('div'); body.className = 'settings-body'; host.append(body);
  const status = document.createElement('p'); status.className = 'settings-note'; status.textContent = 'Leyendo destinos…'; body.append(status);
  try {
    const [spaceView, participantView, site, shares] = await Promise.all([
      sharingRequest('/shared-spaces'), sharingRequest('/participants'), api.publicationSite(), privatePageShares(page),
    ]);
    const spaces = spaceView.spaces as SharedAdministration[];
    const people = (participantView.participants as ParticipantIdentity[])
      .filter((one) => one.kind === 'human' && one.status === 'active' && (one.credentials?.active ?? 0) > 0);
    status.textContent = 'Una página puede vivir en varios espacios. La publicación y cada enlace privado conceden accesos distintos.';
    const list = document.createElement('ul'); list.className = 'sharing-list';
    for (const space of spaces) {
      const admitted = space.effectivePages.find((one) => one.page === page);
      const manual = space.manualPages.includes(page);
      const row = document.createElement('li'); const text = document.createElement('span'); text.textContent = space.name;
      const reason = document.createElement('small'); reason.textContent = admitted?.reasons.join(' + ') ?? 'no pertenece'; text.append(reason);
      const action = pageSharingAction(manual ? 'minus' : admitted === undefined ? 'plus' : 'check',
        manual ? `Quitar de ${space.name}` : admitted === undefined ? `Incluir en ${space.name}` : `Pertenece a ${space.name} por criterio`);
      action.classList.toggle('active', manual);
      action.disabled = admitted !== undefined && !manual;
      action.onclick = () => void sharingRequest(`/shared-spaces/${encodeURIComponent(space.slug)}/pages${manual ? `/${encodeURIComponent(page)}` : ''}`,
        manual ? 'DELETE' : 'POST', manual ? undefined : { page }).then(() => {
          onChange?.(); return drawPageSharing(host, page, title, onChange);
        });
      row.append(text, action); list.append(row);
    }
    if (spaces.length === 0) { const empty = document.createElement('li'); empty.textContent = 'No hay espacios compartidos.'; list.append(empty); }
    const spacesHeading = document.createElement('h3'); spacesHeading.textContent = 'Espacios';
    body.append(spacesHeading, list);

    const publicHeading = document.createElement('h3'); publicHeading.textContent = 'Sitio público'; body.append(publicHeading);
    const publication = site.publications.find((one) => one.page === page);
    if (publication !== undefined) {
      const row = document.createElement('div'); row.className = 'page-sharing-public';
      const address = document.createElement('a'); address.href = publication.url; address.target = '_blank';
      address.rel = 'noreferrer'; address.textContent = `${site.title} · /${publication.path}`;
      const remove = pageSharingAction('world', 'Retirar del sitio público'); remove.classList.add('active');
      remove.disabled = publication.entryPoint;
      remove.title = publication.entryPoint ? 'Elige otra portada antes de retirarla' : 'Retirar del sitio público';
      remove.onclick = () => void api.unpublish(page).then(() => {
        onChange?.(); return drawPageSharing(host, page, title, onChange);
      });
      row.append(address, remove); body.append(row);
    } else {
      const form = document.createElement('form'); form.className = 'sharing-publish page-sharing-public';
      const path = document.createElement('input'); path.placeholder = 'ruta-pública';
      path.value = title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const publish = pageSharingAction('world', 'Publicar en el sitio'); publish.type = 'submit';
      publish.disabled = !site.publicReady;
      const reason = document.createElement('small'); reason.className = 'settings-note';
      reason.textContent = site.publicReady ? site.canonicalDomain : 'Configura primero una salida pública HTTPS.';
      form.append(plainControlField('Ruta pública', path), publish, reason);
      form.onsubmit = (event) => { event.preventDefault(); publish.disabled = true;
        void api.publish(page, path.value.trim()).then(() => {
          onChange?.(); return drawPageSharing(host, page, title, onChange);
        }).catch((error) => { reason.textContent = error instanceof Error ? error.message : 'No se pudo publicar'; publish.disabled = false; });
      };
      body.append(form);
    }

    const privateBox = document.createElement('section'); privateBox.className = 'sharing-group';
    const privateHeading = document.createElement('h3'); privateHeading.textContent = 'Enviar enlace privado a una identidad';
    const explanation = document.createElement('p'); explanation.className = 'settings-note';
    explanation.textContent = 'La URL sólo localiza la página. Para abrirla, la persona elegida debe confirmar su propia passkey.';
    const personLabel = document.createElement('label'); personLabel.className = 'sharing-field';
    const personName = document.createElement('span'); personName.textContent = 'Persona';
    const participant = document.createElement('select');
    for (const person of people) {
      const option = document.createElement('option'); option.value = person.id; option.textContent = person.name;
      participant.append(option);
    }
    personLabel.append(personName, participant);
    const send = pageSharingAction('link', 'Crear enlace privado para esta identidad');
    send.disabled = people.length === 0;
    const result = document.createElement('div'); result.className = 'sharing-invitation-result';
    send.onclick = () => void (async () => {
      send.disabled = true; setPageSharingAction(send, 'link', 'Creando enlace privado…'); result.replaceChildren();
      try {
        const made = await sharingRequest(`/pages/${encodeURIComponent(page)}/private-invitations`, 'POST', {
          participant: participant.value, lifetimeMs: 604_800_000,
        });
        const url = new URL(String(made.url), location.origin).href;
        const output = document.createElement('input'); output.readOnly = true; output.value = url;
        const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = 'Copiar enlace';
        copy.onclick = () => void navigator.clipboard.writeText(url).then(() => { copy.textContent = 'Copiado'; });
        const warning = document.createElement('p'); warning.className = 'settings-note';
        warning.textContent = 'Reenviar el enlace no concede acceso: el destinatario debe usar la passkey de la identidad elegida.';
        result.append(output, copy, warning);
      } catch (error) {
        const failure = document.createElement('p'); failure.className = 'settings-note';
        failure.textContent = error instanceof Error ? error.message : 'No se pudo crear el enlace.';
        result.append(failure);
      } finally { send.disabled = people.length === 0; setPageSharingAction(send, 'link', 'Crear enlace privado para esta identidad'); }
    })();
    const identityControls = document.createElement('div'); identityControls.className = 'page-sharing-controls';
    identityControls.append(personLabel, send);
    privateBox.append(privateHeading, explanation, identityControls, result);
    body.append(privateBox);

    const capabilityHeading = document.createElement('h3'); capabilityHeading.textContent = 'Enlaces privados por capacidad';
    body.append(capabilityHeading);
    const activeShares = shares.filter((one) => one.status === 'active');
    const privateList = document.createElement('ul'); privateList.className = 'sharing-list';
    for (const share of activeShares) {
      const row = document.createElement('li'); const text = document.createElement('span');
      text.textContent = `Creado ${new Date(share.issuedAt).toLocaleString()}`;
      const detail = document.createElement('small'); detail.textContent = share.expiresAt === null
        ? 'hasta revocación' : `vence ${new Date(share.expiresAt).toLocaleString()}`; text.append(detail);
      const revoke = pageSharingAction('minus', 'Revocar enlace privado'); revoke.classList.add('active');
      revoke.onclick = () => void sharingRequest(`/page-shares/${encodeURIComponent(share.id)}`, 'DELETE').then(() => {
        onChange?.(); return drawPageSharing(host, page, title, onChange);
      });
      row.append(text, revoke); privateList.append(row);
    }
    if (activeShares.length === 0) {
      const empty = document.createElement('li'); empty.textContent = 'No hay enlaces activos.'; privateList.append(empty);
    }
    body.append(privateList);
    const make = document.createElement('form'); make.className = 'sharing-publish page-sharing-private';
    const lifetime = document.createElement('select');
    for (const [value, label] of [['', 'Hasta revocación'], ['86400000', 'Un día'],
      ['604800000', 'Siete días'], ['2592000000', 'Treinta días']] as const) {
      const option = document.createElement('option'); option.value = value; option.textContent = label; lifetime.append(option);
    }
    const create = pageSharingAction('link', 'Crear enlace privado por capacidad'); create.type = 'submit';
    create.disabled = !site.publicReady;
    const privateReason = document.createElement('small'); privateReason.className = 'settings-note';
    privateReason.textContent = site.publicReady ? 'El secreto se mostrará una sola vez.' : 'Hace falta una salida pública HTTPS.';
    make.append(lifetime, create, privateReason);
    make.onsubmit = (event) => { event.preventDefault(); create.disabled = true;
      void sharingRequest(`/pages/${encodeURIComponent(page)}/shares`, 'POST', {
        lifetimeMs: lifetime.value === '' ? null : Number(lifetime.value),
      }).then((made) => {
        showPrivatePageShare(String(made.url), made.expiresAt == null ? null : Number(made.expiresAt));
        onChange?.(); return drawPageSharing(host, page, title, onChange);
      }).catch((error) => { privateReason.textContent = error instanceof Error ? error.message : 'No se pudo crear'; create.disabled = false; });
    };
    body.append(make);
  } catch (error) { status.textContent = error instanceof Error ? error.message : 'No se pudo leer la pertenencia.'; }
}

function newSpaceForm(host: HTMLElement, veraDefaults = true): HTMLElement {
  const form = document.createElement('form'); form.className = 'sharing-form';
  const name = field('Nombre', veraDefaults ? 'Vera' : '', 'nombre del espacio');
  const slug = field('Slug', veraDefaults ? 'vera' : '', 'ruta-corta');
  const key = field('Propiedad inicial (opcional)', veraDefaults ? 'concepto' : '', 'espacio');
  const value = field('Valor inicial (opcional)', veraDefaults ? 'Vera' : '', 'doctorado');
  const publicAccess = document.createElement('label'); publicAccess.className = 'sharing-public-choice';
  const publicInput = document.createElement('input'); publicInput.type = 'checkbox';
  publicAccess.append(publicInput, document.createTextNode(' Acceso público, sin invitación'));
  const create = document.createElement('button'); create.type = 'submit'; create.textContent = 'Crear espacio';
  const result = document.createElement('p'); result.className = 'settings-note';
  form.append(name.label, slug.label, key.label, value.label, publicAccess, create, result);
  form.addEventListener('submit', (event) => void (async () => {
    event.preventDefault(); create.disabled = true;
    try {
      await sharingRequest('/shared-spaces', 'POST', { name: name.input.value, slug: slug.input.value,
        selectorKey: key.input.value, selectorValue: value.input.value,
        audience: publicInput.checked ? 'anybody' : 'restricted' });
      await drawSharing(host);
    } catch (error) { result.textContent = error instanceof Error ? error.message : 'No se pudo crear.'; create.disabled = false; }
  })());
  return form;
}

function publicSiteAdministration(host: HTMLElement, site: PublicationSiteView, pages: PageSummary[]): HTMLElement {
  const details = document.createElement('details'); details.className = 'sharing-space sharing-public';
  details.dataset['sharingKey'] = 'public-site';
  details.append(sharingSummary('public', site.title || 'Sitio público', 'Público', '✓ Acceso libre',
    `${site.publications.length} ${site.publications.length === 1 ? 'página' : 'páginas'}`));
  const body = document.createElement('div'); body.className = 'sharing-space-body';
  const intro = document.createElement('p'); intro.className = 'settings-note';
  intro.textContent = 'Es el espacio raíz: no usa passkeys ni invitaciones. Su pertenencia es la lista explícita de publicaciones y cada página conserva su ruta pública.';
  const form = document.createElement('form'); form.className = 'sharing-form';
  const title = field('Nombre', site.title); const domain = field('Origen público', site.canonicalDomain, 'https://ejemplo.net');
  const entryLabel = document.createElement('label'); entryLabel.className = 'sharing-field';
  const entryName = document.createElement('span'); entryName.textContent = 'Portada';
  const entry = document.createElement('select');
  for (const publication of site.publications) {
    const option = document.createElement('option'); option.value = publication.page; option.textContent = publication.title;
    option.selected = publication.page === site.entryPoint; entry.append(option);
  }
  entryLabel.append(entryName, entry);
  const traceability = document.createElement('label');
  traceability.className = 'sharing-public-choice';
  const traceabilityInput = document.createElement('input');
  traceabilityInput.type = 'checkbox';
  traceabilityInput.checked = site.transparentBlockTraceability;
  traceability.append(
    traceabilityInput,
    document.createTextNode(' Trazabilidad transparente de bloques'),
  );
  const save = document.createElement('button'); save.type = 'submit'; save.textContent = 'Guardar sitio público';
  const saved = document.createElement('span'); saved.className = 'settings-note';
  form.append(title.label, domain.label, entryLabel, traceability, save, saved);
  const persistSite = async (changedTraceability = false): Promise<void> => {
    save.disabled = true;
    traceabilityInput.disabled = true;
    saved.textContent = changedTraceability ? 'Aplicando y reconstruyendo el sitio…' : '';
    const result = await api.configurePublicationSite({ title: title.input.value,
      canonicalDomain: domain.input.value, entryPoint: entry.value || null,
      transparentBlockTraceability: traceabilityInput.checked });
    if ('error' in result) {
      if (changedTraceability) traceabilityInput.checked = site.transparentBlockTraceability;
      saved.textContent = String(result.error);
      save.disabled = false;
      traceabilityInput.disabled = false;
      return;
    }
    await drawSharing(host);
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void persistSite();
  });
  // Es una política de la superficie, no un borrador de formulario: cambiarla
  // la aplica de inmediato. Antes parecía ligada al acto de publicar, pero sólo
  // se guardaba mediante otro botón y era muy fácil dejarla sin persistir.
  traceabilityInput.addEventListener('change', () => void persistSite(true));

  const open = document.createElement('a'); open.href = site.canonicalDomain || '/'; open.target = '_blank';
  open.rel = 'noreferrer'; open.textContent = 'Abrir sitio público';
  const published = document.createElement('div'); published.className = 'sharing-group';
  const publishedHeading = document.createElement('h4'); publishedHeading.textContent = 'Páginas publicadas'; published.append(publishedHeading);
  const list = document.createElement('ul'); list.className = 'sharing-list';
  for (const publication of site.publications) {
    const row = document.createElement('li');
    const link = document.createElement('a'); link.href = publication.url; link.target = '_blank'; link.rel = 'noreferrer';
    link.className = 'sharing-publication-link';
    link.textContent = `${publication.title} · /${publication.path}${publication.entryPoint ? ' · portada' : ''}`;
    const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Retirar';
    remove.disabled = publication.entryPoint;
    remove.title = publication.entryPoint ? 'Elige otra portada antes de retirar ésta' : 'Retirar del sitio público';
    remove.onclick = () => void api.unpublish(publication.page).then(() => drawSharing(host));
    row.append(link, remove); list.append(row);
  }
  published.append(list);

  const unpublished = pages.filter((page) => page.visibility === 'public' &&
    !site.publications.some((publication) => publication.page === page.id));
  const add = document.createElement('form'); add.className = 'sharing-publish';
  const page = document.createElement('select');
  const first = document.createElement('option'); first.value = ''; first.textContent = 'Elegir página pública…'; page.append(first);
  for (const candidate of unpublished) { const option = document.createElement('option'); option.value = candidate.id; option.textContent = candidate.title; page.append(option); }
  const path = document.createElement('input'); path.placeholder = 'ruta-pública';
  page.addEventListener('change', () => {
    const title = unpublished.find((one) => one.id === page.value)?.title ?? '';
    path.value = title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  });
  const publish = document.createElement('button'); publish.type = 'submit'; publish.textContent = 'Publicar página';
  const result = document.createElement('span'); result.className = 'settings-note';
  add.append(plainControlField('Página pública', page), plainControlField('Ruta pública', path), publish, result);
  add.addEventListener('submit', (event) => void (async () => {
    event.preventDefault(); if (page.value === '' || path.value.trim() === '') return;
    publish.disabled = true; const made = await api.publish(page.value, path.value.trim());
    if ('error' in made) { result.textContent = String(made.error); publish.disabled = false; return; }
    await drawSharing(host);
  })());
  body.append(intro, open, form, published, add); details.append(body); return details;
}

function federationSubscriptionsAdministration(
  host: HTMLElement,
  subscriptions: FederationSubscriptionView[],
  localPages: PageSummary[],
): HTMLElement {
  const requestedSubscription = new URLSearchParams(location.search).get('subscription');
  const card = document.createElement('details'); card.className = 'sharing-space federation-subscriptions';
  card.dataset['sharingKey'] = 'federation-subscriptions';
  card.open = requestedSubscription !== null;
  card.append(sharingSummary('authenticated', t('federation.subscriptionsTitle'), t('common.readOnly'),
    tn('federation.subscription.one', 'federation.subscription.many', subscriptions.length)));
  const body = document.createElement('div'); body.className = 'sharing-space-body';
  const explanation = document.createElement('p'); explanation.className = 'settings-note';
  explanation.textContent = t('federation.governanceExplanation');
  body.append(explanation);

  const list = document.createElement('div'); list.className = 'federation-subscription-list';
  for (const subscription of subscriptions) {
    const one = document.createElement('details'); one.className = 'federation-subscription';
    one.dataset['subscriptionId'] = subscription.id;
    const summary = document.createElement('summary');
    summary.textContent = `${subscription.sourceName} · ${subscriptionLabel(subscription)} · ${tn('federation.page.one', 'federation.page.many', subscription.pages ?? 0)}`;
    const controls = document.createElement('div'); controls.className = 'participant-credential-actions';
    const refresh = document.createElement('button'); refresh.type = 'button'; refresh.textContent = t('federation.reconcile');
    refresh.disabled = subscription.status !== 'active';
    refresh.onclick = (event) => void (async () => {
      event.preventDefault(); refresh.disabled = true; refresh.textContent = t('federation.reconciling');
      try { await sharingRequest(`/federation/subscriptions/${encodeURIComponent(subscription.id)}/refresh`, 'POST'); await drawSharing(host); }
      catch (error) { refresh.disabled = false; refresh.textContent = t('federation.reconcile'); await veraAlert(error instanceof Error ? error.message : t('federation.reconcileFailed')); }
    })();
    const stop = document.createElement('button'); stop.type = 'button'; stop.className = 'danger'; stop.textContent = t('federation.stop');
    stop.disabled = subscription.status !== 'active';
    stop.onclick = (event) => void (async () => {
      event.preventDefault();
      if (!await veraConfirm(t('federation.stopConfirm'))) return;
      await sharingRequest(`/federation/subscriptions/${encodeURIComponent(subscription.id)}/stop`, 'POST'); await drawSharing(host);
    })();
    controls.append(refresh, stop);
    const source = field(t('federation.sourceAddress'), subscription.sourceOrigin, 'https://vera.example');
    source.input.type = 'url';
    const saveSource = document.createElement('button'); saveSource.type = 'button';
    saveSource.textContent = t('federation.verifySource');
    saveSource.onclick = (event) => void (async () => {
      event.preventDefault();
      saveSource.disabled = true; saveSource.textContent = t('federation.verifyingSource');
      try {
        await sharingRequest(`/federation/subscriptions/${encodeURIComponent(subscription.id)}/source`, 'POST',
          { sourceOrigin: source.input.value.trim() });
        await drawSharing(host);
      } catch (error) {
        saveSource.disabled = false; saveSource.textContent = t('federation.verifySource');
        await veraAlert(error instanceof Error ? error.message : t('federation.sourceFailed'));
      }
    })();
    const sourceControls = document.createElement('div'); sourceControls.className = 'federation-source-controls';
    sourceControls.append(source.label, saveSource);
    const facts = document.createElement('p'); facts.className = 'settings-note';
    const convergence = subscription.convergence == null ? ''
      : ` · ${subscription.convergence.strategy} · ${t('federation.operations', { count: subscription.convergence.operationCount })} · cursor ${subscription.convergence.fromCursor}→${subscription.convergence.toCursor}`;
    const outbox = subscription.outbox === undefined ? ''
      : ` · ${t('federation.outbox', { queued: subscription.outbox.queued, conflicted: subscription.outbox.conflicted })}`;
    const identity = subscription.identity === null ? ''
      : ` · ${t('federation.pairedIdentity', { participant: subscription.identity.participant })}`;
    const automatic = (subscription.autoReconcileIntervalMs ?? 0) > 0
      ? ` · ${t('federation.autoReconcile', { seconds: Math.round(subscription.autoReconcileIntervalMs! / 1_000) })}`
      : '';
    facts.textContent = `${t('federation.sourceFacts', { source: subscription.sourceOrigin,
      cursor: subscription.observedCursor, checked: formatDateTime(subscription.lastCheckedAt) })}${subscription.lastSuccessAt !== null
      ? ` · ${t('federation.lastSuccess', { date: formatDateTime(subscription.lastSuccessAt) })}` : ''}${automatic}${convergence}${outbox}${identity}${subscription.lastError === null ? '' : ` · ${subscription.lastError}`}`;
    const pages = document.createElement('div'); pages.className = 'federated-replica-pages';
    let loaded = false;
    one.ontoggle = () => void (async () => {
      if (!one.open || loaded) return; loaded = true; pages.textContent = t('federation.reading');
      try {
        const view = await sharingRequest(`/federation/subscriptions/${encodeURIComponent(subscription.id)}`) as {
          pages: FederatedReplicaPage[]; retirements: FederatedReplicaRetirement[];
        };
        pages.replaceChildren();
        for (const page of view.pages) {
          const held = document.createElement('details'); held.className = 'federated-replica-page';
          const title = document.createElement('summary');
          title.textContent = t('federation.replicaOf', { page: page.title, source: subscription.sourceName });
          const custody = document.createElement('p'); custody.className = 'settings-note';
          const mode = subscription.permissions.includes('contribute')
            ? t('federation.proposalsMode') : t('common.readOnly');
          custody.textContent = localPages.some((local) => local.title === page.title)
            ? t('federation.localSameTitle', { mode })
            : t('federation.remoteCopy', { mode });
          const origin = document.createElement('p'); origin.className = 'settings-note';
          origin.textContent = `${subscription.sourceInstance} · ${page.id} · ${page.revision ?? t('common.noRevision')}`;
          const read = document.createElement('a'); read.className = 'settings-action';
          read.href = `/replicas/${encodeURIComponent(subscription.id)}/pages/${encodeURIComponent(page.id)}`;
          read.textContent = t('federation.readReplica');
          const annotate = document.createElement('button'); annotate.type = 'button'; annotate.textContent = t('federation.annotate');
          annotate.onclick = () => void (async () => {
            annotate.disabled = true;
            const localTitle = `Nota sobre ${page.title} · ${new Date().toISOString().replace('T', ' ').slice(0, 19)}`;
            const made = await api.submit({ kind: 'create_page', title: localTitle, visibility: 'private' });
            if (made.status === 'rejected') { annotate.disabled = false; await veraAlert(made.reason); return; }
            const sourceUrl = `${subscription.sourceOrigin}/s/${encodeURIComponent(subscription.sourceSlug)}/p/${encodeURIComponent(page.title)}`;
            const note = await api.submit({ kind: 'create_block', page: made.subjectId, parent: null, position: 0,
              content: `Origen federado:: [${page.title}](${sourceUrl})\nInstancia de origen:: ${subscription.sourceInstance}\nPágina de origen:: ${page.id}\nRevisión observada:: ${page.revision ?? 'sin revisión'}` });
            if (note.status === 'rejected') { annotate.disabled = false; await veraAlert(note.reason); return; }
            location.assign(`/p/${encodeURIComponent(made.subjectId)}`);
          })();
          held.append(title, custody, origin, read, annotate); pages.append(held);
        }
        if (view.pages.length === 0) {
          const empty = document.createElement('p'); empty.className = 'settings-note';
          empty.textContent = subscription.status === 'withdrawn'
            ? t('federation.withdrawnEmpty')
            : t('federation.empty');
          pages.append(empty);
        }
        if (view.retirements.length > 0) {
          const retired = document.createElement('details'); retired.className = 'federated-replica-retirements';
          const retiredSummary = document.createElement('summary');
          retiredSummary.textContent = t('federation.retirements', { count: view.retirements.length });
          const witnesses = document.createElement('ul'); witnesses.className = 'sharing-list';
          for (const retirement of view.retirements) {
            const witness = document.createElement('li');
            witness.textContent = `${retirement.sourcePageId} · ${retirement.reason === 'surface_withdrawn'
              ? t('federation.surfaceWithdrawn') : t('federation.leftSelection')} · ${formatDateTime(retirement.observedAt)} · ${retirement.sourceRevision ?? t('common.noRevision')}`;
            witnesses.append(witness);
          }
          retired.append(retiredSummary, witnesses); pages.append(retired);
        }
      } catch (error) { pages.textContent = error instanceof Error ? error.message : t('federation.readFailed'); }
    })();
    one.open = requestedSubscription === subscription.id;
    one.append(summary, facts, sourceControls, controls, pages); list.append(one);
  }
  if (subscriptions.length === 0) {
    const empty = document.createElement('p'); empty.className = 'settings-note';
    empty.textContent = t('federation.none'); list.append(empty);
  }

  const follow = document.createElement('form'); follow.className = 'sharing-form federation-follow-form';
  const label = document.createElement('label'); label.className = 'sharing-field';
  const name = document.createElement('span'); name.textContent = t('federation.invitationFromOther');
  const invitation = document.createElement('textarea'); invitation.rows = 5;
  invitation.placeholder = '{ "schema": "vera.follow-invitation", … }';
  label.append(name, invitation);
  const accept = document.createElement('button'); accept.type = 'submit'; accept.textContent = t('federation.follow');
  const result = document.createElement('span'); result.className = 'settings-note'; follow.append(label, accept, result);
  follow.onsubmit = (event) => void (async () => {
    event.preventDefault(); accept.disabled = true;
    try {
      const parsed = JSON.parse(invitation.value) as Record<string, unknown>;
      if (parsed['schema'] !== 'vera.follow-invitation' || parsed['version'] !== 1) throw new Error(t('federation.invalidContract'));
      const paired = parsed['identity'];
      if (paired !== null && typeof paired === 'object') {
        const identity = paired as Record<string, unknown>;
        const name = typeof identity['localParticipantName'] === 'string'
          ? identity['localParticipantName'] : t('federation.invitedPerson');
        if (!await veraConfirm(t('federation.confirmIdentity', { name }))) {
          accept.disabled = false; return;
        }
      }
      await sharingRequest('/federation/subscriptions', 'POST', {
        sourceOrigin: parsed['sourceOrigin'], slug: parsed['slug'], secret: parsed['secret'],
      });
      await drawSharing(host);
    } catch (error) {
      result.textContent = error instanceof Error ? error.message : t('federation.acceptFailed'); accept.disabled = false;
    }
  })();
  body.append(list, follow); card.append(body); return card;
}

function federationInvitationAdministration(host: HTMLElement, space: SharedAdministration,
  publicOrigin: string): HTMLElement {
  const box = document.createElement('div'); box.className = 'sharing-group federation-invitation';
  const heading = document.createElement('h4'); heading.textContent = t('federation.shareWithVera');
  const explanation = document.createElement('p'); explanation.className = 'settings-note';
  explanation.textContent = t('federation.shareExplanation');
  const contribution = document.createElement('label'); contribution.className = 'sharing-public-choice';
  const contributionInput = document.createElement('input'); contributionInput.type = 'checkbox';
  contribution.append(contributionInput, document.createTextNode(t('federation.allowContributions')));
  const identityLabel = document.createElement('label'); identityLabel.className = 'sharing-field';
  const identityName = document.createElement('span'); identityName.textContent = t('federation.invitedIdentity');
  const identity = document.createElement('select');
  const unbound = document.createElement('option'); unbound.value = ''; unbound.textContent = t('federation.unpaired');
  identity.append(unbound); identityLabel.append(identityName, identity);
  void sharingRequest('/federation/identity-links').then((value) => {
    for (const link of value.links as Array<{ link: string; localParticipantName: string; remoteVera: string }>) {
      const option = document.createElement('option'); option.value = link.link;
      option.textContent = `${link.localParticipantName} · ${link.remoteVera}`; identity.append(option);
    }
  }).catch(() => { identityName.textContent = t('federation.linksUnavailable'); });
  const create = document.createElement('button'); create.type = 'button'; create.textContent = t('federation.createInvitation');
  const result = document.createElement('div'); result.className = 'sharing-invitation-result';
  const existing = document.createElement('ul'); existing.className = 'sharing-list';
  const load = async (): Promise<void> => {
    try {
      const view = await sharingRequest(`/shared-spaces/${encodeURIComponent(space.slug)}/federation-invitations`) as {
        invitations: { id: string; status: string; permissions: Array<'read' | 'contribute'>;
          identity: { localParticipantName: string; remoteVera: string } | null;
          issuedAt: number; expiresAt: number; lastUsedAt: number | null }[];
      };
      existing.replaceChildren();
      for (const invitation of view.invitations) {
        const row = document.createElement('li'); const text = document.createElement('span');
        const person = invitation.identity === null ? t('federation.unpairedLower')
          : `${invitation.identity.localParticipantName} · ${invitation.identity.remoteVera}`;
        const statusKey = ({ active: 'federation.status.active', revoked: 'federation.status.revoked',
          expired: 'federation.status.expired' } as const)[invitation.status as 'active' | 'revoked' | 'expired'];
        text.textContent = `${statusKey === undefined ? invitation.status : t(statusKey)} · ${person} · ${invitation.permissions.includes('contribute')
          ? t('federation.readAndContribute') : t('federation.readOnlyLower')} · ${t('federation.issued', { date: formatDateTime(invitation.issuedAt) })} · ${t('federation.expires', { date: formatDateTime(invitation.expiresAt) })}${invitation.lastUsedAt === null ? '' : ` · ${t('federation.used', { date: formatDateTime(invitation.lastUsedAt) })}`}`;
        row.append(text);
        if (invitation.status === 'active') {
          const revoke = document.createElement('button'); revoke.type = 'button'; revoke.className = 'danger'; revoke.textContent = t('common.revoke');
          revoke.onclick = () => void sharingRequest(`/federation-invitations/${encodeURIComponent(invitation.id)}`, 'DELETE').then(load);
          row.append(revoke);
        }
        existing.append(row);
      }
    } catch (error) { existing.textContent = error instanceof Error ? error.message : t('federation.invitationsFailed'); }
  };
  void load();
  create.onclick = () => void (async () => {
    create.disabled = true;
    try {
      const permissions = contributionInput.checked ? ['read', 'contribute'] : ['read'];
      const made = await sharingRequest(`/shared-spaces/${encodeURIComponent(space.slug)}/federation-invitations`, 'POST', {
        permissions, pairwiseLink: identity.value || null,
      });
      const envelope = JSON.stringify({
        schema: 'vera.follow-invitation', version: 1, sourceOrigin: new URL(publicOrigin).origin, slug: space.slug,
        invitation: made.invitation.id, permissions: made.invitation.permissions,
        identity: made.invitation.identity,
        secret: made.secret, expiresAt: made.invitation.expiresAt,
      }, null, 2);
      const output = document.createElement('textarea'); output.readOnly = true; output.rows = 8; output.value = envelope;
      const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = t('common.copy');
      copy.onclick = () => void navigator.clipboard.writeText(envelope).then(() => { copy.textContent = t('common.copied'); });
      const warning = document.createElement('p'); warning.className = 'settings-note';
      warning.textContent = t('federation.once', { date: formatDateTime(made.invitation.expiresAt) });
      result.replaceChildren(output, copy, warning); create.textContent = t('federation.createAnother'); create.disabled = false; await load();
    } catch (error) { result.textContent = error instanceof Error ? error.message : t('federation.createFailed'); create.disabled = false; }
  })();
  box.append(heading, explanation, identityLabel, contribution, create, result, existing); return box;
}

function spaceAdministration(host: HTMLElement, space: SharedAdministration, pages: PageSummary[],
  publicOrigin: string): HTMLElement {
  const card = document.createElement('details'); card.className = 'sharing-space';
  card.dataset['sharingKey'] = `space:${space.id}`;
  const activeParticipants = space.participants.filter((one) => one.status === 'active').length;
  const isPublic = space.audience === 'anybody';
  const title = sharingSummary(isPublic ? 'public' : 'authenticated', space.name,
    isPublic ? 'Público' : 'Autenticado',
    ...(space.status === 'withdrawn' ? ['Retirada de la federación'] : []),
    `${space.pageCount} ${space.pageCount === 1 ? 'página' : 'páginas'}`,
    `${activeParticipants} ${activeParticipants === 1 ? 'participante' : 'participantes'}`);
  const body = document.createElement('div'); body.className = 'sharing-space-body';
  const count = document.createElement('p'); count.className = 'settings-note';
  count.textContent = `${space.pageCount} ${space.pageCount === 1 ? 'página pertenece' : 'páginas pertenecen'} a la unión efectiva del espacio.`;
  const visit = document.createElement('a');
  const entryPage = space.entryPoint ?? space.effectivePages[0]?.page ?? null;
  const entryView = entryPage === null ? undefined : pages.find((page) => page.id === entryPage);
  visit.href = entryView === undefined ? '/biblioteca' : `/p/${encodeURIComponent(entryView.title || entryView.id)}`;
  visit.textContent = entryView === undefined ? 'Abrir biblioteca' : 'Abrir superficie en el corpus';
  const form = document.createElement('form'); form.className = 'sharing-form';
  const name = field('Nombre', space.name); const slug = field('Slug', space.slug);
  const combinationLabel = document.createElement('label'); combinationLabel.className = 'sharing-field';
  const combinationName = document.createElement('span'); combinationName.textContent = 'Combinar criterios';
  const combination = document.createElement('select');
  for (const [value, label] of [['any', 'Cualquiera (O)'], ['all', 'Todos (Y)']] as const) {
    const option = document.createElement('option'); option.value = value; option.textContent = label;
    option.selected = value === space.criterionCombination; combination.append(option);
  }
  combinationLabel.append(combinationName, combination);
  const publicAccess = document.createElement('label'); publicAccess.className = 'sharing-public-choice';
  const publicInput = document.createElement('input'); publicInput.type = 'checkbox'; publicInput.checked = isPublic;
  publicAccess.append(publicInput, document.createTextNode(' Acceso público, sin invitación'));
  const entryLabel = document.createElement('label'); entryLabel.className = 'sharing-field';
  const entryName = document.createElement('span'); entryName.textContent = 'Portada';
  const entry = document.createElement('select');
  const noEntry = document.createElement('option'); noEntry.value = ''; noEntry.textContent = 'Sin portada explícita'; entry.append(noEntry);
  for (const admitted of space.effectivePages) {
    const page = pages.find((one) => one.id === admitted.page);
    if (page === undefined) continue;
    const option = document.createElement('option'); option.value = page.id; option.textContent = page.title;
    option.selected = page.id === space.entryPoint; entry.append(option);
  }
  entryLabel.append(entryName, entry);
  const save = document.createElement('button'); save.type = 'submit'; save.textContent = 'Guardar acceso y nombre';
  const saved = document.createElement('span'); saved.className = 'settings-note';
  form.append(name.label, slug.label, publicAccess, combinationLabel, entryLabel, save, saved);
  form.addEventListener('submit', (event) => void (async () => {
    event.preventDefault(); save.disabled = true;
    try {
      await sharingRequest(`/shared-spaces/${encodeURIComponent(space.slug)}`, 'PATCH', {
        name: name.input.value, slug: slug.input.value, criterionCombination: combination.value,
        audience: publicInput.checked ? 'anybody' : 'restricted', entryPoint: entry.value || null,
      });
      await drawSharing(host);
    } catch (error) { saved.textContent = error instanceof Error ? error.message : 'No se pudo guardar.'; save.disabled = false; }
  })());
  body.append(count, visit, form);
  if (!isPublic) body.append(proposals(host, space, pages), participants(host, space), invitations(host, space), invitationForm(host, space));
  if (space.status === 'active') body.append(federationInvitationAdministration(host, space, publicOrigin));
  else {
    const withdrawn = document.createElement('p'); withdrawn.className = 'settings-note';
    withdrawn.textContent = 'Esta superficie fue retirada de la federación. No puede emitir invitaciones nuevas; las suscripciones existentes purgan su réplica al actualizar.';
    body.append(withdrawn);
  }
  body.append(effectivePages(space, pages), criteriaAdministration(host, space), manualPagesAdministration(host, space, pages));
  const danger = document.createElement('div'); danger.className = 'sharing-group sharing-danger-zone';
  const dangerHeading = document.createElement('h4'); dangerHeading.textContent = 'Acciones irreversibles';
  const dangerNote = document.createElement('p'); dangerNote.className = 'settings-note';
  dangerNote.textContent = 'Elimina esta superficie, sus invitaciones, accesos y propuestas. No elimina ninguna página de VERA.';
  if (space.status === 'active') {
    const federationNote = document.createElement('p'); federationNote.className = 'settings-note';
    federationNote.textContent = 'Retirarla de otras VERAs conserva esta superficie local, pero hace que las instalaciones suscritas purguen el contenido recibido al actualizar.';
    const withdrawFederation = document.createElement('button'); withdrawFederation.type = 'button';
    withdrawFederation.className = 'danger'; withdrawFederation.textContent = 'Retirar de otras VERAs';
    withdrawFederation.onclick = async () => {
      if (!await veraConfirm(`¿Retirar «${space.name}» de todas las VERAs suscritas? Al actualizar, purgarán el contenido recibido y conservarán sólo un testigo mínimo. Esta acción no se puede deshacer.`, true)) return;
      withdrawFederation.disabled = true;
      try {
        await sharingRequest(`/shared-spaces/${encodeURIComponent(space.slug)}/withdraw`, 'POST');
        await drawSharing(host);
      } catch (error) {
        withdrawFederation.disabled = false;
        await veraAlert(error instanceof Error ? error.message : 'No se pudo retirar la superficie de la federación.');
      }
    };
    danger.append(federationNote, withdrawFederation);
  }
  const removeSpace = document.createElement('button'); removeSpace.type = 'button'; removeSpace.className = 'danger';
  removeSpace.textContent = 'Eliminar superficie compartida';
  removeSpace.onclick = async () => {
    if (!await veraConfirm(`¿Eliminar definitivamente la superficie compartida «${space.name}»? Se retirarán sus invitaciones, accesos y propuestas; las páginas de VERA se conservarán. Esta acción no se puede deshacer.`, true)) return;
    removeSpace.disabled = true;
    void sharingRequest(`/shared-spaces/${encodeURIComponent(space.slug)}`, 'DELETE')
      .then(() => drawSharing(host))
      .catch(async (error: unknown) => { removeSpace.disabled = false; await veraAlert(error instanceof Error ? error.message : 'No se pudo eliminar.'); });
  };
  danger.prepend(dangerHeading);
  danger.append(dangerNote, removeSpace); body.append(danger);
  card.append(title, body);
  return card;
}

function proposals(host: HTMLElement, space: SharedAdministration, pages: PageSummary[]): HTMLElement {
  const box = document.createElement('div'); box.className = 'sharing-group';
  const pending = space.proposals.filter((proposal) => proposal.status === 'awaiting_review');
  const heading = document.createElement('h4'); heading.textContent = `Propuestas pendientes · ${pending.length}`; box.append(heading);
  const list = document.createElement('ul'); list.className = 'sharing-list';
  for (const proposal of pending) {
    const row = document.createElement('li'); row.className = 'shared-proposal-row';
    const page = pages.find((candidate) => candidate.id === proposal.page)?.title ?? proposal.page;
    const kind = String(proposal.change.kind ?? 'cambio');
    const text = document.createElement('span');
    text.textContent = `${proposal.authorName} propone ${kind} en ${page}`;
    const remote = proposal.federatedOrigin === null ? ''
      : ` · firmada en ${proposal.federatedOrigin.instance} como ${proposal.federatedOrigin.participant}`;
    const detail = document.createElement('small'); detail.textContent = `${new Date(proposal.proposedAt).toLocaleString()}${remote}`; text.append(detail);
    const comparison = document.createElement('div'); comparison.className = 'shared-proposal-diff';
    const proposed = proposal.change['kind'] === 'edit_block'
      ? String(proposal.change['content'] ?? '')
      : JSON.stringify(proposal.change, null, 2);
    for (const [label, content] of [
      ['En esta VERA', proposal.originalContent ?? ''],
      ['Cambio recibido', proposed],
    ] as const) {
      const version = document.createElement('div');
      const name = document.createElement('b'); name.textContent = label;
      const body = document.createElement('pre'); body.textContent = content;
      version.append(name, body); comparison.append(version);
    }
    const actions = document.createElement('div'); actions.className = 'shared-proposal-actions';
    const accept = document.createElement('button'); accept.type = 'button'; accept.textContent = 'Aceptar';
    accept.onclick = () => void sharingRequest(`/shared-spaces/${encodeURIComponent(space.slug)}/proposals/${encodeURIComponent(proposal.id)}/accept`, 'POST')
      .then(() => drawSharing(host));
    const reject = document.createElement('button'); reject.type = 'button'; reject.textContent = 'Rechazar';
    reject.onclick = () => void sharingRequest(`/shared-spaces/${encodeURIComponent(space.slug)}/proposals/${encodeURIComponent(proposal.id)}/reject`, 'POST')
      .then(() => drawSharing(host));
    actions.append(accept, reject); row.append(text, comparison, actions); list.append(row);
  }
  if (pending.length === 0) { const empty = document.createElement('li'); empty.textContent = 'No hay propuestas esperando revisión.'; list.append(empty); }
  box.append(list); return box;
}

function effectivePages(space: SharedAdministration, pages: PageSummary[]): HTMLElement {
  const box = document.createElement('details'); box.className = 'sharing-group sharing-effective-membership';
  box.dataset['sharingKey'] = `space:${space.id}:effective-pages`;
  const heading = document.createElement('summary');
  heading.textContent = `Pertenencia efectiva · ${space.effectivePages.length}`;
  box.append(heading);
  const note = document.createElement('p'); note.className = 'settings-note';
  note.textContent = 'Estas páginas cumplen los criterios del espacio o fueron incorporadas manualmente.';
  const search = document.createElement('input'); search.type = 'search';
  search.placeholder = 'Buscar una página perteneciente';
  search.setAttribute('aria-label', 'Buscar páginas pertenecientes al espacio');
  const list = document.createElement('ul'); list.className = 'sharing-list sharing-effective-pages';
  const draw = (): void => {
    list.replaceChildren();
    const asked = search.value.trim().toLocaleLowerCase('es');
    const admittedPages = space.effectivePages.map((admitted) => ({
      ...admitted, title: pages.find((page) => page.id === admitted.page)?.title ?? admitted.page,
    })).filter((admitted) => `${admitted.title} ${admitted.reasons.join(' ')}`
      .toLocaleLowerCase('es').includes(asked));
    for (const admitted of admittedPages) {
      const row = document.createElement('li');
      const text = document.createElement('span'); text.textContent = admitted.title;
      const reason = document.createElement('small'); reason.textContent = admitted.reasons.join(' + ') || 'sin razón declarada';
      text.append(reason); row.append(text); list.append(row);
    }
    if (admittedPages.length === 0) {
      const empty = document.createElement('li');
      empty.textContent = space.effectivePages.length === 0
        ? 'El espacio todavía no contiene páginas.' : 'Ninguna página coincide con la búsqueda.';
      list.append(empty);
    }
  };
  search.addEventListener('input', draw);
  draw();
  box.append(note, plainControlField('Buscar páginas pertenecientes', search), list); return box;
}

function participantDirectory(host: HTMLElement, participants: ParticipantIdentity[]): HTMLElement {
  const details = document.createElement('details'); details.className = 'sharing-people';
  const humans = participants.filter((one) => one.kind === 'human');
  const summary = document.createElement('summary'); summary.textContent = `Identidades declaradas · ${humans.length}`; details.append(summary);
  const note = document.createElement('p'); note.className = 'settings-note';
  note.textContent = 'La persona se declara una sola vez. Después puede recibir varias invitaciones, registrar dispositivos, abrir sesiones y recibir permisos sin convertirse en otra identidad.';
  details.append(note);
  const list = document.createElement('ul'); list.className = 'sharing-list';
  for (const person of humans) {
    const row = document.createElement('li'); const text = document.createElement('span');
    text.textContent = person.name;
    const identity = document.createElement('small'); identity.textContent = `${person.id} · ${person.status}`;
    text.append(identity); row.append(text); list.append(row);
  }
  if (humans.length === 0) { const empty = document.createElement('li'); empty.textContent = 'Todavía no hay personas declaradas.'; list.append(empty); }
  const declaration = document.createElement('form'); declaration.className = 'sharing-publish';
  const name = document.createElement('input'); name.placeholder = 'Nombre de la persona'; name.autocomplete = 'name';
  const create = document.createElement('button'); create.type = 'submit'; create.textContent = 'Declarar persona';
  declaration.append(plainControlField('Nombre de la persona', name), create);
  declaration.onsubmit = (event) => void (async () => {
    event.preventDefault(); if (name.value.trim() === '') { name.focus(); return; }
    create.disabled = true;
    try {
      await sharingRequest('/participants', 'POST', { name: name.value.trim(), kind: 'human' });
      await drawSharing(host);
    } catch (error) {
      void veraAlert(error instanceof Error ? error.message : 'No se pudo declarar la identidad.');
      create.disabled = false;
    }
  })();
  details.append(list, declaration); return details;
}

function criteriaAdministration(host: HTMLElement, space: SharedAdministration): HTMLElement {
  const box = document.createElement('div'); box.className = 'sharing-group';
  const heading = document.createElement('h4'); heading.textContent = 'Criterios de pertenencia'; box.append(heading);
  const list = document.createElement('ul'); list.className = 'sharing-list';
  for (const criterion of space.criteria) {
    const row = document.createElement('li'); const text = document.createElement('span');
    text.textContent = `${criterion.key}:: ${criterion.value}`; row.append(text);
    const remove = administrationIconButton('trash-2', `Quitar criterio ${criterion.key}`, { danger: true });
    remove.onclick = () => void sharingRequest(`/shared-spaces/${encodeURIComponent(space.slug)}/criteria/${encodeURIComponent(criterion.id)}`, 'DELETE')
      .then(() => drawSharing(host)); row.append(remove); list.append(row);
  }
  if (space.criteria.length === 0) {
    const empty = document.createElement('li'); empty.textContent = 'Ninguno; puedes comenzar vacío o usar inclusiones explícitas.'; list.append(empty);
  }
  const add = document.createElement('form'); add.className = 'sharing-publish';
  const key = document.createElement('input'); key.placeholder = 'propiedad';
  const value = document.createElement('input'); value.placeholder = 'valor exacto';
  const button = document.createElement('button'); button.type = 'submit'; button.textContent = 'Agregar criterio';
  add.append(plainControlField('Propiedad', key), plainControlField('Valor exacto', value), button);
  add.addEventListener('submit', (event) => void (async () => {
    event.preventDefault(); if (key.value.trim() === '' || value.value.trim() === '') return;
    button.disabled = true;
    await sharingRequest(`/shared-spaces/${encodeURIComponent(space.slug)}/criteria`, 'POST',
      { key: key.value, value: value.value }); await drawSharing(host);
  })());
  box.append(list, add); return box;
}

function manualPagesAdministration(host: HTMLElement, space: SharedAdministration, pages: PageSummary[]): HTMLElement {
  const box = document.createElement('div'); box.className = 'sharing-group';
  const heading = document.createElement('h4'); heading.textContent = 'Páginas incluidas explícitamente'; box.append(heading);
  const list = document.createElement('ul'); list.className = 'sharing-list';
  for (const pageId of space.manualPages) {
    const row = document.createElement('li'); const text = document.createElement('span');
    text.textContent = pages.find((page) => page.id === pageId)?.title ?? pageId; row.append(text);
    const remove = administrationIconButton('trash-2', `Quitar página ${text.textContent ?? pageId}`, { danger: true });
    remove.onclick = () => void sharingRequest(`/shared-spaces/${encodeURIComponent(space.slug)}/pages/${encodeURIComponent(pageId)}`, 'DELETE')
      .then(() => drawSharing(host)); row.append(remove); list.append(row);
  }
  if (space.manualPages.length === 0) {
    const empty = document.createElement('li'); empty.textContent = 'Ninguna; sólo se aplican los criterios.'; list.append(empty);
  }
  const add = document.createElement('form'); add.className = 'sharing-publish';
  const select = document.createElement('select'); const first = document.createElement('option');
  first.value = ''; first.textContent = 'Elegir página…'; select.append(first);
  for (const page of pages.filter((one) => !space.manualPages.includes(one.id))) {
    const option = document.createElement('option'); option.value = page.id; option.textContent = page.title; select.append(option);
  }
  const button = document.createElement('button'); button.type = 'submit'; button.textContent = 'Incluir página';
  add.append(plainControlField('Página', select), button);
  add.addEventListener('submit', (event) => void (async () => {
    event.preventDefault(); if (select.value === '') return; button.disabled = true;
    await sharingRequest(`/shared-spaces/${encodeURIComponent(space.slug)}/pages`, 'POST', { page: select.value });
    await drawSharing(host);
  })());
  box.append(list, add); return box;
}

function sharingSummary(icon: 'public' | 'authenticated', name: string, ...facts: string[]): HTMLElement {
  const summary = document.createElement('summary');
  const identity = document.createElement('span'); identity.className = 'sharing-space-identity';
  const mark = document.createElement('span'); mark.className = 'sharing-space-icon'; mark.setAttribute('aria-hidden', 'true');
  mark.append(sharingIcon(icon));
  const named = document.createElement('strong'); named.textContent = name;
  identity.append(mark, named);
  const metadata = document.createElement('span'); metadata.className = 'sharing-space-facts';
  for (const fact of facts) { const badge = document.createElement('span'); badge.textContent = fact; metadata.append(badge); }
  const affordance = document.createElement('span'); affordance.className = 'sharing-space-affordance'; affordance.setAttribute('aria-hidden', 'true'); affordance.textContent = '›';
  summary.append(identity, metadata, affordance); return summary;
}

function sharingIcon(kind: 'public' | 'authenticated'): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
  const paths = kind === 'public'
    ? ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M3 12h18', 'M12 3c2.2 2.5 3.3 5.5 3.3 9S14.2 18.5 12 21', 'M12 3C9.8 5.5 8.7 8.5 8.7 12S9.8 18.5 12 21']
    : ['M6.5 10V7.5a5.5 5.5 0 0 1 11 0V10', 'M5 10h14v11H5z', 'M12 14v3'];
  for (const data of paths) { const path = document.createElementNS(ns, 'path'); path.setAttribute('d', data); svg.append(path); }
  return svg;
}

function invitationForm(host: HTMLElement, space: SharedAdministration): HTMLElement {
  const box = document.createElement('div'); box.className = 'sharing-group';
  const heading = document.createElement('h4'); heading.textContent = 'Nueva invitación';
  const explanation = document.createElement('p'); explanation.className = 'settings-note';
  explanation.textContent = 'Elige una identidad ya declarada. El enlace añade acceso a esa persona; no crea otra identidad.';
  const personLabel = document.createElement('label'); personLabel.className = 'sharing-field';
  const personName = document.createElement('span'); personName.textContent = 'Persona';
  const participant = document.createElement('select');
  for (const person of space.people.filter((one) => one.kind === 'human' && one.status === 'active')) {
    const option = document.createElement('option'); option.value = person.id; option.textContent = person.name;
    participant.append(option);
  }
  personLabel.append(personName, participant);
  const contact = field('Contacto de entrega (opcional)', '', 'correo o referencia');
  const permissions = document.createElement('div'); permissions.className = 'sharing-permissions';
  const controls: { permission: SharedPermission; input: HTMLInputElement }[] = [];
  for (const permission of ['read', 'contribute', 'edit'] as SharedPermission[]) {
    const label = document.createElement('label'); const input = document.createElement('input'); input.type = 'checkbox';
    input.checked = permission === 'read'; input.disabled = permission === 'read'; label.append(input, ` ${permission}`);
    controls.push({ permission, input }); permissions.append(label);
  }
  const durationLabel = document.createElement('label'); durationLabel.className = 'sharing-field';
  const durationName = document.createElement('span'); durationName.textContent = 'Vigencia';
  const duration = document.createElement('select');
  for (const [milliseconds, label] of [[3_600_000, 'Una hora'], [86_400_000, 'Un día'],
    [604_800_000, 'Siete días'], [2_592_000_000, 'Treinta días']] as const) {
    const option = document.createElement('option'); option.value = String(milliseconds); option.textContent = label;
    option.selected = milliseconds === 604_800_000; duration.append(option);
  }
  durationLabel.append(durationName, duration);
  const create = document.createElement('button'); create.type = 'button'; create.textContent = 'Crear enlace de invitación';
  const result = document.createElement('div'); result.className = 'sharing-invitation-result';
  create.onclick = () => void (async () => {
    create.disabled = true; create.textContent = 'Creando…';
    try {
      const made = await sharingRequest(`/shared-spaces/${encodeURIComponent(space.slug)}/invitations`, 'POST', {
        participant: participant.value,
        intendedContact: contact.input.value,
        permissions: controls.filter((one) => one.input.checked).map((one) => one.permission),
        lifetimeMs: Number(duration.value),
      });
      const url = new URL(made.url, location.origin).href;
      rememberInvitationUrl(String(made.id), url);
      const issued = document.createElement('div'); issued.className = 'sharing-issued-invitation';
      const identity = document.createElement('p'); identity.className = 'settings-note';
      identity.textContent = `Invitación nueva · ${String(made.id)}`;
      const output = document.createElement('input'); output.readOnly = true; output.value = url;
      const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = 'Copiar enlace';
      copy.onclick = () => void navigator.clipboard.writeText(url)
        .then(() => { copy.textContent = 'Copiado'; })
        .catch(() => {
          output.focus(); output.select();
          copy.textContent = 'No se pudo copiar; el enlace quedó seleccionado';
        });
      const warning = document.createElement('p'); warning.className = 'settings-note';
      warning.textContent = `Este secreto sólo se muestra ahora. Vence ${new Date(made.expiresAt).toLocaleString()} y puede revocarse antes desde esta administración.`;
      issued.append(identity, output, copy, warning);
      // Sólo el enlace vigente queda a la vista: varias tarjetas idénticas
      // convertían un portapapeles viejo en una invitación aparentemente nueva.
      result.replaceChildren(issued);
      contact.input.value = ''; create.textContent = 'Crear otro enlace'; create.disabled = false;
    } catch (error) {
      const failure = document.createElement('p'); failure.className = 'settings-note';
      failure.textContent = error instanceof Error ? error.message : 'No se pudo crear.'; result.prepend(failure);
      create.textContent = 'Crear enlace de invitación'; create.disabled = false;
    }
  })();
  box.append(heading, explanation, personLabel, contact.label, durationLabel, permissions, create, result); return box;
}

function invitations(host: HTMLElement, space: SharedAdministration): HTMLElement {
  const box = document.createElement('div'); box.className = 'sharing-group';
  const heading = document.createElement('h4'); heading.textContent = 'Invitaciones'; box.append(heading);
  if (space.invitations.length === 0) { const empty = document.createElement('p'); empty.className = 'settings-note'; empty.textContent = 'Ninguna todavía.'; box.append(empty); return box; }
  const list = document.createElement('ul'); list.className = 'sharing-list';
  for (const invitation of space.invitations) {
    const row = document.createElement('li');
    const expiry = invitation.status === 'pending' ? ` · vence ${new Date(invitation.expiresAt).toLocaleString()}` : '';
    const text = document.createElement('span'); text.textContent = `${invitation.intendedContact ?? 'Sin destinatario'} · ${invitation.permissions.join(', ')} · ${invitation.status}${expiry}`;
    row.append(text);
    if (invitation.status === 'pending') {
      const heldUrl = rememberedInvitationUrl(invitation.id);
      if (heldUrl !== null) {
        const address = document.createElement('input'); address.readOnly = true; address.value = heldUrl;
        address.setAttribute('aria-label', `Enlace pendiente para ${invitation.intendedContact ?? 'esta persona'}`);
        const copy = administrationIconButton('copy', 'Copiar enlace pendiente');
        copy.onclick = () => void navigator.clipboard.writeText(heldUrl)
          .then(() => { copy.textContent = 'Copiado'; })
          .catch(() => { address.focus(); address.select(); copy.textContent = 'Enlace seleccionado'; });
        row.append(address, copy);
      }
      const revoke = administrationIconButton('x', 'Revocar invitación', { danger: true });
      revoke.onclick = () => void sharingRequest(`/shared-spaces/${encodeURIComponent(space.slug)}/invitations/${encodeURIComponent(invitation.id)}`, 'DELETE')
        .then(() => { forgetInvitationUrl(invitation.id); void drawSharing(host); }); row.append(revoke);
    }
    const remove = administrationIconButton('trash-2', 'Eliminar invitación', { danger: true });
    remove.onclick = async () => {
      if (!await veraConfirm('¿Eliminar definitivamente esta invitación? Si fue canjeada, también se revocará el acceso de esa persona. Esta acción no se puede deshacer.', true)) return;
      remove.disabled = true;
      void sharingRequest(`/shared-spaces/${encodeURIComponent(space.slug)}/invitations/${encodeURIComponent(invitation.id)}/permanent`, 'DELETE')
        .then(() => {
          forgetInvitationUrl(invitation.id);
          row.remove();
        })
        .catch(async (error: unknown) => { remove.disabled = false; await veraAlert(error instanceof Error ? error.message : 'No se pudo eliminar.'); });
    };
    row.append(remove);
    list.append(row);
  }
  box.append(list); return box;
}

function participants(host: HTMLElement, space: SharedAdministration): HTMLElement {
  const box = document.createElement('div'); box.className = 'sharing-group';
  const heading = document.createElement('h4'); heading.textContent = 'Participantes autenticados'; box.append(heading);
  const active = space.participants.filter((person) => person.status === 'active');
  const revoked = space.participants.filter((person) => person.status === 'revoked');
  if (active.length === 0) { const empty = document.createElement('p'); empty.className = 'settings-note'; empty.textContent = 'No hay participantes con acceso activo.'; box.append(empty); }
  const list = document.createElement('ul'); list.className = 'sharing-list';
  for (const person of active) {
    const row = document.createElement('li');
    const text = document.createElement('span');
    text.textContent = `${person.name} · ${person.authenticators} dispositivos · ${person.activeSessions} sesiones · ${person.status}`;
    row.append(text);
    if (person.status === 'active') {
      const permissionControls = document.createElement('span'); permissionControls.className = 'sharing-permissions';
      for (const permission of ['read', 'contribute', 'edit'] as SharedPermission[]) {
        const label = document.createElement('label'); const input = document.createElement('input'); input.type = 'checkbox';
        input.checked = person.permissions.includes(permission); input.disabled = permission === 'read';
        input.onchange = () => void sharingRequest(`/shared-spaces/${encodeURIComponent(space.slug)}/grants/${encodeURIComponent(person.grant)}`, 'PATCH', {
          permissions: ['read', ...(['contribute', 'edit'] as SharedPermission[]).filter((one) =>
            one === permission ? input.checked : person.permissions.includes(one))],
        }).then(() => drawSharing(host));
        label.append(input, ` ${permission}`); permissionControls.append(label);
      }
      row.append(permissionControls);
    }
    if (person.activeSessions > 0) {
      const sessions = administrationIconButton('circle-x', `Cerrar sesiones de ${person.name}`);
      sessions.onclick = () => void sharingRequest(`/shared-spaces/${encodeURIComponent(space.slug)}/participants/${encodeURIComponent(person.participant)}/sessions`, 'DELETE')
        .then(() => drawSharing(host)); row.append(sessions);
    }
    if (person.status === 'active') {
      const revoke = administrationIconButton('x', `Revocar acceso de ${person.name}`, { danger: true });
      revoke.onclick = () => void sharingRequest(`/shared-spaces/${encodeURIComponent(space.slug)}/grants/${encodeURIComponent(person.grant)}`, 'DELETE')
        .then(() => drawSharing(host)); row.append(revoke);
    }
    list.append(row);
  }
  if (active.length > 0) box.append(list);
  if (revoked.length > 0) {
    const history = document.createElement('details'); history.className = 'sharing-revoked-history';
    const summary = document.createElement('summary'); summary.textContent = `Accesos revocados · ${revoked.length}`;
    const historical = document.createElement('ul'); historical.className = 'sharing-list';
    for (const person of revoked) {
      const row = document.createElement('li');
      const text = document.createElement('span'); text.textContent = `${person.name} · acceso revocado`;
      row.append(text); historical.append(row);
    }
    history.append(summary, historical); box.append(history);
  }
  return box;
}

const readableSize = (bytes: number): string =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;

/** La página persistente del almacén: encontrar, describir, usar y limpiar. */
export async function renderFilesAdministration(host: HTMLElement): Promise<void> {
  const { body } = createConfigurationSurface(host, {
    title: 'Administración de archivos',
    introduction: 'Los archivos guardados en Vera. Puedes describirlos, reemplazarlos o eliminarlos; Vera mantiene juntas sus referencias en las páginas.',
  });
  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'media-search';
  search.placeholder = 'Buscar por archivo, descripción o página enlazada…';
  search.id = 'media-search';
  const filter = document.createElement('select');
  filter.className = 'media-filter';
  filter.setAttribute('aria-label', 'Filtrar archivos por uso');
  filter.innerHTML = '<option value="all">Todos los archivos</option><option value="orphans-first">Huérfanos primero</option><option value="orphans">Sólo huérfanos</option><option value="used">Sólo enlazados</option>';
  const tools = document.createElement('div');
  tools.className = 'media-table-tools';
  const searchField = document.createElement('label'); searchField.htmlFor = search.id;
  searchField.append('Buscar archivos', search);
  const filterField = document.createElement('label'); filterField.append('Mostrar', filter);
  tools.append(searchField, filterField);
  const status = document.createElement('p');
  status.className = 'settings-note';
  status.textContent = 'Buscando en el almacén…';
  const scroll = document.createElement('div');
  scroll.className = 'media-table-scroll';
  const table = document.createElement('table');
  table.className = 'media-table';
  table.innerHTML = '<thead><tr><th>Archivo</th><th class="media-created-heading" aria-sort="descending"><button type="button">Fecha de creación ↓</button></th><th>Descripción</th><th>Enlazado desde</th><th>Acciones</th></tr></thead>';
  const createdHeading = table.querySelector<HTMLTableCellElement>('.media-created-heading')!;
  const createdSort = createdHeading.querySelector<HTMLButtonElement>('button')!;
  const list = document.createElement('tbody');
  table.append(list);
  scroll.append(table);
  body.append(tools, status, scroll);

  let files: CatalogAsset[];
  try {
    files = await api.media();
  } catch {
    status.textContent = 'No se pudo leer el almacén.';
    return;
  }

  const draw = (): void => {
    list.innerHTML = '';
    const asked = search.value.trim().toLocaleLowerCase('es');
    const mode = filter.value;
    const shown = files.filter((file) =>
      [file.originalName, file.path, file.description, file.alternativeText, ...file.usages.map((usage) => usage.pageTitle)]
        .some((value) => value?.toLocaleLowerCase('es').includes(asked)),
    ).filter((file) => mode !== 'orphans' || file.usages.length === 0)
      .filter((file) => mode !== 'used' || file.usages.length > 0)
      .sort((left, right) => {
        if (mode === 'orphans-first' && (left.usages.length === 0) !== (right.usages.length === 0)) {
          return left.usages.length === 0 ? -1 : 1;
        }
        return createdAscending ? left.createdAt - right.createdAt : right.createdAt - left.createdAt;
      });
    status.textContent = `${shown.length} ${shown.length === 1 ? 'archivo' : 'archivos'}`;
    for (const file of shown) list.append(mediaRow(file));
  };
  let createdAscending = false;
  search.addEventListener('input', draw);
  filter.addEventListener('change', draw);
  createdSort.addEventListener('click', () => {
    createdAscending = !createdAscending;
    createdHeading.setAttribute('aria-sort', createdAscending ? 'ascending' : 'descending');
    createdSort.textContent = `Fecha de creación ${createdAscending ? '↑' : '↓'}`;
    draw();
  });
  draw();
}

function mediaRow(file: CatalogAsset): HTMLTableRowElement {
  const row = document.createElement('tr');
  const preview = document.createElement('div');
  preview.className = 'media-preview';
  if (file.mediaType.startsWith('image/')) {
    const image = document.createElement('img');
    image.src = file.url;
    image.alt = file.alternativeText ?? '';
    image.loading = 'lazy';
    image.addEventListener('click', () => openMediaDetails(file));
    preview.append(image);
  } else if (file.mediaType.startsWith('audio/')) {
    const audio = document.createElement('audio');
    audio.src = file.url;
    audio.controls = true;
    audio.addEventListener('dblclick', () => openMediaDetails(file));
    preview.append(audio);
  } else {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'media-preview-button';
    button.textContent = file.mediaType === 'application/pdf' ? 'Previsualizar PDF' : 'Abrir archivo';
    button.addEventListener('click', () => openMediaDetails(file));
    preview.append(button);
  }
  const fileCell = document.createElement('td');
  fileCell.className = 'media-file-cell';
  const identity = document.createElement('div');
  const name = document.createElement('strong');
  name.textContent = file.originalName ?? file.path.split('/').pop() ?? 'Archivo';
  const facts = document.createElement('span');
  facts.className = 'media-facts';
  facts.textContent = `${file.mediaType} · ${readableSize(file.byteSize)}`;
  identity.append(name, facts);
  fileCell.append(preview, identity);

  const createdCell = document.createElement('td');
  createdCell.className = 'media-created';
  const created = new Date(file.createdAt);
  createdCell.textContent = new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium' }).format(created);
  createdCell.title = created.toLocaleString('es-CL');

  const metadata = document.createElement('td');
  const description = document.createElement('textarea');
  description.rows = 2;
  description.placeholder = 'Describe este archivo';
  description.value = file.description ?? '';
  const alt = document.createElement('input');
  alt.type = 'text';
  alt.placeholder = 'Texto alternativo';
  alt.value = file.alternativeText ?? '';
  alt.hidden = !file.mediaType.startsWith('image/');
  const descriptionField = configurationField('Descripción', description);
  const alternativeField = configurationField('Texto alternativo', alt);
  alternativeField.hidden = alt.hidden;
  metadata.append(descriptionField, alternativeField);

  const usageCell = document.createElement('td');
  usageCell.className = 'media-usages';
  if (file.usages.length === 0) {
    const orphan = document.createElement('span');
    orphan.className = 'media-orphan';
    orphan.textContent = 'Huérfano';
    usageCell.append(orphan);
  } else {
    for (const usage of file.usages) {
      const link = document.createElement('a');
      link.href = `/p/${encodeURIComponent(usage.pageTitle)}#${encodeURIComponent(usage.block)}`;
      link.textContent = usage.pageTitle;
      link.title = 'Ir al bloque que enlaza este archivo';
      usageCell.append(link);
    }
  }

  const actionCell = document.createElement('td');
  const actions = document.createElement('div');
  actions.className = 'media-card-actions';
  const inspect = administrationIconButton('eye', 'Previsualizar archivo');
  inspect.addEventListener('click', () => openMediaDetails(file));
  const save = administrationIconButton('save', 'Guardar descripción');
  const actionState = document.createElement('span');
  actionState.className = 'media-action-state';
  actionState.setAttribute('aria-live', 'polite');
  save.addEventListener('click', async () => {
    save.disabled = true;
    const result = await api.describeMedia(file.hash, { description: description.value, alternativeText: alt.value });
    save.disabled = false;
    if ('error' in result) { actionState.textContent = result.error; return; }
    file.description = result.description;
    file.alternativeText = result.alternativeText;
    actionState.textContent = 'Guardado';
    window.setTimeout(() => { actionState.textContent = ''; }, 1200);
  });
  const copy = administrationIconButton('copy', 'Copiar referencia');
  copy.addEventListener('click', async () => {
    const label = file.alternativeText || file.description || file.originalName || 'archivo';
    const destination = file.path.replace(/ /g, '%20');
    await navigator.clipboard.writeText(file.mediaType.startsWith('image/') ? `![${label}](${destination})` : `[${label}](${destination})`);
    actionState.textContent = 'Referencia copiada';
    window.setTimeout(() => { actionState.textContent = ''; }, 1200);
  });
  const remove = administrationIconButton('trash-2', 'Eliminar archivo', { danger: true, className: 'media-delete' });
  remove.title = file.usages.length > 0
    ? `Eliminar el archivo y retirarlo de ${file.usages.length} ${file.usages.length === 1 ? 'bloque' : 'bloques'}`
    : 'Eliminar este archivo';
  remove.addEventListener('click', async () => {
    const named = file.originalName ?? file.path;
    const scope = file.usages.length === 0
      ? 'No está incrustado en ninguna página.'
      : `También desaparecerá de ${file.usages.length} ${file.usages.length === 1 ? 'bloque' : 'bloques'}.`;
    if (!await veraConfirm(`¿Eliminar definitivamente «${named}»?\n\n${scope}`, true)) return;
    remove.disabled = true;
    const result = await api.deleteMedia(file.hash);
    if ('error' in result) {
      actionState.textContent = result.error;
      remove.disabled = false;
      return;
    }
    row.remove();
  });
  actions.append(inspect, save, copy, remove, actionState);
  actionCell.append(actions);
  row.append(fileCell, createdCell, metadata, usageCell, actionCell);
  return row;
}

async function drawLibrary(host: HTMLElement, handlers: SettingsHandlers): Promise<void> {
  heading(host, 'Biblioteca', 'Identidad, materiales y continuidad del cuaderno.');
  const shared = handlers.sharedSpace();
  if (shared === null) await drawDesktopUpdates(host);
  if (shared === null) await drawInstanceConfiguration(host);
  heading(host, 'Materiales', 'Lo que la biblioteca contiene y registra.');
  const actions = document.createElement('div');
  actions.className = 'settings-destinations';
  actions.append(destination(
    'Importar documentos',
    shared === null
      ? 'Preparar varios archivos o una carpeta y convertirlos en páginas'
      : `Crear páginas dentro de «${shared.name}» y conservar sus archivos originales`,
    handlers.onImportDocuments,
  ));
  if (shared === null) {
    actions.append(
      destination('Archivos', 'Encontrar, describir y cuidar imágenes, audios y documentos', handlers.onOpenFiles),
    );
  }
  actions.append(destination(
    'Registro de actividad',
    'Cambios atribuidos, eliminaciones y restauraciones de la biblioteca',
    handlers.onOpenActivity,
  ));
  actions.append(destination(
    'Registro de diagnóstico',
    'Errores operativos locales de Vera, Desktop y el navegador',
    handlers.onOpenDiagnostics,
  ));
  host.append(actions);
}

type DesktopUpdateStatus = {
  currentVersion: string;
  automaticInstallation: boolean;
  releaseUrl: string;
};

type DesktopUpdateCheck = DesktopUpdateStatus & {
  latestVersion: string;
  updateAvailable: boolean;
};

type DesktopUpdatesBridge = {
  status(): Promise<DesktopUpdateStatus>;
  check(): Promise<DesktopUpdateCheck>;
  openRelease(url: string): Promise<{ opened: boolean }>;
};

const desktopUpdatesBridge = (): DesktopUpdatesBridge | null =>
  (window as unknown as { veraUpdates?: DesktopUpdatesBridge }).veraUpdates ?? null;

async function drawDesktopUpdates(host: HTMLElement): Promise<void> {
  const bridge = desktopUpdatesBridge();
  if (bridge === null) return;
  heading(host, 'Vera Desktop', 'Versión instalada y actualizaciones publicadas por MediaFranca.');
  const panel = document.createElement('section');
  panel.className = 'desktop-updates';
  const status = document.createElement('p');
  status.className = 'settings-note';
  status.textContent = 'Leyendo la versión instalada…';
  const actions = document.createElement('div');
  actions.className = 'settings-actions';
  const check = document.createElement('button');
  check.type = 'button';
  check.className = 'settings-action';
  check.textContent = 'Buscar actualizaciones';
  const download = document.createElement('button');
  download.type = 'button';
  download.className = 'settings-action';
  download.textContent = 'Descargar actualización';
  download.hidden = true;
  actions.append(check, download);
  panel.append(status, actions);
  host.append(panel);

  try {
    const current = await bridge.status();
    status.textContent = `Versión instalada: ${current.currentVersion}.`;
  } catch {
    status.textContent = 'No se pudo leer la versión de Vera Desktop.';
  }

  check.addEventListener('click', () => {
    check.disabled = true;
    download.hidden = true;
    status.textContent = 'Buscando la última release estable…';
    void bridge.check().then((result) => {
      if (!result.updateAvailable) {
        status.textContent = `Vera ${result.currentVersion} está al día.`;
        return;
      }
      status.textContent = `Vera ${result.latestVersion} está disponible. La memoria no será reemplazada al actualizar.`;
      download.hidden = false;
      download.onclick = () => void bridge.openRelease(result.releaseUrl);
    }).catch((error: unknown) => {
      status.textContent = error instanceof Error
        ? `No se pudo buscar la actualización: ${error.message}`
        : 'No se pudo buscar la actualización.';
    }).finally(() => { check.disabled = false; });
  });
}

function drawGovernment(host: HTMLElement, handlers: SettingsHandlers): void {
  heading(host, 'Gobierno', 'Objetos-plantilla, propiedades, relaciones y composiciones de esta biblioteca.');
  const government = document.createElement('div');
  government.className = 'settings-government';
  handlers.drawMemory?.(government);
  host.append(government);
}

function drawPeople(host: HTMLElement, handlers: SettingsHandlers): void {
  heading(host, 'Participantes', 'Identidades humanas y agentes, con su autoridad y formas de acceso.');
  const administration = document.createElement('div');
  administration.className = 'settings-destinations';
  administration.append(
    destination(
      'Mi perfil',
      'Identidad, contactos, recuperación y agentes propios',
      handlers.onOpenIdentity,
    ),
    destination(
      'Directorio',
      'Personas, agentes, roles, credenciales, sesiones e invitaciones',
      handlers.onOpenPeople,
    ),
    destination(
      'Espacios compartidos',
      'Publicación, páginas, participantes e invitaciones',
      handlers.onOpenSharing,
    ),
  );
  host.append(administration);
}

function todayTitle(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const value = (kind: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === kind)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

async function drawLibrarian(host: HTMLElement, handlers: SettingsHandlers): Promise<void> {
  const loading = document.createElement('p');
  loading.className = 'settings-note';
  loading.textContent = 'Leyendo el agente de biblioteca activo…';
  host.append(loading);
  const runtime = await api.librarianRuntime().catch(() => null);
  host.replaceChildren();
  const librarianName = runtime?.librarian?.name ?? 'Agente de biblioteca';
  heading(
    host,
    runtime?.librarian === null ? 'Agente de biblioteca aún no constituido' : `${librarianName} · agente de biblioteca`,
    'Un oficio singular de esta Vera. Las demás inteligencias conectadas se administran como agentes dentro de Participantes.',
  );
  const actions = document.createElement('div');
  actions.className = 'settings-destinations';
  actions.append(
    destination(`Configurar ${librarianName}`, 'Constitución, manifiesto, harness, modelo, permisos y territorio', handlers.onOpenAgents),
    destination('Bitácora de hoy', `Lo que ${librarianName} hizo y decidió dentro del corpus`, () =>
      handlers.onOpenPage(todayTitle())),
  );
  host.append(actions);

  await drawVoiceConfiguration(host);
}

async function drawConnections(host: HTMLElement, handlers: SettingsHandlers): Promise<void> {
  heading(host, 'Conexiones', 'Puertas de Vera hacia afuera, entradas autorizadas y canales.');
  const group = (title: string, note: string): { details: HTMLDetailsElement; body: HTMLDivElement } => {
    const details = document.createElement('details');
    details.className = 'settings-connection-group';
    const summary = document.createElement('summary');
    const label = document.createElement('strong'); label.textContent = title;
    const explanation = document.createElement('span'); explanation.textContent = note;
    summary.append(label, explanation);
    const body = document.createElement('div'); body.className = 'settings-connection-group-body';
    details.append(summary, body);
    return { details, body };
  };

  const incoming = group('Hacia adentro', 'Capturas, clientes y aplicaciones que depositan o consultan contenido.');
  const incomingActions = document.createElement('div');
  incomingActions.className = 'settings-destinations';
  incomingActions.append(
    destination('Captura web', 'Autorizar Vera Clip y capturar contenido desde el navegador', () => handlers.onOpenPage('VERA: Conexiones')),
  );
  incoming.body.append(incomingActions);

  const directory = await api.participants().catch(() => null);
  const scopeLabel: Record<string, string> = {
    read: 'leer', write: 'escribir', discard: 'descartar', capture: 'capturar',
  };
  const agents = (directory?.participants ?? [])
    .filter((participant): participant is ParticipantIdentityView => participant.kind === 'agent');
  const owners = new Map<string, { name: string; agents: ParticipantIdentityView[] }>();
  for (const agent of agents) {
    const key = agent.principal?.id ?? 'unowned';
    const owner = owners.get(key) ?? {
      name: agent.principal?.name ?? 'Sin persona responsable',
      agents: [],
    };
    owner.agents.push(agent);
    owners.set(key, owner);
  }
  if (owners.size > 0) {
    const agentHeading = document.createElement('h4');
    agentHeading.className = 'settings-connection-subheading';
    agentHeading.textContent = 'Agentes autorizados';
    const ownerList = document.createElement('div');
    ownerList.className = 'settings-agent-owners';
    const collator = new Intl.Collator('es', { sensitivity: 'base' });
    for (const owner of [...owners.values()].sort((a, b) => collator.compare(a.name, b.name))) {
      owner.agents.sort((a, b) => collator.compare(a.name, b.name));
      const details = document.createElement('details');
      details.className = 'settings-agent-owner';
      const summary = document.createElement('summary');
      const ownerName = document.createElement('strong'); ownerName.textContent = owner.name;
      const count = document.createElement('span');
      count.textContent = `${owner.agents.length} ${owner.agents.length === 1 ? 'agente' : 'agentes'}`;
      summary.append(ownerName, count);
      const destinations = document.createElement('div');
      destinations.className = 'settings-destinations settings-agent-destinations';
      for (const agent of owner.agents) {
        const scopes = agent.scopes.map((scope) => scopeLabel[scope] ?? scope).join(', ') || 'sin permisos activos';
        const credentials = `${agent.credentials.active} ${agent.credentials.active === 1 ? 'credencial activa' : 'credenciales activas'}`;
        destinations.append(destination(
          agent.name,
          `${agent.status === 'active' ? 'activo' : 'suspendido'} · ${credentials} · ${scopes}`,
          () => handlers.onOpenParticipant(agent.id),
        ));
      }
      details.append(summary, destinations);
      ownerList.append(details);
    }
    incoming.body.append(agentHeading, ownerList);
  }

  const outgoing = group('Hacia afuera', 'Bibliotecas y servidores externos que Vera consulta o presenta.');
  const outgoingActions = document.createElement('div');
  outgoingActions.className = 'settings-destinations';
  const services = await api.services().catch(() => null);
  for (const service of services ?? []) {
    const policy = service.access === 'read-write' ? 'lectura y escritura' : 'sólo lectura';
    const label = service.title.replace(/^VERA\s*:\s*/i, '');
    outgoingActions.append(destination(
      label,
      `${service.service === 'zotero' ? 'Bibliografía' : service.service} · ${policy} · credencial ${service.secrets.length === 0 ? 'pendiente' : 'guardada'}`,
      () => handlers.onOpenPage(service.title),
    ));
  }
  if (!(services ?? []).some((service) => service.service === 'zotero')) {
    outgoingActions.append(destination(
      'Zotero',
      'Constituir la conexión bibliográfica de esta biblioteca',
      () => void createSpecialPage('VERA: Zotero', 'service', [['servicio', 'zotero']]).then(() => handlers.onOpenPage('VERA: Zotero')),
    ));
  }
  const special = await api.specialPages().catch(() => []);
  const embeddings = special.find((page) => page.kind === 'embeddings');
  outgoingActions.append(destination(
    'Incrustaciones',
    'Declarar qué servidores HTTPS pueden ejecutar contenido dentro de una página',
    () => embeddings === undefined
      ? void createSpecialPage('VERA: Incrustaciones', 'embeddings').then(() => handlers.onOpenPage('VERA: Incrustaciones'))
      : handlers.onOpenPage(embeddings.title),
  ));
  outgoing.body.append(outgoingActions);

  const editors = group('Editor externo', 'Aplicaciones locales usadas para editar Markdown y otros formatos.');
  await drawExternalEditors(editors.body);
  host.append(incoming.details, outgoing.details, editors.details);
}

async function createSpecialPage(
  title: string,
  kind: string,
  properties: readonly (readonly [string, string])[] = [],
): Promise<void> {
  const page = `page:${crypto.randomUUID()}`;
  const created = await api.submit({ kind: 'create_page', stableId: page, title, visibility: 'private' });
  if (created.status === 'rejected') return;
  await api.submit({ kind: 'set_property', page, propertyKey: 'special-kind', propertyValue: kind });
  for (const [propertyKey, propertyValue] of properties) {
    await api.submit({ kind: 'set_property', page, propertyKey, propertyValue });
  }
}

async function drawVoiceConfiguration(host: HTMLElement): Promise<void> {
  heading(
    host,
    'Voz',
    'Una capacidad opcional de esta instalación. Escuchar y hablar se activan por separado y sólo funcionan cuando su motor y modelo pasan la comprobación.',
  );
  const panel = document.createElement('section');
  panel.className = 'voice-configuration';
  const loading = document.createElement('p');
  loading.className = 'settings-note';
  loading.textContent = 'Comprobando hardware y motores locales…';
  panel.append(loading);
  host.append(panel);

  try {
    // Abrir Voz no espera a que Whisper y Python respondan a `--help`.
    // Primero se pinta la configuración guardada y el diagnóstico llega en un
    // segundo paso, sin presentar rutas no comprobadas como si funcionaran.
    let state = await api.voiceConfiguration(false);
    let localRevision = 0;
    const draw = (): void => {
      panel.innerHTML = '';
      const machine = document.createElement('p');
      machine.className = 'settings-note';
      machine.textContent = `${state.hardware.logicalCpus} CPU lógicas · ${state.hardware.memoryGiB} GiB RAM · ${state.hardware.architecture}. El tamaño del modelo y la concurrencia deben probarse en esta máquina.`;
      panel.append(machine);

      const switches = document.createElement('div');
      switches.className = 'voice-switches';
      const switchRow = (
        label: string,
        note: string,
        checked: boolean,
        disabled: boolean,
        change: (checked: boolean) => Promise<void>,
      ): HTMLElement => {
        const row = document.createElement('label');
        row.className = 'voice-switch';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = checked;
        input.disabled = disabled;
        const text = document.createElement('span');
        const name = document.createElement('strong');
        name.textContent = label;
        const detail = document.createElement('small');
        detail.textContent = note;
        text.append(name, detail);
        input.addEventListener('change', () => {
          localRevision += 1;
          input.disabled = true;
          void change(input.checked).catch(async (error: unknown) => {
            input.checked = !input.checked;
            await veraAlert(error instanceof Error ? error.message : 'No se pudo cambiar la voz.');
          }).finally(() => { input.disabled = false; });
        });
        row.append(input, text);
        return row;
      };
      const save = async (next: Partial<typeof state.switches> & { paths?: Partial<VoiceRuntimePaths> }): Promise<void> => {
        state = await api.configureVoice(next);
        document.dispatchEvent(new CustomEvent('vera:voice-configuration', { detail: {
          enabled: state.switches.enabled,
          speechToText: state.speechToText.effective,
          textToSpeech: state.textToSpeech.effective,
        } }));
        draw();
      };
      switches.append(
        switchRow('Activar voz', 'Interruptor maestro de esta Vera.', state.switches.enabled, false, (value) => save({ enabled: value })),
        switchRow(
          'Escuchar · speech-to-text',
          state.diagnosed
            ? `${state.speechToText.engine} · ${state.speechToText.effective ? 'lista' : state.speechToText.ready ? 'instalada, desactivada' : `falta ${state.speechToText.missing.join(', ')}`}`
            : 'Comprobando Whisper y FFmpeg en segundo plano…',
          state.switches.speechToText,
          !state.switches.enabled,
          (value) => save({ speechToText: value }),
        ),
        switchRow(
          'Hablar · text-to-speech',
          state.diagnosed
            ? `${state.textToSpeech.engine} · voz ${state.textToSpeech.voice} · ${state.textToSpeech.effective ? 'lista' : state.textToSpeech.ready ? 'instalada, desactivada' : `falta ${state.textToSpeech.missing.join(', ')}`}`
            : 'Comprobando síntesis local en segundo plano…',
          state.switches.textToSpeech,
          !state.switches.enabled,
          (value) => save({ textToSpeech: value }),
        ),
      );
      panel.append(switches);

      const diagnostic = document.createElement('p');
      diagnostic.className = 'settings-note voice-diagnostic-status';
      diagnostic.setAttribute('role', 'status');
      diagnostic.setAttribute('aria-live', 'polite');
      diagnostic.dataset['checking'] = String(!state.diagnosed);
      diagnostic.textContent = state.diagnosed
        ? state.speechToText.ready
          ? `Escucha comprobada: ${Object.values(state.speechToText.paths).filter(Boolean).join(' · ')}`
          : `Escucha incompleta: falta ${state.speechToText.missing.join(', ')}. Abre las rutas de escucha para elegir cada archivo.`
        : 'Comprobando whisper.cpp, el modelo y FFmpeg en segundo plano…';
      panel.append(diagnostic);

      const picker = (window as unknown as {
        veraVoiceConfiguration?: { choosePath(kind: keyof VoiceRuntimePaths): Promise<string | null> };
      }).veraVoiceConfiguration ?? null;
      const form = document.createElement('form');
      form.className = 'voice-path-form';
      const inputs = new Map<keyof VoiceRuntimePaths, HTMLInputElement>();
      let savePaths: HTMLButtonElement | null = null;
      const markPathsDirty = (): void => {
        localRevision += 1;
        if (savePaths === null) return;
        savePaths.disabled = false;
        savePaths.textContent = 'Comprobar y guardar';
      };
      const pathField = (
        key: keyof VoiceRuntimePaths,
        label: string,
        note: string,
        canChoose = true,
      ): HTMLElement => {
        const field = document.createElement('label'); field.className = 'voice-path-field';
        const name = document.createElement('span'); name.textContent = label;
        const entry = document.createElement('span'); entry.className = 'voice-path-entry';
        const input = document.createElement('input'); input.type = 'text'; input.value = state.paths[key];
        input.addEventListener('input', markPathsDirty);
        input.autocomplete = 'off'; input.spellcheck = false; inputs.set(key, input); entry.append(input);
        if (picker !== null && canChoose) {
          const choose = document.createElement('button'); choose.type = 'button'; choose.textContent = 'Buscar…';
          choose.addEventListener('click', () => {
            choose.disabled = true;
            choose.textContent = 'Buscando…';
            void picker.choosePath(key).then((path) => {
              if (path !== null) {
                input.value = path;
                markPathsDirty();
              }
            }).catch((error: unknown) => {
              window.alert(error instanceof Error ? error.message : 'No se pudo abrir el selector de archivos.');
            }).finally(() => {
              choose.disabled = false;
              choose.textContent = 'Buscar…';
            });
          });
          entry.append(choose);
        }
        const detail = document.createElement('small'); detail.textContent = note;
        field.append(name, entry, detail); return field;
      };
      const group = (title: string, open: boolean, ...fields: HTMLElement[]): HTMLElement => {
        const details = document.createElement('details'); details.className = 'voice-path-group';
        details.open = open;
        const summary = document.createElement('summary'); summary.textContent = title;
        details.append(summary, ...fields); return details;
      };
      const explanation = document.createElement('p'); explanation.className = 'settings-note';
      explanation.textContent = picker === null
        ? 'Estas rutas pertenecen a esta instalación. Puedes escribirlas a mano; Vera comprobará los ejecutables y modelos al guardar.'
        : 'Estas rutas pertenecen a esta instalación. Puedes escribirlas o buscar archivos y carpetas en este equipo.';
      form.append(
        explanation,
        group('Escuchar · rutas y modelo', !state.diagnosed || !state.speechToText.ready,
          pathField('ffmpeg', 'Conversor de audio', 'Ruta a ffmpeg; déjala vacía para buscarlo en PATH.'),
          pathField('speechToTextEngine', 'Motor STT', 'Ruta al ejecutable whisper-cli; vacía usa la detección automática.'),
          pathField('speechToTextModel', 'Modelo STT', 'Archivo ggml para whisper.cpp o nombre de modelo —por ejemplo small— para OpenAI Whisper.'),
          pathField('speechToTextLanguage', 'Idioma', 'Código de idioma que recibe Whisper.', false),
        ),
        group('Hablar · runtime y voz', false,
          pathField('textToSpeechPython', 'Python de TTS', 'Intérprete del entorno donde está instalado Kokoro.'),
          pathField('textToSpeechWorker', 'Worker de TTS', 'Programa versionado que conecta Vera con el motor.'),
          pathField('textToSpeechModelRoot', 'Modelos de TTS', 'Carpeta que contiene modelo, configuración y voces.'),
          pathField('textToSpeechVoice', 'Voz', 'Nombre de la voz instalada que usará el agente de biblioteca.', false),
          pathField('textToSpeechCacheRoot', 'Caché de audio', 'Carpeta regenerable; en contenedores conviene ubicarla bajo /data.'),
        ),
      );
      savePaths = document.createElement('button'); savePaths.type = 'submit'; savePaths.className = 'settings-action';
      savePaths.textContent = 'Configuración guardada'; savePaths.disabled = true; form.append(savePaths);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        if (savePaths === null) return;
        savePaths.disabled = true;
        savePaths.textContent = 'Comprobando y guardando…';
        diagnostic.dataset['checking'] = 'true';
        diagnostic.textContent = 'Comprobando las rutas y el modelo en segundo plano…';
        const paths = Object.fromEntries([...inputs].map(([key, input]) => [key, input.value.trim()])) as unknown as VoiceRuntimePaths;
        void save({ paths }).catch((error: unknown) => {
          void veraAlert(error instanceof Error ? error.message : 'No se pudo guardar la configuración de voz.');
          if (savePaths !== null) {
            savePaths.disabled = false;
            savePaths.textContent = 'Comprobar y guardar';
          }
        });
      });
      panel.append(form);

      const observed = document.createElement('dl'); observed.className = 'voice-paths';
      for (const [label, value] of [
        ['STT comprobado', Object.values(state.speechToText.paths).filter(Boolean).join(' · ') || 'sin conectar'],
        ['TTS comprobado', Object.values(state.textToSpeech.paths).filter(Boolean).join(' · ') || 'sin conectar'],
      ] as Array<[string, string]>) {
        const term = document.createElement('dt'); term.textContent = label;
        const detail = document.createElement('dd'); detail.textContent = value;
        observed.append(term, detail);
      }
      panel.append(observed);

      const install = document.createElement('div');
      install.className = 'voice-installation';
      const note = document.createElement('p');
      note.className = 'settings-note';
      note.textContent = state.installation.note;
      install.append(note);
      const installers: Array<[string, string]> = [
        ['Este equipo', state.installation.host],
        ['Docker / Fly', state.installation.container],
      ];
      for (const [label, command] of installers) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'settings-action';
        button.textContent = `Copiar instalación · ${label}`;
        button.addEventListener('click', () => {
          void navigator.clipboard.writeText(command).then(() => {
            button.textContent = 'Comando copiado';
            window.setTimeout(() => { button.textContent = `Copiar instalación · ${label}`; }, 1200);
          });
        });
        install.append(button);
      }
      panel.append(install);
    };
    draw();
    const diagnosisRevision = localRevision;
    void api.voiceConfiguration().then((diagnosed) => {
      if (!panel.isConnected || localRevision !== diagnosisRevision) return;
      state = diagnosed;
      draw();
    }).catch(() => {
      // La configuración guardada permanece operable. Guardar rutas vuelve a
      // ejecutar el diagnóstico y muestra su error concreto.
    });
  } catch (error) {
    loading.textContent = error instanceof Error ? error.message : 'No se pudo leer la configuración de voz.';
  }
}

async function drawInstanceConfiguration(host: HTMLElement): Promise<void> {
  const panel = document.createElement('section'); panel.className = 'library-overview';
  try {
    const view = await api.instanceProfile();
    const overview = document.createElement('header'); overview.className = 'library-overview-header';
    const identity = document.createElement('div'); identity.className = 'library-overview-identity';
    const title = document.createElement('h3'); title.textContent = view.libraryName;
    const description = document.createElement('p'); description.className = 'settings-note';
    description.textContent = `Biblioteca ${view.profile === 'collective' ? 'colectiva' : 'personal'}`;
    identity.append(title, description);
    overview.append(identity, createPortabilityActions());

    const details = document.createElement('details'); details.className = 'instance-configuration';
    const summary = document.createElement('summary');
    const summaryTitle = document.createElement('strong'); summaryTitle.textContent = 'Configurar biblioteca';
    const summaryNote = document.createElement('span');
    summaryNote.textContent = 'Nombre, identidad, sesiones y plazos efectivos';
    summary.append(summaryTitle, summaryNote); details.append(summary);
    const form = document.createElement('form'); form.className = 'instance-configuration-form';
    const name = document.createElement('input'); name.value = view.libraryName;
    name.required = true; name.maxLength = 120; name.autocomplete = 'off';
    const libraryBridge = (window as unknown as { veraLibraryLocation?: {
      status(): Promise<{
        current: string; system: string; portable: boolean;
        candidates: Array<{ root: string; label: string; modifiedAt: number; bytes: number; current: boolean }>;
      }>;
      select(root: string): Promise<{ relaunching: boolean }>;
      migrateToSystem(): Promise<{ backup: string | null; relaunching: boolean }>;
    } }).veraLibraryLocation;
    const desktopLocation = libraryBridge === undefined ? null : await libraryBridge.status().catch(() => null);
    const location = desktopLocation?.current ?? 'Gestionada por esta instalación';
    const lifetime = (value: number, options: Array<[number, string]>): HTMLSelectElement => {
      const select = document.createElement('select'); select.className = 'configuration-control';
      if (!options.some(([milliseconds]) => milliseconds === value)) {
        const current = document.createElement('option'); current.value = String(value);
        current.textContent = `${Math.round(value / 3_600_000)} horas · actual`; current.selected = true;
        select.append(current);
      }
      for (const [milliseconds, label] of options) {
        const choice = document.createElement('option'); choice.value = String(milliseconds);
        choice.textContent = label; choice.selected = milliseconds === value; select.append(choice);
      }
      return select;
    };
    const shortLifetimes: Array<[number, string]> = [
      [60 * 60 * 1000, '1 hora'], [2 * 60 * 60 * 1000, '2 horas'],
      [12 * 60 * 60 * 1000, '12 horas'], [24 * 60 * 60 * 1000, '1 día'],
      [3 * 24 * 60 * 60 * 1000, '3 días'], [7 * 24 * 60 * 60 * 1000, '7 días'],
    ];
    const longLifetimes: Array<[number, string]> = [
      [24 * 60 * 60 * 1000, '1 día'], [7 * 24 * 60 * 60 * 1000, '7 días'],
      [30 * 24 * 60 * 60 * 1000, '30 días'], [90 * 24 * 60 * 60 * 1000, '90 días'],
      [365 * 24 * 60 * 60 * 1000, '1 año'],
    ];
    const enrollmentLifetime = lifetime(view.identityPolicy.enrollmentLifetimeMs, shortLifetimes);
    const contactLifetime = lifetime(view.identityPolicy.contactVerificationLifetimeMs, shortLifetimes);
    const portableLifetime = lifetime(view.identityPolicy.portableIntentLifetimeMs, shortLifetimes);
    const sessionLifetime = lifetime(view.identityPolicy.sessionLifetimeMs, longLifetimes);
    const invitationLifetime = lifetime(view.identityPolicy.invitationLifetimeMs, longLifetimes);
    form.append(
      configurationField('Nombre', name, 'Nombre visible de esta biblioteca.'),
      configurationValue('Perfil', view.profile === 'collective' ? 'Colectiva' : 'Personal',
        'Cambiar entre personal y colectiva exige migrar a otra instancia.'),
      configurationValue('Ubicación de datos', location,
        desktopLocation === null ? 'Vera administra la raíz durable de esta instalación.' :
          'Esta ruta contiene SQLite, objetos, secretos locales y configuración de voz.'),
      configurationField('Matrículas de passkey', enrollmentLifetime,
        'Ventana para trasladar y abrir un enlace de alta o recuperación en otro dispositivo.'),
      configurationField('Verificación de contacto', contactLifetime,
        'Tiempo disponible para usar un código entregado por el adaptador elegido.'),
      configurationField('Confirmación de raíz portable', portableLifetime,
        'Tiempo disponible para aprobar con un dispositivo una nueva raíz humana.'),
      configurationField('Sesiones humanas', sessionLifetime,
        'Duración máxima de una sesión antes de volver a demostrar la identidad.'),
      configurationField('Invitaciones colectivas', invitationLifetime,
        'Vigencia inicial de las invitaciones emitidas por esta Vera.'),
    );
    const actions = document.createElement('div'); actions.className = 'instance-configuration-actions';
    const save = document.createElement('button'); save.type = 'submit'; save.className = 'settings-action';
    save.textContent = 'Guardar configuración';
    const result = document.createElement('p'); result.className = 'settings-note';
    result.setAttribute('aria-live', 'polite');
    actions.append(save, result); form.append(actions); details.append(form);
    if (desktopLocation !== null && !desktopLocation.portable && desktopLocation.candidates.length > 1) {
      const bridge = libraryBridge!;
      const chooser = document.createElement('section'); chooser.className = 'library-location-chooser';
      const chooserTitle = document.createElement('h3'); chooserTitle.textContent = 'Biblioteca que abre Vera';
      const explanation = document.createElement('p'); explanation.className = 'settings-note';
      explanation.textContent = 'Vera encontró más de una biblioteca. Elegir reinicia la aplicación; nunca fusiona ni reemplaza memoria en silencio.';
      const select = document.createElement('select'); select.className = 'configuration-control';
      for (const candidate of desktopLocation.candidates) {
        const option = document.createElement('option'); option.value = candidate.root;
        option.selected = candidate.current;
        option.textContent = `${candidate.label} · ${new Date(candidate.modifiedAt).toLocaleString('es-CL')} · ${candidate.root}`;
        select.append(option);
      }
      const choose = document.createElement('button'); choose.type = 'button'; choose.className = 'settings-action';
      choose.textContent = 'Abrir esta biblioteca';
      choose.onclick = () => void (async () => {
        choose.disabled = true; result.textContent = 'Guardando elección y reiniciando…';
        try { await bridge.select(select.value); }
        catch (error) { result.textContent = error instanceof Error ? error.message : 'No se pudo elegir la biblioteca.'; choose.disabled = false; }
      })();
      chooser.append(chooserTitle, explanation, select, choose);
      if (desktopLocation.current !== desktopLocation.system) {
        const migrate = document.createElement('button'); migrate.type = 'button'; migrate.className = 'settings-action';
        migrate.textContent = 'Trasladar a la ubicación durable';
        migrate.onclick = () => void (async () => {
          if (!confirm('Vera copiará la biblioteca completa, respaldará la anterior y reiniciará. La copia de origen permanecerá intacta.')) return;
          migrate.disabled = true; result.textContent = 'Copiando y verificando la biblioteca completa…';
          try { await bridge.migrateToSystem(); }
          catch (error) { result.textContent = error instanceof Error ? error.message : 'No se pudo trasladar la biblioteca.'; migrate.disabled = false; }
        })();
        chooser.append(migrate);
      }
      details.append(chooser);
    }
    form.addEventListener('submit', async (event) => {
      event.preventDefault(); save.disabled = true; result.textContent = 'Guardando…';
      try {
        const renamed = await api.renameLibrary(name.value);
        name.value = renamed.libraryName;
        await api.updateIdentityPolicy({
          enrollmentLifetimeMs: Number(enrollmentLifetime.value),
          contactVerificationLifetimeMs: Number(contactLifetime.value),
          portableIntentLifetimeMs: Number(portableLifetime.value),
          sessionLifetimeMs: Number(sessionLifetime.value),
          invitationLifetimeMs: Number(invitationLifetime.value),
        });
        result.textContent = 'Configuración guardada.';
      } catch (error) {
        result.textContent = error instanceof Error ? error.message : 'No se pudo guardar el nombre.';
      } finally { save.disabled = false; }
    });
    panel.append(overview, details);
  } catch (error) {
    const note = document.createElement('p'); note.className = 'settings-note';
    note.textContent = error instanceof Error ? error.message : 'No se pudo leer la identidad de esta biblioteca.';
    panel.append(note);
  }
  host.append(panel);
}

function createPortabilityActions(): HTMLElement {
  const backup = document.createElement('section');
  backup.className = 'settings-backup';
  const actions = document.createElement('div');
  actions.className = 'memory-portability';
  const download = document.createElement('a');
  download.className = 'settings-action';
  download.href = '/graph.vera';
  download.download = '';
  download.textContent = 'Descargar respaldo';

  const choose = document.createElement('button');
  choose.type = 'button';
  choose.className = 'settings-action';
  choose.textContent = 'Importar respaldo';
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.vera,application/vnd.vera.graph+json';
  input.hidden = true;
  const result = document.createElement('p');
  result.className = 'settings-note';
  result.setAttribute('aria-live', 'polite');
  choose.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (file === undefined) return;
    choose.disabled = true;
    result.textContent = `Importando ${file.name}…`;
    const imported = await api.importVera(file);
    if ('error' in imported) {
      result.textContent = `${imported.error}${imported.detail === undefined ? '' : `: ${imported.detail}`}`;
      choose.disabled = false;
      input.value = '';
      return;
    }
    result.textContent = `${imported.pages} páginas y ${imported.assets} assets incorporados. Recargando…`;
    window.setTimeout(() => window.location.reload(), 500);
  });
  actions.append(download, choose, input);
  backup.append(actions, result);
  return backup;
}

/** Un destino de configuración: una acción clara con su consecuencia debajo. */
function destination(label: string, note: string, open: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'settings-destination';
  const name = document.createElement('strong');
  name.textContent = label;
  const explanation = document.createElement('span');
  explanation.textContent = note;
  button.append(name, explanation);
  button.addEventListener('click', open);
  return button;
}

/** Un encabezado de sección, con su aclaración de cuándo vale lo que sigue. */
function heading(host: HTMLElement, label: string, note?: string): void {
  const title = document.createElement('h3');
  title.textContent = label;
  host.append(title);
  if (note === undefined) return;
  const said = document.createElement('p');
  said.className = 'settings-note';
  said.textContent = note;
  host.append(said);
}

function downloadDesignTokenPackage(tokens: DesignToken[], name: string): void {
  const colours = tokens.filter((token) => kindOf(token) === 'color');
  const contents = serialiseDesignTokenPackage(colours, new Date(), name);
  const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
  const link = document.createElement('a');
  const day = new Date().toISOString().slice(0, 10);
  link.href = url;
  const slug = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  link.download = `vera-diseno-${slug || day}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function drawTokenImportPreview(
  host: HTMLElement,
  current: DesignToken[],
  imported: ParsedDesignTokenPackage,
  handlers: SettingsHandlers,
): void {
  host.replaceChildren();
  host.className = 'token-import-preview';

  const title = document.createElement('h4');
  title.textContent = 'Vista previa de la importación';
  const origin = document.createElement('p');
  origin.className = 'settings-note';
  const exported = new Date(imported.package.exportedAt).toLocaleString('es-CL');
  origin.textContent = `${imported.supported.length} tokens compatibles · exportados ${exported}.`;
  host.append(title, origin);

  if (imported.unsupported.length > 0) {
    const warning = document.createElement('p');
    warning.className = 'token-import-warning';
    warning.textContent =
      `${imported.unsupported.length} tokens de otra versión se omitirán: ${imported.unsupported.join(', ')}.`;
    host.append(warning);
  }

  const modeLabel = document.createElement('label');
  modeLabel.className = 'token-import-mode';
  const modeText = document.createElement('span');
  modeText.textContent = 'Cómo aplicarlo';
  const mode = document.createElement('select');
  const choices: { value: TokenImportMode; label: string }[] = [
    { value: 'new', label: 'Añadir como un tema nuevo' },
    { value: 'merge', label: 'Fusionar con los colores del tema actual' },
    { value: 'replace', label: 'Reemplazar los colores del tema actual' },
  ];
  for (const choice of choices) {
    const option = document.createElement('option');
    option.value = choice.value;
    option.textContent = choice.label;
    mode.append(option);
  }
  modeLabel.append(modeText, mode);
  host.append(modeLabel);

  const consequence = document.createElement('p');
  consequence.className = 'settings-note';
  const differences = document.createElement('div');
  differences.className = 'token-import-differences';
  host.append(consequence, differences);

  const actions = document.createElement('div');
  actions.className = 'token-portability-actions';
  const apply = document.createElement('button');
  apply.type = 'button';
  apply.className = 'settings-action';
  apply.textContent = 'Aplicar importación';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'settings-reset';
  cancel.textContent = 'Cancelar';
  actions.append(apply, cancel);
  host.append(actions);

  let plan: DesignTokenImportPlan;
  const paint = (): void => {
    plan = planDesignTokenImport(current, imported, mode.value as TokenImportMode);
    consequence.textContent = plan.mode === 'new'
      ? 'Se añadirá un tema nuevo y el actual permanecerá intacto.'
      : plan.mode === 'merge'
        ? 'Sólo cambiarán los tokens presentes en el respaldo; los demás conservarán su valor actual.'
        : 'Los tokens ausentes volverán a la reserva canónica de Vera antes de aplicar el respaldo.';
    differences.replaceChildren();
    const summary = document.createElement('p');
    summary.className = 'token-import-summary';
    summary.textContent = plan.changes.length === 0
      ? 'No hay diferencias que aplicar.'
      : `${plan.changes.length} tokens cambiarán.`;
    differences.append(summary);
    if (plan.changes.length > 0) {
      const details = document.createElement('details');
      details.open = plan.changes.length <= 8;
      const heading = document.createElement('summary');
      heading.textContent = 'Ver valores antes y después';
      const list = document.createElement('ul');
      list.className = 'token-import-list';
      for (const change of plan.changes) {
        const item = document.createElement('li');
        const name = document.createElement('code');
        name.textContent = change.name;
        const values = document.createElement('span');
        values.textContent =
          `claro: ${change.before.light} → ${change.after.light}; ` +
          `oscuro: ${change.before.dark} → ${change.after.dark}`;
        item.append(name, values);
        list.append(item);
      }
      details.append(heading, list);
      differences.append(details);
    }
    apply.disabled = plan.mode !== 'new' && plan.changes.length === 0;
  };

  mode.addEventListener('change', paint);
  apply.addEventListener('click', () => {
    if (plan.mode === 'new') {
      handlers.onDesignImported(imported.package.name, plan.tokens);
      return;
    }
    saveTokenImportBackup(current);
    handlers.onTokensImported(plan.tokens);
  });
  cancel.addEventListener('click', () => host.remove());
  paint();
}

function drawTokenPortability(
  host: HTMLElement,
  tokens: DesignToken[],
  handlers: SettingsHandlers,
): void {
  const section = document.createElement('section');
  section.className = 'token-portability';
  const title = document.createElement('h3');
  title.textContent = 'Respaldo y traslado';
  const note = document.createElement('p');
  note.className = 'settings-note';
  note.textContent =
    'Exporta los valores claros y oscuros en un JSON legible. No incluye documentos, credenciales ni preferencias de este aparato.';
  const actions = document.createElement('div');
  actions.className = 'token-portability-actions';
  const exportButton = document.createElement('button');
  exportButton.type = 'button';
  exportButton.className = 'settings-action';
  exportButton.textContent = 'Exportar tema…';
  exportButton.addEventListener('click', () => {
    const library = handlers.designs();
    const active = library.designs.find((one) => one.id === library.active) ?? library.designs[0]!;
    downloadDesignTokenPackage(tokens, active.name);
  });
  const importButton = document.createElement('button');
  importButton.type = 'button';
  importButton.className = 'settings-action';
  importButton.textContent = 'Importar tema…';
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/json,.json';
  input.hidden = true;
  const status = document.createElement('div');
  status.setAttribute('aria-live', 'polite');
  importButton.addEventListener('click', () => input.click());
  input.addEventListener('change', () => void (async () => {
    const file = input.files?.[0];
    input.value = '';
    if (file === undefined) return;
    status.replaceChildren();
    if (file.size > 1_000_000) {
      status.textContent = 'El archivo es demasiado grande para ser un respaldo de tokens.';
      status.className = 'token-import-error';
      return;
    }
    try {
      const imported = parseDesignTokenPackage(await file.text());
      drawTokenImportPreview(status, tokens, imported, handlers);
    } catch (error) {
      status.className = 'token-import-error';
      status.textContent = error instanceof Error ? error.message : 'No se pudo leer el respaldo.';
    }
  })());
  actions.append(exportButton, importButton);

  const backup = loadTokenImportBackup();
  if (backup !== null) {
    const restore = document.createElement('button');
    restore.type = 'button';
    restore.className = 'settings-reset';
    restore.textContent = 'Deshacer la última importación';
    restore.addEventListener('click', () => {
      clearTokenImportBackup();
      handlers.onTokensImported(backup);
    });
    actions.append(restore);
  }

  section.append(title, note, actions, input, status);
  host.append(section);
}

function drawAppearance(
  host: HTMLElement,
  tokens: DesignToken[],
  handlers: SettingsHandlers,
): void {
  const scheme = handlers.scheme();

  const language = document.createElement('label');
  language.className = 'settings-language appearance-language';
  const languageName = document.createElement('span');
  languageName.textContent = t('language.label');
  const languageChoice = document.createElement('select');
  for (const [value, key] of [
    ['es-CL', 'language.spanish'],
    ['en', 'language.english'],
  ] as const satisfies ReadonlyArray<readonly [InterfaceLocale, MessageKey]>) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = t(key);
    option.selected = locale() === value;
    languageChoice.append(option);
  }
  languageChoice.setAttribute('aria-label', t('language.label'));
  languageChoice.addEventListener('change', () => {
    setLocale(languageChoice.value as InterfaceLocale);
    renderSettings(host, tokens, 'apariencia', handlers);
  });
  language.append(languageName, languageChoice);

  const common = document.createElement('details');
  common.className = 'appearance-group appearance-common';
  const commonSummary = document.createElement('summary');
  const commonHeading = document.createElement('strong');
  commonHeading.textContent = 'Lectura e interfaz';
  const commonNote = document.createElement('span');
  commonNote.textContent = 'Tipografías y medidas comunes';
  commonSummary.append(commonHeading, commonNote);
  const list = document.createElement('div');
  list.className = 'tokens appearance-common-list';
  common.append(commonSummary, list);

  const library = handlers.designs();
  // @guarantee NamedDesignsAreOperable: todas las operaciones tienen una
  // perilla visible aquí; ninguna exige editar JSON ni metadatos del corpus.
  const active = library.designs.find((one) => one.id === library.active) ?? library.designs[0]!;
  const designs = document.createElement('details');
  designs.className = 'appearance-group appearance-designs';
  const designsSummary = document.createElement('summary');
  const designsHeading = document.createElement('strong');
  designsHeading.textContent = 'Temas de diseño';
  const themeSummaryState = document.createElement('span');
  themeSummaryState.textContent = `${active.name} · ${scheme === 'dark' ? 'oscuro' : 'claro'}`;
  designsSummary.append(designsHeading, themeSummaryState);
  const designsNote = document.createElement('p');
  designsNote.className = 'settings-note';
  designsNote.textContent =
    'Cada tema guarda dos paletas —clara y oscura—, su nombre y sus respaldos. ' +
    'Las tipografías y medidas generales permanecen en Lectura e interfaz; la geometría del grafo permanece en Mapa.';
  const chooserRow = document.createElement('label');
  chooserRow.className = 'settings-field appearance-theme-choice';
  const chooserLabel = document.createElement('span');
  chooserLabel.textContent = 'Tema actual';
  const designChoice = document.createElement('select');
  designChoice.setAttribute('aria-label', 'Tema de color actual');
  for (const design of library.designs) {
    const option = document.createElement('option');
    option.value = design.id;
    option.textContent = design.name;
    option.selected = design.id === library.active;
    designChoice.append(option);
  }
  designChoice.addEventListener('change', () => handlers.onDesignSelected(designChoice.value));
  chooserRow.append(chooserLabel, designChoice);

  const nameRow = document.createElement('label');
  nameRow.className = 'settings-field appearance-theme-name';
  const nameLabel = document.createElement('span');
  nameLabel.textContent = 'Nombre';
  const name = document.createElement('input');
  name.type = 'text';
  name.value = active.name;
  name.addEventListener('change', () => handlers.onDesignRenamed(name.value));
  nameRow.append(nameLabel, name);

  const actions = document.createElement('div');
  actions.className = 'settings-actions appearance-design-actions';
  const add = administrationIconButton('plus', 'Nuevo tema');
  add.title = 'Crea un tema con la paleta de origen';
  add.addEventListener('click', () => handlers.onDesignCreated(false));
  const duplicate = administrationIconButton('copy', 'Duplicar tema');
  duplicate.title = 'Copia el tema actual con otro nombre';
  duplicate.addEventListener('click', () => handlers.onDesignCreated(true));
  const remove = administrationIconButton('trash-2', `Eliminar ${active.name}`, { danger: true });
  remove.disabled = library.designs.length < 2;
  remove.title = remove.disabled ? 'Debe quedar al menos un tema' : `Elimina ${active.name}`;
  remove.addEventListener('click', () => handlers.onDesignRemoved());
  actions.append(add, duplicate, remove);

  /*
   * Claro u oscuro, aquí y no en la barra.
   *
   * Era un botón permanente entre los de arriba, y en un teléfono la barra es el
   * recurso más escaso que hay: cada icono que se queda ahí es uno que compite
   * con hablar, buscar y volver al día. El tema se cambia dos veces al día como
   * mucho —al anochecer y poco más— y lo que se usa dos veces al día no vive
   * donde lo que se usa veinte.
   *
   * Y aquí está en su sitio: debajo se editan los colores de ese mismo esquema,
   * así que elegir cuál se está mirando es la primera decisión de esta página.
   */
  const chooser = document.createElement('div');
  chooser.className = 'scheme-choice';

  const label = document.createElement('span');
  label.className = 'settings-label';
  label.textContent = 'Esquema';
  chooser.append(label);

  // Con icono y no con palabra: «claro» y «oscuro» miden distinto, y dos
  // botones de anchos distintos para elegir entre dos cosas equivalentes leen
  // como si una pesara más. El sol y la luna miden lo mismo y se reconocen sin
  // leerse. El nombre sigue estando donde hace falta, en la etiqueta accesible.
  const options: { value: ColourScheme; shape: 'sun' | 'moon'; text: string }[] = [
    { value: 'light', shape: 'sun', text: 'claro' },
    { value: 'dark', shape: 'moon', text: 'oscuro' },
  ];
  for (const option of options) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'scheme-option';
    button.innerHTML = icon(option.shape);
    button.setAttribute('aria-label', `Esquema ${option.text}`);
    button.title = `Esquema ${option.text}`;
    const here = scheme === option.value;
    button.setAttribute('aria-pressed', String(here));
    if (here) button.classList.add('here');
    button.addEventListener('click', () => handlers.onScheme(option.value));
    chooser.append(button);
  }
  const themeControls = document.createElement('div');
  themeControls.className = 'appearance-theme-controls';
  themeControls.append(chooserRow, nameRow);
  const themeToolbar = document.createElement('div');
  themeToolbar.className = 'appearance-theme-toolbar';
  themeToolbar.append(themeControls, actions, chooser);

  const intro = document.createElement('p');
  intro.className = 'settings-note';
  intro.textContent =
    `Se está editando el esquema ${scheme === 'dark' ? 'oscuro' : 'claro'}. ` +
    'El tema modifica sus colores y conserva las medidas generales.';

  const colours = document.createElement('section');
  colours.className = 'appearance-colours';
  const coloursHeading = document.createElement('h3');
  coloursHeading.textContent = scheme === 'dark' ? 'Colores oscuros' : 'Colores claros';
  const coloursNote = document.createElement('p');
  coloursNote.className = 'settings-note';
  coloursNote.textContent =
    `Estos valores pertenecen a la paleta ${scheme === 'dark' ? 'oscura' : 'clara'} de «${active.name}». ` +
    'El sol y la luna cambian directamente la paleta que se muestra y se edita.';
  const advancedList = document.createElement('div');
  advancedList.className = 'tokens appearance-color-grid';

  const presentation = document.createElement('details');
  presentation.className = 'appearance-group appearance-surface appearance-presentations';
  const presentationSummary = document.createElement('summary');
  const presentationHeading = document.createElement('strong');
  presentationHeading.textContent = 'Presentaciones';
  const presentationState = document.createElement('span');
  presentationState.textContent = 'CSS gobernada y medidas';
  presentationSummary.append(presentationHeading, presentationState);
  const presentationNote = document.createElement('p');
  presentationNote.className = 'settings-note';
  presentationNote.textContent =
    'Estos tokens controlan la escala y la geometría de las láminas. La hoja CSS completa permanece en su página especial, con historia y procedencia.';
  const presentationList = document.createElement('div');
  presentationList.className = 'tokens appearance-surface-list';

  const map = document.createElement('details');
  map.className = 'appearance-group appearance-surface appearance-map';
  const mapSummary = document.createElement('summary');
  const mapHeading = document.createElement('strong');
  mapHeading.textContent = 'Mapa';
  const mapState = document.createElement('span');
  mapState.textContent = 'gradiente, transparencia y aristas';
  mapSummary.append(mapHeading, mapState);
  const mapNote = document.createElement('p');
  mapNote.className = 'settings-note';
  mapNote.textContent =
    'Decisiones comunes a 2D y 3D. El color del nodo pertenece al tema de diseño; ' +
    'aquí se gobiernan la extensión y transparencia de su gradiente, los contornos y los grosores.';
  const mapList = document.createElement('div');
  mapList.className = 'tokens appearance-surface-list';

  const presentationNames = new Set<string>(PRESENTATION_TOKEN_NAMES);
  const mapNames = new Set<string>(MAP_TOKEN_NAMES);

  for (const token of tokens) {
    const row = document.createElement('label');
    row.className = 'token';

    const name = document.createElement('span');
    name.className = 'token-name';
    name.textContent = TOKEN_LABELS[token.name] ?? token.name;
    const variable = document.createElement('code');
    variable.className = 'token-var';
    variable.textContent = token.name;
    name.append(variable);

    const current = scheme === 'dark' ? token.dark : token.light;
    const kind = kindOf(token);
    let control: HTMLElement;

    if (kind === 'color') {
      /*
       * Un color se elige mirándolo. Junto al selector va su valor, porque el
       * token sigue siendo texto y hay quien prefiere escribirlo.
       *
       * Y el texto es el que manda sobre la transparencia, porque el selector no
       * sabe de ella: `<input type="color">` es de tres canales por
       * especificación, y al darle `#8fa2a363` devuelve `#8fa2a3` sin decir
       * nada. Medido. Como al tocarlo se escribía su valor de vuelta al token,
       * bastaba rozar el selector para que un color translúcido se volviera
       * opaco y nadie se enterara.
       *
       * Ahora el selector lleva sólo los tres canales y la transparencia viaja
       * aparte: se conserva al elegir un tono nuevo, y se escribe en el campo de
       * texto, que sí admite los ocho dígitos. Ni el modelo ni CSS tenían nada
       * en contra —`rgba(143, 162, 163, 0.39)` es lo que el navegador lee de
       * `#8fa2a363`—; era el control el que no llegaba.
       */
      const wrap = document.createElement('span');
      wrap.className = 'token-color';

      /** Los tres canales por un lado y la transparencia por otro. */
      const opaqueOf = (value: string): string => value.trim().slice(0, 7);
      const alphaOf = (value: string): string => {
        const held = value.trim();
        return /^#[0-9a-f]{8}$/i.test(held) ? held.slice(7) : '';
      };

      let alpha = alphaOf(current);

      const picker = document.createElement('input');
      picker.type = 'color';
      picker.value = opaqueOf(current);
      const text = document.createElement('input');
      text.type = 'text';
      text.className = 'token-hex';
      text.value = current;
      text.title = 'seis dígitos, u ocho para dar transparencia: #8fa2a363';

      /*
       * La transparencia, con su propio control.
       *
       * El selector del navegador no la ofrece, y dejarla sólo en el campo de
       * texto significa que para bajar un color al 40 % hay que saberse que eso
       * se escribe `66` en hexadecimal. Un tono se elige mirándolo y una
       * transparencia también.
       *
       * El deslizador es además la muestra: su carril va del transparente al
       * color entero sobre un damero, así que enseña exactamente lo que el token
       * va a valer. Por eso no hace falta un cuadrito aparte —había uno y era un
       * segundo selector de color a la vista, que es justo lo que no es—.
       */
      const opacity = document.createElement('input');
      opacity.type = 'range';
      opacity.className = 'token-alpha';
      opacity.min = '0';
      opacity.max = '100';
      opacity.setAttribute('aria-label', `opacidad de ${TOKEN_LABELS[token.name] ?? token.name}`);

      const pctOf = (hex: string): number =>
        hex === '' ? 100 : Math.round((parseInt(hex, 16) / 255) * 100);
      const hexOf = (pct: number): string =>
        pct >= 100 ? '' : Math.round((pct / 100) * 255).toString(16).padStart(2, '0');

      /** Deja los tres controles diciendo lo mismo, y pinta el carril. */
      const settle = (value: string): void => {
        const rgb = opaqueOf(value);
        alpha = alphaOf(value);
        picker.value = rgb;
        text.value = value;
        opacity.value = String(pctOf(alpha));
        wrap.style.setProperty('--token-rgb', rgb);
        opacity.title = `${pctOf(alpha)} % de opacidad`;
      };
      settle(current);

      const emit = (value: string): void => {
        settle(value);
        handlers.onTokenChange(token, value);
      };

      // La transparencia sobrevive a elegir un tono nuevo: es otra decisión.
      picker.addEventListener('input', () => emit(picker.value + alpha));
      opacity.addEventListener('input', () => emit(picker.value + hexOf(Number(opacity.value))));
      text.addEventListener('change', () => emit(text.value.trim()));

      wrap.append(picker, opacity, text);
      control = wrap;
    } else if (kind === 'font') {
      const select = document.createElement('select');
      for (const stack of FONT_STACKS) {
        const option = document.createElement('option');
        option.value = stack.value;
        option.textContent = stack.label;
        option.selected = stack.value === current;
        select.append(option);
      }
      // Una pila que no está en la lista no se pierde: se ofrece como está.
      if (!FONT_STACKS.some((stack) => stack.value === current)) {
        const option = document.createElement('option');
        option.value = current;
        option.textContent = 'la que hay ahora';
        option.selected = true;
        select.prepend(option);
      }
      select.addEventListener('change', () => handlers.onTokenChange(token, select.value));
      // Se ve escrita en su propia letra, que es la única forma de elegirla.
      select.style.fontFamily = current;
      control = select;
    } else {
      const field = document.createElement('input');
      field.type = 'text';
      field.value = current;
      field.addEventListener('change', () => handlers.onTokenChange(token, field.value));
      control = field;
    }

    row.append(name, control);
    const target = presentationNames.has(token.name)
      ? presentationList
      : mapNames.has(token.name)
        ? mapList
        : kind === 'color'
          ? advancedList
          : list;
    target.append(row);
  }

  // La muestra y los colores están en la superficie del tema: el sol o la luna
  // ya eligieron qué paleta se edita, por lo que otro pliegue sólo repetía esa
  // decisión y escondía el efecto de los controles.
  colours.append(coloursHeading, coloursNote, appearancePreview(), advancedList);
  designs.append(designsSummary, designsNote, themeToolbar, intro, colours);
  drawTokenPortability(designs, tokens, handlers);

  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'settings-reset';
  reset.textContent = 'Restituir los colores del tema';
  reset.addEventListener('click', () => handlers.onReset());
  designs.append(reset);

  const presentationActions = document.createElement('div');
  presentationActions.className = 'settings-actions appearance-surface-actions';
  const openPresentation = document.createElement('button');
  openPresentation.type = 'button';
  openPresentation.className = 'settings-action';
  openPresentation.textContent = 'Abrir CSS gobernada';
  openPresentation.addEventListener('click', () => handlers.onOpenPage('VERA: Presentaciones.css'));
  const resetPresentation = document.createElement('button');
  resetPresentation.type = 'button';
  resetPresentation.className = 'settings-reset';
  resetPresentation.textContent = 'Restituir presentación';
  resetPresentation.addEventListener('click', () => void (async () => {
    if (!await veraConfirm(
      'Se restituirán los tokens de Presentación y la CSS gobernada predeterminada. La historia de la página conservará la versión anterior.',
    )) return;
    if (!await handlers.onPresentationStylesheetReset()) {
      await veraAlert('No se pudo restituir la página CSS; los tokens permanecen intactos.');
      return;
    }
    handlers.onTokenGroupReset(PRESENTATION_TOKEN_NAMES);
    renderSettings(host, tokens, 'apariencia', handlers);
  })());
  presentationActions.append(openPresentation, resetPresentation);
  presentation.append(presentationSummary, presentationNote, presentationList, presentationActions);

  const mapActions = document.createElement('div');
  mapActions.className = 'settings-actions appearance-surface-actions';
  const resetMap = document.createElement('button');
  resetMap.type = 'button';
  resetMap.className = 'settings-reset';
  resetMap.textContent = 'Restituir mapa';
  resetMap.addEventListener('click', () => {
    handlers.onTokenGroupReset(MAP_TOKEN_NAMES);
    renderSettings(host, tokens, 'apariencia', handlers);
  });
  mapActions.append(resetMap);
  map.append(mapSummary, mapNote, mapList, mapActions);

  host.append(language, common, designs, presentation, map);
}

function appearancePreview(): HTMLElement {
  const preview = document.createElement('section');
  preview.className = 'appearance-preview';
  preview.setAttribute('aria-label', 'Muestra viva de texto y mapa');

  const reading = document.createElement('article');
  reading.className = 'appearance-preview-text';
  const readingLabel = document.createElement('strong'); readingLabel.textContent = 'Texto';
  const heading = document.createElement('h4'); heading.textContent = 'Biblioteca viva';
  const paragraph = document.createElement('p');
  paragraph.textContent = 'La medida rige toda Vera.';
  const code = document.createElement('code'); code.textContent = 'tipo:: documento';
  reading.append(readingLabel, heading, paragraph, code);

  const map = document.createElement('article');
  map.className = 'appearance-preview-map';
  const mapLabel = document.createElement('strong'); mapLabel.textContent = 'Mapa';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 280 86'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Tres páginas relacionadas');
  svg.innerHTML = `
    <line x1="54" y1="43" x2="142" y2="22"></line>
    <line x1="54" y1="43" x2="226" y2="62"></line>
    <line x1="142" y1="22" x2="226" y2="62"></line>
    <text class="central" x="54" y="47" text-anchor="middle">Vera</text>
    <text x="142" y="26" text-anchor="middle">Fuente</text>
    <text x="226" y="66" text-anchor="middle">Idea</text>`;
  map.append(mapLabel, svg);
  preview.append(reading, map);
  return preview;
}
