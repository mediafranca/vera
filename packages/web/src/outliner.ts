// Outliner de bloques con edición Markdown nativa.
//
// @invariant SourceRemainsMarkdown: al editar se ve y se guarda el Markdown del
// bloque, no un formato opaco.
//
// @invariant EditingRevealsTheSource: enfocar un bloque reemplaza su
// presentación renderizada por la fuente exacta que la produjo. Lo renderizado
// nunca se guarda, así que ninguna edición pasa de ida y vuelta por el
// renderizador.
//
// Cada jugada editorial terminada emite una operación. Mientras la mano sigue
// dentro del bloque hay un borrador durable local, no revisiones intermedias.

import {
  DEFAULT_PROPERTY_NAMES,
  SPECIAL_KIND,
  answersIn,
  listedValues,
  looksLikeDrawing,
  looksLikeQuery,
  readDrawing,
  readMarkdownTable,
  renderMarkdown,
  suggestTitles,
  titleKey,
  uniqueAnchors,
  compositionStageChanges,
  compositionTemplateFor,
  embedHostAllowed,
  type ArgumentMaturity,
  type FieldKind,
  type MarkdownTable,
  type RenderOptions,
} from '@vera/core';
import { renderArgumentWorkbenchBand } from './argument-workbench-page.ts';
import {
  api,
  type BlockView,
  type CatalogAsset,
  type Change,
  type CrossingRow,
  type LibrarianConversationView,
  type LibrarianConversationSummary,
  type LibrarianRequestView,
  type PageSummary,
  type PageView,
  type ObjectDeclared,
  type SubmitResult,
  type YoutubeTranscriptChoice,
  type YoutubeTranscriptResult,
} from './api.ts';

import { scrollDeltaFor, sourceOffsetFor } from './caret.ts';
import { librarianReceiptRows, librarianReceiptSummary } from './librarian-receipt.ts';
import { parseOutlineClipboard } from './outline-clipboard.ts';
import { clipboardDataImages, filesFromClipboardDataImages } from './clipboard-media.ts';
import { selectedSiblingMove } from './selection-movement.ts';
import {
  mountMarkdownTableEditor,
  newMarkdownTableSource,
  type TableCellAddress,
  type TableHeaderAxis,
} from './table-editor.ts';
import { sourceSelection, type SourceSelection } from './source-selection.ts';
import {
  completeInPlace,
  editFieldInPlace,
  editInPlace,
  editWrappedInPlace,
  placeNear,
  selectInPlace,
  type Choice,
} from './fields.ts';
import { pickGeographicPosition } from './geo-picker.ts';
import { governingKind, kindSays, renderGoverning } from './governing-table.ts';
import { renderTemplateInspector } from './template-inspector.ts';
import { answerQueryBlock } from './query-block.ts';
import { renderMermaid, renderMermaidProgressively } from './mermaid.ts';
import { decorateCodeBlocks } from './code-copy.ts';
import {
  looksLikeBrowserProcess, notebookCounts, notebookPage, parameterMoved, parameterSaved,
  renderBrowserProcess, renderSource, writeBrowserProcess, type NotebookHost,
} from './browser-process.ts';
import { formatOf, looksLikeSource, nameFrom, originIn, readSource, sourceKind, writeSource } from './notebook-source.ts';
import {
  COMMON_SPACE_SOURCE, looksLikeCommonSpace, looksLikeParameter, readParameter,
  renderCommonSpace, renderParameter, validName, writeParameter,
} from './notebook-page.ts';
import { is, isTextComposing } from './bindings.ts';
import { icon, type IconName } from './icons.ts';
import {
  insertFootnote,
  insertMarkdownFragment,
  pageTableOfContents,
} from './editorial.ts';
import { when } from './dates.ts';
import { isConnectionsPage, renderConnections } from './mcp-page.ts';
import { isActivityPage, participantProfilePath, renderActivityPage } from './activity-page.ts';
import { isGovernancePage, renderGovernanceIndex } from './governance-page.ts';
import { isServicePage, pickBibliography, renderService } from './service-page.ts';
import {
  drawPageDestinationBadges,
  isPublicationPage,
  renderPageSharing,
  renderPublicationPage,
} from './publication-page.ts';
import {
  DEADLINE_KEY,
  LIST_KEY,
  NUMBERED,
  readChildListStyle,
  readTask,
  withoutTypedOrdinal,
} from '@vera/core';
import { renderTrailBand, trailMarks, type TrailMark } from './trail-page.ts';
import { countInto, pendingLine, saySeconds } from './waiting.ts';
import { speechParts, speechText, stopReading, wireReadingButton } from './read-aloud.ts';
import { createPage } from './pages.ts';
import { presentPage } from './presentation.ts';
import { pageRemovalPlan } from './remove-page.ts';
import { createSession, type SaveIntent } from './session.ts';
import {
  discardEditingDraft,
  forgetEditingDraft,
  keepEditingDraft,
  recoverEditingDraft,
} from './editing-draft.ts';
import { askAboutDisagreements } from './reconcile.ts';
import { librarianActor } from './librarian-language.ts';
import { clearTaskState, taskToggle } from './task-toggle.ts';
import {
  actionOf,
  completionFor,
  detectTrigger,
  embedSource,
  iframeSource,
  isDay,
  matchingCommands,
  queryOf,
  calendarDate,
  today,
  type Open,
} from './autocomplete.ts';
import {
  renderAudioBlock,
  renderRecorder,
  type AudioBlockHandlers,
} from './audio-block.ts';
import { audioUrl, startRecording, voice, type Recording } from './voice.ts';
import { type NavigationGesture } from './trace.ts';
import { openMediaDetails } from './media-dialog.ts';
import { holdViewport, restoreViewportThroughComposition } from './viewport.ts';
import { systemNotice as toast } from './system-notice.ts';
import { wireRemoteEmbeds } from './remote-embeds.ts';
import {
  composePictos, executeProcess, looksLikeProcess, PICTOS_SYMBOLS,
  presentationOf, readProcessBlock, writeProcessBlock, type PictosPlan,
} from './process-block.ts';
import { mint } from './api.ts';
import { session } from './tokens.ts';
import {
  resolveArrow,
  resolveBackspaceAtStart,
  beforeInputSplitsBlock,
  resolveDelimiter,
  resolveDrawingKey,
  resolveEnter,
  resolveBlockFormat,
  resolveFormat,
  resolveInternalLink,
  resolveLink,
  resolveTab,
  type KeyOutcome,
  type Neighbourhood,
} from './keys.ts';
import { veraConfirm } from './confirm-dialog.ts';

/*
 * Cómo llama este corpus a lo que Vera necesita nombrar.
 *
 * Lo trae el arranque, leído de la página de ontología, y se guarda aquí para
 * que dibujar una página no tenga que preguntarlo. Mientras no llegue rige lo
 * que Vera trae, que es lo mismo que rige en el servidor.
 */
let names = { ...DEFAULT_PROPERTY_NAMES };

export function nameProperties(said: Partial<typeof names>): void {
  names = { ...names, ...said };
}

const corpusNames = (): typeof names => names;

/**
 * Una página de gobierno no es material para clasificar, recorrer ni desechar.
 *
 * `special-kind` es la junta canónica con el programa; `tipo=página especial`
 * es la declaración legible que Herbert usa en el corpus. Cualquiera de las dos
 * basta para que la interfaz sea conservadora durante una migración incompleta.
 */
export function isSpecialPage(properties: readonly { key: string; value: string }[]): boolean {
  const folded = (value: string): string =>
    value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es').trim();
  return properties.some(
    (property) =>
      property.key === SPECIAL_KIND ||
      (folded(property.key) === folded(corpusNames().kind) && folded(property.value) === 'pagina especial'),
  );
}

/*
 * Y de qué servidores acepta este corpus una incrustación.
 *
 * Vacía mientras el arranque no diga otra cosa: lo que no está declarado se lee
 * como el texto que es. Ver specs/executable-content-sandbox.allium.
 */
let embedHosts: readonly string[] = [];

export function allowEmbedsFrom(hosts: readonly string[]): void {
  embedHosts = [...hosts];
}

/** Una dirección HTTP que sale del origen de Vera, o nada si el enlace es interno. */
export function externalDestination(raw: string, here = window.location.href): string | null {
  try {
    const destination = new URL(raw, here);
    const origin = new URL(here).origin;
    return /^https?:$/.test(destination.protocol) && destination.origin !== origin
      ? destination.href
      : null;
  } catch {
    return null;
  }
}

/**
 * Pregunta antes de abandonar Vera y conserva visible la dirección completa.
 *
 * La salida es un enlace real con `target=_blank`, no una navegación simulada
 * por JavaScript ni un protocolo particular de una plataforma. Conserva la
 * activación del usuario, pero no promete escoger navegador: una PWA sigue
 * perteneciendo al navegador que la instaló y la Web no puede saltárselo.
 */
export function openExternalLink(url: string): void {
  const dialog = document.createElement('dialog');
  dialog.className = 'external-link-dialog';

  const title = document.createElement('h2');
  title.textContent = 'Enlace externo';
  const destination = document.createElement('p');
  destination.className = 'external-link-destination';
  destination.textContent = url;

  const actions = document.createElement('div');
  actions.className = 'dialog-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Cancelar';
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = 'Copiar URL';
  const open = document.createElement('a');
  open.className = 'dialog-primary-action';
  open.href = url;
  open.target = '_blank';
  open.rel = 'noopener noreferrer external';
  open.textContent = 'Abrir enlace';

  cancel.addEventListener('click', () => dialog.close());
  copy.addEventListener('click', () => {
    void navigator.clipboard.writeText(url).then(() => {
      copy.textContent = 'Copiada';
      window.setTimeout(() => { copy.textContent = 'Copiar URL'; }, 1200);
    }).catch(() => toast('no se pudo copiar la URL'));
  });
  open.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove());

  actions.append(cancel, copy, open);
  dialog.append(title, destination, actions);
  document.body.append(dialog);
  dialog.showModal();
}

/** Marca los enlaces web salientes que ya existen dentro de una composición. */
function decorateExternalLinks(container: ParentNode): void {
  /*
   * El destino no cambia la familia tipográfica del vínculo.
   *
   * `renderMarkdown` también se usa en extractos y listas derivadas que no
   * viven bajo `.body`. Marcar aquí el enlace —cuando ya conocemos el origen
   * efectivo— evita que esas superficies caigan al azul del navegador. El
   * icono va dentro del ancla: pertenece al mismo gesto y queda al final aunque
   * el rótulo se parta en varias líneas.
   */
  for (const link of container.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (externalDestination(link.getAttribute('href') ?? '') === null) continue;
    link.classList.add('external-link');
    if (link.querySelector('.external-link-mark') !== null) continue;
    if (link.textContent?.trim() === '' && link.querySelector('img, video, picture, iframe') !== null) {
      continue;
    }
    link.insertAdjacentHTML(
      'beforeend',
      icon('external-link', { className: 'external-link-mark' }),
    );
  }
}

/** Intercepta sólo enlaces web salientes; páginas, anclas y archivos siguen igual. */
function wireExternalLinks(container: HTMLElement): void {
  decorateExternalLinks(container);

  container.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href]');
    if (link === null) return;
    const destination = externalDestination(link.getAttribute('href') ?? '');
    if (destination === null) return;
    event.preventDefault();
    event.stopPropagation();
    openExternalLink(destination);
  });
}

export interface OutlinerCallbacks {
  onNavigate(title: string): void;
  /** Abre una sesión vinculada en el editor local de este dispositivo. */
  onExternalEditPage?(page: PageView): void | Promise<void>;
  /** Materializa la fuente del bloque según su tipo y la abre localmente. */
  onExternalEditBlock?(page: PageView, block: BlockView): void | Promise<void>;
  /** La sesión es una persona capaz de mantener su conversación privada. */
  canAskLibrarian?: boolean;
  /** Quien ocupa ahora el oficio; el rol genérico no sustituye su identidad. */
  librarianName?: string;
  /** Abre la configuración del oficio sin inventar otra superficie paralela. */
  onOpenLibrarianSettings?(): void;
  /** Devuelve la conversación de página completa a la página desde la que nació. */
  onCloseLibrarianConversation?(): void;
  /** Conserva que una escritura futura del agente fue solicitada desde aquí. */
  onLibrarianRequested?(requestId: string): void | Promise<void>;
  /** Apariencia compartida con el presentador, para que no invente una segunda
   * preferencia local mientras ocupa toda la pantalla. */
  scheme?(): 'light' | 'dark';
  onScheme?(scheme: 'light' | 'dark'): void;
  /** El índice que ya vive en el taller. Autocompletar una página no consulta
   *  el corpus por cada tecla: escribir tiene que seguir a la mano. */
  pageTitles?(): readonly PageSummary[];
  /** La página ya no existe: el espacio de trabajo poda sus copias y decide adónde volver. */
  onDeleted?(page: { id: string; title: string }): void | Promise<void>;
  /** Una página que nació en el servidor por una acción local (p. ej. /zotero). */
  onPageKnown?(page: { id: string; title: string }): void;
  /** Deshacer el último gesto de esta página, o rehacerlo. Lo calcula el
   *  servidor leyendo el registro hacia atrás. */
  onUndo?(direction: 'deshacer' | 'rehacer'): void | Promise<void>;
  /**
   * Abrir otra página, diciendo por qué gesto.
   *
   * El gesto lo nombra quien lo recibió —este módulo, que sabe si se pulsó un
   * backlink o un resultado de búsqueda— y no quien navega, que ya no puede
   * saberlo. @invariant TheGestureIsObservedAndNeverInferred.
   */
  onOpen(
    page: string,
    gesture: NavigationGesture,
    crossing?: { id: string; revision: string; content: string } | null,
  ): void;
  /** El contenido anterior y el nuevo permiten invalidar sólo las proyecciones
   *  cuyo significado cambió. Sin argumentos, el cambio se considera
   *  estructural y por tanto relevante para el mapa. */
  onChanged(before?: string, after?: string): void;
  /** Seguir una referencia hasta el bloque que nombra. */
  onOpenBlock?(page: string, block: string): void;
  /**
   * Vuelve a traer la página y sigue editando donde diga el foco.
   *
   * Un cambio estructural mueve bloques que ya estaban dibujados, así que la
   * vista se rehace desde el grafo en vez de intentar parchearla: el grafo es
   * quien sabe cómo quedó el árbol.
   */
  onReload(
    focus: { block: string; at: number | null } | null,
    options?: ReloadOptions,
  ): void;
  /** Reenraizar la vista en un bloque; sin bloque, volver a la página entera. */
  onFocusBlock?(block: string | null): void;
  /**
   * Hablar en este punto de la escritura, tras `/audio`.
   *
   * `rest` es lo que quedaba escrito en el bloque. Si hay algo, la grabación
   * necesita un bloque nuevo debajo: uno que ya tiene texto no puede guardarle el
   * lugar sin que la transcripción caiga encima de lo escrito.
   */
  onSpeak?(block: string, rest: string): Promise<void>;
}

export interface ReloadOptions {
  fromCorpus?: boolean;
  replaceRoute?: boolean;
}

/** Los cambios diferidos exigen volver al corpus en vez de repintar la réplica anterior. */
export function reloadOptionsFor(change: Change): ReloadOptions | undefined {
  if (change.kind === 'rename_page') return { fromCorpus: true, replaceRoute: true };
  if (
    change.kind === 'set_property' &&
    titleKey(change.propertyKey) === titleKey(corpusNames().same_as_page)
  ) return { fromCorpus: true };
  return undefined;
}

/**
 * Una escritura que ocurrió fuera de la réplica abierta sólo puede verse
 * volviendo una vez al corpus canónico.
 *
 * Procesar un bloque y transcribir audio escriben desde el servidor después de
 * que un modelo termina. Ninguna de esas operaciones pasó por `applyLocally`,
 * así que un redibujado corriente reconstruiría la página desde la versión
 * anterior y haría parecer que la transformación no ocurrió.
 */
export function reloadAfterServerWriting(): ReloadOptions {
  return { fromCorpus: true };
}

/**
 * Una relación y los backlinks son proyecciones del corpus completo, no de la
 * réplica de la página abierta. Tras escribirlos hay que reconciliar con el
 * corpus canónico; redibujar desde la réplica conserva precisamente la versión
 * vieja y hace que el cambio desaparezca hasta recargar a mano.
 */
export function reloadAfterDerivedWriting(): ReloadOptions {
  return { fromCorpus: true };
}

/**
 * El bloque donde hay que empezar a grabar en cuanto se dibuje.
 *
 * `/audio` ocurre en un editor que el redibujado se lleva por delante, así que
 * la intención sobrevive aquí hasta que el bloque exista en la página. Se
 * consume al usarla: volver a dibujar no vuelve a grabar.
 */
let speakingIn: { block: string; destination: string } | null = null;

/*
 * La barra superior vive fuera del outliner, pero hablar sigue perteneciendo al
 * punto de escritura. Guardar la acción en el propio editor evita que la barra
 * tenga que reconstruir página, bloque o vecindad mirando el DOM.
 */
const cursorSpeakers = new WeakMap<HTMLTextAreaElement, () => void>();

/** Habla donde está el cursor, por el mismo camino que `/audio`. */
export function speakAtCursor(): boolean {
  const editor = document.activeElement;
  if (!(editor instanceof HTMLTextAreaElement)) return false;
  const speak = cursorSpeakers.get(editor);
  if (speak === undefined) return false;
  speak();
  return true;
}

function stamp(milliseconds: number): string {
  const total = Math.floor(milliseconds / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    : `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** Una lectura cómoda: conserva acceso temporal sin crear dos mil bloques. */
function transcriptBlock(source: string, result: YoutubeTranscriptResult): string {
  const chunks: { startMs: number; text: string[] }[] = [];
  for (const segment of result.segments) {
    const last = chunks.at(-1);
    if (last === undefined || segment.startMs - last.startMs >= 15_000) {
      chunks.push({ startMs: segment.startMs, text: [segment.text] });
    } else if (last.text.at(-1) !== segment.text) {
      last.text.push(segment.text);
    }
  }
  const provenance = result.choice.translated
    ? `traducción automática desde ${result.video.originalLanguage ?? 'idioma original'}`
    : result.choice.source === 'automatic' ? 'subtítulos automáticos originales' : 'subtítulos publicados';
  const lines = chunks.map((chunk) => {
    const seconds = Math.floor(chunk.startMs / 1000);
    return `[${stamp(chunk.startMs)}](${source.replace(/[?&]t=\d+s?/, '')}${source.includes('?') ? '&' : '?'}t=${seconds}s) ${chunk.text.join(' ')}`;
  });
  return [
    `**Transcripción: ${result.video.title}**`,
    `idioma:: ${result.choice.label}`,
    `idioma original:: ${result.video.originalLanguage ?? 'no declarado'}`,
    `procedencia:: ${provenance}`,
    `fuente:: ${source}`,
    `extraída:: ${new Date().toISOString()}`,
    '',
    ...lines,
  ].join('\n');
}

function chooseTranscript(choices: YoutubeTranscriptChoice[]): Promise<YoutubeTranscriptChoice | null> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'youtube-transcript-dialog';
    const title = document.createElement('h2');
    title.textContent = 'Traer transcripción';
    const explain = document.createElement('p');
    explain.textContent = 'Elige la pista que se guardará bajo el video. Se conservarán idioma, procedencia y marcas temporales.';
    const preferred = localStorage.getItem('vera.youtube-transcript-choice');
    let picked = choices.find((choice) => `${choice.source}:${choice.language}` === preferred)
      ?? choices.find((choice) => choice.language === 'es')
      ?? choices.find((choice) => !choice.translated)
      ?? choices[0]
      ?? null;
    const catalogue = document.createElement('div');
    catalogue.className = 'transcript-catalogue';
    catalogue.setAttribute('aria-label', 'transcripciones disponibles');
    const groups = [
      ['Pistas publicadas', choices.filter((one) => one.source === 'published')],
      ['Originales automáticas', choices.filter((one) => one.source === 'automatic' && !one.translated)],
      ['Traducciones automáticas', choices.filter((one) => one.translated)],
    ] as const;
    for (const [label, items] of groups) {
      if (items.length === 0) continue;
      const section = document.createElement('section');
      const heading = document.createElement('h3');
      heading.textContent = `${label} · ${items.length}`;
      const tokens = document.createElement('div');
      tokens.className = 'transcript-tokens';
      for (const choice of items) {
        const token = document.createElement('button');
        token.type = 'button';
        token.className = choice === picked ? 'transcript-token selected' : 'transcript-token';
        token.textContent = choice.label;
        token.title = `${choice.label} · ${choice.language}`;
        token.setAttribute('aria-pressed', choice === picked ? 'true' : 'false');
        token.addEventListener('click', () => {
          picked = choice;
          for (const other of catalogue.querySelectorAll<HTMLButtonElement>('.transcript-token')) {
            const selected = other === token;
            other.classList.toggle('selected', selected);
            other.setAttribute('aria-pressed', selected ? 'true' : 'false');
          }
        });
        tokens.append(token);
      }
      section.append(heading, tokens);
      catalogue.append(section);
    }
    const actions = document.createElement('div');
    actions.className = 'dialog-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button'; cancel.textContent = 'Cancelar';
    const take = document.createElement('button');
    take.type = 'button'; take.className = 'primary'; take.textContent = 'Traer';
    take.disabled = picked === null;
    cancel.addEventListener('click', () => dialog.close('cancel'));
    take.addEventListener('click', () => dialog.close('take'));
    dialog.addEventListener('close', () => {
      const chosen = dialog.returnValue === 'take' ? picked : null;
      if (chosen !== null) localStorage.setItem('vera.youtube-transcript-choice', `${chosen.source}:${chosen.language}`);
      dialog.remove();
      resolve(chosen);
    });
    actions.append(cancel, take);
    dialog.append(title, explain, catalogue, actions);
    document.body.append(dialog);
    dialog.showModal();
  });
}

/** Por qué no hay nada que escoger, dicho antes de abrir un diálogo vacío. */
export function unavailableTranscriptReason(
  choices: readonly YoutubeTranscriptChoice[],
): string | null {
  return choices.length === 0
    ? 'YouTube no ofrece subtítulos publicados ni automáticos para este video'
    : null;
}

/** Deja dicho que en este bloque se va a hablar. */
export function speakInto(block: string, destination = 'este bloque'): void {
  speakingIn = { block, destination };
}

/**
 * El menú de un bloque. Sólo puede haber uno abierto: el segundo clic en otro
 * bullet cierra el primero, y un clic en cualquier otro sitio los cierra todos.
 */
let openMenu: HTMLElement | null = null;

interface ContinuityWitness {
  block: string;
  at: number | null;
  visible: readonly string[];
}

/** El lugar de trabajo que representa el menú abierto y el que acaba de actuar. */
let openMenuContinuity: ContinuityWitness | null = null;
let pendingContinuity: ContinuityWitness | null = null;

function continuityWitness(anchor: HTMLElement): ContinuityWitness | null {
  const row = anchor.closest<HTMLElement>('.block[data-id]');
  const block = row?.dataset['id'];
  if (row === null || block === undefined) return null;
  const page = row.closest<HTMLElement>('[data-page]') ?? row.parentElement;
  const visible = [...(page?.querySelectorAll<HTMLElement>('.block[data-id]') ?? [])]
    .map((candidate) => candidate.dataset['id'])
    .filter((id): id is string => id !== undefined);
  const editor = anchor instanceof HTMLTextAreaElement
    ? anchor
    : anchor.closest<HTMLTextAreaElement>('textarea.editor');
  return { block, at: editor?.selectionStart ?? null, visible };
}

/**
 * Escoge el lugar superviviente más próximo a una acción estructural.
 *
 * Si el bloque sigue existiendo, continúa allí. Si desapareció, avanza primero
 * hacia el siguiente bloque visible y sólo entonces retrocede al anterior. La
 * búsqueda usa el orden anterior al cambio: el bloque retirado sigue diciendo
 * dónde estaba aunque ya no pertenezca al modelo nuevo.
 */
export function nearestContinuityFocus(
  visibleBefore: readonly string[],
  surviving: readonly string[],
  origin: string,
  at: number | null,
): { block: string; at: number | null } | null {
  const alive = new Set(surviving);
  if (alive.has(origin)) return { block: origin, at };
  const here = visibleBefore.indexOf(origin);
  if (here === -1) return null;
  for (let index = here + 1; index < visibleBefore.length; index += 1) {
    const candidate = visibleBefore[index];
    if (candidate !== undefined && alive.has(candidate)) return { block: candidate, at: null };
  }
  for (let index = here - 1; index >= 0; index -= 1) {
    const candidate = visibleBefore[index];
    if (candidate !== undefined && alive.has(candidate)) return { block: candidate, at: null };
  }
  return null;
}

/**
 * Resuelve el foco de un repintado. Un destino explícito manda; de lo contrario
 * se conserva el editor activo o el bloque cuyo menú originó la acción.
 */
export function focusAfterChange(
  blocks: readonly BlockView[],
  explicit: { block: string; at: number | null } | null,
): { block: string; at: number | null } | null {
  if (explicit !== null) {
    pendingContinuity = null;
    return explicit;
  }
  const active = typeof document === 'undefined' ? null : document.activeElement;
  const direct = active instanceof HTMLElement ? continuityWitness(active) : null;
  const witness = direct ?? pendingContinuity;
  pendingContinuity = null;
  if (witness === null) return null;
  return nearestContinuityFocus(
    witness.visible,
    blocks.map((block) => block.stableId),
    witness.block,
    witness.at,
  );
}

function closeMenu(): void {
  openMenu?.remove();
  openMenu = null;
  openMenuContinuity = null;
}

let dismissalBound = false;

/**
 * Los oyentes que cierran el menú se registran al abrir el primero, no al
 * importar el módulo. Importar no debe hacer nada: con estas dos líneas en el
 * cuerpo del archivo, cargar el outliner fuera de un navegador —como hacen sus
 * propias pruebas— fallaba antes de llegar a ninguna función.
 */
function bindDismissal(): void {
  if (dismissalBound) return;
  dismissalBound = true;

  document.addEventListener('click', (event) => {
    if (openMenu === null) return;
    const target = event.target as HTMLElement;
    if (!openMenu.contains(target) && !target.classList.contains('bullet')) closeMenu();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeMenu();
  });
}

interface MenuAction {
  label: string;
  /**
   * El dibujo de la acción, cuando la acción es una acción.
   *
   * Opcional porque no todo lo que se abre así es un verbo: el selector de
   * valores de una propiedad lista palabras del corpus, y ponerle un icono a
   * cada una diría que son botones de la interfaz cuando son vocabulario de
   * quien escribe.
   */
  icon?: IconName;
  /** Por qué no se puede, cuando no se puede. La acción no ocupa sitio. */
  blocked?: string;
  run(): void | Promise<void>;
}

/**
 * Ejecuta una acción sin dejar que el clic que la eligió cierre también el
 * menú que esa acción pueda abrir.
 *
 * El orden importa: un «Copiar…» crea otro menú durante `run`; si el clic
 * alcanza después el listener global, ese listener ve el menú nuevo como algo
 * ajeno al blanco original y lo elimina en el mismo gesto.
 */
export function invokeMenuAction(
  event: Pick<Event, 'stopPropagation'>,
  action: Pick<MenuAction, 'run'>,
): void {
  event.stopPropagation();
  const witness = openMenuContinuity;
  closeMenu();
  pendingContinuity = witness;
  void action.run();
}

/**
 * Un menú, por grupos.
 *
 * Los grupos son la firma y no una lista con separadores metidos dentro: así lo
 * que hay que decidir al añadir una acción es a qué se parece, y no en qué
 * renglón cae. Un grupo vacío no dibuja nada —una raya suelta al final es peor
 * que no agrupar— y por eso se filtran antes de contar.
 */
function openBlockMenu(anchor: HTMLElement, groups: MenuAction[][]): void {
  bindDismissal();
  closeMenu();
  openMenuContinuity = continuityWitness(anchor);

  const menu = document.createElement('div');
  menu.className = 'block-menu';
  menu.setAttribute('role', 'menu');

  const available = groups
    .map((group) => group.filter((action) => action.blocked === undefined))
    .filter((group) => group.length > 0);
  for (const group of available) {
    if (menu.childElementCount > 0) {
      const rule = document.createElement('div');
      rule.className = 'block-menu-rule';
      // Decorativa: lo que separa los grupos ya se lee en el orden y en las
      // etiquetas. Anunciarla sería un renglón vacío cada tres.
      rule.setAttribute('role', 'presentation');
      menu.append(rule);
    }

    for (const action of group) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'block-menu-item';
      item.setAttribute('role', 'menuitem');
      // El icono va como marcado y la etiqueta como texto: lo segundo puede
      // venir del corpus —los valores de una propiedad los escribió alguien— y
      // ahí no entra marcado.
      if (action.icon !== undefined) item.insertAdjacentHTML('afterbegin', icon(action.icon));
      const said = document.createElement('span');
      said.textContent = action.label;
      item.append(said);
      // El cambio de foco ocurre en mousedown, antes del click. Si el bloque
      // que estaba editándose aprovecha ese blur para guardarse y redibujar la
      // página, el botón desaparece antes de recibir su primer click. Conservar
      // el foco hasta ejecutar la acción evita ese primer gesto perdido.
      item.addEventListener('mousedown', (event) => event.preventDefault());
      item.addEventListener('click', (event) => invokeMenuAction(event, action));
      menu.append(item);
    }
  }

  // Se mide puesto y escondido, y se coloca después. Ver `placeNear`.
  menu.style.visibility = 'hidden';
  document.body.append(menu);
  placeNear(menu, anchor, { gap: 4, alignRight: true });
  menu.style.visibility = '';

  openMenu = menu;
  menu.querySelector('button')?.focus();
}

const foldedForSearch = (text: string): string =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es').trim();

export function matchingMovePages(
  query: string,
  pages: readonly PageSummary[],
  currentPage: string,
): PageSummary[] {
  const needle = foldedForSearch(query);
  return pages
    .filter((page) => page.id !== currentPage)
    .filter((page) => needle === '' || foldedForSearch(page.title).includes(needle))
    .sort((a, b) => {
      const left = foldedForSearch(a.title);
      const right = foldedForSearch(b.title);
      const leftRank = left === needle ? 0 : left.startsWith(needle) ? 1 : 2;
      const rightRank = right === needle ? 0 : right.startsWith(needle) ? 1 : 2;
      return leftRank - rightRank || a.title.localeCompare(b.title, 'es');
    });
}

async function chooseMovePage(currentPage: string): Promise<PageSummary | null> {
  const pages = await api.pages();
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'block-choice-dialog';
    const title = document.createElement('h2');
    title.textContent = 'Mover a otra página';
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = 'Buscar página';
    search.setAttribute('aria-label', 'buscar página de destino');
    const results = document.createElement('div');
    results.className = 'block-choice-results';
    let settled = false;
    const finish = (page: PageSummary | null): void => {
      if (settled) return;
      settled = true;
      dialog.close();
      dialog.remove();
      resolve(page);
    };
    const draw = (): void => {
      results.innerHTML = '';
      for (const page of matchingMovePages(search.value, pages, currentPage).slice(0, 30)) {
        const option = document.createElement('button');
        option.type = 'button';
        option.textContent = page.title;
        option.addEventListener('click', () => finish(page));
        results.append(option);
      }
    };
    search.addEventListener('input', draw);
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish(null);
    });
    dialog.append(title, search, results);
    document.body.append(dialog);
    draw();
    dialog.showModal();
    search.focus();
  });
}

async function moveBlockToPage(
  block: BlockView,
  currentPage: string,
  callbacks: OutlinerCallbacks,
): Promise<void> {
  let destination: PageSummary | null;
  try {
    destination = await chooseMovePage(currentPage);
  } catch {
    toast('no se pudieron traer las páginas');
    return;
  }
  if (destination === null) return;
  const result = await api.submit({
    kind: 'move_block',
    block: block.stableId,
    page: destination.id,
    parent: null,
    position: destination.blockCount,
  });
  if (result.status === 'rejected') {
    toast(`no se pudo mover: ${result.reason}`);
    return;
  }
  callbacks.onChanged();
  callbacks.onOpen(destination.id, 'searched');
}

export async function askLibrarian(
  page: PageView,
  block: BlockView | null,
  callbacks: OutlinerCallbacks,
): Promise<void> {
  const actor = librarianActor(callbacks.librarianName);
  const instruction = await librarianInstruction(page, block, actor.name);
  if (!instruction) return;
  try {
    const request = await api.askLibrarian({
      pageId: page.id,
      ...(block === null ? {} : { blockId: block.stableId }),
      text: instruction,
    });
    await callbacks.onLibrarianRequested?.(request.id);
    showLibrarianActivity([request], callbacks.librarianName);
    toast(request.dispatchStatus === 'failed'
      ? `pedido guardado; ${actor.subject} no está disponible y podrá retomarlo`
      : request.dispatchStatus === 'pending'
        ? `pedido guardado en la cola ${actor.queueOwner}`
        : `pedido enviado a ${actor.object}`);
    callbacks.onReload(null);
  } catch {
    toast('no se pudo guardar la solicitud');
  }
}

async function formatPageWithLibrarian(
  page: PageView,
  kind: string,
  callbacks: OutlinerCallbacks,
): Promise<void> {
  const actor = librarianActor(callbacks.librarianName);
  try {
    const request = await api.askLibrarian({
      pageId: page.id,
      scopeKind: 'page',
      text: `Formatea esta página, declarada como «${kind}», siguiendo la página rectora [[Formateo de página]]. Inspecciona primero el contenido completo; conserva significado, enlaces, autoría y procedencia; completa sólo lo deducible y deja un resumen de los cambios.`,
    });
    await callbacks.onLibrarianRequested?.(request.id);
    showLibrarianActivity([request], callbacks.librarianName);
    toast(request.status === 'failed'
      ? `${actor.subject} no pudo comenzar: ${request.failureReason ?? 'revisa su configuración'}`
      : `formateo encargado a ${actor.object}`);
    callbacks.onReload(null);
  } catch {
    toast('no se pudo guardar el encargo de formateo');
  }
}

/**
 * La conversación durable con el agente, no una tarjeta de solicitud.
 *
 * Los turnos más antiguos quedan arriba y el compositor permanece abajo. Cada
 * turno conserva el contexto desde el que nació y cada conversación mantiene
 * un alcance durable: biblioteca, página o bloque. El nombre visible viene del
 * participante efectivo: esta superficie usa siempre el participante efectivo,
 * sin rebautizar a nadie desde el cliente.
 */
export async function openLibrarianConversation(
  host: HTMLElement,
  page: PageView,
  callbacks: OutlinerCallbacks,
  initialScope: { kind: 'library' | 'page' | 'block'; pageId?: string; blockId?: string } = { kind: 'library' },
): Promise<void> {
  const opening = document.createElement('article');
  opening.className = 'librarian-conversation-opening';
  opening.setAttribute('role', 'status');
  opening.setAttribute('aria-live', 'polite');
  const openingLabel = document.createElement('p');
  opening.append(openingLabel);
  host.replaceChildren(opening);
  const openingCount = countInto(openingLabel, 'Abriendo conversación…', 'librarian:open');

  let view: LibrarianConversationView;
  let conversations: LibrarianConversationSummary[];
  try {
    [view, conversations] = await Promise.all([
      api.librarianConversation(undefined, initialScope), api.librarianConversations(),
    ]);
    openingCount.close();
  }
  catch {
    openingCount.close('failed');
    callbacks.onCloseLibrarianConversation?.();
    toast('no se pudo abrir la conversación');
    return;
  }

  const surface = document.createElement('article');
  surface.className = 'librarian-conversation-surface';
  let leave = (_restore = true): void => undefined;

  const header = document.createElement('header');
  header.className = 'librarian-conversation-header';
  const identity = document.createElement('div');
  identity.className = 'librarian-conversation-identity';
  const words = document.createElement('div');
  const kind = document.createElement('p');
  kind.className = 'configuration-surface-kind';
  kind.textContent = 'Conversación';
  const titleLine = document.createElement('div');
  titleLine.className = 'surface-title-line';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'surface-back librarian-conversation-back';
  back.innerHTML = icon('chevron-left');
  back.title = 'Volver a la página';
  back.setAttribute('aria-label', back.title);
  const title = document.createElement('h1');
  title.className = 'page-title';
  const name = document.createElement('a');
  name.className = 'librarian-conversation-name';
  name.href = '/agentes';
  name.textContent = view.agent.name;
  name.title = `Configurar a ${view.agent.name}`;
  name.addEventListener('click', (event) => {
    event.preventDefault();
    leave(false);
    callbacks.onOpenLibrarianSettings?.();
  });
  title.append(name);
  titleLine.append(back, title);
  words.append(kind, titleLine);
  identity.append(words);
  const sessionControls = document.createElement('div');
  sessionControls.className = 'librarian-conversation-sessions';
  const sessionTabs = document.createElement('div');
  sessionTabs.className = 'librarian-conversation-tabs';
  sessionTabs.setAttribute('role', 'tablist');
  sessionTabs.setAttribute('aria-label', 'Conversaciones guardadas');
  const history = document.createElement('details');
  history.className = 'librarian-conversation-history';
  const historySummary = document.createElement('summary');
  historySummary.textContent = 'Historial';
  const historyList = document.createElement('div');
  historyList.className = 'librarian-conversation-history-list';
  history.append(historySummary, historyList);
  sessionControls.append(sessionTabs, history);
  header.append(identity);

  const stream = document.createElement('section');
  stream.className = 'librarian-conversation-stream';
  stream.setAttribute('aria-live', 'polite');
  stream.setAttribute('aria-label', `Conversación con ${view.agent.name}`);
  const markdownOptions = renderOptionsFor(page);

  const turn = (
    hand: 'human' | 'agent' | 'status',
    who: string,
    text: string,
    meta: string,
    recording: Recording | null = null,
  ): HTMLElement => {
    const article = document.createElement('article');
    article.className = `librarian-conversation-turn ${hand}`;
    if (hand === 'status') {
      article.setAttribute('role', 'status');
      article.setAttribute('aria-live', 'polite');
    }
    const heading = document.createElement('header');
    const author = document.createElement('strong');
    author.textContent = who;
    const context = document.createElement('span');
    context.textContent = meta;
    heading.append(author, context);
    const said = document.createElement('div');
    said.className = 'librarian-conversation-markdown';
    said.innerHTML = renderMarkdown(text, markdownOptions);
    decorateCodeBlocks(said);
    said.addEventListener('click', (event) => {
      const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a');
      if (link === null) return;
      if (link.classList.contains('wiki')) {
        event.preventDefault();
        leave(false);
        callbacks.onOpen(link.dataset['page'] ?? '', 'followed_reference');
        return;
      }
      if (!link.classList.contains('block-ref')) return;
      event.preventDefault();
      const id = link.dataset['block'] ?? '';
      const ref = page.blockRefs.find((candidate) => candidate.id === id);
      if (ref === undefined) {
        toast('esa referencia no nombra ningún bloque de este grafo');
        return;
      }
      leave(false);
      if (callbacks.onOpenBlock === undefined) callbacks.onOpen(ref.page, 'followed_reference');
      else callbacks.onOpenBlock(ref.page, ref.id);
    });
    article.append(heading, said);
    const source = recording === null ? null : audioUrl(recording);
    if (source !== null) {
      const audio = document.createElement('audio');
      audio.controls = true;
      audio.preload = 'metadata';
      audio.src = source;
      audio.setAttribute('aria-label', 'Grabación original');
      article.append(audio);
    }
    if (hand !== 'status') {
      const actions = document.createElement('footer');
      actions.className = 'librarian-conversation-turn-actions';
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'librarian-conversation-copy';
      copy.textContent = 'Copiar';
      copy.addEventListener('click', () => void copyText(text, toast));
      actions.append(copy);
      if (hand === 'agent') {
        const read = document.createElement('button');
        read.type = 'button';
        read.className = 'librarian-conversation-read';
        wireReadingButton(
          read,
          () => speechParts(`conversation:${meta}`, speechText(text, markdownOptions)),
          toast,
        );
        actions.append(read);
      }
      article.append(actions);
    }
    return article;
  };

  // Abrir el recibo es una decisión de lectura local y sobrevive al redibujo
  // periódico de una solicitud que todavía está esperando o trabajando.
  const openContextReceipts = new Set<string>();
  const contextReceipt = (request: LibrarianRequestView): HTMLElement => {
    const receipt = request.contextReceipt;
    const details = document.createElement('details');
    details.className = 'librarian-context-receipt';
    details.open = openContextReceipts.has(request.id);
    details.addEventListener('toggle', () => {
      if (details.open) openContextReceipts.add(request.id);
      else openContextReceipts.delete(request.id);
    });
    const summary = document.createElement('summary');
    summary.textContent = librarianReceiptSummary(receipt);
    const policy = document.createElement('p');
    policy.textContent = receipt.selectionReason;
    const scope = document.createElement('p');
    scope.className = 'librarian-context-receipt-scope';
    scope.append('Universo autorizado: ');
    const scopeCode = document.createElement('code');
    scopeCode.textContent = receipt.authorizedUniverse.join(', ');
    scope.append(scopeCode);
    const list = document.createElement('ol');
    for (const row of librarianReceiptRows(receipt)) {
      const item = document.createElement('li');
      const label = document.createElement('strong');
      label.textContent = row.label;
      const identity = document.createElement('code');
      identity.textContent = row.id;
      const revision = document.createElement('code');
      revision.textContent = row.revision ?? 'sin revisión';
      const reason = document.createElement('span');
      reason.textContent = row.reasons.join(' · ');
      item.append(label, identity, revision, reason);
      list.append(item);
    }
    const cost = document.createElement('p');
    cost.className = 'librarian-context-receipt-cost';
    cost.textContent = `${receipt.cost.characters.toLocaleString('es-CL')} de ${receipt.cost.budgetCharacters.toLocaleString('es-CL')} caracteres · ${receipt.cost.identities.toLocaleString('es-CL')} identidades · secuencia ${receipt.temporal.effectiveSequence.toLocaleString('es-CL')}`;
    details.append(summary, policy, scope, list, cost);
    if (receipt.warnings.length > 0) {
      const warnings = document.createElement('p');
      warnings.className = 'librarian-context-receipt-warnings';
      warnings.textContent = receipt.warnings.join(' · ');
      details.append(warnings);
    }
    return details;
  };

  const optimistic: Array<{ key: string; text: string; createdAt: number }> = [];
  const renderTurns = (next: LibrarianConversationView, follow = false): void => {
    const nearEnd = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 80;
    stream.replaceChildren();
    if (next.turns.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'librarian-conversation-empty';
      empty.textContent = 'Esta conversación todavía no tiene turnos.';
      stream.append(empty);
    }
    for (const request of next.turns) {
      const where = request.sourcePageTitle === null ? 'sin página de origen' : `desde ${request.sourcePageTitle}`;
      const asked = turn('human', next.human.name, request.text, `${where} · ${when(request.createdAt)}`, request.recording);
      asked.append(contextReceipt(request));
      stream.append(asked);
      if (request.reply !== null) {
        const replied = turn('agent', next.agent.name, request.reply.text, when(request.reply.createdAt));
        if (request.dialectic?.status === 'open' && request.dialectic.openingRequest === request.id) {
          const actions = replied.querySelector('footer') ?? replied.appendChild(document.createElement('footer'));
          actions.classList.add('librarian-conversation-turn-actions');
          const bypass = document.createElement('button');
          bypass.type = 'button';
          bypass.className = 'librarian-dialectic-bypass';
          bypass.textContent = 'Resolver directamente esta vez';
          bypass.addEventListener('click', () => {
            bypass.disabled = true;
            const current = selectedScope();
            void api.askLibrarian({
              pageId: current.pageId,
              scopeKind: current.kind,
              ...(current.blockId === undefined ? {} : { blockId: current.blockId }),
              conversationId: request.conversationId,
              text: 'Esta vez necesito resolver la tarea directamente.',
              dialecticBypass: true,
            }).then(async (nextRequest) => {
              await callbacks.onLibrarianRequested?.(nextRequest.id);
              await refresh(true);
            }).catch(() => toast('no se pudo franquear el umbral')).finally(() => {
              if (bypass.isConnected) bypass.disabled = false;
            });
          });
          actions.append(bypass);
        }
        stream.append(replied);
      } else {
        for (const event of request.events) {
          stream.append(turn('status', next.agent.name, event.text, `${event.kind} · ${when(event.createdAt)}`));
        }
        const reason = request.status === 'failed' && request.failureReason !== null
          ? `${librarianRequestState(request, next.agent.name)} · ${request.failureReason}`
          : librarianRequestState(request, next.agent.name);
        const state = turn('status', next.agent.name, reason, saySeconds(Math.max(0, Date.now() - request.createdAt)));
        if (request.status === 'failed' && callbacks.onOpenLibrarianSettings !== undefined) {
          const actions = document.createElement('footer');
          actions.className = 'librarian-conversation-turn-actions';
          const configure = document.createElement('button');
          configure.type = 'button'; configure.className = 'librarian-conversation-configure';
          configure.textContent = `Configurar ${next.agent.name}`;
          configure.addEventListener('click', () => {
            leave(false); callbacks.onOpenLibrarianSettings?.();
          });
          actions.append(configure); state.append(actions);
        }
        stream.append(state);
      }
    }
    for (const pending of optimistic) {
      stream.append(turn('human', next.human.name, pending.text, `enviado · ${when(pending.createdAt)}`));
      const working = turn('status', next.agent.name, `${next.agent.name} recibió el mensaje`, 'iniciando');
      working.classList.add('pending');
      stream.append(working);
    }
    const running = next.turns.findLast((request) => request.status === 'queued' || request.status === 'working');
    const isWorking = running !== undefined || optimistic.length > 0;
    activity.textContent = isWorking ? 'Trabajando' : '';
    stop.hidden = running === undefined;
    stop.dataset['request'] = running?.id ?? '';
    if (follow || nearEnd) stream.scrollTop = stream.scrollHeight;
  };

  const form = document.createElement('form');
  form.className = 'librarian-conversation-form';
  const composer = document.createElement('textarea');
  composer.className = 'librarian-conversation-composer';
  composer.rows = 6;
  composer.placeholder = `Escribe a ${view.agent.name}…`;
  composer.autocomplete = 'off';
  composer.setAttribute('aria-label', `Mensaje para ${view.agent.name}`);
  const composerShell = document.createElement('div');
  composerShell.className = 'librarian-conversation-composer-shell';
  const formBar = document.createElement('div');
  formBar.className = 'librarian-conversation-form-bar';
  const context = document.createElement('span');
  context.textContent = 'Contexto: Biblioteca';
  const activity = document.createElement('span');
  activity.className = 'librarian-conversation-activity';
  activity.setAttribute('role', 'status');
  activity.setAttribute('aria-live', 'polite');
  const stop = document.createElement('button');
  stop.type = 'button';
  stop.className = 'librarian-conversation-stop';
  stop.innerHTML = icon('player-pause');
  stop.append(document.createTextNode(' Detener'));
  stop.title = 'Detener el trabajo actual';
  stop.hidden = true;
  const send = document.createElement('button');
  send.type = 'submit';
  send.className = 'librarian-dialog-primary';
  send.textContent = 'Enviar';
  const microphone = document.createElement('button');
  microphone.type = 'button';
  microphone.className = 'librarian-conversation-microphone';
  microphone.innerHTML = icon('mic');
  microphone.title = 'Grabar un mensaje de voz';
  microphone.setAttribute('aria-label', microphone.title);
  const audioMeter = document.createElement('span');
  audioMeter.className = 'librarian-conversation-audio-meter';
  audioMeter.setAttribute('role', 'meter');
  audioMeter.setAttribute('aria-label', 'Nivel de entrada del micrófono');
  audioMeter.setAttribute('aria-valuemin', '0');
  audioMeter.setAttribute('aria-valuemax', '100');
  audioMeter.setAttribute('aria-valuenow', '0');
  const audioMeterFill = document.createElement('span');
  audioMeterFill.className = 'librarian-conversation-audio-meter-fill';
  audioMeter.append(audioMeterFill);
  composerShell.append(composer, audioMeter, microphone);
  formBar.append(context, activity, stop, send);
  form.append(composerShell, formBar);

  const renderSessions = (): void => {
    const active = conversations.filter((conversation) => conversation.status === 'active');
    const closed = conversations.filter((conversation) => conversation.status === 'closed');
    sessionTabs.replaceChildren(...active.map((conversation) => {
      const pill = document.createElement('span');
      pill.className = 'librarian-conversation-tab';
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'librarian-conversation-tab-label';
      tab.setAttribute('role', 'tab');
      tab.dataset['conversation'] = conversation.id;
      const selected = conversation.id === view.conversation?.id;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      tab.textContent = conversation.title;
      tab.title = `${conversation.title} · ${when(conversation.createdAt)}`;
      tab.addEventListener('click', () => activateConversation(conversation.id, tab));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'librarian-conversation-tab-close';
      remove.innerHTML = icon('x');
      remove.title = `Cerrar «${conversation.title}»`;
      remove.setAttribute('aria-label', remove.title);
      remove.addEventListener('click', () => closeConversation(conversation.id, remove));
      pill.append(tab, remove);
      return pill;
    }));
    historyList.replaceChildren(...closed.map((conversation) => {
      const reopen = document.createElement('button');
      reopen.type = 'button';
      reopen.textContent = `${conversation.title} · ${when(conversation.createdAt)}`;
      reopen.addEventListener('click', () => {
        history.open = false;
        activateConversation(conversation.id, reopen);
      });
      return reopen;
    }));
    history.hidden = closed.length === 0;
    const currentTitle = view.conversation?.title ?? (initialScope.kind === 'library' ? 'Biblioteca' : page.title);
    context.textContent = `Contexto: ${currentTitle}`;
    composer.placeholder = `Escribe a ${view.agent.name} en «${currentTitle}»…`;
  };

  const selectedScope = (): { kind: 'library' | 'page' | 'block'; pageId: string; blockId?: string } => {
    const selected = view.conversation;
    if (selected?.scopeKind === 'page' && selected.scopePageId !== null) {
      return { kind: 'page', pageId: selected.scopePageId };
    }
    if (selected?.scopeKind === 'block' && selected.scopePageId !== null && selected.scopeBlockId !== null) {
      return { kind: 'block', pageId: selected.scopePageId, blockId: selected.scopeBlockId };
    }
    return { kind: 'library', pageId: page.id };
  };

  const refresh = async (follow = false): Promise<void> => {
    try {
      view = await api.librarianConversation(view.conversation?.id);
      conversations = await api.librarianConversations();
      name.textContent = view.agent.name;
      stream.setAttribute('aria-label', `Conversación con ${view.agent.name}`);
      renderTurns(view, follow);
      renderSessions();
    } catch {
      // El historial ya visible permanece legible; el próximo pulso reintenta.
    }
  };

  back.addEventListener('click', () => leave());
  const activateConversation = (id: string, control: HTMLButtonElement): void => {
    if (id === '' || id === view.conversation?.id) return;
    control.disabled = true;
    sessionTabs.setAttribute('aria-busy', 'true');
    void api.activateLibrarianConversation(id).then(async () => {
      view = await api.librarianConversation(id);
      conversations = await api.librarianConversations();
      renderTurns(view, true);
      renderSessions();
    }).catch(() => toast('no se pudo abrir la conversación')).finally(() => {
      sessionTabs.removeAttribute('aria-busy');
      if (control.isConnected) control.disabled = false;
    });
  };
  const closeConversation = (id: string, control: HTMLButtonElement): void => {
    control.disabled = true;
    const selected = conversations.find((conversation) => conversation.id === id);
    const current = selected !== undefined
      ? {
          kind: selected.scopeKind,
          ...(selected.scopePageId === null ? {} : { pageId: selected.scopePageId }),
          ...(selected.scopeBlockId === null ? {} : { blockId: selected.scopeBlockId }),
        }
      : selectedScope();
    void api.closeLibrarianConversation(id).then(async () => {
      view = await api.librarianConversation(undefined, current);
      conversations = await api.librarianConversations();
      renderTurns(view, true);
      renderSessions();
      composer.focus();
    }).catch(() => toast('no se pudo cerrar la conversación')).finally(() => {
      if (control.isConnected) control.disabled = false;
    });
  };
  stop.addEventListener('click', () => {
    const id = stop.dataset['request'] ?? '';
    if (id === '') return;
    stop.disabled = true;
    void api.cancelLibrarianRequest(id).then(() => refresh(true))
      .catch(() => toast('no se pudo detener el trabajo'))
      .finally(() => { if (stop.isConnected) stop.disabled = false; });
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = composer.value.trim();
    if (text === '') {
      composer.focus();
      return;
    }
    const pending = { key: crypto.randomUUID(), text, createdAt: Date.now() };
    optimistic.push(pending);
    composer.value = '';
    renderTurns(view, true);
    const current = selectedScope();
    void api.askLibrarian({
      pageId: current.pageId, text, scopeKind: current.kind,
      ...(current.blockId === undefined ? {} : { blockId: current.blockId }),
      ...(view.conversation === null ? {} : { conversationId: view.conversation.id }),
    }).then(async (request) => {
      const at = optimistic.findIndex((item) => item.key === pending.key);
      if (at >= 0) optimistic.splice(at, 1);
      await callbacks.onLibrarianRequested?.(request.id);
      showLibrarianActivity([request], callbacks.librarianName);
      await refresh(true);
    }).catch(() => {
      const at = optimistic.findIndex((item) => item.key === pending.key);
      if (at >= 0) optimistic.splice(at, 1);
      if (composer.value === '') composer.value = text;
      renderTurns(view, true);
      toast('no se pudo guardar el mensaje');
    });
    composer.focus();
  });
  composer.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    form.requestSubmit();
  });

  let activeRecording: Exclude<Awaited<ReturnType<typeof startRecording>>, { error: string }> | null = null;
  let audioMeterTick: number | null = null;
  const stopAudioMeter = (): void => {
    if (audioMeterTick !== null) window.clearInterval(audioMeterTick);
    audioMeterTick = null;
    audioMeter.classList.remove('recording');
    audioMeterFill.style.width = '0';
    audioMeter.setAttribute('aria-valuenow', '0');
  };
  microphone.addEventListener('click', () => {
    if (activeRecording === null) {
      microphone.disabled = true;
      void startRecording().then((started) => {
        if ('error' in started) {
          stopAudioMeter();
          toast(started.error);
          return;
        }
        activeRecording = started;
        microphone.innerHTML = icon('player-pause');
        microphone.setAttribute('aria-label', 'Detener y enviar el mensaje de voz');
        microphone.classList.add('recording');
        audioMeter.classList.add('recording');
        audioMeterTick = window.setInterval(() => {
          const level = Math.round(Math.min(1, Math.sqrt(started.level())) * 100);
          audioMeterFill.style.width = `${level}%`;
          audioMeter.setAttribute('aria-valuenow', String(level));
        }, 100);
      }).finally(() => { microphone.disabled = false; });
      return;
    }
    const recording = activeRecording;
    activeRecording = null;
    stopAudioMeter();
    microphone.disabled = true;
    microphone.innerHTML = icon('mic');
    microphone.setAttribute('aria-label', 'Transcribiendo mensaje de voz');
    microphone.classList.add('transcribing');
    void recording.stop().then(async ({ audio, durationMs }) => {
      if (audio.size === 0) throw new Error('El teléfono cerró el micrófono antes de entregar el audio. Vuelve a grabar con Vera en primer plano.');
      const captured = await voice.capture(audio, durationMs);
      if ('error' in captured) throw new Error(captured.error);
      const transcribed = await voice.transcript(captured.id);
      if ('error' in transcribed) throw new Error(transcribed.error);
      const current = selectedScope();
      const request = await api.askLibrarian({
        pageId: current.pageId,
        scopeKind: current.kind,
        ...(current.blockId === undefined ? {} : { blockId: current.blockId }),
        text: transcribed.text,
        recordingId: captured.id,
        ...(view.conversation === null ? {} : { conversationId: view.conversation.id }),
      });
      await callbacks.onLibrarianRequested?.(request.id);
      await refresh(true);
    }).catch((error: unknown) => {
      toast(error instanceof Error ? error.message : 'no se pudo enviar el audio');
    }).finally(() => {
      microphone.disabled = false;
      microphone.innerHTML = icon('mic');
      microphone.setAttribute('aria-label', microphone.title);
      microphone.classList.remove('recording');
      microphone.classList.remove('transcribing');
    });
  });

  surface.append(header, sessionControls, stream, form);
  host.replaceChildren(surface);
  renderTurns(view, true);
  const clock = window.setInterval(() => {
    if (surface.isConnected) void refresh();
  }, 3_000);
  leave = (restore = true) => {
    stopAudioMeter();
    activeRecording?.cancel();
    window.clearInterval(clock);
    surface.remove();
    if (restore) callbacks.onCloseLibrarianConversation?.();
  };
  renderSessions();
  window.requestAnimationFrame(() => { stream.scrollTop = stream.scrollHeight; });
  composer.focus();
}

/** Pide una instrucción dentro de Vera, con espacio suficiente para pensarla. */
function librarianInstruction(
  page: PageView,
  block: BlockView | null,
  librarianName?: string,
): Promise<string | null> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'librarian-dialog librarian-request-dialog';

    const actor = librarianActor(librarianName);
    const header = librarianDialogHeader(
      actor.requestLabel,
      block === null ? `Sobre «${page.title}»` : `Sobre un bloque de «${page.title}»`,
      actor.name,
    );
    const form = document.createElement('form');
    form.method = 'dialog';

    const label = document.createElement('label');
    label.className = 'librarian-dialog-label';
    label.htmlFor = 'librarian-instruction';
    label.textContent = '¿Qué quieres que haga?';
    const field = document.createElement('textarea');
    field.id = 'librarian-instruction';
    field.className = 'librarian-dialog-field';
    field.rows = 6;
    field.placeholder = block === null
      ? 'Investiga, organiza, corrige o desarrolla algo de esta página…'
      : 'Indica qué debería revisar o transformar en este bloque…';
    field.autocomplete = 'off';

    const hint = document.createElement('p');
    hint.className = 'librarian-dialog-hint';
    hint.textContent = 'La solicitud quedará vinculada a este contexto y podrás seguir su avance.';

    const actions = document.createElement('div');
    actions.className = 'librarian-dialog-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancelar';
    const send = document.createElement('button');
    send.type = 'submit';
    send.className = 'librarian-dialog-primary';
    send.textContent = 'Enviar solicitud';
    actions.append(cancel, send);
    form.append(label, field, hint, actions);
    dialog.append(header, form);
    document.body.append(dialog);

    cancel.addEventListener('click', () => dialog.close('cancel'));
    dialog.addEventListener('cancel', () => { dialog.returnValue = 'cancel'; });
    form.addEventListener('submit', (event) => {
      if (field.value.trim() !== '') return;
      event.preventDefault();
      field.dataset['invalid'] = 'true';
      field.focus();
    });
    field.addEventListener('input', () => { delete field.dataset['invalid']; });
    dialog.addEventListener('close', () => {
      const instruction = dialog.returnValue === 'cancel' ? null : field.value.trim() || null;
      dialog.remove();
      resolve(instruction);
    }, { once: true });
    dialog.showModal();
    field.focus();
  });
}

function librarianDialogHeader(title: string, context: string, librarianName?: string): HTMLElement {
  const header = document.createElement('header');
  header.className = 'librarian-dialog-header';
  const mark = document.createElement('span');
  mark.className = 'librarian-dialog-mark';
  mark.innerHTML = icon('vera');
  const words = document.createElement('div');
  const kicker = document.createElement('span');
  kicker.className = 'librarian-dialog-kicker';
  kicker.textContent = librarianActor(librarianName).kicker;
  const heading = document.createElement('h2');
  heading.textContent = title;
  const scope = document.createElement('p');
  scope.textContent = context;
  words.append(kicker, heading, scope);
  header.append(mark, words);
  return header;
}

function librarianRequestState(request: LibrarianRequestView, librarianName?: string): string {
  const actor = librarianActor(librarianName);
  if (request.status === 'working') return `${actor.subject} está trabajando`;
  if (request.dispatchStatus === 'failed') return 'Solicitud guardada; esperando reconexión';
  if (request.dispatchStatus === 'pending') return 'Solicitud guardada en la cola';
  return `Solicitud entregada; esperando a ${actor.object}`;
}

/**
 * Una solicitud en curso es estado de la interfaz, no contenido de la página.
 * El botón de conversación ya ocupa la periferia estable de Vera: hacerlo
 * palpitar comunica el trabajo sin inventar otro icono ni tapar la lectura.
 * Las respuestas terminadas sí vuelven a su lugar de origen.
 */
function showLibrarianActivity(
  requests: LibrarianRequestView[],
  librarianName?: string,
): void {
  const activity = document.querySelector<HTMLButtonElement>('#librarian');
  if (activity === null) return;
  const restingLabel = librarianName === undefined
    ? 'Hablar con el agente de biblioteca'
    : `Hablar con ${librarianName}`;
  if (requests.length === 0) {
    activity.classList.remove('librarian-active');
    delete activity.dataset['request'];
    delete activity.dataset['state'];
    activity.title = restingLabel;
    activity.setAttribute('aria-label', restingLabel);
    return;
  }

  // Si una solicitud ya está trabajando, su pulso prima sobre otra más nueva
  // que todavía espera en cola: hay trabajo efectivo que comunicar.
  const latest = [...requests].sort((a, b) =>
    Number(b.status === 'working') - Number(a.status === 'working') || b.createdAt - a.createdAt)[0]!;
  activity.classList.add('librarian-active');
  activity.dataset['request'] = latest.id;
  activity.dataset['state'] = latest.dispatchStatus === 'failed' ? 'waiting' : latest.status;
  activity.title = `${librarianRequestState(latest, librarianName)} · abrir conversación`;
  activity.setAttribute('aria-label', activity.title);
}

async function showLibrarianTurns(
  container: HTMLElement,
  page: PageView,
  callbacks: OutlinerCallbacks,
): Promise<void> {
  let requests: LibrarianRequestView[];
  try { requests = await api.librarianActivity(); }
  catch { return; }
  // Una lectura iniciada por la página anterior no debe dejar su aviso sobre
  // la página que la reemplazó mientras esperaba la red.
  if (container.dataset['page'] !== page.id) return;
  // El servidor no debiera repetir identidades, pero esta superficie tampoco
  // debe convertir una repetición de transporte en dos avisos iguales.
  const active = [...new Map(requests.map((request) => [request.id, request])).values()];
  showLibrarianActivity(active, callbacks.librarianName);
  // Las respuestas terminadas son contenido del grafo: sobre un bloque lo
  // reemplazan y sobre una página nacen como un bloque ordinario. La solicitud
  // auxiliar permanece en el registro, pero no vuelve a montarse como una copia
  // de sólo lectura al costado del contenido editable.
  if (active.length > 0) window.setTimeout(() => {
    if (container.isConnected && container.dataset['page'] === page.id) {
      void showLibrarianTurns(container, page, callbacks);
    }
  }, 3_000);
}

/**
 * Copiar al portapapeles exige contexto seguro. En `localhost` y bajo el HTTPS
 * de Tailscale lo hay; si algún día no, se dice en vez de fallar en silencio y
 * dejar al participante creyendo que copió.
 */
async function copyText(text: string, notify: (message: string) => void): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    notify(`copiado: ${text.length > 40 ? `${text.slice(0, 40)}…` : text}`);
  } catch {
    notify(`no se pudo copiar. El texto es: ${text}`);
  }
}

/**
 * Los binarios del corpus ya viven dentro de Vera, pero una referencia puede
 * seguir sin resolver: el corpus nombra archivos que no están en `assets/`, y
 * una imagen remota depende de un servidor ajeno.
 *
 * Cuando eso pasa se declara lo que es —una fuente que falta, con su ruta a la
 * vista— en vez de dejar el icono roto del navegador, que no dice si el error
 * es del archivo, de la ruta o de Vera.
 */
function markMissingImages(root: HTMLElement): void {
  for (const image of root.querySelectorAll('img')) {
    image.addEventListener(
      'error',
      () => {
        const missing = document.createElement('span');
        missing.className = 'media-missing';
        const label = image.getAttribute('alt');
        missing.textContent =
          label === null || label === '' ? image.getAttribute('src') ?? 'imagen' : label;
        missing.title = `no se pudo cargar: ${image.getAttribute('src') ?? ''}`;
        image.replaceWith(missing);
      },
      { once: true },
    );
  }
}

/**
 * Elimina un bloque del grafo.
 *
 * @invariant DiscardingIsAnOrdinaryChange: sale la misma operación
 * `remove_block` que enviaría cualquier participante, con la misma procedencia
 * y el mismo orden. La interfaz no tiene un camino más corto hasta el grafo.
 */
async function removeBlock(
  node: Node,
  callbacks: OutlinerCallbacks,
): Promise<void> {
  const order = blockRemovalOrder(node);
  const children = order.length - 1;
  if (
    children > 0 &&
    !await veraConfirm(
      `Vas a borrar este bloque con ${children} ${children === 1 ? 'hijo' : 'hijos'}. No se puede deshacer.`, true,
    )
  ) {
    return;
  }

  for (const block of order) {
    let result;
    try {
      result = await api.submit({ kind: 'remove_block', block });
    } catch {
      toast('no se pudo eliminar: sin conexión con el servidor');
      return;
    }

    if (result.status === 'rejected') {
      // El dominio manda. Si dice que no, se dice por qué y no se toca la vista.
      toast(`rechazado: ${result.reason}`);
      return;
    }
  }

  /*
   * Se vuelve a dibujar la página, no se recorta la fila.
   *
   * Quitaba el `<div>` del DOM y ya. Con eso basta mientras quede algo, pero si
   * el bloque era el último la página quedaba literalmente muerta: una lista
   * vacía, sin nada donde pulsar, sin forma de volver a escribir. El sitio donde
   * una página vacía ofrece dónde empezar vive dentro del dibujo, y recortando a
   * mano no se pasaba nunca por ahí — recargar la página lo arreglaba, que es
   * tanto como no tener arreglo.
   *
   * La fila vieja se deja puesta hasta el repintado. Quitándola antes, el
   * navegador ya había recolocado la página cuando `onReload` intentaba guardar
   * el lugar; conservándola, el testigo siguiente sabe exactamente dónde estaba
   * antes de que desapareciera éste.
   */
  callbacks.onReload(null);
  callbacks.onChanged();
}

/**
 * Dice si los hijos de un bloque se leen numerados o con viñeta.
 *
 * Ver specs/block-editing.allium, rule NumberTheChildren. Un hecho en el padre y
 * ninguno en los hijos, así que un hijo que nazca después ya está numerado.
 *
 * El orden importa y no es arbitrario. Primero la propiedad, después limpiar los
 * números escritos a mano. Al revés, un fallo a mitad dejaría el texto de alguien
 * sin sus números y la lista sin numerar —una pérdida, aunque sea recuperable—;
 * así, un fallo a mitad deja un «1. 1.» a la vista, que es feo, no pierde nada y
 * se arregla repitiendo el gesto.
 */
async function markChildren(
  block: BlockView,
  children: readonly BlockView[],
  numbered: boolean,
  callbacks: OutlinerCallbacks,
): Promise<void> {
  const said = async (change: Change): Promise<boolean> => {
    let result;
    try {
      result = await api.submit(change);
    } catch {
      toast('no se pudo: sin conexión con el servidor');
      return false;
    }
    if (result.status === 'rejected') {
      toast(`rechazado: ${result.reason}`);
      return false;
    }
    return true;
  };

  if (!numbered) {
    /*
     * Volver a viñetas quita la marca y no repone los números en el texto.
     *
     * Lo que se quitó al numerar era la copia congelada de una posición, y
     * reponerla escribiría otra vez el problema que numerar vino a resolver. Lo
     * que decía cada bloque está en sus revisiones.
     */
    if (!(await said({ kind: 'remove_property', block: block.stableId, propertyKey: LIST_KEY }))) {
      return;
    }
    callbacks.onReload(null);
    callbacks.onChanged();
    return;
  }

  if (!(await said({
    kind: 'set_property',
    block: block.stableId,
    propertyKey: LIST_KEY,
    propertyValue: NUMBERED,
  }))) {
    return;
  }

  /*
   * Y los números que alguien escribió a mano dejan de estar en el texto.
   *
   * @invariant NumberingAbsorbsATypedOrdinal. Una edición corriente por hijo, con
   * su revisión y su deshacer: dejarlos dibujaría el número dos veces, y
   * esconderlos sin quitarlos dejaría al texto y a la lista discrepando sobre
   * cuál de los dos números es el de verdad.
   *
   * Sólo los que de verdad lo llevan. `withoutTypedOrdinal` devuelve el texto
   * idéntico cuando no hay nada que quitar, así que numerar una lista limpia no
   * genera una sola operación.
   */
  let cleaned = 0;
  for (const child of children) {
    const without = withoutTypedOrdinal(child.content);
    if (without === child.content) continue;
    if (await said({ kind: 'edit_block', block: child.stableId, content: without })) cleaned += 1;
  }
  if (cleaned > 0) {
    toast(
      cleaned === 1
        ? 'el número que estaba escrito pasó a ser de la lista'
        : `los ${cleaned} números que estaban escritos pasaron a ser de la lista`,
    );
  }

  callbacks.onReload(null);
  callbacks.onChanged();
}

/**
 * Pliega o despliega un bloque.
 *
 * @invariant FoldingIsNotAChange: no pasa por `submit`. No genera operación, no
 * aparece en ninguna revisión, y el registro no se entera. Es lo que esta
 * persona está mirando, no lo que dice el grafo.
 */
async function toggleFold(
  block: string,
  folded: boolean,
  page: PageView,
  callbacks: OutlinerCallbacks,
  returnTo: { block: string; at: number } | null,
): Promise<void> {
  if (page.foldPersistence !== 'local') {
    try {
      const response = await api.fold(block, folded);
      if (!response.ok) throw new Error(`fold failed: ${response.status}`);
    } catch {
      toast('no se pudo plegar: sin conexión con el servidor');
      return;
    }
  }
  // `onReload` normalmente repinta desde la réplica local. El plegado no forma
  // parte de esa réplica porque es estado de lectura y no una operación del
  // grafo; si no proyectamos aquí la respuesta, el repintado conserva la lista
  // anterior y deshace visualmente el clic aunque el servidor sí lo guardó.
  page.folded = foldedState(page.folded, block, folded);
  // Plegar no es abandonar el lugar. El foco nulo dentro de este anclaje pide
  // volver al control del mismo bloque sin abrir su editor. Además evita que
  // una página larga vuelva a componerse progresivamente desde arriba.
  callbacks.onReload(returnTo ?? { block, at: null });
  const row = document.querySelector<HTMLElement>(`.block[data-id="${CSS.escape(block)}"]`);
  if (row !== null) {
    if (returnTo === null) row.querySelector<HTMLButtonElement>('.fold')?.focus({ preventScroll: true });
  }
}

/** El lugar de escritura que un plegado puede conservar tras repintar. */
function focusAfterFold(block: string, folded: boolean): { block: string; at: number } | null {
  const editor = document.activeElement;
  if (!(editor instanceof HTMLTextAreaElement) || !editor.classList.contains('editor')) return null;
  const editedRow = editor.closest<HTMLElement>('.block[data-id]');
  const foldedRow = document.querySelector<HTMLElement>(`.block[data-id="${CSS.escape(block)}"]`);
  const edited = editedRow?.dataset['id'];
  if (edited === undefined) return null;
  // Si el bloque editado va a quedar oculto, el único foco honesto es el
  // control que acaba de cerrar su ancestro.
  if (folded && foldedRow !== null && editedRow !== foldedRow && foldedRow.contains(editedRow)) return null;
  return { block: edited, at: editor.selectionStart };
}

/** Proyecta localmente el estado personal de plegado, sin duplicados. */
export function foldedState(current: string[], block: string, folded: boolean): string[] {
  const next = new Set(current);
  if (folded) next.add(block);
  else next.delete(block);
  return [...next];
}

/**
 * Abre sólo el camino necesario para que un bloque referido pueda dibujarse.
 *
 * El plegado es una preferencia de lectura, pero no puede volver inexistente el
 * destino de una referencia. No se abre todo el árbol: únicamente sus ancestros.
 */
export function foldsWhileRevealing(
  blocks: BlockView[],
  folded: string[],
  target: string,
): string[] {
  const parentOf = new Map(blocks.map((block) => [block.stableId, block.parent]));
  const ancestors = new Set<string>();
  let parent = parentOf.get(target) ?? null;
  while (parent !== null && !ancestors.has(parent)) {
    ancestors.add(parent);
    parent = parentOf.get(parent) ?? null;
  }
  return folded.filter((block) => !ancestors.has(block));
}

/**
 * Sube o baja un bloque intercambiándolo con su hermano.
 *
 * @invariant SubtreesTravelWithTheirRoot: `move_block` arrastra el subárbol, así
 * que basta con pedir el índice del hermano. Un bloque que adelantara a sus
 * propios hijos los dejaría describiendo algo que ya no está encima.
 */
async function moveBlock(
  block: BlockView,
  page: string,
  near: Neighbourhood,
  up: boolean,
  callbacks: OutlinerCallbacks,
): Promise<void> {
  const target = up ? near.index - 1 : near.index + 1;
  if (target < 0) {
    toast('el bloque ya es el primero de su nivel');
    return;
  }

  let result;
  try {
    result = await api.submit({
      kind: 'move_block',
      block: block.stableId,
      page,
      parent: near.parent,
      position: target,
    });
  } catch {
    toast('no se pudo mover: sin conexión con el servidor');
    return;
  }

  if (result.status === 'rejected') {
    toast(`rechazado: ${result.reason}`);
    return;
  }
  callbacks.onReload({ block: block.stableId, at: 0 });
}

/**
 * Edita un texto donde está, sin abrir nada aparte.
 *
 * Sirve para el título y para las propiedades: son campos de una línea, y un
 * editor de bloque completo sería desproporcionado. `commit` devuelve si el
 * cambio se aplicó; si no, el texto vuelve a lo que era y no se pierde nada.
 */
/** Cuántas respuestas se ofrecen sin que el menú deje de leerse de un vistazo. */
const OFFERED_AT_MOST = 12;

/** Qué parte del uso tienen que concentrar para que la pregunta sea cerrada. */
const CLOSED_QUESTION_SHARE = 0.6;

/**
 * Si una propiedad se contesta eligiendo o escribiendo.
 *
 * Una declaración ontológica de dominio cerrado decide de inmediato. Cuando
 * no existe, se infiere provisionalmente de lo que el corpus ya dice, que es
 * la misma evidencia desde la que rule ProposePropertyDomainFromUsage puede
 * proponer que el bibliotecario la gobierne.
 *
 * Lo que decide no es cuántos valores hay sino si unos pocos concentran el uso.
 * Contar valores distintos parece lo natural y se equivoca justo donde importa:
 * `type` toma treinta y ocho valores en este corpus y aun así es una pregunta
 * cerrada, porque doce de ellos cubren el 94% y el resto es cola —erratas,
 * sinónimos, cosas dichas una vez—. `tags`, con quinientos sesenta y cinco, no
 * concentra nada: sus doce más usados cubren el 7%, y eso no es un vocabulario
 * sino texto.
 *
 * La cola, además, no es ruido que ocultar: es exactamente lo que la ronda del
 * bibliotecario tiene que traer. «`bibliography` aparece una vez y `bibliografia`
 * treinta» es una decisión que alguien puede tomar.
 */
function isChoosable(offered: { value: string; uses: number; declared?: boolean }[]): boolean {
  if (offered.length < 2) return false;
  // Una lista que el corpus gobernó como cerrada no tiene que esperar a que sus
  // respuestas se usen para volverse elegible. `uses` sigue contando sólo usos
  // reales; la declaración viaja por separado y por eso no hace falta mentirle.
  if (offered.some((option) => option.declared === true)) return true;
  const total = offered.reduce((sum, option) => sum + option.uses, 0);
  if (total === 0) return false;
  const head = offered.slice(0, OFFERED_AT_MOST).reduce((sum, option) => sum + option.uses, 0);
  return head / total >= CLOSED_QUESTION_SHARE;
}

/**
 * Las respuestas que caben en el menú de una propiedad.
 *
 * Un vocabulario gobernado se muestra entero: recortarlo haría que una clase
 * declarada existiera en la ontología pero no en el lugar donde se elige. En
 * uno inferido conservamos el límite, porque su cola son usos históricos que
 * se pueden corregir escribiendo otro valor, no opciones que Vera recomiende.
 */
export function offeredPropertyOptions<T extends { declared?: boolean }>(offered: T[]): T[] {
  const declared = offered.filter((one) => one.declared === true);
  return declared.length > 0 ? declared : offered.slice(0, OFFERED_AT_MOST);
}

/** Añade o quita una respuesta de una propiedad multivalor sin duplicarla. */
export function togglePropertyAnswer(current: string, choice: string): string {
  const answers = listedValues(current);
  const at = answers.findIndex((one) => titleKey(one) === titleKey(choice));
  if (at >= 0) answers.splice(at, 1);
  else answers.push(choice.trim());
  return answers.join(', ');
}

/**
 * Elegir un día en el calendario.
 *
 * El selector nativo no expone su superficie a los tokens de Vera y tampoco
 * confirma un valor que ya estaba elegido: como nacía con hoy, pulsar «Hoy» o
 * Enter no emitía `change` y el comando quedaba mudo. Este calendario conserva
 * idioma y primer día de la semana del navegador, pero hace visible una sola
 * acción de confirmación para clic, «Hoy» y teclado.
 */
function pickDate(
  anchor: HTMLElement,
  onPick: (date: string) => void,
  onDismiss: () => void,
): void {
  document.querySelector('.date-picker')?.dispatchEvent(new Event('vera:dismiss-date-picker'));

  const locale = navigator.language || 'es-CL';
  const initial = new Date();
  initial.setHours(12, 0, 0, 0);
  let focused = initial;
  let month = new Date(initial.getFullYear(), initial.getMonth(), 1, 12);

  const localeWeek = new Intl.Locale(locale) as Intl.Locale & {
    getWeekInfo?: () => { firstDay: number };
    weekInfo?: { firstDay: number };
  };
  const firstDay = (localeWeek.getWeekInfo?.() ?? localeWeek.weekInfo)?.firstDay ?? 1;
  const weekStarts = firstDay % 7;

  const picker = document.createElement('section');
  picker.className = 'date-picker';
  picker.setAttribute('role', 'dialog');
  picker.setAttribute('aria-label', 'Elegir fecha');

  const header = document.createElement('header');
  header.className = 'date-picker-header';
  const previous = document.createElement('button');
  previous.type = 'button';
  previous.className = 'date-picker-step';
  previous.setAttribute('aria-label', 'Mes anterior');
  previous.innerHTML = icon('chevron-left');
  const heading = document.createElement('strong');
  heading.setAttribute('aria-live', 'polite');
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'date-picker-step';
  next.setAttribute('aria-label', 'Mes siguiente');
  next.innerHTML = icon('chevron-right');
  header.append(previous, heading, next);

  const weekdays = document.createElement('div');
  weekdays.className = 'date-picker-weekdays';
  weekdays.setAttribute('aria-hidden', 'true');
  const knownSunday = new Date(2024, 0, 7, 12);
  const weekdayName = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  for (let offset = 0; offset < 7; offset += 1) {
    const day = new Date(knownSunday);
    day.setDate(knownSunday.getDate() + ((weekStarts + offset) % 7));
    const label = document.createElement('span');
    label.textContent = weekdayName.format(day).replace(/\.$/, '');
    weekdays.append(label);
  }

  const grid = document.createElement('div');
  grid.className = 'date-picker-grid';
  grid.setAttribute('role', 'grid');

  const footer = document.createElement('footer');
  const chooseToday = document.createElement('button');
  chooseToday.type = 'button';
  chooseToday.className = 'date-picker-today';
  chooseToday.textContent = 'Hoy';
  footer.append(chooseToday);
  picker.append(header, weekdays, grid, footer);

  let settled = false;
  const dismiss = (): void => {
    if (settled) return;
    settled = true;
    document.removeEventListener('pointerdown', outside, true);
    picker.remove();
    onDismiss();
    anchor.focus();
  };
  picker.addEventListener('vera:dismiss-date-picker', () => dismiss());
  const commit = (date: string): void => {
    dismiss();
    onPick(date);
  };
  const sameDay = (left: Date, right: Date): boolean =>
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate();
  const monthName = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' });
  const dayName = new Intl.DateTimeFormat(locale, {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });

  const render = (focusDay = false): void => {
    heading.textContent = monthName.format(month);
    grid.replaceChildren();
    const leading = (new Date(month.getFullYear(), month.getMonth(), 1, 12).getDay() - weekStarts + 7) % 7;
    const first = new Date(month.getFullYear(), month.getMonth(), 1 - leading, 12);
    for (let index = 0; index < 42; index += 1) {
      const date = new Date(first);
      date.setDate(first.getDate() + index);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'date-picker-day';
      button.textContent = String(date.getDate());
      button.dataset['date'] = calendarDate(date);
      button.setAttribute('role', 'gridcell');
      button.setAttribute('aria-label', dayName.format(date));
      button.tabIndex = sameDay(date, focused) ? 0 : -1;
      if (date.getMonth() !== month.getMonth()) button.classList.add('outside');
      if (sameDay(date, initial)) button.setAttribute('aria-current', 'date');
      button.addEventListener('click', () => commit(button.dataset['date'] ?? ''));
      grid.append(button);
    }
    if (focusDay) grid.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus();
  };

  const moveFocus = (days: number): void => {
    const moved = new Date(focused);
    moved.setDate(moved.getDate() + days);
    focused = moved;
    month = new Date(moved.getFullYear(), moved.getMonth(), 1, 12);
    render(true);
  };
  const moveMonth = (amount: number): void => {
    const wantedDay = focused.getDate();
    const target = new Date(focused.getFullYear(), focused.getMonth() + amount + 1, 0, 12);
    target.setDate(Math.min(wantedDay, target.getDate()));
    focused = target;
    month = new Date(target.getFullYear(), target.getMonth(), 1, 12);
    render(true);
  };

  previous.addEventListener('click', () => moveMonth(-1));
  next.addEventListener('click', () => moveMonth(1));
  chooseToday.addEventListener('click', () => commit(today()));
  picker.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
      return;
    }
    if (event.key === 'Enter') {
      const date = (event.target as HTMLElement).dataset['date'];
      if (date !== undefined) {
        event.preventDefault();
        event.stopPropagation();
        commit(date);
      }
      return;
    }
    const steps: Partial<Record<string, number>> = {
      ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7,
    };
    const step = steps[event.key];
    if (step !== undefined) {
      event.preventDefault();
      moveFocus(step);
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      moveMonth(event.key === 'PageUp' ? -1 : 1);
    }
  });

  function outside(event: PointerEvent): void {
    if (!(event.target instanceof globalThis.Node) || !picker.contains(event.target)) dismiss();
  }

  document.body.append(picker);
  render();
  const anchorRect = anchor.getBoundingClientRect();
  const pickerRect = picker.getBoundingClientRect();
  const inset = 8;
  const left = Math.min(Math.max(inset, anchorRect.left), window.innerWidth - pickerRect.width - inset);
  const below = anchorRect.bottom + 6;
  const top = below + pickerRect.height <= window.innerHeight - inset
    ? below
    : Math.max(inset, anchorRect.top - pickerRect.height - 6);
  picker.style.left = `${Math.round(left)}px`;
  picker.style.top = `${Math.round(top)}px`;
  document.addEventListener('pointerdown', outside, true);
  grid.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus();
}

/** `/tabla` decide forma y eje antes de escribir una sola tubería. */
function pickTableShape(
  anchor: HTMLElement,
  onPick: (rows: number, columns: number, axis: TableHeaderAxis) => void,
  onDismiss: () => void,
): void {
  const dialog = document.createElement('dialog');
  dialog.className = 'table-shape-dialog';
  const form = document.createElement('form');
  form.method = 'dialog';

  const title = document.createElement('h2');
  title.textContent = 'Crear tabla';
  const dimensions = document.createElement('div');
  dimensions.className = 'table-shape-dimensions';
  const numberField = (labelText: string): HTMLInputElement => {
    const label = document.createElement('label');
    label.textContent = labelText;
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '2';
    input.max = '20';
    input.value = '2';
    input.inputMode = 'numeric';
    label.append(input);
    dimensions.append(label);
    return input;
  };
  const rows = numberField('Filas');
  const columns = numberField('Columnas');

  const axis = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = 'Cabeceras';
  axis.append(legend);
  for (const [value, labelText] of [
    ['row', 'Primera fila'],
    ['column', 'Primera columna'],
  ] as const) {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'table-header-axis';
    radio.value = value;
    radio.checked = value === 'row';
    label.append(radio, labelText);
    axis.append(label);
  }

  const actions = document.createElement('div');
  actions.className = 'dialog-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Cancelar';
  const create = document.createElement('button');
  create.type = 'submit';
  create.className = 'dialog-primary-action';
  create.textContent = 'Crear';
  actions.append(cancel, create);
  form.append(title, dimensions, axis, actions);
  dialog.append(form);
  document.body.append(dialog);

  cancel.addEventListener('click', () => dialog.close('cancel'));
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    dialog.close('cancel');
  });
  dialog.addEventListener('close', () => {
    const chosen = dialog.returnValue !== 'cancel';
    const pickedAxis = form.querySelector<HTMLInputElement>(
      'input[name="table-header-axis"]:checked',
    )?.value === 'column' ? 'column' : 'row';
    const pickedRows = Number(rows.value);
    const pickedColumns = Number(columns.value);
    dialog.remove();
    if (chosen) onPick(pickedRows, pickedColumns, pickedAxis);
    else onDismiss();
  });
  dialog.showModal();
  rows.focus();
  rows.select();
}

/** `/iframe` pide lo que no debe obligar a recordar como sintaxis. */
function pickIframe(
  anchor: HTMLElement,
  onPick: (source: string) => void,
  onDismiss: () => void,
): void {
  const dialog = document.createElement('dialog');
  dialog.className = 'table-shape-dialog iframe-dialog';
  const form = document.createElement('form');
  form.method = 'dialog';

  const title = document.createElement('h2');
  title.textContent = 'Incrustar una página';
  const fields = document.createElement('div');
  fields.className = 'iframe-dialog-fields';

  const urlLabel = document.createElement('label');
  urlLabel.textContent = 'URL';
  const address = document.createElement('input');
  address.type = 'url';
  address.required = true;
  address.placeholder = 'https://…';
  urlLabel.append(address);

  const heightLabel = document.createElement('label');
  heightLabel.textContent = 'Alto en la página';
  const height = document.createElement('input');
  height.type = 'number';
  height.min = '120';
  height.max = '2000';
  height.step = '1';
  height.value = '720';
  height.required = true;
  height.inputMode = 'numeric';
  heightLabel.append(height);
  fields.append(urlLabel, heightLabel);

  const note = document.createElement('p');
  note.className = 'iframe-dialog-note';
  note.textContent = 'Sólo HTTPS y orígenes autorizados. En Presentación ocupará el alto disponible.';

  const actions = document.createElement('div');
  actions.className = 'dialog-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Cancelar';
  const create = document.createElement('button');
  create.type = 'submit';
  create.className = 'dialog-primary-action';
  create.textContent = 'Incrustar';
  actions.append(cancel, create);
  form.append(title, fields, note, actions);
  dialog.append(form);
  document.body.append(dialog);

  let source: string | null = null;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    source = iframeSource(address.value, Number(height.value));
    if (source === null) {
      address.setCustomValidity('Usa una dirección HTTPS y un alto entre 120 y 2000 px.');
      address.reportValidity();
      return;
    }
    dialog.close('create');
  });
  address.addEventListener('input', () => address.setCustomValidity(''));
  cancel.addEventListener('click', () => dialog.close('cancel'));
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    dialog.close('cancel');
  });
  dialog.addEventListener('close', () => {
    const written = source;
    dialog.remove();
    if (written !== null) onPick(written);
    else onDismiss();
  });
  dialog.showModal();
  address.focus();
}

/** `/incrustar` declara la fuente y comprueba su gobierno antes de escribirla. */
function pickEmbed(
  onPick: (source: string) => void,
  onAuthorise: () => void,
  onDismiss: () => void,
): void {
  const dialog = document.createElement('dialog');
  dialog.className = 'table-shape-dialog iframe-dialog embed-dialog';
  const form = document.createElement('form'); form.method = 'dialog';
  const heading = document.createElement('h2'); heading.textContent = 'Incrustar contenido externo';
  const fields = document.createElement('div'); fields.className = 'iframe-dialog-fields';
  const field = (label: string, input: HTMLInputElement): HTMLLabelElement => {
    const made = document.createElement('label'); made.textContent = label; made.append(input); return made;
  };
  const address = document.createElement('input');
  address.type = 'url'; address.required = true; address.placeholder = 'https://…';
  const title = document.createElement('input');
  title.type = 'text'; title.required = true; title.maxLength = 180; title.placeholder = 'Qué se verá al cargar';
  const height = document.createElement('input');
  height.type = 'number'; height.min = '120'; height.max = '2000'; height.step = '1';
  height.value = '720'; height.required = true; height.inputMode = 'numeric';
  fields.append(field('URL', address), field('Título', title), field('Alto en la página', height));

  const capabilities = document.createElement('fieldset'); capabilities.className = 'embed-capabilities';
  const legend = document.createElement('legend'); legend.textContent = 'Permisos excepcionales'; capabilities.append(legend);
  const checks = new Map<'fullscreen' | 'clipboard' | 'camera' | 'microphone', HTMLInputElement>();
  for (const [name, label] of [
    ['fullscreen', 'Pantalla completa'], ['clipboard', 'Portapapeles'],
    ['camera', 'Cámara'], ['microphone', 'Micrófono'],
  ] as const) {
    const input = document.createElement('input'); input.type = 'checkbox'; checks.set(name, input);
    const row = document.createElement('label'); row.append(input, ` ${label}`); capabilities.append(row);
  }
  const note = document.createElement('p'); note.className = 'iframe-dialog-note';
  note.textContent = 'No se contactará al servidor hasta que alguien pulse Mostrar.';
  const governance = document.createElement('p'); governance.className = 'iframe-dialog-note embed-origin-status';
  const actions = document.createElement('div'); actions.className = 'dialog-actions';
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancelar';
  const authorise = document.createElement('button'); authorise.type = 'button'; authorise.textContent = 'Autorizar servidor';
  const create = document.createElement('button'); create.type = 'submit';
  create.className = 'dialog-primary-action'; create.textContent = 'Incrustar';
  actions.append(cancel, authorise, create);
  form.append(heading, fields, capabilities, note, governance, actions); dialog.append(form); document.body.append(dialog);

  const hostOf = (): string | null => {
    try { const url = new URL(address.value.trim()); return url.protocol === 'https:' ? url.host : null; }
    catch { return null; }
  };
  const assess = (): void => {
    const host = hostOf(); const allowed = host !== null && embedHostAllowed(host, embedHosts);
    governance.textContent = host === null ? 'Escribe una dirección HTTPS.' :
      allowed ? `${host} está autorizado por el corpus.` : `${host} todavía no está autorizado.`;
    create.disabled = !allowed; authorise.hidden = host === null || allowed;
  };
  let source: string | null = null;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const host = hostOf(); if (host === null || !embedHostAllowed(host, embedHosts)) { assess(); return; }
    source = embedSource({
      address: address.value, title: title.value, height: Number(height.value),
      capabilities: [...checks.entries()].filter(([, input]) => input.checked).map(([name]) => name),
    });
    if (source === null) {
      address.setCustomValidity('Revisa la dirección, el título y el alto.'); address.reportValidity(); return;
    }
    dialog.close('create');
  });
  address.addEventListener('input', () => { address.setCustomValidity(''); assess(); });
  cancel.addEventListener('click', () => dialog.close('cancel'));
  authorise.addEventListener('click', () => dialog.close('authorise'));
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); dialog.close('cancel'); });
  dialog.addEventListener('close', () => {
    const answer = dialog.returnValue; const written = source; dialog.remove();
    if (written !== null) onPick(written); else if (answer === 'authorise') onAuthorise(); else onDismiss();
  });
  dialog.showModal(); assess(); address.focus();
}

/** Envía un cambio sin recargar. Devuelve si se aplicó. */
async function submitQuietly(change: Change): Promise<boolean> {
  let result;
  try {
    result = await api.submit(change);
  } catch {
    toast('sin conexión con el servidor');
    return false;
  }
  if (result.status === 'rejected') {
    toast(`rechazado: ${result.reason}`);
    return false;
  }
  return true;
}

/** Envía un cambio y rehace la página desde el grafo. */
async function submitAndReload(
  change: Change,
  callbacks: OutlinerCallbacks,
): Promise<boolean> {
  const applied = await submitQuietly(change);
  if (applied) callbacks.onReload(null, reloadOptionsFor(change));
  return applied;
}

function isEmbeddingsPage(properties: readonly { key: string; value: string }[]): boolean {
  return properties.some((property) =>
    property.key.trim().toLowerCase() === SPECIAL_KIND &&
    property.value.trim().toLowerCase() === 'embeddings');
}

function normalisedEmbedHost(value: string): string | null {
  try {
    const url = new URL(/^https?:\/\//i.test(value.trim()) ? value.trim() : `https://${value.trim()}`);
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return null;
    return url.hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** La página rectora deja de ser una promesa: edita los bloques que el servidor ya aplica. */
function renderEmbeddingsGovernance(page: PageView, callbacks: OutlinerCallbacks): {
  element: HTMLElement;
  declaring: Set<string>;
} {
  const element = document.createElement('div');
  const declaring = new Set<string>();
  // Dos permisos distintos en la misma página rectora: mostrar algo de un
  // servidor dentro de una página, y dejar que Vera vaya a buscarle datos.
  const section = (key: string, heading: string, explained: string, none: string, action: string): void => {
    const part = document.createElement('section');
    part.className = 'embeddings-governance';
    const title = document.createElement('h2'); title.textContent = heading;
    const note = document.createElement('p'); note.className = 'governing-note';
    note.textContent = explained;
    const list = document.createElement('ul'); list.className = 'embeddings-hosts';
    let count = 0;
    for (const block of page.blocks) {
      const host = page.blockProperties?.[block.stableId]
        ?.find((property) => property.key.trim().toLowerCase() === key)?.value.trim();
      if (host === undefined || host === '') continue;
      declaring.add(block.stableId);
      count += 1;
      const item = document.createElement('li');
      const address = document.createElement('code'); address.textContent = host;
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Retirar';
      remove.setAttribute('aria-label', `retirar ${host}`);
      remove.addEventListener('click', () => {
        remove.disabled = true;
        void submitQuietly({ kind: 'remove_block', block: block.stableId }).then((applied) => {
          if (applied) callbacks.onReload(null, { fromCorpus: true });
          else remove.disabled = false;
        });
      });
      item.append(address, remove); list.append(item);
    }
    if (count === 0) {
      const empty = document.createElement('li'); empty.className = 'settings-note';
      empty.textContent = none; list.append(empty);
    }
    const form = document.createElement('form'); form.className = 'embeddings-host-form';
    const input = document.createElement('input'); input.type = 'text'; input.placeholder = 'ejemplo.org';
    input.setAttribute('aria-label', `Servidor HTTPS: ${heading.toLowerCase()}`);
    const add = document.createElement('button'); add.type = 'submit'; add.textContent = action;
    const problem = document.createElement('span'); problem.className = 'settings-note';
    form.append(input, add, problem);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const host = normalisedEmbedHost(input.value);
      if (host === null) {
        problem.textContent = 'Escribe un servidor HTTPS sin ruta, puerto ni credenciales.';
        return;
      }
      add.disabled = true; problem.textContent = '';
      const block = `block:${crypto.randomUUID()}`;
      const position = Math.max(-1, ...page.blocks.filter((one) => one.parent === null).map((one) => one.position)) + 1;
      void submitQuietly({ kind: 'create_block', stableId: block, page: page.id, parent: null, position, content: host })
        .then((created) => created && submitQuietly({ kind: 'set_property', block, propertyKey: key, propertyValue: host }))
        .then((applied) => {
          if (applied) callbacks.onReload(null, { fromCorpus: true });
          else add.disabled = false;
        });
    });
    part.append(title, note, list, form);
    element.append(part);
  };
  section('servidor', 'Servidores autorizados', 'Sólo estos servidores HTTPS pueden ejecutar contenido remoto dentro de una página. La autorización viaja con la biblioteca; ninguna credencial se guarda aquí.', 'Ningún servidor autorizado.', 'Autorizar servidor');
  section(
    'fuente de datos', 'Fuentes de datos',
    'Sólo de estos servidores HTTPS puede Vera traer datos para un proceso, y sólo cuando alguien lo ejecuta. Es un permiso aparte del anterior: mostrar un servidor dentro de una página no lo autoriza como fuente.',
    'Ninguna fuente de datos autorizada.', 'Autorizar fuente',
  );
  return { element, declaring };
}

/**
 * Cambia la madurez sin partir la identidad de la obra.
 *
 * El tipo permanece `argumento`. La escala y su estado terminal viven en
 * `madurez argumental`, declarada por el Gobierno; reabrir cambia sólo esa
 * propiedad y conserva la identidad ontológica de la obra.
 */
async function submitArgumentMaturity(
  page: PageView,
  template: ObjectDeclared,
  maturity: ArgumentMaturity | null,
  callbacks: OutlinerCallbacks,
): Promise<boolean> {
  const entries: Parameters<typeof api.submitCanonicalBatch>[0] =
    compositionStageChanges(page.id, page.properties, template, maturity)
      .map((change) => ({ change }));
  let result;
  try {
    result = await api.submitCanonicalBatch(entries);
  } catch {
    toast('sin conexión con el servidor');
    return false;
  }
  if (result.status === 'rejected') {
    toast(`rechazado: ${result.reason}`);
    return false;
  }
  callbacks.onReload(null);
  return true;
}

/**
 * Pregunta un título, crea la página y la abre.
 *
 * Nace privada y sin bloques: `createPage` es el acto, y el primer bloque lo
 * escribe quien la abra. Ponerle contenido de plantilla sería inventar texto que
 * nadie escribió, y en un corpus con procedencia eso no es inocuo.
 */
async function askForNewPage(callbacks: OutlinerCallbacks): Promise<void> {
  const title = window.prompt('Título de la página nueva');
  if (title === null || title.trim() === '') return;

  let result;
  try {
    result = await createPage(title.trim());
  } catch {
    toast('no se pudo crear: sin conexión con el servidor');
    return;
  }

  if (result.status === 'rejected') {
    // El dominio exige título único dentro del grafo, y lo dice él.
    toast(`rechazado: ${result.reason}`);
    return;
  }
  // La página ya existe en el corpus; el índice retenido de este aparato debe
  // saberlo antes de navegar. De otro modo, volver al enlace que la nombraba
  // intentaría crearla por segunda vez hasta que terminara el refresco de fondo.
  callbacks.onPageKnown?.({ id: result.subjectId, title: title.trim() });
  // Una página recién creada desde el buscador de la barra: se llegó a por
  // ella, no siguiendo nada de lo que se estaba leyendo.
  callbacks.onOpen(result.subjectId, 'searched');
}


/**
 * Vaciar una pagina y despues quitarla.
 *
 * El dominio solo borra una pagina vacia, y solo borra un bloque que no tenga
 * hijos —`rule ApplyRemovePage` y la validacion de `remove_block`—. El cliente
 * compone por eso una secuencia: las hojas primero, subiendo, y al final la
 * pagina. Cada paso conserva su propio numero de secuencia, pero el servidor
 * confirma el lote entero o ninguno: una desconexion no deja media pagina.
 */
async function deletePage(
  page: PageView,
  callbacks: OutlinerCallbacks,
): Promise<void> {
  const cuantos = page.blocks.filter((b) => b.content.trim() !== '').length;
  const dentro =
    cuantos === 0 ? '' : cuantos === 1 ? ' y el bloque que tiene escrito' : ` y sus ${cuantos} bloques escritos`;

  /*
   * Un recorrido se avisa distinto, y no por cortesía.
   *
   * Sus bloques *son* sus paradas —cada uno nombra una página—, así que decir «y
   * sus ocho bloques escritos» se lee como «y sus ocho paradas». No es lo que pasa
   * y no puede pasar: una parada es una página del corpus, y borrar un bloque que
   * la nombra no toca a la página nombrada más de lo que la tocaría borrar
   * cualquier otra frase que la mencione. Lo que se pierde es el argumento —el
   * orden y las conectivas—, que es bastante, y conviene que sea eso lo que se
   * está decidiendo perder.
   */
  const paradas = page.trail?.route.length ?? 0;
  const aviso =
    page.trail != null && paradas > 0
      ? `Se va a eliminar el recorrido «${page.title}»: su orden y lo que dice entre una parada y la siguiente.\n\n` +
        `Sus ${paradas} ${paradas === 1 ? 'parada' : 'paradas'} no se tocan: son páginas del corpus y siguen donde están.\n\n` +
        'No se puede deshacer.'
      : `Se va a eliminar «${page.title}»${dentro}. No se puede deshacer.`;
  if (!await veraConfirm(aviso, true)) return;

  const plan = pageRemovalPlan(page);
  if (plan.status === 'stale') {
    toast('la página cambió mientras estaba abierta; vuelve a cargarla antes de eliminar');
    return;
  }
  try {
    const result = await api.submitCanonicalBatch(
      plan.changes.map((change) => ({ change })),
      undefined,
      plan.ifRevisions,
    );
    if (result.status === 'rejected') {
      toast(`rechazado: ${result.reason}`);
      return;
    }
  } catch {
    toast('sin conexión con el servidor; no se eliminó nada');
    return;
  }

  toast(`eliminada: ${page.title}`);
  if (callbacks.onDeleted !== undefined) await callbacks.onDeleted({ id: page.id, title: page.title });
  else callbacks.onNavigate(today());
}

/** El Markdown de la página, pedido al servidor para que sea el mismo que git recibiría. */
async function pageMarkdown(page: string): Promise<string | null> {
  try {
    const response = await fetch(`/pages/${encodeURIComponent(page)}/markdown`);
    if (!response.ok) throw new Error(String(response.status));
    return await response.text();
  } catch {
    toast('no se pudo traer el Markdown de la página');
    return null;
  }
}

/** Lo que procesar devolvió. Proposiciones, ninguna decisión. */
interface PageReading {
  links: {
    url: string;
    title: string | null;
    kind: string | null;
    unreachable: string | null;
    /** El bloque que lleva esta dirección, para poder arreglarla donde está. */
    block: string | null;
    /** Y lo que ese bloque dice ahora, que es sobre lo que se propone el cambio. */
    content: string | null;
  }[];
  types: string[];
  /** Cómo llama este corpus a lo que se propone. */
  names?: { kind: string; topic: string };
  /** Cada concepto, y si el corpus ya lo tiene como página. */
  concepts: { value: string; page: string | null; backlinks: number }[];
  /** Páginas que esta página nombra y no enlaza. */
  mentions: {
    title: string;
    page: string;
    block: string;
    content: string;
    next: string;
    written: string;
    backlinks: number;
  }[];
  /** Una jerarquía latente propuesta por el modelo, nunca aplicada sola. */
  hierarchy?: { changes: Change[]; explanation: string };
  notDone: string[];
}

/**
 * Un cambio propuesto, con su decisión.
 *
 * Nace aprobado. La decisión que Vera protege es la de *aplicar* —que es un acto
 * aparte, explícito y con su propio botón— y no la de cada renglón: obligar a
 * marcar veinte casillas para aceptar veinte títulos de enlace que ya se están
 * leyendo convierte en trabajo lo que era una revisión. Lo que hace falta es
 * poder decir que no a los que sobren, y eso es «ignorar».
 */
interface Suggestion {
  /** Qué se lee en el renglón. */
  what: string;
  /** El detalle, en gris: de dónde sale o en qué se convierte. */
  detail: string;
  /*
   * Lo que hay que escribir para que el renglón ocurra.
   *
   * Casi siempre es una operación, pero no siempre: «borrar los doce bloques
   * vacíos» son doce, y partirlo en doce renglones convertiría en trabajo lo
   * que es una sola decisión. Lo que se decide es el renglón; cuántas
   * operaciones hagan falta es del código.
   */
  changes: Change[];
  approved: boolean;
}

/*
 * Las claves con que se guarda lo que el bibliotecario propone no están aquí:
 * las dice el corpus y viajan con el resultado del procesamiento.
 *
 * Escribirlas en el cliente convertía en decisión de Vera algo que es de quien
 * escribe: quien lleve su corpus en otra lengua no tiene por qué recibir
 * sugerencias que le escriban `type` en sus páginas.
 */
const DEFAULT_NAMES = { kind: 'tipo', topic: 'concepto' };
/**
 * Procesa la página, cuenta lo que va haciendo, y propone cambios.
 *
 * @invariant ProcessingProposesAndNothingMore: nada se escribe aquí. Lo que
 * aparece son proposiciones, y hasta que alguien pulsa «aplicar» la página está
 * exactamente como estaba. Cerrar el panel la deja igual.
 */
/*
 * Los defectos de forma, dichos en palabras.
 *
 * El dominio los nombra en inglés y con guiones bajos porque son un enum; aquí
 * se dicen como se leen. Y se dicen como observaciones —«párrafos largos sin
 * partir»— y no como órdenes —«partir los párrafos»—, que es la diferencia entre
 * describir una página y decidir por quien la escribió.
 */
const DEFECTS: Record<string, string> = {
  empty_block: 'bloques vacíos',
  monolithic_paragraph: 'párrafos largos sin partir',
  implicit_heading: 'bloques que se comportan como título sin serlo',
  flat_list: 'listas sin ninguna profundidad',
  inconsistent_hierarchy: 'encabezados colgando de otro más hondo',
  mixed_units: 'bloques con más de una unidad dentro',
};

/** Cuántos de cada clase, en el orden en que aparecieron. */
function countBy(seen: { defect: string }[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const one of seen) counts.set(one.defect, (counts.get(one.defect) ?? 0) + 1);
  return [...counts];
}

async function processPage(
  page: { id: string; title: string; properties?: { key: string; value: string }[] },
  notify: (message: string) => void,
  callbacks?: OutlinerCallbacks,
  selectedModel?: string,
): Promise<void> {
  const panel = document.querySelector<HTMLElement>('#tokens');
  if (panel === null) return;
  panel.hidden = false;
  panel.innerHTML = '';

  const head = document.createElement('header');
  head.className = 'settings-head';
  const title = document.createElement('h2');
  title.textContent = `Procesando «${page.title}»`;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'settings-close';
  close.setAttribute('aria-label', 'Cerrar');
  close.title = 'Cerrar';
  close.innerHTML = icon('x');
  const shut = (): void => {
    panel.hidden = true;
    panel.innerHTML = '';
  };
  close.addEventListener('click', shut);
  head.append(title, close);
  panel.append(head);

  const body = document.createElement('div');
  body.className = 'settings-body';
  panel.append(body);

  /**
   * El título no puede seguir diciendo «Procesando» después del último evento.
   *
   * El registro conserva el detalle, pero su último renglón queda fácilmente
   * fuera de vista cuando debajo aparecen sugerencias. La cabecera es el lugar
   * estable del gesto: cambia de estado y el aviso permite enterarse aunque se
   * esté mirando otra parte de la página.
   */
  const conclude = (message: string, announcement = message): void => {
    title.textContent = message;
    notify(announcement);
  };

  /*
   * Elegir con qué leer antes de empezar.
   *
   * La lista viene del servidor: el navegador no conoce rutas de pesos ni
   * secretos. «Sólo estructura» conserva la mitad determinista del proceso y
   * hace explícito que no se enviará el texto a ningún modelo.
   */
  if (selectedModel === undefined) {
    const group = document.createElement('div');
    group.className = 'processing-model-choice';
    const label = document.createElement('label');
    label.textContent = 'Modelo para comprender y conectar';
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Modelo para procesar la página');
    const structural = document.createElement('option');
    structural.value = 'none';
    structural.textContent = 'Sólo estructura · nada sale de Vera';
    select.append(structural);
    try {
      const response = await fetch('/processing/models');
      const catalog = await response.json() as {
        models?: { id: string; name: string; provider: 'local' | 'openai' | 'gemini' | 'codex'; location: string }[];
      };
      for (const model of catalog.models ?? []) {
        const option = document.createElement('option');
        option.value = model.id;
        option.textContent = model.provider === 'local'
          ? `${model.name} · en este equipo`
          : `${model.name} · OpenAI · envía contenido fuera`;
        select.append(option);
      }
      if (select.options.length > 1) select.selectedIndex = 1;
    } catch {
      const note = document.createElement('p');
      note.className = 'settings-note';
      note.textContent = 'No se pudo consultar los modelos; todavía se puede revisar la estructura.';
      body.append(note);
    }
    const start = document.createElement('button');
    start.type = 'button';
    start.className = 'processing-model-start';
    start.textContent = 'Procesar página completa';
    start.addEventListener('click', () => void processPage(page, notify, callbacks, select.value));
    group.append(label, select, start);
    body.append(group);
    return;
  }

  /*
   * La bitácora de lo que está pasando.
   *
   * Se escribe según ocurre y se queda cuando termina. Lo que cuenta no es que
   * algo avanza —para eso basta una animación, y una animación miente cuando el
   * proceso se cuelga— sino qué está haciendo: qué dirección consulta ahora,
   * cuál no contestó, si el modelo local está. Cuando algo sale mal, esta lista
   * es la única explicación que va a haber.
   */
  const log = document.createElement('ol');
  log.className = 'process-log';
  body.append(log);

  /*
   * Y debajo del registro, qué se está esperando.
   *
   * Lo hecho se acumula encima y lo que falta está en un solo sitio. Lleva su
   * cuenta de segundos, que es lo que faltaba: un paso que lleva doce segundos
   * se veía igual que uno que lleva doscientos milisegundos, y el silencio entre
   * dos líneas no se distinguía de un proceso muerto. Ver waiting.ts.
   */
  const pending = pendingLine(log);
  pending.say('pidiendo al servidor que la procese', 'process:start');
  /** Si el proceso se cortó a mitad, para no recordar un fallo como una duración. */
  let broke = false;

  const step = (text: string, kind: 'doing' | 'ok' | 'bad' | 'note' = 'doing'): HTMLElement => {
    const line = document.createElement('li');
    line.className = `process-step ${kind}`;
    line.textContent = text;
    // Por encima de la línea de espera, que es siempre la última.
    log.insertBefore(line, pending.element);
    line.scrollIntoView({ block: 'nearest' });
    return line;
  };

  let reading: PageReading | null = null;
  let incomplete = false;

  try {
    const query = new URLSearchParams({ model: selectedModel });
    const answer = await fetch(`/pages/${encodeURIComponent(page.id)}/process?${query}`, { method: 'POST' });
    if (!answer.ok || answer.body === null) {
      step('no se pudo procesar la página', 'bad');
      conclude(`No se pudo procesar «${page.title}»`);
      return;
    }

    // NDJSON: una línea por hecho. Se lee según llega, que es lo que permite
    // contarlo mientras pasa en vez de al final.
    const decoder = new TextDecoder();
    const stream = answer.body.getReader();
    let rest = '';

    for (;;) {
      const { value, done } = await stream.read();
      if (done) break;
      rest += decoder.decode(value, { stream: true });
      const lines = rest.split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim() === '') continue;
        const event = JSON.parse(line) as Record<string, unknown>;
        switch (event['step']) {
          case 'model_selected': {
            const model = event['model'];
            const provider = event['provider'];
            step(
              model === null
                ? 'sin modelo: sólo estructura y coincidencias verificables'
                : `modelo: ${String(model)}${provider === 'local' ? ' · en este equipo' : ` · contenido enviado a ${provider === 'gemini' ? 'Google Gemini' : 'OpenAI'}`}`,
              'note',
            );
            break;
          }
          case 'reading':
            step(`leídos ${String(event['blocks'])} bloques · ${String(event['chars'])} caracteres`, 'ok');
            pending.say('mirando la forma de la página');
            break;
          /*
           * La forma de la página, leída contando y sin modelo.
           *
           * @guarantee WhatWasFoundIsNotYetAProposal: esto se enseña como lo que
           * es —una descripción— y no como algo que aplicar. No lleva botón, no
           * viene preseleccionado y no promete un arreglo, porque qué hacer con
           * un párrafo monolítico es una decisión que Herbert dejó abierta a
           * propósito y enseñarla como sugerencia la tomaría por él.
           */
          case 'structure': {
            step(`forma: ${String(event['summary'])}`, 'ok');
            pending.say('el servidor sigue trabajando');
            const seen = (event['observations'] ?? []) as { defect: string; evidence: string }[];
            for (const [defect, count] of countBy(seen)) {
              step(`${count} × ${DEFECTS[defect] ?? defect}`, 'note');
            }
            break;
          }
          /*
           * La puesta en forma, que ocurre sin preguntar.
           *
           * Es lo único que procesar cambia por su cuenta: partir párrafos
           * largos, marcar títulos implícitos, enderezar jerarquías torcidas,
           * separar unidades pegadas y borrar los huecos. Ninguna añade ni quita
           * sentido —el texto no se reescribe: se corta, se prefija un `#` y se
           * cambia de sitio—, y por eso no hay nada que decidir.
           *
           * Se aplica aquí, operación por operación y contra POST /operations,
           * porque ésa es la única entrada de escritura de VERA: cada paso queda
           * en el log con su autoría y su secuencia, como cualquier edición
           * hecha a mano. Sin botón de deshacer y sin capa de inversas: lo que
           * quedó mal se corrige escribiendo, como todo lo demás.
           *
           * En orden y parándose al primer rechazo: las posiciones de cada paso
           * cuentan con que el anterior entró.
           */
          case 'plan': {
            const changes = (event['changes'] ?? []) as Change[];
            const did = (event['did'] ?? []) as string[];
            if (changes.length === 0) {
              step('la forma ya estaba bien; no se tocó nada', 'note');
              break;
            }
            let escritas = 0;
            for (const change of changes) {
              const result = await api.submit(change);
              if (result.status === 'rejected') {
                step(`la puesta en forma se detuvo: ${result.reason}`, 'bad');
                break;
              }
              escritas += 1;
            }
            if (escritas === changes.length) {
              for (const line of did) step(line, 'ok');
            } else {
              step(`puesta en forma a medias: ${escritas} de ${changes.length} operaciones`, 'bad');
            }
            if (escritas > 0) callbacks?.onReload(null);
            pending.say('el servidor sigue trabajando');
            break;
          }
          /*
           * La lectura de sentido, que va por partes.
           *
           * @invariant ReadingInPartsIsSaidInParts: una página larga se lee en
           * varias veces porque el modelo no la aguanta entera, y eso tarda. Que
           * se vea por cuál parte va y de qué sección es la diferencia entre
           * tardar y parecer colgado.
           */
          case 'model': {
            const of = Number(event['of'] ?? 1);
            const which = Number(event['pass'] ?? 1);
            const section = String(event['section'] ?? '');
            const part =
              of > 1 ? ` · parte ${which} de ${of}${section === '' ? '' : ` · «${section}»`}` : '';
            if (event['state'] === 'structuring') {
              pending.say('preguntando cómo se relacionan los bloques planos', 'process:model');
            } else if (event['state'] === 'structure_failed') {
              incomplete = true;
              step(String(event['why']), 'bad');
              pending.say('el servidor sigue trabajando', null, 'failed');
            } else if (event['state'] === 'structured') {
              const moves = Number(event['moves'] ?? 0);
              step(
                moves === 0 ? 'no encontró una jerarquía clara' : `propuso tabular ${moves} bloques`,
                moves === 0 ? 'note' : 'ok',
              );
              pending.say('el servidor sigue trabajando');
            } else if (event['state'] === 'asking') {
              /*
               * La espera larga del proceso, y la única de la que se sabe de
               * antemano que va a serlo.
               *
               * Se recuerda con una clave que no incluye la parte —«parte 2 de
               * 3» es la misma espera que «parte 1 de 3»— para que las medidas
               * de todas las llamadas al modelo promedien juntas.
               */
              pending.say(`preguntando al modelo local qué es y de qué trata${part}`, 'process:model');
            } else if (event['state'] === 'failed') {
              incomplete = true;
              step(String(event['why']), 'bad');
              pending.say('el servidor sigue trabajando', null, 'failed');
            } else {
              /*
               * Lo que tardó se queda en el registro.
               *
               * La línea de espera se va con el proceso, y sin esto el registro
               * terminado no decía nada de lo que costó: «el modelo contestó»
               * se lee igual si tardó medio segundo o cuarenta. Ver el comentario
               * del registro: cuando algo sale mal, esta lista es la única
               * explicación que va a haber.
               */
              const took = pending.elapsed();
              step(`el modelo contestó${took > 1500 ? ` · ${saySeconds(took)}` : ''}`, 'ok');
              pending.say('buscando qué páginas nombra sin enlazar');
            }
            break;
          }
          case 'mentions': {
            const found = Number(event['found'] ?? 0);
            const titles = (event['titles'] ?? []) as string[];
            step(
              found === 0
                ? 'no nombra ninguna página del corpus sin enlazar'
                : `nombra sin enlazar: ${titles.join(' · ')}`,
              found === 0 ? 'note' : 'ok',
            );
            pending.say('el servidor sigue trabajando');
            break;
          }
          case 'link': {
            const url = String(event['url']);
            const where = `${String(event['done'])}/${String(event['total'])}`;
            if (event['unreachable'] !== null) step(`${where} · no contestó · ${url}`, 'bad');
            else step(`${where} · ${String(event['title'] ?? event['kind'] ?? 'sin título')} · ${url}`, 'ok');
            // Cada enlace es una petición a un servidor de fuera, y algunos
            // tardan lo suyo. Sin esto, entre un enlace y el siguiente no había
            // nada que dijera que se seguía esperando a alguien.
            if (Number(event['done']) < Number(event['total'])) {
              pending.say(
                `consultando enlaces · ${String(event['done'])} de ${String(event['total'])}`,
                'process:link',
              );
            } else {
              pending.say('el servidor sigue trabajando');
            }
            break;
          }
          case 'done':
            reading = event as unknown as PageReading;
            if (reading.notDone.length > 0) incomplete = true;
            step(incomplete ? 'procesamiento finalizado con pendientes' : 'terminado', incomplete ? 'note' : 'ok');
            conclude(
              incomplete
                ? `Procesamiento finalizado con pendientes · «${page.title}»`
                : `Procesamiento terminado · «${page.title}»`,
            );
            break;
          default:
            break;
        }
      }
    }
  } catch {
    step('se perdió la conexión con el servidor a mitad', 'bad');
    conclude(`Procesamiento interrumpido · «${page.title}»`);
    broke = true;
    return;
  } finally {
    // Una línea de espera que sobrevive al proceso es la peor forma de mentir:
    // parece que sigue habiendo algo.
    //
    // Y lo que se cortó a mitad no se anota como medida: si perder la conexión
    // al segundo tres contara, unas cuantas caídas convencerían a Vera de que el
    // modelo local contesta en tres segundos, y se lo prometería a quien mire.
    pending.close(broke ? 'failed' : 'succeeded');
  }

  if (reading === null) {
    step('el servidor no llegó a decir qué encontró', 'bad');
    conclude(`Procesamiento incompleto · «${page.title}»`);
    return;
  }

  for (const line of reading.notDone) step(line, 'bad');

  /*
   * De la lectura a las proposiciones.
   *
   * No se propone lo que la página ya dice: repetir una propiedad que ya está
   * no es un cambio, y ofrecerlo obligaría a descartarlo una vez por proceso.
   */
  const names = reading.names ?? DEFAULT_NAMES;
  const already = new Set((page.properties ?? []).map((p) => `${p.key}=${p.value}`));
  const suggestions: Suggestion[] = [];

  for (const value of reading.types) {
    if (already.has(`${names.kind}=${value}`)) continue;
    suggestions.push({
      what: `qué es: ${value}`,
      detail: `${names.kind}:: ${value}`,
      changes: [
        { kind: 'set_property', page: page.id, propertyKey: names.kind, propertyValue: value },
      ],
      approved: true,
    });
  }

  /*
   * De qué trata, dicho de forma que una a la página con el corpus.
   *
   * Un concepto que ya es una página del grafo no es lo mismo que uno nuevo: el
   * primero mete esta página en un vecindario que ya existe —y por eso el
   * renglón dice cuántas páginas lo enlazan ya—, el segundo abre un nombre que
   * hasta ahora no estaba. Aceptar los dos es legítimo; confundirlos es lo que
   * hace que un corpus tenga «diseño», «Diseño» y «diseños» y ninguno de los
   * tres reúna lo que el otro tiene.
   */
  for (const concept of reading.concepts) {
    if (already.has(`${names.topic}=${concept.value}`)) continue;
    suggestions.push({
      what: `de qué trata: ${concept.value}`,
      detail:
        concept.page === null
          ? `${names.topic}:: ${concept.value} · nuevo en el corpus`
          : `${names.topic}:: ${concept.value} · ya es página${
              concept.backlinks > 0 ? `, con ${concept.backlinks} enlaces` : ''
            }`,
      changes: [
        {
          kind: 'set_property',
          page: page.id,
          propertyKey: names.topic,
          propertyValue: concept.value,
        },
      ],
      approved: true,
    });
  }

  /*
   * Lo que la página nombra y el corpus ya tiene, propuesto como enlace.
   *
   * Es lo que la vuelve encontrable desde el otro lado: una página que dice
   * «Ciudad Abierta» sin enlazarla no aparece entre los enlaces entrantes de
   * Ciudad Abierta, y quien recorra el corpus desde allí no llegará nunca. La
   * dirección del texto no se toca: se envuelve la palabra tal como está escrita
   * —el grafo resuelve el enlace sin distinguir mayúsculas ni tildes—, que es la
   * misma promesa que con los enlaces externos.
   */
  // Un bloque con un cambio propuesto ya no admite otro: los dos se proponen
  // como el texto entero que el bloque tendría, y aceptar los dos deja el
  // segundo. La mención que se cae vuelve a proponerse la próxima vez.
  const tocados = new Set(
    suggestions
      .flatMap((one) => one.changes)
      .map((one) => (one.kind === 'edit_block' ? one.block : null))
      .filter((one): one is string => one !== null),
  );

  for (const mention of reading.mentions ?? []) {
    if (tocados.has(mention.block)) continue;
    tocados.add(mention.block);
    suggestions.push({
      what: `enlazar con «${mention.title}»`,
      detail:
        mention.backlinks > 0
          ? `dice «${mention.written}» · ${mention.backlinks} páginas ya la enlazan`
          : `dice «${mention.written}»`,
      changes: [{ kind: 'edit_block', block: mention.block, content: mention.next }],
      approved: true,
    });
  }

  if ((reading.hierarchy?.changes.length ?? 0) > 0) {
    suggestions.push({
      what: `estructurar ${reading.hierarchy?.changes.length ?? 0} bloques`,
      detail: reading.hierarchy?.explanation ?? '',
      changes: reading.hierarchy?.changes ?? [],
      approved: true,
    });
  }

  // Una dirección desnuda pasa a llevar su título. La dirección no se toca:
  // @guarantee ALinkResolvedKeepsItsAddress — se envuelve, no se sustituye.
  for (const link of reading.links) {
    if (link.title === null || link.block === null || link.content === null) continue;
    // Ya tiene título: envolver otra vez lo rompería.
    if (link.content.includes(`](${link.url})`)) continue;
    const next = link.content.split(link.url).join(`[${link.title}](${link.url})`);
    if (next === link.content) continue;
    suggestions.push({
      what: `titular el enlace: ${link.title}`,
      detail: link.url,
      changes: [{ kind: 'edit_block', block: link.block, content: next }],
      approved: true,
    });
  }

  if (suggestions.length === 0) {
    const none = document.createElement('p');
    none.className = 'settings-note';
    none.textContent = 'Nada que proponer: lo que se leyó ya está en la página.';
    body.append(none);
    return;
  }

  const heading = document.createElement('h3');
  heading.className = 'settings-group';
  heading.textContent = `Sugerencias (${suggestions.length})`;
  body.append(heading);

  const list = document.createElement('div');
  list.className = 'suggestions';
  body.append(list);

  /** Las que siguen a la vista, sin decidir. */
  const abiertas = new Set<Suggestion>();

  /*
   * Lo que la página ya dice, para no pisarlo y para poder sumar.
   *
   * `set_property` guarda un valor por clave, así que escribir un tipo nuevo sin
   * mirar lo que había borraría los anteriores. Se lleva aquí el estado y se
   * actualiza a cada escritura: así aplicar de una en una acumula igual que
   * aplicar todas de golpe, que es lo que alguien espera al pulsar dos vistos
   * seguidos.
   */
  const held = new Map<string, string[]>();
  for (const property of page.properties ?? []) {
    held.set(
      property.key,
      property.value.split(',').map((v) => v.trim()).filter((v) => v !== ''),
    );
  }

  /** Escribe un grupo de sugerencias. Devuelve si todo lo pedido se escribió. */
  const escribir = async (chosen: Suggestion[]): Promise<boolean> => {
    const byKey = new Map<string, string[]>();
    const others: { suggestion: Suggestion; change: Change }[] = [];
    for (const suggestion of chosen) {
      for (const change of suggestion.changes) {
        if (change.kind !== 'set_property') {
          others.push({ suggestion, change });
          continue;
        }
        const key = change.propertyKey;
        const values = byKey.get(key) ?? [...(held.get(key) ?? [])];
        if (!values.includes(change.propertyValue)) values.push(change.propertyValue);
        byKey.set(key, values);
      }
    }

    let entero = true;

    for (const [key, values] of byKey) {
      const result = await api.submit({
        kind: 'set_property',
        page: page.id,
        propertyKey: key,
        propertyValue: values.join(', '),
      });
      if (result.status === 'rejected') {
        step(`rechazado: ${result.reason} · ${key}`, 'bad');
        entero = false;
        continue;
      }
      held.set(key, values);
      step(`${key}:: ${values.join(', ')}`, 'ok');
    }

    const dicho = new Set<Suggestion>();
    for (const { suggestion, change } of others) {
      const result = await api.submit(change);
      if (result.status === 'rejected') {
        step(`rechazado: ${result.reason} · ${suggestion.what}`, 'bad');
        entero = false;
        continue;
      }
      // Un renglón se cuenta una vez aunque hayan hecho falta doce operaciones.
      if (!dicho.has(suggestion)) {
        dicho.add(suggestion);
        step(suggestion.what, 'ok');
      }
    }

    return entero;
  };

  /*
   * Las escrituras van en fila de a una.
   *
   * Una propiedad guarda un valor por clave, así que aceptar un tipo es leer lo
   * que la página ya tiene, añadir el nuevo y escribir la lista entera. Dos de
   * esas a la vez leen las dos lo mismo, y la que llega segunda escribe una
   * lista donde la primera no está: se acepta una sugerencia, se ve aplicada, y
   * al recargar no está. Aceptar tres seguidas —que es lo natural cuando las
   * sugerencias son tres— dejaba sólo la última.
   *
   * No hace falta un modo distinto ni juntarlo todo para el final: hace falta
   * que la segunda escritura empiece cuando la primera ya terminó, que es lo que
   * hace esta fila. Cada acepta se aplica en el acto, y ninguna pisa a otra.
   */
  let cola: Promise<unknown> = Promise.resolve();
  const write = (chosen: Suggestion[]): Promise<boolean> => {
    const turno = cola.then(() => escribir(chosen));
    // La fila no puede romperse por un fallo: si una escritura revienta, la
    // siguiente tiene que poder correr igual.
    cola = turno.catch(() => undefined);
    return turno;
  };

  for (const suggestion of suggestions) {
    const row = document.createElement('div');
    row.className = 'suggestion';

    const text = document.createElement('div');
    text.className = 'suggestion-text';
    const what = document.createElement('span');
    what.className = 'suggestion-what';
    what.textContent = suggestion.what;
    const detail = document.createElement('span');
    detail.className = 'suggestion-detail';
    detail.textContent = suggestion.detail;
    text.append(what, detail);

    /*
     * Dos botones y no un interruptor.
     *
     * Aceptar y descartar son dos gestos distintos, no dos estados de uno: con
     * un interruptor hay que leer qué dice ahora para saber qué va a hacer, y
     * eso es una pregunta de más por cada renglón. Con la cruz y el visto se
     * pulsa lo que se quiere hacer.
     *
     * Los dos hacen desaparecer la fila, y por la misma razón: una vez decidido
     * ya no es una sugerencia. Lo aplicado está en la página, que es donde se
     * lee; lo descartado no está en ninguna parte, que es lo que se pidió.
     */
    const decide = document.createElement('div');
    decide.className = 'suggestion-decide';

    const drop = document.createElement('button');
    drop.type = 'button';
    drop.className = 'suggestion-no';
    drop.innerHTML = icon('x');
    drop.setAttribute('aria-label', `Descartar: ${suggestion.what}`);
    drop.title = 'Descartar';
    drop.addEventListener('click', () => {
      suggestion.approved = false;
      row.remove();
      abiertas.delete(suggestion);
      count();
    });

    const take = document.createElement('button');
    take.type = 'button';
    take.className = 'suggestion-yes';
    take.innerHTML = icon('check');
    take.setAttribute('aria-label', `Aplicar: ${suggestion.what}`);
    take.title = 'Aplicar';
    take.addEventListener('click', () => {
      void (async () => {
        take.disabled = true;
        drop.disabled = true;
        // Sale de las abiertas al pulsar y no al escribirse: mientras espera su
        // turno en la fila ya está decidida, y «aplicar los que quedan» no puede
        // volver a incluirla.
        abiertas.delete(suggestion);
        escribiendo += 1;
        count();
        const ok = await write([suggestion]);
        escribiendo -= 1;
        if (!ok) {
          take.disabled = false;
          drop.disabled = false;
          abiertas.add(suggestion);
          count();
          return;
        }
        row.remove();
        count();
        callbacks?.onReload(null);
      })();
    });

    decide.append(drop, take);
    row.append(text, decide);
    list.append(row);
    abiertas.add(suggestion);
  }

  /*
   * Aplicar y cancelar, a la izquierda y como texto.
   *
   * No son botones porque no compiten: aplicar es la consecuencia de lo que
   * acaba de decidirse renglón a renglón, y dibujarlo como un botón grande lo
   * convertiría en la acción principal de un panel cuya acción principal es
   * leer. A la izquierda porque es donde termina la lectura de cada renglón.
   */
  const foot = document.createElement('div');
  foot.className = 'suggestions-foot';

  const apply = document.createElement('button');
  apply.type = 'button';
  apply.className = 'suggestion-apply';

  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'suggestion-cancel';
  cancel.textContent = 'cancelar';
  cancel.addEventListener('click', shut);

  foot.append(apply, cancel);

  /** Cuántas escrituras hay en curso o esperando su turno en la fila. */
  let escribiendo = 0;

  const count = (): void => {
    const n = abiertas.size;
    apply.textContent = n === 1 ? 'aplicar' : `aplicar los ${n}`;
    apply.disabled = n === 0;
    // Sin nada que decidir, el panel deja de ser un panel de sugerencias. Pero
    // sólo cuando además no queda ninguna escribiéndose: si la última falla hay
    // que poder verla volver, y no se ve volver a una lista que ya se retiró.
    if (n === 0 && escribiendo === 0) {
      heading.remove();
      list.remove();
      foot.remove();
    }
  };

  apply.addEventListener('click', () => {
    void (async () => {
      apply.disabled = true;
      cancel.disabled = true;
      const chosen = [...abiertas];
      step(`aplicando ${chosen.length} sugerencias…`);

      const entero = await write(chosen);
      for (const suggestion of chosen) abiertas.delete(suggestion);

      // Aplicado deja de ser sugerencia: la lista se retira entera, y lo que se
      // escribió está ya en la página, que es donde se lee.
      list.remove();
      heading.remove();
      foot.remove();
      step(entero ? 'aplicadas todas' : 'algunas no se pudieron aplicar', entero ? 'ok' : 'bad');
      notify(`procesada «${page.title}»`);
      callbacks?.onReload(null);
    })();
  });

  body.append(foot);
  count();
}

async function copyPageMarkdown(page: string): Promise<void> {
  const text = await pageMarkdown(page);
  if (text === null) return;
  try {
    await navigator.clipboard.writeText(text);
    toast(`copiado: ${text.length} caracteres`);
  } catch {
    toast('no se pudo copiar; el portapapeles exige contexto seguro');
  }
}

async function downloadPage(page: { id: string; title: string }): Promise<void> {
  const text = await pageMarkdown(page.id);
  if (text === null) return;

  // El nombre del archivo lleva el título, no el identificador: lo exportado se
  // abre fuera de Vera y ahí `page:31015` no le dice nada a nadie. Los caracteres
  // que un sistema de archivos no admite se sustituyen, como hace Logseq.
  const name = `${page.title.replace(/[/\\?%*:|"<>]/g, '_').trim() || page.id}.md`;
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
  toast(`exportado ${name}`);
}

/**
 * Trae el PDF que compuso el servidor y lo deja descargado.
 *
 * No se imprime desde aquí. Imprimir dejaba el resultado en manos de quien lo
 * pidiera —márgenes del sistema, encabezados con la fecha y la dirección, el
 * tamaño de papel de la impresora que hubiera— y un PDF que se guarda no puede
 * depender de eso. El servidor lo compone en carta, sin fondo, sin las
 * propiedades de la cabecera y sin las referencias del pie. Ver paper.ts.
 */
async function downloadPdf(
  page: { id: string; title: string },
  notify: (message: string) => void,
): Promise<void> {
  notify('componiendo el PDF…');
  try {
    const answer = await fetch(`/pages/${encodeURIComponent(page.id)}/pdf`);
    if (!answer.ok) {
      const said = (await answer.json().catch(() => ({}))) as { error?: string };
      notify(said.error ?? 'no se pudo componer el PDF');
      return;
    }
    const name = `${page.title.replace(/[/\\?%*:|"<>]/g, '_').trim() || page.id}.pdf`;
    const url = URL.createObjectURL(await answer.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
    notify(`exportado ${name}`);
  } catch {
    notify('no se pudo componer el PDF');
  }
}

/**
 * Le da el bloque al modelo local como pedido y espera su respuesta.
 *
 * Puede tardar: el modelo corre en esta máquina, que es lo que hace que el
 * pedido no salga de casa. Mientras tanto el bloque se marca —una animación
 * miente cuando el proceso se cuelga, pero un bloque marcado dice cuál está
 * ocupado— y al terminar se rehace la página, porque lo que cambió no es sólo
 * ese bloque sino lo que cuelga de él.
 */
async function processBlock(
  block: { stableId: string },
  row: HTMLElement,
  notify: (message: string) => void,
  callbacks: OutlinerCallbacks,
): Promise<void> {
  row.classList.add('thinking');
  notify('el modelo está leyendo el bloque…');
  try {
    const answer = await fetch(`/blocks/${encodeURIComponent(block.stableId)}/process`, {
      method: 'POST',
    });
    const said = (await answer.json().catch(() => ({}))) as {
      error?: string;
      title?: string;
      items?: number;
    };
    if (!answer.ok) {
      notify(said.error ?? 'el modelo no pudo procesar el bloque');
      return;
    }
    notify(
      said.items === undefined || said.items === 0
        ? `contestado: ${said.title ?? ''}`
        : `contestado: ${said.title ?? ''} · ${said.items} ítems`,
    );
    callbacks.onReload(null, reloadAfterServerWriting());
  } catch {
    notify('el modelo no pudo procesar el bloque');
  } finally {
    row.classList.remove('thinking');
  }
}

let historyInspector: HTMLElement | null = null;
let historyInspectorCleanup: (() => void) | null = null;
let historyReadTurn = 0;
let historyPage: string | null = null;

/** Cierra la única historia flotante y, si corresponde, vuelve a su viñeta. */
function closeHistoryInspector(restoreFocus = true): void {
  historyReadTurn += 1;
  const inspector = historyInspector;
  const back = inspector?.dataset['returnFocus'];
  historyInspectorCleanup?.();
  historyInspectorCleanup = null;
  historyInspector = null;
  historyPage = null;
  inspector?.remove();
  if (restoreFocus && back !== undefined) {
    document.querySelector<HTMLElement>(`.block[data-id="${CSS.escape(back)}"] > .bullet`)?.focus();
  }
}

/** Sitúa el inspector al lado de la viñeta, sin dejarlo fuera de la ventana. */
function placeHistoryInspector(inspector: HTMLElement, anchor: HTMLElement): void {
  const margin = 12;
  const gap = 10;
  const at = anchor.getBoundingClientRect();
  const box = inspector.getBoundingClientRect();
  let left = at.right + gap;
  if (left + box.width > window.innerWidth - margin) left = at.left - box.width - gap;
  left = Math.max(margin, Math.min(left, window.innerWidth - box.width - margin));
  const top = Math.max(margin, Math.min(at.top, window.innerHeight - box.height - margin));
  inspector.style.left = `${Math.round(left)}px`;
  inspector.style.top = `${Math.round(top)}px`;
}

/** Hace movible el inspector en escritorio; en teléfono el CSS lo vuelve hoja. */
function dragHistoryInspector(inspector: HTMLElement, handle: HTMLElement): void {
  let drag: { pointer: number; x: number; y: number; left: number; top: number } | null = null;
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button, a') !== null) return;
    if (window.matchMedia('(max-width: 640px)').matches) return;
    const box = inspector.getBoundingClientRect();
    drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left: box.left, top: box.top };
    handle.setPointerCapture(event.pointerId);
    inspector.classList.add('moving');
    event.preventDefault();
  });
  handle.addEventListener('pointermove', (event) => {
    if (drag === null || drag.pointer !== event.pointerId) return;
    const margin = 8;
    const box = inspector.getBoundingClientRect();
    const left = Math.max(margin, Math.min(
      drag.left + event.clientX - drag.x,
      window.innerWidth - box.width - margin,
    ));
    const top = Math.max(margin, Math.min(
      drag.top + event.clientY - drag.y,
      window.innerHeight - box.height - margin,
    ));
    inspector.style.left = `${Math.round(left)}px`;
    inspector.style.top = `${Math.round(top)}px`;
  });
  const finish = (event: PointerEvent): void => {
    if (drag === null || drag.pointer !== event.pointerId) return;
    if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
    drag = null;
    inspector.classList.remove('moving');
  };
  handle.addEventListener('pointerup', finish);
  handle.addEventListener('pointercancel', finish);
}

/**
 * Enseña por qué estados pasó un bloque sin convertir la historia en otro hijo.
 *
 * El inspector es modeless: el bloque y la página siguen disponibles para
 * comparar. Cada estado se puede copiar; ninguno se aplica solo, porque volver
 * a un estado anterior es escribir y se escribe a mano o se deshace.
 */
async function showHistory(
  block: string,
  anchor: HTMLElement,
  notify: (message: string) => void,
): Promise<void> {
  closeHistoryInspector(false);
  historyPage = anchor.closest<HTMLElement>('[data-page]')?.dataset['page'] ?? null;
  const turn = historyReadTurn;
  let said;
  try {
    said = await api.history(block);
  } catch {
    if (turn === historyReadTurn) {
      historyPage = null;
      notify('no se pudo leer la historia de este bloque');
    }
    return;
  }
  if (turn !== historyReadTurn) return;

  const panel = document.createElement('section');
  panel.className = 'history-inspector';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'false');
  panel.setAttribute('aria-labelledby', 'history-inspector-title');
  panel.dataset['returnFocus'] = block;
  if (historyPage !== null) panel.dataset['page'] = historyPage;
  const head = document.createElement('div');
  head.className = 'history-head';
  const heading = document.createElement('div');
  const title = document.createElement('h2');
  title.id = 'history-inspector-title';
  title.textContent = 'Historial del bloque';
  const summary = document.createElement('span');
  summary.textContent =
    said.revisions.length === 1
      ? 'nació así y no se ha tocado'
      : `${said.revisions.length} revisiones · ${said.states.length} operaciones${said.alive ? '' : ' · el bloque ya no está'}`;
  heading.append(title, summary);
  if (said.origin !== null) {
    const origin = document.createElement('p');
    origin.className = 'history-origin';
    origin.append(`Origen: ${said.origin.route} · captura ${
      said.origin.sourceKind === 'selection' ? 'de selección' : 'de artículo'
    } · ${new Date(said.origin.capturedAt).toISOString().slice(0, 16).replace('T', ' ')} · `);
    const source = document.createElement('a');
    source.href = said.origin.source;
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
    source.textContent = new URL(said.origin.source).hostname;
    source.title = said.origin.source;
    origin.append(source);
    heading.append(origin);
  }
  const shut = document.createElement('button');
  shut.type = 'button';
  shut.className = 'history-close';
  shut.innerHTML = icon('x');
  shut.setAttribute('aria-label', 'Cerrar historial');
  shut.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    closeHistoryInspector();
  });
  head.append(heading, shut);
  const states = document.createElement('div');
  states.className = 'history-states';
  panel.append(head, states);

  for (const revision of [...said.revisions].reverse()) {
    const group = document.createElement('details');
    group.className = 'history-revision';
    if (revision === said.revisions.at(-1)) group.open = true;
    const revisionSummary = document.createElement('summary');
    const began = new Date(revision.beganAt).toISOString().slice(0, 16).replace('T', ' ');
    revisionSummary.textContent = `${began} · ${revision.by} · ${revision.sequences.length} ${
      revision.sequences.length === 1 ? 'operación' : 'operaciones'}`;
    const revisionId = document.createElement('code');
    revisionId.textContent = revision.id;
    revisionId.title = 'Identidad estable de la revisión';
    revisionSummary.append(' ', revisionId);
    const revisionStates = document.createElement('div');
    revisionStates.className = 'history-revision-states';
    group.append(revisionSummary, revisionStates);
    const sequences = new Set(revision.sequences);
    for (const state of said.states.filter((one) => sequences.has(one.sequence)).reverse()) {
    const line = document.createElement('div');
    line.className = state.content === said.now ? 'history-state now' : 'history-state';
    const when = document.createElement('span');
    when.className = 'history-when';
    when.append(`${new Date(state.at).toISOString().slice(0, 16).replace('T', ' ')} · ${state.what}`);
    line.append(when);
    const provenance = document.createElement('div');
    provenance.className = 'history-provenance';
    provenance.append('Procedencia: ');
    const author = document.createElement('a');
    author.href = participantProfilePath(state.participant);
    author.textContent = state.by;
    author.title = `Ver las contribuciones de ${state.by}`;
    const related = state.lineage.relatedName;
    if (state.lineage.relation === 'mediated' && related !== null) {
      author.textContent = related;
      author.href = participantProfilePath(state.lineage.relatedParticipant ?? state.participant);
      author.title = `Ver las contribuciones de ${related}`;
      provenance.append(author, ` por ${state.by}`);
    } else if (state.lineage.relation === 'derived' && related !== null) {
      provenance.append(author, ` a partir de ${related}`);
    } else if (state.lineage.relation === 'coauthored' && related !== null) {
      author.textContent = related;
      author.href = participantProfilePath(state.lineage.relatedParticipant ?? state.participant);
      author.title = `Ver las contribuciones de ${related}`;
      provenance.append(author, ` con ${state.by}`);
    } else {
      provenance.append(author);
    }
    provenance.append(` · Canal: ${historyChannelLabel(state.channel)}`);
    if (state.lineage.sourceKind !== null && state.lineage.sourceReference !== null) {
      provenance.append(` · Fuente: ${historySourceLabel(state.lineage.sourceKind)} ${state.lineage.sourceReference}`);
    }
    if (state.route !== null) provenance.append(` · Vía: ${state.route}`);
    line.append(provenance);
    if (state.authorization !== null) {
      const authorization = document.createElement('div');
      authorization.className = 'history-authorization';
      authorization.append(
        `Autorización: «${state.authorization.credentialLabel}» · concedida por `,
      );
      const authorizer = document.createElement('a');
      authorizer.href = participantProfilePath(state.authorization.authorizedBy);
      authorizer.textContent = state.authorization.authorizedByName;
      authorizer.title = `Ver el perfil de ${state.authorization.authorizedByName}`;
      authorization.append(
        authorizer,
        ` · alcances ${state.authorization.scopes.join(', ')}`,
      );
      if (state.authorization.oauthClientName !== null) {
        authorization.append(` · OAuth: ${state.authorization.oauthClientName}`);
      }
      line.append(authorization);
    }
    const audit = document.createElement('details');
    audit.className = 'history-audit';
    const auditLabel = document.createElement('summary');
    auditLabel.textContent = 'detalle auditable';
    const auditOrigin = document.createElement('code');
    auditOrigin.textContent = `${state.operationId} · ${state.originId}`;
    audit.append(auditLabel, auditOrigin);
    line.append(audit);
    if (state.content !== null) {
      const text = document.createElement('div');
      text.className = 'history-text';
      text.textContent = state.content === '' ? '(vacío)' : state.content;
      line.append(text);
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'history-copy';
      copy.textContent = 'copiar';
      copy.addEventListener('click', () => copyText(state.content ?? '', notify));
      line.append(copy);
    }
      revisionStates.append(line);
    }
    states.append(group);
  }
  const controller = new AbortController();
  historyInspectorCleanup = () => controller.abort();
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || historyInspector !== panel) return;
    event.preventDefault();
    closeHistoryInspector();
  }, { signal: controller.signal });
  window.addEventListener('resize', () => {
    if (historyInspector === panel && anchor.isConnected && !panel.classList.contains('moving')) {
      placeHistoryInspector(panel, anchor);
    }
  }, { signal: controller.signal });
  dragHistoryInspector(panel, head);
  document.body.append(panel);
  historyInspector = panel;
  placeHistoryInspector(panel, anchor);
  shut.focus();
}

/** Traduce el canal estable sin esconder su nombre canónico al inspeccionarlo. */
function historyChannelLabel(channel: string): string {
  const labels: Record<string, string> = {
    typed_text: 'escritura directa',
    import: 'importación',
    agent_generation: 'generación de agente',
    authenticated_voice: 'voz autenticada',
    drawn: 'dibujo',
    walked: 'recorrido',
  };
  const label = labels[channel];
  return label === undefined ? channel : `${label} (${channel})`;
}

function historySourceLabel(kind: NonNullable<import('./api.ts').BlockState['lineage']['sourceKind']>): string {
  return {
    conversation: 'conversación', recording: 'grabación', page: 'página',
    block: 'bloque', document: 'documento', external: 'fuente externa',
  }[kind];
}

/**
 * El lienzo, o el motivo por el que no va a haberlo.
 *
 * Se carga aparte, y sólo cuando alguien dibuja: es un archivo que no tiene por
 * qué viajar con la primera pantalla. La contrapartida es que puede no llegar.
 * Un cliente compilado hace rato pide un trozo con una huella que el servidor ya
 * no tiene, y la petición vuelve 404 —le pasa a la pestaña que se quedó abierta
 * desde antes de la última compilación, y al armazón que el service worker
 * guardó—.
 *
 * Sin esto el rechazo caía dentro de un `void` y el navegador lo escribía en una
 * consola que nadie mira: el comando borraba `/dibujo` del bloque, no abría
 * nada, y no decía por qué. Un fallo que no habla es indistinguible de un
 * comando que no existe, y manda a buscar el error donde no está.
 *
 * @guarantee ACanvasThatCannotOpenSaysSo.
 */
async function canvasModule(
  notify: (message: string) => void,
): Promise<typeof import('./canvas.ts') | null> {
  try {
    return await import('./canvas.ts');
  } catch {
    // Qué hacer, y no sólo qué pasó: recargar trae el cliente nuevo, y es lo
    // único que quien mira puede hacer al respecto.
    notify('no se pudo abrir el lienzo: este cliente quedó viejo, recarga la página');
    return null;
  }
}

/**
 * Escribe un dibujo, y dice en voz alta cuando no pudo.
 *
 * Un dibujo sólo existe dentro del lienzo hasta que se guarda, y el lienzo ya se
 * cerró cuando esto corre: si la escritura falla callando, lo dibujado se perdió
 * sin que nadie se enterara. Un rechazo del dominio y una red caída son sucesos
 * distintos, pero desde aquí dicen lo mismo —no quedó escrito— y las dos formas
 * de fallar tienen que llegar a quien dibujó.
 *
 * @guarantee ADrawingThatDidNotGetWrittenSaysSo.
 */
async function drawingSaved(
  write: () => Promise<SubmitResult>,
  notify: (message: string) => void,
): Promise<boolean> {
  let said;
  try {
    said = await write();
  } catch {
    notify('no se pudo guardar el dibujo: sin conexión con el servidor');
    return false;
  }
  if (said.status === 'rejected') {
    notify(`no se pudo guardar el dibujo: ${said.reason}`);
    return false;
  }
  return true;
}

/**
 * Abre el lienzo y deja lo dibujado en un bloque.
 *
 * Si el bloque estaba vacío —lo normal: se escribió `/dibujo` y nada más—, el
 * dibujo lo ocupa. Si había algo escrito, eso se queda donde está y el dibujo
 * nace debajo: los trazos son el texto de un bloque de dibujo, así que una frase
 * y un dibujo no caben en el mismo.
 *
 * Se escribe por el canal `drawn`, que no es un detalle de cómo entró: un trazo
 * con su presión es prueba de que alguien lo hizo con la mano.
 * @invariant AHandLeavesItsName.
 */
async function drawInto(
  block: string,
  page: string,
  written: string,
  callbacks: OutlinerCallbacks,
  notify: (message: string) => void,
): Promise<void> {
  const canvas = await canvasModule(notify);
  if (canvas === null) return;
  const drawn = await canvas.openCanvas();
  if (drawn.content === '') {
    // @invariant AnEmptyCanvasWritesNothing: mirar el lienzo no es escribir. Lo
    // que hubiera escrito vuelve como estaba, sin el comando.
    const back = await drawingSaved(
      () => api.submit({ kind: 'edit_block', block, content: written }),
      notify,
    );
    if (back) callbacks.onReload(null);
    return;
  }

  const saved = await drawingSaved(
    written === ''
      ? () => api.submit({ kind: 'edit_block', block, content: drawn.content }, 'drawn')
      : async () => {
          await api.submit({ kind: 'edit_block', block, content: written });
          return api.submit(
            {
              kind: 'create_block',
              page,
              parent: null,
              position: Number.MAX_SAFE_INTEGER,
              content: drawn.content,
            },
            'drawn',
          );
        },
    notify,
  );
  if (!saved) return;
  callbacks.onReload(null);
}

/**
 * Vuelve a dibujar sobre un dibujo terminado.
 *
 * Con lo que ya había dentro: seguir dibujando es seguir, no empezar otro. Es lo
 * que hace que tocar un dibujo abra el lienzo y no un campo con sus coordenadas.
 * @invariant EditingADrawingOpensTheCanvas.
 */
async function redraw(
  block: BlockView,
  callbacks: OutlinerCallbacks,
  notify: (message: string) => void,
): Promise<void> {
  const canvas = await canvasModule(notify);
  if (canvas === null) return;
  const drawn = await canvas.openCanvas(readDrawing(block.content));
  // Borrar todos los trazos y salir deja el bloque vacío, no lo borra: quitar un
  // bloque es otra decisión y tiene su propio gesto.
  const saved = await drawingSaved(
    () => api.submit({ kind: 'edit_block', block: block.stableId, content: drawn.content }, 'drawn'),
    notify,
  );
  if (!saved) return;
  callbacks.onReload(null);
}

export interface Node {
  block: BlockView;
  children: Node[];
}

/** El orden de lectura de un bloque es el mismo orden en que su outline se despliega. */
export function nodeReadingOrder(node: Node): BlockView[] {
  return [node.block, ...node.children.flatMap(nodeReadingOrder)];
}

/**
 * Coincidencias de una página en el orden en que su outline se lee.
 *
 * La búsqueda es insensible a mayúsculas y diacríticos, pero devuelve bloques
 * canónicos: ni el texto normalizado ni el plegado se convierten en contenido.
 */
export function pageFindMatches(blocks: BlockView[], query: string): BlockView[] {
  // @invariant FindingInsideAPageReadsTheWholeOutline
  const fold = (value: string): string =>
    value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');
  const needle = fold(query.trim());
  if (needle === '') return [];
  return buildTree(blocks).flatMap(nodeReadingOrder).filter((block) => fold(block.content).includes(needle));
}

/** El orden auditable en que desaparece un subárbol: hojas antes que padres. */
export function blockRemovalOrder(node: Node): string[] {
  return [...node.children.flatMap(blockRemovalOrder), node.block.stableId];
}

/**
 * Markdown portable de un bloque completo.
 *
 * Copiar un bloque padre sin sus hijos amputa la unidad que se ve plegada bajo
 * él. El bloque escogido sale como raíz y cada descendiente como viñeta
 * sangrada; así pegarlo conserva tanto el texto como la estructura, sin filtrar
 * identidades internas al portapapeles.
 */
export function nodeMarkdown(node: Node): string {
  const lines: string[] = [node.block.content];
  const descend = (children: Node[], depth: number): void => {
    for (const child of children) {
      const content = child.block.content.replace(/\n/g, `\n${'  '.repeat(depth)}  `);
      lines.push(`${'  '.repeat(depth)}- ${content}`);
      descend(child.children, depth + 1);
    }
  };
  descend(node.children, 0);
  return lines.join('\n');
}

/**
 * Los bloques escogidos ahora mismo, y desde donde se empezo a escoger.
 *
 * @invariant NothingIsSelectedWhileWriting. Un cursor y una seleccion son dos
 * respuestas distintas a «sobre que actua la siguiente tecla», y solo una puede
 * ser cierta: empezar a escribir vacia la seleccion, y escoger deja la escritura.
 *
 * Vive fuera del dibujo porque el dibujo se rehace entero en cada cambio, y una
 * seleccion que se perdiera en cada repintado no serviria para nada. Se limpia
 * al cambiar de pagina, que es cuando deja de querer decir algo.
 */
const picked = new Set<string>();
let pickedOn: string | null = null;
/**
 * El extremo que se mueve, que no es el mismo que el ancla.
 *
 * Sin recordarlo, estirar y recoger no son operaciones inversas: si el borde se
 * dedujera del tramo —el mayor indice al bajar, el menor al subir— entonces
 * Shift+arriba sobre un tramo que crecio hacia abajo se iria al otro lado del
 * ancla en vez de recogerlo. Un extremo es una posicion, no una consecuencia.
 */
let pickedTo: string | null = null;
let pickedPage: string | null = null;
/** Retira el oyente de teclado del dibujo anterior. */
let dropPickedKeys: (() => void) | null = null;

interface PageFindState {
  query: string;
  matches: string[];
  at: number;
  returnFocus: HTMLElement | null;
}

const pageFindStates = new Map<string, PageFindState>();
const pageFindOpeners = new Map<string, () => void>();

/** Abre el buscador del outliner que representa ahora esa página. */
export function openPageFind(page: string): boolean {
  const open = pageFindOpeners.get(page);
  if (open === undefined) return false;
  open();
  return true;
}

interface ProcessUiState {
  open: boolean;
  phase: 'idle' | 'running' | 'proposed' | 'failed' | 'accepted';
  attempt: number;
  result: Awaited<ReturnType<typeof executeProcess>> | null;
  error: string | null;
}

/** La propuesta es deliberadamente transitoria: sólo aceptar escribe el grafo. */
const processUi = new Map<string, ProcessUiState>();

function processState(block: string): ProcessUiState {
  const found = processUi.get(block);
  if (found !== undefined) return found;
  const born: ProcessUiState = { open: false, phase: 'idle', attempt: 0, result: null, error: null };
  processUi.set(block, born);
  return born;
}

/** Deshace la seleccion. Lo llama todo lo que empieza a escribir. */
export function clearPicked(): void {
  picked.clear();
  pickedOn = null;
  pickedTo = null;
  for (const row of document.querySelectorAll('.block.picked')) row.classList.remove('picked');
}

/** Busca un nodo por su identidad en cualquier profundidad del árbol. */
function findNode(nodes: Node[], id: string): Node | null {
  for (const node of nodes) {
    if (node.block.stableId === id) return node;
    const found = findNode(node.children, id);
    if (found !== null) return found;
  }
  return null;
}

export function buildTree(blocks: BlockView[]): Node[] {
  const nodes = new Map<string, Node>();
  for (const block of blocks) nodes.set(block.stableId, { block, children: [] });

  const roots: Node[] = [];
  for (const block of blocks) {
    const node = nodes.get(block.stableId);
    if (node === undefined) continue;
    const parent = block.parent === null ? undefined : nodes.get(block.parent);
    if (parent === undefined) roots.push(node);
    else parent.children.push(node);
  }

  const sort = (list: Node[]): void => {
    list.sort((a, b) => a.block.position - b.block.position);
    for (const node of list) sort(node.children);
  };
  sort(roots);
  return roots;
}

/**
 * El mismo árbol de bloques, contenido por la arista en vez de por una página.
 * Esta superficie compacta conserva las operaciones fundamentales del outliner:
 * escribir, partir, anidar, desanidar, añadir y borrar hojas.
 */
function renderRelationOutline(
  host: HTMLElement,
  relation: CrossingRow,
  callbacks: OutlinerCallbacks,
  readOnly: boolean,
  previewOf: (host: HTMLElement, content: string) => void,
): void {
  host.className = 'relation-outline';
  host.dataset['crossing'] = relation.stableId;
  const nodes = buildTree(relation.blocks ?? []);
  const siblingsOf = (block: BlockView): BlockView[] => (block.parent === null
    ? relation.blocks.filter((one) => one.parent === null)
    : relation.blocks.filter((one) => one.parent === block.parent)
  ).sort((a, b) => a.position - b.position);

  const create = async (parent: string | null, position: number, content = ''): Promise<void> => {
    const born = await api.submitCanonical({
      kind: 'create_block', page: relation.fromPage, crossing: relation.stableId,
      parent, position, content,
    });
    if (born.status === 'applied') callbacks.onReload(null, reloadAfterDerivedWriting());
  };

  const draw = (node: Node, depth: number): HTMLElement => {
    const wrap = document.createElement('div');
    wrap.className = 'relation-outline-node';
    wrap.style.setProperty('--relation-depth', String(depth));
    const line = document.createElement('div');
    line.className = 'relation-outline-line';
    const bullet = document.createElement('span');
    bullet.className = 'relation-outline-bullet';
    bullet.textContent = '•';
    const editor = document.createElement('div');
    editor.className = 'relation-outline-editor';
    editor.contentEditable = readOnly ? 'false' : 'plaintext-only';
    editor.spellcheck = true;
    editor.textContent = node.block.content;
    editor.setAttribute('role', 'textbox');
    editor.setAttribute('aria-label', 'bloque de la relación');
    const preview = document.createElement('div');
    preview.className = 'relation-outline-preview markdown-preview';
    previewOf(preview, node.block.content);
    const beginEditing = (): void => {
      if (readOnly) return;
      preview.hidden = true;
      editor.hidden = false;
      editor.focus();
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
      selection?.removeAllRanges();
      selection?.addRange(range);
    };
    preview.addEventListener('click', beginEditing);
    if (node.block.content === '' && !readOnly) {
      preview.hidden = true;
    } else {
      editor.hidden = true;
    }

    const save = async (): Promise<boolean> => {
      const content = editor.textContent ?? '';
      if (content === node.block.content) return true;
      const result = await api.submitCanonical({ kind: 'edit_block', block: node.block.stableId, content });
      if (result.status === 'applied') {
        node.block.content = content;
        callbacks.onChanged();
        return true;
      }
      return false;
    };
    editor.addEventListener('blur', () => {
      void save().then(() => {
        preview.innerHTML = '';
        previewOf(preview, node.block.content);
        editor.hidden = true;
        preview.hidden = false;
      });
    });
    editor.addEventListener('keydown', (event) => {
      if (readOnly) return;
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        void save().then((ok) => {
          if (!ok) return;
          void create(node.block.parent, node.block.position + 1);
        });
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        const siblings = siblingsOf(node.block);
        const at = siblings.findIndex((one) => one.stableId === node.block.stableId);
        if (!event.shiftKey && at > 0) {
          const parent = siblings[at - 1]!;
          void api.submitCanonical({
            kind: 'move_block', block: node.block.stableId, page: relation.fromPage,
            crossing: relation.stableId, parent: parent.stableId,
            position: relation.blocks.filter((one) => one.parent === parent.stableId).length,
          }).then((result) => { if (result.status === 'applied') callbacks.onReload(null, reloadAfterDerivedWriting()); });
        } else if (event.shiftKey && node.block.parent !== null) {
          const parent = relation.blocks.find((one) => one.stableId === node.block.parent);
          if (parent !== undefined) void api.submitCanonical({
            kind: 'move_block', block: node.block.stableId, page: relation.fromPage,
            crossing: relation.stableId, parent: parent.parent, position: parent.position + 1,
          }).then((result) => { if (result.status === 'applied') callbacks.onReload(null, reloadAfterDerivedWriting()); });
        }
        return;
      }
      if (event.key === 'Backspace' && (editor.textContent ?? '') === '' && node.children.length === 0) {
        event.preventDefault();
        void api.submitCanonical({ kind: 'remove_block', block: node.block.stableId })
          .then((result) => { if (result.status === 'applied') callbacks.onReload(null, reloadAfterDerivedWriting()); });
      }
    });
    const body = document.createElement('div');
    body.className = 'relation-outline-body';
    body.append(preview, editor);
    line.append(bullet, body);
    wrap.append(line);
    for (const child of node.children) wrap.append(draw(child, depth + 1));
    return wrap;
  };
  for (const node of nodes) host.append(draw(node, 0));
  if (!readOnly) {
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'relation-outline-add';
    add.textContent = 'Añadir bloque';
    add.addEventListener('click', () => { void create(null, nodes.length); });
    host.append(add);
  }
}

let relationTypeFieldCounter = 0;

interface RelationTypeOption {
  label: string;
  value: string;
}

let relationTypeOptions: RelationTypeOption[] | null = null;
let relationTypeOptionsPending: Promise<RelationTypeOption[]> | null = null;
let relationTypeOptionsGeneration = 0;

/**
 * El vocabulario llega antes que el gesto de abrir el editor.
 *
 * Pedir `/ontology` recién al construir el campo dejaba el primer despliegue
 * vacío: el menú nativo ya estaba abierto cuando llegaban sus opciones. Una
 * sola promesa compartida calienta el vocabulario al cargar el outliner y los
 * campos posteriores se llenan sin otra espera. Si Gobierno cambia, su evento
 * común invalida esta proyección para que la próxima lectura vuelva a la
 * fuente viva.
 */
function knownRelationTypes(): Promise<RelationTypeOption[]> {
  if (relationTypeOptions !== null) return Promise.resolve(relationTypeOptions);
  if (relationTypeOptionsPending !== null) return relationTypeOptionsPending;
  const generation = relationTypeOptionsGeneration;
  const request = api.ontology()
    .then((ontology) => ontology.relations
      .filter((one) => one.status?.trim().toLowerCase() !== 'obsoleta')
      .map((one) => ({
        label: one.labels['es'] ?? one.name,
        value: one.name,
      })))
    .then((options) => {
      if (generation === relationTypeOptionsGeneration) relationTypeOptions = options;
      return options;
    })
    .finally(() => {
      if (relationTypeOptionsPending === request) relationTypeOptionsPending = null;
    });
  relationTypeOptionsPending = request;
  return request;
}

function invalidateRelationTypes(): void {
  relationTypeOptionsGeneration += 1;
  relationTypeOptions = null;
  relationTypeOptionsPending = null;
}

if (typeof document !== 'undefined') {
  document.addEventListener('vera:ontology-local-change', invalidateRelationTypes);
  void knownRelationTypes().catch(() => undefined);
}

/** Vocabulario gobernado, pero abierto: usar una relación nueva no edita Gobierno. */
function relationTypeField(value: string | null): { field: HTMLInputElement; list: HTMLDataListElement } {
  relationTypeFieldCounter += 1;
  const field = document.createElement('input');
  field.type = 'text';
  field.className = 'relation-type-select';
  field.setAttribute('aria-label', 'tipo de relación');
  field.placeholder = 'relación no declarada';
  field.value = value ?? '';
  const list = document.createElement('datalist');
  list.id = `relation-type-options-${relationTypeFieldCounter}`;
  field.setAttribute('list', list.id);
  void knownRelationTypes().then((options) => {
    for (const option of options) {
      list.append(new Option(option.label, option.value));
    }
  }).catch(() => undefined);
  return { field, list };
}

/** La metazona de una arista: clasificar acompaña la escritura, no la habilita. */
function renderRelationTypeControl(
  host: HTMLElement,
  relation: CrossingRow,
  callbacks: OutlinerCallbacks,
  readOnly: boolean,
): void {
  const meta = document.createElement('label');
  meta.className = 'relation-meta';
  const caption = document.createElement('span');
  caption.textContent = 'Tipo';
  const { field, list } = relationTypeField(relation.term);
  field.disabled = readOnly;
  meta.append(caption, field, list);
  host.append(meta);

  field.addEventListener('change', () => {
    void (async () => {
      const term = field.value.trim();
      const root = [...relation.blocks]
        .filter((block) => block.parent === null)
        .sort((a, b) => a.position - b.position)[0];
      if (relation.fromBlock === null) {
        const result = await api.submitCanonical({
          kind: 'edit_crossing',
          crossing: relation.stableId,
          content: root?.content ?? relation.said,
          term: term === '' ? undefined : term,
        });
        if (result.status === 'applied') callbacks.onReload(null, reloadAfterDerivedWriting());
        return;
      }
      const result = term === ''
        ? await api.submitCanonical({ kind: 'remove_property', block: relation.connective, propertyKey: names.term })
        : await api.submitCanonical({
            kind: 'set_property', block: relation.connective,
            propertyKey: names.term, propertyValue: term,
          });
      if (result.status === 'applied') callbacks.onReload(null, reloadAfterDerivedWriting());
    })();
  });
}

export const PRESENTATION_KEY = 'presentación';
export const OUTGOING_REFERENCES_PRESENTATION = 'referencias salientes';

/**
 * El cuerpo legible de una página, sin los aparatos que ella misma manda al pie.
 *
 * Una raíz marcada como `presentación:: referencias salientes` y todo lo que
 * cuelga de ella siguen en la página: conservan identidad, autoría, historia y
 * enlaces. Sólo cambian de sitio al leer. Si se enfoca uno de esos bloques se
 * devuelve el cuerpo entero, porque enfocar es pedir explícitamente verlo y
 * editarlo en su lugar canónico.
 */
export function bodyBlocks(page: Pick<PageView, 'blocks' | 'blockProperties'>, focusRoot: string | null): BlockView[] {
  if (focusRoot !== null) return page.blocks;
  const projectedRoots = new Set(
    page.blocks
      .filter((block) =>
        (page.blockProperties?.[block.stableId] ?? []).some(
          (property) =>
            property.key.trim().toLocaleLowerCase() === PRESENTATION_KEY &&
            property.value.trim().toLocaleLowerCase() === OUTGOING_REFERENCES_PRESENTATION,
        ),
      )
      .map((block) => block.stableId),
  );
  if (projectedRoots.size === 0) return page.blocks;

  const hidden = new Set(projectedRoots);
  let changed = true;
  while (changed) {
    changed = false;
    for (const block of page.blocks) {
      if (block.parent !== null && hidden.has(block.parent) && !hidden.has(block.stableId)) {
        hidden.add(block.stableId);
        changed = true;
      }
    }
  }
  return page.blocks.filter((block) => !hidden.has(block.stableId));
}

/** El texto íntegro de una conectiva proyectada; los demás enlaces conservan su extracto. */
export function projectedReferenceText(
  page: Pick<PageView, 'blocks' | 'blockProperties'>,
  block: string,
  excerpt: string,
): string {
  const held = page.blocks.find((candidate) => candidate.stableId === block);
  if (held === undefined) return excerpt;
  let at = held.parent;
  while (at !== null) {
    const properties = page.blockProperties?.[at] ?? [];
    if (properties.some(
      (property) =>
        property.key.trim().toLocaleLowerCase() === PRESENTATION_KEY &&
        property.value.trim().toLocaleLowerCase() === OUTGOING_REFERENCES_PRESENTATION,
    )) return held.content;
    at = page.blocks.find((candidate) => candidate.stableId === at)?.parent ?? null;
  }
  return excerpt;
}

/**
 * El título de una referencia ya dice adónde lleva.
 *
 * Cuando el bloque no dice nada más que ese mismo wikienlace —el caso de cada
 * parada de un recorrido— repetirlo debajo no añade contexto: hace parecer que
 * hay dos referencias. Se conserva cualquier frase, alias o texto adicional.
 */
export function referenceExcerptAddsContext(title: string, excerpt: string): boolean {
  return excerpt.trim().toLocaleLowerCase() !== `[[${title.trim()}]]`.toLocaleLowerCase();
}

/** Una vecina, en una de las dos direcciones legibles al pie de la página. */
export interface PageReferenceRow {
  title: string;
  page: string | null;
  excerpt: string;
  /** La vecindad fue observada en el texto, no inferida de una propiedad. */
  mentioned: boolean;
  /** El bloque de esta página donde ocurre la mención, si ocurre aquí. */
  from: string | null;
  /** La explicación canónica de esta misma dirección, cuando alguien la escribió. */
  relation: CrossingRow | null;
}

/**
 * Reúne menciones y relaciones explicadas sin fingir que son dos vecindarios.
 *
 * Una relación puede existir sin un wikienlace literal; aun así une dos páginas
 * y por eso ocupa la misma lista direccional. Cuando ambos existen, se conserva
 * una sola fila y la explicación enriquece la referencia.
 */
export function pageReferenceRows(
  page: Pick<
    PageView,
    'blocks' | 'blockProperties' | 'references' | 'backlinks' | 'crossingsOut' | 'crossingsIn'
  >,
): { namedBy: PageReferenceRow[]; names: PageReferenceRow[] } {
  const key = (id: string | null, title: string): string =>
    id === null ? `title:${title.trim().toLocaleLowerCase()}` : `page:${id}`;
  const names = new Map<string, PageReferenceRow>();
  for (const reference of page.references ?? []) {
    names.set(key(reference.page, reference.title), {
      title: reference.title,
      page: reference.page,
      excerpt: projectedReferenceText(page, reference.block, reference.excerpt),
      mentioned: true,
      from: reference.block,
      relation: null,
    });
  }
  for (const relation of page.crossingsOut ?? []) {
    const at = key(relation.toPage, relation.targetTitle);
    const existing = names.get(at);
    names.set(at, {
      title: existing?.title ?? relation.title,
      page: existing?.page ?? relation.toPage,
      // Sin mención no hay extracto textual: la voz de la relación se muestra
      // una sola vez en su outline, no duplicada como supuesto contexto.
      excerpt: existing?.excerpt ?? '',
      mentioned: existing?.mentioned ?? false,
      from: existing?.from ?? relation.fromBlock,
      relation,
    });
  }

  const namedBy = new Map<string, PageReferenceRow>();
  for (const backlink of page.backlinks ?? []) {
    const at = key(backlink.page, backlink.title);
    if (namedBy.has(at)) continue;
    namedBy.set(at, {
      title: backlink.title,
      page: backlink.page,
      excerpt: backlink.excerpt,
      mentioned: true,
      from: null,
      relation: null,
    });
  }
  for (const relation of page.crossingsIn ?? []) {
    const at = key(relation.fromPage, relation.title);
    const existing = namedBy.get(at);
    namedBy.set(at, {
      title: existing?.title ?? relation.title,
      page: existing?.page ?? relation.fromPage,
      excerpt: existing?.excerpt ?? '',
      mentioned: existing?.mentioned ?? false,
      from: null,
      relation,
    });
  }

  return { namedBy: [...namedBy.values()], names: [...names.values()] };
}

/**
 * Traduce las rutas del corpus a los objetos que Vera guarda.
 *
 * La página trae ya resueltas las suyas, así que no hay una petición por
 * imagen ni el cliente tiene que saber cómo se direcciona el almacén.
 */
export function assetResolver(page: PageView): RenderOptions['resolveAsset'] {
  return (path) => {
    // Se consulta la colección viva. Un medio pegado manualmente puede
    // resolverse después de que empezó la edición, sin reconstruir el editor.
    const byPath = new Map(page.assets.map((asset) => [asset.path, asset]));
    const found = byPath.get(path);
    if (found !== undefined) return { url: found.url, mediaType: found.mediaType };
    // El corpus escribe algunas rutas con caracteres codificados y otras no.
    try {
      const decoded = byPath.get(decodeURIComponent(path));
      return decoded === undefined ? null : { url: decoded.url, mediaType: decoded.mediaType };
    } catch {
      return null;
    }
  };
}

/** @invariant ReferenceResolvesToItsBlock: la página trae ya resuelto a quién nombra. */
export function blockResolver(page: PageView): RenderOptions['resolveBlock'] {
  if (page.blockRefs.length === 0) return undefined;
  const byId = new Map(page.blockRefs.map((ref) => [ref.id, ref]));
  return (stableId) => {
    const found = byId.get(stableId);
    return found === undefined ? null : { page: found.page, excerpt: found.excerpt };
  };
}

function renderOptionsFor(page: PageView): RenderOptions {
  const options: RenderOptions = { embedHosts };
  const asset = assetResolver(page);
  if (asset !== undefined) options.resolveAsset = asset;
  const block = blockResolver(page);
  if (block !== undefined) options.resolveBlock = block;
  const pending = new Set(page.pendingLinks ?? []);
  if (pending.size > 0) options.pageExists = (title) => !pending.has(title);
  return options;
}

/** Abre la proyección espacial de una página sin depender de un botón en el DOM. */
export function presentOutlinerPage(
  page: PageView,
  callbacks: Pick<OutlinerCallbacks, 'onNavigate' | 'scheme' | 'onScheme'>,
  initialBlock: string | null = null,
): Promise<void> {
  if (!page.blocks.some((block) => block.parent === null)) {
    toast('esta página todavía no contiene ninguna lámina');
    return Promise.resolve();
  }
  return presentPage(page, renderOptionsFor(page), callbacks.onNavigate, initialBlock, {
    scheme: callbacks.scheme,
    onScheme: callbacks.onScheme,
  });
}

/**
 * Decide si componer los bloques en más de una pintura.
 *
 * El número de bloques por sí solo era una mala aproximación: una página de
 * noventa bloques con tablas, código o mucho Markdown seguía bloqueando el hilo
 * principal porque el antiguo umbral empezaba recién en cien. Esta estimación
 * es deliberadamente barata y conservadora; se ejecuta antes de tocar el DOM.
 */
export function needsProgressiveComposition(blocks: readonly BlockView[]): boolean {
  if (blocks.length >= 32) return true;

  let sourceLength = 0;
  let costlyBlocks = 0;
  for (const block of blocks) {
    sourceLength += block.content.length;
    if (/```|\|[^\n]*\||!\[|<(?:iframe|svg|video|audio)\b|\{\{renderer\b/i.test(block.content)) {
      costlyBlocks += 1;
    }
  }

  return sourceLength >= 12_000 || (blocks.length >= 16 && costlyBlocks >= 2);
}

/**
 * Dice si el bloque se presenta como código desde su primer renglón.
 *
 * No exige la valla de cierre: mientras alguien está escribiendo, Markdown ya
 * trata una valla abierta como código y el editor no debería esperar al último
 * renglón para adoptar la tipografía correspondiente.
 */
export function isFencedCodeContent(source: string): boolean {
  const first = source.trimStart().split('\n', 1)[0] ?? '';
  return /^(?:`{3,}|~{3,})\s*[\w+-]*\s*$/.test(first);
}

/**
 * Aplica el modo de metadatos a todas las páginas contenidas en una superficie.
 *
 * La elección vive en el participante, no en cada página. Una lectura continua puede
 * tener varios encabezados montados a la vez: todos deben responder al mismo
 * gesto para que «con metadatos» y «sin metadatos» sean modos de la vista.
 */
export function applyFrontMatterMode(root: ParentNode, open: boolean): void {
  root.querySelectorAll<HTMLElement>('.page-metadata').forEach((metadata) => {
    metadata.hidden = !open;
  });
  root.querySelectorAll<HTMLButtonElement>('.properties-toggle').forEach((toggle) => {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Ocultar propiedades' : 'Mostrar propiedades');
    toggle.title = open ? 'Ocultar propiedades' : 'Mostrar propiedades';
    toggle.classList.toggle('open', open);
  });
}

/**
 * Una representación que nace de la fuente completa del bloque.
 *
 * Se decide sobre el DOM que ya produjo el dominio: repetir aquí los parsers de
 * YouTube, Mermaid, mapas y ejecutables crearía dos ideas de qué es válido. Las
 * tres excepciones que terminan de componerse fuera de Markdown se reconocen por
 * su fuente canónica.
 */
/**
 * El primer bloque del cuaderno trae el espacio común de la página
 * (@invariant TheFirstCellBringsTheCommonSpace): nace justo antes de él, a la
 * vista. Si la página ya lo tiene, no hay nada que crear.
 */
function commonSpaceIfMissing(view: PageView, page: string, before: BlockView): Change[] {
  if (view.blocks.some((other) => looksLikeCommonSpace(other.content))) return [];
  return [{
    kind: 'create_block', stableId: mint('block'), page, parent: before.parent, position: before.position,
    content: COMMON_SPACE_SOURCE,
  }];
}

/**
 * Envía cambios uno tras otro y se detiene en el primero rechazado.
 *
 * No es un lote atómico a propósito: el bloque desde el que se teclea un
 * comando puede estar recién creado y seguir en la cola de sincronización, y
 * un lote directo al servidor llegaría antes que él. Por la cola, llegan en orden.
 */
async function submitInOrder(changes: readonly Change[]): Promise<string | null> {
  for (const change of changes) {
    const result = await api.submit(change);
    if (result.status === 'rejected') return result.reason;
  }
  return null;
}

export function hasDerivedRepresentation(source: string, rendered: ParentNode): boolean {
  return looksLikeDrawing(source)
    || looksLikeQuery(source)
    || looksLikeProcess(source)
    || looksLikeBrowserProcess(source)
    || looksLikeParameter(source)
    || looksLikeSource(source)
    || looksLikeCommonSpace(source)
    || rendered.querySelector(
      ':is(.table-scroll, .embed, .embedded-map, .executable, .mediawiki-figure, .mathematical-formula, code.language-mermaid)',
    ) !== null;
}

/**
 * En papel la fuente desplegable sigue siendo una degradación útil. En el
 * outliner interactivo la reemplaza el único control fuente/representación.
 */
function removeInlineDerivedSources(rendered: ParentNode): void {
  rendered.querySelectorAll(
    ':is(.embed, .embedded-map, .executable, .mediawiki-figure) > details',
  ).forEach((details) => details.remove());
}

function sourceRepresentationButton(
  mode: 'source' | 'representation',
  act: () => void,
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'derived-source-toggle';
  if (mode === 'source') {
    button.innerHTML = icon('code-xml');
    button.title = 'ver o editar fuente';
    button.setAttribute('aria-label', 'ver o editar la fuente de este bloque');
  } else {
    button.innerHTML = icon('eye');
    button.title = 'ver representación';
    button.setAttribute('aria-label', 'guardar la fuente y ver su representación');
  }
  // El botón que devuelve a la representación vive dentro del editor. No
  // deja que mousedown dispare blur antes de que el clic pueda guardar.
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    act();
  });
  return button;
}

function derivedSourceFoot(mode: 'source' | 'representation', act: () => void): HTMLDivElement {
  const foot = document.createElement('div');
  foot.className = 'derived-source-foot';
  foot.append(sourceRepresentationButton(mode, act));
  return foot;
}

function wireCataloguedMedia(container: HTMLElement, page: PageView): void {
  for (const asset of page.assets) {
    for (const element of container.querySelectorAll<HTMLElement>(
      `[src="${CSS.escape(asset.url)}"], [href="${CSS.escape(asset.url)}"]`,
    )) {
      if (element.classList.contains('media-catalogued')) continue;
      const playable = element instanceof HTMLAudioElement || element instanceof HTMLVideoElement;
      element.classList.add('media-catalogued');
      element.title = playable
        ? 'Doble clic para previsualizar y editar metadatos'
        : 'Previsualizar y editar metadatos';
      element.addEventListener(playable ? 'dblclick' : 'click', (event) => {
        event.preventDefault();
        openMediaDetails(asset);
      });
    }
  }
}

export function renderOutliner(
  container: HTMLElement,
  page: PageView,
  callbacks: OutlinerCallbacks,
  focus: { block: string; at: number | null } | null = null,
  focusRoot: string | null = null,
  readOnly = false,
  transparentBlockTraceability = false,
): void {
  stopReading();
  if (historyPage !== null && historyPage !== page.id) closeHistoryInspector(false);
  showLibrarianActivity([], callbacks.librarianName);
  container.innerHTML = '';
  container.dataset['page'] = page.id;
  container.classList.toggle('read-only', readOnly);
  container.dataset['transparentBlockTraceability'] = String(transparentBlockTraceability);
  if (container.dataset['readOnlyGuard'] !== 'true') {
    container.dataset['readOnlyGuard'] = 'true';
    container.addEventListener('click', (event) => {
      if (!container.classList.contains('read-only')) return;
      const target = event.target as HTMLElement;
      // Los valores sintéticos del front matter pueden conducir a otra
      // superficie de Vera sin prometer que la propiedad recibida sea editable.
      if (target.closest('a[href]') !== null) return;
      // La viñeta pública conserva un menú de lectura aunque la superficie no
      // exponga trazabilidad: copiar el bloque sigue siendo una acción inocua.
      if (target.closest('.bullet') !== null) return;
      if (target.closest('.page-title, .properties, .bullet, .drawn-edit, .gloss-text') === null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, { capture: true });
  }
  dropPickedKeys?.();
  dropPickedKeys = null;
  // Una seleccion nombra bloques de una pagina; en otra no quiere decir nada.
  if (pickedPage !== page.id) {
    picked.clear();
    pickedOn = null;
    pickedPage = page.id;
  }
  /** Dónde quedó dibujado cada bloque, para poder devolverle el cursor. */
  const editors = new Map<string, { node: Node; body: HTMLElement }>();
  let draggedBlock: string | null = null;
  let draggedMoved = false;
  const clearDropMarks = (): void => {
    for (const marked of container.querySelectorAll('.drop-before, .drop-after, .drop-inside')) {
      marked.classList.remove('drop-before', 'drop-after', 'drop-inside');
    }
  };
  const folded = new Set(page.folded);
  const special = isSpecialPage(page.properties);
  const compositionTemplate = compositionTemplateFor(
    page.properties,
    page.objectTemplates ?? [],
    corpusNames().kind,
  );
  const argumentWork = compositionTemplate !== null;
  // @invariant SpokenContentNamesItsRecording: un bloque hablado lo dice.
  const spoken = new Map((page.spokenOrigins ?? []).map((o) => [o.block, o.recording]));
  // Lo hablado que tiene lugar en esta página, por el bloque que se lo guarda.
  const held = new Map(
    (page.recordings ?? [])
      .filter((r): r is Recording & { placedInBlock: string } => r.placedInBlock !== null)
      .map((r) => [r.placedInBlock, r]),
  );
  // @invariant GeneratedContentIsAlwaysDistinguishable.
  //
  // Sólo se marca lo generado, no todo. El corpus es casi entero de Herbert, y
  // atribuir cada bloque a su autor lo convertiría en un muro de firmas donde
  // lo excepcional dejaría de verse. Lo que hay que poder distinguir de un
  // vistazo es lo que no escribió él.
  const hands = page.authorship ?? {};
  const audioHandlers: AudioBlockHandlers = {
    onSettled: () => callbacks.onReload(null),
    notify: toast,
    // Una grabación vive fuera de la réplica estructural. Si cambia su audio,
    // se incorpora la respuesta canónica a la vista abierta antes de repintar;
    // de otro modo `onReload` reconstruiría los bloques pero conservaría la
    // grabación vieja y la interfaz negaría un cambio que sí quedó guardado.
    onChanged: (recording) => {
      const recordings = page.recordings ?? [];
      const at = recordings.findIndex((held) => held.id === recording.id);
      const next = [...recordings];
      if (at === -1) next.push(recording);
      else next[at] = recording;
      page.recordings = next;
      callbacks.onReload(null);
    },
    onRemoved: (recording) => {
      page.recordings = (page.recordings ?? []).filter((held) => held.id !== recording);
      callbacks.onReload(null);
    },
    onTranscribed: (recording, block, content) => {
      const recordings = page.recordings ?? [];
      const at = recordings.findIndex((held) => held.id === recording.id);
      const next = [...recordings];
      if (at === -1) next.push(recording);
      else next[at] = recording;
      page.recordings = next;

      const written = page.blocks.find((held) => held.stableId === block);
      if (written !== undefined) written.content = content;
      /*
       * La transcripción no pasó por la bandeja local de operaciones: la hizo
       * el servidor después de correr whisper. Un redibujado corriente vuelve
       * a sacar los bloques de la réplica y pisa este contenido con la versión
       * anterior; la grabación queda en «retranscribir», pero sus palabras
       * desaparecen de la pantalla. Volver una vez al corpus incorpora tanto
       * el bloque escrito como la operación que la réplica todavía no conoce.
       */
      callbacks.onReload(null, reloadAfterServerWriting());
    },
  };
  const options = renderOptionsFor(page);

  /**
   * Los extractos siguen siendo palabras del corpus, no texto de interfaz.
   *
   * Se renderizan con la misma gramática segura que un bloque y sus enlaces
   * internos conservan el viaje. Antes estas vistas usaban `textContent`: una
   * referencia como `[[Vera]]` aparecía con corchetes precisamente en el lugar
   * destinado a anticipar cómo se leería la página.
   */
  const renderPreview = (
    host: HTMLElement,
    source: string,
    gesture: 'followed_reference' | 'followed_backlink' = 'followed_reference',
  ): void => {
    host.innerHTML = renderMarkdown(source, options);
    decorateCodeBlocks(host);
    host.addEventListener('click', (event) => {
      const show = (event.target as HTMLElement).closest<HTMLButtonElement>('.linked-resource-show');
      if (show !== null) {
        event.preventDefault();
        event.stopPropagation();
        const url = show.dataset['resourceUrl'] ?? '';
        const kind = show.dataset['resourceKind'] ?? '';
        if (!/^https:\/\//i.test(url)) return;
        let media: HTMLElement;
        if (kind === 'pdf') {
          const frame = document.createElement('iframe');
          frame.src = url;
          frame.loading = 'lazy';
          frame.referrerPolicy = 'no-referrer';
          frame.title = 'PDF enlazado';
          media = frame;
        } else if (kind === 'image') {
          const image = document.createElement('img');
          image.src = url;
          image.alt = '';
          image.referrerPolicy = 'no-referrer';
          media = image;
        } else {
          const playable = document.createElement(kind === 'audio' ? 'audio' : 'video');
          playable.setAttribute('src', url);
          playable.setAttribute('controls', '');
          playable.setAttribute('preload', 'metadata');
          media = playable;
        }
        show.closest('.linked-resource')?.prepend(media);
        show.remove();
        return;
      }
      const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a');
      if (link === null) return;
      if (link.classList.contains('wiki')) {
        event.preventDefault();
        event.stopPropagation();
        callbacks.onOpen(link.dataset['page'] ?? '', gesture);
        return;
      }
      if (!link.classList.contains('block-ref')) return;
      event.preventDefault();
      event.stopPropagation();
      const id = link.dataset['block'] ?? '';
      const ref = page.blockRefs.find((candidate) => candidate.id === id);
      if (ref === undefined) toast('esa referencia no nombra ningún bloque de este grafo');
      else if (callbacks.onOpenBlock === undefined) callbacks.onOpen(ref.page, gesture);
      else callbacks.onOpenBlock(ref.page, ref.id);
    });
  };

  /**
   * Cierra el viaje de cada nota al pie sobre la página ya compuesta.
   *
   * El renderizador de un fragmento no sabe si otro bloque citó la misma nota.
   * Aquí sí están todas las apariciones: reciben anclas únicas, y cada salto de
   * ida prepara la flecha para volver exactamente a la aparición pulsada.
   */
  const wireFootnotes = (root: ParentNode): void => {
    const backs = new Map<string, HTMLAnchorElement[]>();
    for (const back of root.querySelectorAll<HTMLAnchorElement>('.footnote-back[data-footnote-back]')) {
      const id = back.dataset['footnoteBack'] ?? '';
      const held = backs.get(id) ?? [];
      held.push(back);
      backs.set(id, held);
    }

    const occurrences = new Map<string, number>();
    for (const reference of root.querySelectorAll<HTMLAnchorElement>('.fnref-link[data-footnote]')) {
      const id = reference.dataset['footnote'] ?? '';
      const occurrence = (occurrences.get(id) ?? 0) + 1;
      occurrences.set(id, occurrence);
      const anchor = `fnref-${encodeURIComponent(id)}-${occurrence}`;
      reference.id = anchor;

      const returns = backs.get(id) ?? [];
      if (occurrence === 1) {
        for (const back of returns) back.href = `#${anchor}`;
      }
      reference.addEventListener('click', () => {
        for (const back of returns) back.href = `#${anchor}`;
      });
    }
  };

  /**
   * Cierra los enlaces a anclas sobre la página ya compuesta.
   *
   * Como las notas al pie, y por la misma razón: el renderizador de un fragmento
   * no sabe qué encabezados tiene la página, y hacen falta todos —en orden— para
   * numerar los que se repiten. Aquí están.
   *
   * Un ancla que ningún encabezado produce no se deja como enlace. @invariant
   * AnchorsReachTheirHeading: un enlace que no lleva a ninguna parte es un
   * enlace que miente, y en un documento importado de fuera es lo más probable
   * que haya —índices que nombran secciones que no vinieron—.
   */
  const wireAnchors = (root: ParentNode): void => {
    const headings = [...root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')];
    const named = new Map<string, HTMLElement>();
    const anchors = uniqueAnchors(headings.map((heading) => heading.textContent ?? ''));
    for (const [index, anchor] of anchors.entries()) {
      const heading = headings[index];
      if (heading === undefined || anchor === '') continue;
      // El nombre queda también en el DOM: es lo que permite que un `id` sirva
      // para lo de siempre —copiar, inspeccionar, imprimir— sin depender de esto.
      heading.id = anchor;
      named.set(anchor, heading);
    }

    for (const link of root.querySelectorAll<HTMLAnchorElement>('a.anchor[data-anchor]')) {
      const raw = link.dataset['anchor'] ?? '';
      let wanted = raw;
      try {
        // Un índice escrito fuera puede traer el ancla con los acentos cifrados.
        wanted = decodeURIComponent(raw);
      } catch {
        wanted = raw;
      }
      const heading = named.get(wanted) ?? named.get(raw) ?? null;
      if (heading === null) {
        // Se queda a la vista y deja de ser enlace: dice que ese sitio no está
        // en esta página, que es más de lo que decía llevando a ninguna parte.
        link.dataset['dangling'] = 'true';
        link.title = `«${wanted}» no nombra ningún encabezado de esta página`;
        continue;
      }
      link.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        /*
         * Arriba y no en el centro, que es como llega una referencia a un
         * bloque. Un encabezado no es el sitio al que se va: es el sitio por
         * donde empieza lo que se va a leer, y eso está debajo de él.
         */
        /*
         * De golpe y no deslizándose. Un índice salta, y la distancia entre la
         * primera entrada y la última sección de un documento largo son decenas
         * de miles de píxeles: deslizarse por ellos es un viaje de varios
         * segundos por un texto que nadie está leyendo. Medido aquí, además,
         * Chrome directamente no lo hace —un `behavior: smooth` de 23.000
         * píxeles se queda donde estaba— así que el índice no llevaba a ninguna
         * parte por una razón distinta de la que se acababa de arreglar.
         */
        heading.scrollIntoView({ block: 'start' });
        // Y el mismo destello con que se señala un bloque al llegar a él: sin
        // esto se llega y no se sabe a qué de lo que hay en pantalla se llegó.
        const row = heading.closest('.block');
        if (row === null) return;
        row.classList.add('landed');
        window.setTimeout(() => row.classList.remove('landed'), 2000);
      });
    }
  };

  const glosses = page.glosses ?? {};

  const markNativeRichPending = (row: HTMLElement, root: HTMLElement): void => {
    const pending = [...root.querySelectorAll<HTMLElement>('iframe[loading="lazy"], img[loading="lazy"]')]
      .filter((element) => !(element instanceof HTMLImageElement && element.complete));
    if (pending.length === 0) return;
    row.classList.add('rich-native-pending');
    row.setAttribute('aria-busy', 'true');
    let remaining = pending.length;
    const settled = (): void => {
      remaining -= 1;
      if (remaining > 0) return;
      row.classList.remove('rich-native-pending');
      if (!row.classList.contains('rich-pending')) row.removeAttribute('aria-busy');
    };
    for (const element of pending) {
      element.addEventListener('load', settled, { once: true });
      element.addEventListener('error', settled, { once: true });
    }
  };

  /** Contenido que, a diferencia de la prosa, usa el ancho entero del bloque. */
  const hasWideContent = (body: HTMLElement): boolean =>
    body.matches('.drawn-body') ||
    body.querySelector(
      ':is(.table-scroll, table, img, .drawn, .mermaid-figure, .mathematical-formula, code.language-mermaid, pre, .audio-block, iframe, video)',
    ) !== null;

  /**
   * La glosa comparte bloque, pero no su contenido ni su editor.
   *
   * Si todavía no existe, no deja una puerta vacía en cada renglón: se empieza
   * desde el menú del bloque. Si existe, se lee como texto y se edita pulsando
   * ese mismo texto. En poco ancho la marca sólo revela lo que ya existe.
   */
  const renderGloss = (row: HTMLElement, body: HTMLElement, block: string): (() => void) => {
    const held = glosses[block]?.content ?? '';

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = held === '' ? 'gloss-toggle empty' : 'gloss-toggle';
    toggle.innerHTML = icon('align-left');
    toggle.title = held === '' ? 'añadir glosa' : 'leer o editar glosa';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-expanded', 'false');

    const panel = document.createElement('aside');
    panel.className = held === '' ? 'block-gloss empty' : 'block-gloss';
    panel.setAttribute('aria-label', 'glosa del bloque');

    const text = document.createElement('div');
    // También es un cuerpo Markdown: comparte la gramática visual del bloque,
    // aunque su color, lugar y gesto de edición sigan siendo los de la glosa.
    text.className = 'gloss-text body';
    text.tabIndex = 0;
    text.title = 'editar glosa';
    text.setAttribute('role', 'button');
    text.setAttribute('aria-label', 'editar glosa del bloque');

    const editor = document.createElement('textarea');
    editor.className = 'gloss-editor';
    editor.value = held;
    editor.placeholder = 'Glosar este pasaje…';
    editor.rows = Math.max(1, held.split('\n').length);
    editor.setAttribute('aria-label', 'glosa del bloque');
    panel.append(text, editor);

    const paint = (content: string): void => {
      text.innerHTML = renderMarkdown(content, options);
      decorateCodeBlocks(text);
      markMissingImages(text);
      wireRemoteEmbeds(text);
      void renderMermaid(text);
    };
    paint(held);

    /**
     * Dónde cae realmente la línea base de una caja de texto.
     *
     * No se deduce del tamaño de letra: IBM Plex reserva ascenso y descenso, y
     * al reducir la glosa al 85% cambia también el reparto del leading. El
     * marcador de altura cero pregunta al propio motor tipográfico dónde puso
     * la baseline con esas métricas exactas. Así funciona igual en Safari y no
     * deja un número afinado para un solo tamaño de lectura.
     */
    const baseline = (style: CSSStyleDeclaration): number => {
      const probe = document.createElement('span');
      probe.setAttribute('aria-hidden', 'true');
      Object.assign(probe.style, {
        position: 'fixed',
        left: '-10000px',
        top: '0',
        visibility: 'hidden',
        whiteSpace: 'nowrap',
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        fontStyle: style.fontStyle,
        fontWeight: style.fontWeight,
        lineHeight: style.lineHeight,
      });
      probe.textContent = 'Hg';
      const mark = document.createElement('i');
      Object.assign(mark.style, {
        display: 'inline-block',
        width: '0',
        height: '0',
        padding: '0',
        margin: '0',
        verticalAlign: 'baseline',
      });
      probe.append(mark);
      document.body.append(probe);
      const offset = mark.getBoundingClientRect().top - probe.getBoundingClientRect().top;
      probe.remove();
      return offset;
    };

    /** La primera línea de ambas voces comparte una baseline, no sólo un top. */
    const alignBaseline = (): void => {
      const source = body.querySelector<HTMLElement>('.body-text > :first-child')
        ?? body.querySelector<HTMLElement>('.body-text')
        ?? body;
      const gloss = text.firstElementChild instanceof HTMLElement ? text.firstElementChild : text;
      const sourceTop = source.getBoundingClientRect().top - row.getBoundingClientRect().top;
      const shift = sourceTop + baseline(getComputedStyle(source)) - baseline(getComputedStyle(gloss));
      panel.style.setProperty('--gloss-top', `${shift}px`);
    };
    alignBaseline();
    void document.fonts.ready.then(alignBaseline);

    // El ancho pertenece a la columna; el alto pertenece a lo escrito. Medir
    // scrollHeight incluye también las líneas blandas producidas al envolver,
    // que contar saltos de línea no ve.
    const sizeEditor = (): void => {
      editor.style.height = 'auto';
      editor.style.height = `${editor.scrollHeight}px`;
    };

    const edit = (): void => {
      panel.classList.add('open', 'editing');
      toggle.setAttribute('aria-expanded', 'true');
      editor.value = glosses[block]?.content ?? '';
      sizeEditor();
      editor.focus();
      editor.setSelectionRange(editor.value.length, editor.value.length);
    };

    let saving = false;
    const save = async (): Promise<void> => {
      const next = editor.value;
      if (saving) return;
      if (next === (glosses[block]?.content ?? '')) {
        panel.classList.remove('editing');
        if (next === '') {
          panel.classList.remove('open');
          toggle.setAttribute('aria-expanded', 'false');
        }
        return;
      }
      saving = true;
      editor.disabled = true;
      const applied = await submitQuietly({ kind: 'set_block_gloss', block, content: next });
      editor.disabled = false;
      saving = false;
      if (!applied) return;
      glosses[block] = {
        content: next,
        createdAt: glosses[block]?.createdAt ?? Date.now(),
        updatedAt: Date.now(),
      };
      paint(next);
      panel.classList.toggle('empty', next === '');
      toggle.classList.toggle('empty', next === '');
      panel.classList.remove('editing');
      if (next === '') {
        panel.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
      }
    };

    editor.addEventListener('input', () => {
      sizeEditor();
    });
    editor.addEventListener('blur', () => void save());
    editor.addEventListener('keydown', (event) => {
      if (isTextComposing(event)) return;
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        void save();
      }
      if (event.key === 'Escape') {
        editor.value = glosses[block]?.content ?? '';
        panel.classList.remove('editing');
        if ((glosses[block]?.content ?? '') === '') {
          panel.classList.remove('open');
          toggle.setAttribute('aria-expanded', 'false');
        } else {
          text.focus();
        }
      }
    });

    text.addEventListener('click', (event) => {
      event.stopPropagation();
      const target = event.target as HTMLElement;
      const link = target.closest('a');
      if (link !== null) {
        if (link.classList.contains('wiki')) {
          event.preventDefault();
          callbacks.onNavigate?.(link.dataset['page'] ?? '');
        } else if (link.classList.contains('block-ref')) {
          event.preventDefault();
          const id = link.dataset['block'] ?? '';
          const ref = page.blockRefs.find((candidate) => candidate.id === id);
          if (ref === undefined) toast('esa referencia no nombra ningún bloque de este grafo');
          else if (callbacks.onOpenBlock === undefined) callbacks.onOpen(ref.page, 'followed_reference');
          else callbacks.onOpenBlock(ref.page, ref.id);
        }
        return;
      }
      edit();
    });
    text.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      edit();
    });

    toggle.addEventListener('click', (event) => {
      event.stopPropagation();
      const open = !panel.classList.contains('open');
      panel.classList.toggle('open', open);
      toggle.setAttribute('aria-expanded', String(open));
      if (open) text.focus();
    });

    row.append(toggle, panel);
    return edit;
  };

  const header = document.createElement('header');
  header.className = 'page-header';

  const day = isDay(page.title);
  const concept = page.concept !== undefined && page.concept !== null;
  const propertyValue = page.propertyValue !== undefined && page.propertyValue !== null;

  /*
   * El título es contenido y se edita como contenido — salvo el de un día.
   *
   * @invariant ADayIsNamedByItsDate: el título de un día no es una etiqueta
   * puesta sobre él, es su identidad. Renombrarlo movería un testimonio a una
   * fecha en la que no ocurrió, y lo escrito el martes pasaría a decir que pasó
   * el jueves. Aquí se podía: el campo se abría igual que en cualquier otra
   * página, y el dominio habría aceptado el `rename_page` sin saber que estaba
   * mintiendo sobre cuándo pasaron las cosas.
   */
  const title = document.createElement('h1');
  title.className = `page-title${day ? ' day' : ''}${concept ? ' concept' : ''}${propertyValue ? ' property-value-page' : ''}`;
  title.textContent = page.title;
  if (concept) {
    title.title = 'concepto del corpus';
  } else if (propertyValue) {
    title.title = `valor de ${page.propertyValue!.properties.map((one) => one.key).join(', ')}`;
  } else if (!day && !readOnly) {
    title.tabIndex = 0;
    title.title = 'renombrar la página';
    title.addEventListener('click', () => {
      editWrappedInPlace(title, page.title, 'el título de la página', async (next) => {
        if (next.trim() === '' || next === page.title) return true;
        return submitAndReload(
          { kind: 'rename_page', page: page.id, title: next.trim() },
          callbacks,
        );
      });
    });
  }
  const heading = document.createElement('div');
  heading.className = 'page-heading';
  const headingActions = document.createElement('div');
  headingActions.className = 'page-heading-actions';
  heading.append(title, headingActions);

  /*
   * Las propiedades acompañan al título, pero no tienen que competir con él.
   *
   * Una página suele abrirse para leer lo que dice, no para inspeccionar su
   * ficha. La ficha sigue a un gesto de distancia y el control vive junto al
   * título, que es donde se entiende qué está describiendo. Antes todo el front
   * matter quedaba desplegado siempre en la aplicación privada y escondido tras
   * el menú de tres puntos en la pública: dos interfaces para la misma cosa.
   */
  const propertiesToggle = document.createElement('button');
  propertiesToggle.type = 'button';
  propertiesToggle.className = 'properties-toggle';
  propertiesToggle.innerHTML = icon('layout-navbar-expand');
  propertiesToggle.setAttribute('aria-label', 'Mostrar propiedades');
  propertiesToggle.setAttribute('aria-expanded', 'false');
  propertiesToggle.title = 'Mostrar propiedades';
  headingActions.append(propertiesToggle);
  const readPage = document.createElement('button');
  readPage.type = 'button';
  readPage.className = 'read-page';
  readPage.hidden = readOnly;
  wireReadingButton(
    readPage,
    () => [
      ...speechParts(`page:${page.id}:title`, page.title),
      ...page.blocks.flatMap((block) =>
        speechParts(`block:${block.stableId}`, speechText(block.content, options)),
      ),
    ],
    toast,
  );
  headingActions.append(readPage);
  const presentationActions: MenuAction[] = [{
    label: 'Presentar',
    icon: 'presentation',
    run: () => void presentOutlinerPage(page, callbacks),
  }];
  header.append(heading);

  // El front matter no es decoración: son propiedades del grafo, y se editan.
  const properties = document.createElement('dl');
  properties.className = 'properties';

  const metadata = document.createElement('div');
  metadata.className = 'page-metadata';
  metadata.hidden = true;

  const chooseProperties = (open: boolean): void => {
    session.setFrontMatterOpen(open);
    applyFrontMatterMode(document, open);
  };
  propertiesToggle.addEventListener('click', () => chooseProperties(metadata.hidden));

  /*
   * Compartir no es un booleano. Una página puede pertenecer a varios espacios,
   * tener una publicación con ruta y mantener capacidades privadas revocables.
   * La fila las reúne sin convertirlas en la misma entidad.
   */
  if (!day && !readOnly) {
    const destinationsKey = document.createElement('dt');
    destinationsKey.className = 'property-key';
    destinationsKey.textContent = 'compartida en';
    const destinationsValue = document.createElement('dd');
    destinationsValue.className = 'property-value governed page-destinations';
    const badges = document.createElement('span'); badges.className = 'page-destination-badges';
    const add = document.createElement('button'); add.type = 'button'; add.className = 'page-destination-add';
    add.textContent = '+'; add.setAttribute('aria-label', 'Agregar destino'); add.title = 'Agregar destino';
    const refresh = (): void => { void drawPageDestinationBadges(badges, page.id); };
    add.addEventListener('click', () => void renderPageSharing(page.id, page.title, refresh));
    destinationsValue.append(badges, add); properties.append(destinationsKey, destinationsValue); refresh();
  }

  /*
   * Fechas de solo lectura.
   *
   * No son propiedades que alguien mantenga a mano. La creación proviene del
   * corpus original cuando hay evidencia y, si no, muestra el techo cierto de
   * entrada a Vera. La actualización sale de la última revisión real: escribir,
   * mover o cambiar propiedades la mueve sola; recuperar procedencia no.
   */
  const journalDay = (at: number): string => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Santiago',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(at));
    const value = (part: string): string => parts.find((p) => p.type === part)?.value ?? '';
    return `${value('year')}-${value('month')}-${value('day')}`;
  };
  const temporal = (label: string, at: number | null, title: string): void => {
    if (at === null) return;
    const key = document.createElement('dt');
    key.className = 'property-key';
    key.textContent = label;
    const value = document.createElement('dd');
    value.className = 'property-value governed';
    const dayLink = document.createElement('button');
    dayLink.type = 'button';
    dayLink.className = 'property-word';
    dayLink.textContent = journalDay(at);
    dayLink.title = `${title} Ir a la bitácora de ese día.`;
    dayLink.addEventListener('click', () => callbacks.onNavigate(dayLink.textContent ?? ''));
    value.append(dayLink);
    properties.append(key, value);
  };
  const derived = corpusNames();
  temporal(
    derived.created,
    page.originCreatedAt ?? page.createdAt,
    page.originCreatedAt === null
      ? 'No se recuperó una fecha anterior: ésta es la fecha cierta de entrada a Vera.'
      : 'Recuperada del corpus de origen.',
  );
  if (page.createdBy !== undefined && page.createdBy !== null) {
    const key = document.createElement('dt');
    key.className = 'property-key';
    key.textContent = 'creada en Vera por';
    const value = document.createElement('dd');
    value.className = 'property-value governed';
    value.textContent = page.createdBy.name;
    value.title = `Autoría registrada como ${page.createdBy.participant}`;
    properties.append(key, value);
  }
  temporal(
    derived.updated,
    page.lastEditedAt,
    'Derivada automáticamente de la última revisión de la página.',
  );

  // La `public::` heredada de Logseq no se dibuja: publicar se gobierna ahora
  // como pertenencia a un destino con ruta, autor y fecha. Sigue en el corpus
  // hasta que se adopte; adoptarla es un acto aparte y deliberado.
  const written = page.properties.filter((property) => property.key !== 'public');

  const outward = (raw: string): string | null => {
    const text = raw.trim();
    const candidate = /^https?:\/\//i.test(text)
      ? text
      : /^(?:www\.)?[\w.-]+\.[a-z]{2,}(?:[/:?#].*)?$/i.test(text)
        ? `https://${text}`
        : null;
    if (candidate === null) return null;
    try {
      const url = new URL(candidate);
      return /^https?:$/.test(url.protocol) ? url.href : null;
    } catch {
      return null;
    }
  };

  for (const property of written) {
    const key = document.createElement('dt');
    key.className = 'property-key';
    // La clave, tal como está escrita en la página. Sin máscara: enseñar «tipo»
    // sobre una clave que se llama `type` obliga a saberse las dos para poder
    // preguntar por ella, y la que vale es la que el corpus dice.
    key.textContent = property.key;

    /*
     * La que dice qué gobierna esta página se ve y no se toca.
     *
     * Ni la clave ni el valor son del corpus: `special-kind` es la única palabra
     * que Vera no puede dejar que se declare —es con la que encuentra la página
     * donde el corpus declara las demás— y sus valores son la junta con el
     * código, como los papeles. Ofrecer un desplegable para elegir otro sería
     * ofrecer una decisión que no existe, y quitarla dejaría a la página
     * gobernando sin decirlo.
     *
     * Se dibuja igual, y ésa es la mitad que importa: esconderla haría que la
     * página gobernase en secreto, que es peor que enseñar algo intocable. Se
     * enseña lo que decide, con su valor literal al lado, atenuada y sin ninguno
     * de los gestos que en las demás filas prometen que se puede cambiar.
     */
    if (property.key === SPECIAL_KIND) {
      const said = kindSays(property.value);
      key.classList.add('property-fixed');
      key.title = 'La palabra con que Vera reconoce una página de gobierno. La pone el programa.';

      const value = document.createElement('dd');
      value.className = 'property-value property-fixed';
      value.title = key.title;

      const what = document.createElement('span');
      what.textContent = said?.what ?? `gobierna «${property.value}»`;
      const literal = document.createElement('code');
      literal.className = 'property-literal';
      literal.textContent = property.value;
      value.append(what, literal);

      properties.append(key, value);
      continue;
    }

    if (!readOnly) {
      key.tabIndex = 0;
      key.title = 'renombrar la propiedad';
      key.addEventListener('click', () => {
        editInPlace(key, property.key, 'nombre de la propiedad', async (next) => {
          const name = next.trim();
          if (name === '' || name === property.key) return true;
          // Renombrar son dos cambios del modelo, pero una sola decisión. Antes se
          // enviaban separados y una desconexión entre ambos podía dejar la
          // propiedad borrada. El mismo lote canónico que usa el resto de Vera
          // conserva ahora el valor o no cambia nada.
          const result = await api.submitCanonicalBatch([
            { change: { kind: 'remove_property', page: page.id, propertyKey: property.key } },
            { change: { kind: 'set_property', page: page.id, propertyKey: name, propertyValue: property.value } },
          ]);
          if (result.status === 'rejected') {
            toast(result.reason);
            return false;
          }
          callbacks.onReload(null);
          return true;
        });
      });
    }

    const value = document.createElement('dd');
    value.className = 'property-value';
    if (property.valueState === 'invalid' || property.valueState === 'unlisted') {
      value.classList.add(`property-value-${property.valueState}`);
      value.title = property.valueProblem ?? 'el valor no coincide con su declaración';
    }
    const actions = document.createElement('span');
    actions.className = 'property-actions';

    const answer = async (next: string): Promise<boolean> => {
      if (next === property.value) return true;
      return submitAndReload(
        { kind: 'set_property', page: page.id, propertyKey: property.key, propertyValue: next },
        callbacks,
      );
    };

    const offered = page.domains?.[property.key] ?? [];
    const schema = property.definition;
    const typedReferences = (page.propertyReferences ?? []).filter(
      (reference) => titleKey(reference.property) === titleKey(property.key),
    );
    const field = schema?.field ?? null;
    const input = schema?.input?.trim().toLocaleLowerCase() ?? null;
    // La equivalencia es referencial por su papel, incluso si una copia antigua
    // de la página aún no conserva la definición ontológica de la propiedad.
    const equivalenceReference = titleKey(property.key) === titleKey(corpusNames().same_as_page);
    const referential = field === 'enlace' || equivalenceReference;
    const participantReference = field === 'participante';
    const participantDirectory = participantReference
      ? api.participants().catch(() => null)
      : null;
    const answers = schema?.many === true ? listedValues(property.value) : answersIn(property.value);
    const several = answers.length > 1;
    const openVocabulary = property.key === corpusNames().topic;
    const external = field === 'url' || schema === undefined ? outward(property.value) : null;
    const editValue = (): void => {
      /*
       * El outliner puede seguir montado mientras la página retenida incorpora
       * dominios canónicos. Leerlos al abrir el editor —y no al dibujar la
       * propiedad— evita que su manejador cierre para siempre sobre `[]`.
       */
      const currentOffered = page.domains?.[property.key] ?? offered;
      if (input === 'lugar' || field === 'posición geográfica') {
        void pickGeographicPosition(property.value, (next) => void answer(next));
        return;
      }
      if (participantReference && participantDirectory !== null) {
        void participantDirectory.then((directory) => {
          if (directory === null) {
            toast('no se pudo leer el padrón de participantes');
            return;
          }
          selectInPlace(
            value,
            property.value,
            `participante de ${property.key}`,
            directory.participants.map((participant) => ({
              value: participant.id,
              hint: `${participant.name} · ${participant.kind === 'human' ? 'persona' : 'agente'}`,
              disabled: participant.status !== 'active',
            })),
            answer,
          );
        });
        return;
      }
      if (input === 'selector') {
        if (schema?.many === true) {
          const selected = new Set(answers.map(titleKey));
          openBlockMenu(value, [offeredPropertyOptions(currentOffered).map((option) => ({
            label: selected.has(titleKey(option.value)) ? `${option.value} ·` : option.value,
            run: () => void answer(togglePropertyAnswer(property.value, option.value)),
          }))]);
          return;
        }
        selectInPlace(
          value,
          property.value,
          `valor de ${property.key}`,
          currentOffered.map((option) => ({
            value: option.value,
            hint: option.uses === 1 ? '1 página' : `${option.uses} páginas`,
          })),
          answer,
        );
        return;
      }
      if (input === 'texto autocomplete' || (input === null && (referential || field === 'una de' || openVocabulary || isChoosable(currentOffered)))) {
        const selected = new Set(answers.map(titleKey));
        const choicesFrom = (domain: typeof offered) => domain
          .filter((option) => !selected.has(titleKey(option.value)))
          .map((option) => ({
            value: option.value,
            hint: option.uses === 1 ? '1 página' : `${option.uses} páginas`,
          }));
        /*
         * La página aparece antes que su enriquecimiento, a propósito.
         *
         * Los dominios —incluida la lista de páginas admisibles para un enlace—
         * llegan en el segundo viaje. El outliner ya estaba dibujado entonces y
         * su manejador había cerrado sobre el arreglo vacío de la primera
         * entrega: aunque `openView.domains` se actualizara, al pulsar seguía sin
         * sugerencias. `completeInPlace.offer` existe precisamente para que una
         * lista tardía se incorpore sin bloquear el campo ni redibujar la página.
         */
        const known = currentOffered;
        const completion = completeInPlace(value, `valor de ${property.key}`, answer, {
          initial: property.value,
          choices: choicesFrom(known),
          ...(openVocabulary || schema?.many === true ? { separatedBy: ',' } : {}),
        });
        if (referential && known.length === 0) {
          void api.pageEnrichment(page.id).then((enrichment) => {
            const arrived = enrichment.domains[property.key] ?? [];
            page.domains = enrichment.domains;
            completion.offer(choicesFrom(arrived));
          }).catch(() => {
            // El campo sigue siendo escribible; el servidor validará el valor.
          });
        }
        return;
      }
      editFieldInPlace(value, property.value, `valor de ${property.key}`, field, answer, input);
    };

    if (field === 'texto') {
      const rich = document.createElement('span');
      rich.className = 'property-text-markdown';
      const empty = property.value.trim() === '';
      rich.innerHTML = empty ? 'sin valor' : renderMarkdown(property.value, options);
      if (empty) value.classList.add('property-empty');
      value.append(rich);
    } else if (property.href !== undefined) {
      const link = document.createElement('a');
      link.className = 'property-word property-internal';
      link.href = property.href;
      link.textContent = property.value;
      link.title = `ir a ${property.value}`;
      value.append(link);
    } else if (participantReference && participantDirectory !== null) {
      const profile = document.createElement('a');
      profile.className = 'property-word property-participant';
      profile.href = participantProfilePath(property.value);
      profile.textContent = property.value;
      profile.title = `abrir la ficha de ${property.value}`;
      void participantDirectory.then((directory) => {
        const participant = directory?.participants.find((candidate) => candidate.id === property.value);
        if (participant === undefined) {
          profile.classList.add('property-reference-unresolved');
          profile.title = `${property.value} no corresponde a un participante disponible`;
          return;
        }
        profile.textContent = participant.name;
        profile.title = `${participant.id} · abrir ficha operativa`;
      });
      value.append(profile);
    } else if (input === 'lugar' || field === 'posición geográfica') {
      const position = document.createElement('button');
      position.type = 'button';
      position.className = 'property-word property-geographic';
      position.textContent = property.value.trim() === '' ? 'sin posición' : property.value;
      position.title = 'elegir en el mapa';
      position.addEventListener('click', (event) => {
        event.stopPropagation();
        editValue();
      });
      value.append(position);
    } else if (external !== null) {
      const link = document.createElement('a');
      link.className = 'property-word property-external';
      link.href = external;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = property.value;
      link.title = 'abrir fuera de Vera';
      link.addEventListener('dblclick', (event) => {
        event.preventDefault();
        editValue();
      });

      /*
       * Una dirección sigue siendo enlace y sigue siendo respuesta editable.
       *
       * El doble clic sirve con ratón, pero no es un control descubrible ni un
       * gesto disponible en pantalla táctil o por teclado. La edición explícita
       * mantiene separados los dos actos: la dirección abre su destino y el
       * lápiz cambia lo que la página tiene escrito.
       */
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'property-edit';
      edit.innerHTML = icon('edit-2');
      edit.setAttribute('aria-label', `editar ${property.key}`);
      edit.title = `editar ${property.key}`;
      edit.addEventListener('click', (event) => {
        event.stopPropagation();
        editInPlace(value, property.value, `valor de ${property.key}`, answer);
      });
      value.append(link, edit);
    } else {

    /*
     * Dos preguntas distintas que estaban siendo una sola.
     *
     * La primera es si esto es una pregunta cerrada: si el corpus contesta esta
     * clave con unas pocas palabras, se contesta eligiendo de un menú. La
     * segunda es si el valor lleva varias respuestas dentro: si las lleva, cada
     * una es una palabra y cada palabra lleva a su página.
     *
     * Estaban anidadas —sólo se partía por comas dentro de la rama de
     * vocabulario— y por eso `concepto` se dibujaba como una cadena. Medido
     * sobre el corpus: mil cincuenta y una palabras distintas, y las doce más
     * usadas cubren el 19 % del uso. `concepto` es vocabulario abierto, como las
     * etiquetas: no es una pregunta cerrada y nunca lo será, y aun así sus
     * valores son varios y cada uno nombra algo que existe.
     *
     * Que una no sea la otra es lo que hace que `AAC`, `PictoNet` y `doctorado`
     * puedan seguirse por separado sin que nadie tenga que declarar un
     * vocabulario primero.
     */
    if (referential || isChoosable(offered) || several || openVocabulary) {
      /*
       * Un valor de vocabulario se contesta eligiendo y se sigue pulsando, y son
       * dos cosas distintas con dos sitios distintos.
       *
       * La palabra lleva a su página —qué es una bitácora, y todas las que hay—,
       * y el chevrón de al lado abre lo que se puede contestar. Compartir
       * destino los enfrentaría: quien sólo quiere saber qué significa
       * «bitácora» tendría que asignarla para averiguarlo. Ver @invariant
       * BothHalvesOfAPropertyAreFollowable.
       */
      /*
       * Un valor por palabra, no una cadena con comas dentro.
       *
       * Una propiedad de vocabulario puede llevar varios valores —una página es
       * varias cosas a la vez— y se guardan separados por comas, que es como el
       * corpus ya lo escribe. Dibujarlos como un solo botón los volvía una sola
       * palabra: se resaltaban juntos al pasar por encima, y pulsarlos llevaba a
       * una página llamada «entrada diaria, página especial», que no existe ni va
       * a existir.
       *
       * Aquí la coma es separador y no texto, porque los valores salen de un
       * vocabulario: ninguno lleva una coma dentro. Donde no hay vocabulario el
       * valor se deja entero, que ahí una coma sí puede ser parte de la frase.
       */
      const words = document.createElement('span');
      words.className = 'property-words';
      for (const one of answers) {
        const follow = document.createElement('button');
        follow.type = 'button';
        follow.className = 'property-word';
        follow.textContent = one;
        const reference = typedReferences.find(
          (candidate) => titleKey(candidate.targetTitle) === titleKey(one),
        );
        if (reference?.status === 'unresolved') {
          follow.classList.add('property-reference-unresolved');
          follow.title = `${one} todavía no tiene página · pulsar para crearla o abrirla`;
        } else if (reference?.status === 'incompatible') {
          follow.classList.add('property-reference-incompatible');
          const expected = reference.expectedTypes.join(' o ');
          const actual = reference.actualTypes.length === 0
            ? 'sin tipo declarado'
            : reference.actualTypes.join(', ');
          follow.title = `destino incompatible: se esperaba ${expected}; es ${actual}`;
        } else {
          follow.title = `ir a ${one}`;
        }
        follow.addEventListener('click', (event) => {
          event.stopPropagation();
          callbacks.onNavigate(one);
        });
        words.append(follow);
      }
      // Con vocabulario y sin valor queda el chevrón, pero el hueco donde irá la
      // palabra tiene que decir que está vacío: si no, la fila parece rota.
      if (words.children.length === 0) {
        const empty = document.createElement('button');
        empty.type = 'button';
        empty.className = 'property-word property-empty';
        empty.textContent = 'sin valor';
        empty.title = `escribir el valor de ${property.key}`;
        empty.addEventListener('click', (event) => {
          event.stopPropagation();
          editValue();
        });
        words.append(empty);
      }
      const follow = words;

      /*
       * El chevrón sólo donde hay de dónde elegir.
       *
       * Un vocabulario abierto —`concepto`, con mil palabras— no cabe en un menú
       * de doce, y ofrecer las doce más usadas seria decir que la respuesta esta
       * entre ellas cuando cubren el diecinueve por ciento del uso. Ahí se
       * escribe, y para eso ya están las palabras: se pulsan y se editan.
       */
      value.append(follow);

      if (isChoosable(offered)) {
        const choose = document.createElement('button');
        choose.type = 'button';
        choose.className = 'property-choose';
        choose.innerHTML = icon('chevron-down');
        choose.setAttribute('aria-label', `elegir ${property.key}`);
        choose.title = `elegir ${property.key}`;
        choose.addEventListener('click', (event) => {
          event.stopPropagation();
          // Dos grupos, porque son dos cosas: arriba el vocabulario que este
          // corpus ya usa, y debajo, separado, lo único que es un gesto de la
          // interfaz. Sin la raya, «escribir otro…» se lee como un valor más.
          openBlockMenu(choose, [
            // Un vocabulario gobernado entero; si todavía se infiere de los usos,
            // sólo su cabeza. La cola histórica de una propiedad son a menudo
            // erratas, y ofrecerlas al mismo nivel volvería a sembrarlas.
            offeredPropertyOptions(offered).map((option) => ({
              label: answers.some((one) => titleKey(one) === titleKey(option.value))
                ? `${option.value} ·`
                : option.value,
              run: () => void answer(schema?.many === true
                ? togglePropertyAnswer(property.value, option.value)
                : option.value),
            })),
            // Un vocabulario que no crece donde se usa deja de crecer, y con él
            // deja de etiquetarse. Ver @guarantee AVocabularyGrowsAtThePointOfUse.
            input === 'selector' ? [] : [
              {
                label: 'escribir otro…',
                run: editValue,
              },
            ],
          ]);
        });
        actions.append(choose);
      }
    } else {
      /*
       * Un valor vacío se dibuja con una palabra, o no se puede pulsar.
       *
       * Una propiedad nace sin valor —el nombre se escribe primero y el valor
       * después— y hasta aquí eso dejaba un `dd` sin texto: sin texto no hay caja,
       * sin caja no hay dónde hacer clic, y la propiedad recién creada se quedaba
       * sin ninguna forma de recibir su valor. Y como su clave es nueva tampoco
       * tiene vocabulario observado, así que el chevrón que salva el otro caso
       * tampoco aparecía. Callejón sin salida, en el gesto más común.
       *
       * El texto suplente es del hueco y no del valor: se enseña, se puede pulsar,
       * y lo que se abre para escribir sigue empezando vacío.
       */
      const empty = property.value.trim() === '';
      value.textContent = empty ? 'sin valor' : property.value;
      if (empty) value.classList.add('property-empty');
      value.tabIndex = 0;
      value.title = empty ? 'escribir el valor' : 'editar el valor';
      value.addEventListener('click', () => {
        editValue();
      });
    }
    }

    // Editar siempre tiene un gesto visible. El valor puede navegar —referencia
    // o URL— y por eso no se le vuelve a cargar además la responsabilidad de
    // revelar cómo se corrige.
    if (!readOnly) {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'property-edit property-edit-visible';
      edit.innerHTML = icon(field === 'posición geográfica' ? 'map' : field === 'fecha' ? 'calendar' : 'edit-2');
      edit.setAttribute('aria-label', field === 'fecha' ? `elegir fecha para ${property.key}` : `editar ${property.key}`);
      edit.title = field === 'posición geográfica'
        ? `elegir ${property.key} en el mapa`
        : field === 'fecha'
          ? `elegir fecha para ${property.key}`
          : `editar ${property.key}`;
      edit.addEventListener('click', (event) => {
        event.stopPropagation();
        editValue();
      });
      actions.append(edit);

    /*
     * El tipo de un día no se ofrece para quitar.
     *
     * rule ADayKeepsItsKind lo rechaza en el dominio, así que dibujar la cruz
     * sería ofrecer algo que el servidor va a negar. El valor sigue siendo
     * editable: lo que no se puede es dejar al día sin decir que es un día.
     */
      if (!(day && property.key === 'type')) {
        const drop = document.createElement('button');
        drop.type = 'button';
        drop.className = 'property-drop';
        drop.innerHTML = icon('x');
        drop.setAttribute('aria-label', `quitar ${property.key}`);
        drop.title = `quitar ${property.key}`;
        drop.addEventListener('click', async (event) => {
          event.stopPropagation();
          if (!await veraConfirm(
            `Se va a quitar la propiedad «${property.key}» de «${page.title}».\n\n` +
            'Su valor y la operación quedarán en el Registro de Actividad, desde donde puede restaurarse.\n\n' +
            '¿Quitarla?', true,
          )) return;
          void submitAndReload(
            { kind: 'remove_property', page: page.id, propertyKey: property.key },
            callbacks,
          );
        });
        actions.append(drop);
      }
    }

    if (actions.children.length > 0) value.append(actions);

    properties.append(key, value);
  }

  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'property-add';
  add.textContent = '+ propiedad';
  /*
   * Poner una propiedad: primero las que esta clase de cosa espera.
   *
   * La ontología declara qué propiedades constituyen a un «Proyecto» o a una
   * «Persona» —ver [[Objetos]]— y aquí eso sirve para algo: lo que le falta a
   * esta página se ofrece primero y por su nombre. No se exige nada. Casi nada
   * de lo que uno escribe nace completo, y una memoria que pidiera la ficha
   * llena antes de dejar escribir obligaría a saber el final antes de empezar.
   * @guarantee TheShapeIsSaidAndNeverEnforced.
   */
  /*
   * Se abre el campo ya, y las opciones llegan cuando llegan.
   *
   * Antes se pedía la ontología primero y el menú salía al contestar el
   * servidor: entre pulsar y poder hacer algo había una petición, y quien pulsa
   * `+ propiedad` normalmente ya sabe qué va a escribir. Ahora el campo está
   * enfocado en el mismo gesto, escribir funciona desde el primer instante y la
   * lista aparece debajo cuando el servidor conteste. Si no contesta —o no hay
   * servidor— se escribe igual, que es lo que siempre se pudo hacer.
   */
  add.addEventListener('click', () => {
    /*
     * Mientras se nombra, la fila entera y sin columna de valor.
     *
     * Una propiedad que todavía no tiene nombre tampoco tiene valor, así que la
     * columna derecha no tiene nada que enseñar: el campo abarca las dos y la
     * lista que cuelga de él mide lo mismo que él. Antes ocupaba sólo la columna
     * del nombre —que mide lo que mide la palabra más larga— y la lista salía
     * más ancha que su propio campo, sobresaliendo por la derecha con un escalón
     * que la hacía parecer de otra cosa.
     *
     * Ninguna fila que ya tenga nombre cambia: esto vale sólo para la que se
     * está escribiendo, y desaparece con ella.
     */
    const key = document.createElement('dt');
    key.className = 'property-key property-naming';
    properties.append(key);

    const put = async (next: string): Promise<boolean> => {
      const said = next.trim();
      if (said === '') {
        key.remove();
        return true;
      }
      // Nace con valor vacío; el valor se escribe en el siguiente clic. El
      // dominio acepta una propiedad sin valor, así que no hace falta inventarlo.
      return submitAndReload(
        { kind: 'set_property', page: page.id, propertyKey: said, propertyValue: '' },
        callbacks,
      );
    };

    // Salir sin escribir nada retira la fila que se había preparado. Antes se
    // quedaba puesta y vacía: no se veía, pero estaba, y ocupaba una fila del
    // `dl` hasta la próxima vez que la página se rehiciera.
    const field = completeInPlace(key, 'nombre de la propiedad', put, {
      onCancel: () => key.remove(),
    });

    void api
      .ontology()
      .then((said) => {
        const names = corpusNames();
        const kind = page.properties.find((one) => one.key === names.kind)?.value.trim() ?? '';
        const object = said.objects.find((one) => one.name.toLowerCase() === kind.toLowerCase());
        const here = new Set(page.properties.map((one) => one.key.trim().toLowerCase()));

        /*
         * Primero lo que a esta clase de cosa le falta.
         *
         * La ontología declara qué propiedades constituyen a un «Proyecto» o a
         * una «Persona» —ver [[Objetos]]— y aquí eso sirve para algo. No se
         * exige nada: casi nada de lo que uno escribe nace completo, y una
         * memoria que pidiera la ficha llena antes de dejar escribir obligaría a
         * saber el final antes de empezar. @guarantee
         * TheShapeIsSaidAndNeverEnforced.
         */
        const missing: Choice[] = (object?.properties ?? [])
          .filter((one) => !here.has(one.toLowerCase()))
          .map((one) => ({ value: one, hint: `le falta a ${object?.name ?? kind}`, first: true }));
        const asked = new Set(missing.map((one) => one.value.toLowerCase()));

        /*
         * Y detrás, todo lo demás por cuánto se usa: lo declarado y lo que el
         * corpus escribe sin declarar, en la misma lista.
         *
         * Estaban separados y sólo se ofrecían las declaradas, con lo que el
         * menú era a la vez demasiado largo y ciego: de las treinta y tres
         * declaradas aquí, diecisiete no se usan en ninguna página, mientras que
         * ochenta y seis claves que el corpus sí usa no se ofrecían nunca. Se
         * buscaba una propiedad escrita hace meses y no aparecía.
         *
         * Cada una dice de dónde viene. Que `bibliografia` salga con una sola
         * página al lado de `bibliografía` con treinta es lo que permite darse
         * cuenta en el momento de elegir, que es cuando se puede hacer algo.
         */
        const said_ = (uses: number): string => (uses === 1 ? '1 página' : `${uses} páginas`);
        // El uso viaja aparte del renglón: ordena la lista y no se dibuja como
        // tal, porque en la pantalla ya está dentro de la aclaración.
        type Ranked = Choice & { uses: number };
        const declared: Ranked[] = said.properties
          .filter((one) => !here.has(one.name.toLowerCase()) && !asked.has(one.name.toLowerCase()))
          .map((one) => ({
            value: one.name,
            hint:
              one.uses === 0
                ? `${one.field ?? 'declarada'} · sin usar todavía`
                : `${one.field ?? 'declarada'} · ${said_(one.uses)}`,
            uses: one.uses,
          }));
        const undeclared: Ranked[] = said.undeclared
          .filter((one) => !here.has(one.key.toLowerCase()) && !asked.has(one.key.toLowerCase()))
          .map((one) => ({
            value: one.key,
            hint: `sin declarar · ${said_(one.uses)}`,
            uses: one.uses,
          }));

        const rest = [...declared, ...undeclared].sort(
          (a, b) => b.uses - a.uses || a.value.localeCompare(b.value, 'es'),
        );

        field.offer([...missing, ...rest]);
      })
      .catch(() => {
        // Sin ontología se escribe a ciegas, que es exactamente lo que se hacía
        // antes de que hubiera ninguna. El campo ya está abierto.
      });
  });


  /*
   * Un día no lleva front matter: lleva su fecha. Pero sí lleva propiedades.
   *
   * Antes se le retiraba `+ propiedad` para no repetir aparato encima de cada
   * jornada. El coste apareció en cuanto alguien quitó el tipo de un día: la
   * página quedaba sin ninguna forma de devolvérselo, porque el único sitio
   * desde el que se pone una propiedad era el botón que no se dibujaba. Una
   * puerta que sólo abre hacia fuera.
   *
   * Ver @guarantee TheKindIsRestorableWhereItIsRemovable: ninguna superficie
   * puede ofrecer quitar sin ofrecer poner. Lo que sigue fuera del día es la
   * marca de visibilidad, que no es una acción sino un estado.
   */
  metadata.append(properties);
  if (!readOnly) metadata.append(add);
  if (!readOnly && !special) {
    /*
     * La plantilla se inspecciona donde se editan sus respuestas.
     *
     * Antes sólo influía en el menú de «+ propiedad»: para saber qué faltaba
     * había que comenzar a añadir algo. La ficha deja presentes las preguntas
     * de la plantilla, incluso vacías, sin convertirlas en una validación
     * obligatoria. Las relaciones se administran sólo en el registro del pie.
     */
    void api.ontology().then((ontology) => {
      if (!metadata.isConnected) return;
      const inspector = renderTemplateInspector(
        page,
        ontology,
        corpusNames().kind,
        (change) => submitAndReload(change, callbacks),
        {
          canAskLibrarian: callbacks.canAskLibrarian === true,
          dayKind: corpusNames().day,
          onReload: () => callbacks.onReload(null),
        },
      );
      metadata.append(inspector);
    }).catch(() => undefined);
  }
  header.append(metadata);
  applyFrontMatterMode(header, session.frontMatterOpen());

  /*
   * Lo que se puede hacer con la página entera, en un menú.
   *
   * Sacar algo del documento —copiarlo, descargarlo, imprimirlo— es una
   * familia que va a crecer, y cada miembro puesto a la vista le quita sitio a
   * lo que la página dice. Lo que queda fuera del menú es `+ propiedad`, que no
   * saca nada sino que escribe, y la marca de visibilidad, que no es una acción
   * sino un estado y por eso se lee de un vistazo.
   */
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'page-more';
  more.setAttribute('aria-label', 'Más de esta página');
  more.setAttribute('aria-haspopup', 'menu');
  more.title = 'Más de esta página';
  more.innerHTML = icon('more-vertical');
  headingActions.append(more);
  more.addEventListener('click', (event) => {
    event.stopPropagation();
    if (readOnly) {
      openBlockMenu(more, [[
        ...(callbacks.canAskLibrarian === true ? [{
          label: librarianActor(callbacks.librarianName).requestLabel,
          icon: 'message-square',
          run: () => void askLibrarian(page, null, callbacks),
        } satisfies MenuAction] : []),
        {
          label: session.frontMatterOpen() ? 'ocultar propiedades' : 'mostrar propiedades',
          run: () => {
            chooseProperties(!session.frontMatterOpen());
          },
        },
        ...presentationActions,
        {
          label: 'Copiar el Markdown de la página',
          icon: 'copy',
          run: () => void copyPageMarkdown(page.id),
        },
        {
          label: 'Descargar como .md',
          icon: 'download',
          run: () => void downloadPage(page),
        },
        {
          label: 'Exportar a PDF',
          icon: 'file-text',
          run: () => void downloadPdf(page, toast),
        },
      ]]);
      return;
    }
    const declaredKind = page.properties.find((property) =>
      titleKey(property.key) === titleKey(corpusNames().kind))?.value.trim() ?? '';
    // Un solo grupo, todavía: el de la página no se ha ordenado ni se le han
    // puesto iconos, y media reforma se ve peor que ninguna.
    openBlockMenu(more, [
      [
      /*
       * Deshacer lo último, también desde aquí.
       *
       * Con Ctrl+Z fuera del editor y con este renglón, que es donde va a
       * buscarlo quien no se sabe los atajos. Lo mismo por dos puertas y no dos
       * cosas parecidas: las dos llaman a lo mismo.
       */
      {
        label: 'Deshacer lo último',
        icon: 'corner-up-left',
        run: () => void callbacks.onUndo?.('deshacer'),
      },
      {
        label: 'Rehacer',
        icon: 'corner-up-right',
        run: () => void callbacks.onUndo?.('rehacer'),
      },
      ...((page.objectTemplates ?? []).filter((one) => one.composition?.ordered === true).length === 0 ? [] : [{
        /*
         * Declarar que el orden de esta página es un argumento, o retirarlo.
         *
         * No hay acto de creación de recorridos: hay una propiedad, y la escribe
         * quien escribe cualquier propiedad. Poner la propiedad no reordena
         * nada, no crea bloques y no cambia el mapa de nadie; lo único que
         * cambia es que a partir de ahí el orden se puede leer como ruta, porque
         * alguien ha dicho que era a propósito.
         * @invariant DeclaringNoticesAndDoesNotCreate.
         *
         * Y retirarlo deja el texto. Un argumento que uno ya no sostiene sigue
         * siendo una página que dice lo que decía; lo único que se retira es la
         * afirmación de que su orden hay que leerlo como ruta. Tiene que ser
         * barato o nadie lo retiraría nunca.
         * @invariant RetiringDestroysNothing.
         */
        label: trail === null
          ? `Leer su orden como ${(page.objectTemplates ?? []).find((one) => one.composition?.ordered === true)?.name ?? 'composición'}`
          : 'Dejar de leerlo como composición',
        icon: 'steps-1',
        ...(special ? { blocked: 'una página especial gobierna Vera y no se lee como recorrido' } : {}),
        run: () => {
          void submitQuietly(
            trail === null
              ? {
                  kind: 'set_property',
                  page: page.id,
                  propertyKey: corpusNames().kind,
                  propertyValue: (page.objectTemplates ?? []).find((one) => one.composition?.ordered === true)?.name ?? '',
                }
              : { kind: 'remove_property', page: page.id, propertyKey: corpusNames().kind },
          ).then((applied) => {
            if (applied) callbacks.onReload(null);
          });
        },
      } satisfies MenuAction]),
      {
        label: 'Compartir esta página',
        icon: 'affiliate',
        run: () => void renderPageSharing(page.id, page.title),
      },
      ...(declaredKind === '' ? [] : [{
        label: 'Formatear esta página',
        icon: 'align-left',
        run: () => void formatPageWithLibrarian(page, declaredKind, callbacks),
      } satisfies MenuAction]),
      {
        label: librarianActor(callbacks.librarianName).requestLabel,
        icon: 'message-square',
        run: () => void askLibrarian(page, null, callbacks),
      },
      ...presentationActions,
      {
        label: 'Copiar el Markdown de la página',
        icon: 'copy',
        run: () => void copyPageMarkdown(page.id),
      },
      ...(callbacks.onExternalEditPage === undefined ? [] : [{
        label: 'Editar en aplicación externa',
        icon: 'external-link',
        run: () => void callbacks.onExternalEditPage?.(page),
      } satisfies MenuAction]),
      {
        label: 'Descargar como .md',
        icon: 'download',
        run: () => void downloadPage(page),
      },
      {
        /*
         * El PDF lo compone el servidor y aquí sólo se descarga.
         *
         * Pedirle al navegador que imprima dejaba el resultado en manos de quien
         * lo pidiera. Lo que se guarda tiene que ser siempre el mismo documento.
         */
        label: 'Exportar a PDF',
        icon: 'file-text',
        run: () => void downloadPdf(page, toast),
      },
      {
        label: 'Eliminar la página',
        icon: 'trash-2',
        ...(special ? { blocked: 'las páginas especiales son parte permanente del gobierno de Vera' } : {}),
        run: () => void deletePage(page, callbacks),
      },
      ],
    ]);
  });
  container.append(header);

  const workbench = renderArgumentWorkbenchBand(
    page,
    corpusNames().kind,
    readOnly,
    async (phase) => compositionTemplate === null
      ? false
      : submitArgumentMaturity(page, compositionTemplate, phase, callbacks),
  );
  if (workbench !== null) header.after(workbench);

  /*
   * Si esta página gobierna una conexión, su panel va aquí: debajo de lo que la
   * página dice de sí misma y encima de lo que tenga escrito.
   *
   * Se pide después de dibujar y no antes porque el estado de la clave vive
   * fuera del corpus —no viaja con la página— y esperarlo para enseñar el texto
   * dejaría la página en blanco mientras tanto. Ver service-page.ts.
   */
  if (!readOnly && isServicePage(page.properties)) {
    void renderService(page.id, toast, (change) =>
      submitQuietly(change).then((applied) => {
        if (applied) callbacks.onReload(null);
        return applied;
      }),
    ).then((panel) => {
      if (panel !== null) header.after(panel);
    });
  }

  if (!readOnly && isPublicationPage(page.properties)) {
    void renderPublicationPage().then((panel) => {
      header.after(panel);
    });
  }

  /*
   * Y si la página dice que su orden es un argumento, su cinta va aquí.
   *
   * Encima del texto y no en su lugar: el recorrido se compone escribiendo, así
   * que el texto tiene que seguir siendo el texto. Ver trail-page.ts.
   */
  const trail = page.trail ?? null;
  const marks: Map<string, TrailMark> = trail === null
    ? new Map()
    : trailMarks(trail);
  if (trail !== null) {
    container.classList.add('is-trail');
    header.after(renderTrailBand(trail));
  }

  const list = document.createElement('div');
  list.className = 'blocks';
  container.append(list);

  if (isEmbeddingsPage(page.properties)) {
    const made = renderEmbeddingsGovernance(page, callbacks);
    list.before(made.element);
    queueMicrotask(() => {
      for (const block of made.declaring) {
        list.querySelector<HTMLElement>(`[data-id="${CSS.escape(block)}"]`)?.remove();
      }
    });
  }

  if (isActivityPage(page.properties)) {
    list.hidden = true;
    const restore = async (changes: readonly Change[]): Promise<boolean> => {
      for (const change of changes) {
        try {
          const result = await api.submitConfirmed(change);
          if (result.status === 'rejected') {
            toast(`rechazado: ${result.reason}`);
            return false;
          }
        } catch {
          toast('sin conexión con el servidor');
          return false;
        }
      }
      toast('página restaurada');
      callbacks.onChanged();
      return true;
    };
    void renderActivityPage(restore, toast).then((made) => list.before(made));
  }

  if (isGovernancePage(page.properties)) {
    void renderGovernanceIndex(page.id, (title) => callbacks.onOpen(title, 'followed_reference'))
      .then((made) => list.before(made));
  }

  /*
   * Si esta página declara de qué está hecho el corpus, sus fichas se dibujan
   * como una tabla y no como bloques sueltos.
   *
   * La lista se esconde hasta saberlo. La ontología se pide al servidor y llega
   * un instante después de dibujarse la página; enseñar entretanto los catorce
   * bloques para retirarlos en cuanto conteste haría parpadear la página entera
   * cada vez que se abre. Un blanco corto es menos ruidoso que un salto, y si la
   * petición falla la lista vuelve con todos sus bloques, que es exactamente lo
   * que la página era antes de que esto existiera.
   */
  /*
   * Y si es la página de la puerta MCP, sus conexiones son otra tabla.
   *
   * Se dibuja como la de la ontología y por el mismo motivo: las filas son los
   * bloques que declaran, así que los bloques se retiran y la tabla ocupa su
   * sitio. Ver mcp-page.ts.
   */
  if (isConnectionsPage(page.properties)) {
    list.hidden = true;
    void renderConnections(
      (change) =>
        submitQuietly(change).then((applied) => {
          if (applied) callbacks.onReload(null);
          return applied;
      }),
      toast,
      (title) => callbacks.onOpen(title, 'followed_reference'),
    ).then((made) => {
      list.hidden = false;
      if (made === null) return;
      const rows = [...list.querySelectorAll<HTMLElement>('.block')].filter((row) =>
        made.declaring.has(row.dataset['id'] ?? ''),
      );
      const anchor = rows[0]
        ?? list.querySelector<HTMLElement>('[data-id="block:starter-connections-list"]')
        ?? list.firstElementChild;
      if (anchor === null) list.append(made.element);
      else anchor.before(made.element);
      for (const row of rows) row.remove();
    });
  }

  const governing = governingKind(page.properties);
  if (governing !== null) {
    list.hidden = true;
    void renderGoverning(
      governing,
      async (change) => {
        /*
         * La tabla ya proyectó el gesto en su celda y `api.submit` lo aplicó a
         * la réplica local. Reconstruir la página aquí consultaba `/ontology`
         * antes de que la bandeja terminara de sincronizar: reaparecía el valor
         * anterior, saltaba el scroll y se perdía el foco. El mismo cambio
         * despierta al mapa; el transporte canónico continúa por detrás.
         */
        const applied = await submitQuietly(change);
        if (applied) {
          document.dispatchEvent(new CustomEvent('vera:ontology-local-change', {
            detail: { change },
          }));
        }
        return applied;
      },
      (page) => callbacks.onOpen(page, 'followed_reference'),
      page.id,
    ).then((made) => {
      list.hidden = false;
      if (made === null) return;
      // Las tres páginas son una sola superficie facetada. Su navegación vive
      // junto al título de la página; la tabla conserva debajo la declaración.
      const facets = made.element.querySelector<HTMLElement>('.governing-facets');
      if (facets !== null) header.after(facets);
      // Los bloques que declaran ya están dibujados: se retiran, y la tabla
      // ocupa el sitio del primero para que quede donde el documento la tenía.
      const rows = [...list.querySelectorAll<HTMLElement>('.block')].filter((row) =>
        made.declaring.has(row.dataset['id'] ?? ''),
      );
      rows[0]?.before(made.element);
      for (const row of rows) row.remove();
      // Un bloque rector recién creado se vuelve fila de la tabla. Si no
      // trasladamos también el foco, parece desaparecer justo cuando se quiere
      // seguir completando. En Relaciones, continuar significa declarar la
      // inversa; desde ahí Tab recorre dominio, rango y los demás atributos.
      if (focus !== null && made.declaring.has(focus.block)) {
        const governed = made.element.querySelector<HTMLElement>(
          `[data-block="${CSS.escape(focus.block)}"]`,
        );
        governed?.classList.add('governing-row-revealed');
        governed?.scrollIntoView({ block: 'center', inline: 'nearest' });
        if (governing === 'relations') {
          governed?.querySelector<HTMLElement>('td.governing-col-2[tabindex="0"]')
            ?.focus({ preventScroll: true });
        }
      }
    });
  }

  const renderProcess = (host: HTMLElement, node: Node): void => {
    const invocation = readProcessBlock(node.block.content);
    if (invocation === null) return;
    const state = processState(node.block.stableId);
    const invocationProperties = page.blockProperties?.[node.block.stableId] ?? [];
    const acceptedOutput = invocationProperties.find((property) =>
      property.key.trim().toLowerCase() === 'salida del proceso',
    )?.value ?? null;
    if (state.phase === 'idle' && acceptedOutput !== null) state.phase = 'accepted';
    const input = page.blocks.find((candidate) => candidate.stableId === invocation.input);
    host.className = 'process-block';
    host.innerHTML = '';

    const header = document.createElement('div');
    header.className = 'process-header';
    const identity = document.createElement('div');
    identity.className = 'process-identity';
    const presentation = presentationOf(invocation);
    const pictos = invocation.definition === 'pictos/frase-visual';
    const pictosStep = invocation.definition.startsWith('pictos/') && !pictos;
    // Nombre y familia vienen del contenido del bloque: entran como texto, nunca como marcado.
    identity.innerHTML = '<span class="process-mark" aria-hidden="true">λ</span><span><small></small><strong></strong></span>';
    identity.querySelector('small')!.textContent = `/proceso · ${presentation.family}`;
    identity.querySelector('strong')!.textContent = presentation.name;
    const inputLabel = document.createElement('span');
    inputLabel.className = 'process-input';
    inputLabel.textContent = input === undefined
      ? 'entrada no disponible'
      : `entrada «${input.content.trim().replace(/\s+/g, ' ').slice(0, 42)}»`;
    const status = document.createElement('span');
    status.className = `process-status process-${state.phase}`;
    status.textContent = state.phase === 'idle' ? `Sin ejecutar · v${invocation.version}`
      : state.phase === 'running' ? 'Ejecutando…'
      : state.phase === 'proposed' ? `Propuesta lista · ${Math.round(state.result?.durationMs ?? 0)} ms`
      : state.phase === 'accepted' ? `Salida aceptada${acceptedOutput === null ? '' : ` · ${acceptedOutput}`}`
      : state.error ?? 'Falló';
    const run = document.createElement('button');
    run.type = 'button';
    run.className = 'process-run';
    run.textContent = state.phase === 'accepted' ? 'Ejecutar de nuevo' : state.phase === 'failed' ? 'Reintentar' : '▶ Ejecutar';
    run.disabled = input === undefined || state.phase === 'running';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'process-toggle';
    toggle.innerHTML = icon('chevron-down');
    toggle.classList.toggle('open', state.open);
    toggle.setAttribute('aria-label', state.open ? 'plegar mesa de proceso' : 'abrir mesa de proceso');
    toggle.setAttribute('aria-expanded', String(state.open));
    header.append(identity, inputLabel, status, run, toggle);
    host.append(header);

    const redraw = (): void => renderProcess(host, node);
    toggle.addEventListener('click', (event) => {
      event.stopPropagation();
      state.open = !state.open;
      redraw();
    });

    const execute = (): void => {
      if (input === undefined || state.phase === 'running') return;
      state.open = true;
      state.phase = 'running';
      state.result = null;
      state.error = null;
      state.attempt += 1;
      redraw();
      void executeProcess(invocation, input.content).then((result) => {
        state.result = result;
        state.phase = 'proposed';
        redraw();
      }).catch((problem: unknown) => {
        state.phase = 'failed';
        state.error = problem instanceof Error ? problem.message : 'el proceso falló';
        redraw();
      });
    };
    run.addEventListener('click', (event) => { event.stopPropagation(); execute(); });

    if (state.open) {
      const table = document.createElement('div');
      table.className = 'process-table';
      const waiting = state.phase === 'idle' ? 'Espera la ejecución.'
        : state.phase === 'running' ? (presentation.executor === 'participant:local-model' ? 'El modelo está proponiendo una posibilidad…' : 'Vera está transformando la entrada…')
        : state.phase === 'failed' ? state.error ?? 'Falló' : 'Todavía no hay salida.';
      const station = (title: string): { root: HTMLElement; body: HTMLElement } => {
        const root = document.createElement('section');
        root.className = 'process-station';
        const heading = document.createElement('h4');
        heading.textContent = title;
        const body = document.createElement('div');
        body.className = 'process-station-content';
        root.append(heading, body);
        table.append(root);
        return { root, body };
      };
      const entry = station('1 · Entrada');
      entry.body.textContent = input?.content ?? 'Bloque no disponible';
      if (input !== undefined) {
        const edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'process-edit-input';
        edit.textContent = 'Editar bloque de entrada';
        edit.addEventListener('click', (event) => {
          event.stopPropagation();
          callbacks.onReload({ block: input.stableId, at: input.content.length });
        });
        entry.body.append(edit);
      }

      const plan = state.result?.pictos;
      if (pictos && state.phase === 'proposed' && plan !== undefined && state.result !== null) {
        const adjust = (next: PictosPlan, control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): void => {
          for (const editor of table.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea')) {
            editor.disabled = true;
          }
          const previous = state.result;
          if (previous === null) return;
          void composePictos(next, previous).then((result) => {
            state.result = result;
            redraw();
          }).catch((problem: unknown) => {
            for (const editor of table.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea')) {
              editor.disabled = false;
            }
            control.disabled = false;
            toast(problem instanceof Error ? problem.message : 'no se pudo recomponer');
          });
        };
        const clone = (): PictosPlan => structuredClone(plan);

        const understand = station('2 · Comprender');
        const act = document.createElement('select');
        act.setAttribute('aria-label', 'acto de habla');
        for (const value of ['directive', 'statement', 'question', 'expression'] as const) {
          const option = document.createElement('option');
          option.value = value;
          option.textContent = value;
          option.selected = plan.speechAct === value;
          act.append(option);
        }
        act.addEventListener('change', () => {
          const next = clone();
          next.speechAct = act.value as PictosPlan['speechAct'];
          adjust(next, act);
        });
        understand.body.append(act);
        plan.elements.forEach((element, index) => {
          const row = document.createElement('label');
          row.className = 'process-role-editor';
          const role = document.createElement('span');
          role.textContent = element.role;
          const label = document.createElement('input');
          label.value = element.label;
          label.setAttribute('aria-label', `nombre de ${element.role}`);
          label.addEventListener('change', () => {
            const next = clone();
            const target = next.elements[index];
            if (target === undefined) return;
            target.label = label.value;
            adjust(next, label);
          });
          const symbol = document.createElement('select');
          symbol.setAttribute('aria-label', `símbolo de ${element.role}`);
          for (const value of PICTOS_SYMBOLS) {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = value;
            option.selected = element.symbol === value;
            symbol.append(option);
          }
          symbol.addEventListener('change', () => {
            const next = clone();
            const target = next.elements[index];
            if (target === undefined) return;
            target.symbol = symbol.value;
            adjust(next, symbol);
          });
          row.append(role, label, symbol);
          understand.body.append(row);
        });

        const compose = station('3 · Componer');
        const composition = document.createElement('textarea');
        composition.value = plan.composition;
        composition.rows = 3;
        composition.setAttribute('aria-label', 'decisión de composición');
        composition.addEventListener('change', () => {
          const next = clone();
          next.composition = composition.value;
          adjust(next, composition);
        });
        compose.body.append(composition);

        const produce = station('4 · Producir');
        const title = document.createElement('input');
        title.value = plan.title;
        title.setAttribute('aria-label', 'título de la frase visual');
        const description = document.createElement('textarea');
        description.value = plan.description;
        description.rows = 4;
        description.setAttribute('aria-label', 'descripción accesible');
        title.addEventListener('change', () => {
          const next = clone();
          next.title = title.value;
          adjust(next, title);
        });
        description.addEventListener('change', () => {
          const next = clone();
          next.description = description.value;
          adjust(next, description);
        });
        produce.body.append(title, description);
      } else if (pictosStep) {
        const transform = station(`2 · ${presentation.name}`);
        transform.body.textContent = state.phase === 'proposed'
          ? `${presentation.inputKind} → ${presentation.outputKind}. La salida propuesta está lista para revisar.`
          : `${presentation.inputKind} → ${presentation.outputKind}. ${waiting}`;
      } else {
        const stages: readonly [string, string][] = state.result?.stages ?? [
          ['2 · Estructurar', state.phase === 'proposed' ? 'Líneas, oraciones, palabras y medidas.' : waiting],
          ['3 · Proponer', state.phase === 'proposed' ? 'La salida está lista para revisión.' : waiting],
        ];
        for (const [title, content] of stages) {
          const made = station(title);
          made.body.textContent = content.length > 260 ? `${content.slice(0, 260)}…` : content;
        }
      }
      host.append(table);
    }

    if (state.phase === 'proposed' && state.result !== null) {
      const proposal = document.createElement('div');
      proposal.className = 'process-proposal';
      const label = document.createElement('small');
      label.textContent = `PROPUESTA PROVISIONAL · ejecución ${state.attempt}`;
      const preview = document.createElement('div');
      preview.className = 'process-proposal-preview';
      preview.innerHTML = renderMarkdown(state.result.content, options);
      decorateCodeBlocks(preview);
      const actions = document.createElement('div');
      actions.className = 'process-proposal-actions';
      const accept = document.createElement('button');
      accept.type = 'button';
      accept.className = 'process-accept';
      accept.textContent = 'Aceptar';
      const regenerate = document.createElement('button');
      regenerate.type = 'button';
      regenerate.textContent = '↻ Regenerar';
      actions.append(accept, regenerate);
      proposal.append(label, preview, actions);
      host.append(proposal);
      regenerate.addEventListener('click', (event) => { event.stopPropagation(); execute(); });
      accept.addEventListener('click', (event) => {
        event.stopPropagation();
        const output = mint('block');
        accept.disabled = true;
        void api.submitCanonicalBatch([
          { change: { kind: 'create_block', stableId: output, page: page.id, parent: node.block.parent, position: node.block.position + 1, content: state.result?.content ?? '' } },
          { change: { kind: 'set_property', block: output, propertyKey: 'proceso', propertyValue: invocation.definition } },
          { change: { kind: 'set_property', block: output, propertyKey: 'versión del proceso', propertyValue: String(invocation.version) } },
          { change: { kind: 'set_property', block: output, propertyKey: 'entrada del proceso', propertyValue: `((${invocation.input}))` } },
          { change: { kind: 'set_property', block: output, propertyKey: 'revisión de entrada', propertyValue: state.result?.inputRevision ?? '' } },
          { change: { kind: 'set_property', block: output, propertyKey: 'ejecutor del proceso', propertyValue: state.result?.executor ?? presentation.executor } },
          ...(state.result?.requestId === undefined ? [] : [{ change: { kind: 'set_property' as const, block: output, propertyKey: 'solicitud del proceso', propertyValue: state.result.requestId } }]),
          ...(state.result?.processVersion === undefined ? [] : [{ change: { kind: 'set_property' as const, block: output, propertyKey: 'versión del ejecutor', propertyValue: state.result.processVersion } }]),
          ...(state.result?.schemaId === undefined ? [] : [{ change: { kind: 'set_property' as const, block: output, propertyKey: 'schema de salida', propertyValue: state.result.schemaId } }]),
          ...(state.result?.schemaVersion === undefined ? [] : [{ change: { kind: 'set_property' as const, block: output, propertyKey: 'versión del schema', propertyValue: state.result.schemaVersion } }]),
          ...(state.result?.model === undefined ? [] : [{ change: { kind: 'set_property' as const, block: output, propertyKey: 'modelo ejecutor', propertyValue: state.result.model } }]),
          { change: { kind: 'set_property', block: node.block.stableId, propertyKey: 'salida del proceso', propertyValue: `((${output}))` } },
          { change: { kind: 'set_property', block: node.block.stableId, propertyKey: 'última ejecución', propertyValue: String(state.attempt) } },
          { change: { kind: 'set_property', block: node.block.stableId, propertyKey: 'duración del proceso', propertyValue: `${Math.round(state.result?.durationMs ?? 0)} ms` } },
        ]).then((result) => {
          if (result.status === 'rejected') {
            accept.disabled = false;
            toast(`no se pudo aceptar: ${result.reason}`);
            return;
          }
          state.phase = 'accepted';
          state.result = null;
          callbacks.onReload(null);
        }).catch(() => {
          accept.disabled = false;
          toast('no se pudo aceptar: sin conexión con el servidor');
        });
      });
    }
  };

  /**
   * Dibuja un bloque. `ordinal` es su número cuando su padre dice que sus hijos
   * van numerados, y nulo cuando van con viñeta — que es casi siempre.
   */
  const drawBlock = (
    node: Node,
    depth: number,
    ordinal: number | null = null,
    descend = true,
    continuingAncestors: readonly boolean[] = [],
    hasNextSibling = false,
  ): void => {
    const row = document.createElement('div');
    row.className = depth === 0 ? 'block' : 'block nested';
    // La sangría sale de un token, y la hoja la encoge en pantallas estrechas.
    // Ver `--indent` en tokens.ts y `--indent-scale` en styles.css.
    row.style.setProperty(
      '--block-indent',
      `calc(var(--indent, 1.25rem) * var(--indent-scale, 1) * ${depth})`,
    );
    row.style.setProperty(
      '--block-indent-step',
      'calc(var(--indent, 1.25rem) * var(--indent-scale, 1))',
    );
    row.style.paddingLeft = 'var(--block-indent)';
    row.dataset['id'] = node.block.stableId;

    // @invariant OnlyParentsFold: el control sólo aparece donde hay algo que
    // plegar. Ofrecerlo en una hoja prometería algo que no puede pasar.
    const parent = node.children.length > 0;
    const shut = folded.has(node.block.stableId);
    /** Si este bloque dice que sus hijos van numerados. Gobierna su menú. */
    const numbering =
      readChildListStyle(page.blockProperties?.[node.block.stableId]) === 'numbered';

    /*
     * El hilo no es una cuadrícula de sangría: representa aristas reales.
     *
     * Los antepasados que todavía tienen un hermano posterior atraviesan esta
     * fila; la arista inmediata baja desde el padre y dobla hacia la viñeta del
     * bloque. Si queda otro hermano, esa misma arista continúa bajo la viñeta.
     * Todo deriva del árbol visible y desaparece al plegar, sin persistirse.
     */
    let threads: HTMLSpanElement | null = null;
    if (depth > 0 || (parent && !shut)) {
      const threadHost = document.createElement('span');
      threads = threadHost;
      threadHost.className = 'block-threads';
      threadHost.setAttribute('aria-hidden', 'true');
      continuingAncestors.forEach((continues, level) => {
        if (!continues) return;
        const line = document.createElement('span');
        line.className = 'thread-line';
        line.style.setProperty('--thread-level', String(level));
        threadHost.append(line);
      });
      if (depth > 0) {
        const elbow = document.createElement('span');
        elbow.className = hasNextSibling ? 'thread-elbow continues' : 'thread-elbow';
        elbow.style.setProperty('--thread-level', String(depth - 1));
        threadHost.append(elbow);
      }
      if (parent && !shut) {
        const stem = document.createElement('span');
        stem.className = 'thread-stem';
        stem.style.setProperty('--thread-level', String(depth));
        threadHost.append(stem);
      }
    }

    if (parent) {
      const fold = document.createElement('button');
      fold.type = 'button';
      fold.className = shut ? 'fold shut' : 'fold';
      fold.innerHTML = icon(shut ? 'chevron-right' : 'chevron-down');
      fold.title = shut ? 'desplegar' : 'plegar';
      fold.setAttribute('aria-label', shut ? 'desplegar' : 'plegar');
      fold.setAttribute('aria-expanded', String(!shut));
      // El foco cambia en mousedown, antes del click. Logseq aplica este mismo
      // patrón a sus controles auxiliares: impedir el gesto nativo conserva el
      // editor y su selección hasta que el plegado pueda devolverlos al DOM
      // recién compuesto.
      fold.addEventListener('mousedown', (event) => event.preventDefault());
      fold.addEventListener('click', (event) => {
        event.stopPropagation();
        if (readOnly) {
          const viewport = holdViewport(container);
          page.folded = shut
            ? page.folded.filter((id) => id !== node.block.stableId)
            : [...page.folded, node.block.stableId];
          renderOutliner(container, page, callbacks, focus, focusRoot, true,
            transparentBlockTraceability);
          restoreViewportThroughComposition(container, viewport);
          return;
        }
        void toggleFold(
          node.block.stableId,
          !shut,
          page,
          callbacks,
          focusAfterFold(node.block.stableId, !shut),
        );
      });
      row.append(fold);
    } else {
      // Un hueco del mismo ancho, para que las viñetas queden en columna.
      const gap = document.createElement('span');
      gap.className = 'fold empty';
      row.append(gap);
    }

    const bullet = document.createElement('button');
    bullet.type = 'button';
    const origin = spoken.get(node.block.stableId);
    const hand = hands[node.block.stableId];
    const generated = hand?.kind === 'agent';
    if (generated) row.classList.add('generated');

    bullet.className = [
      'bullet',
      shut ? 'folded' : '',
      origin === undefined ? '' : 'spoken',
      generated ? 'generated' : '',
    ].filter((part) => part !== '').join(' ');

    /*
     * En un recorrido, la viñeta de una parada es su número.
     *
     * Es lo que un recorrido tiene y una página no: sus referencias están en un
     * orden y ese orden es lo que se afirma. El número no se renumera cuando un
     * puente se corta —el argumento sigue teniendo siete paradas aunque la cuarta
     * ya no exista— y por eso se tacha en vez de desaparecer.
     * @invariant ABrokenBridgeIsDrawnBroken.
     */
    const mark = marks.get(node.block.stableId);
    if (mark !== undefined) {
      if (mark.ordinal !== null) {
        row.classList.add('trail-stop');
        bullet.dataset['ordinal'] = String(mark.ordinal);
        if (mark.broken) row.classList.add('trail-broken');
      }
      /*
       * Y la costura hasta aquí: continua por donde el corpus ya iba,
       * discontinua por donde sólo va este argumento. Es la aportación con
       * forma, y se lee sin contar nada.
       */
      if (mark.arriving !== null) {
        row.classList.add(mark.arriving === 'by_path' ? 'trail-seam' : 'trail-stitch');
        if (mark.connective) row.classList.add('trail-connective');
        if (mark.silent) row.classList.add('trail-silent');
      }
    }

    /*
     * Y si es un ítem de una lista numerada, su número ocupa el sitio del punto.
     *
     * Después de la marca de recorrido y sólo si aquélla no puso ninguna: las dos
     * escriben en el mismo sitio, y entre «parada 4 de un argumento» y «cuarto de
     * una lista» manda la primera, que es la que alguien afirmó. Coinciden casi
     * nunca y en silencio quedaría un número que no se sabe de qué es.
     */
    if (ordinal !== null && mark?.ordinal == null) {
      row.classList.add('numbered');
      bullet.dataset['ordinal'] = String(ordinal);
    }

    // Un bloque puede llevar las dos marcas y no se contradicen: dictado por
    // Herbert y reescrito después por un agente. Una dice de dónde vinieron las
    // palabras y la otra de quién son ahora.
    const said: string[] = [node.block.stableId];
    if (origin !== undefined) said.push(`dicho en voz: ${origin}`);
    if (generated) said.push(`escrito por ${hand.participant}`);
    if (mark?.ordinal !== null && mark?.ordinal !== undefined) {
      said.push(mark.broken ? `parada ${mark.ordinal}, ya no lleva a ninguna parte` : `parada ${mark.ordinal}`);
    }
    if (mark?.arriving === 'across_open_ground') said.push('se llega a campo través');
    if (mark?.arriving === 'by_path') said.push('se llega por un camino que ya existía');
    bullet.title = said.join(' · ');
    // El punto lo dibuja la hoja de estilo y no un carácter: llena si lo escribió
    // una mano y hueca si una máquina, del mismo tamaño las dos. Ver `.bullet`.
    bullet.setAttribute('aria-haspopup', 'menu');
    const blockSummary = node.block.content.trim().replace(/\s+/g, ' ').slice(0, 48);
    bullet.setAttribute('aria-label', blockSummary === ''
      ? `acciones del bloque vacío ${node.block.stableId}`
      : `acciones del bloque: ${blockSummary}`);

    if (!readOnly) {
      bullet.draggable = true;
      bullet.addEventListener('dragstart', (event) => {
        draggedBlock = node.block.stableId;
        draggedMoved = true;
        row.classList.add('dragging-block');
        event.dataTransfer?.setData('text/plain', node.block.stableId);
        if (event.dataTransfer !== null) event.dataTransfer.effectAllowed = 'move';
      });
      bullet.addEventListener('dragend', () => {
        draggedBlock = null;
        row.classList.remove('dragging-block');
        clearDropMarks();
        // `dragend` precede al click en algunos navegadores.
        window.setTimeout(() => { draggedMoved = false; }, 0);
      });

      row.addEventListener('dragover', (event) => {
        const moved = draggedBlock;
        if (moved === null || moved === node.block.stableId) return;
        if (withDescendants(moved).includes(node.block.stableId)) return;
        event.preventDefault();
        if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'move';
        clearDropMarks();
        const box = row.getBoundingClientRect();
        const bodyBox = body.getBoundingClientRect();
        const inside = event.clientX > bodyBox.left + 32;
        row.classList.add(inside
          ? 'drop-inside'
          : event.clientY < box.top + box.height / 2 ? 'drop-before' : 'drop-after');
      });

      row.addEventListener('dragleave', (event) => {
        if (event.relatedTarget instanceof globalThis.Node && row.contains(event.relatedTarget)) return;
        row.classList.remove('drop-before', 'drop-after', 'drop-inside');
      });

      row.addEventListener('drop', (event) => {
        const moved = draggedBlock ?? event.dataTransfer?.getData('text/plain') ?? null;
        if (moved === null || moved === '' || moved === node.block.stableId) return;
        event.preventDefault();
        event.stopPropagation();
        if (withDescendants(moved).includes(node.block.stableId)) {
          toast('un bloque no puede entrar dentro de lo que cuelga de él');
          clearDropMarks();
          return;
        }

        const inside = row.classList.contains('drop-inside');
        const after = row.classList.contains('drop-after');
        const parent = inside ? node.block.stableId : parentOf(node.block.stableId);
        const siblings = childrenOf(parent);
        let position = inside
          ? siblings.length
          : siblings.findIndex((candidate) => candidate.stableId === node.block.stableId) + (after ? 1 : 0);
        const oldParent = parentOf(moved);
        if (oldParent === parent) {
          const oldPosition = childrenOf(oldParent).findIndex((candidate) => candidate.stableId === moved);
          if (oldPosition >= 0 && oldPosition < position) position -= 1;
        }
        clearDropMarks();
        void submitQuietly({
          kind: 'move_block',
          block: moved,
          page: page.id,
          parent,
          position: Math.max(0, position),
        }).then((applied) => {
          if (applied) callbacks.onReload(null);
        });
      });
    }

    const body = document.createElement('div');
    body.className = 'body';
    body.classList.toggle('code-source', isFencedCodeContent(node.block.content));

    /*
     * Un bloque con grabación enseña las dos cosas: el audio arriba y su texto
     * debajo, editable como cualquier otro.
     *
     * Antes el audio *reemplazaba* al bloque hasta que la cascada terminaba, y
     * terminarla se llevaba el audio por delante. Ahora conviven: el audio se
     * queda mientras no se borre, y el texto se escribe, se corrige y se parte
     * sin pedirle permiso a nada.
     */
    const attached = held.get(node.block.stableId);
    const speaking = speakingIn?.block === node.block.stableId;
    const speakingDestination = speakingIn?.destination ?? page.title;
    if (speaking) speakingIn = null;

    if (speaking) {
      renderRecorder(body, node.block.stableId, page.id, audioHandlers, speakingDestination);
    } else {
      if (attached !== undefined) {
        renderAudioBlock(body, attached, audioHandlers, node.block.content);
      }
      /*
       * Una tarea se dibuja como su casilla, y el texto sin la marca.
       *
       * La marca sigue estando en el bloque —es lo que se guarda y lo que viaja
       * al Markdown— y aquí sólo deja de leerse dos veces. Al editar vuelve a
       * verse, como se ven los corchetes de un enlace: lo que se edita es el
       * texto, y el texto la lleva.
       */
      const task = readTask(node.block.content);
      if (task !== null) {
        const box = taskToggle(row, task, (content) =>
          // Pulsar es editar el bloque: una sola clase de operación, con su
          // historia y su deshacer. @invariant PressingIsEditing.
          submitQuietly({
            kind: 'edit_block',
            block: node.block.stableId,
            content,
          }),
          (_state, content) => { node.block.content = content; },
        );
        body.append(box);
      }

      const text = document.createElement('div');
      text.className = 'body-text';
      if (task === null && looksLikeProcess(node.block.content)) {
        row.classList.add('process-row');
        renderProcess(text, node);
      } else if (
        task === null
        && (looksLikeBrowserProcess(node.block.content) || looksLikeParameter(node.block.content)
          || looksLikeSource(node.block.content) || looksLikeCommonSpace(node.block.content))
      ) {
        row.classList.add('process-row');
        // Lo que el cuaderno necesita saber de la página: sus bloques y cómo
        // guardarlos. Guardar una fuente es editar el bloque, como cualquier otra.
        const notebook: NotebookHost = {
          page: page.id,
          blocks: page.blocks,
          readOnly,
          isServerProcess: looksLikeProcess,
          save: async (block, content) => {
            const done = await submitQuietly({ kind: 'edit_block', block, content });
            const kept = page.blocks.find((candidate) => candidate.stableId === block);
            if (done && kept !== undefined) kept.content = content;
            return done;
          },
          // Un archivo de Vera se lee de su almacén; lo de fuera lo trae el
          // servidor, que es quien sabe si el corpus autorizó a ese servidor.
          loadSource: async (origin) => {
            if (sourceKind(origin) === 'remota') return api.fetchSource(origin);
            const asset = assetResolver(page)?.(origin);
            if (asset === null || asset === undefined) throw new Error('ese archivo no está adjunto a esta página');
            const response = await fetch(asset.url);
            if (!response.ok) throw new Error(`Vera no pudo leer el archivo (${response.status})`);
            return { text: await response.text(), from: 'Vera' };
          },
        };
        if (looksLikeBrowserProcess(node.block.content)) {
          renderBrowserProcess(text, { ...notebook, block: node.block.stableId });
        } else if (looksLikeSource(node.block.content)) {
          renderSource(text, { ...notebook, block: node.block.stableId });
        } else if (looksLikeParameter(node.block.content)) {
          notebookPage(notebook);
          renderParameter(text, {
            content: node.block.content,
            readOnly,
            onInput: (name, value) => parameterMoved(page.id, name, value),
            save: async (content) => {
              const done = await notebook.save(node.block.stableId, content);
              const saved = readParameter(content);
              if (done && saved !== null) parameterSaved(page.id, saved.name);
              return done;
            },
          });
        } else {
          notebookPage(notebook);
          const counts = notebookCounts(page.id);
          renderCommonSpace(text, counts.parameters, counts.sources, counts.named);
        }
      } else {
        text.innerHTML = renderMarkdown(task === null ? node.block.content : task.said, options);
        decorateCodeBlocks(text);
        removeInlineDerivedSources(text);
      }
      markMissingImages(text);
      body.append(text);
      markNativeRichPending(row, text);

      const transcript = text.querySelector<HTMLButtonElement>('button.youtube-transcript[data-youtube-source]');
      if (transcript !== null) {
        const already = node.children.some((child) => child.block.content.startsWith('**Transcripción:'));
        if (already) {
          transcript.textContent = 'Transcripción guardada';
          transcript.disabled = true;
        } else {
          transcript.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            const source = transcript.dataset['youtubeSource'] ?? node.block.content.trim();
            transcript.disabled = true;
            transcript.textContent = 'Buscando pistas…';
            void api.youtubeTranscripts(source).then(async (catalog) => {
              const unavailable = unavailableTranscriptReason(catalog.choices);
              if (unavailable !== null) throw new Error(unavailable);
              const choice = await chooseTranscript(catalog.choices);
              if (choice === null) return;
              transcript.textContent = 'Trayendo…';
              const result = await api.youtubeTranscript(source, choice);
              const born = await api.submit({
                kind: 'create_block',
                page: page.id,
                parent: node.block.stableId,
                position: node.children.length,
                content: transcriptBlock(source, result),
              });
              if (born.status === 'rejected') throw new Error(born.reason);
              toast(`transcripción en ${choice.label} guardada bajo el video`);
              callbacks.onChanged();
              callbacks.onReload(null);
            }).catch((problem: unknown) => {
              toast(`no se pudo traer la transcripción: ${problem instanceof Error ? problem.message : 'error desconocido'}`);
            }).finally(() => {
              if (transcript.isConnected && !transcript.disabled) return;
              transcript.disabled = false;
              transcript.textContent = 'Traer transcripción';
            });
          });
        }
      }

      /*
       * El plazo, cuando lo hay.
       *
       * Al lado de la tarea y no debajo: es un dato de la línea y no una nota
       * que cuelgue. Lleva al día, que es una página, así que se puede ir a ver
       * qué más vence entonces.
       */
      const due = (page.blockProperties?.[node.block.stableId] ?? []).find(
        (one) => one.key.trim().toLowerCase() === DEADLINE_KEY,
      );
      if (task !== null && due !== undefined) {
        const when = document.createElement('a');
        when.className = 'task-due';
        when.href = `/p/${encodeURIComponent(due.value)}`;
        when.textContent = due.value;
        when.title = `vence el ${due.value}`;
        when.addEventListener('click', (event) => {
          event.preventDefault();
          callbacks.onNavigate?.(due.value);
        });
        body.append(when);
      }

      /*
       * Un bloque que pregunta se contesta al leerse.
       *
       * No hay nada que pulsar ni nada que guardar: se pregunta al dibujar la
       * página, contra el grafo como esté entonces. Guardar la respuesta sería
       * guardar una lista que envejece sin decirlo.
       */
      if (looksLikeQuery(node.block.content)) {
        answerQueryBlock(body, node.block.content, {
          onNavigate: callbacks.onNavigate,
          onEditBlock: (block, content) =>
            submitQuietly({ kind: 'edit_block', block, content }).then((applied) => {
              if (applied) callbacks.onReload(null);
              return applied;
            }),
        }, page.id);
      }
    }

    // La glosa es marginalia privada y nota del presentador. En una lectura
    // pública no se ofrece siquiera su puerta: además de no recibir el texto,
    // la superficie no debe sugerir que allí hay una nota oculta.
    const editGloss = readOnly ? (): void => undefined : renderGloss(row, body, node.block.stableId);

    /** Abre un hermano vacío junto a este bloque y deja el cursor dentro. */
    const insertSibling = (position: number): void => {
      const near = neighbourhoods.get(node.block.stableId);
      if (near === undefined) return;
      void api
        .submit({
          kind: 'create_block',
          page: page.id,
          parent: near.parent,
          position,
          content: '',
        })
        .then((result) => {
          if (result.status === 'rejected') {
            toast(`rechazado: ${result.reason}`);
            return;
          }
          callbacks.onReload({ block: result.subjectId, at: 0 });
        })
        .catch(() => toast('no se pudo escribir el bloque: sin conexión con el servidor'));
    };

    bullet.addEventListener('click', (event) => {
      event.stopPropagation();
      if (draggedMoved) return;
      if (readOnly) {
        openBlockMenu(bullet, [[
          ...(callbacks.canAskLibrarian === true ? [{
            label: librarianActor(callbacks.librarianName).requestLabel,
            icon: 'message-square',
            run: () => void askLibrarian(page, node.block, callbacks),
          } satisfies MenuAction] : []),
          {
            label: 'Copiar',
            icon: 'copy',
            run: () => copyText(node.block.content, toast),
          },
          ...(transparentBlockTraceability ? [{
            label: 'Ver historial del bloque',
            icon: 'clock',
            run: () => showHistory(node.block.stableId, bullet, toast),
          } satisfies MenuAction] : []),
        ]]);
        return;
      }
      /*
       * Cinco grupos, y el orden de los cinco es un argumento.
       *
       * Primero lo que cambia lo que el bloque *dice* —glosarlo, explicar a qué
       * se ata, dárselo al modelo—, porque es lo que este menú ofrece y no
       * ofrece ningún otro sitio. Después lo que cambia dónde está. Después lo
       * que se lleva una copia y lo que sólo mira, que no tocan nada. Y al
       * final, solo y detrás de una raya, lo único que quita.
       *
       * El arco es ese: escribe, mueve, lee, borra. Quien abre el menú sin
       * saber qué busca baja por él y el riesgo crece hacia abajo, en vez de
       * repartirse por la lista.
       *
       * Y el primero es «glosa» también por una razón de teclado: al abrirse, el
       * foco cae en el primer renglón, así que un Enter distraído tiene que dar
       * en algo que se deshace solo cerrando el editor.
       */
      openBlockMenu(bullet, [
        [
          {
            label: glosses[node.block.stableId]?.content ? 'Editar glosa' : 'Agregar glosa',
            icon: 'message-square',
            run: editGloss,
          },
          /*
           * Explicar por qué esta página y aquélla se tocan.
           *
           * Desde aquí y no desde otro sitio: el momento en que alguien sabe por
           * qué dos páginas se tocan es el momento en que las está mirando
           * juntas. Lo que sale es un bloque hijo —la conectiva— que se escribe
           * como cualquier otro; lo que Vera pone es a dónde apunta y con qué
           * término, que es lo que hace que la relación se pueda leer desde el
           * otro extremo.
           */
          /*
           * El bloque como pedido: lo escrito se le da al modelo local y la
           * respuesta ocupa su sitio, con sus ítems colgando.
           *
           * El pedido no se pierde —queda en las revisiones del bloque— pero deja
           * de estar a la vista, porque lo que uno vuelve a leer es la lista y no
           * lo que pidió. Lo que sale queda firmado por el modelo y se dibuja como
           * lo que es: no lo escribió quien escribió el pedido.
           */
          {
            label: librarianActor(callbacks.librarianName).requestLabel,
            icon: 'message-square',
            run: () => void askLibrarian(page, node.block, callbacks),
          },
          ...(callbacks.onExternalEditBlock === undefined ? [] : [{
            label: 'Editar en aplicación externa',
            icon: 'external-link',
            run: () => void callbacks.onExternalEditBlock?.(page, node.block),
          } satisfies MenuAction]),
        ],
        [
          {
            label: 'Insertar bloque arriba',
            icon: 'arrow-up',
            run: () => {
              const near = neighbourhoods.get(node.block.stableId);
              if (near !== undefined) insertSibling(near.index);
            },
          },
          {
            label: 'Insertar bloque abajo',
            icon: 'arrow-down',
            run: () => {
              const near = neighbourhoods.get(node.block.stableId);
              if (near !== undefined) insertSibling(near.index + 1);
            },
          },
          {
            label: picked.has(node.block.stableId) && picked.size > 1 ? 'Mover selección…' : 'Mover…',
            icon: 'corner-up-right',
            run: () => {
              if (picked.has(node.block.stableId) && picked.size > 1) {
                openBlockMenu(bullet, [[
                  { label: 'Arriba', icon: 'arrow-up', run: () => void movePickedVertically(true) },
                  { label: 'Abajo', icon: 'arrow-down', run: () => void movePickedVertically(false) },
                  { label: 'A otra página…', icon: 'search', run: () => void movePickedToPage() },
                ]]);
                return;
              }
              const near = neighbourhoods.get(node.block.stableId);
              const hasNextSibling = near !== undefined && [...neighbourhoods.values()].some(
                (candidate) => candidate.parent === near.parent && candidate.index === near.index + 1,
              );
              openBlockMenu(bullet, [[
                {
                  label: 'Arriba', icon: 'arrow-up',
                  ...(near?.index === 0 ? { blocked: 'ya es el primero' } : {}),
                  run: () => { if (near !== undefined) void moveBlock(node.block, page.id, near, true, callbacks); },
                },
                {
                  label: 'Abajo', icon: 'arrow-down',
                  ...(!hasNextSibling ? { blocked: 'ya es el último' } : {}),
                  run: () => { if (near !== undefined) void moveBlock(node.block, page.id, near, false, callbacks); },
                },
                {
                  label: 'A otra página…', icon: 'search',
                  run: () => void moveBlockToPage(node.block, page.id, callbacks),
                },
              ]]);
            },
          },
          /*
           * Que los hijos se lean numerados, o vuelvan a la viñeta.
           *
           * Desde el padre y no desde cada hijo: la lista es el padre y sus ítems
           * son sus hijos, así que hay un solo sitio donde decirlo y uno solo donde
           * está dicho. Ver rule NumberTheChildren.
           */
          {
            label: numbering ? 'Volver a viñetas' : 'Numerar los hijos',
            icon: 'list',
            // La regla del dominio todavía rechaza cualquier gesto imposible;
            // el menú, en cambio, sólo enumera lo que se puede hacer ahora.
            ...(parent ? {} : { blocked: 'este bloque no tiene hijos que numerar' }),
            run: () =>
              void markChildren(
                node.block,
                node.children.map((child) => child.block),
                !numbering,
                callbacks,
              ),
          },
        ],
        [
          {
            label: 'Copiar…',
            icon: 'copy',
            run: () => openBlockMenu(bullet, [[
              { label: 'Referencia', icon: 'link-2', run: () => copyText(`((${node.block.stableId}))`, toast) },
              { label: 'Identificador', icon: 'hash', run: () => copyText(node.block.stableId, toast) },
              {
                label: parent ? 'Bloque y sus hijos' : 'Markdown del bloque',
                icon: 'copy',
                run: () => copyText(nodeMarkdown(node), toast),
              },
            ]]),
          },
        ],
        [
          {
            label: 'Enfocar en este bloque',
            icon: 'crosshair',
            ...(parent ? {} : { blocked: 'un bloque sin hijos no tiene en qué enfocar' }),
            run: () => callbacks.onFocusBlock?.(node.block.stableId),
          },
          /*
           * Todo lo que este bloque dijo alguna vez.
           *
           * El registro lo tenía desde siempre y no había forma de mirarlo sin
           * abrir la base de datos. Un corpus que promete que nada se pierde tiene
           * que poder enseñarlo, o la promesa hay que creérsela; y cuando algo
           * parece perdido, éste es el sitio donde se comprueba que no.
           */
          {
            label: 'Ver la historia del bloque',
            icon: 'clock',
            run: () => void showHistory(node.block.stableId, bullet, toast),
          },
        ],
        [
          {
            label: 'Eliminar bloque',
            icon: 'trash-2',
            run: () => removeBlock(node, callbacks),
          },
        ],
      ]);
    });

    // El botón de herramientas no debe sacar el foco del editor: hacerlo
    // cerraría la edición antes de que el click pudiera desplegar la barra y
    // perdería además la selección que se quiere formatear.
    bullet.addEventListener('mousedown', (event) => {
      if (body.classList.contains('editing')) event.preventDefault();
    });

    // Al enfocar, el bloque muestra su Markdown; al salir, su render.
    body.tabIndex = 0;
    body.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target.classList.contains('wiki')) {
        event.preventDefault();
        callbacks.onNavigate(target.dataset['page'] ?? '');
        return;
      }
      if (target.classList.contains('block-ref')) {
        event.preventDefault();
        const id = target.dataset['block'] ?? '';
        const ref = page.blockRefs.find((candidate) => candidate.id === id);
        if (ref === undefined) {
          toast('esa referencia no nombra ningún bloque de este grafo');
          return;
        }
        // No sirve `a?.() ?? b()`: la primera devuelve void, así que el `??`
        // dispararía también la segunda y se navegaría dos veces.
        if (callbacks.onOpenBlock === undefined) callbacks.onOpen(ref.page, 'followed_reference');
        else callbacks.onOpenBlock(ref.page, ref.id);
        return;
      }
      // Los controles y objetos incrustados actúan sobre sí mismos. Ninguno
      // abre además el fuente del bloque que los contiene: ésa era la razón por
      // la que pulsar «Traer transcripción» podía acabar enseñando la URL cruda
      // del video, aunque el botón hubiera empezado ya su propia acción.
      if (target.closest('a, button, input, select, textarea, .audio-block, .process-block, .embed') !== null) return;
      if (readOnly) return;

      /*
       * Con Shift se escoge el tramo en vez de abrir el bloque.
       *
       * @invariant ASelectionIsWhatIsOnScreenBetweenTwoBlocks: el tramo corre
       * sobre lo dibujado. Y no se abre el editor, porque escoger y escribir son
       * respuestas distintas a la misma pregunta.
       */
      if (event.shiftKey) {
        event.preventDefault();
        const from = pickedOn ?? node.block.stableId;
        pickedOn = from;
        pickRange(from, node.block.stableId);
        window.getSelection()?.removeAllRanges();
        return;
      }
      // Una celda se edita como celda. El control `</>` sigue siendo la ruta
      // deliberada a las tuberías completas del bloque. Shift conserva antes
      // que esto su significado transversal de seleccionar bloques.
      const tableCell = target.closest<HTMLTableCellElement>('.table-scroll th, .table-scroll td');
      if (tableCell !== null) {
        const source = readMarkdownTable(node.block.content);
        if (source !== null) {
          const row = tableCell.closest('thead') === null
            ? ((tableCell.parentElement as HTMLTableRowElement | null)?.sectionRowIndex ?? 0) + 1
            : 0;
          openTableVisualEditor(node, body, source, { row, column: tableCell.cellIndex });
          return;
        }
      }
      // Empezar a escribir deshace lo escogido. @invariant NothingIsSelectedWhileWriting.
      if (picked.size > 0) clearPicked();
      pickedOn = node.block.stableId;
      pickedTo = node.block.stableId;
      const caret = caretFromClick(node.block, body, event);
      const readingSelection = window.getSelection();
      // Una selección de lectura que cruza bloques no pide editar el bloque en
      // que terminó el arrastre. Se conserva para copiarla o formatearla.
      if (readingSelection !== null
        && !readingSelection.isCollapsed
        && (readingSelection.anchorNode === null
          || readingSelection.focusNode === null
          || !body.contains(readingSelection.anchorNode)
          || !body.contains(readingSelection.focusNode))) return;
      const selected = readingSelection !== null
        && !readingSelection.isCollapsed
        && readingSelection.anchorNode !== null
        && readingSelection.focusNode !== null
        && body.contains(readingSelection.anchorNode)
        && body.contains(readingSelection.focusNode)
        ? sourceSelection(
            node.block.content,
            readingSelection.toString(),
            caret ?? Number.MAX_SAFE_INTEGER,
          )
        : null;
      openEditor(node, body, selected ?? caret);
    });

    /*
     * Una sola puerta entre fuente y representación.
     *
     * Vive debajo del objeto y no dentro de cada renderizador: por eso un video,
     * un diagrama y un dibujo no vuelven a inventar el mismo gesto. En lectura
     * pública no se ofrece edición; los medios nativos tampoco entran aquí
     * porque no guardan una fuente textual en este bloque.
     */
    const sourceFoot = !readOnly && hasDerivedRepresentation(node.block.content, body)
      ? derivedSourceFoot('source', () => openDerivedSourceEditor(node, body))
      : null;
    if (sourceFoot !== null) body.append(sourceFoot);

    const markdownTable = readMarkdownTable(node.block.content);
    if (!readOnly && markdownTable !== null) {
      body.classList.add('table-body');
      const foot = sourceFoot ?? document.createElement('div');
      foot.classList.add('derived-source-foot', 'table-foot');
      const editTable = document.createElement('button');
      editTable.type = 'button';
      editTable.className = 'table-visual-edit';
      editTable.innerHTML = icon('grid');
      editTable.title = 'editar tabla';
      editTable.setAttribute('aria-label', 'editar visualmente esta tabla');
      editTable.addEventListener('click', (event) => {
        event.stopPropagation();
        openTableVisualEditor(node, body, markdownTable);
      });
      foot.append(editTable);
      if (foot.parentElement !== body) body.append(foot);
    }

    /*
     * Un dibujo: el lápiz por donde se entra y las teclas por donde se sale.
     *
     * Los trazos son el texto del bloque, así que aquí no hay dónde poner el
     * cursor y ninguna tecla llegaba. Con un dibujo al final de una página eso
     * era el final de la página: no había manera de escribir debajo.
     *
     * Enfocado responde a las cuatro flechas y a Enter, y a nada más: escribir
     * una letra encima no escribe nada. @invariant TheCursorRestsOnItAndWritesNothing.
     */
    if (looksLikeProcess(node.block.content) || looksLikeBrowserProcess(node.block.content)) {
      body.classList.add('process-body');
      body.addEventListener('keydown', (event) => {
        if (event.target !== body || event.key !== 'Enter' || readOnly) return;
        event.preventDefault();
        const process = body.querySelector<HTMLButtonElement>('.process-run');
        process?.click();
      });
    } else if (looksLikeDrawing(node.block.content)) {
      // Un dibujo enfocado no abre editor, así que sin esto no se vería que lo
      // está. La hoja le pone su señal. Ver `.drawn-body`.
      body.classList.add('drawn-body');

      /*
       * Debajo del dibujo, su pie: cuándo se hizo y por dónde se vuelve a él.
       *
       * No encima ni al lado. Un dibujo se ve del tamaño de sus trazos
       * —@invariant ItsOwnSizePlusAMargin— y un garabato de dos centímetros es un
       * tamaño legítimo: cualquier cosa puesta sobre él tapa justo el trazo que
       * alguien mira antes de decidir si lo retoca, y cualquier cosa puesta en el
       * canalón desalinea el dibujo del texto de los bloques vecinos.
       *
       * Al pie caben las dos cosas que hay que saber de un dibujo terminado. Las
       * dos se recogen a la derecha: información y gesto secundarios quedan
       * juntos y fuera del eje principal de la lectura.
       */
      const foot = sourceFoot ?? document.createElement('div');
      foot.classList.add('derived-source-foot', 'drawn-foot');

      /*
       * Cuándo se dibujó por última vez.
       *
       * Del registro de autoría, que ya viaja con la página y dice de qué mano
       * salió cada bloque y cuándo. No hace falta una fecha nueva: redibujar es
       * escribir el bloque, así que la última escritura es el último trazo.
       */
      const stamp = document.createElement('span');
      stamp.className = 'drawn-when';
      stamp.textContent = when(hand?.writtenAt ?? null);
      foot.append(stamp);

      // Y el lápiz, que se ve al enfocar o al pasar por encima y no siempre.
      // @invariant WhatIsFocusedShowsTheWayIn.
      const pencil = document.createElement('button');
      pencil.type = 'button';
      pencil.className = 'drawn-edit';
      pencil.innerHTML = icon('edit-filled');
      pencil.title = 'seguir dibujando';
      pencil.setAttribute('aria-label', 'seguir dibujando en este bloque');
      pencil.addEventListener('click', (event) => {
        event.stopPropagation();
        void redraw(node.block, callbacks, toast);
      });
      foot.append(pencil);
      if (foot.parentElement !== body) body.append(foot);

      /*
       * La decisión la toma `resolveDrawingKey`; aquí sólo se ejecuta.
       *
       * Es el mismo reparto que el resto de las teclas del outliner: en keys.ts
       * entra la vecindad y sale qué hacer, sin DOM y sin red, y por eso se
       * prueba sin navegador. Ver el encabezado de keys.ts.
       */
      body.addEventListener('keydown', (event) => {
        // Aquí sólo se responde cuando el foco está de verdad en el bloque y no
        // en algo suyo —el lápiz se lleva sus propias teclas—, y con las teclas
        // desnudas: los atajos con modificador son de la página, no del bloque.
        if (event.target !== body) return;
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const near = neighbourhoods.get(node.block.stableId);
        if (near === undefined) return;

        const outcome = resolveDrawingKey(event.key, near);
        if (outcome.kind === 'ninguno') return;
        event.preventDefault();

        /*
         * Mover el foco no pasa por el servidor.
         *
         * El `mover-foco` de un bloque de texto recarga la página entera. Desde
         * aquí no hace falta: los dos bloques están dibujados y sus asientos
         * están en `editors`, así que mover el foco es mover el foco. Y
         * `openEditor` ya sabe qué hacer si el vecino resulta ser otro dibujo.
         */
        if (outcome.kind === 'mover-foco') {
          const seat = editors.get(outcome.block);
          if (seat === undefined) return;
          seat.body.closest('.block')?.scrollIntoView({ block: 'nearest' });
          openEditor(seat.node, seat.body, outcome.at === 'inicio' ? 0 : Number.MAX_SAFE_INTEGER);
          return;
        }

        void api
          .submit({
            kind: 'create_block',
            page: page.id,
            parent: outcome.parent,
            position: outcome.position,
            content: '',
          })
          .then((result) => {
            if (result.status === 'rejected') {
              toast(`rechazado: ${result.reason}`);
              return;
            }
            callbacks.onReload({ block: result.subjectId, at: 0 });
          })
          .catch(() => toast('no se pudo escribir el bloque: sin conexión con el servidor'));
      });

    }

    row.classList.toggle('wide-content', hasWideContent(body));
    const readBlock = document.createElement('button');
    readBlock.type = 'button';
    readBlock.className = 'read-block';
    readBlock.hidden = readOnly;
    const readingBlocks = nodeReadingOrder(node);
    const descendantCount = readingBlocks.length - 1;
    readBlock.dataset['speechLabel'] = descendantCount === 0
      ? 'Leer bloque'
      : `Leer bloque y ${descendantCount} ${descendantCount === 1 ? 'descendiente' : 'descendientes'}`;
    wireReadingButton(
      readBlock,
      () => readingBlocks.flatMap((block) =>
        speechParts(`block:${block.stableId}`, speechText(block.content, options)),
      ),
      toast,
    );
    if (descendantCount > 0) {
      const showReadingScope = (): void => {
        const visible = readingBlocks
          .map((block) => rows.get(block.stableId))
          .filter((candidate): candidate is HTMLDivElement => candidate !== undefined);
        visible.forEach((candidate, index) => {
          candidate.classList.add('read-scope-preview');
          candidate.classList.toggle('read-scope-preview-start', index === 0);
          candidate.classList.toggle('read-scope-preview-end', index === visible.length - 1);
          candidate.style.setProperty(
            '--read-scope-left',
            `calc(var(--indent, 1.25rem) * var(--indent-scale, 1) * ${depth} + var(--rail) / 2)`,
          );
        });
      };
      const hideReadingScope = (): void => {
        for (const block of readingBlocks) {
          const candidate = rows.get(block.stableId);
          candidate?.classList.remove(
            'read-scope-preview',
            'read-scope-preview-start',
            'read-scope-preview-end',
          );
          candidate?.style.removeProperty('--read-scope-left');
        }
      };
      readBlock.addEventListener('mouseenter', showReadingScope);
      readBlock.addEventListener('mouseleave', hideReadingScope);
      readBlock.addEventListener('focus', showReadingScope);
      readBlock.addEventListener('blur', hideReadingScope);
    }
    // Dos carriles distintos, y no una fila accidental de controles.
    //
    // El chevron —o su hueco— ya es el primer hijo. La viñeta y el cuerpo se
    // insertan inmediatamente después, antes de la marca de glosa que
    // `renderGloss` añadió al extremo derecho. `append` dejaba esa marca entre
    // el chevron y la viñeta: visualmente parecía otro mando del outline cuando
    // en realidad abre una lectura lateral.
    row.firstElementChild?.after(bullet, body, readBlock);
    if (threads !== null) row.append(threads);
    list.append(row);
    editors.set(node.block.stableId, { node, body });
    // El orden de lectura, que es este y no el del arbol guardado.
    visible.push(node.block.stableId);
    rows.set(node.block.stableId, row);
    paintFindRow(row, node.block.stableId);
    if (picked.has(node.block.stableId)) row.classList.add('picked');
    // Un subárbol plegado no se dibuja. Como la vecindad se calcula sobre el
    // árbol visible, las teclas que recorren bloques lo saltan sin saber nada
    // del plegado: no hay dos ideas de qué está a la vista.
    if (descend && !folded.has(node.block.stableId)) {
      /*
       * El número de un hijo es su sitio entre sus hermanos, y se calcula aquí.
       *
       * @invariant TheNumberBelongsToTheTreeAndNotToTheText: no hay ningún número
       * guardado. Insertar, mover o borrar un ítem renumera el resto sin tocar a
       * nadie, porque el que se lee se cuenta al dibujar.
       *
       * Se cuentan todos los hijos y no sólo los visibles: plegar es lo que una
       * persona está mirando y no lo que dice el grafo (@invariant
       * FoldingIsNotAChange), así que un subárbol plegado no puede cambiar la
       * numeración de la lista en la que está.
       */
      const childAncestors = depth === 0
        ? continuingAncestors
        : [...continuingAncestors, hasNextSibling];
      node.children.forEach((child, index) =>
        drawBlock(
          child,
          depth + 1,
          numbering ? index + 1 : null,
          true,
          childAncestors,
          index < node.children.length - 1,
        ),
      );
    }
  };

  /**
   * @invariant FocusBoundsTheStructure: enfocar reenraiza el árbol, y todo lo
   * demás se calcula sobre el árbol. Ninguna tecla necesita saber que hay un
   * foco: fuera de él, simplemente, no hay bloques.
   */
  const whole = buildTree(bodyBlocks(page, focusRoot));
  const rooted = focusRoot === null ? null : findNode(whole, focusRoot);
  const tree = rooted === null ? whole : rooted.children;
  const neighbourhoods = buildNeighbourhoods(tree);

  if (rooted !== null) {
    const bar = document.createElement('div');
    bar.className = 'focused';
    const label = document.createElement('span');
    label.textContent = renderMarkdown(rooted.block.content, options).replace(/<[^>]*>/g, '').trim();
    const out = document.createElement('button');
    out.type = 'button';
    out.className = 'focused-out';
    out.textContent = 'salir del enfoque';
    out.addEventListener('click', () => callbacks.onFocusBlock?.(null));
    bar.append(label, out);
    container.append(bar);
  }

  // ---------------------------------------------------------------------
  // Escoger varios bloques.
  // ---------------------------------------------------------------------

  /*
   * El orden en que se lee, que no es el orden en que se guarda.
   *
   * @invariant ASelectionIsWhatIsOnScreenBetweenTwoBlocks. `drawBlock` va
   * anadiendo aqui, asi que esta lista es literalmente lo dibujado y en su
   * orden. Un subarbol plegado no se dibuja y por tanto no esta: nadie lo
   * escogio, porque nadie lo estaba viendo.
   */
  const visible: string[] = [];
  const rows = new Map<string, HTMLElement>();

  let findState = pageFindStates.get(page.id) ?? null;
  let findObserver: MutationObserver | null = null;
  let findExpiry = 0;
  const findBar = document.createElement('div');
  findBar.className = 'page-find';
  findBar.hidden = findState === null;
  findBar.setAttribute('role', 'search');

  const findInput = document.createElement('input');
  findInput.type = 'search';
  findInput.placeholder = 'Buscar en esta página';
  findInput.setAttribute('aria-label', 'Buscar en esta página');
  findInput.value = findState?.query ?? '';

  const findCount = document.createElement('output');
  findCount.className = 'page-find-count';
  findCount.setAttribute('aria-live', 'polite');

  const findPrevious = document.createElement('button');
  findPrevious.type = 'button';
  findPrevious.className = 'page-find-previous';
  findPrevious.innerHTML = icon('arrow-up');
  findPrevious.title = 'Coincidencia anterior';
  findPrevious.setAttribute('aria-label', 'Coincidencia anterior');

  const findNext = document.createElement('button');
  findNext.type = 'button';
  findNext.className = 'page-find-next';
  findNext.innerHTML = icon('arrow-down');
  findNext.title = 'Coincidencia siguiente';
  findNext.setAttribute('aria-label', 'Coincidencia siguiente');

  const findClose = document.createElement('button');
  findClose.type = 'button';
  findClose.className = 'page-find-close';
  findClose.innerHTML = icon('x');
  findClose.title = 'Cerrar búsqueda';
  findClose.setAttribute('aria-label', 'Cerrar búsqueda');
  findBar.append(findInput, findCount, findPrevious, findNext, findClose);
  list.before(findBar);

  const paintFindRow = (row: HTMLElement, id: string): void => {
    const matching = findState?.matches.includes(id) === true;
    const current = matching && findState?.matches[findState.at] === id;
    row.classList.toggle('page-find-match', matching);
    row.classList.toggle('page-find-current', current);
  };

  const updateFindCount = (): void => {
    const count = findState?.matches.length ?? 0;
    if (count === 0) {
      findCount.value = findState?.query.trim() === '' ? '' : 'Sin coincidencias';
    } else {
      findCount.value = `${(findState?.at ?? 0) + 1} de ${count}`;
    }
    findPrevious.disabled = count === 0;
    findNext.disabled = count === 0;
  };

  const paintFindRows = (): void => {
    for (const [id, row] of rows) paintFindRow(row, id);
    updateFindCount();
  };

  const landFind = (id: string): void => {
    findObserver?.disconnect();
    window.clearTimeout(findExpiry);
    const selector = `.block[data-id="${CSS.escape(id)}"]`;
    const land = (): boolean => {
      const row = list.querySelector<HTMLElement>(selector);
      if (row === null) return false;
      paintFindRows();
      row.scrollIntoView({ block: 'center' });
      return true;
    };
    if (land()) return;
    findObserver = new MutationObserver(() => {
      if (land()) findObserver?.disconnect();
    });
    findObserver.observe(list, { childList: true, subtree: true });
    findExpiry = window.setTimeout(() => findObserver?.disconnect(), 10_000);
  };

  const moveFind = (by: 1 | -1): void => {
    if (findState === null || findState.matches.length === 0) return;
    findState.at = (findState.at + by + findState.matches.length) % findState.matches.length;
    const id = findState.matches[findState.at];
    if (id === undefined) return;
    // Buscar en la página completa prevalece sobre el recorte transitorio de
    // un bloque enfocado. El estado del buscador sobrevive al repintado y llega
    // después al bloque que ya puede existir en la vista completa.
    if (focusRoot !== null) {
      callbacks.onFocusBlock?.(null);
      return;
    }
    const revealed = foldsWhileRevealing(page.blocks, page.folded, id);
    if (revealed.length !== page.folded.length || revealed.some((one, at) => one !== page.folded[at])) {
      page.folded = revealed;
      renderOutliner(container, page, callbacks, focus, focusRoot, readOnly, transparentBlockTraceability);
      return;
    }
    landFind(id);
  };

  const refreshFind = (): void => {
    if (findState === null) return;
    findState.query = findInput.value;
    findState.matches = pageFindMatches(page.blocks, findState.query).map((block) => block.stableId);
    findState.at = 0;
    pageFindStates.set(page.id, findState);
    paintFindRows();
    const first = findState.matches[0];
    if (first !== undefined) {
      findState.at = -1;
      moveFind(1);
    }
  };

  const closeFind = (): void => {
    const returning = findState?.returnFocus ?? null;
    findObserver?.disconnect();
    window.clearTimeout(findExpiry);
    pageFindStates.delete(page.id);
    findState = null;
    findBar.hidden = true;
    paintFindRows();
    if (returning?.isConnected) returning.focus();
    else container.querySelector<HTMLElement>('.page-title')?.focus();
  };

  pageFindOpeners.set(page.id, () => {
    if (findState === null) {
      findState = {
        query: '',
        matches: [],
        at: 0,
        returnFocus: document.activeElement as HTMLElement | null,
      };
      pageFindStates.set(page.id, findState);
      findBar.hidden = false;
      updateFindCount();
    }
    findInput.focus();
    findInput.select();
  });

  findInput.addEventListener('input', refreshFind);
  findInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeFind();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      moveFind(event.shiftKey ? -1 : 1);
    }
  });
  findPrevious.addEventListener('click', () => moveFind(-1));
  findNext.addEventListener('click', () => moveFind(1));
  findClose.addEventListener('click', closeFind);
  if (findState !== null) {
    updateFindCount();
    window.queueMicrotask(() => {
      const current = findState?.matches[findState.at];
      if (current !== undefined) landFind(current);
      findInput.focus();
    });
  }

  const paintPicked = (): void => {
    for (const [id, row] of rows) row.classList.toggle('picked', picked.has(id));
  };

  /** Todo lo que cuelga de un bloque, este dibujado o plegado. */
  const withDescendants = (id: string): string[] => {
    const node = findNode(tree, id);
    if (node === null) return [id];
    const out: string[] = [];
    const walk = (at: Node): void => {
      out.push(at.block.stableId);
      for (const child of at.children) walk(child);
    };
    walk(node);
    return out;
  };

  const pickRange = (from: string, to: string): void => {
    const a = visible.indexOf(from);
    const b = visible.indexOf(to);
    if (a < 0 || b < 0) return;
    picked.clear();
    for (const id of visible.slice(Math.min(a, b), Math.max(a, b) + 1)) picked.add(id);
    pickedTo = to;
    paintPicked();
  };

  /**
   * Mueve un bloque el extremo suelto del tramo, en el orden en que se lee.
   *
   * Mueve el extremo, no el borde de lo escogido: asi recoger deshace estirar,
   * y el tramo puede cruzar el ancla y crecer al otro lado, que es lo que hace
   * cualquier seleccion con Shift desde que existen las listas.
   */
  const stretch = (by: 1 | -1): void => {
    if (pickedOn === null) return;
    const at = visible.indexOf(pickedTo ?? pickedOn);
    if (at < 0) return;
    const next = visible[at + by];
    if (next === undefined) return;
    pickRange(pickedOn, next);
  };

  /** El padre de un bloque, segun la pagina y no segun el arbol dibujado. */
  const parentOf = (id: string): string | null =>
    page.blocks.find((b) => b.stableId === id)?.parent ?? null;

  /** Los hijos de alguien, en su orden. */
  const childrenOf = (parent: string | null): BlockView[] =>
    page.blocks.filter((b) => b.parent === parent).sort((a, b) => a.position - b.position);

  /**
   * Los escogidos que no cuelgan de otro escogido.
   *
   * Mover un padre se lleva a sus hijos por definicion, asi que mover ademas al
   * hijo seria moverlo dos veces y dejarlo donde no se pidio. En orden de
   * lectura, que es el que importa para decidir quien entra donde.
   */
  const pickedRoots = (): string[] => {
    const under = (id: string): boolean => {
      let at = parentOf(id);
      let hops = 0;
      while (at !== null && hops < 1000) {
        if (picked.has(at)) return true;
        at = parentOf(at);
        hops += 1;
      }
      return false;
    };
    return visible.filter((id) => picked.has(id) && !under(id));
  };

  /** Sube o baja un tramo de hermanos sin alterar su orden ni sus subárboles. */
  const movePickedVertically = async (up: boolean): Promise<void> => {
    const roots = pickedRoots();
    if (roots.length === 0) return;
    const parent = parentOf(roots[0] ?? '');
    if (roots.some((id) => parentOf(id) !== parent)) {
      toast('para mover un tramo, sus raíces deben ser hermanas');
      return;
    }
    const move = selectedSiblingMove(
      childrenOf(parent).map((block) => block.stableId),
      roots,
      up,
    );
    if (move === null) {
      toast(up ? 'el tramo ya está arriba' : 'el tramo ya está abajo');
      return;
    }
    if (!(await submitQuietly({
      kind: 'move_block',
      block: move.block,
      page: page.id,
      parent,
      position: move.position,
    }))) return;
    callbacks.onReload(null);
  };

  /** Lleva las raíces escogidas, en orden, al final de otra página. */
  const movePickedToPage = async (): Promise<void> => {
    const roots = pickedRoots();
    if (roots.length === 0) return;
    let destination: PageSummary | null;
    try {
      destination = await chooseMovePage(page.id);
    } catch {
      toast('no se pudieron traer las páginas');
      return;
    }
    if (destination === null) return;
    for (const id of roots) {
      if (!(await submitQuietly({
        kind: 'move_block',
        block: id,
        page: destination.id,
        parent: null,
        position: Number.MAX_SAFE_INTEGER,
      }))) return;
    }
    clearPicked();
    callbacks.onChanged();
    callbacks.onOpen(destination.id, 'searched');
  };

  /**
   * Indentar o desindentar lo escogido, con la misma semantica que un bloque suelto.
   *
   * Indentar: cada uno pasa a ser hijo del hermano de encima, al final de sus
   * hijos. Desindentar: cada uno pasa a colgar de su abuelo, justo detras de su
   * antiguo padre. Es literalmente lo que `resolveTab` decide para uno solo; lo
   * unico que anade un tramo es el orden en que se envian los movimientos.
   *
   * Indentando se va de arriba abajo: el hermano de encima de un tramo de
   * hermanos es el mismo para todos —el primero que no se esta moviendo— y al
   * anadirse al final por turnos conservan su orden. Desindentando se va de abajo
   * arriba: cada uno se mete justo detras del padre, asi que procesar al reves es
   * lo que los deja en el orden en que estaban.
   */
  const shiftPicked = async (deeper: boolean): Promise<void> => {
    const roots = pickedRoots();
    if (roots.length === 0) return;

    const moves: Change[] = [];
    for (const id of deeper ? roots : [...roots].reverse()) {
      const parent = parentOf(id);
      if (deeper) {
        const brothers = childrenOf(parent);
        const at = brothers.findIndex((b) => b.stableId === id);
        // El hermano de encima que no se este moviendo tambien.
        let into: string | null = null;
        for (let i = at - 1; i >= 0; i -= 1) {
          const candidate = brothers[i]?.stableId;
          if (candidate !== undefined && !picked.has(candidate)) {
            into = candidate;
            break;
          }
        }
        if (into === null) continue;
        moves.push({
          kind: 'move_block',
          block: id,
          page: page.id,
          parent: into,
          position: Number.MAX_SAFE_INTEGER,
        });
        continue;
      }
      if (parent === null) continue;
      const grand = parentOf(parent);
      const uncles = childrenOf(grand);
      const at = uncles.findIndex((b) => b.stableId === parent);
      moves.push({ kind: 'move_block', block: id, page: page.id, parent: grand, position: at + 1 });
    }

    if (moves.length === 0) {
      toast(deeper ? 'no hay un hermano encima al que entrar' : 'ya están en el primer nivel');
      return;
    }
    for (const move of moves) {
      if (!(await submitQuietly(move))) break;
    }
    // Lo escogido sigue escogido: se puede volver a pulsar Tab sin reapuntar.
    callbacks.onReload(null);
  };

  /*
   * Quitar lo escogido.
   *
   * @invariant ASelectionIsRemovedLeavesFirst. El grafo no quita un bloque que
   * todavia tenga hijos, asi que se va de abajo hacia arriba y con una operacion
   * por bloque: la secuencia queda auditable paso a paso, igual que vaciar una
   * pagina.
   *
   * @invariant SelectingAParentSelectsWhatHangsFromIt: un bloque escogido con su
   * subarbol plegado se lleva el subarbol, y el aviso lo dice antes.
   *
   * @invariant DiscardingASelectionIsDeliberate.
   */
  const dropPicked = async (): Promise<void> => {
    if (picked.size === 0) return;
    const all = new Set<string>();
    for (const id of picked) for (const each of withDescendants(id)) all.add(each);

    const written = [...all].filter((id) => {
      const node = findNode(tree, id);
      return node !== null && node.block.content.trim() !== '';
    }).length;

    if (written > 0) {
      const cuenta =
        all.size === picked.size
          ? `${all.size} bloques`
          : `${picked.size} bloques y lo que cuelga de ellos, ${all.size} en total`;
      if (!await veraConfirm(`Se van a eliminar ${cuenta}. No se puede deshacer.`, true)) return;
    }

    // Las hojas primero: profundidad descendente sobre el arbol de la pagina.
    const depthOf = (id: string): number => {
      let depth = 0;
      let at = page.blocks.find((b) => b.stableId === id)?.parent ?? null;
      while (at !== null && depth < 1000) {
        depth += 1;
        at = page.blocks.find((b) => b.stableId === at)?.parent ?? null;
      }
      return depth;
    };
    const order = [...all].sort((x, y) => depthOf(y) - depthOf(x));

    clearPicked();
    for (const id of order) {
      if (!(await submitQuietly({ kind: 'remove_block', block: id }))) break;
    }
    callbacks.onReload(null);
  };

  function openEditor(
    node: Node,
    body: HTMLElement,
    placement?: number | SourceSelection,
  ): void {
    /*
     * Un dibujo recibe el cursor y no el editor.
     *
     * Aquí y no en cada sitio que llama, porque son tres y llegan por caminos
     * distintos: pulsando el bloque, cayendo en él con la flecha desde el de
     * arriba, y volviendo a la página después de un cambio estructural. Los dos
     * últimos abrían un campo de texto con las coordenadas del dibujo dentro, que
     * es exactamente lo que @invariant EditingADrawingOpensTheCanvas prohíbe: el
     * invariante estaba comprobado en el clic, y el clic no era la única puerta.
     *
     * Enfocado y sin editor, el bloque responde a las flechas y a Enter —ver
     * `drawingKeys`— y enseña el lápiz por donde se entra al lienzo.
     * @invariant TouchingADrawingIsNotEditingIt.
     */
    const table = readMarkdownTable(node.block.content);
    if (table !== null) {
      openTableVisualEditor(node, body, table);
      return;
    }
    if (
      looksLikeDrawing(node.block.content) || looksLikeProcess(node.block.content)
      || looksLikeBrowserProcess(node.block.content) || looksLikeParameter(node.block.content)
      || looksLikeSource(node.block.content) || looksLikeCommonSpace(node.block.content)
    ) {
      body.focus();
      return;
    }
    const near = neighbourhoods.get(node.block.stableId);
    if (near === undefined) return;
    startEditing(
      node.block,
      body,
      callbacks,
      options,
      {
        page: page.id,
        view: page,
        near,
        children: node.children.map((child) => child.block.stableId),
      },
      placement,
    );
  }

  function openTableVisualEditor(
    node: Node,
    body: HTMLElement,
    table: MarkdownTable,
    initial?: TableCellAddress,
  ): void {
    if (body.querySelector('input, textarea') !== null) return;
    mountMarkdownTableEditor(body, table, {
      ...(initial === undefined ? {} : { initial }),
      save: async (source) => {
        if (source !== null && !(await submitQuietly({
          kind: 'edit_block',
          block: node.block.stableId,
          content: source,
        }))) return false;
        callbacks.onReload(null);
        return true;
      },
    });
  }

  /**
   * Abre la fuente canónica de cualquier representación derivada.
   *
   * Pasa deliberadamente alrededor de `openEditor`: tocar un dibujo sigue
   * enfocándolo y el proceso conserva Enter para ejecutar. Sólo el control
   * explícito de código elige editar coordenadas o declaración como fuente.
   */
  function openDerivedSourceEditor(node: Node, body: HTMLElement): void {
    const near = neighbourhoods.get(node.block.stableId);
    if (near === undefined) return;
    startEditing(
      node.block,
      body,
      callbacks,
      options,
      {
        page: page.id,
        view: page,
        near,
        children: node.children.map((child) => child.block.stableId),
      },
      0,
      true,
    );
  }

  /*
   * Los bloques de primer nivel van siempre con viñeta.
   *
   * Numerarlos sería una propiedad de la página y no de un bloque, y el gesto que
   * existe es sobre un bloque. Queda anotado en la spec como pregunta abierta en
   * vez de resuelto a medias aquí.
   */
  /*
   * Una página grande se entrega como se lee: primero el comienzo y después lo
   * que sigue, sin retenerlo todo detrás de una composición monolítica.
   *
   * El servidor ya contestó y el contenido está completo en memoria; lo que se
   * reparte aquí es el trabajo de Markdown y DOM. Cada lote devuelve el turno al
   * navegador para que pueda pintar, desplazar y actualizar el progreso. Así una
   * página con tablas y cientos de bloques no se presenta como cuarenta segundos
   * de silencio seguidos por una aparición súbita.
   */
  interface DrawEntry {
    node: Node;
    depth: number;
    ordinal: number | null;
    continuingAncestors: readonly boolean[];
    hasNextSibling: boolean;
  }
  const entries: DrawEntry[] = [];
  const queue = (
    node: Node,
    depth: number,
    ordinal: number | null,
    continuingAncestors: readonly boolean[] = [],
    hasNextSibling = false,
  ): void => {
    entries.push({ node, depth, ordinal, continuingAncestors, hasNextSibling });
    if (folded.has(node.block.stableId)) return;
    const numbered = readChildListStyle(page.blockProperties?.[node.block.stableId]) === 'numbered';
    const childAncestors = depth === 0
      ? continuingAncestors
      : [...continuingAncestors, hasNextSibling];
    node.children.forEach((child, index) =>
      queue(
        child,
        depth + 1,
        numbered ? index + 1 : null,
        childAncestors,
        index < node.children.length - 1,
      ),
    );
  };
  for (const root of tree) queue(root, 0, null);

  const progressive = focus === null && focusRoot === null && needsProgressiveComposition(page.blocks);
  if (!progressive) {
    for (const root of tree) drawBlock(root, 0);
    wireFootnotes(list);
    wireAnchors(list);
  } else {
    const progress = document.createElement('p');
    progress.className = 'page-compose-progress';
    progress.setAttribute('role', 'status');
    progress.setAttribute('aria-live', 'polite');
    list.append(progress);

    let at = 0;
    let first = true;
    const batch = (): void => {
      // Si se navegó mientras esta página se componía, su lista ya no está en
      // el documento. No se sigue trabajando ni se mezcla la página anterior
      // con la nueva.
      if (!list.isConnected) return;
      // El primer cuadro entrega doce bloques: suele cubrir el primer viewport
      // sin convertir una página mediana en una aparición bloqueante. Los
      // siguientes usan un pequeño
      // presupuesto temporal: una página de prosa sencilla no necesita ciento
      // cuarenta cuadros para componerse, pero una tabla costosa tampoco puede
      // secuestrar el hilo indefinidamente.
      const began = performance.now();
      const cap = Math.min(at + (first ? 12 : 64), entries.length);
      const minimum = Math.min(at + (first ? 12 : 6), entries.length);
      while (at < cap && (at < minimum || performance.now() - began < 6)) {
        const entry = entries[at];
        if (entry !== undefined) {
          drawBlock(
            entry.node,
            entry.depth,
            entry.ordinal,
            false,
            entry.continuingAncestors,
            entry.hasNextSibling,
          );
          // `drawBlock` añade al final; el estado debe permanecer después de lo
          // ya compuesto y no intercalarse antes del lote siguiente.
          list.append(progress);
        }
        at += 1;
      }
      // Los diagramas del lote visible pueden empezar ahora; no esperan a que
      // cientos de bloques posteriores terminen de entrar al documento.
      renderMermaidProgressively(list);
      // Una página larga entra por lotes. El decorador general ya pasó por los
      // enlaces anteriores, pero éstos acaban de nacer y deben recibir la misma
      // señal de salida sin esperar una segunda apertura de la página.
      decorateExternalLinks(list);
      first = false;
      progress.textContent = `Componiendo la página… ${at} de ${entries.length} bloques`;
      if (at < entries.length) {
        window.requestAnimationFrame(batch);
        return;
      }
      wireFootnotes(list);
      wireAnchors(list);
      wireCataloguedMedia(container, page);
      progress.remove();
    };
    // El primer lote se compone ahora: el título y el inicio llegan en la misma
    // pintura. Los siguientes sí ceden un cuadro entre sí.
    batch();
  }

  // Una página sin bloques no tenía dónde pulsar, así que crearla dejaba a
  // quien la creó mirando una página en la que no podía escribir.
  /*
   * Una página sin bloques ofrece dónde escribir, no un botón que lo prometa.
   *
   * Aquí había un botón que decía «escribir el primer bloque». Cumplía de
   * palabra y fallaba de hecho: obligaba a leer una etiqueta, apuntarle y
   * pulsarla para llegar al sitio donde se escribe, cuando el sitio donde se
   * escribe podía estar ahí desde el principio. Escribir es lo único que se
   * puede hacer en una página vacía; pedir un gesto para desbloquearlo es poner
   * una puerta delante de la única habitación.
   *
   * Así que se dibuja el bloque: su viñeta y su renglón, con el cursor dentro.
   * Es lo mismo que se ve al borrar el último bloque de una página, y es lo que
   * uno espera de un editor de bloques desde hace quince años.
   *
   * El bloque nace al recibir el foco, no al dibujarse. Crearlo por el mero
   * hecho de mirar dejaría una operación firmada en el registro cada vez que
   * alguien abre una página vacía, y el registro de Vera dice quién hizo qué:
   * no puede llenarse de cosas que nadie hizo. Poner el cursor ahí sí es haber
   * decidido escribir.
   */
  if (tree.length === 0) {
    const row = document.createElement('div');
    row.className = 'block';

    const mark = document.createElement('span');
    mark.className = 'bullet phantom';
    mark.setAttribute('aria-hidden', 'true');

    const body = document.createElement('div');
    body.className = 'body';

    const editor = document.createElement('textarea');
    editor.className = 'editor';
    editor.rows = 1;
    editor.setAttribute('aria-label', 'Escribir el primer bloque');
    editor.placeholder = 'escribe aquí';

    let born = false;
    editor.addEventListener('focus', () => {
      // Una sola vez: el foco vuelve a este campo mientras la página se rehace.
      if (born) return;
      born = true;
      void api
        .submit({ kind: 'create_block', page: page.id, parent: null, position: 0, content: '' })
        .then((result) => {
          if (result.status === 'rejected') {
            born = false;
            toast(`rechazado: ${result.reason}`);
            return;
          }
          callbacks.onReload({ block: result.subjectId, at: 0 });
        })
        .catch(() => {
          born = false;
          toast('no se pudo crear el bloque: sin conexión con el servidor');
        });
    });

    body.append(editor);
    row.append(mark, body);
    list.append(row);
  }

  // Un cambio estructural rehace la página y pide seguir editando donde el
  // modelo dice que quedó el cursor.
  if (focus !== null) {
    const seat = editors.get(focus.block);
    if (seat !== undefined) {
      const row = seat.body.closest<HTMLElement>('.block');
      if (focus.at === null) {
        // Las hojas tienen un `span.fold.empty` para conservar la columna. No
        // puede ganar esta búsqueda: acepta `focus()` sin volverse el elemento
        // activo y la continuidad se pierde en silencio. Sólo controles reales.
        row?.querySelector<HTMLButtonElement>('button.fold, button.bullet')?.focus({ preventScroll: true });
        row?.scrollIntoView({ block: 'nearest' });
      }
      else {
        row?.scrollIntoView({ block: 'nearest' });
        openEditor(seat.node, seat.body, focus.at);
      }
    }
  }

  /*
   * Las teclas que actuan sobre lo escogido.
   *
   * Cuelgan del documento y no de un elemento porque una seleccion no tiene
   * foco: no hay nada donde escribir mientras esta puesta, y ese es justo su
   * significado. Se retira el oyente al volver a dibujar, o se acumularia uno
   * por repintado.
   */
  const onPickedKeys = (event: KeyboardEvent): void => {
    // Escribiendo manda el cursor: la seleccion ya se deshizo al abrir el editor.
    const at = document.activeElement;
    if (at instanceof HTMLTextAreaElement || at instanceof HTMLInputElement) return;
    if (at instanceof HTMLElement && at.isContentEditable) return;

    if (event.key === 'Escape' && picked.size > 0) {
      event.preventDefault();
      clearPicked();
      return;
    }
    if (event.altKey && event.shiftKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      if (picked.size === 0) return;
      event.preventDefault();
      void movePickedVertically(event.key === 'ArrowUp');
      return;
    }
    if (event.shiftKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      if (pickedOn === null) return;
      event.preventDefault();
      // La primera vez escoge el bloque de partida; a partir de ahi, estira.
      if (picked.size === 0) {
        picked.add(pickedOn);
        pickedTo = pickedOn;
        paintPicked();
      }
      stretch(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if ((event.key === 'Backspace' || event.key === 'Delete') && picked.size > 0) {
      event.preventDefault();
      void dropPicked();
      return;
    }
    if (event.key === 'Tab' && picked.size > 0) {
      // Sin esto, Tab se lleva el foco a otro control y la seleccion se queda
      // puesta sobre algo que ya no responde a las teclas.
      event.preventDefault();
      void shiftPicked(!event.shiftKey);
    }
  };
  document.addEventListener('keydown', onPickedKeys);
  dropPickedKeys = (): void => document.removeEventListener('keydown', onPickedKeys);

  // Los diagramas se dibujan después del texto: la biblioteca se carga sola y
  // la página no espera por ella para poder leerse.
  if (!progressive) renderMermaidProgressively(list);

  /*
   * Una página `tipo:: concepto` es, además de su escritura ordinaria, el lugar
   * donde el grafo reúne todo lo que usa o menciona ese concepto. La lista no
   * se guarda en la página: llega derivada y se puede buscar sin salir de ella.
   */
  if (page.concept !== undefined && page.concept !== null) {
    const members = page.concept.members;
    const whole = document.createElement('section');
    whole.className = 'concept-members';
    const heading = document.createElement('h2');
    heading.textContent = `En el grafo (${members.length})`;
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = 'Buscar dentro de estas páginas';
    search.setAttribute('aria-label', 'buscar dentro de las páginas vinculadas a este concepto');
    const results = document.createElement('ul');

    const draw = (): void => {
      const query = search.value.trim().toLocaleLowerCase();
      results.replaceChildren();
      for (const member of members.filter((one) =>
        query === '' || `${one.title} ${one.excerpt}`.toLocaleLowerCase().includes(query),
      )) {
        const row = document.createElement('li');
        const link = document.createElement('button');
        link.type = 'button';
        link.textContent = member.title;
        link.addEventListener('click', () => callbacks.onOpen(member.page, 'followed_reference'));
        const modes = document.createElement('span');
        modes.className = 'concept-member-kinds';
        modes.textContent = [
          member.declared ? 'declarado' : '',
          member.linked ? 'enlazado' : '',
          member.mentioned && !member.linked ? 'mención potencial' : '',
        ].filter(Boolean).join(' · ');
        row.append(link, modes);
        if (member.excerpt !== '') {
          const said = document.createElement('div');
          said.className = 'markdown-preview';
          renderPreview(said, member.excerpt);
          row.append(said);
        }
        results.append(row);
      }
      // Buscar recompone la lista y con ella sus extractos. Se marca después de
      // cada composición para que un enlace que aparece por el filtro no vuelva
      // al azul del navegador ni pierda su signo de salida.
      decorateExternalLinks(results);
    };
    search.addEventListener('input', draw);
    draw();
    whole.append(heading, search, results);
    container.append(whole);
  }

  /*
   * Las páginas que contestan propiedades recuperan aquí su significado.
   * Una misma palabra puede contestar preguntas distintas; cada propiedad
   * conserva por eso su propio conjunto y su propio buscador.
   */
  if (page.propertyValue !== undefined && page.propertyValue !== null) {
    const topic = corpusNames().topic;
    const memberships = page.propertyValue.properties.filter((one) =>
      page.concept === null || page.concept === undefined || titleKey(one.key) !== titleKey(topic));
    if (memberships.length > 0) {
      const whole = document.createElement('section');
      whole.className = 'property-value-members';
      const heading = document.createElement('h2');
      heading.textContent = memberships.length === 1
        ? `Valor de ${memberships[0]!.key}`
        : 'Valor de propiedades';
      whole.append(heading);

      for (const membership of memberships) {
        const group = document.createElement('section');
        group.className = 'property-value-membership';
        if (memberships.length > 1) {
          const subheading = document.createElement('h3');
          subheading.textContent = membership.key;
          group.append(subheading);
        }
        const status = document.createElement('p');
        status.className = 'property-value-status';
        status.textContent = membership.declared
          ? `Valor declarado de ${membership.key} · ${membership.members.length} páginas`
          : `Valor observado de ${membership.key} · ${membership.members.length} páginas`;
        const search = document.createElement('input');
        search.type = 'search';
        search.placeholder = `Buscar páginas con ${membership.key} = ${page.title}`;
        search.setAttribute('aria-label', `buscar páginas cuyo valor de ${membership.key} es ${page.title}`);
        const results = document.createElement('ul');
        const draw = (): void => {
          const query = search.value.trim().toLocaleLowerCase();
          results.replaceChildren();
          for (const member of membership.members.filter((one) =>
            query === '' || `${one.title} ${one.excerpt}`.toLocaleLowerCase().includes(query))) {
            const row = document.createElement('li');
            const link = document.createElement('button');
            link.type = 'button';
            link.textContent = member.title;
            link.addEventListener('click', () => callbacks.onOpen(member.page, 'followed_reference'));
            row.append(link);
            if (member.excerpt !== '') {
              const said = document.createElement('div');
              said.className = 'markdown-preview';
              renderPreview(said, member.excerpt);
              row.append(said);
            }
            results.append(row);
          }
          decorateExternalLinks(results);
        };
        search.addEventListener('input', draw);
        draw();
        group.append(status, search, results);
        whole.append(group);
      }
      container.append(whole);
    }
  }

  /*
   * Registro único de relaciones, en los dos sentidos.
   *
   * Una mención es evidencia observada en el texto. Una relación es una
   * declaración con identidad propia. No son el mismo dato, pero sí describen
   * la misma vecindad y por eso comparten una fila. El front matter conserva
   * sólo propiedades: nunca se usa como un segundo compositor relacional.
   */
  {
    const { namedBy: named, names } = pageReferenceRows(page);

    if (!readOnly || names.length + named.length > 0) {
      const whole = foldingSection(
        `referencias:${page.id}`,
        `Relaciones (${names.length + named.length})`,
        2,
      );
      whole.section.classList.add('references');
      const section = whole.body;

      if (!readOnly) {
        const add = document.createElement('button');
        add.type = 'button';
        add.className = 'relation-add';
        add.textContent = '+ Relacionar otra página';
        add.setAttribute('aria-expanded', 'false');
        add.addEventListener('click', () => {
          void editRelation(section, null, undefined, page, toast, callbacks);
        });
        section.append(add);
      }

      const list = (
        rows: PageReferenceRow[],
        gesture: 'followed_reference' | 'followed_backlink',
      ): HTMLElement => {
        const ul = document.createElement('ul');
        for (const row of rows) {
          const item = document.createElement('li');
          item.className = 'reference';

          const held = row.relation ?? undefined;
          if (held !== undefined) item.classList.add('relation-declared');

          const link = document.createElement('div');
          link.className = 'backlink';
          link.tabIndex = 0;
          link.setAttribute('role', 'button');

          const where = document.createElement('span');
          where.className = 'backlink-page';
          where.textContent = row.title;
          // Una página nombrada y todavía sin escribir es una deuda a la vista,
          // no un enlace roto: se dibuja como lo que es.
          if (row.page === null) where.classList.add('unwritten');

          const said = document.createElement('div');
          said.className = 'backlink-excerpt markdown-preview';
          if (referenceExcerptAddsContext(row.title, row.excerpt)) {
            renderPreview(said, row.excerpt, gesture);
          }

          link.append(where);
          if (said.childNodes.length > 0) link.append(said);
          const open = (): void => callbacks.onOpen(
            row.page ?? row.title,
            gesture,
            held?.revision == null
              ? null
              : { id: held.stableId, revision: held.revision, content: held.said },
          );
          link.addEventListener('click', (event) => {
            if ((event.target as HTMLElement).closest('a') !== null) return;
            open();
          });
          link.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            open();
          });

          const relationLine = document.createElement('div');
          relationLine.className = 'relation-link-line';
          relationLine.append(link);

          // La pluma pertenece visualmente al vínculo que modifica. Sólo la
          // columna saliente expresa lo que esta página afirma; lo entrante se
          // edita desde su página origen.
          if (!readOnly && gesture === 'followed_reference') {
            const edit = document.createElement('button');
            edit.type = 'button';
            edit.className = 'relation-edit';
            edit.innerHTML = icon('feather');
            edit.title = held === undefined
              ? `Declarar relación con ${row.title}`
              : `Editar relación con ${row.title}`;
            edit.setAttribute('aria-label', edit.title);
            edit.setAttribute('aria-expanded', 'false');
            if (held !== undefined) edit.classList.add('explained');
            edit.addEventListener('click', (event) => {
              event.stopPropagation();
              void editRelation(item, row, held, page, toast, callbacks);
            });
            relationLine.append(edit);
          }

          item.append(relationLine);

          const evidence = document.createElement('span');
          evidence.className = 'relation-evidence';
          evidence.textContent = row.mentioned && held !== undefined
            ? 'mencionada · declarada'
            : row.mentioned ? 'mencionada en el contenido' : 'declarada';
          item.append(evidence);

          // Y debajo, lo que se dijo de ella. Es la prueba de que lo escrito se
          // escribió: sin enseñarlo, guardar y no guardar se ven igual.
          if (held !== undefined) {
            const said = document.createElement('div');
            said.className = 'relation-said';
            const term = document.createElement('span');
            term.className = 'relation-term';
            term.textContent = held.term ?? 'relación no declarada';
            if (held.term === null) term.classList.add('relation-undeclared');
            said.append(term);
            const explanation = document.createElement('div');
            renderRelationOutline(
              explanation, held, callbacks, true,
              (host, content) => renderPreview(host, content, gesture),
            );
            said.append(explanation);
            item.append(said);
          }

          ul.append(item);
        }
        return ul;
      };

      const columns = document.createElement('div');
      columns.className = 'reference-columns';
      /*
       * Lo entrante a la izquierda y lo saliente a la derecha, en el orden en
       * que se lee: primero quién llegó hasta aquí y después hacia dónde sale
       * esta página. La flecha va de izquierda a derecha y las columnas también.
       */
      for (const [name, rows, gesture, way] of [
        ['La nombran', named, 'followed_backlink', 'in'],
        ['Nombra a', names, 'followed_reference', 'out'],
      ] as [string, PageReferenceRow[], 'followed_reference' | 'followed_backlink', 'in' | 'out'][]) {
        if (rows.length === 0) continue;
        const column = foldingSection(`ref:${name}`, `${name} (${rows.length})`, 3);
        column.section.classList.add('reference-column', `reference-${way}`);
        column.body.append(list(rows, gesture));
        columns.append(column.section);
      }
      if (columns.children.length > 0) section.append(columns);

      container.append(whole.section);
    }
  }

  // Pulsar un medio presentado abre su ficha. No se usa doble clic: en lectura
  // una imagen no tiene otra acción primaria y la catalogación debe descubrirse.
  wireCataloguedMedia(container, page);
  wireExternalLinks(container);
  void showLibrarianTurns(container, page, callbacks);
}

/*
 * Lo plegado al pie, recordado mientras dure la sesión.
 *
 * Cada guardado redibuja la página entera, así que sin esto una sección plegada
 * se abriría sola en cuanto alguien escribiera una letra. No baja al corpus: qué
 * tiene uno plegado es del taller, como lo es dónde está el divisor.
 */
const foldBelow = new Map<string, boolean>();

/**
 * El pie acompaña la lectura sin anticiparse a ella.
 *
 * Las referencias pueden ser muy numerosas y describen el vecindario de la
 * página, no su cuerpo. Por eso el conjunto exterior nace plegado. Las demás
 * secciones conservan el comportamiento anterior, abiertas, y cualquier gesto
 * posterior se recuerda durante la sesión en `foldBelow`.
 */
export function initialFoldingOpen(name: string, remembered?: boolean): boolean {
  return remembered ?? !name.startsWith('referencias:');
}

/**
 * Una sección del pie que se pliega.
 *
 * `details` y `summary` del navegador y no un botón propio: traen el teclado, el
 * lector de pantalla y el triángulo sin que haya que escribirlos, y lo que se
 * pliega sigue estando en el documento —se encuentra buscando en la página.
 */
function foldingSection(name: string, label: string, level: 2 | 3): {
  section: HTMLElement;
  body: HTMLElement;
} {
  const section = document.createElement('details');
  section.className = 'folding';
  section.open = initialFoldingOpen(name, foldBelow.get(name));
  section.addEventListener('toggle', () => {
    foldBelow.set(name, section.open);
  });

  const head = document.createElement('summary');
  const title = document.createElement(level === 2 ? 'h2' : 'h3');
  title.textContent = label;
  head.append(title);

  const body = document.createElement('div');
  body.className = 'folding-body';

  section.append(head, body);
  return { section, body };
}

/**
 * Declara o corrige una relación en un solo gesto.
 *
 * Destino, tipo y explicación son partes de una misma intención. La mención
 * textual sigue siendo evidencia derivada: guardar aquí nunca reescribe el
 * cuerpo para fabricar un wikienlace.
 */
async function editRelation(
  host: HTMLElement,
  row: PageReferenceRow | null,
  held: CrossingRow | undefined,
  page: PageView,
  notify: (message: string) => void,
  callbacks: OutlinerCallbacks,
): Promise<void> {
  const toggle = host.querySelector<HTMLButtonElement>('.relation-edit, .relation-add');
  const open = host.querySelector<HTMLElement>(':scope > .relation-ask');
  if (open !== null) {
    open.remove();
    host.classList.remove('relation-editing');
    toggle?.setAttribute('aria-expanded', 'false');
    toggle?.focus();
    return;
  }

  const asking = document.createElement('form');
  asking.className = 'relation-ask';

  const destination = document.createElement('label');
  destination.className = 'relation-meta relation-ask-target';
  const destinationCaption = document.createElement('span');
  destinationCaption.textContent = 'Página';
  const target = document.createElement('input');
  target.type = 'text';
  target.className = 'relation-target';
  target.placeholder = 'página relacionada';
  target.required = true;
  target.value = row?.title ?? '';
  target.readOnly = row !== null;
  target.setAttribute('aria-label', 'página relacionada');
  const targets = document.createElement('datalist');
  targets.id = `relation-target-options-${relationTypeFieldCounter + 1}`;
  target.setAttribute('list', targets.id);
  destination.append(destinationCaption, target, targets);

  let knownPages: Awaited<ReturnType<typeof api.pages>> = [];
  const knownPagesReady = api.pages().then((pages) => {
    knownPages = pages.filter((candidate) => candidate.id !== page.id);
    for (const candidate of knownPages) targets.append(new Option(candidate.title, candidate.title));
    return knownPages;
  }).catch(() => knownPages);

  const meta = document.createElement('label');
  meta.className = 'relation-meta relation-ask-type';
  const caption = document.createElement('span');
  caption.textContent = 'Relación';
  const { field: type, list: typeOptions } = relationTypeField(held?.term ?? null);
  meta.append(caption, type, typeOptions);

  const field = document.createElement('textarea');
  field.className = 'relation-field';
  field.rows = 2;
  field.placeholder = 'explicación opcional';
  field.setAttribute('aria-label', field.placeholder);
  // Lo que ya había, para poder corregirlo en vez de escribirlo otra vez. La
  // tipología vive en su selector: la caja contiene sólo la voz de la relación.
  field.value = held?.said ?? '';

  const actions = document.createElement('div');
  actions.className = 'relation-ask-actions';
  const actionButton = document.createElement('button');
  actionButton.type = 'submit';
  actionButton.textContent = held === undefined ? 'Declarar relación' : 'Actualizar relación';
  actions.append(actionButton);

  if (row === null) asking.append(destination);
  asking.append(meta, field, actions);
  host.append(asking);
  host.classList.add('relation-editing');
  toggle?.setAttribute('aria-expanded', 'true');

  const autosize = (): void => {
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight}px`;
  };
  field.addEventListener('input', autosize);
  (row === null ? target : field).focus();
  if (row !== null) field.select();
  autosize();

  let settled = false;

  const close = (): void => {
    settled = true;
    asking.remove();
    host.classList.remove('relation-editing');
    toggle?.setAttribute('aria-expanded', 'false');
    toggle?.focus();
  };

  const save = async (): Promise<void> => {
    if (settled) return;
    const clean = field.value.trim();
    const term = type.value.trim();
    if (row === null || row.page === null) await knownPagesReady;
    const selected = row?.page === null || row === null
      ? knownPages.find((candidate) =>
          candidate.title.trim().toLocaleLowerCase() === target.value.trim().toLocaleLowerCase())
      : { id: row.page, title: row.title };
    if (selected === undefined || selected.id === null) {
      target.setCustomValidity('Elige una página existente.');
      target.reportValidity();
      target.focus();
      return;
    }
    target.setCustomValidity('');
    settled = true;
    actionButton.disabled = true;

    if (held !== undefined) {
      if (held.fromBlock === null) {
        const written = await api.submitCanonical({
          kind: 'edit_crossing',
          crossing: held.stableId,
          content: clean,
          term: term === '' ? undefined : term,
        });
        if (written.status === 'rejected') {
          notify(`no se pudo actualizar la relación: ${written.reason}`);
          callbacks.onReload(null, reloadAfterDerivedWriting());
        }
        else {
          notify(`cambiada la relación con ${selected.title}`);
          callbacks.onReload(null, reloadAfterDerivedWriting());
        }
        return;
      }
      const changes: Array<Parameters<typeof api.submitCanonicalBatch>[0][number]> = [{
        change: { kind: 'edit_block', block: held.connective, content: clean },
      }];
      if (term === '' && held.term !== null) {
        changes.push({ change: {
          kind: 'remove_property', block: held.connective, propertyKey: names.term,
        } });
      } else if (term !== '') {
        changes.push({ change: {
          kind: 'set_property', block: held.connective,
          propertyKey: names.term, propertyValue: term,
        } });
      }
      const written = await api.submitCanonicalBatch(changes);
      if (written.status === 'rejected') {
        notify(`no se pudo actualizar la relación: ${written.reason}`);
        settled = false;
        actionButton.disabled = false;
        return;
      }
      notify(`cambiada la relación con ${selected.title}`);
      callbacks.onReload(null, reloadAfterDerivedWriting());
      return;
    }

    const born = await api.submitCanonical({
      kind: 'create_crossing',
      fromPage: page.id,
      toPage: selected.id,
      content: clean,
      term: term === '' ? undefined : term,
    });
    if (born.status === 'rejected') {
      notify(`no se pudo declarar la relación: ${born.reason}`);
      // Puede haber sido aceptada antes y haberse perdido sólo la respuesta.
      // Reconciliar enseña esa relación en vez de dejar una caja vacía que al
      // segundo intento contesta «ya existe».
      callbacks.onReload(null, reloadAfterDerivedWriting());
      return;
    }
    notify(`declarada la relación con ${selected.title}`);
    callbacks.onReload(null, reloadAfterDerivedWriting());
  };

  asking.addEventListener('submit', (event) => {
    event.preventDefault();
    void save();
  });
  field.addEventListener('keydown', (event) => {
    // Enter guarda; con Shift, salta de línea. Es lo mismo que hace un bloque, y
    // aquí se está escribiendo la misma clase de cosa.
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void save();
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  });
  target.addEventListener('input', () => target.setCustomValidity(''));
}

/**
 * Parte «profundiza: la frase» en su término y su frase.
 *
 * Los dos puntos y no un espacio: el término puede llevarlos —«precede a»— y la
 * frase empieza por donde sea. Sin dos puntos, todo es frase: la prosa es
 * obligatoria y clasificar no.
 */
export function termAndProse(said: string): { term: string | null; prose: string } {
  const at = said.indexOf(':');
  if (at === -1) return { term: null, prose: said.trim() };
  const term = said.slice(0, at).trim();
  const prose = said.slice(at + 1).trim();
  // Unos dos puntos con media frase delante no son un término: son puntuación.
  if (term === '' || term.length > 24 || prose === '') return { term: null, prose: said.trim() };
  return { term, prose };
}

/**
 * Pregunta a qué página apunta esta relación, y con qué término.
 *
 * Se escribe en una línea —`profundiza [[Guemil]]`— porque son dos cosas y
 * pedirlas en dos pasos convertiría en trámite lo que es un apunte. El término
 * es lo que va delante y puede no ir: la prosa es obligatoria y clasificar no.
 */
export function explanationIn(said: string): { title: string; term: string | null } | null {
  const linked = /\[\[([^\]]+)\]\]/.exec(said);
  const title = (linked?.[1] ?? '').trim();
  if (title === '') {
    // Sin corchetes, lo escrito es el título entero y no hay término: adivinar
    // dónde acaba uno y empieza el otro sería inventarse una separación.
    const bare = said.trim();
    return bare === '' ? null : { title: bare, term: null };
  }
  const before = said.slice(0, linked?.index ?? 0).trim();
  return { title, term: before === '' ? null : before };
}

/**
 * Crea la conectiva: un bloque que cuelga de aquel desde el que se afirma.
 *
 * Tres operaciones ordinarias y ninguna propia —@guarantee
 * ComposingIsWritingAndNothingElse—: el bloque, a dónde apunta y, si se dijo,
 * con qué término. Después se abre para escribir, porque lo que falta es
 * justamente lo único que Vera no puede poner.
 */
async function explainFrom(
  host: HTMLElement,
  from: BlockView,
  page: string,
  notify: (message: string) => void,
  callbacks: OutlinerCallbacks,
): Promise<void> {
  // Se pregunta donde se está leyendo, en un renglón bajo el bloque, y no en un
  // diálogo del navegador: lo que se está haciendo es escribir sobre lo que se
  // tiene delante, y un cuadro modal tapa justamente eso.
  const asking = document.createElement('div');
  asking.className = 'relation-ask';
  host.append(asking);

  editInPlace(asking, '', 'término y página, p. ej. profundiza [[Guemil]]', async (said) => {
    const asked = explanationIn(said);
    if (asked === null) {
      notify('hace falta una página a la que apuntar');
      asking.remove();
      return true;
    }

    const born = await api.submit({
      kind: 'create_block',
      page,
      parent: from.stableId,
      position: 0,
      content: '',
    });
    if (born.status === 'rejected') {
      notify(`no se pudo explicar: ${born.reason}`);
      asking.remove();
      return true;
    }

    const connective = born.subjectId;
    const puesta = await api.submit({
      kind: 'set_property',
      block: connective,
      propertyKey: 'explica',
      propertyValue: `[[${asked.title}]]`,
    });
    if (puesta.status === 'rejected') {
      notify(`no se pudo explicar: ${puesta.reason}`);
      asking.remove();
      return true;
    }

    if (asked.term !== null) {
      await api.submit({
        kind: 'set_property',
        block: connective,
        propertyKey: 'término',
        propertyValue: asked.term,
      });
    }

    notify(`explicada la relación con ${asked.title}`);
    // El cursor donde va lo que falta: la frase. Es lo único que Vera no puede
    // poner, y es la relación entera.
    callbacks.onReload({ block: connective, at: 0 });
    return true;
  });
}

/**
 * La vecindad de cada bloque de la página, calculada una vez por render.
 *
 * Las teclas estructurales necesitan saber quién está encima, quién es hermano
 * y quién es abuelo. Recorrer el árbol en cada pulsación sería recalcular lo
 * mismo una y otra vez.
 */
export function buildNeighbourhoods(roots: Node[]): Map<string, Neighbourhood> {
  interface Seat {
    node: Node;
    parent: string | null;
    index: number;
  }

  const flat: Seat[] = [];
  const walk = (nodes: Node[], parent: string | null): void => {
    for (const [index, node] of nodes.entries()) {
      flat.push({ node, parent, index });
      walk(node.children, node.block.stableId);
    }
  };
  walk(roots, null);

  const seats = new Map(flat.map((seat) => [seat.node.block.stableId, seat]));
  const near = new Map<string, Neighbourhood>();

  for (const [at, seat] of flat.entries()) {
    const id = seat.node.block.stableId;
    const before = flat[at - 1];
    const after = flat[at + 1];

    // El hermano anterior es el que comparte padre y va justo antes en el orden
    // de lectura; buscarlo hacia atrás lo encuentra saltándose a los hijos.
    let previousSibling: string | null = null;
    for (let back = at - 1; back >= 0; back -= 1) {
      const candidate = flat[back];
      if (candidate === undefined) break;
      if (candidate.parent === seat.parent) {
        previousSibling = candidate.node.block.stableId;
        break;
      }
    }

    const parentSeat = seat.parent === null ? undefined : seats.get(seat.parent);

    near.set(id, {
      block: id,
      parent: seat.parent,
      index: seat.index,
      hasChildren: seat.node.children.length > 0,
      previousSibling,
      previousVisible:
        before === undefined
          ? null
          : {
              block: before.node.block.stableId,
              content: before.node.block.content,
              hasChildren: before.node.children.length > 0,
            },
      nextVisible: after === undefined ? null : after.node.block.stableId,
      grandparent: parentSeat?.parent ?? null,
      parentIndex: parentSeat?.index ?? 0,
    });
  }

  return near;
}

/** Lo que hace falta para llevar a cabo una decisión de tecla. */
interface Structural {
  page: string;
  block: BlockView;
  near: Neighbourhood;
  children: string[];
  callbacks: OutlinerCallbacks;
}

/**
 * Lleva a cabo la decisión enviando operaciones.
 *
 * @invariant EveryKeystrokeChangeIsAnOperation: partir, fusionar e indentar
 * envían operaciones ordinarias, con la misma procedencia y el mismo orden que
 * cualquier otro cambio. La fluidez no compra ningún atajo hacia el grafo.
 */
async function perform(outcome: KeyOutcome, context: Structural): Promise<void> {
  const { page, block, near, children, callbacks } = context;

  try {
    switch (outcome.kind) {
      case 'ninguno':
        return;

      case 'rechazo':
        // @invariant RefusalsAreVisible: el silencio sería indistinguible de una
        // tecla que no registró.
        toast(outcome.reason);
        return;

      case 'partir': {
        // El bloque conserva su identidad y su cabeza; la cola nace aparte.
        await api.submit({ kind: 'edit_block', block: block.stableId, content: outcome.head });
        const created = await api.submit({
          kind: 'create_block',
          page,
          parent: outcome.parent,
          position: outcome.position,
          content: outcome.tail,
        });
        callbacks.onReload(
          created.status === 'rejected' ? null : { block: created.subjectId, at: 0 },
        );
        return;
      }

      case 'insertar-encima':
        await api.submit({
          kind: 'create_block',
          page,
          parent: outcome.parent,
          position: outcome.position,
          content: '',
        });
        callbacks.onReload({ block: block.stableId, at: 0 });
        return;

      case 'indentar':
      case 'desindentar': {
        const moved = await api.submit({
          kind: 'move_block',
          block: block.stableId,
          page,
          parent: outcome.parent,
          position: outcome.position,
        });
        if (moved.status === 'rejected') toast(`rechazado: ${moved.reason}`);
        callbacks.onReload({ block: block.stableId, at: 0 });
        return;
      }

      case 'quitar-encima': {
        const removed = await api.submit({ kind: 'remove_block', block: outcome.target });
        if (removed.status === 'rejected') toast(`rechazado: ${removed.reason}`);
        callbacks.onReload({ block: block.stableId, at: 0 });
        return;
      }

      case 'fusionar': {
        // Los hijos se mudan antes de quitar el bloque: sólo una hoja se puede
        // quitar, y así ninguno queda huérfano por un padre que desapareció.
        for (const child of children) {
          await api.submit({
            kind: 'move_block',
            block: child,
            page,
            parent: outcome.into,
            position: Number.MAX_SAFE_INTEGER,
          });
        }
        await api.submit({ kind: 'edit_block', block: outcome.into, content: outcome.content });
        const removed = await api.submit({ kind: 'remove_block', block: block.stableId });
        if (removed.status === 'rejected') {
          toast(`rechazado: ${removed.reason}`);
          callbacks.onReload(null);
          return;
        }
        callbacks.onReload({ block: outcome.into, at: outcome.caret });
        return;
      }

      case 'mover-foco':
        callbacks.onReload({
          block: outcome.block,
          at: outcome.at === 'inicio' ? 0 : Number.MAX_SAFE_INTEGER,
        });
        return;
    }
  } catch {
    toast('no se pudo aplicar el cambio: sin conexión con el servidor');
  }
  void near;
}


/** Una entrada ofrecida por el autocompletado. */
interface Candidate {
  /** Lo que se escribe al elegirla. */
  value: string;
  label: string;
  hint?: string;
}

/**
 * Busca candidatos para lo que hay abierto.
 *
 * Las páginas y los bloques se piden al servidor, que es quien sabe qué hay en
 * el grafo; los comandos son una lista fija que vive en el cliente porque no
 * dependen del contenido.
 */
async function candidatesFor(
  open: Open,
  query: string,
  pages: readonly PageSummary[] = [],
): Promise<Candidate[]> {
  if (open.trigger === 'comando') {
    return matchingCommands(query).map((command) => ({
      value: command.name,
      label: command.name,
      hint: command.hint,
    }));
  }

  if (query.trim() === '') return [];

  /*
   * Una referencia a página sólo necesita títulos.
   *
   * El índice ya está en memoria para navegar, resolver direcciones y completar
   * enlaces. Pedir `/search` aquí hacía una búsqueda de texto completo en cada
   * pulsación y dejaba varias peticiones compitiendo mientras se escribía. Las
   * etiquetas nombran páginas también, así que siguen exactamente este camino.
   */
  if (open.trigger === 'pagina' || open.trigger === 'etiqueta') {
    return suggestTitles(query, pages, 8).map((page) => ({
      value: page.title,
      label: page.title,
    }));
  }

  const hits = await api.search(query);
  const seen = new Set<string>();
  const out: Candidate[] = [];

  for (const hit of hits) {
    if (open.trigger === 'bloque') {
      if (hit.block === null || seen.has(hit.block)) continue;
      seen.add(hit.block);
      out.push({ value: hit.block, label: hit.excerpt, hint: 'bloque' });
    } else {
      // Páginas y etiquetas se completan con un título, que es lo que va entre
      // corchetes; el hallazgo puede venir de un bloque de esa página.
      if (hit.field !== 'page_title' || seen.has(hit.excerpt)) continue;
      seen.add(hit.excerpt);
      out.push({ value: hit.excerpt, label: hit.excerpt });
    }
    if (out.length >= 8) break;
  }

  return out;
}

/**
 * Qué carácter del texto dibujado hay debajo del punto que se pulsó.
 *
 * El navegador sabe contestarlo por dos nombres: `caretPositionFromPoint` es el
 * estándar y `caretRangeFromPoint` es como lo llama WebKit. Con el nodo y su
 * desplazamiento, un rango desde el principio del bloque hasta ahí cuenta los
 * caracteres visibles que quedan detrás, que es lo único que hace falta saber.
 *
 * @invariant TheCaretBeginsWhereItWasPut.
 */
function visibleOffsetAt(root: HTMLElement, x: number, y: number): number | null {
  const doc = root.ownerDocument;
  const legacy = doc as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };

  // `globalThis.Node` y no `Node` a secas: aquí dentro ese nombre es el nodo del
  // árbol de bloques, que es lo que este archivo dibuja.
  let node: globalThis.Node | null = null;
  let offset = 0;
  const position = doc.caretPositionFromPoint?.(x, y) ?? null;
  if (position !== null) {
    node = position.offsetNode;
    offset = position.offset;
  } else {
    const range = legacy.caretRangeFromPoint?.(x, y) ?? null;
    if (range !== null) {
      node = range.startContainer;
      offset = range.startOffset;
    }
  }

  // Fuera del bloque no hay nada que contestar: pulsar el margen no es señalar
  // una palabra, y contestar cero mandaría el cursor al principio del texto.
  if (node === null || !root.contains(node)) return null;

  const counted = doc.createRange();
  counted.selectNodeContents(root);
  try {
    counted.setEnd(node, offset);
  } catch {
    return null;
  }
  return counted.toString().length;
}

/**
 * Dónde poner el cursor al empezar a escribir por haber señalado una palabra.
 *
 * Devuelve `undefined` cuando el gesto no nombra una posición —se pulsó el
 * margen, el bloque no dibuja texto, o lo dibujado no viene de este fuente— y
 * entonces el cursor va al final, que es lo que hacía siempre.
 *
 * @invariant TheCaretBeginsWhereItWasPut.
 */
function caretFromClick(block: BlockView, body: HTMLElement, event: MouseEvent): number | undefined {
  const text = body.querySelector<HTMLElement>('.body-text');
  if (text === null) return undefined;

  const at = visibleOffsetAt(text, event.clientX, event.clientY);
  if (at === null) return undefined;

  /*
   * Lo dibujado y el fuente no son el mismo texto.
   *
   * La marca de una tarea, los asteriscos de una negrita, los corchetes de una
   * referencia y la dirección de un enlace están en uno y no en el otro, así que
   * la posición hay que traducirla. Ver caret.ts.
   */
  return sourceOffsetFor(block.content, text.textContent ?? '', at) ?? undefined;
}

/** Las teclas que llevan el cursor a otro sitio sin cambiar el texto. */
const MOVES_CARET = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
]);

/** El ancestro que se desplaza. En Vera es `#text`, pero no se da por sabido. */
function scrollerOf(element: HTMLElement): HTMLElement | null {
  let node = element.parentElement;
  while (node !== null) {
    const flow = getComputedStyle(node).overflowY;
    if (flow === 'auto' || flow === 'scroll') return node;
    node = node.parentElement;
  }
  return null;
}

/** Lo que mide una línea de este campo, con un respaldo si el estilo no lo dice. */
function lineHeightOf(editor: HTMLTextAreaElement): number {
  const style = getComputedStyle(editor);
  const declared = Number.parseFloat(style.lineHeight);
  if (Number.isFinite(declared)) return declared;
  const size = Number.parseFloat(style.fontSize);
  return Number.isFinite(size) ? size * 1.5 : 24;
}

/**
 * A qué altura, dentro del campo, cae la línea donde está el cursor.
 *
 * Un `textarea` no lo dice: no hay manera de preguntarle dónde dibujó una
 * posición. Se compone un espejo —un elemento con sus mismas medidas y su mismo
 * texto hasta el cursor— y se mide dónde termina. Es la técnica de siempre para
 * esto, y es exacta mientras el espejo herede lo que decide el reparto de
 * líneas: la fuente, el ancho, el relleno y cómo se parten las palabras.
 *
 * Se paga un reflujo, así que sólo se llama cuando hace falta: un bloque que
 * cabe entero en el visor se resuelve con sus medidas y sin espejo.
 */
function caretTopIn(editor: HTMLTextAreaElement, at: number): number {
  const style = getComputedStyle(editor);
  const mirror = document.createElement('div');
  const copied = [
    'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant',
    'letterSpacing', 'wordSpacing', 'lineHeight', 'textIndent', 'textTransform',
    'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
    'whiteSpace', 'overflowWrap', 'wordBreak', 'tabSize',
  ] as const;
  for (const property of copied) mirror.style[property] = style[property];
  mirror.style.boxSizing = 'border-box';
  mirror.style.width = `${editor.offsetWidth}px`;
  mirror.style.position = 'absolute';
  mirror.style.top = '0';
  mirror.style.left = '-9999px';
  mirror.style.height = 'auto';
  mirror.style.visibility = 'hidden';
  // Un `textarea` reparte así aunque el estilo calculado diga otra cosa.
  if (mirror.style.whiteSpace === '' || mirror.style.whiteSpace === 'normal') {
    mirror.style.whiteSpace = 'pre-wrap';
  }

  mirror.textContent = editor.value.slice(0, at);
  const mark = document.createElement('span');
  // Un carácter sin ancho: marca la línea sin poder empujarla a la siguiente.
  mark.textContent = '​';
  mirror.append(mark);

  document.body.append(mirror);
  const top = mark.offsetTop;
  mirror.remove();
  return top;
}

/**
 * Trae a la vista la línea que se está escribiendo, y sólo si hace falta.
 *
 * @invariant WhatIsBeingWrittenStaysInSight. La decisión —si se mueve y cuánto—
 * está en caret.ts y se prueba sin navegador; aquí se toman las medidas y se
 * aplica.
 */
function keepCaretInSight(editor: HTMLTextAreaElement, at: number): void {
  const scroller = scrollerOf(editor);
  if (scroller === null) return;

  const view = scroller.clientHeight;
  if (view === 0) return;

  const box = editor.getBoundingClientRect();
  const frame = scroller.getBoundingClientRect();
  const line = lineHeightOf(editor);
  const margin = Math.max(16, line);
  const toolbar = document.querySelector<HTMLElement>('.format-bar:not([hidden])');
  const topInset = toolbar === null ? margin : toolbar.getBoundingClientRect().height + 12;
  const tall = box.height + topInset + margin > view;

  const delta = scrollDeltaFor({
    top: box.top - frame.top,
    height: box.height,
    caret: tall ? caretTopIn(editor, at) : 0,
    line,
    view,
    margin,
    topInset,
  });
  if (delta !== 0) scroller.scrollTop += delta;
}

function startEditing(
  block: BlockView,
  body: HTMLElement,
  callbacks: OutlinerCallbacks,
  options: RenderOptions,
  context: { page: string; view: PageView; near: Neighbourhood; children: string[] },
  placement: number | SourceSelection = Number.MAX_SAFE_INTEGER,
  sourceMode = false,
): void {
  if (body.querySelector('textarea') !== null) return;
  const recoveredDraft = recoverEditingDraft(block.stableId, block.content);
  const session = createSession(block.content);
  if (recoveredDraft !== null) {
    session.type(recoveredDraft.content);
    toast(
      recoveredDraft.baseChanged
        ? 'recuperé tu borrador local; el corpus también cambió y debes elegir entre ambos'
        : 'recuperé el borrador local de este bloque',
    );
  }
  let draftConflictResolved = recoveredDraft?.baseChanged !== true;

  const editor = document.createElement('textarea');
  editor.className = 'editor';
  editor.enterKeyHint = 'enter';
  cursorSpeakers.set(editor, () => {
    void callbacks.onSpeak?.(block.stableId, editor.value.trim());
  });
  /*
   * El fuente, sin el blanco del final.
   *
   * @invariant EditingRevealsTheSource pide la fuente exacta que produjo lo que
   * se estaba leyendo, y un salto de línea al final no produce nada: el texto
   * dibujado es idéntico con él y sin él. Lo que sí produce es un campo dos
   * renglones más alto que el párrafo que estaba en su sitio, así que abrir un
   * bloque lo empujaba todo hacia abajo y al cerrarlo volvía. En el corpus hay
   * 55 bloques así, traídos de documentos.
   *
   * Recortarlo aquí y no en el grafo: abrir un bloque no es escribir en él, y
   * curar 55 bloques a base de operaciones que nadie pidió llenaría el registro
   * de cambios sin autor. Se curan solos cuando alguien los edite de verdad —ver
   * session.ts, que ya no guarda ese blanco—, y mientras tanto no se ven.
   */
  editor.value = (recoveredDraft?.content ?? block.content).trimEnd();
  editor.rows = 1;
  const syncCodeTypeface = (): void => {
    body.classList.toggle('code-source', isFencedCodeContent(editor.value));
  };
  syncCodeTypeface();

  /*
   * El audio sobrevive a la edición de su texto.
   *
   * `body` tiene dos cosas cuando el bloque fue hablado: la grabación arriba y
   * su texto debajo. Editar vaciaba el `body` entero para poner el campo, así
   * que tocar el texto se llevaba el audio por delante, y al volver a la vista
   * normal ya no estaba. La grabación seguía en el grafo —pegada a su bloque,
   * intacta— pero no había forma de oírla sin recargar la página.
   *
   * Eso incumple @guarantee TheRecordingIsAlwaysReachable: mientras el audio
   * existe se oye desde donde se leen sus palabras, sin abrir nada. Una
   * grabación que hay que ir a buscar es una que se deja de contrastar, y
   * contrastar el texto con lo que se dijo es justo lo que uno hace mientras lo
   * corrige.
   *
   * Se aparta antes de vaciar y se devuelve: lo que se edita es el texto, y el
   * audio no es texto de nadie.
   */
  const spoken = body.querySelector('.audio-block');
  const row = body.parentElement;
  const formatTools = document.createElement('div');
  formatTools.className = 'format-tools-row';
  const formatBar = document.createElement('div');
  formatBar.className = 'format-bar';
  formatBar.setAttribute('role', 'toolbar');
  formatBar.setAttribute('aria-label', 'formato del bloque');
  formatBar.hidden = true;
  formatBar.id = `format-${block.stableId.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const rememberFormatBarHeight = (): void => {
    const height = formatBar.getBoundingClientRect().height;
    if (height > 0) formatTools.style.setProperty('--format-bar-measured-height', `${height}px`);
  };
  const formatBarSize = new ResizeObserver(rememberFormatBarHeight);
  if (!sourceMode) formatBarSize.observe(formatBar);
  const formatBarAnchor = document.createElement('div');
  formatBarAnchor.className = 'format-bar-anchor';
  body.innerHTML = '';
  if (spoken !== null) body.append(spoken);
  if (sourceMode) body.append(editor);
  else body.append(formatBarAnchor, editor);
  body.classList.add('editing');
  body.classList.toggle('derived-source-view', sourceMode);
  const formatTrigger = document.createElement('button');
  formatTrigger.type = 'button';
  formatTrigger.className = 'format-tools-trigger';
  formatTrigger.innerHTML = icon('wrench');
  formatTrigger.title = 'mostrar herramientas de formato';
  formatTrigger.setAttribute('aria-label', 'mostrar herramientas de formato');
  formatTrigger.setAttribute('aria-controls', formatBar.id);
  formatTrigger.setAttribute('aria-expanded', 'false');
  formatTrigger.addEventListener('mousedown', (event) => event.preventDefault());
  formatTrigger.addEventListener('click', (event) => {
    event.stopPropagation();
    formatBar.hidden = !formatBar.hidden;
    if (!formatBar.hidden) requestAnimationFrame(rememberFormatBarHeight);
    formatTrigger.setAttribute('aria-expanded', String(!formatBar.hidden));
    const toolsAction = formatBar.hidden ? 'mostrar' : 'ocultar';
    formatTrigger.setAttribute('aria-label', `${toolsAction} herramientas de formato`);
    formatTrigger.title = `${toolsAction} herramientas de formato`;
    editor.focus({ preventScroll: true });
  });
  if (!sourceMode && row !== null) {
    // La herramienta remata su propia barra; la viñeta conserva el menú y el
    // carril izquierdo queda libre para la operación estructural móvil.
    formatTools.append(formatBar, formatTrigger);
    formatBarAnchor.append(formatTools);
  }

  /**
   * El alto sigue al contenido.
   *
   * Contar los saltos de línea no alcanza: una línea larga se reparte en varias
   * al ajustarse al ancho de la columna, y el bloque más común del corpus es
   * justamente eso, un párrafo sin un solo salto. `scrollHeight` mide el texto
   * ya ajustado, así que vale para los dos casos.
   *
   * El `auto` previo es necesario: sin él, `scrollHeight` nunca baja de la
   * altura que ya tiene el campo, y borrar líneas dejaría un hueco.
   *
   * Al borde hay que sumarlo aparte. Con `box-sizing: border-box` la altura que
   * se fija lo incluye, pero `scrollHeight` no, así que asignar `scrollHeight`
   * a secas deja el contenido dos píxeles corto y el campo se desplaza.
   */
  const autosize = (): void => {
    editor.style.height = 'auto';
    const border = editor.offsetHeight - editor.clientHeight;
    editor.style.height = `${editor.scrollHeight + border}px`;
  };

  autosize();

  type FormatAction = (
    | { icon: IconName; title: string; marker: string }
    | { icon: IconName; title: string; prefix: '> ' }
    | { icon: IconName; title: string; link: 'internal' | 'external' }
    | { icon: IconName; title: string; footnote: true }
  ) & { className?: string };
  const formatActions: FormatAction[] = [
    { icon: 'bold', title: 'negrita', marker: '**' },
    { icon: 'italic', title: 'cursiva', marker: '*', className: 'format-italic' },
    { icon: 'strikethrough', title: 'tachado', marker: '~~', className: 'format-strike' },
    { icon: 'underline', title: 'subrayado', marker: '++', className: 'format-underline' },
    { icon: 'superscript', title: 'superíndice', marker: '^', className: 'format-superscript' },
    { icon: 'subscript', title: 'subíndice', marker: '~', className: 'format-subscript' },
    { icon: 'footnote', title: 'nota al pie', footnote: true },
    { icon: 'quote', title: 'cita', prefix: '> ' },
    { icon: 'code', title: 'código en línea', marker: '`' },
    { icon: 'link', title: 'enlace interno', link: 'internal' },
    { icon: 'external-link', title: 'enlace externo', link: 'external' },
  ];
  const applyFormat = (formatted: ReturnType<typeof resolveFormat>): void => {
    editor.value = formatted.buffer;
    editor.setSelectionRange(formatted.selectionStart, formatted.selectionEnd);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    editor.focus();
  };

  for (const action of formatActions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `format-action${action.className === undefined ? '' : ` ${action.className}`}`;
    button.innerHTML = icon(action.icon);
    button.title = action.title;
    button.setAttribute('aria-label', action.title);
    // Mantener la selección del textarea es parte del gesto de formato.
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => {
      const sources = context.view.blocks.map((held) =>
        held.stableId === block.stableId ? editor.value : held.content
      );
      const formatted = 'marker' in action
        ? resolveFormat(action.marker, editor.value, editor.selectionStart, editor.selectionEnd)
        : 'prefix' in action
          ? resolveBlockFormat(action.prefix, editor.value)
          : 'footnote' in action
            ? insertFootnote(
              editor.value,
              editor.selectionStart,
              editor.selectionEnd,
              sources,
            )
          : action.link === 'internal'
            ? resolveInternalLink(editor.value, editor.selectionStart, editor.selectionEnd)
            : resolveLink(editor.value, editor.selectionStart, editor.selectionEnd);
      applyFormat(formatted);
    });
    formatBar.append(button);
  }

  const requested = typeof placement === 'number' ? placement : placement.start;
  const at = Math.min(requested, editor.value.length);
  /*
   * El foco no desplaza; desplazar es cosa nuestra.
   *
   * El navegador, al enfocar, trae el campo a la vista por su cuenta y por su
   * criterio: el borde más cercano. En un bloque más alto que la ventana eso
   * deja el cursor justo donde no está, y además da un salto antes del nuestro.
   * Con `preventScroll` hay un solo movimiento y lo decide `keepCaretInSight`.
   */
  editor.focus({ preventScroll: true });
  if (typeof placement === 'number') editor.setSelectionRange(at, at);
  else {
    editor.setSelectionRange(
      Math.min(placement.start, editor.value.length),
      Math.min(placement.end, editor.value.length),
    );
  }
  keepCaretInSight(editor, typeof placement === 'number'
    ? at
    : Math.min(placement.end, editor.value.length));

  /*
   * Un borrador sobre una base anterior no desaparece ni gana por accidente.
   *
   * La sincronización puede haber cambiado el bloque mientras esta PWA estaba
   * suspendida. Antes se borraba el depósito local al notar esa diferencia y se
   * dibujaba sólo lo canónico: la comprobación destinada a impedir un overwrite
   * producía pérdida de texto. Ahora se enseñan ambas versiones y ninguna sale
   * al corpus hasta una decisión explícita.
   */
  if (recoveredDraft?.baseChanged === true) {
    editor.classList.add('draft-conflict');
    editor.setAttribute('aria-invalid', 'true');
    void askAboutDisagreements([{
      block: block.stableId,
      mine: recoveredDraft.content,
      theirs: block.content,
      hand: 'la otra mano',
    }]).then((decided) => {
      const choice = decided?.get(block.stableId);
      if (choice === undefined) {
        toast('el borrador local sigue guardado; no se enviará hasta que elijas');
        return;
      }
      if (choice.kind === 'keep_canonical') {
        editor.value = block.content;
        session.type(block.content);
        forgetEditingDraft(block.stableId);
      } else if (choice.kind === 'replace') {
        editor.value = choice.content;
        session.type(choice.content);
        keepEditingDraft(block.stableId, block.content, choice.content);
      } else {
        editor.value = recoveredDraft.content;
        session.type(recoveredDraft.content);
      }
      draftConflictResolved = true;
      editor.classList.remove('draft-conflict');
      editor.removeAttribute('aria-invalid');
      autosize();
      editor.focus({ preventScroll: true });
    });
  }

  /** Volver a la vista de lectura, conservando la grabación por el mismo motivo. */
  const render = (content: string): void => {
    body.classList.remove('editing', 'derived-source-view');
    formatBarSize.disconnect();
    splitControlSize.disconnect();
    formatTrigger.remove();
    splitControl.remove();
    body.classList.toggle('code-source', isFencedCodeContent(content));
    const heldAudio = body.querySelector('.audio-block');
    body.innerHTML = '';
    if (heldAudio !== null) body.append(heldAudio);

    /*
     * Volver de la fuente reconstruye la misma tarea que dibuja la primera
     * lectura. Antes este camino renderizaba `[ ]` como texto y dejaba una lista
     * mezclada hasta recargar. @guarantee ReadingHasOneTaskLanguage.
     */
    const task = readTask(content);
    if (row !== null) {
      clearTaskState(row);
      if (task !== null) {
        body.append(taskToggle(
          row,
          task,
          (nextContent) => submitQuietly({
            kind: 'edit_block',
            block: block.stableId,
            content: nextContent,
          }),
          (_state, nextContent) => { block.content = nextContent; },
        ));
      }
    }

    // El mismo envoltorio que usa el dibujo inicial. Antes esto escribía el
    // markdown directamente en `body`, así que un bloque recién editado tenía
    // una estructura distinta de la de su vecino y el audio no habría tenido
    // dónde volver.
    const text = document.createElement('div');
    text.className = 'body-text';
    text.innerHTML = renderMarkdown(task === null ? content : task.said, options);
    decorateCodeBlocks(text);
    removeInlineDerivedSources(text);
    text.addEventListener('click', (event) => {
      const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a');
      if (link === null || link.classList.contains('media-file')) return;
      const destination = link.getAttribute('href') ?? '';
      if (!destination.startsWith('../assets/')) return;

      // Una referencia de archivo pegada a mano todavía no venía resuelta en
      // la PageView con que nació este editor. Dejar actuar al navegador la
      // interpreta como ruta de Vera y, peor, hace competir la navegación con
      // el guardado provocado por blur. Este clic primero asienta el texto,
      // después consulta el catálogo y sólo entonces abre el objeto.
      event.preventDefault();
      void (async () => {
        const saved = await flush(session.leave());
        if (!saved) return;
        let catalogue: CatalogAsset[];
        try {
          catalogue = await api.media();
        } catch {
          toast('el bloque quedó guardado, pero no se pudo abrir el archivo');
          return;
        }
        let decoded = destination;
        try { decoded = decodeURIComponent(destination); } catch { /* conserva la grafía original */ }
        const asset = catalogue.find((one) => one.path === destination || one.path === decoded);
        if (asset === undefined) {
          toast('el bloque quedó guardado, pero Vera no encontró ese archivo');
          return;
        }
        if (!context.view.assets.some((one) => one.path === asset.path)) context.view.assets.push(asset);
        render(session.saved());
        openMediaDetails(asset);
      })();
    });
    body.append(text);

    // Editada la pregunta, se vuelve a preguntar. Es lo mismo que hace el
    // dibujado inicial: la respuesta no vive en ninguna parte, así que no hay
    // nada que invalidar —sólo hay que volver a pedirla.
    if (looksLikeQuery(content)) {
      answerQueryBlock(body, content, {
        onNavigate: callbacks.onNavigate,
        onEditBlock: (block, nextContent) =>
          submitQuietly({ kind: 'edit_block', block, content: nextContent }).then((applied) => {
            if (applied) callbacks.onReload(null);
            return applied;
          }),
      }, context.page);
    }

    markMissingImages(body);
    wireRemoteEmbeds(body);
    void renderMermaid(body);
  };

  let composing = false;
  // Abrir un selector de archivos quita el foco del textarea, pero no significa
  // que Herbert haya terminado de editar: el archivo elegido todavía tiene que
  // caer exactamente en ese bloque. Mientras el selector está abierto, ese blur
  // pertenece al gesto de adjuntar y no debe cerrar la edición.
  let choosingAttachment = false;
  let choosingTable = false;
  let choosingIframe = false;
  let choosingDate = false;
  // Una salida estructural no vuelve a dibujar aquí: la página se recarga entera
  // y sería dibujar algo que está a punto de desaparecer.
  let leaving = false;

  const flush = async (intent: SaveIntent): Promise<boolean> => {
    if (intent.action === 'nada') return true;
    if (!draftConflictResolved) {
      preserveDraft();
      toast('hay dos versiones de este bloque; elige una antes de guardarlo');
      return false;
    }

    let result;
    try {
      result = await api.submit({
        kind: 'edit_block',
        block: block.stableId,
        content: intent.content,
      });
    } catch {
      // Sin red no se pierde lo escrito: sigue pendiente y el siguiente intento
      // de terminar la jugada vuelve a mandarlo.
      session.failed();
      editor.classList.add('failed');
      editor.title = 'no se pudo guardar: sin conexión con el servidor';
      return false;
    }

    if (result.status === 'rejected') {
      toast(`rechazado: ${result.reason}`);
      return false;
    }

    const before = block.content;
    session.settled(intent.content);
    discardEditingDraft(block.stableId, intent.content);
    block.content = intent.content;
    editor.classList.remove('failed');
    editor.removeAttribute('title');
    callbacks.onChanged(before, intent.content);
    return true;
  };

  /**
   * Un comando convierte este bloque en otra cosa: lo tecleado ya no es lo que
   * hay que guardar. Sin esto, al perder el foco la edición guardaría su texto
   * encima de la fuente nueva, y el borrador local la reclamaría al volver.
   */
  const becomes = (content: string): string => {
    leaving = true;
    session.settled(content);
    discardEditingDraft(block.stableId, content);
    return content;
  };

  /**
   * @invariant TypingIsNeverLost: el texto en curso queda durable en este
   * dispositivo, pero no se disfraza de revisión antes de terminar la jugada.
   */
  const preserveDraft = (): void => {
    keepEditingDraft(block.stableId, block.content, session.buffer());
  };

  const leave = (): void => {
    if (leaving) return;
    leaving = true;
    void flush(session.leave()).then((saved) => {
      if (!saved) {
        leaving = false;
        editor.focus();
        return;
      }
      if (sourceMode) callbacks.onReload(null);
      else render(session.saved());
    });
  };

  if (sourceMode) body.append(derivedSourceFoot('representation', leave));

  /** Una tecla estructural guarda lo pendiente antes de cambiar el árbol. */
  const structural = (outcome: KeyOutcome): void => {
    if (outcome.kind === 'ninguno') return;
    leaving = true;
    void flush(session.pending()).then((saved) => {
      if (!saved) {
        leaving = false;
        editor.focus();
        return;
      }
      if (outcome.kind === 'rechazo') {
        // Un rechazo no cambia nada, así que se vuelve a la edición.
        leaving = false;
        toast(outcome.reason);
        return;
      }
      void perform(outcome, {
        page: context.page,
        block,
        near: context.near,
        children: context.children,
        callbacks,
      });
    });
  };

  /**
   * La misma partición para teclado, Retorno virtual y control táctil.
   *
   * Leer la selección en el instante del gesto es importante: el botón puede
   * recibir foco después, y entonces algunos navegadores móviles dejan de
   * informar correctamente dónde estaba el cursor del textarea.
   */
  const splitAt = (start: number, end: number): void => {
    if (leaving) return;
    closeList();
    session.type(editor.value);
    structural(resolveEnter(editor.value, start, end, context.near));
  };

  const splitControl = document.createElement('button');
  splitControl.type = 'button';
  splitControl.className = 'split-block-action';
  splitControl.innerHTML = `${icon('circle-plus')}<span>Partir aquí</span>`;
  splitControl.title = 'partir el bloque por el cursor y crear el siguiente';
  splitControl.setAttribute('aria-label', splitControl.title);
  let splitSelection = { start: editor.selectionStart, end: editor.selectionEnd };
  splitControl.addEventListener('pointerdown', () => {
    splitSelection = { start: editor.selectionStart, end: editor.selectionEnd };
  });
  splitControl.addEventListener('mousedown', (event) => event.preventDefault());
  splitControl.addEventListener('click', () => splitAt(splitSelection.start, splitSelection.end));
  if (!sourceMode && row !== null) row.append(splitControl);

  /**
   * La acción estructural pertenece a la línea activa, no al final del bloque.
   *
   * El campo crece con todo su contenido y no tiene scroll propio. Montar el
   * botón después del `textarea` lo dejaba cientos de palabras más abajo en el
   * caso donde más se necesita. Se mide la línea del cursor con el mismo espejo
   * que mantiene la escritura a la vista y se expresa su centro dentro de la
   * fila; al ser una posición absoluta, el botón se desplaza con esa línea y no
   * añade alto ni tapa el texto. Horizontalmente conserva el carril exterior de
   * la herramienta de formato: la viñeta sigue siendo la viñeta.
   *
   * @invariant TheSplitActionStaysWithTheCaret.
   */
  let splitFrame = 0;
  const placeSplitControl = (): void => {
    splitFrame = 0;
    if (sourceMode || row === null || !splitControl.isConnected) return;
    const rowBox = row.getBoundingClientRect();
    const editorBox = editor.getBoundingClientRect();
    const endpoint = editor.selectionDirection === 'backward'
      ? editor.selectionStart
      : editor.selectionEnd;
    const line = lineHeightOf(editor);
    const touchRadius = 22;

    /*
     * La llave vive ahora arriba a la derecha, junto a su barra. El carril
     * exterior izquierdo pertenece sólo a la acción estructural, que puede
     * guardar un blanco táctil completo sin negociar el sitio con otra acción.
     *
     * @invariant MobileEditorActionsStayInsideTheViewport.
     */
    const viewportLeft = window.visualViewport?.offsetLeft ?? 0;
    const viewportWidth = window.visualViewport?.width ?? window.innerWidth;
    const preferredScreenX = editorBox.left - touchRadius - 6;
    const screenX = Math.min(
      viewportLeft + viewportWidth - touchRadius,
      Math.max(viewportLeft + touchRadius, preferredScreenX),
    );
    const x = screenX - rowBox.left;
    let screenY = editorBox.top + caretTopIn(editor, endpoint) + line / 2;

    /*
     * En el primer renglón viven la viñeta, el plegado y las herramientas. El
     * botón sigue perteneciendo al cursor, pero cae inmediatamente debajo si
     * sus áreas táctiles se cruzarían: superponer dos áreas de 44 px hace que
     * sólo la que está arriba en la pila sea realmente pulsable.
     */
    const obstacles = [row.querySelector<HTMLElement>('.fold'),
      row.querySelector<HTMLElement>('.bullet')];
    for (const obstacle of obstacles) {
      if (obstacle === null) continue;
      const box = obstacle.getBoundingClientRect();
      const crossesX = screenX + touchRadius > box.left && screenX - touchRadius < box.right;
      const crossesY = screenY + touchRadius > box.top && screenY - touchRadius < box.bottom;
      if (crossesX && crossesY) screenY = box.bottom + touchRadius + 2;
    }
    const y = screenY - rowBox.top;
    splitControl.style.setProperty('--split-action-x', `${x}px`);
    splitControl.style.setProperty('--split-action-y', `${y}px`);
  };
  const scheduleSplitControl = (): void => {
    if (splitFrame !== 0) cancelAnimationFrame(splitFrame);
    splitFrame = requestAnimationFrame(placeSplitControl);
  };
  const splitControlSize = new ResizeObserver(scheduleSplitControl);
  if (!sourceMode) {
    splitControlSize.observe(editor);
    requestAnimationFrame(placeSplitControl);
  }

  // --- Autocompletado -------------------------------------------------------
  //
  // @invariant AutocompleteOwnsItsKeys: mientras hay uno abierto, las teclas que
  // lo recorren le pertenecen. Es lo que permite que Tab indente un bloque y
  // elija una entrada sin ambigüedad.

  let open: Open | null = null;
  let candidates: Candidate[] = [];
  let highlighted = 0;
  let list: HTMLElement | null = null;
  let queryTurn = 0;

  const closeList = (): void => {
    list?.remove();
    list = null;
    open = null;
    candidates = [];
    highlighted = 0;
  };

  const drawList = (): void => {
    if (candidates.length === 0) {
      list?.remove();
      list = null;
      return;
    }
    if (list === null) {
      list = document.createElement('div');
      list.className = 'complete';
      list.setAttribute('role', 'listbox');
      document.body.append(list);
    }
    list.innerHTML = '';
    for (const [at, candidate] of candidates.entries()) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = at === highlighted ? 'complete-item selected' : 'complete-item';
      item.setAttribute('role', 'option');
      const label = document.createElement('span');
      label.textContent = candidate.label;
      item.append(label);
      if (candidate.hint !== undefined) {
        const hint = document.createElement('span');
        hint.className = 'complete-hint';
        hint.textContent = candidate.hint;
        item.append(hint);
      }
      // `mousedown` y no `click`: el clic llegaría después del blur, que ya
      // habría cerrado la lista y salido del bloque.
      item.addEventListener('mousedown', (event) => {
        event.preventDefault();
        accept(at);
      });
      list.append(item);
    }

    // Cabe en la ventana o no sirve, igual que el menú de un bloque: el editor
    // puede estar pegado al borde derecho o al pie, y la lista se salía.
    placeNear(list, editor, { gap: 2, alignRight: false });
  };

  const accept = (at: number): void => {
    const chosen = candidates[at];
    if (open === null || chosen === undefined) return;
    const acts = open.trigger === 'comando' ? actionOf(chosen.value) : undefined;
    const applied = completionFor(open, chosen.value, editor.value, editor.selectionStart);
    editor.value = applied.buffer;
    editor.setSelectionRange(applied.cursor, applied.cursor);
    session.type(editor.value);
    closeList();
    autosize();

    // Hablar no es escribir: el comando desaparece del texto y lo que ocurre
    // ocurre en el grafo. Lo que quedara escrito se guarda antes, porque la
    // grabación necesita un bloque vacío que le guarde el lugar.
    if (acts === 'hablar') {
      cursorSpeakers.get(editor)?.();
      return;
    }

    // La barra ya pertenece al bloque que se está editando. `/formato` sólo la
    // nombra y devuelve el foco al texto; no inventa una segunda interfaz.
    if (acts === 'formato') {
      preserveDraft();
      editor.focus();
      return;
    }

    if (acts === 'tabla') {
      const at = applied.cursor;
      choosingTable = true;
      pickTableShape(editor, (rows, columns, axis) => {
        choosingTable = false;
        const written = newMarkdownTableSource(rows, columns, axis);
        editor.value = editor.value.slice(0, at) + written + editor.value.slice(at);
        const after = at + written.length;
        editor.setSelectionRange(after, after);
        session.type(editor.value);
        autosize();
        preserveDraft();
        editor.focus();
      }, () => {
        choosingTable = false;
        editor.focus();
      });
      return;
    }

    if (acts === 'nota') {
      const sources = context.view.blocks.map((held) =>
        held.stableId === block.stableId ? applied.buffer : held.content
      );
      applyFormat(insertFootnote(applied.buffer, applied.cursor, applied.cursor, sources));
      preserveDraft();
      return;
    }

    if (acts === 'indice') {
      const sources = context.view.blocks.map((held) =>
        held.stableId === block.stableId ? applied.buffer : held.content
      );
      const index = pageTableOfContents(sources, options);
      if (index === null) {
        toast('esta página todavía no tiene encabezados para un índice');
        editor.focus();
        return;
      }
      applyFormat(insertMarkdownFragment(applied.buffer, applied.cursor, index));
      preserveDraft();
      return;
    }

    if (acts === 'incrustar') {
      const at = applied.cursor;
      choosingIframe = true;
      pickEmbed((source) => {
        choosingIframe = false;
        editor.value = editor.value.slice(0, at) + source + editor.value.slice(at);
        const after = at + source.length;
        editor.setSelectionRange(after, after);
        session.type(editor.value);
        autosize(); preserveDraft(); editor.focus();
      }, () => {
        choosingIframe = false;
        callbacks.onNavigate('VERA: Incrustaciones');
      }, () => {
        choosingIframe = false; editor.focus();
      });
      return;
    }

    if (acts === 'iframe') {
      const at = applied.cursor;
      choosingIframe = true;
      pickIframe(editor, (source) => {
        choosingIframe = false;
        editor.value = editor.value.slice(0, at) + source + editor.value.slice(at);
        const after = at + source.length;
        editor.setSelectionRange(after, after);
        session.type(editor.value);
        autosize();
        preserveDraft();
        editor.focus();
      }, () => {
        choosingIframe = false;
        editor.focus();
      });
      return;
    }

    /*
     * Importar tampoco escribe aquí: trae una página y lleva a ella.
     *
     * El selector de archivos tiene que abrirse dentro del gesto que lo pidió, o
     * el navegador lo bloquea por venir de nadie. Por eso se abre ya y se espera
     * después, y no al revés.
     *
     * @guarantee TheImportedPageOpensAtOnce: al terminar se va a la página nueva.
     * Importar y luego tener que ir a buscar dónde quedó lo importado son dos
     * actos donde debería haber uno.
     */
    if (acts === 'importar') {
      const chooser = document.createElement('input');
      chooser.type = 'file';
      chooser.accept = '.md,.markdown,.txt,.docx,text/markdown,text/plain';
      chooser.style.display = 'none';
      document.body.append(chooser);
      chooser.addEventListener('change', () => {
        const file = chooser.files?.[0];
        chooser.remove();
        if (file === undefined) return;
        toast(`trayendo ${file.name}…`);
        void api.importDocument(file).then((brought) => {
          if ('error' in brought) {
            toast(brought.error);
            return;
          }
          // @guarantee WhatWasLostIsSaidOnArrival: si algo no se supo traer se
          // dice al llegar y en palabras, no semanas después al echarlo de menos.
          const missing = brought.losses.length === 0 ? '' : ` · ${brought.losses.join('; ')}`;
          toast(`${brought.title}: ${brought.blocks} bloques${missing}`);
          callbacks.onNavigate(brought.title);
        });
      });
      chooser.click();
      return;
    }

    if (acts === 'adjuntar') {
      const chooser = document.createElement('input');
      chooser.type = 'file';
      chooser.multiple = true;
      chooser.accept = 'image/*,audio/*,application/pdf';
      chooser.style.display = 'none';
      document.body.append(chooser);
      choosingAttachment = true;
      const finishChoosing = (): void => {
        choosingAttachment = false;
        chooser.remove();
        editor.focus();
      };
      chooser.addEventListener('change', () => {
        const files = admissibleFiles(chooser.files);
        finishChoosing();
        if (files.length > 0) void attach(files);
      });
      // `cancel` existe en los navegadores actuales y evita dejar la edición en
      // un limbo cuando se cierra el selector sin elegir nada.
      chooser.addEventListener('cancel', finishChoosing);
      chooser.click();
      return;
    }

    /*
     * Dibujar no escribe aquí: abre el lienzo y lo que salga es el bloque.
     *
     * El bloque entero, y no lo dibujado detrás de lo que hubiera escrito: los
     * trazos son el texto de un bloque de dibujo, así que un dibujo y una frase
     * no caben en el mismo. Lo que estuviera a medio escribir se queda donde
     * está y el dibujo nace en un bloque nuevo debajo.
     */
    if (acts === 'dibujar') {
      const written = editor.value.replace(/\/dibujo\s*$/, '').trimEnd();
      void drawInto(block.stableId, context.page, written, callbacks, toast);
      return;
    }

    if (acts === 'proceso') {
      /*
       * La plantilla lo dice todo y todo se puede cambiar en su fuente: corre
       * en el navegador, su entrada es el bloque anterior —o ninguna, y la
       * cadena parte aquí— y lo que ya estaba escrito pasa a ser su código.
       */
      const written = editor.value.replace(/\/proceso\S*\s*$/, '').trimEnd();
      // La edición va primera y sin esperar nada: es la que cierra lo tecleado.
      void submitInOrder([
        {
          kind: 'edit_block',
          block: block.stableId,
          content: becomes(writeBrowserProcess({
            language: 'js',
            name: null,
            input: context.near.previousVisible?.block ?? null,
            hidden: false,
            code: written,
          })),
        },
        ...commonSpaceIfMissing(context.view, context.page, block),
      ]).then((problem) => {
        if (problem !== null) {
          toast(`no se pudo crear el proceso: ${problem}`);
          return;
        }
        callbacks.onReload(null);
      }).catch(() => toast('no se pudo crear el proceso: sin conexión con el servidor'));
      return;
    }

    /*
     * Un parámetro es una declaración del espacio común: el bloque pasa a ser
     * un control con nombre y se va a vivir bajo ese espacio, que nace aquí si
     * la página no lo tenía. Lo escrito antes del comando, si sirve de nombre,
     * es su nombre.
     */
    if (acts === 'parametro') {
      const written = editor.value.replace(/\/par[aá]m\S*\s*$/, '').trim();
      const taken = new Set(context.view.blocks.flatMap((other) => readParameter(other.content)?.name ?? []));
      let name = validName(written) && !taken.has(written) ? written : '';
      for (let count = 1; name === ''; count += 1) if (!taken.has(`valor${count}`)) name = `valor${count}`;
      const born = commonSpaceIfMissing(context.view, context.page, block);
      const made = born[0];
      const common = made?.kind === 'create_block'
        ? made.stableId
        : context.view.blocks.find((other) => looksLikeCommonSpace(other.content))?.stableId;
      if (common === undefined) return;
      void submitInOrder([
        {
          kind: 'edit_block',
          block: block.stableId,
          content: becomes(writeParameter({ name, control: 'rango', value: '50', min: 0, max: 100, step: 1 })),
        },
        ...born,
        {
          kind: 'move_block',
          block: block.stableId,
          page: context.page,
          parent: common,
          position: context.view.blocks.filter((other) => other.parent === common).length,
        },
      ]).then((problem) => {
        if (problem !== null) {
          toast(`no se pudo crear el parámetro: ${problem}`);
          return;
        }
        callbacks.onReload(null);
      }).catch(() => toast('no se pudo crear el parámetro: sin conexión con el servidor'));
      return;
    }

    /*
     * Una fuente es la otra declaración del espacio común: un archivo adjunto
     * o una dirección https que ya está escrita en el bloque pasa a tener
     * nombre, y los procesos la piden por él. Declararla no trae nada.
     */
    if (acts === 'fuente') {
      const written = editor.value.replace(/\/fuente\S*\s*$/, '').trim();
      const found = originIn(written);
      const taken = new Set(context.view.blocks.flatMap((other) =>
        readSource(other.content)?.name ?? readParameter(other.content)?.name ?? []));
      const wanted = found !== null && validName(found.rest) ? found.rest
        : found === null && validName(written) ? written
        : nameFrom(found?.origin ?? '');
      let name = wanted;
      for (let count = 2; taken.has(name); count += 1) name = `${wanted}${count}`;
      const born = commonSpaceIfMissing(context.view, context.page, block);
      const made = born[0];
      const common = made?.kind === 'create_block'
        ? made.stableId
        : context.view.blocks.find((other) => looksLikeCommonSpace(other.content))?.stableId;
      if (common === undefined) return;
      const origin = found?.origin ?? '';
      void submitInOrder([
        {
          kind: 'edit_block',
          block: block.stableId,
          content: becomes(writeSource({ name, origin, format: formatOf(origin) })),
        },
        ...born,
        {
          kind: 'move_block',
          block: block.stableId,
          page: context.page,
          parent: common,
          position: context.view.blocks.filter((other) => other.parent === common).length,
        },
      ]).then((problem) => {
        if (problem !== null) {
          toast(`no se pudo crear la fuente: ${problem}`);
          return;
        }
        if (found === null) toast('fuente creada sin origen: adjunta un CSV o JSON, o escribe una dirección https en su fuente');
        callbacks.onReload(null);
      }).catch(() => toast('no se pudo crear la fuente: sin conexión con el servidor'));
      return;
    }

    if (acts === 'proceso-vera') {
      const input = context.near.previousVisible;
      if (input === null) {
        toast('un proceso necesita un bloque de entrada inmediatamente anterior');
        editor.focus();
        return;
      }
      void api.submit({
        kind: 'edit_block',
        block: block.stableId,
        content: writeProcessBlock(input.block),
      }).then((result) => {
        if (result.status === 'rejected') {
          toast(`no se pudo crear el proceso: ${result.reason}`);
          return;
        }
        callbacks.onReload(null);
      }).catch(() => toast('no se pudo crear el proceso: sin conexión con el servidor'));
      return;
    }

    /*
     * Citar de la bibliografía. Como el calendario: el sitio donde cae lo
     * elegido se guarda ahora, porque entre abrir el buscador y elegir un ítem
     * pasa tiempo y el cursor puede haberse ido a otra parte.
     */
    if (acts === 'zotero') {
      const at = applied.cursor;
      void pickBibliography(editor, toast, (picked) => {
        if (picked.created) callbacks.onPageKnown?.({ id: picked.page, title: picked.title });
        const written = `[[${picked.title}]]`;
        editor.value = editor.value.slice(0, at) + written + editor.value.slice(at);
        const after = at + written.length;
        editor.setSelectionRange(after, after);
        session.type(editor.value);
        autosize();
        preserveDraft();
        editor.focus();
      });
      return;
    }

    // Fechar algo es enlazarlo al día. El comando ya se borró a sí mismo, así
    // que lo elegido cae donde estaba escribiéndose. El sitio se guarda ahora y
    // no se vuelve a leer después: entre abrir el calendario y elegir un día
    // pasa tiempo, y el cursor puede haberse ido a otra parte.
    if (acts === 'elegir-fecha') {
      const at = applied.cursor;
      choosingDate = true;
      pickDate(editor, (date) => {
        const written = `[[${date}]]`;
        editor.value = editor.value.slice(0, at) + written + editor.value.slice(at);
        const after = at + written.length;
        editor.setSelectionRange(after, after);
        session.type(editor.value);
        autosize();
        preserveDraft();
        editor.focus();
      }, () => { choosingDate = false; });
      return;
    }

    /*
     * El plazo se elige en el calendario y se escribe como propiedad del bloque.
     *
     * No en el texto: la marca dice en qué estado está y el texto dice qué es, y
     * meter además la fecha ahí obligaría a leer la línea con tres gramáticas a
     * la vez. Como propiedad es lo que Logseq ya escribía y lo que el corpus ya
     * trae. @invariant DueIsALinkToTheDay: el valor es un día, que es una página.
     */
    if (acts === 'poner-plazo') {
      choosingDate = true;
      pickDate(editor, (date) => {
        void submitQuietly({
          kind: 'set_property',
          block: block.stableId,
          propertyKey: DEADLINE_KEY,
          propertyValue: date,
        }).then((applied) => {
          if (applied) callbacks.onReload(null);
        });
      }, () => { choosingDate = false; });
      return;
    }

    preserveDraft();
    editor.focus();
  };

  const refreshList = (): void => {
    const cursor = editor.selectionStart;
    if (open === null) open = detectTrigger(editor.value, cursor);
    if (open === null) {
      closeList();
      return;
    }

    const query = queryOf(open, editor.value, cursor);
    if (query === null) {
      closeList();
      return;
    }

    // Cada búsqueda lleva turno: una respuesta lenta no pisa a una más reciente.
    queryTurn += 1;
    const turn = queryTurn;
    void candidatesFor(open, query, callbacks.pageTitles?.() ?? []).then((found) => {
      if (turn !== queryTurn || open === null) return;
      candidates = found;
      highlighted = 0;
      drawList();
    });
  };

  async function attach(files: File[]): Promise<void> {
    for (const file of files) {
      toast(`guardando ${file.name || 'archivo'}…`);
      const uploaded = await api.uploadMedia(file);
      if ('error' in uploaded) {
        toast(uploaded.error);
        continue;
      }
      if (!context.view.assets.some((asset) => asset.path === uploaded.path)) context.view.assets.push(uploaded);
      const label = file.name || 'archivo';
      // Conserva el nombre humano en el almacén, pero escribe un destino
      // Markdown inequívoco. El resolvedor decodifica esta forma al presentar.
      const destination = uploaded.path.replace(/ /g, '%20');
      const markdown = uploaded.mediaType.startsWith('image/')
        ? `![${label}](${destination})`
        : `[${label}](${destination})`;
      const from = editor.selectionStart;
      const to = editor.selectionEnd;
      const separated =
        (from > 0 && !/\s$/.test(editor.value.slice(0, from)) ? '\n' : '') +
        markdown +
        (to < editor.value.length && !/^\s/.test(editor.value.slice(to)) ? '\n' : '');
      editor.setRangeText(separated, from, to, 'end');
      session.type(editor.value);
      autosize();
      // No se difiere: el selector ya produjo un archivo y la referencia es el
      // resultado de ese mismo gesto. Así no puede perderse por un blur o una
      // navegación inmediatamente posteriores a la subida.
      const inserted = await flush(session.pending());
      if (!inserted) {
        toast(`no se pudo incorporar ${label} al bloque`);
        continue;
      }
      toast(`adjuntado: ${label}`);
      openMediaDetails(uploaded);
    }
    if (!document.querySelector('dialog.media-metadata[open]')) editor.focus();
  }

  const admissibleFiles = (files: FileList | null): File[] =>
    [...(files ?? [])].filter(
      (file) =>
        file.type.startsWith('image/') ||
        file.type.startsWith('audio/') ||
        file.type === 'application/pdf' ||
        // Datos que un proceso puede leer como fuente (`/fuente`).
        /\.(?:avif|gif|jpe?g|png|svg|webp|aac|flac|m4a|mp3|oga|ogg|opus|wav|webm|pdf|csv|tsv|json)$/i.test(file.name),
    );

  editor.addEventListener('paste', (event) => {
    const files = admissibleFiles(event.clipboardData?.files ?? null);
    if (files.length > 0) {
      event.preventDefault();
      void attach(files);
      return;
    }

    const clipboardText = event.clipboardData?.getData('text/plain') ?? '';
    const encodedImages = clipboardDataImages(
      clipboardText,
      event.clipboardData?.getData('text/html') ?? '',
    );
    if (encodedImages.length > 0) {
      event.preventDefault();
      void filesFromClipboardDataImages(encodedImages).then((decoded) => {
        if (decoded.length !== encodedImages.length) {
          toast('no pude leer todas las imágenes del portapapeles');
          return;
        }
        void attach(decoded);
      });
      return;
    }
    const outline = parseOutlineClipboard(clipboardText);
    if (outline === null) return;
    event.preventDefault();

    // El texto aparece primero y la estructuración ocurre después. El bloque
    // puede ser nuevo y existir todavía sólo en la réplica local: enviar el
    // lote canónico inmediatamente competiría con su creación y, al haber
    // cancelado el pegado nativo, dejaría a la persona sin nada. Conservar el
    // texto completo en el borrador hace que cualquier rechazo sea fail-open.
    const selectionStart = editor.selectionStart;
    const selectionEnd = editor.selectionEnd;
    const head = editor.value.slice(0, selectionStart);
    const tail = editor.value.slice(selectionEnd);
    editor.setRangeText(clipboardText, selectionStart, selectionEnd, 'end');
    session.type(editor.value);
    preserveDraft();
    autosize();
    toast('texto pegado; separando en bloques…');

    void (async () => {
      const firstContent = `${head}${outline[0]?.content ?? ''}${tail}`;

      // Una creación local se entrega por la outbox. Esperar brevemente evita
      // adelantar el lote; si no llega a ser canónica, el texto completo ya
      // está visible y durable como borrador ordinario.
      let canonical = false;
      for (let attempt = 0; attempt < 10; attempt += 1) {
        try {
          await api.history(block.stableId);
          canonical = true;
          break;
        } catch {
          await new Promise((resolve) => window.setTimeout(resolve, 100));
        }
      }
      if (!canonical) {
        toast('pegué el texto completo; la separación en bloques esperará a que el bloque se sincronice');
        return;
      }

      const parentAtDepth: string[] = [block.stableId];
      const nextPosition = new Map<string | null, number>([
        [context.near.parent, context.near.index + 1],
        [block.stableId, context.children.length],
      ]);
      let lastCreated = block.stableId;
      const changes: Array<Parameters<typeof api.submitCanonicalBatch>[0][number]> = [{
        change: { kind: 'edit_block', block: block.stableId, content: firstContent },
      }];

      for (const item of outline.slice(1)) {
        const parent = item.depth === 0 ? context.near.parent : parentAtDepth[item.depth - 1] ?? null;
        if (item.depth > 0 && parent === null) {
          toast('no se pudo pegar: la jerarquía no tiene padre');
          return;
        }
        const position = nextPosition.get(parent) ?? 0;
        const created = `block:${crypto.randomUUID()}`;
        changes.push({ change: {
          kind: 'create_block', stableId: created, page: context.page,
          parent, position, content: item.content,
        } });
        nextPosition.set(parent, position + 1);
        nextPosition.set(created, 0);
        parentAtDepth[item.depth] = created;
        parentAtDepth.length = item.depth + 1;
        lastCreated = created;
      }
      const written = await api.submitCanonicalBatch(changes);
      if (written.status === 'rejected') {
        toast(`pegué el texto completo, pero no pude separarlo en bloques: ${written.reason}`);
        return;
      }
      callbacks.onReload({ block: lastCreated, at: Number.MAX_SAFE_INTEGER });
    })().catch(() => toast('pegué el texto completo; lo separaré en bloques cuando vuelva la conexión'));
  });

  editor.addEventListener('dragover', (event) => {
    if (admissibleFiles(event.dataTransfer?.files ?? null).length > 0) event.preventDefault();
  });

  editor.addEventListener('drop', (event) => {
    const files = admissibleFiles(event.dataTransfer?.files ?? null);
    if (files.length === 0) return;
    event.preventDefault();
    void attach(files);
  });

  editor.addEventListener('compositionstart', () => {
    composing = true;
  });

  editor.addEventListener('compositionend', () => {
    composing = false;
    session.type(editor.value);
    syncCodeTypeface();
    autosize();
    keepCaretInSight(editor, editor.selectionStart);
    scheduleSplitControl();
    preserveDraft();
    refreshList();
  });

  let physicalNewline = false;

  editor.addEventListener('beforeinput', (event) => {
    if (composing || event.isComposing) return;
    if (list !== null && candidates.length > 0 && beforeInputSplitsBlock(event.inputType, physicalNewline)) {
      event.preventDefault();
      physicalNewline = false;
      accept(highlighted);
      return;
    }
    if (!beforeInputSplitsBlock(event.inputType, physicalNewline)) return;
    event.preventDefault();
    physicalNewline = false;
    splitAt(editor.selectionStart, editor.selectionEnd);
  });

  editor.addEventListener('input', (event) => {
    physicalNewline = false;
    session.type(editor.value);
    syncCodeTypeface();
    autosize();
    // El campo acaba de crecer o menguar, así que la línea en la que se escribe
    // se movió con él. @invariant WhatIsBeingWrittenStaysInSight.
    keepCaretInSight(editor, editor.selectionStart);
    scheduleSplitControl();
    if (composing || (event instanceof InputEvent && event.isComposing)) return;
    preserveDraft();
    refreshList();
  });

  /*
   * Y también cuando el cursor se mueve sin escribir nada.
   *
   * Bajar con la flecha por un bloque largo lo saca de la vista igual que
   * escribir, y aquí no hay `input` que lo avise. Se mira al soltar la tecla:
   * al pulsarla el cursor todavía no ha llegado a donde va.
   */
  editor.addEventListener('keyup', (event) => {
    if (!MOVES_CARET.has(event.key)) return;
    keepCaretInSight(editor, editor.selectionStart);
    scheduleSplitControl();
  });

  editor.addEventListener('select', () => {
    keepCaretInSight(editor, editor.selectionDirection === 'backward'
      ? editor.selectionStart
      : editor.selectionEnd);
    scheduleSplitControl();
  });

  editor.addEventListener('blur', () => {
    closeList();
    if (choosingAttachment || choosingTable || choosingIframe || choosingDate) return;
    leave();
  });

  editor.addEventListener('keydown', (event) => {
    if (isTextComposing(event)) return;
    const start = editor.selectionStart;
    const end = editor.selectionEnd;

    if (is('bold', event) || is('italic', event)) {
      event.preventDefault();
      const formatted = resolveFormat(is('bold', event) ? '**' : '*', editor.value, start, end);
      editor.value = formatted.buffer;
      editor.setSelectionRange(formatted.selectionStart, formatted.selectionEnd);
      session.type(editor.value);
      autosize();
      preserveDraft();
      return;
    }

    // Con una lista abierta, estas teclas son suyas. Sin esto, Enter partiría el
    // bloque en mitad de una búsqueda y Tab lo indentaría.
    if (list !== null && candidates.length > 0) {
      if (is('complete-move', event)) {
        event.preventDefault();
        const paso = event.key === 'ArrowDown' ? 1 : -1;
        highlighted = (highlighted + paso + candidates.length) % candidates.length;
        drawList();
        return;
      }
      if (is('complete-accept', event)) {
        event.preventDefault();
        accept(highlighted);
        return;
      }
      if (is('complete-close', event)) {
        // La primera pulsación cierra la lista; la segunda ya sale del bloque.
        event.preventDefault();
        closeList();
        return;
      }
    }

    // Escape sale guardando. No descarta: para cuando se pulsa, la pausa ya dejó
    // el texto en el grafo, y ofrecer descartar sería mentir.
    if (is('leave', event)) {
      event.preventDefault();
      editor.blur();
      return;
    }

    if (is('split', event)) {
      event.preventDefault();
      splitAt(start, end);
      return;
    }

    // El `beforeinput` siguiente sabrá que éste sí es un salto dentro del
    // bloque. En móvil no existe esa tecla y el Retorno virtual se parte.
    if (is('newline', event)) {
      physicalNewline = true;
      return;
    }

    // Shift-Enter escribe un salto de línea dentro del bloque, que es la única
    // forma de tener un párrafo de varias líneas en un solo bloque.
    if (is('leave-cmd', event)) {
      event.preventDefault();
      editor.blur();
      return;
    }

    if (is('indent', event) || is('outdent', event)) {
      event.preventDefault();
      session.type(editor.value);
      structural(resolveTab(is('indent', event), context.near));
      return;
    }

    if (is('merge', event) && start === 0 && end === 0) {
      event.preventDefault();
      session.type(editor.value);
      structural(resolveBackspaceAtStart(editor.value, context.near));
      return;
    }

    if (is('up', event) || is('down', event)) {
      const outcome = resolveArrow(is('up', event), editor.value, start, context.near);
      if (outcome.kind === 'ninguno') return;
      event.preventDefault();
      session.type(editor.value);
      structural(outcome);
      return;
    }

    // Autopar. Se hace a mano porque hay que decidir entre envolver, emparejar y
    // saltar el cierre, y ninguna de las tres es lo que el navegador haría.
    const typed = resolveDelimiter(event.key, editor.value, start, end);
    if (typed !== null) {
      event.preventDefault();
      editor.value = typed.buffer;
      editor.setSelectionRange(typed.cursor, typed.cursor);
      session.type(editor.value);
      autosize();
      preserveDraft();
      // El autopar se come su propia tecla, así que aquí no llega ningún evento
      // `input` y nadie mira el disparador. Y el único instante en que `[[`
      // queda a la izquierda del cursor es exactamente éste: si pasa sin que se
      // consulte, ya no vuelve, porque a la siguiente letra el texto de delante
      // deja de terminar en el disparador. Por eso `[[` no completaba nada.
      refreshList();
    }
  });
}
