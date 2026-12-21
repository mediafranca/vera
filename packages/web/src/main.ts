// El espacio de trabajo de Vera.
//
// Texto y grafo comparten página activa e historial, así que cambiar de
// disposición no pierde el lugar en el grafo (@guarantee NavigableGraphContext).

import 'katex/dist/katex.min.css';
import './styles.css';
import './executable-frames.ts';
import { t, translateDocument } from './i18n.ts';

import {
  api,
  mint,
  onSubmissionActivity,
  type CorpusHealth,
  type Change,
  type Hit,
  type FederatedReplicaView,
  type PageEnrichment,
  type PageSummary,
  type PageView,
} from './api.ts';
import { renderActivityPage } from './activity-page.ts';
import { renderDiagnosticsPage } from './diagnostics-page.ts';
import { heldHere, holdsNothing, type Held } from './held.ts';
import { countInto, type Counting } from './waiting.ts';
import {
  applyLocally,
  blockPropertiesOf,
  blocksOf,
  empty,
  pagePropertiesOf,
  seed,
  type Replica,
} from './replica.ts';
import { federatedDestination } from './federated-navigation.ts';
import {
  effectiveFederatedContent,
  federatedPageProperties,
  federatedPageSynchronization,
} from './federated-page.ts';
import { planFederatedPageFork } from './federated-fork.ts';
import { createOutbox, durableOrNot, inOrder, type Outbox } from './outbox.ts';
import { editBlockExternally, editPageExternally } from './external-editing-dialog.ts';
import {
  allowEmbedsFrom,
  applyFrontMatterMode,
  externalDestination,
  focusAfterChange,
  foldsWhileRevealing,
  nameProperties,
  openPageFind,
  openLibrarianConversation,
  openExternalLink,
  presentOutlinerPage,
  renderOutliner,
  speakAtCursor,
  speakInto,
  type OutlinerCallbacks,
} from './outliner.ts';
import {
  holdViewport as holdTextViewport,
  rememberViewportForReload,
  restoreViewportThroughComposition as restoreTextViewport,
  takeViewportAfterReload,
} from './viewport.ts';
import { systemNotice } from './system-notice.ts';
import { onRecording } from './audio-block.ts';
import { isDay, today } from './autocomplete.ts';
import { GOVERNING_KINDS, governingKind } from './governing-table.ts';
import { renderCollectiveAdministration, renderFilesAdministration, renderSettings,
  renderSharingAdministration, type Section } from './settings.ts';
import { parseRoute, routeTo, searchRoute } from './router.ts';
import { voice } from './voice.ts';
import { brandMark, icon, type IconName } from './icons.ts';
import { is } from './bindings.ts';
import { pageSearchResults } from './search-results.ts';
import { createPage, dailyPageId, PageOpeningGate, pendingPageCreation } from './pages.ts';
import { isMissingPageError, recoveryAfterPageDeletion } from './deleted-page-recovery.ts';
import { forgetEditingDraft, recoverEditingDraft } from './editing-draft.ts';
import { askDeletedPageDecision } from './deleted-page-resolution-dialog.ts';
import { pendingTouchesDeletedPage, planRestoredPage } from './deleted-draft-resolution.ts';
import { changesGraphMeaning } from './invalidation.ts';
import { sameReadablePage } from './page-validation.ts';
import { firstReadable, type FirstReadable } from './page-delivery.ts';
import { behind, disagreements, said, type Behind } from './behind.ts';
import { applyResolutions, askAboutDisagreements } from './reconcile.ts';
import { forgetPositions, graph2DCamera, renderGraph, selectNode, type ThreadSettings } from './graph/render.ts';
import { threadSettings } from './graph/thread.ts';
import {
  renderGraph3D,
  cleanupGraph3D,
  forgetCamera,
  graph3DCamera,
  selectNode3D,
  setGraph3DAutoRotate,
} from './graph/render3d.ts';
import { cleanupGraphD4, graphD4Camera, renderGraphD4 } from './graph/renderD4.ts';
import { journalsInMap } from './graph/journals.ts';
import type { GraphData } from './graph/types.ts';
import { journalPageAtViewport } from './journal-focus.ts';
import { mapEmbeddingSource } from './map-embedding.ts';
import { activatePageShareFromLocation, isPageShareRoute } from './page-share.ts';
import {
  applyTokens,
  createDesign,
  importDesign,
  loadDesignLibrary,
  loadTokens,
  reachForGraphViewChange,
  removeActiveDesign,
  renameActiveDesign,
  resetActiveDesign,
  resetTokenGroup,
  saveTokens,
  selectDesign,
  session,
  syncPresentation,
  type ColourScheme,
  type GraphRepresentation,
  type GraphNodeFinish,
  type GraphViewMode,
  type WorkspaceLayout,
} from './tokens.ts';
import {
  DEFAULT_PRESENTATION_BLOCK,
  DEFAULT_PRESENTATION_STYLESHEET,
} from './presentation-style.ts';
import { repaintMermaid } from './mermaid.ts';
import {
  clearTrace,
  dropped,
  loadTrace,
  movedBeside,
  retainingPages,
  pagesOf,
  saveTrace,
  walked,
  type NavigationGesture,
  type TraceStep,
} from './trace.ts';
import {
  TESTIMONY_KEY,
  blocksFor,
  fillTraceCrossings,
  provisionalTitle,
  seedArgument,
} from './promote.ts';
import { renderMarkdown } from '@vera/core';
import { handlesSharedAccess, offerPasskeyEnrollment } from './shared-access.ts';
import { wirePullToRefresh } from './pull-to-refresh.ts';
import { participantProfilePath, participantProfileTitle, renderParticipantProfile } from './participant-profile.ts';
import { renderHumanIdentityProfile } from './human-identity-profile.ts';
import { renderParticipantAdministration } from './participant-administration.ts';
import { renderAgentAdministration } from './agent-administration.ts';
import { openDocumentImportDialog } from './document-import-dialog.ts';
import { veraConfirm } from './confirm-dialog.ts';

translateDocument();

const PHONE = 640;

interface Workspace {
  activePage: string | null;
  layout: WorkspaceLayout;
  graphView: GraphViewMode;
  graphRepresentation: GraphRepresentation;
  graphNodeFinish: GraphNodeFinish;
  /** Qué parte del grafo mira el dueño; no cambia quién es ni qué puede hacer. */
  mapScope: 'own_space' | 'published';
  /** Bloque en el que está enraizada la vista, o null para la página entera. */
  focusRoot: string | null;
  scheme: ColourScheme;
  divider: number;
  /**
   * El rastro: por dónde se ha pasado, y cómo. Llegadas y no páginas — ver
   * trace.ts. @guarantee TheTraceRemembersHowAndNotOnlyWhere.
   */
  trace: TraceStep[];
  depth: number;
  /** Si el diario que ocupa el foco puede aparecer en el mapa. */
  graphJournals: boolean;
  /** Si la cámara de la vista 3D orbita lentamente por sí sola. */
  graphAutoRotate: boolean;
}

const workspace: Workspace = {
  activePage: null,
  layout: session.layout(),
  graphView: session.graphView(),
  graphRepresentation: session.graphRepresentation(),
  graphNodeFinish: session.graphNodeFinish(),
  mapScope: 'own_space',
  focusRoot: null,
  scheme: session.scheme(),
  divider: session.divider(),
  trace: loadTrace(),
  depth: session.reach(),
  graphJournals: session.graphJournals(),
  graphAutoRotate: session.graphAutoRotate(),
};

/**
 * Si el menú del mapa está abierto ahora mismo.
 *
 * No se recuerda entre visitas, y ese es el punto: un menú es transitorio. Se
 * guardaba, así que quien lo hubiera abierto una vez lo encontraba abierto para
 * siempre —tapando el mapa— y el ojo dejaba de tener nada que desplegar. Un menú
 * que persiste abierto no es un menú, es un panel.
 */
let mapPanelOpen = false;

let tokens = loadTokens();
let pages: PageSummary[] = [];
const federatedPageRoutes = new Map<string, {
  subscription: string; sourcePage: string; title: string; sourceName: string; sourceInstance: string; blockCount: number;
}>();
let federatedGraphContext: {
  view: FederatedReplicaView; current: FederatedReplicaView['pages'][number];
} | null = null;

const searchablePages = (): PageSummary[] => [
  ...pages,
  ...[...federatedPageRoutes.entries()].map(([id, route]) => ({
    id,
    title: route.title,
    visibility: 'private' as const,
    blockCount: route.blockCount,
    linkCount: 0,
  })),
];

/** La apertura vigente; una respuesta tardía de la anterior no puede tocarla. */
let opening = 0;
/** Dos pulsaciones del mismo enlace comparten la misma creación o búsqueda. */
const titleOpenings = new PageOpeningGate();
/** La entrega que sigue siendo útil; navegar abandona de inmediato la anterior. */
let pageDelivery: AbortController | null = null;

/**
 * Lo que la barra dice cuando no está mandando nada.
 *
 * Vive fuera de `wireSubmissionState` porque quien lo escribe es la puesta al día
 * y quien lo pinta es la barra, y son dos cosas que ocurren en momentos distintos.
 */
let announcing: { state: string; message: string; title: string } | null = null;

/** Repinta la barra. Lo instala `wireSubmissionState`, que es quien tiene el nodo. */
let paintSync: () => void = () => {};

function wireSubmissionState(): void {
  const indicator = $('#sync-state');
  const pending = new Set<string>();
  /** Los que ya están aplicados aquí, para no llamar espera a lo que no lo es. */
  const here = new Set<string>();
  let clearTimer: number | undefined;

  /*
   * El mismo sitio dice dos cosas, y hay que repartirlo.
   *
   * Lo que este aparato está mandando es efímero y se apaga solo; lo que espera a
   * ser traído no se apaga hasta que alguien lo trae. Mandar manda mientras dura, y
   * al terminar no se esconde la barra: se deja ver lo que esperaba debajo. Sin
   * esto, guardar una letra borraba el aviso de que el bibliotecario había reescrito la
   * página. @invariant WaitingWorkIsNeverReportedAsSynchronised.
   */
  paintSync = (): void => {
    if (announcing === null) {
      indicator.hidden = true;
      indicator.onclick = null;
      indicator.classList.remove('pressable');
      return;
    }
    indicator.dataset['state'] = announcing.state;
    indicator.textContent = announcing.message;
    indicator.title = announcing.title;
    indicator.hidden = false;
    indicator.classList.add('pressable');
    indicator.onclick = () => {
      if (takingNow) return;
      indicator.dataset['state'] = 'synchronising';
      indicator.textContent = 'trayendo…';
      indicator.onclick = null;
      void takeWaitingWork();
    };
  };

  const say = (state: string, message: string, title = ''): void => {
    indicator.dataset['state'] = state;
    indicator.textContent = message;
    indicator.title = title;
    indicator.hidden = false;
    // Mientras algo se manda, la barra no es un botón: pulsarla traería el corpus
    // encima de lo que todavía está saliendo.
    indicator.onclick = null;
    indicator.classList.remove('pressable');
  };

  onSubmissionActivity((activity) => {
    window.clearTimeout(clearTimer);

    /*
     * Aplicado en casa: hecho, y todavía sin viajar.
     *
     * No se dice «guardando», porque no se está esperando nada para poder
     * seguir; se dice que está aquí. Y no se dice «sincronizado», porque eso es
     * lo que dirá cuando el corpus lo confirme: está a salvo de cerrar la pestaña
     * —la bandeja es durable— y todavía no lo saben los demás aparatos.
     * @invariant SilenceNeverPretendsToBeSuccess.
     */
    /*
     * Y queda anotado que este origen salió de aquí.
     *
     * El registro canónico es uno solo, así que lo propio vuelve en la respuesta a
     * «¿qué ha pasado desde mi cursor?». Sin anotarlo, escribir una letra encendería
     * el aviso de que la página cambió — y tendría razón, y sería inútil.
     */
    void held.noteSent(activity.originId);

    if (activity.phase === 'local') {
      pending.add(activity.originId);
      here.add(activity.originId);
      say(
        'local',
        pending.size === 1 ? 'aquí' : `aquí · ${pending.size}`,
        'Aplicado en este aparato. Viajando al corpus.',
      );
      return;
    }

    /*
     * Que algo esté viajando no es una espera si ya está aplicado aquí.
     *
     * Decir «guardando…» sobre un cambio que ya ocurrió invita a esperar a que
     * termine algo que no hace falta esperar, y ése era justo el hábito que la
     * fase local-first viene a quitar. Sólo lo que no se pudo aplicar en casa
     * —crear una página, renombrarla— es una espera de verdad, y ésa se dice.
     */
    if (activity.phase === 'sending') {
      pending.add(activity.originId);
      if (here.has(activity.originId)) return;
      say('synchronising', pending.size === 1 ? 'guardando…' : `guardando ${pending.size}…`);
      return;
    }

    pending.delete(activity.originId);
    const wasLocal = here.delete(activity.originId);
    if (activity.phase === 'offline') {
      say(
        'offline',
        'sin conexión',
        wasLocal
          ? 'Aplicado y guardado en este aparato. Sale solo cuando vuelva la red, aunque se cierre.'
          : 'Lo escrito sigue en el editor, pero aún no está guardado.',
      );
      return;
    }
    if (activity.phase === 'rejected') {
      say('rejected', 'rechazado', activity.reason);
      return;
    }
    if (activity.phase === 'proposed') {
      say('proposed', 'en revisión', 'La propuesta fue enviada; el corpus no cambia hasta que sea aceptada.');
      clearTimer = window.setTimeout(() => { indicator.hidden = true; }, 5000);
      return;
    }
    if (corpus !== null) corpus.lastSequence = Math.max(corpus.lastSequence, activity.sequence);
    if (pending.size > 0) {
      say('synchronising', `guardando ${pending.size}…`);
      return;
    }

    say('synchronised', 'sincronizado', `Confirmado por el servidor en ${Math.round(activity.durationMs)} ms`);
    clearTimer = window.setTimeout(paintSync, 1800);
  });
}
/** Cierra los ajustes. Vive aquí porque Memoria también necesita cerrarlos: una
 *  de sus entradas lleva a una página, y quedarse encima de ella no serviría. */
function closeSettings(): void {
  const panel = $('#tokens');
  panel.hidden = true;
  panel.innerHTML = '';
  for (const sibling of panel.parentElement?.children ?? []) {
    if (sibling !== panel && sibling instanceof HTMLElement) sibling.inert = false;
  }
  document.body.classList.remove('settings-open');
}

/** Lo que el grafo tiene. Se pide al arrancar y se enseña en Memoria. */
let corpus: CorpusHealth | null = null;
let voiceControl: { enabled: boolean; speechToText: boolean; textToSpeech: boolean } = {
  enabled: false,
  speechToText: false,
  textToSpeech: false,
};

const isAnybody = (): boolean => corpus?.access === 'anybody';
const isReadOnly = (): boolean => isAnybody() && corpus?.canEdit !== true && corpus?.canContribute !== true;

/**
 * Hace efectivo un estado del corpus, venga de este aparato o del servidor.
 *
 * No consulta nada: separar la aplicación de la obtención es lo que permite que
 * el estado retenido abra el taller mientras la copia canónica se actualiza por
 * detrás. Antes ambas cosas eran una sola espera a `/health`, puesta delante de
 * `loadPages` y `applyRoute`; por eso una página que ya estaba en IndexedDB podía
 * pasar un minuto escondida detrás de una comprobación de red.
 */
function useCorpus(health: CorpusHealth): void {
  const enteringPublic = health.access === 'anybody' && !isAnybody();
  corpus = health;
  document.documentElement.dataset['access'] = health.access ?? 'owner';
  if (isAnybody()) {
    workspace.trace = [];
    workspace.scheme = session.publicScheme();
    workspace.graphView = session.publicGraphView();
    applyTokens(tokens, workspace.scheme);
    // El primer intento de sincronización ocurre mientras `/health` todavía
    // viaja. Hasta conocer esta autoridad el cliente no puede distinguir
    // `/workspace` de `/public-designs`; al entrar como anybody repite por la
    // puerta pública y adopta la biblioteca nombrada del sitio.
    if (enteringPublic) reconcilePresentation(true);
    $('#brand').title = t('shell.publicCover');
    $('#brand').setAttribute('aria-label', t('shell.goPublicCover'));
  }
  $('#insert-voice').hidden = isAnybody() || !voiceControl.enabled;
  $('#sync-state').hidden = isAnybody();
  const librarianButton = $<HTMLButtonElement>('#librarian');
  const librarianLabel = health.librarian === null || health.librarian === undefined
    ? t('shell.talkLibrarian')
    : t('shell.talkNamedLibrarian', { name: health.librarian.name });
  // El sondeo del corpus no debe borrar el estado más específico que el
  // outliner acaba de poner mientras una solicitud sigue en curso.
  if (!librarianButton.classList.contains('librarian-active')) {
    librarianButton.title = librarianLabel;
    librarianButton.setAttribute('aria-label', librarianLabel);
  }
  if (health.names !== undefined) nameProperties(health.names);
  if (health.embedHosts !== undefined) allowEmbedsFrom(health.embedHosts);
}

document.addEventListener('vera:locale-changed', () => {
  if (corpus !== null) useCorpus(corpus);
});

function reconcilePresentation(forceApply = false): void {
  void syncPresentation().then((changed) => {
    // Al descubrir la autoridad pública puede que la biblioteca ya esté
    // guardada y la fuente no haya cambiado. Aun así hay que volver a cargarla:
    // `tokens` nació antes de `/health`, cuando todavía apuntaba al taller
    // privado de este navegador.
    if (!changed && !forceApply) return;
    tokens = loadTokens();
    workspace.scheme = isAnybody() ? session.publicScheme() : session.scheme();
    workspace.layout = session.layout();
    workspace.graphView = isAnybody() ? session.publicGraphView() : session.graphView();
    workspace.divider = session.divider();
    workspace.depth = session.reach();
    workspace.graphJournals = session.graphJournals();
    workspace.graphAutoRotate = session.graphAutoRotate();
    applyTokens(tokens, workspace.scheme);
    applyFrontMatterMode(document, session.frontMatterOpen());
    applyLayout();
    showGraphReach();
    const journalSwitch = document.querySelector<HTMLInputElement>('#map-journals');
    if (journalSwitch !== null) journalSwitch.checked = workspace.graphJournals;
    const autoRotateSwitch = document.querySelector<HTMLInputElement>('#map-auto-rotate');
    if (autoRotateSwitch !== null) {
      const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
      autoRotateSwitch.checked = !reducedMotion && workspace.graphAutoRotate;
      setGraph3DAutoRotate(!reducedMotion && workspace.graphAutoRotate);
    }
  });
}

async function openHome(): Promise<void> {
  if (isAnybody() && corpus?.entryPoint != null) {
    await openPage(corpus.entryPoint);
    return;
  }
  await openToday();
}

/**
 * Lo que este aparato ya tenía guardado de lo leído.
 *
 * Empieza sin nada y se sustituye al arrancar por la de verdad, si la hay. Que
 * exista desde el principio es lo que permite llamarla sin preguntar antes si
 * está: la que no retiene nada contesta «no tengo» a todo.
 */
let held: Held = holdsNothing();

/** Si lo que está a la vista salió de ahí y no del corpus. */
let showingKept = false;

/**
 * Memoria: el estado del corpus y su índice.
 *
 * Vivía en un panel lateral permanente que gastaba 15rem de cada pantalla para
 * decir algo que se mira de vez en cuando. Ese ancho es ahora del mapa y del
 * texto, que es lo que se está haciendo cuando se usa Vera.
 */
function drawMemory(host: HTMLElement): void {
  const status = document.createElement('div');
  status.id = 'status';
  status.className = 'settings-corpus-summary';
  status.textContent =
    corpus === null
      ? 'todavía sin datos del grafo'
      : `${corpus.pages} páginas · ${corpus.blocks} bloques · secuencia ${corpus.lastSequence}`;
  host.append(status);

  /*
   * Aquí vivía «Voz sin lugar», y ya no.
   *
   * Listaba las grabaciones sin bloque para poder traerlas al día de hoy. El
   * problema no era la lista: era que ese estado pudiera existir. La clave ajena
   * declaraba `ON DELETE SET NULL`, así que borrar un bloque dejaba viva a su
   * grabación y sin sitio; y como nada en todo el repositorio borraba una
   * grabación, esa fila era permanente. Se borraba el bloque, reaparecía la voz,
   * se volvía a borrar, volvía a aparecer.
   *
   * Ahora la grabación se va con su bloque —ver removeRecording en el store— y
   * una voz sin lugar no puede nacer. Una pantalla que repara un estado
   * imposible es una pantalla que enseña a desconfiar del resto.
   */

  // Las páginas mediante las que Vera hace visible su gobierno.
  //
  // El listado de las doscientas más conectadas que había aquí era un índice de
  // todo, y un índice de todo no es un índice: para eso está el buscador, que
  // encuentra por lo que uno recuerda en vez de obligar a reconocer un título en
  // una lista. Lo que sí pertenece a Memoria es lo que decide cómo funciona esta
  // instancia.
  //
  // Se dibuja lo que el corpus declara, y no las clases que este archivo
  // enumere. @invariant SpecialityIsDeclaredNotGuessed: una página es especial
  // porque lo dice en una propiedad que cualquiera puede leer, y un panel que
  // sólo sabe enseñar tres clases escritas aquí convierte esa declaración en
  // decorado. Es lo que pasaba: «Propiedades», «Objetos» y «Zotero» gobiernan de
  // verdad —el servidor las lee en cada petición— y no aparecían en ninguna
  // parte, mientras el renglón de «Ontología» seguía diciendo que gobernaba los
  // tipos y las propiedades, que se habían mudado a esas dos páginas.
  //
  // Los nombres legibles de cada clase salen de `GOVERNING_KINDS`, que es de
  // donde los toma también la cabecera de esas páginas. Escritos dos veces
  // acabarían diciendo dos cosas.
  const KNOWN = GOVERNING_KINDS;

  const special = document.createElement('div');
  special.id = 'special-pages';
  special.className = 'settings-destinations settings-government-list';
  host.append(special);

  void api.specialPages().then((found) => {
    const row = (label: string, what: string): HTMLButtonElement => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'settings-destination settings-government-destination';
      const name = document.createElement('strong');
      name.textContent = label;
      const said = document.createElement('span');
      said.textContent = what;
      item.append(name, said);
      special.append(item);
      return item;
    };

    /** El espacio reservado importa en la dirección y en el corpus, no en cada botón. */
    const visibleTitle = (title: string): string =>
      title.replace(/^VERA\s*:\s*/i, '').trim();

    // Por el orden en que se leen, no por el orden en que el corpus las
    // devuelva: el vocabulario antes que lo que se declara con él, y las
    // conexiones al final. Lo que este cliente no conozca va después de todo.
    const rank = (kind: string): number => {
      const at = KNOWN.findIndex((one) => one.key === kind);
      return at === -1 ? KNOWN.length : at;
    };

    const ontologyKinds = new Set(['objects', 'properties', 'relations']);
    const ontology = found
      .filter((page) => ontologyKinds.has(page.kind))
      .sort((a, b) => rank(a.kind) - rank(b.kind));

    /*
     * Las tres páginas rectoras forman un solo destino operativo. Cada una
     * conserva su identidad, URL e historia; el visor facetado permite pasar
     * de una a otra. La página Gobierno mantiene el inventario exhaustivo.
     */
    if (ontology.length > 0) {
      const entrance = ontology.find((page) => page.kind === 'objects') ?? ontology[0]!;
      const item = row('Ontología', 'Objetos, propiedades y relaciones en un visor facetado');
      item.addEventListener('click', () => {
        closeSettings();
        void openPage(entrance.id, null, { gesture: 'opened_directly' });
      });
    }

    /*
     * Gobierno no es un índice de páginas: es un mapa de controles.
     *
     * Conexiones, Publicación, Actividad y Agente de biblioteca tienen superficies
     * propias en sus secciones. Presentación e Instrucciones son documentación
     * y no aparecen como si fueran ajustes. Lo que aún carece de un control
     * explícito queda deshabilitado sin un sello redundante: su descripción ya
     * dice que no está declarado o que todavía no tiene una superficie útil.
     */
    const elsewhere = new Set(['connections', 'service', 'publication', 'activity', 'instructions', 'governance']);
    const effectiveKinds = new Set(['embeddings']);
    const remainingKinds = KNOWN.filter((kind) =>
      kind.mode !== 'documentación' &&
      !ontologyKinds.has(kind.key) &&
      !elsewhere.has(kind.key),
    );
    for (const kind of remainingKinds) {
      const declared = found.find((page) => page.kind === kind.key);
      const item = row(kind.label, `${declared === undefined ? 'Sin declarar' : visibleTitle(declared.title)} · ${kind.what}`);
      if (declared !== undefined && effectiveKinds.has(kind.key)) {
        item.addEventListener('click', () => {
          closeSettings();
          void openPage(declared.id, null, { gesture: 'opened_directly' });
        });
        continue;
      }
      item.disabled = true;
      item.classList.add('is-pending');
    }
  });
}

const $ = <T extends HTMLElement>(selector: string): T =>
  document.querySelector<T>(selector) as T;

const isPhone = (): boolean => window.innerWidth <= PHONE;

function syncLayoutControls(): void {
  const special = $('#vera-root').classList.contains('special-surface');
  for (const button of document.querySelectorAll<HTMLButtonElement>('#view-switch [data-layout]')) {
    const layout = button.dataset['layout'] as WorkspaceLayout | undefined;
    const here = special ? layout === 'text_only' : layout === workspace.layout;
    button.disabled = special && layout !== 'text_only';
    button.setAttribute('aria-pressed', String(here));
    button.classList.toggle('selected', here);
  }
}

function setSpecialSurface(active: boolean): void {
  $('#vera-root').classList.toggle('special-surface', active);
  syncLayoutControls();
}

// ---------------------------------------------------------------------------
// Disposición
// ---------------------------------------------------------------------------

function applyLayout(graph: 'refresh' | 'reuse' = 'refresh'): void {
  if (workspace.graphView === 'graph_d4' && workspace.depth !== 1) setGraphReach(1, false);
  const root = $('#vera-root');
  // @invariant SinglePaneOnNarrowScreens: en un teléfono nunca hay vista dividida.
  const effective: WorkspaceLayout =
    isPhone() && workspace.layout === 'split' ? 'text_only' : workspace.layout;

  root.dataset['layout'] = effective;
  root.style.setProperty('--divider', String(workspace.divider));

  syncLayoutControls();
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
    button.setAttribute('aria-pressed', String(button.dataset['view'] === workspace.graphView));
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-representation]')) {
    button.setAttribute('aria-pressed', String(button.dataset['representation'] === workspace.graphRepresentation));
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-node-finish]')) {
    button.setAttribute('aria-pressed', String(button.dataset['nodeFinish'] === workspace.graphNodeFinish));
  }
  $('#map-representation-field').hidden = workspace.graphView === 'graph_d4';
  $('#map-node-finish-field').hidden = workspace.graphView === 'graph_d4' || workspace.graphRepresentation !== 'node';
  $('#map-auto-rotate-field').hidden = workspace.graphView !== 'graph_3d';
  $('#map-reach-field').hidden = workspace.graphView === 'graph_d4';
  $('#map-reorganize').hidden = workspace.graphView === 'graph_d4';

  if (effective !== 'text_only') drawGraph(1, graph === 'reuse');
  else cleanupGraph3D();
}

const REACH_MIN = 1;
const REACH_MAX = 3;

/** El número de saltos y qué flechas quedan por dar. */
function showGraphReach(): void {
  const value = document.querySelector<HTMLElement>('#map-reach-value');
  const less = document.querySelector<HTMLButtonElement>('#map-reach-less');
  const more = document.querySelector<HTMLButtonElement>('#map-reach-more');
  if (value === null || less === null || more === null) return;
  value.textContent = String(workspace.depth);
  less.disabled = workspace.depth <= REACH_MIN;
  more.disabled = workspace.depth >= REACH_MAX;
}

function setGraphReach(reach: number, redraw = true): void {
  const next = workspace.graphView === 'graph_d4'
    ? 1
    : Math.min(REACH_MAX, Math.max(REACH_MIN, reach));
  if (next === workspace.depth) {
    showGraphReach();
    return;
  }
  workspace.depth = next;
  session.setReach(next);
  showGraphReach();
  // El alcance cambia qué nodos hay: ni la colocación ni la cámara anterior
  // describen ya el mismo mapa.
  forgetPositions();
  forgetCamera();
  // El mapa que ya estaba visible permanece mientras llega exactamente el
  // alcance pedido. Volver a grado uno para escalar otra vez hasta el destino
  // hacía parecer que el control deshacía el gesto antes de obedecerlo.
  if (redraw) void drawGraph(next);
}

/** Cambiar de dimensión tiene una sola entrada, incluida la guarda de D4. */
function setGraphView(view: GraphViewMode): void {
  const reach = reachForGraphViewChange(workspace.graphView, view, workspace.depth);
  workspace.graphView = view;
  // `applyLayout` dibuja una vez con el alcance ya seguro; redibujar aquí haría
  // dos consultas consecutivas, justamente lo que esta guarda evita.
  setGraphReach(reach, false);
  if (isAnybody()) session.setPublicGraphView(view);
  else session.setGraphView(view);
  applyLayout();
}

function setLayout(layout: WorkspaceLayout): void {
  workspace.layout = layout;
  session.setLayout(layout);
  applyLayout('reuse');
}

// ---------------------------------------------------------------------------
// El día de hoy
// ---------------------------------------------------------------------------

/** La página del día, si el día ya existe. */
function dayPage(date = today()): PageSummary | undefined {
  return pages.find((page) => page.title === date);
}

/**
 * Abre el día en curso.
 *
 * Si todavía no hay nada escrito hoy, no se crea nada: se enseña el día vacío y
 * la página nace con el primer bloque. Crearla al mirarla llenaría el corpus de
 * días en blanco —uno por cada vez que alguien abre Vera sin escribir— y un día
 * vacío no es un hecho sobre una vida, es un hecho sobre un calendario.
 *
 * @invariant ADayExistsBecauseSomethingArrived, de daily-log.allium.
 */
async function openToday(): Promise<void> {
  const date = today();
  const existing = dayPage(date);
  if (existing !== undefined) {
    await openPage(existing.id, null, { gesture: 'opened_directly' });
    return;
  }
  drawUnstartedDay(date);
}

/**
 * El día que aún no empieza.
 *
 * Un solo gesto, que es el que crea el día: escribir. Deliberadamente no hay más
 * que eso, porque la razón de que «hoy» sea el origen es no tener que decidir
 * nada antes de ponerse a escribir.
 */
function drawUnstartedDay(date: string): void {
  setSpecialSurface(false);
  $('#vera-root').classList.remove('ontology-government-open');
  workspace.activePage = null;
  // Todavía no hay página, pero sí hay sitio: el día que se está mirando. Dejar
  // sólo «Vera» aquí haría que la ventana perdiera el nombre justo al abrirla,
  // que es cuando más se está mirando la barra.
  nameWindow(date);
  const url = `/p/${encodeURIComponent(date)}`;
  if (window.location.pathname !== url) window.history.pushState({}, '', url);

  const host = $('#text');
  host.innerHTML = '';

  const header = document.createElement('header');
  header.className = 'page-header';
  const title = document.createElement('h1');
  title.className = 'page-title';
  title.textContent = date;
  header.append(title);
  host.append(header);

  const note = document.createElement('p');
  note.className = 'settings-note';
  note.textContent = 'Hoy todavía no tiene nada. El día empieza a existir con lo primero que escribas.';
  host.append(note);

  const start = document.createElement('button');
  start.type = 'button';
  start.className = 'first-block';
  start.textContent = 'escribir';
  start.addEventListener('click', () => void startDay(date));
  host.append(start);

  // Que hoy todavía no exista no corta la bitácora. Al comenzar un día nuevo,
  // el primer tramo que sigue debajo es el día anterior más reciente que sí
  // tenga escritura.
  continueJournal(date, 0);

  drawGraph();
}

/**
 * Hace nacer el día y devuelve su primer bloque, listo para escribir.
 *
 * Es el único camino por el que un día entra en la base, y por eso lo usan tanto
 * el botón de escribir como la grabación de voz: hablar en el día también es
 * haber escrito en él.
 */
async function startDay(date: string, content = ''): Promise<string | null> {
  const existing = dayPage(date);
  let pageId = existing?.id ?? null;

  if (pageId === null) {
    /*
     * El día nace primero en este aparato.
     *
     * `drawUnstartedDay` no tiene página activa y, por tanto, tampoco una
     * réplica en la que aceptar `create_page`. Ése era el único punto donde una
     * caída de Alexei todavía dejaba la mano sin sitio. Se prepara una réplica
     * vacía con la identidad determinista del día; desde aquí página,
     * propiedades y primer bloque pasan por la misma bandeja durable que toda
     * edición.
     */
    pageId = dailyPageId(date);
    replica = empty(pageId);
    openView = blankPage(pageId, date);

    const born = await createPage(date, 'private', pageId);
    if (born.status === 'rejected') {
      notice(`no se pudo abrir el día: ${born.reason}`);
      replica = null;
      openView = null;
      return null;
    }
    pageId = born.subjectId;
    // Un día es una bitácora, y lo dice desde que nace. Es lo que permite
    // preguntar por los días como clase —«qué escribí en julio»— sin que haya
    // que reconocer una fecha en un título, y lo que hace que un día importado
    // de otra parte y uno nacido aquí se parezcan.
    // Con qué palabras, lo dice el corpus: el papel es «la clase de una página»
    // y «un día», y cómo se llamen aquí no lo decide Vera.
    await api.submit({
      kind: 'set_property',
      page: pageId,
      propertyKey: corpus?.names?.kind ?? 'tipo',
      propertyValue: corpus?.names?.day ?? 'bitácora',
    });
    // El índice en memoria tiene que enterarse, o el día parecería no existir
    // hasta la próxima recarga.
    pages.unshift({ id: pageId, title: date, visibility: 'private', blockCount: 0, linkCount: 0 });
    await held.keepIndex(pages);
  }

  const block = await api.submit({
    kind: 'create_block',
    page: pageId,
    parent: null,
    position: Number.MAX_SAFE_INTEGER,
    content,
  });
  if (block.status === 'rejected') {
    notice(`no se pudo escribir en el día: ${block.reason}`);
    return null;
  }
  /*
   * Lo que acaba de nacer queda retenido antes de dibujarse. Cerrar la PWA en
   * este instante no puede devolver mañana un día vacío teniendo toda la
   * intención durable en la bandeja.
   */
  const local = blankPage(pageId, date);
  if (replica?.page === pageId) {
    local.blocks = blocksOf(replica);
    local.blockProperties = blockPropertiesOf(replica);
    local.properties = pagePropertiesOf(replica);
    local.visibility = replica.graph.page(pageId)?.visibility ?? 'private';
  }
  await held.keepPage(local);
  await openPage(
    pageId,
    { block: block.subjectId, at: 0 },
    { gesture: 'opened_directly', delivered: local },
  );
  return block.subjectId;
}

// ---------------------------------------------------------------------------
// Navegación
// ---------------------------------------------------------------------------

/**
 * Abre una página.
 *
 * `options.gesture` decide si esto es una navegación o un redibujado, y no hay
 * valor por defecto a propósito. @invariant RedrawingAPageIsNotWalkingToIt:
 * volver a dibujar la página en la que ya se está —porque se guardó algo, porque
 * cambió el foco— no es navegar y no deja paso en el rastro. Sin gesto, no hay
 * paso; con gesto, lo pone quien lo recibió y nadie lo deduce después.
 */
/**
 * Cómo se llama la ventana.
 *
 * Instalada como aplicación, Vera no tiene barra de direcciones: la única cosa
 * que dice dónde se está es el título de la ventana, y decía «Vera» siempre. Con
 * tres ventanas abiertas —el diario, una lectura y algo que se está escribiendo—
 * las tres se llamaban igual, en la barra de tareas y en el conmutador del
 * sistema, y no había forma de elegir sin abrirlas.
 *
 * El nombre de la aplicación va delante y el de la página detrás porque en un
 * conmutador los títulos se cortan por la derecha; al revés, todas empezarían
 * por «Vera» y volverían a ser indistinguibles justo donde importa.
 *
 * Sin página abierta, sólo el nombre: no hay nada más que decir todavía.
 */
function nameWindow(title: string | null): void {
  document.title = title === null || title.trim() === '' ? 'VERA' : `VERA — ${title}`;
}

/**
 * Cuánto se aguanta sin decir nada.
 *
 * Por debajo de esto, enseñar un hueco y quitarlo enseguida es un parpadeo que
 * molesta más que la espera. Por encima, el silencio se lee como que el clic no
 * entró.
 */
const PATIENCE = 300;

/**
 * El aviso: el título de lo que viene, en el sitio donde va a aparecer.
 *
 * No dice «espera» ni imita el contenido con rectángulos grises —un esqueleto
 * finge una página que todavía no existe—. Dice qué está cargando y dónde, que
 * es lo que uno quiere saber, y cuando llega el texto el título ya está puesto y
 * sólo se rellena debajo.
 *
 * Y debajo del título, cuánto lleva. Sin eso, una página que tarda cuatro
 * segundos se veía igual que una que tarda cuarenta, y el título atenuado y
 * quieto se lee, pasado un rato, como que la navegación se rompió. Devuelve la
 * cuenta para que quien pidió la página pueda cerrarla: una espera que sobrevive
 * a su trabajo es la peor mentira disponible.
 */
function awaiting(title: string | null, since: number): Counting {
  const text = $('#text');
  const holder = document.createElement('div');
  const reading = text.querySelector('.page-header, .blocks, .day-slice') !== null;
  holder.className = reading ? 'awaiting awaiting-next' : 'page awaiting';
  if (!reading) text.innerHTML = '';
  const header = document.createElement('header');
  header.className = 'page-header';
  const heading = document.createElement('h1');
  heading.className = 'page-title';
  heading.textContent = title ?? 'abriendo…';
  const elapsed = document.createElement('span');
  elapsed.className = 'awaiting-elapsed';
  header.append(heading, elapsed);
  holder.append(header);
  if (reading) text.prepend(holder);
  else text.append(holder);
  /*
   * Sin nombre para recordar.
   *
   * Una página de cuatro bloques y una de mil no son la misma espera, y guardar
   * las dos juntas haría que Vera prometiera una mediana que no describe a
   * ninguna. Se cuenta —que no puede equivocarse— y no se nombra. Ver waiting.ts.
   */
  const counting = countInto(elapsed, '', null, { since });
  return {
    elapsed: counting.elapsed,
    close(outcome) {
      counting.close(outcome);
      if (reading) holder.remove();
    },
  };
}

/**
 * Decir de dónde salió lo que se está leyendo.
 *
 * Lo retenido y lo canónico se ven exactamente igual, y ésa es justo la razón por
 * la que hay que decirlo: quien lee sin red tiene que poder saber que lo que tiene
 * delante es de la última vez que hubo, y no lo que el corpus dice ahora.
 *
 * Va debajo del título, que es donde empieza la lectura, y no en el rincón del
 * estado: no es una noticia sobre la máquina, es una advertencia sobre el texto.
 */
/**
 * De dónde salió lo que se está leyendo. `replica.showing` de la spec.
 *
 * Se dice y no se deduce: quien lee tiene que poder saberlo, y «se ve igual» es
 * exactamente la razón por la que no puede.
 *
 * Dos textos y no uno, y la distinción es nueva. Antes leer de lo retenido sólo
 * pasaba sin red, así que el cartel decía «sin conexión con el corpus» y era cierto.
 * Ahora es el camino normal —rule ShowRetainedPageAtOnce— y decir eso con la red
 * puesta sería mentir sobre el estado de la máquina para explicar de dónde salió un
 * texto.
 */
function markShowing(
  text: HTMLElement,
  kept: boolean,
  validation: 'checking' | 'current' | 'divergent' | 'unreachable' = 'checking',
  recover?: () => void,
): void {
  text.querySelector('.page-kept')?.remove();
  if (!kept) return;
  const offline = !navigator.onLine;
  const said = document.createElement('p');
  said.className = `page-kept ${offline ? 'offline' : ''} ${validation}`.trim();
  if (offline || validation === 'unreachable') {
    said.textContent = 'copia de este aparato · no se pudo verificar con el corpus';
    said.title = 'Se puede seguir leyendo. Antes de escribir, conviene recuperar la conexión para comprobar que esta copia sigue vigente.';
    if (recover !== undefined) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'page-kept-recover';
      button.textContent = 'Recuperar desde el corpus';
      button.addEventListener('click', (event) => {
        // La cabecera y el outliner tienen gestos propios. Recuperar pertenece a
        // este control y no debe convertirse además en edición o navegación.
        event.preventDefault();
        event.stopPropagation();
        button.disabled = true;
        button.textContent = 'Recuperando…';
        recover();
      });
      said.append(' · ', button);
    }
  } else if (validation === 'divergent') {
    said.textContent = 'atención · esta copia difiere del corpus';
    said.title = 'Vera conservó lo que está en el editor y no lo sustituyó. Hay otra versión canónica que debe reconciliarse.';
  } else if (validation === 'current') {
    said.textContent = 'copia local verificada con el corpus';
    said.title = 'Esta página se abrió desde este aparato y Vera comprobó que coincide con la versión canónica.';
  } else {
    said.textContent = 'copia de este aparato · verificando con el corpus…';
    said.title = 'La página ya se puede leer. Vera está comprobando que esta copia retenida siga siendo la canónica.';
  }
  (text.querySelector('.page-header') ?? text.firstElementChild)?.append(said);
}

/**
 * Encontrar en el corpus la página de la que nació una copia retenida.
 *
 * La identidad local no siempre sobrevive a la escritura canónica: una página
 * puede quedar retenida mientras la operación que la crea recibe otra identidad
 * en el corpus. Repetir indefinidamente la consulta por el id viejo hacía que
 * «Recuperar» no recuperara nada. El título es la segunda identidad que la ruta
 * de páginas admite expresamente; se usa sólo cuando el id ya no existe, para no
 * convertir un renombrado en una resolución ambigua.
 */
async function canonicalPage(
  kept: Pick<PageView, 'id' | 'title'>,
  signal?: AbortSignal,
): Promise<PageView> {
  try {
    return await api.readablePage(kept.id, signal);
  } catch (error) {
    if (!isMissingPageError(error) || kept.title === kept.id) throw error;
    return api.readablePage(kept.title, signal);
  }
}

/**
 * Saca una dirección muerta del camino y devuelve la lectura a un lugar vivo.
 *
 * Este caso no es el borrado hecho en la pestaña —`onDeleted` ya conoce ese
 * gesto— sino enterarse después: volver mediante el historial, abrir un
 * marcador o validar una copia retenida cuya página fue borrada en otro aparato.
 */
async function recoverDeletedRoute(requested: string, error: unknown): Promise<boolean> {
  if (!isMissingPageError(error)) return false;

  const key = requested.toLowerCase();
  const known = pages.find((page) => page.id === requested || page.title.toLowerCase() === key);
  const deleted = known?.id ?? requested;
  const deletedTitle = known?.title ?? requested;
  const active = workspace.activePage;

  // Un 404 demuestra que el servidor vive. Se aprovecha para no escoger como
  // refugio otra página que el índice retenido todavía crea existente.
  let living = pages.filter((page) => page.id !== deleted);
  try {
    living = byWeight(await api.pages());
  } catch {
    // Si la lista completa falla, el 404 sigue siendo evidencia suficiente para
    // retirar únicamente la página pedida. El resto de la lectura local queda.
  }

  const recovered = recoveryAfterPageDeletion(
    living,
    workspace.trace,
    deleted,
    active,
    [today(), 'VERA: Registro de Actividad'],
  );
  pages = recovered.pages;
  workspace.trace = recovered.trace;
  saveTrace(workspace.trace);
  await held.forgetPage(deleted);
  if (requested !== deleted) await held.forgetPage(requested);
  await held.keepIndex(pages);

  workspace.activePage = null;
  workspace.focusRoot = null;
  openView = null;
  replica = null;

  if (recovered.target !== null) {
    const destination = pages.find((page) => page.id === recovered.target);
    await openPage(recovered.target, null, {
      gesture: recovered.returned ? 'returned' : 'opened_directly',
      replaceRoute: true,
    });
    if (workspace.activePage === recovered.target) {
      notice(destination === undefined
        ? `La página «${deletedTitle}» fue borrada.`
        : `La página «${deletedTitle}» fue borrada; volviste a «${destination.title}».`);
    }
    return true;
  }

  // Sin ninguna página viva conocida, la raíz conserva una salida navegable y
  // deja a `openHome` decidir entre hoy y su representación aún no comenzada.
  window.history.replaceState({}, '', '/');
  await openHome();
  notice(`La página «${deletedTitle}» fue borrada.`);
  return true;
}

/**
 * Cuenta con palabras qué sigue haciendo Vera después de entregar la escritura.
 * Es estado de esta lectura, no del corpus, y vive junto al título que califica.
 */
function markEnrichment(
  text: HTMLElement,
  state: 'working' | 'failed',
  detail = '',
): void {
  text.querySelector('.page-enrichment')?.remove();
  const said = document.createElement('p');
  said.className = `page-enrichment ${state}`;
  said.textContent = state === 'working'
    ? 'página lista · completando relaciones, referencias y procedencia…'
    : 'página lista · no se pudo completar la información derivada';
  said.title = state === 'working'
    ? 'Ya puedes leer y escribir. Vera está calculando en segundo plano lo que depende del resto del grafo: retroenlaces, relaciones, pertenencia conceptual y procedencia.'
    : `El título, las propiedades y los bloques siguen disponibles.${detail === '' ? '' : ` ${detail}`}`;
  (text.querySelector('.page-header') ?? text.firstElementChild)?.append(said);
}

async function openPage(
  id: string,
  focus: { block: string; at: number | null } | null = null,
  options: {
    fromUrl?: boolean;
    reveal?: string | null;
    gesture?: NavigationGesture;
    /** Cómo se llama lo que viene, cuando quien llama ya lo sabe. */
    title?: string;
    /** Un renombrado corrige la dirección actual; no es una navegación nueva. */
    replaceRoute?: boolean;
    crossing?: { id: string; revision: string; content: string } | null;
    /** Entrega canónica ya obtenida al validar una copia retenida. */
    delivered?: PageView;
    /** `false` abre el puente mismo para inspeccionarlo o retirar su propiedad. */
    followRedirect?: boolean;
  } = {},
): Promise<void> {
  const federated = federatedPageRoutes.get(id);
  if (federated !== undefined) {
    const route = `/replicas/${encodeURIComponent(federated.subscription)}/pages/${encodeURIComponent(federated.sourcePage)}`;
    if (!options.fromUrl && window.location.pathname !== route) {
      if (options.replaceRoute) window.history.replaceState({}, '', route);
      else window.history.pushState({}, '', route);
    }
    await openFederatedReplica(federated.subscription, federated.sourcePage);
    return;
  }
  federatedGraphContext = null;
  const thisOpening = ++opening;
  pageDelivery?.abort();
  const delivery = new AbortController();
  pageDelivery = delivery;
  setSpecialSurface(false);
  $('#vera-root').classList.remove('ontology-government-open');
  let page: PageView | undefined;
  /*
   * Si el corpus tarda, se dice qué se está abriendo.
   *
   * El temporizador se cancela pase lo que pase: un aviso que sobrevive a la
   * respuesta deja la página anterior borrada y un título colgando.
   */
  /*
   * Y por título además de por identidad.
   *
   * `/p/2026-08-11` nombra la página por su título, que es la forma en que llega
   * casi toda navegación desde fuera —una dirección pegada, un marcador, volver
   * atrás—. Buscando sólo por identidad no se encontraba nada y el aviso decía
   * «abriendo…» justo en el caso en que el título ya se sabía: estaba escrito en
   * la barra de direcciones.
   */
  const key = id.toLowerCase();
  const named =
    options.title ??
    pages.find((one) => one.id === id || one.title.toLowerCase() === key)?.title ??
    null;
  /*
   * Sólo al ir a otra página, nunca al redibujar la misma.
   *
   * Cada guardado vuelve a abrir la página en la que se está, y con el aviso
   * puesto ahí el texto se borraría y volvería en cada pulsación. La dirección
   * puede nombrarla por su título, así que se comparan las dos formas.
   */
  const here =
    id === workspace.activePage ||
    pages.find((one) => one.id === workspace.activePage)?.title === id;
  const asked = Date.now();
  /*
   * La cuenta del aviso, si llegó a pintarse.
   *
   * En una caja y no en una variable suelta porque quien la asigna es un
   * temporizador: el análisis de flujo no ve esa asignación y daría por hecho que
   * sigue vacía, dejando pasar sin avisar el cierre que la quita.
   */
  const shown: { counting: Counting | null } = { counting: null };
  const slow = here
    ? null
    : setTimeout(() => {
        shown.counting = awaiting(named, asked);
      }, PATIENCE);
  /** Si esta página salió de lo retenido y no del corpus. */
  let fromKept = false;
  let needsEnrichment = false;
  let validation: Promise<PageView> | null = null;
  const followRedirect = options.followRedirect === true;

  /*
   * Lo que este aparato ya tenía, antes de preguntar nada.
   *
   * rule ShowRetainedPageAtOnce. Y es un cambio de fondo respecto de lo que había:
   * lo retenido se consultaba en el `catch`, o sea sólo cuando la red *fallaba*, y
   * un `catch` no se dispara porque algo tarde. Vera tenía la página guardada y se
   * quedaba mirando la red igual.
   *
   * El costo no era teórico. Abrir una página muy escrita del corpus real son 0,81 s
   * y 512 KB, pagados otra vez en cada visita, porque no hay lectura condicional en
   * ninguna parte: nadie pregunta si la copia que ya se tiene sigue valiendo. Una
   * página del rastro, abierta por quincuagésima vez, los pagaba cincuenta veces.
   *
   * Lo que va detrás no es volver a pedir la página: es la pregunta barata de qué
   * ha pasado desde el cursor. Ver `catchUpWithCorpus`.
   */
  /*
   * Incluso una copia incompleta se conserva hasta que la canónica haya llegado.
   * Antes se soltaba apenas el índice anunciaba otra cantidad de bloques. Si la
   * lectura del corpus fallaba después, Vera había destruido su única vía de
   * degradación y dejaba una página vacía. La discrepancia sirve para exigir la
   * validación, nunca para borrar antes de recuperar.
   */
  let retained: PageView | null = null;

  try {
    if (options.delivered !== undefined) {
      page = options.delivered;
      needsEnrichment = true;
    } else if (!here && !isAnybody()) {
      const retainedLookup = held.page(id);
      const recoverRemembered = async (error: unknown, followRedirect: boolean): Promise<PageView> => {
        if (!isMissingPageError(error)) throw error;
        const remembered = await retainedLookup;
        if (remembered === null || remembered.title === id) throw error;
        return api.readablePage(remembered.title, delivery.signal, followRedirect);
      };
      let delivered: FirstReadable<PageView>;
      if (!followRedirect) {
        const rawLookup = api.readablePage(id, delivery.signal, false).catch((error) =>
          recoverRemembered(error, false));
        delivered = await firstReadable(retainedLookup, rawLookup);
      } else {
        const canonicalLookup = api.readablePage(id, delivery.signal, true).catch((error) =>
          recoverRemembered(error, true));
        delivered = await firstReadable(retainedLookup, canonicalLookup);
      }
      page = delivered.page;
      if (delivered.source === 'retained') {
        retained = delivered.page;
        fromKept = true;
        const localBirth = pendingPageCreation(outbox?.pending() ?? [], delivered.page.title);
        const canReadCanonical = navigator.onLine && localBirth?.id !== delivered.page.id;
        validation = canReadCanonical ? delivered.validation : null;
        /*
         * Una copia retenida conserva la escritura, no una fotografía eterna de
         * las lecturas derivadas.
         *
         * Antes sólo se enriquecían las páginas que ganaban la carrera desde el
         * servidor. Una PWA que ya tuviera la página en IndexedDB podía abrirla
         * siempre desde allí, validar que su texto seguía igual y no volver a
         * pedir dominios, referencias ni relaciones. Así sobrevivió en Andrei
         * un `es lo mismo que` con dominio vacío incluso después de renovar el
         * armazón: el service worker era nuevo, pero la página retenida seguía
         * siendo anterior al autocompletado.
         *
         * Si la página ya existe en el corpus, leer su enriquecimiento en
         * paralelo repara esa copia y la vuelve a guardar. Una creación todavía
         * local queda fuera: pedirla al servidor sólo produciría un falso fallo.
         */
        needsEnrichment = canReadCanonical;
      } else {
        needsEnrichment = true;
      }
    } else {
      page = !followRedirect
        ? await api.readablePage(id, delivery.signal, false)
        : await api.readablePage(id, delivery.signal, true);
      needsEnrichment = true;
      // Leerla es lo que hace que se retenga. rule RetainDeliveredPage.
      // La copia durable se escribe al llegar la vista completa: una copia
      // parcial no debe hacerse pasar mañana por la página recordada.
    }
  } catch (error) {
    if (delivery.signal.aborted) return;
    /*
     * Sin servidor, lo que este aparato guardó de esta página.
     *
     * Y con ella se siembra la réplica igual que con una recién entregada, así que
     * se puede escribir dentro: lo que se escriba cae en la bandeja y sale cuando
     * vuelva la red. rule ShowRetainedPageAtOnce.
     *
     * Se vuelve a preguntar aquí y no sólo arriba porque `here` —redibujar la misma
     * página— salta el atajo a propósito: al guardar hay que volver a mirar el
     * corpus, y si el corpus no está, lo retenido sigue siendo la respuesta.
     */
    const remembered = isAnybody() ? null : await held.page(id);
    if (remembered === null) {
      if (await recoverDeletedRoute(id, error)) return;
      // Una página que no se pudo traer ni se tenía se dice; no se deja la vista
      // anterior fingiendo que la navegación ocurrió.
      notice(`No se pudo abrir la página: ${error instanceof Error ? error.message : 'error'}.`);
      // Si el aviso llegó a pintarse, no puede quedarse: un título solo, sin
      // texto y sin explicación, se lee como una página vacía y no como un fallo.
      if (shown.counting !== null) {
        const said = document.createElement('p');
        said.className = 'awaiting-failed';
        said.textContent = 'no se pudo abrir';
        $('#text').querySelector('.awaiting')?.append(said);
      }
      return;
    }
    page = remembered;
    fromKept = true;
  } finally {
    if (slow !== null) clearTimeout(slow);
    // La cuenta se va con la espera, saliera como saliera. Si no llegó a
    // pintarse no hay nada que cerrar, que es el caso corriente.
    shown.counting?.close();
  }

  // De dónde se venía, antes de que activePage deje de decirlo.
  const from = workspace.activePage;

  // El índice local debe aprender el título canónico a la vez que la página.
  // Mapa, rastro y resolución por nombre leen esta lista; dejar aquí el nombre
  // anterior hacía que un renombrado pareciera ocurrir en unas vistas y no en
  // otras hasta el siguiente refresco del corpus.
  const listed = pages.find((one) => one.id === page.id);
  if (listed !== undefined) listed.title = page.title;

  /*
   * Redibujar la página en la que ya se está no debe mover la vista.
   *
   * Cada guardado, cada propiedad, cada plegado rehace `#text` entero —es lo
   * correcto: el grafo es quien sabe cómo quedó el árbol— y rehacerlo pone el
   * desplazamiento a cero. En una página corta se nota poco; en un diario leído
   * de corrido devuelve al principio de la jornada de hoy desde donde fuera que
   * se estuviera escribiendo, y hay que volver a bajar a mano cada vez.
   *
   * Sólo cuando es la misma página. Navegar a otra sí empieza arriba, que es
   * donde empieza un texto que no se había leído.
   */
  const text = $('#text');
  const staying = from === page.id;
  const route = window.location.pathname + window.location.search + window.location.hash;
  const keptViewport = staying
    ? holdTextViewport(text)
    : takeViewportAfterReload(sessionStorage, page.id, route);
  const keptScroll = keptViewport?.scrollTop ?? 0;

  // La identidad manda a partir de aquí: la URL pudo nombrarla por su título.
  workspace.activePage = page.id;
  id = page.id;
  const deliveredThread = threadSettings(page.id, page.trail ?? null);
  /*
   * Una entrega legible omite deliberadamente las derivaciones costosas. Si es
   * un redibujado de la misma página, eso no autoriza a apagar durante unos
   * instantes el hilo que ya conocíamos; el enriquecimiento decidirá si sigue.
   * Al navegar a otra página sí se descarta, porque el hilo pertenece a la obra
   * abierta y no puede heredarse.
   */
  if (!staying || deliveredThread !== null) openTrail = deliveredThread;
  nameWindow(page.title);

  // La dirección sigue a la página, salvo cuando es la dirección la que trajo
  // aquí: entonces escribirla otra vez apilaría una entrada por navegación y el
  // botón de atrás dejaría de deshacer un paso.
  if (options.fromUrl !== true) {
    const url = routeTo(page, {
      focus: workspace.focusRoot,
      block: options.reveal ?? null,
      // En un espacio público la ruta pertenece al espacio, no a la publicación
      // canónica de la raíz. El índice ya trae el camino cercado
      // `s/<slug>/p/<título>`; usar `page.publication.path` aquí sacaba la barra
      // de direcciones del subgrafo aunque la API siguiera negando lo exterior.
      publicPath: isAnybody()
        ? (pages.find((one) => one.id === page.id)?.publicationPath ?? null)
        : null,
      ...(options.followRedirect === undefined ? {} : { followRedirect: options.followRedirect }),
    });
    if (window.location.pathname + window.location.search + window.location.hash !== url) {
      if (options.replaceRoute === true) window.history.replaceState({}, '', url);
      else window.history.pushState({}, '', url);
    }
  }

  // El breadcrumb guarda una sola llegada por página. Volver a un sitio mueve
  // su paso al final y reemplaza el gesto anterior; nunca suma otra instancia.
  if (options.gesture !== undefined) {
    workspace.trace = walked(workspace.trace, {
      page: id,
      from,
      gesture: options.gesture,
      crossing: options.crossing ?? null,
      at: Date.now(),
    });
    saveTrace(workspace.trace);
  }

  /*
   * Y la réplica de lo que se acaba de abrir.
   *
   * Se siembra con lo que el servidor entregó y a partir de aquí es ella la que
   * contesta qué pasó al aplicar un gesto. @invariant TheHandNeverWaitsForTheNetwork.
   */
  openView = page;
  replica = seed(page);
  /*
   * Y encima, lo que quedó pendiente y todavía no es canónico.
   *
   * rule RestoreDurableLocalWork: abrir restituye primero lo que hay guardado
   * aquí. Sin esto, volver a abrir con algo sin mandar enseñaría la versión del
   * servidor —sin lo escrito— y la bandeja lo aplicaría después: un parpadeo
   * que se lee como que el trabajo se había perdido.
   *
   * Lo que no sea de esta página se difiere solo, así que no hay que filtrar.
   */
  for (const one of inOrder(outbox?.pending() ?? [])) {
    if (one.status === 'rejected') continue;
    applyLocally(replica, one.change, one.originId);
  }
  page.blocks = blocksOf(replica);
  page.blockProperties = blockPropertiesOf(replica);
  page.properties = pagePropertiesOf(replica, page.properties);
  page.visibility = replica.graph.page(replica.page)?.visibility ?? page.visibility;

  /*
   * Los bytes de voz tienen su propia bandeja porque no son operaciones del
   * grafo. Se vuelven a montar por identidad sobre la entrega retenida o
   * canónica: así una grabación sigue audible después de cerrar la PWA aunque
   * Alexei todavía no haya vuelto.
   */
  if (!isAnybody()) {
    const localVoice = await voice.pendingForPage(page.id);
    if (localVoice.length > 0) {
      const recordings = new Map((page.recordings ?? []).map((recording) => [recording.id, recording]));
      for (const recording of localVoice) recordings.set(recording.id, recording);
      page.recordings = [...recordings.values()];
    }
  }

  // Una referencia nombra un bloque aunque alguno de sus ancestros estuviera
  // plegado. Se abre sólo ese camino en esta composición; de otro modo el
  // destino jamás entraría al DOM y ningún desplazamiento podría encontrarlo.
  if (options.reveal !== undefined && options.reveal !== null) {
    page.folded = foldsWhileRevealing(page.blocks, page.folded, options.reveal);
  }

  derivedStale = false;
  window.clearTimeout(catchUpTimer);

  renderOutliner(text, page, callbacksFor(page), focus, workspace.focusRoot, isReadOnly(),
    isAnybody() && corpus?.transparentBlockTraceability === true);
  showPageRedirection(text, page);
  showSharedProposalReview(text, page);
  if (options.reveal !== undefined && options.reveal !== null) {
    revealBlock(options.reveal, page.id);
  }
  showingKept = fromKept;
  markShowing(text, fromKept);

  /*
   * El texto base ya fue entregado y ya se puede leer: se conserva ahora.
   *
   * Antes la copia durable se escribía sólo cuando terminaba `pageEnrichment`.
   * Ese segundo viaje calcula relaciones, retroenlaces y procedencia; si quedaba
   * esperando, cerrar o volver atrás descartaba también el título y los bloques
   * que sí habían llegado. Lo derivado se actualizará en la misma entrada cuando
   * llegue, pero no tiene derecho a impedir que la lectura quede disponible para
   * el próximo arranque.
   */
  if (!isAnybody() && !fromKept) void held.keepPage(openView);

  /*
   * Una copia retenida abre primero, pero ya no pasa por canónica por silencio.
   *
   * El cursor incremental sigue siendo la forma barata de saber qué ocurrió
   * mientras se lee. Al abrir, sin embargo, hay que validar una vez la página
   * exacta: el cursor y el índice también pueden ser copias viejas, y comparar
   * sólo la cantidad de bloques dejó pasar cambios de contenido con la misma
   * forma. Ver ConfirmRetainedPageIsCurrent y las dos reglas de divergencia.
   */
  if (validation !== null) {
    const acceptCanonical = (canonical: PageView, force = false): void => {
      // La página activa todavía lleva la identidad de la copia. Exigir aquí la
      // identidad canónica anulaba precisamente la recuperación por título.
      if (opening !== thisOpening || workspace.activePage !== page.id || openView === null) return;
      if (!force && sameReadablePage(retained as PageView, canonical)) {
        /*
         * Que el texto sea el mismo no significa que la composición retenida
         * esté completa. Los dominios son lectura derivada y las versiones
         * anteriores de la PWA guardaron páginas con `domains: {}`. Si sólo se
         * cambia aquí el rótulo a «actual», esa copia vacía sigue gobernando el
         * editor y un valor controlado rechaza incluso páginas existentes.
         *
         * La entrega legible ya trae los dominios indispensables; se incorporan
         * sin sustituir texto ni trabajo local. El redibujado espera una
         * escritura viva igual que el enriquecimiento posterior.
         */
        openView.domains = canonical.domains;
        if (!isAnybody()) void held.keepPage(openView);
        const finishReadableDerivations = (): void => {
          if (opening !== thisOpening || workspace.activePage !== canonical.id || openView === null) return;
          if (hasLiveWritingSurface()) {
            window.setTimeout(finishReadableDerivations, 500);
            return;
          }
          const viewport = holdTextViewport(text);
          renderOutliner(text, openView, callbacksFor(openView), null, workspace.focusRoot, isReadOnly(),
            isAnybody() && corpus?.transparentBlockTraceability === true);
          showSharedProposalReview(text, openView);
          restoreTextViewport(text, viewport);
        };
        finishReadableDerivations();
        showingKept = false;
        markShowing(text, true, 'current');
        return;
      }

      // Se descarta la llave vieja; la canónica se retendrá al abrirla.
      void held.forgetPage(page.id);
      const blockIds = new Set(openView.blocks.map((block) => block.stableId));
      const pendingHere = (outbox?.pending() ?? []).some((one) => {
        const change = one.change;
        if ('page' in change && change.page === canonical.id) return true;
        if ('block' in change && typeof change.block === 'string' && blockIds.has(change.block)) return true;
        return false;
      });

      if (hasLiveWritingSurface() || pendingHere) {
        markShowing(text, true, 'divergent');
        announcing = {
          state: 'attention-required',
          message: 'dos versiones aquí',
          title: 'La copia en la que escribes difiere del corpus. Vera conservó tu texto y no sustituyó ninguna versión.',
        };
        paintSync();
        return;
      }

      // No pasar `delivered`: la canonical de validación se pidió al abrir y puede
      // estar rezagada si el outbox drenó desde entonces. Que openPage la traiga fresca.
      void openPage(canonical.id, null, {
        fromUrl: true,
        replaceRoute: true,
      }).then(() => notice('La copia local estaba desactualizada; Vera trajo la versión canónica.'));
    };
    const retryValidation = (): void => {
      if (opening !== thisOpening || workspace.activePage !== page.id) return;
      markShowing(text, true, 'checking');
      // Un gesto explícito de recuperación siempre recompone la página desde la
      // respuesta canónica. Comparar y limitarse a cambiar el rótulo podía dejar
      // en pantalla una composición local rota aunque sus datos comparasen igual.
      void canonicalPage(page).then((canonical) => acceptCanonical(canonical, true)).catch((error) => {
        if (opening !== thisOpening || workspace.activePage !== page.id) return;
        markShowing(text, true, 'unreachable', retryValidation);
        notice(`No se pudo recuperar desde el corpus: ${error instanceof Error ? error.message : 'error'}.`);
      });
    };
    void validation.then(acceptCanonical).catch((error) => {
      if (opening !== thisOpening || workspace.activePage !== page.id) return;
      void recoverDeletedRoute(page.id, error).then((recovered) => {
        if (recovered || opening !== thisOpening || workspace.activePage !== page.id) return;
        markShowing(text, true, 'unreachable', retryValidation);
      });
    });
  }
  if (needsEnrichment) {
    markEnrichment(text, 'working');
    const enrichingPage = page.id;
    if (!followRedirect) {
      void api.pageEnrichment(page.id, delivery.signal, false).then(acceptEnrichment).catch(rejectEnrichment);
    } else {
      void api.pageEnrichment(page.id, delivery.signal, true).then(acceptEnrichment).catch(rejectEnrichment);
    }

    function acceptEnrichment(complete: PageEnrichment): void {
      if (opening !== thisOpening || workspace.activePage !== complete.id || openView === null) return;

      // La escritura puede haber cambiado localmente mientras el servidor
      // calculaba. Se incorporan sólo las lecturas derivadas; título, bloques,
      // propiedades y pliegues siguen gobernados por la réplica que ya se usa.
      openView.domains = complete.domains;
      openView.concept = complete.concept ?? null;
      openView.propertyValue = complete.propertyValue ?? null;
      openView.pendingLinks = complete.pendingLinks ?? [];
      openView.backlinks = complete.backlinks;
      openView.references = complete.references;
      openView.propertyReferences = complete.propertyReferences ?? [];
      openView.crossingsOut = complete.crossingsOut;
      openView.crossingsIn = complete.crossingsIn;
      openView.trail = complete.trail ?? null;
      const hadThread = openTrail !== null;
      openTrail = threadSettings(complete.id, openView.trail);
      if (!isAnybody()) void held.keepPage(openView);

      /*
       * La primera entrega dejó el mapa utilizable antes de calcular el
       * recorrido. En cuanto llega esa lectura, la misma página debe cambiar de
       * nodo corriente a hilo sin que haga falta volver, recargar o entrar por
       * una ruta afortunada. Una segunda llamada gana a cualquier dibujo anterior
       * mediante graphTurn, igual que los otros cambios de vista.
       */
      if ((hadThread || openTrail !== null) && $('#vera-root').dataset['layout'] !== 'text_only') {
        void drawGraph();
      }

      const finish = (): void => {
        if (opening !== thisOpening || workspace.activePage !== complete.id || openView === null) return;
        if (hasLiveWritingSurface()) {
          window.setTimeout(finish, 500);
          return;
        }
        const viewport = holdTextViewport(text);
        renderOutliner(text, openView, callbacksFor(openView), null, workspace.focusRoot, isReadOnly(),
          isAnybody() && corpus?.transparentBlockTraceability === true);
        showSharedProposalReview(text, openView);
        restoreTextViewport(text, viewport);
      };
      finish();
    }

    function rejectEnrichment(error: unknown): void {
      if (opening !== thisOpening || workspace.activePage !== enrichingPage) return;
      markEnrichment(text, 'failed', error instanceof Error ? error.message : 'Error desconocido.');
    }
  }

  // Un día no se lee solo: se sigue leyendo en ambas direcciones. Ver
  // `continueJournal`.
  //
  // Se corta siempre antes de decidir, y no sólo cuando hay una continuación
  // nueva que empezar: lo que hay que garantizar es que ninguna página herede el
  // hilo de la anterior, y eso incluye a las que no son días y a un día abierto
  // por un bloque, que tampoco continúa.
  stopJournalPull();
  if (isDay(page.title) && workspace.focusRoot === null) {
    continueJournal(page.title, staying ? keptScroll : 0);
  } else if (keptViewport !== null && focus === null) {
    // Con bloque enfocado no se toca: el propio outliner lo trae a la vista, y
    // eso es más preciso que devolver un número de píxeles. Sin foco se conserva
    // el bloque visible a través de toda la composición progresiva: restaurar el
    // número una sola vez, cuando sólo hay doce bloques montados, lo recorta a
    // la altura provisional y devuelve la lectura al comienzo.
    restoreTextViewport(text, keptViewport);
  }

  /*
   * Si el mapa está visible, sigue a la página abierta cualquiera sea el ancho.
   *
   * Antes se usaba `!isPhone()`: en un iPad con PWA, Split View o una ventana
   * estrecha Vera podía clasificar el viewport como teléfono aunque el mapa
   * siguiera siendo la superficie visible. La página cambiaba, pero D4 retenía
   * el `central` anterior —borde naranja y vecindario de otra página— hasta el
   * siguiente redibujado manual. La geometría efectiva ya está escrita en el
   * DOM por `applyLayout`; ésa es la verdad que importa aquí.
   */
  if ($('#vera-root').dataset['layout'] !== 'text_only') void drawGraph();

  // Y detrás, la pregunta barata. rule PullOperationsAfterCursor: no pide la
  // página otra vez, pregunta qué pasó desde el cursor.
  void catchUpWithCorpus();
}

/**
 * La bitácora se lee de corrido, anclada en el día que se abrió.
 *
 * Un día no es un documento: es un tramo de algo que sigue. Abrir el martes y
 * tener que volver, buscar el lunes y abrirlo convierte en tres gestos lo que en
 * un cuaderno es bajar la vista, y rompe justo lo que un diario tiene de útil,
 * que es la continuidad. Debajo del día abierto se montan días más antiguos; si
 * el ancla no es hoy, encima se preparan los días más recientes sin desplazarla.
 * Así el primer cuadro sigue mostrando únicamente el día pedido, pero la misma
 * columna se puede recorrer hacia cualquiera de los dos lados del tiempo.
 *
 * Sólo los días que existen. Un día sin nada escrito no es una jornada en
 * blanco que haya que mostrar: es un día en el que no pasó nada digno de
 * escribirse, y dibujarlo sería llenar el desplazamiento de vacío.
 *
 * La dirección no cambia al bajar. Lo que se abrió es el día que se pidió; lo de
 * abajo es contexto que se alcanzó leyendo, y reescribir la URL por desplazarse
 * dejaría el botón de atrás contando pasos que nadie dio.
 */
/**
 * Hasta qué día se había llegado leyendo hacia atrás.
 *
 * Se recuerda porque redibujar la página rehace `#text` entero y se lleva los
 * tramos por delante. Sin esto, guardar un bloque del martes en un diario donde
 * se había bajado hasta la semana pasada devolvía la columna a un solo día:
 * conservar el desplazamiento no habría servido de nada, porque ya no había
 * dónde desplazarse.
 */
let journalOlderDepth = 0;
let journalNewerDepth = 0;

/** El oyente del desplazamiento en curso, para no apilar uno por redibujado. */
let journalPull: (() => void) | null = null;

/** El día que ocupa el centro de la lectura continua, sin convertirlo en navegación. */
let journalMapPage: string | null = null;

/** Reúne una ráfaga de desplazamiento en una sola medición de geometría. */
let journalFocusFrame: number | null = null;

/**
 * Qué lectura continua sigue vigente.
 *
 * Quitar el oyente no cancela una petición que ya salió. Si la página se
 * redibuja mientras ese día viene del servidor, la lectura vieja y la nueva
 * pueden recibir la misma respuesta y montar dos veces la misma fecha. Cada
 * interrupción cambia esta generación; una respuesta anterior puede terminar,
 * pero ya no puede tocar el documento.
 */
let journalRun = 0;

/*
 * Dejar de tirar del hilo del diario.
 *
 * Tiene que poder llamarse desde fuera de `continueJournal`, y ése era el
 * fallo: el oyente sólo se quitaba al empezar una continuación nueva, o sea sólo
 * al abrir otro día. Al salir de una bitácora hacia una página cualquiera nadie
 * lo desconectaba. `#text` se vacía y se vuelve a llenar, pero el elemento es el
 * mismo y su oyente sigue ahí, así que al desplazarse por una página de algo se
 * seguían montando debajo los días de la lectura anterior —desde donde se hubiera
 * quedado, que es por lo que ni siquiera era el de hoy.
 *
 * No toca las profundidades: hasta dónde se había leído en cada dirección es lo
 * que permite reponer los tramos al redibujar el mismo día.
 */
function stopJournalPull(): void {
  journalRun += 1;
  if (journalPull !== null) {
    $('#text').removeEventListener('scroll', journalPull);
    journalPull = null;
  }
  if (journalFocusFrame !== null) {
    window.cancelAnimationFrame(journalFocusFrame);
    journalFocusFrame = null;
  }
  journalMapPage = null;
}

/**
 * Hace que el mapa acompañe la lectura sin alterar la página activa.
 *
 * La mitad de la columna funciona como testigo estable: un título apenas
 * asomado al pie todavía no reemplaza el día que se está leyendo; cuando el
 * nuevo tramo ocupa el centro, su página pasa a ser el foco del mapa. Cambiar
 * ese foco redibuja el vecindario, pero no toca URL, historial ni rastro.
 */
function syncJournalMapFocus(text: HTMLElement): void {
  const leadingPage = text.dataset['page'] ?? workspace.activePage;
  if (leadingPage == null) return;
  const viewport = text.getBoundingClientRect();
  const slices = [...text.querySelectorAll<HTMLElement>('.day-slice[data-page]')]
    .map((slice) => ({
      page: slice.dataset['page'] ?? '',
      top: slice.getBoundingClientRect().top,
    }))
    .filter((slice) => slice.page !== '');
  const next = journalPageAtViewport(leadingPage, viewport.top, text.clientHeight, slices);
  if (next === journalMapPage) return;
  const from = journalMapPage ?? leadingPage;
  journalMapPage = next;
  // Llegar a otro día por desplazamiento es una manera de leer y debe aparecer
  // en el breadcrumb del mapa. No es navegación: la página ancla, la URL y el
  // historial del navegador permanecen intactos, pero el rastro privado sí
  // conserva qué día se alcanzó y desde cuál.
  workspace.trace = walked(workspace.trace, {
    page: next,
    from,
    gesture: 'scrolled_journal',
    crossing: null,
    at: Date.now(),
  });
  saveTrace(workspace.trace);
  if ($('#vera-root').dataset['layout'] !== 'text_only') void drawGraph();
}

function scheduleJournalMapFocus(text: HTMLElement): void {
  if (journalFocusFrame !== null) return;
  journalFocusFrame = window.requestAnimationFrame(() => {
    journalFocusFrame = null;
    if (journalPull !== null && text.isConnected) syncJournalMapFocus(text);
  });
}

/**
 * Convierte la página ya dibujada en el tramo ancla del flujo continuo.
 *
 * Todos los días quedan entonces bajo la misma geometría. El ancla no recibe
 * separación: es la página que la persona pidió. Los demás tramos sí llevan la
 * línea que señala el cruce entre jornadas.
 */
function wrapJournalAnchor(text: HTMLElement, page: string | null): HTMLElement {
  const anchor = document.createElement('section');
  anchor.className = 'day-slice day-slice-anchor';
  if (page !== null) anchor.dataset['page'] = page;
  while (text.firstChild !== null) anchor.append(text.firstChild);
  text.append(anchor);
  return anchor;
}

/**
 * Mantiene inmóvil el día visible mientras un tramo nuevo crece encima.
 *
 * Las páginas grandes entran por lotes. Ajustar una sola vez el `scrollTop`
 * sólo compensa el primer lote y deja que los siguientes empujen la lectura.
 * El observador acompaña ese crecimiento hasta que desaparece el estado de
 * composición y luego se retira.
 */
function preserveJournalAnchor(
  text: HTMLElement,
  inserted: HTMLElement,
  anchor: HTMLElement,
  beforeTop: number,
): void {
  let expectedTop = beforeTop;
  const keep = (): void => {
    if (!anchor.isConnected || !inserted.isConnected) return;
    const delta = anchor.getBoundingClientRect().top - expectedTop;
    if (delta !== 0) text.scrollTop += delta;
    expectedTop = anchor.getBoundingClientRect().top;
  };
  keep();
  if (inserted.querySelector('.page-compose-progress') === null) return;

  const sizes = new ResizeObserver(keep);
  sizes.observe(inserted);
  const mutations = new MutationObserver(() => {
    keep();
    if (inserted.querySelector('.page-compose-progress') !== null) return;
    window.requestAnimationFrame(() => {
      keep();
      sizes.disconnect();
      mutations.disconnect();
    });
  });
  mutations.observe(inserted, { childList: true, subtree: true });
}

function continueJournal(from: string, keptScroll: number): void {
  const text = $('#text');

  stopJournalPull();
  const run = journalRun;
  const anchorPage = text.dataset['page'] ?? workspace.activePage;
  journalMapPage = anchorPage;
  wrapJournalAnchor(text, anchorPage);

  // Los días que hay, del más reciente al más antiguo. `YYYY-MM-DD` ordena igual
  // como texto que como fecha, así que no hace falta interpretarlo.
  const days = pages
    .filter((candidate) => isDay(candidate.title))
    .sort((a, b) => b.title.localeCompare(a.title));

  const here = days.findIndex((candidate) => candidate.title === from);
  // El día de arriba puede ser el «hoy» provisional, que aún no forma parte del
  // índice. En ese caso se empieza por el primer día real anterior a él. Esto
  // también evita enseñar por accidente una fecha futura importada.
  let older = here >= 0 ? here + 1 : days.findIndex((candidate) => candidate.title < from);
  let newer = here > 0 ? here - 1 : -1;

  // Reponer sólo si se estaba en esta misma página. Llegar de nuevo a un día
  // —desde el mapa, desde un enlace— es empezar a leerlo, no continuar.
  const refillOlder = keptScroll > 0 ? journalOlderDepth : 0;
  const refillNewer = keptScroll > 0 ? journalNewerDepth : 0;
  journalOlderDepth = 0;
  journalNewerDepth = 0;

  let settled = refillOlder === 0 && refillNewer === 0;
  const settle = (): void => {
    if (settled || journalOlderDepth < refillOlder || journalNewerDepth < refillNewer) return;
    settled = true;
    text.scrollTop = keptScroll;
    scheduleJournalMapFocus(text);
  };

  const CERCA = 600;
  let loadingOlder = false;
  let loadingNewer = false;

  const mount = async (direction: 'older' | 'newer', day: PageSummary): Promise<void> => {
    const view = await api.readablePage(day.id);
    if (run !== journalRun) return;

    const slice = document.createElement('section');
    slice.className = 'day-slice';
    const visibleAnchor = direction === 'newer'
      ? text.querySelector<HTMLElement>('.day-slice')
      : null;
    const beforeTop = visibleAnchor?.getBoundingClientRect().top ?? 0;
    if (direction === 'newer') text.prepend(slice);
    else text.append(slice);

    // Montar antes de componer mantiene vivo el compositor progresivo.
    renderOutliner(slice, view, callbacksForJournalSlice(view, slice), null, null, isReadOnly(),
      isAnybody() && corpus?.transparentBlockTraceability === true);
    if (direction === 'newer') {
      journalNewerDepth += 1;
      if (visibleAnchor !== null) preserveJournalAnchor(text, slice, visibleAnchor, beforeTop);
    } else {
      journalOlderDepth += 1;
    }
    scheduleJournalMapFocus(text);
    settle();
  };

  const pullOlder = (): void => {
    if (run !== journalRun || loadingOlder || older < 0 || older >= days.length) return;
    // Mientras queden tramos por reponer se tira sin mirar la distancia al
    // fondo: la vista todavía no está donde debe, así que medirla no diría nada.
    const reponiendo = journalOlderDepth < refillOlder;
    if (!reponiendo && text.scrollHeight - text.scrollTop - text.clientHeight > CERCA) return;

    const day = days[older];
    older += 1;
    if (day === undefined) return;
    loadingOlder = true;

    void mount('older', day)
      .catch(() => {
        if (run !== journalRun) return;
        older = days.length;
      })
      .finally(() => {
        if (run !== journalRun) return;
        loadingOlder = false;
        // Encadena: si el tramo recién puesto tampoco llena la pantalla, sigue.
        pullOlder();
      });
  };

  const pullNewer = (first = false): void => {
    if (run !== journalRun || loadingNewer || newer < 0 || newer >= days.length) return;
    const reponiendo = journalNewerDepth < refillNewer;
    if (!first && !reponiendo && text.scrollTop > CERCA) return;

    const day = days[newer];
    newer -= 1;
    if (day === undefined) return;
    loadingNewer = true;
    void mount('newer', day)
      .catch(() => {
        if (run !== journalRun) return;
        newer = -1;
      })
      .finally(() => {
        if (run !== journalRun) return;
        loadingNewer = false;
        // Igual que hacia abajo, volver a medir al terminar. Si la persona llegó
        // al borde superior mientras la petición estaba en vuelo, aquel scroll
        // fue ignorado por `loadingNewer`; sin esta segunda comprobación el flujo
        // quedaba detenido justo en las bitácoras abiertas desde el pasado.
        if (journalNewerDepth < refillNewer) pullNewer(true);
        else pullNewer();
      });
  };

  journalPull = () => {
    scheduleJournalMapFocus(text);
    pullNewer();
    pullOlder();
  };
  text.addEventListener('scroll', journalPull, { passive: true });
  scheduleJournalMapFocus(text);
  // Un solo día más reciente se prepara fuera del cuadro para que exista
  // recorrido hacia arriba sin que el ancla deje de ser lo primero que se ve.
  pullNewer(true);
  pullOlder();
}

/**
 * Un día alcanzado por desplazamiento comparte pantalla con el ancla, no su
 * identidad activa.
 *
 * Los callbacks generales redibujan `workspace.activePage`, que es correcto para
 * el ancla y falso para cada tramo añadido encima o debajo. Guardar allí abría
 * de nuevo el ancla y desmontaba precisamente el tramo que se estaba editando.
 * Cada tramo vuelve a pedir y redibuja sólo su propia página, sin cambiar URL,
 * página activa ni profundidad del diario.
 */
function callbacksForJournalSlice(page: PageView, slice: HTMLElement): OutlinerCallbacks {
  const callbacks = callbacksFor(page);
  callbacks.onReload = (focus) => {
    void api.page(page.id).then((fresh) => {
      if (!slice.isConnected) return;
      const text = $('#text');
      const viewport = holdTextViewport(text);
      const continued = focusAfterChange(fresh.blocks, focus);
      renderOutliner(slice, fresh, callbacksForJournalSlice(fresh, slice), continued, null, isReadOnly(),
        isAnybody() && corpus?.transparentBlockTraceability === true);
      restoreTextViewport(text, viewport);
    }).catch((error) => {
      notice(`No se pudo actualizar ${page.title}: ${error instanceof Error ? error.message : 'error'}.`);
    });
  };
  return callbacks;
}

/**
 * Lo que el outliner puede pedirle al espacio de trabajo, para una página dada.
 *
 * Era un literal dentro de `openPage`, y sirvió mientras se dibujaba una página
 * por vez. La lectura continua monta varios días en la misma pantalla y cada uno
 * necesita los suyos: algunos cierran sobre la página —hablar en un bloque
 * necesita saber de cuál es hijo— y compartirlos habría hecho que escribir en el
 * día de abajo creara bloques en el de arriba.
 */
/**
 * Lo derivado se pone al día cuando nadie está escribiendo.
 *
 * La réplica sabe cómo quedó el árbol y no sabe quién nombra a esta página desde
 * el resto del corpus. Eso hay que ir a buscarlo, y no puede hacerse en el camino
 * del gesto —sería volver a esperar a la red, que es lo que se vino a quitar—.
 *
 * Se espera a que el cursor no esté en ninguna parte. Volver a dibujar la página
 * con alguien escribiendo dentro le quitaría el foco a mitad de una frase, y un
 * retroenlace que llega dos segundos tarde no vale eso. Mientras haya un cursor
 * puesto, se vuelve a esperar.
 */
function catchUp(): void {
  if (!derivedStale) return;
  window.clearTimeout(catchUpTimer);
  catchUpTimer = window.setTimeout(() => {
    if (hasLiveWritingSurface()) {
      catchUp();
      return;
    }
    derivedStale = false;
    if (workspace.activePage !== null) void openPage(workspace.activePage);
  }, 2000);
}

function callbacksFor(page: PageView): OutlinerCallbacks {
  return {
    // Pulsar el nombre de otra página dentro del texto que se lee.
    onNavigate: (title) => void openTitle(title, 'followed_reference'),
    onExternalEditPage: () => editPageExternally(
      page,
      corpus?.graph ?? 'Vera',
      corpus?.lastSequence ?? 0,
    ),
    onExternalEditBlock: (_current, block) => editBlockExternally(
      page,
      block,
      corpus?.graph ?? 'Vera',
      corpus?.lastSequence ?? 0,
    ),
    canAskLibrarian: corpus?.canAskLibrarian === true,
    onLibrarianRequested: (requestId) => held.noteRequested(requestId),
    ...(corpus?.librarian?.name === undefined ? {} : { librarianName: corpus.librarian.name }),
    onOpenLibrarianSettings: () => void openAgentAdministration(true),
    onCloseLibrarianConversation: () => {
      setSpecialSurface(false);
      void openPage(page.id, null, { gesture: 'returned', replaceRoute: true });
    },
    scheme: () => workspace.scheme,
    onScheme: (next) => {
      if (next === workspace.scheme) return;
      workspace.scheme = next;
      if (isAnybody()) session.setPublicScheme(next);
      else session.setScheme(next);
      applyTokens(tokens, next);
      void refreshGraph();
    },
    pageTitles: () => pages,
    onOpen: (target, gesture, crossing) => void openPage(
      target,
      null,
      crossing === undefined ? { gesture } : { gesture, crossing },
    ),
    onDeleted: async (deleted) => {
      const prior = [...workspace.trace]
        .reverse()
        .find((step) => step.page !== deleted.id && pages.some((one) => one.id === step.page));

      pages = pages.filter((one) => one.id !== deleted.id);
      workspace.trace = workspace.trace.filter((step) => step.page !== deleted.id);
      saveTrace(workspace.trace);
      await held.forgetPage(deleted.id);
      await held.keepIndex(pages);
      workspace.activePage = null;
      workspace.focusRoot = null;
      openView = null;
      replica = null;

      if (prior !== undefined) {
        await openPage(prior.page, null, { gesture: 'returned', replaceRoute: true });
        return;
      }
      const fallback = pages.find((one) => one.title === today())
        ?? pages.find((one) => one.title === 'VERA: Registro de Actividad');
      if (fallback !== undefined) {
        await openPage(fallback.id, null, { gesture: 'opened_directly', replaceRoute: true });
        return;
      }
      await openTitle(today(), 'opened_directly');
    },
    onPageKnown: ({ id, title }) => {
      if (!pages.some((one) => one.id === id)) {
        pages = [{ id, title, visibility: 'private', blockCount: 0, linkCount: 0 }, ...pages];
        void held.keepIndex(pages);
      }
    },
    onUndo: (direction) => undoLast(direction),
    onChanged: (before, after) => {
      if (changesGraphMeaning(before, after)) void refreshGraph();
    },
    // @invariant ReferenceResolvesToItsBlock: seguir una referencia deja al
    // participante en el bloque que nombra, no sólo en su página. Llegar a una
    // página de cien bloques y tener que buscarlo no es haberla seguido.
    onOpenBlock: (target, block) => {
      void openPage(target, null, { reveal: block, gesture: 'followed_reference' });
    },
    /*
     * Un cambio estructural rehace la página desde el modelo y devuelve el cursor
     * donde el modelo dice que quedó.
     *
     * Desde el modelo local, no desde el servidor. Esto decía —y era cierto—
     * que parchear el árbol dibujado sería mantener una segunda idea de cómo
     * quedó; la conclusión era volver a pedir la página, y costaba 125 ms y 62 KB
     * por cada Enter. La segunda idea no hacía falta: el dominio corre aquí, así
     * que hay un modelo de verdad al que preguntarle, y es el mismo que el
     * servidor va a aplicar. @invariant TheHandNeverWaitsForTheNetwork.
     *
     * Lo derivado —quién nombra a esta página, qué cruces tiene— no sale de una
     * página sola, así que se pone al día aparte y sin prisa. Ver `catchUp`.
     */
    onReload: (focus, options) => {
      const text = $('#text');
      const viewport = holdTextViewport(text);
      const nextBlocks = replica !== null && openView !== null && workspace.activePage === replica.page
        ? blocksOf(replica)
        : openView?.blocks ?? page.blocks;
      const continued = focusAfterChange(nextBlocks, focus);
      /*
       * Renombrar es el único cambio corriente que la réplica de una página
       * difiere a propósito: también reescribe referencias del resto del grafo.
       * Si se redibuja desde esa réplica, reaparece el título provisional aunque
       * el servidor ya haya aceptado el nuevo. En ese caso se vuelve al corpus
       * por la identidad estable y se reemplaza la ruta actual.
       */
      if (options?.fromCorpus === true) {
        if (workspace.activePage !== null) {
          const active = workspace.activePage;
          void (async () => {
            await openPage(
              active,
              continued,
              options.replaceRoute === true ? { replaceRoute: true } : {},
            );
            // Volver al corpus puede insertar o retirar aparatos derivados por
            // encima del lugar que se estaba mirando. Restaurar sólo scrollTop
            // movería visualmente el texto; el ancla semántica conserva el
            // bloque y su posición en la ventana.
            restoreTextViewport(text, viewport);
          })();
        }
        return;
      }
      if (replica !== null && openView !== null && workspace.activePage === replica.page) {
        openView.blocks = blocksOf(replica);
        openView.blockProperties = blockPropertiesOf(replica);
        openView.properties = pagePropertiesOf(replica);
        openView.visibility = replica.graph.page(replica.page)?.visibility ?? openView.visibility;
        void held.keepPage(openView);
        renderOutliner(text, openView, callbacksFor(openView), continued, workspace.focusRoot, isReadOnly(),
          isAnybody() && corpus?.transparentBlockTraceability === true);
        restoreTextViewport(text, viewport);
        catchUp();
        return;
      }
      if (workspace.activePage !== null) void openPage(workspace.activePage, continued);
    },
    // @invariant FocusBoundsTheStructure: con la vista enraizada en un bloque,
    // sólo se dibuja su subárbol, así que desindentar, fusionar y mover se
    // detienen ahí sin que ninguna tecla tenga que saberlo.
    onFocusBlock: (block) => {
      workspace.focusRoot = block;
      if (workspace.activePage !== null) void openPage(workspace.activePage);
    },
    // Hablar donde se estaba escribiendo. La grabación necesita un bloque vacío
    // que le guarde el lugar: si el bloque tenía texto, se le deja lo escrito y
    // el que habla es uno nuevo debajo, para que la transcripción no caiga
    // encima de palabras que nadie aceptó perder.
    onSpeak: async (block, rest) => {
      let place = block;
      if (rest !== '') {
        const kept = await api.submit({ kind: 'edit_block', block, content: rest });
        if (kept.status === 'rejected') {
          notice(`rechazado: ${kept.reason}`);
          return;
        }
        const near = page.blocks.find((candidate) => candidate.stableId === block);
        const born = await api.submit({
          kind: 'create_block',
          page: page.id,
          parent: near?.parent ?? null,
          position: (near?.position ?? 0) + 1,
          content: '',
        });
        if (born.status === 'rejected') {
          notice(`rechazado: ${born.reason}`);
          return;
        }
        place = born.subjectId;
      } else if (page.blocks.find((c) => c.stableId === block)?.content !== '') {
        const emptied = await api.submit({ kind: 'edit_block', block, content: '' });
        if (emptied.status === 'rejected') {
          notice(`rechazado: ${emptied.reason}`);
          return;
        }
      }
      speakInto(place, page.title);
      if (workspace.activePage !== null) await openPage(workspace.activePage);
    },
  };
}

/**
 * Abre lo que la dirección dice, sin volver a escribirla.
 *
 * Es lo que corre al arrancar y cada vez que el botón de atrás cambia la URL,
 * así que el historial del navegador y el de Vera cuentan lo mismo.
 */
async function applyRoute(): Promise<void> {
  const replicaRoute = /^\/replicas\/([^/]+)\/pages\/([^/]+)$/.exec(window.location.pathname);
  if (replicaRoute !== null) {
    let subscription = replicaRoute[1] ?? '';
    let page = replicaRoute[2] ?? '';
    try { subscription = decodeURIComponent(subscription); page = decodeURIComponent(page); } catch { /* conserva la ruta */ }
    await openFederatedReplica(subscription, page);
    return;
  }
  if (window.location.pathname === '/mi-perfil') {
    await openHumanIdentityProfile();
    return;
  }
  if (window.location.pathname === '/participantes') {
    await openParticipantsAdministration();
    return;
  }
  if (window.location.pathname === '/agentes') {
    await openAgentAdministration();
    return;
  }
  if (window.location.pathname === '/actividad') {
    await openActivityAdministration();
    return;
  }
  if (window.location.pathname === '/diagnostico') {
    await openDiagnosticsAdministration();
    return;
  }
  if (window.location.pathname === '/personas') {
    await openCollectiveAdministration();
    return;
  }
  if (window.location.pathname === '/compartir') {
    await openSharingAdministration();
    return;
  }
  if (window.location.pathname === '/archivos') {
    await openFilesAdministration();
    return;
  }
  const participantRoute = /^\/participantes\/([^/]+)$/.exec(window.location.pathname);
  if (participantRoute !== null) {
    let participant = participantRoute[1] ?? '';
    try { participant = decodeURIComponent(participant); } catch { /* conserva la dirección literal */ }
    await openParticipantProfile(participant);
    return;
  }
  const here = new URL(window.location.href);
  if (isPageShareRoute() && isAnybody() && corpus?.entryPoint !== null && corpus?.entryPoint !== undefined) {
    await openPage(corpus.entryPoint, null, { fromUrl: true });
    return;
  }
  let route = parseRoute(here);
  if (route.search !== null) {
    await openSearchResults(route.search, false);
    return;
  }
  if (route.page === null && isAnybody() && here.pathname !== '/') {
    let asked = '';
    try {
      asked = decodeURIComponent(here.pathname).replace(/^\/+|\/+$/g, '');
    } catch {
      asked = '';
    }
    const publication = pages.find((page) => page.publicationPath === asked);
    if (publication !== undefined) {
      route = {
        page: publication.id,
        focus: here.searchParams.get('focus'),
        block: here.hash === '' ? null : decodeURIComponent(here.hash.slice(1)),
        search: null,
      };
    }
  }
  if (route.page === null) {
    // La raíz es hoy. Antes era la página más conectada del corpus, que es una
    // buena portada y un mal sitio donde llegar: para escribir algo había que
    // decidir primero dónde, y esa decisión es justo la que un diario ahorra.
    await openHome();
    return;
  }

  // Una fecha que todavía no tiene página no es un error: es un día que no ha
  // empezado. Enseñarlo vacío es lo que permite escribir en él.
  if (/^\d{4}-\d{2}-\d{2}$/.test(route.page) && dayPage(route.page) === undefined) {
    drawUnstartedDay(route.page);
    return;
  }

  workspace.focusRoot = route.focus;
  const presentationBlock = here.searchParams.get('present');
  // Una dirección pegada, un enlace de fuera o el botón de atrás. Vera no puede
  // distinguirlos y no los distingue: los tres son llegar sin venir de dentro.
  await openPage(route.page, null, {
    fromUrl: true,
    reveal: presentationBlock === null ? route.block : null,
    gesture: 'opened_directly',
    ...(route.followRedirect === undefined ? {} : { followRedirect: route.followRedirect }),
  });
  if (presentationBlock !== null) {
    if (openView !== null) void presentOutlinerPage(openView, callbacksFor(openView), presentationBlock);
  }
}

/** Hace reversible la redirección sin confundir el puente con otra página. */
function showPageRedirection(host: HTMLElement, page: PageView): void {
  host.querySelector('.page-redirection')?.remove();
  const redirect = page.redirection;
  if (redirect == null) return;
  const panel = document.createElement('aside');
  panel.className = 'page-redirection';
  const message = document.createElement('span');
  const named = redirect.equivalents.map((one) => `«${one.title}»`).join(', ');
  message.textContent = redirect.followed
    ? `«${redirect.from.title}» comparte referente con esta página.`
    : `Esta página comparte referente con ${named}.`;
  panel.append(message);
  for (const equivalent of redirect.equivalents) {
    const action = document.createElement('button');
    action.type = 'button';
    action.textContent = equivalent.title;
    action.addEventListener('click', () => {
      void openPage(equivalent.id, null, {
        replaceRoute: true,
        gesture: 'followed_reference',
        followRedirect: false,
      });
    });
    panel.append(action);
  }
  (host.querySelector('.page-header') ?? host.firstElementChild)?.append(panel);
}

function showSharedProposalReview(host: HTMLElement, page: PageView): void {
  host.querySelector('.shared-proposal-review')?.remove();
  const proposals = page.sharedProposals ?? [];
  if (proposals.length === 0) return;
  const panel = document.createElement('aside');
  panel.className = 'shared-proposal-review';
  const heading = document.createElement('h2');
  heading.textContent = `Cambios recibidos · ${proposals.length}`;
  const intro = document.createElement('p');
  intro.textContent = 'Otra VERA modificó su copia. Revisa la diferencia; no necesita una justificación aparte.';
  panel.append(heading, intro);
  for (const proposal of proposals) {
    const card = document.createElement('section');
    const label = document.createElement('strong');
    label.textContent = `${proposal.authorName} · ${proposal.spaceName}`;
    const origin = document.createElement('small');
    origin.textContent = proposal.federatedOrigin === null
      ? new Date(proposal.proposedAt).toLocaleString()
      : `${proposal.federatedOrigin.instance} · ${new Date(proposal.proposedAt).toLocaleString()}`;
    const comparison = document.createElement('div');
    comparison.className = 'shared-proposal-diff';
    const proposed = proposal.change.kind === 'edit_block' ? proposal.change.content : JSON.stringify(proposal.change, null, 2);
    for (const [title, content] of [
      ['En esta VERA', proposal.originalContent ?? ''],
      ['Cambio recibido', proposed],
    ] as const) {
      const version = document.createElement('div');
      const name = document.createElement('b'); name.textContent = title;
      const text = document.createElement('pre'); text.textContent = content;
      version.append(name, text); comparison.append(version);
    }
    const actions = document.createElement('div'); actions.className = 'shared-proposal-actions';
    const accept = document.createElement('button'); accept.type = 'button'; accept.textContent = 'Aceptar cambio';
    const reject = document.createElement('button'); reject.type = 'button'; reject.textContent = 'Rechazar';
    const decide = async (decision: 'accept' | 'reject'): Promise<void> => {
      accept.disabled = true; reject.disabled = true;
      try {
        await api.decideSharedProposal(proposal.space, proposal.id, decision);
        await openPage(page.id, null, { replaceRoute: true });
      } catch (error) {
        accept.disabled = false; reject.disabled = false;
        notice(error instanceof Error ? error.message : 'No se pudo resolver el cambio.');
      }
    };
    accept.onclick = () => void decide('accept');
    reject.onclick = () => void decide('reject');
    actions.append(accept, reject); card.append(label, origin, comparison, actions); panel.append(card);
  }
  host.prepend(panel);
}

function replicaAsPage(view: FederatedReplicaView, sourcePage: FederatedReplicaView['pages'][number]): PageView {
  const identity = `federated:${view.subscription.id}:${sourcePage.id}`;
  return {
    id: identity,
    title: sourcePage.title,
    visibility: 'private',
    publication: null,
    createdAt: view.subscription.createdAt,
    createdBy: null,
    originCreatedAt: null,
    lastEditedAt: view.subscription.lastSuccessAt,
    properties: federatedPageProperties(view, sourcePage),
    objectTemplates: [],
    blockProperties: {},
    domains: {},
    blocks: sourcePage.blocks.map((block) => ({
      stableId: block.id, parent: block.parent, position: block.position,
      content: effectiveFederatedContent(view, block),
      ...(block.revision === null ? {} : { revision: block.revision }),
    })),
    concept: null,
    assets: view.media.map((asset) => ({ path: asset.path, url: asset.url, mediaType: asset.mediaType })),
    blockRefs: [],
    folded: [],
    spokenOrigins: [],
    authorship: Object.fromEntries(sourcePage.blocks.flatMap((block) => block.authoredBy === null ? [] : [[block.id, {
      participant: block.authoredBy, kind: null, channel: 'federated_replica', writtenAt: view.subscription.createdAt,
    }]])),
    backlinks: [], references: [], propertyReferences: [], crossingsOut: [], crossingsIn: [],
  };
}

async function openFederatedReplica(subscription: string, sourcePageId: string): Promise<void> {
  stopJournalPull();
  opening += 1;
  pageDelivery?.abort(); pageDelivery = null;
  graphDelivery?.abort();
  workspace.activePage = null; workspace.focusRoot = null; openView = null; replica = null;
  closeSettings(); setSpecialSurface(false);
  const host = $('#text');
  const loading = document.createElement('p'); loading.className = 'settings-note';
  loading.textContent = 'Leyendo la réplica local…'; host.replaceChildren(loading);
  try {
    const view = await api.federationReplica(subscription);
    const sourcePage = view.pages.find((page) => page.id === sourcePageId);
    if (sourcePage === undefined) throw new Error('la página ya no está en esta réplica');
    const page = replicaAsPage(view, sourcePage);
    federatedGraphContext = { view, current: sourcePage };
    workspace.activePage = page.id;
    openView = page;
    nameWindow(`${sourcePage.title} · réplica`);
    renderOutliner(host, page, {
      ...callbacksFor(page),
      onNavigate: (title) => void openFederatedTitle(view, title),
    }, null, null, true, false);
    if (view.subscription.permissions.includes('contribute')) {
      enableFederatedPageEditing(host, view, sourcePage);
    }
    showFederatedConflicts(host, view, sourcePage);
    await drawFederatedReplicaGraph(view, sourcePage);
  } catch (error) {
    const failure = document.createElement('p'); failure.className = 'participant-profile-error';
    failure.textContent = error instanceof Error ? error.message : 'No se pudo leer la réplica.';
    host.replaceChildren(failure);
  }
}

function showFederatedConflicts(
  host: HTMLElement,
  view: FederatedReplicaView,
  sourcePage: FederatedReplicaView['pages'][number],
): void {
  const blockIds = new Set(sourcePage.blocks.map((block) => block.id));
  const conflicts = view.outbox.filter((item) => item.status === 'conflicted' && blockIds.has(item.block));
  for (const conflict of conflicts) {
    const panel = document.createElement('details');
    panel.className = 'federated-outbox conflicted';
    panel.open = true;
    const summary = document.createElement('summary');
    summary.textContent = 'Copia local divergente · conciliación pendiente';
    const comparison = document.createElement('div'); comparison.className = 'federated-conflict-split';
    const source = document.createElement('section');
    const sourceHeading = document.createElement('b'); sourceHeading.textContent = 'Estado canónico de la fuente';
    const sourceText = document.createElement('pre'); sourceText.textContent = conflict.currentContent ?? '';
    const adoptSource = document.createElement('button'); adoptSource.type = 'button';
    adoptSource.textContent = 'Adoptar versión de la fuente';
    source.append(sourceHeading, sourceText, adoptSource);
    const local = document.createElement('section');
    const localHeading = document.createElement('b'); localHeading.textContent = 'Tu copia local';
    const localText = document.createElement('textarea'); localText.className = 'federated-conflict-editor';
    localText.value = conflict.proposedContent;
    localText.rows = Math.min(24, Math.max(4, conflict.proposedContent.split('\n').length + 1));
    const keepLocal = document.createElement('button'); keepLocal.type = 'button';
    keepLocal.textContent = 'Conservar y reenviar versión local';
    const forkLocal = document.createElement('button'); forkLocal.type = 'button';
    forkLocal.textContent = 'Conservar como página independiente';
    local.append(localHeading, localText, keepLocal, forkLocal); comparison.append(source, local);
    const decide = async (decision: 'source' | 'local'): Promise<void> => {
      adoptSource.disabled = true; keepLocal.disabled = true; localText.disabled = true;
      try {
        const result = await api.resolveFederatedConflict(view.subscription.id, conflict.id, {
          decision, ...(decision === 'local' ? { content: localText.value } : {}),
        });
        await openFederatedReplica(view.subscription.id, sourcePage.id);
        notice(result.status === 'adopted_source'
          ? 'La copia local adoptó la versión canónica de la fuente.'
          : result.status === 'awaiting_review'
            ? `La versión local conciliada fue enviada a ${view.subscription.sourceName} para revisión.`
            : result.status === 'queued'
              ? 'La versión local conciliada quedó guardada y se enviará al recuperar conexión.'
              : 'La fuente volvió a cambiar; la divergencia sigue visible.');
      } catch (error) {
        adoptSource.disabled = false; keepLocal.disabled = false; localText.disabled = false;
        notice(error instanceof Error ? error.message : 'No se pudo resolver la divergencia.');
      }
    };
    adoptSource.onclick = () => void decide('source');
    keepLocal.onclick = () => void decide('local');
    forkLocal.onclick = () => void (async () => {
      adoptSource.disabled = true; keepLocal.disabled = true; forkLocal.disabled = true; localText.disabled = true;
      try {
        conflict.proposedContent = localText.value;
        const known = await api.pages();
        const plan = planFederatedPageFork(view, sourcePage, known.map((page) => page.title));
        const made = await api.submitCanonicalBatch(plan.entries);
        if (made.status === 'rejected') throw new Error(made.reason);
        // El trabajo divergente ya vive bajo identidad y custodia nuevas. Esta
        // salida puede adoptar la fuente sin borrar el fork recién inscrito.
        await api.resolveFederatedConflict(view.subscription.id, conflict.id, { decision: 'source' });
        pages = byWeight(await api.pages());
        await refreshFederatedPageIndex();
        window.history.pushState({}, '', `/p/${encodeURIComponent(plan.page)}`);
        await openPage(plan.page, null, { replaceRoute: true });
        notice(`«${plan.title}» continúa como página privada e independiente.`);
      } catch (error) {
        adoptSource.disabled = false; keepLocal.disabled = false; forkLocal.disabled = false; localText.disabled = false;
        notice(error instanceof Error ? error.message : 'No se pudo crear la copia independiente.');
      }
    })();
    const base = document.createElement('details'); base.className = 'federated-conflict-base';
    const baseLabel = document.createElement('summary'); baseLabel.textContent = 'Ver base común';
    const baseText = document.createElement('pre'); baseText.textContent = conflict.baseContent;
    base.append(baseLabel, baseText); panel.append(summary, comparison, base); host.prepend(panel);
  }
}

async function openFederatedTitle(view: FederatedReplicaView, title: string): Promise<void> {
  const target = federatedDestination(view.pages, title);
  if (target === null) {
    notice(`«${title}» no forma parte de esta superficie federada.`);
    return;
  }
  const route = `/replicas/${encodeURIComponent(view.subscription.id)}/pages/${encodeURIComponent(target.id)}`;
  window.history.pushState({}, '', route);
  await openFederatedReplica(view.subscription.id, target.id);
}

async function drawFederatedReplicaGraph(
  view: FederatedReplicaView,
  current: FederatedReplicaView['pages'][number],
): Promise<void> {
  if (workspace.layout === 'text_only') return;
  const container = document.querySelector<HTMLElement>('#graph');
  if (container === null) return;
  const turn = ++graphTurn;
  setMapBusy(true);
  try {
  // La réplica es local y puede empezar a componer antes de que Chromium pinte
  // el ojo. La misma garantía que el mapa canónico: primero un cuadro visible.
  await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
  if (turn !== graphTurn) return;

  const identity = (page: string): string => `federated:${view.subscription.id}:${page}`;
  const byTitle = new Map(view.pages.map((page) => [page.title.toLocaleLowerCase('es'), page]));
  const byIdentity = new Map(view.pages.map((page) => [identity(page.id), page]));
  const pairs = new Set<string>();
  const links: GraphData['links'] = [];
  const degree = new Map(view.pages.map((page) => [page.id, 0]));
  for (const page of view.pages) {
    for (const block of page.blocks) {
      for (const match of effectiveFederatedContent(view, block).matchAll(/\[\[([^\]]+)\]\]/g)) {
        const target = byTitle.get((match[1] ?? '').trim().toLocaleLowerCase('es'));
        if (target === undefined || target.id === page.id) continue;
        const ordered = [page.id, target.id].sort();
        const key = `${ordered[0]}\u0000${ordered[1]}`;
        if (pairs.has(key)) continue;
        pairs.add(key);
        links.push({ source: identity(page.id), target: identity(target.id), block: block.id, kind: 'reference' });
        degree.set(page.id, (degree.get(page.id) ?? 0) + 1);
        degree.set(target.id, (degree.get(target.id) ?? 0) + 1);
      }
    }
  }
  const source = `federated-source:${view.subscription.id}`;
  for (const page of view.pages) {
    links.push({ source, target: identity(page.id), kind: 'reference', label: 'réplica de' });
    degree.set(page.id, (degree.get(page.id) ?? 0) + 1);
  }
  const data: GraphData = {
    nodes: [
      ...view.pages.map((page) => ({
        id: identity(page.id), name: page.title, central: page.id === current.id,
        distance: page.id === current.id ? 0 : 1,
        degree: degree.get(page.id) ?? 0, blockCount: page.blocks.length,
        lines: page.blocks.map((block) => ({
          block: block.id,
          content: effectiveFederatedContent(view, block),
        })),
        properties: { procedencia: view.subscription.sourceName, instancia: view.subscription.sourceInstance },
      })),
      {
        id: source, name: view.subscription.sourceName, central: false,
        distance: 1, degree: view.pages.length, blockCount: 0,
        properties: { instancia: view.subscription.sourceInstance, superficie: view.subscription.sourceSlug },
      },
    ],
    links,
  };
  const controls = container.querySelector<HTMLElement>('#map-controls');
  const trail = container.querySelector<HTMLElement>('#map-trail');
  controls?.remove(); trail?.remove();
  const onClick = (id: string): void => {
    const target = byIdentity.get(id);
    if (target === undefined) return;
    const route = `/replicas/${encodeURIComponent(view.subscription.id)}/pages/${encodeURIComponent(target.id)}`;
    window.history.pushState({}, '', route);
    void openFederatedReplica(view.subscription.id, target.id).then(() => {
      if (isPhone()) setLayout('text_only');
    });
  };
  const settings = {
    dark: workspace.scheme === 'dark', history: [], showEdges: true,
    representation: workspace.graphRepresentation,
    nodeFinish: workspace.graphNodeFinish,
    autoRotate: workspace.graphAutoRotate,
    fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--font-ui').trim() || 'system-ui, sans-serif',
  };
  try {
    if (workspace.graphView === 'graph_3d') {
      cleanupGraphD4();
      selectNode3D(identity(current.id));
      renderGraph3D(container, data, onClick, settings);
    } else if (workspace.graphView === 'graph_d4') {
      cleanupGraph3D();
      renderGraphD4(container, data, onClick, settings);
    } else {
      cleanupGraph3D(); cleanupGraphD4();
      selectNode(identity(current.id));
      renderGraph(container, data, onClick, settings);
    }
  } finally {
    if (controls !== null) container.append(controls);
    if (trail !== null) container.append(trail);
  }
  } finally {
    if (turn === graphTurn) setMapBusy(false);
  }
}

let federatedEditing: AbortController | null = null;

function enableFederatedPageEditing(
  host: HTMLElement,
  view: FederatedReplicaView,
  sourcePage: FederatedReplicaView['pages'][number],
): void {
  federatedEditing?.abort();
  const controller = new AbortController();
  federatedEditing = controller;
  // El outliner se dibuja en modo de lectura para que ninguna operación pueda
  // caer por accidente en el grafo local. Después se abre únicamente el gesto
  // corriente de editar texto, redirigido a la salida federada.
  host.classList.remove('read-only');
  host.classList.add('federated-page-editable');
  host.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    if (target.closest('a, button, input, textarea, summary, details') !== null) return;
    const shown = target.closest<HTMLElement>('.body-text');
    const row = shown?.closest<HTMLElement>('.block[data-id]');
    if (shown === null || row == null) return;
    const id = row.dataset['id'] ?? '';
    const block = sourcePage.blocks.find((candidate) => candidate.id === id);
    if (block === undefined || block.revision === null || row.querySelector('textarea.editor') !== null) return;
    event.preventDefault();
    event.stopPropagation();

    const before = effectiveFederatedContent(view, block);
    const editor = document.createElement('textarea');
    editor.className = 'editor federated-inline-editor';
    editor.value = before;
    editor.rows = Math.min(24, Math.max(3, before.split('\n').length + 1));
    shown.replaceWith(editor);
    row.querySelector<HTMLElement>('.body')?.classList.add('editing');
    editor.focus();
    editor.setSelectionRange(editor.value.length, editor.value.length);

    let settled = false;
    const restore = (): void => {
      if (!editor.isConnected) return;
      editor.replaceWith(shown);
      row.querySelector<HTMLElement>('.body')?.classList.remove('editing');
    };
    const save = async (): Promise<void> => {
      if (settled) return;
      settled = true;
      const content = editor.value;
      if (content === before) { restore(); return; }
      editor.disabled = true;
      editor.classList.add('saving');
      try {
        const made = await api.proposeFederatedEdit(view.subscription.id, {
          originId: `federated-edit:${crypto.randomUUID()}`,
          block: block.id,
          revision: block.revision!,
          content,
        });
        const at = view.outbox.findIndex((item) => item.id === made.outbox.id);
        if (at === -1) view.outbox.push(made.outbox);
        else view.outbox[at] = made.outbox;
        await openFederatedReplica(view.subscription.id, sourcePage.id);
        notice(made.status === 'conflicted'
          ? 'Cambio guardado en esta VERA · conciliación pendiente con la fuente.'
          : made.status === 'queued'
            ? 'Cambio guardado en esta VERA · pendiente de conexión.'
            : `Cambio enviado a ${view.subscription.sourceName} para revisión.`);
      } catch (error) {
        settled = false;
        editor.disabled = false;
        editor.classList.remove('saving');
        editor.focus();
        notice(error instanceof Error ? error.message : 'No se pudo guardar el cambio federado.');
      }
    };
    editor.addEventListener('blur', () => void save(), { once: true });
    editor.addEventListener('keydown', (pressed) => {
      if (pressed.key === 'Escape') {
        pressed.preventDefault();
        settled = true;
        restore();
        return;
      }
      if (pressed.key === 'Enter' && (pressed.metaKey || pressed.ctrlKey)) {
        pressed.preventDefault();
        void save();
      }
    });
  }, { signal: controller.signal });
}

async function openCollectiveAdministration(push = false): Promise<void> {
  stopJournalPull();
  workspace.activePage = null;
  workspace.focusRoot = null;
  nameWindow('Personas e identidad');
  if (push && window.location.pathname !== '/personas') window.history.pushState({}, '', '/personas');
  setSpecialSurface(true);
  closeSettings();
  await renderCollectiveAdministration($('#text'));
}

async function openParticipantsAdministration(push = false): Promise<void> {
  stopJournalPull();
  workspace.activePage = null;
  workspace.focusRoot = null;
  nameWindow('Participantes');
  if (push && window.location.pathname !== '/participantes') window.history.pushState({}, '', '/participantes');
  setSpecialSurface(true);
  closeSettings();
  await renderParticipantAdministration($('#text'));
}

async function openAgentAdministration(push = false): Promise<void> {
  stopJournalPull();
  workspace.activePage = null;
  workspace.focusRoot = null;
  nameWindow('Agente de biblioteca y agentes');
  if (push && window.location.pathname !== '/agentes') window.history.pushState({}, '', '/agentes');
  setSpecialSurface(true);
  closeSettings();
  await renderAgentAdministration($('#text'));
}

async function openSharingAdministration(push = false): Promise<void> {
  stopJournalPull();
  workspace.activePage = null;
  workspace.focusRoot = null;
  nameWindow('Espacios compartidos');
  if (push && window.location.pathname !== '/compartir') window.history.pushState({}, '', '/compartir');
  setSpecialSurface(true);
  closeSettings();
  await renderSharingAdministration($('#text'));
}

async function openFilesAdministration(push = false): Promise<void> {
  stopJournalPull();
  workspace.activePage = null;
  workspace.focusRoot = null;
  nameWindow('Administración de archivos');
  if (push && window.location.pathname !== '/archivos') window.history.pushState({}, '', '/archivos');
  setSpecialSurface(true);
  closeSettings();
  await renderFilesAdministration($('#text'));
}

async function openParticipantProfile(participant: string): Promise<void> {
  stopJournalPull();
  opening += 1;
  pageDelivery?.abort();
  pageDelivery = null;
  graphDelivery?.abort();
  workspace.activePage = null;
  workspace.focusRoot = null;
  openView = null;
  replica = null;
  closeSettings();
  setSpecialSurface(true);
  const host = $('#text');
  const loading = document.createElement('p');
  loading.className = 'participant-profile-loading';
  loading.textContent = 'leyendo la identidad…';
  host.replaceChildren(loading);

  try {
    const view = await api.participantProfile(participant);
    nameWindow(participantProfileTitle(view.participant.name));
    host.replaceChildren(renderParticipantProfile(view, () => void openParticipantProfile(participant)));
  } catch (error) {
    nameWindow('Participante');
    const failure = document.createElement('p');
    failure.className = 'participant-profile-error';
    failure.textContent = error instanceof Error ? error.message : 'No se pudo leer esta identidad.';
    host.replaceChildren(failure);
  }
}

async function openHumanIdentityProfile(push = false): Promise<void> {
  stopJournalPull();
  opening += 1;
  pageDelivery?.abort();
  pageDelivery = null;
  graphDelivery?.abort();
  workspace.activePage = null;
  workspace.focusRoot = null;
  openView = null;
  replica = null;
  closeSettings();
  setSpecialSurface(true);
  if (push && window.location.pathname !== '/mi-perfil') window.history.pushState({}, '', '/mi-perfil');
  nameWindow('Mi perfil');
  const host = $('#text');
  const loading = document.createElement('p'); loading.className = 'participant-profile-loading';
  loading.textContent = 'leyendo tu identidad…'; host.replaceChildren(loading);
  try {
    host.replaceChildren(await renderHumanIdentityProfile(() => void openAgentAdministration(true)));
  } catch (error) {
    const failure = document.createElement('p'); failure.className = 'participant-profile-error';
    failure.textContent = error instanceof Error ? error.message : 'No se pudo leer tu identidad.';
    host.replaceChildren(failure);
  }
}

/** Abre la proyección del log canónico aunque una biblioteca antigua no tenga su página índice. */
async function openActivityAdministration(push = false): Promise<void> {
  stopJournalPull();
  workspace.activePage = null;
  workspace.focusRoot = null;
  openView = null;
  replica = null;
  closeSettings();
  setSpecialSurface(true);
  if (push && window.location.pathname !== '/actividad') window.history.pushState({}, '', '/actividad');
  nameWindow('Registro de actividad');
  const restore = async (changes: readonly Change[]): Promise<boolean> => {
    for (const change of changes) {
      try {
        const result = await api.submitConfirmed(change);
        if (result.status === 'rejected') { notice(`rechazado: ${result.reason}`); return false; }
      } catch {
        notice('sin conexión con el servidor'); return false;
      }
    }
    notice('página restaurada');
    return true;
  };
  const host = $('#text');
  const loading = document.createElement('p'); loading.textContent = 'leyendo el registro…';
  host.replaceChildren(loading);
  host.replaceChildren(await renderActivityPage(restore, notice));
}

/** Presenta fallos operativos sin mezclarlos con la historia canónica del corpus. */
async function openDiagnosticsAdministration(push = false): Promise<void> {
  stopJournalPull();
  opening += 1;
  pageDelivery?.abort();
  pageDelivery = null;
  graphDelivery?.abort();
  workspace.activePage = null;
  workspace.focusRoot = null;
  openView = null;
  replica = null;
  closeSettings();
  setSpecialSurface(true);
  if (push && window.location.pathname !== '/diagnostico') window.history.pushState({}, '', '/diagnostico');
  nameWindow('Registro de diagnóstico');
  const host = $('#text');
  const loading = document.createElement('p');
  loading.textContent = 'leyendo el diagnóstico…';
  host.replaceChildren(loading);
  try {
    host.replaceChildren(await renderDiagnosticsPage());
  } catch (error) {
    const failure = document.createElement('p');
    failure.className = 'participant-profile-error';
    failure.textContent = error instanceof Error ? error.message : 'No se pudo leer el diagnóstico.';
    host.replaceChildren(failure);
  }
}

/**
 * Lleva a la vista el bloque que una referencia nombra y lo señala un momento.
 *
 * El destello es lo que convierte «esta es la página» en «este es el bloque».
 * Se retira solo, porque un resalte permanente se confundiría con estado.
 */
function revealBlock(stableId: string, page: string): void {
  const text = $('#text');
  const selector = `.block[data-id="${CSS.escape(stableId)}"]`;
  let observer: MutationObserver | null = null;
  let expiry = 0;
  const land = (): boolean => {
    // Una composición anterior no puede aterrizar sobre una página posterior.
    if (workspace.activePage !== page) {
      observer?.disconnect();
      window.clearTimeout(expiry);
      return true;
    }
    const row = text.querySelector<HTMLElement>(selector);
    if (row === null) return false;
  /*
   * Deslizándose sólo si hay poco que recorrer.
   *
   * Un `behavior: smooth` de decenas de miles de píxeles Chrome no lo hace: se
   * queda donde estaba, y quien pulsó una referencia a un bloque del final de
   * una página larga no llegaba a ninguna parte. Medido con un índice de treinta
   * entradas sobre un documento de cuarenta y cinco mil píxeles de alto.
   *
   * Y por debajo de una pantalla de distancia el deslizamiento sigue diciendo
   * algo que un salto no dice: hacia dónde se fue.
   */
    const cerca = Math.abs(row.getBoundingClientRect().top) < window.innerHeight * 2;
    row.scrollIntoView({ block: 'center', ...(cerca ? { behavior: 'smooth' as const } : {}) });
    row.classList.add('landed');
    window.setTimeout(() => row.classList.remove('landed'), 2000);
    observer?.disconnect();
    window.clearTimeout(expiry);
    return true;
  };

  // Las páginas pequeñas ya están completas. Las grandes se componen por lotes
  // en cuadros sucesivos: se espera la aparición efectiva del bloque en vez de
  // confundir «terminó la petición» con «terminó de existir en pantalla».
  if (land()) return;
  observer = new MutationObserver(() => land());
  observer.observe(text, { childList: true, subtree: true });
  expiry = window.setTimeout(() => observer?.disconnect(), 10_000);
}

/** Un aviso a la vez, en texto plano: el corpus no dicta marcado. */
function notice(message: string): void {
  systemNotice(message);
}

/**
 * Pedir expresamente la versión canónica de lo que se está leyendo.
 *
 * No basta con redibujar la réplica: el gesto significa «mira otra vez en el
 * corpus». La entrega se obtiene antes de tocar el documento, así que una caída
 * de red conserva intacta la versión visible en vez de sustituirla por una copia
 * y fingir que se actualizó.
 */
async function refreshVisiblePage(): Promise<void> {
  const target = openView;
  if (target === null || workspace.activePage !== target.id) return;

  if (hasLiveWritingSurface()) throw new Error('termina la edición antes de actualizar');

  if (!isAnybody()) {
    await catchUpWithCorpus();
    await api.drain();
  }
  const canonical = await canonicalPage(target);
  // La red puede tardar: nunca hacer volver a quien ya navegó a otra página.
  if (workspace.activePage !== target.id) return;
  await openPage(canonical.id, null, {
    fromUrl: true,
    replaceRoute: true,
    delivered: canonical,
  });
}

/**
 * El índice de títulos que la sesión lleva en memoria.
 *
 * Ordenado por conectividad y no por tamaño: la página más grande del corpus es
 * una transcripción sin un solo enlace, y abrirla de entrada mostraría un mapa
 * vacío. Se vuelve a pedir cuando nace una página, o el autocompletado seguiría
 * sin conocerla el resto de la sesión.
 */
/** Ordena el índice como se usa: lo más enlazado y lo más escrito primero. */
const byWeight = (all: PageSummary[]): PageSummary[] =>
  [...all].sort((a, b) => b.linkCount - a.linkCount || b.blockCount - a.blockCount);

/** Repara el rastro local sólo contra un índice canónico recién recibido. */
function reconcileTrace(all: readonly PageSummary[]): void {
  const next = retainingPages(workspace.trace, new Set(all.map((page) => page.id)));
  if (next.length === workspace.trace.length) return;
  workspace.trace = next;
  saveTrace(next);
  // La lista fresca puede llegar después del primer dibujo cuando arrancamos
  // desde la copia local del índice.
  if (document.getElementById('map-trail') !== null) {
    drawTrail();
    void drawGraph();
  }
}

async function loadPages(): Promise<void> {
  if (!isAnybody()) void refreshFederatedPageIndex();
  /*
   * El índice de la última vez, y sin esperar a nadie.
   *
   * Son 197 KB sobre un corpus de dos mil páginas —el doble de lo que pesa una
   * página larga— y se pedían **antes de dibujar nada**, en cada arranque. De los
   * ~694 KB que hay que bajar para ver el primer bloque de una página nueva, éste
   * es el trozo más grande, y es el único que este aparato ya tiene entero.
   *
   * Lo que se pierde es que una página creada en otro aparato hace un minuto no
   * esté en la lista todavía: el autocompletado no la ofrece hasta que llegue la
   * lista de verdad, unos segundos después. Abrirla por su título sigue
   * funcionando, porque eso lo resuelve el servidor y no la lista.
   */
  const remembered = isAnybody() ? null : await held.index();
  if (remembered !== null) {
    pages = byWeight(remembered);

    /*
     * Un día que falta en un índice viejo todavía no es un día vacío.
     *
     * Éste era el hueco que hacía desaparecer la bitácora en una PWA móvil: el
     * teléfono arrancaba con un índice retenido anterior a la creación de hoy,
     * `applyRoute` dibujaba «hoy todavía no tiene nada», y la lista canónica
     * llegaba después. La promesa de abajo actualizaba `pages`, pero no volvía a
     * aplicar la ruta, así que la pantalla seguía vacía hasta cerrar y abrir la
     * aplicación. Peor aún: ya tenía la verdad en memoria mientras decía lo
     * contrario.
     *
     * Sólo en esta ambigüedad se espera la lista canónica antes de decidir. Para
     * una página que el índice ya conoce se conserva la apertura instantánea.
     * Sin red se degrada al comportamiento local: el día puede empezarse igual.
     */
    const route = parseRoute(new URL(window.location.href));
    const unknownDay = route.page !== null && /^\d{4}-\d{2}-\d{2}$/.test(route.page) &&
      !remembered.some((page) => page.title === route.page);
    if (unknownDay) {
      try {
        const fresh = await api.pages();
        pages = byWeight(fresh);
        reconcileTrace(fresh);
        if (!isAnybody()) void held.keepIndex(fresh);
      } catch {
        // Sin corpus, el índice retenido sigue siendo lo único que este aparato
        // sabe. Escribir allí conserva el comportamiento local-first.
      }
      return;
    }

    // Y detrás, la de verdad, sin que nadie la espere.
    void api
      .pages()
      .then((fresh) => {
        pages = byWeight(fresh);
        reconcileTrace(fresh);
        if (!isAnybody()) void held.keepIndex(fresh);
      })
      .catch(() => undefined);
    return;
  }

  try {
    pages = byWeight(await api.pages());
    reconcileTrace(pages);
    if (!isAnybody()) void held.keepIndex(pages);
    return;
  } catch (error) {
    /*
     * Sin servidor, la lista de la última vez.
     *
     * No es un adorno: de ella salen el autocompletado de `[[enlaces]]`, resolver
     * una dirección escrita por título y saber si una página existe antes de
     * crearla. Sin lista, abrir sin red dejaría a Vera sabiendo leer una página y
     * sin saber cómo se llama ninguna otra.
     */
    const otra = isAnybody() ? null : await held.index();
    if (otra === null) throw error;
    pages = byWeight(otra);
  }
}

async function refreshFederatedPageIndex(): Promise<void> {
  try {
    const index = await api.federationPages();
    federatedPageRoutes.clear();
    for (const page of index.pages) {
      const id = `federated:${page.subscriptionId}:${page.sourcePageId}`;
      federatedPageRoutes.set(id, {
        subscription: page.subscriptionId,
        sourcePage: page.sourcePageId,
        title: page.title,
        sourceName: page.sourceName,
        sourceInstance: page.sourceInstance,
        blockCount: page.blockCount,
      });
    }
  } catch {
    // El índice local sigue siendo utilizable si la administración federada no responde.
  }
}

/** Abrir por título es lo que hace un [[enlace]]. */
async function openTitle(title: string, gesture: NavigationGesture): Promise<void> {
  const canonical = title.trim();
  return titleOpenings.run(canonical, () => openTitleOnce(canonical, gesture));
}

async function openTitleOnce(title: string, gesture: NavigationGesture): Promise<void> {
  const found = searchablePages().find((page) => page.title.toLowerCase() === title.toLowerCase());
  if (found !== undefined) {
    await openPage(found.id, null, { gesture });
    return;
  }

  if (isReadOnly()) {
    notice(`«${title}» no forma parte de este sitio público.`);
    return;
  }

  /*
   * La página puede haber nacido ya en este aparato y seguir viajando.
   *
   * En ese intervalo todavía no figura en `/pages`. Crear de nuevo hacía que el
   * mismo dominio local contestara «ya existe» y la interfaz lo disfrazara de
   * «el corpus rechazó el cambio», aunque la primera creación acabara llegando
   * segundos después. Lo pendiente es evidencia suficiente para abrir la copia
   * local: tiene identidad estable, título y una operación durable que saldrá en
   * orden por la bandeja.
   */
  const pending = pendingPageCreation(outbox?.pending() ?? [], title);
  if (pending !== null) {
    await rememberAndOpenNewPage(pending.id, pending.title, gesture);
    return;
  }

  /*
   * Un enlace a una página que no existe la crea al pulsarlo.
   *
   * Antes se avisaba —«aún no existe, la referencia queda esperando»— y ahí
   * moría: para escribir sobre eso había que ir a crear la página por otro
   * camino, con su título escrito otra vez a mano y sin que nada la conectara
   * con el enlace que la nombró. El enlace quedaba esperando para siempre,
   * porque nadie completa a mano lo que ya había dicho al escribirlo.
   *
   * Escribir `[[algo]]` es nombrar algo que existe en la cabeza de quien
   * escribe; pulsarlo es ir a ello. No hay ambigüedad que proteger: nace vacía
   * y privada, y una página vacía no afirma nada. Que se cree al seguirla y no
   * al escribirla sí importa —el texto se corrige, y un enlace tecleado por
   * error no debe dejar rastro— pero pulsar es haber decidido.
   */
  let created;
  try {
    created = await createPage(title);
  } catch {
    notice(`no se pudo crear «${title}»: sin conexión con el servidor`);
    return;
  }

  if (created.status === 'rejected') {
    /*
     * El índice local puede ir unos segundos detrás del corpus. En ese lapso la
     * página ya existe, pero este aparato todavía cree que el enlace está
     * esperando y prueba a crearla otra vez. El rechazo no es un error de la
     * persona: se relee la autoridad, se aprende la página y se abre.
     *
     * Se relee ante cualquier rechazo, sin interpretar el texto del dominio. Si
     * la causa fue realmente otra, no habrá página homónima y entonces sí se
     * muestra una explicación localizada.
     */
    try {
      const fresh = await api.pages();
      pages = byWeight(fresh);
      reconcileTrace(fresh);
      if (!isAnybody()) await held.keepIndex(fresh);
      const existing = fresh.find((page) => page.title.toLowerCase() === title.toLowerCase());
      if (existing !== undefined) {
        await openPage(existing.id, null, { gesture });
        return;
      }
    } catch {
      // El rechazo original sigue siendo la evidencia disponible si tampoco se
      // puede releer el índice canónico.
    }
    const collision = /already carries the title/i.test(created.reason);
    notice(collision
      ? `«${title}» ya existe, pero todavía no se pudo abrir.`
      : `no se pudo crear «${title}»: ${created.reason}`);
    return;
  }

  /*
   * El índice se corrige aquí mismo, sin volver a pedirlo.
   *
   * Pedía `/pages` entero —197 KB sobre un corpus de dos mil páginas— para añadir
   * una fila que ya se conoce: el título es el que se acaba de escribir y la
   * identidad la acuñó este aparato. Era el tramo más largo de un gesto que
   * debería no tener ninguno.
   */
  await rememberAndOpenNewPage(created.subjectId, title, gesture);
}

/** Aprende y abre una página vacía sin esperar una segunda vuelta al servidor. */
async function rememberAndOpenNewPage(
  id: string,
  title: string,
  gesture: NavigationGesture,
): Promise<void> {
  pages = [
    { id, title, visibility: 'private', blockCount: 0, linkCount: 0 },
    ...pages.filter((page) => page.id !== id && page.title.toLocaleLowerCase('es') !== title.toLocaleLowerCase('es')),
  ];
  await held.keepIndex(pages);

  /*
   * Una página que acaba de nacer aquí está vacía, y eso no es una suposición:
   * es lo que este aparato acaba de hacer. Retenerla es decir la verdad, y hace
   * que `openPage` la dibuje al instante en vez de ir a preguntar por una página
   * cuyo contenido conoce entero. rule ShowRetainedPageAtOnce.
   */
  await held.keepPage(blankPage(id, title));
  await openPage(id, null, { gesture });
}

/** Una página recién nacida: su nombre, y nada más. */
function blankPage(id: string, title: string): PageView {
  const now = Date.now();
  return {
    id,
    title,
    visibility: 'private',
    createdAt: now,
    originCreatedAt: null,
    lastEditedAt: null,
    properties: [],
    domains: {},
    blocks: [],
    assets: [],
    blockRefs: [],
    folded: [],
    spokenOrigins: [],
    authorship: {},
    backlinks: [],
    references: [],
    propertyReferences: [],
    crossingsOut: [],
    crossingsIn: [],
  };
}

/*
 * El rastro ya no se dibuja en la barra: al lado de la marca era un texto que
 * repetía el título que la página ya tiene debajo. `workspace.trace` se sigue
 * llevando, porque el rastro vuelve —como nav-pills en el panel del mapa, donde
 * pertenece: el mapa es donde uno se ubica.
 */

// ---------------------------------------------------------------------------
// Grafo
// ---------------------------------------------------------------------------

/**
 * Cada dibujo del mapa lleva turno, igual que cada búsqueda.
 *
 * Pedir el grafo tarda, y en ese rato se puede pedir otro: cambiar de dimensión,
 * mover el alcance, abrir otra página. Sin turno, la respuesta que llegue última
 * dibuja, aunque sea la de la pregunta vieja.
 */
/*
 * El recorrido que está abierto, para que el mapa dibuje su hilo.
 *
 * Vive aquí y no en el workspace porque no es estado del taller que haya que
 * conservar: es lo que la página abierta resultó ser, y cambia con ella. Se pone
 * al abrir la página y se quita al abrir cualquier otra — cerrado, un recorrido
 * vuelve a ser una página como las demás, con su nodo y sus enlaces, y así es
 * como se le encuentra sin saber que existía.
 */
/*
 * La réplica de la página abierta, y la página tal como se está mirando.
 *
 * Una réplica no sobrevive a cambiar de página: sostiene un árbol, y al abrir
 * otra deja de describir lo que hay delante. Ver specs/offline-reconciliation.allium
 * y docs/plan-local-first.md.
 */
let replica: Replica | null = null;
let openView: PageView | null = null;

window.addEventListener('vera:external-editing-accepted', (event) => {
  const page = (event as CustomEvent<{ page?: string }>).detail?.page;
  if (page !== undefined && workspace.activePage === page) {
    void openPage(page, null, { replaceRoute: true });
  }
});
/**
 * Lo derivado que dejó de ser cierto: retroenlaces, referencias, cruces.
 *
 * La réplica sostiene una página y eso no alcanza para recalcular a quién nombra
 * el corpus entero. @invariant RenderingFollowsChangedMeaning: se marca cuando
 * cambió el texto —que es lo único que produce enlaces— y no cada vez que pasa
 * algo.
 */
let derivedStale = false;
let catchUpTimer: number | undefined;
/** Lo pendiente que sobrevive a cerrar. Ver outbox.ts y el paso 3 del plan. */
let outbox: Outbox | null = null;

let openTrail: ThreadSettings | null = null;

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * Lo que pasó en el corpus mientras se leía.
 *
 * Ver specs/offline-reconciliation.allium, fases 3 y 4, y behind.ts para la
 * aritmética. Aquí está lo que la aritmética no puede tener: el cursor durable, la
 * barra, y el acto de tomar.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** Lo que se sabe y no se ha tomado. Nulo mientras no se haya preguntado. */
let waiting: Behind | null = null;

/**
 * Los bloques donde ya se sabe que hay dos versiones.
 *
 * Lo pendiente sobre ellos no sale hasta que alguien decida. Es lo que impide que
 * volver la red mande lo mío por encima de lo que otra mano escribió, sin que nadie
 * haya elegido — que es la pérdida silenciosa que rule ExposeConcurrentConflict
 * viene a evitar, y que ocurría por una carrera entre el drenaje y la pregunta.
 */
let contested = new Set<string>();

/**
 * Pregunta qué ha pasado desde el cursor, y no aplica nada.
 *
 * rule PullOperationsAfterCursor. Es la única petición que se hace sola, y es
 * barata a propósito: las últimas veinte operaciones del corpus real son 3,8 KB;
 * volver a pedir una página muy escrita son 512 KB.
 * @guarantee KnowingIsCheapAndTakingIsNot.
 */
async function catchUpWithCorpus(): Promise<void> {
  if (isAnybody()) return;
  if (!navigator.onLine) return;

  const cursor = await held.cursor();
  /*
   * La primera vez no se anuncia nada.
   *
   * Sin cursor, «lo que ha pasado» es el corpus entero, y decirle a alguien que
   * acaba de instalar Vera que tiene setenta mil operaciones esperando sería cierto
   * y absurdo. Se toma la posición de ahora como punto de partida.
   */
  if (cursor === null) {
    if (corpus?.lastSequence !== undefined) await held.keepCursor(corpus.lastSequence);
    return;
  }

  let ops;
  try {
    ops = await api.ops(cursor);
  } catch {
    // Sin red no hay noticias, que no es lo mismo que no haberlas. El aviso que
    // hubiera se queda como estaba.
    return;
  }

  waiting = behind(ops, {
    mine: new Set(await held.sent()),
    requested: new Set(await held.requested()),
    openPage: workspace.activePage,
    retained: new Set(await held.retained()),
  });

  /*
   * Una lápida no es una versión alternativa de una página.
   *
   * Si la página borrada está delante y no hay una caja de escritura abierta,
   * conservarla hasta que alguien pulse «traer» la haría parecer viva. También
   * se pueden tomar sin interrupción las eliminaciones de otras páginas cuando
   * nada de lo que espera toca la página abierta: sólo invalidan copias locales.
   * Un editor abierto manda y conserva el camino explícito de conciliación.
   */
  const deletedOpen = workspace.activePage !== null &&
    waiting.deletedPages.includes(workspace.activePage);
  const canConvergeDeletion = waiting.deletedPages.length > 0 &&
    !hasLocalWorkForDeletedOpenPage() && (deletedOpen || waiting.here === 0);

  /*
   * Y se retiene lo que no puede salir todavía.
   *
   * Un bloque que este aparato tiene sin mandar y que el corpus ya cambió tiene dos
   * versiones, y mandarlo sería elegir una sin preguntar. Se calcula aquí porque es
   * donde se sabe qué llegó, y se aplica en el drenaje, que es donde saldría.
   */
  const touched = new Set(
    waiting.waiting.map((one) => one.op.subjectId).filter((id): id is string => id !== null),
  );
  contested = new Set(
    (outbox?.pending() ?? [])
      .filter((one) => one.change.kind === 'edit_block' && touched.has(one.change.block as string))
      .map((one) => (one.change as { block: string }).block),
  );

  /*
   * Si sólo volvió lo propio, el cursor avanza y no se dice nada.
   *
   * Sin esto se preguntaría por lo mismo para siempre, y cada escritura propia
   * dejaría un aviso encendido sobre algo que uno acaba de hacer.
   */
  if (waiting.waiting.length === 0) {
    // Que no haya nada que anunciar no vuelve vigente un snapshot viejo. Las
    // operaciones propias también pueden haber cambiado una página retenida.
    for (const page of waiting.staleElsewhere) await held.forgetPage(page);
    if (waiting.upTo > cursor) await held.keepCursor(waiting.upTo);
    waiting = null;
  }
  announce();
  if (waiting !== null && canConvergeDeletion) {
    await takeWaitingWork();
  }
  // Una pantalla de día aún no iniciado no tiene `activePage`, pero eso no la
  // vuelve ajena a los cambios: el sondeo periódico debe sustituirla cuando el
  // día nace en otro aparato, aunque esta pestaña nunca haya ido al fondo.
  await revalidateUnstartedDay();
  /*
   * Una respuesta pedida desde este aparato no es una irrupción de otra mano.
   * Se toma cuando no hay una superficie de escritura abierta ni una edición
   * local del mismo bloque esperando. Si existe ese desacuerdo, permanece
   * anunciado y se concilia por el camino ordinario.
   */
  if (
    waiting !== null && contested.size === 0 && waiting.waiting.length > 0 &&
    waiting.waiting.every((one) => one.expected) && !hasLiveWritingSurface()
  ) {
    await takeWaitingWork();
  }
}

/** Sustituye la representación provisional de un día cuando ya existe. */
async function revalidateUnstartedDay(): Promise<boolean> {
  if (
    workspace.activePage !== null || document.visibilityState !== 'visible' ||
    hasLiveWritingSurface()
  ) return false;
  const route = parseRoute(new URL(window.location.href));
  if (route.page === null || !/^\d{4}-\d{2}-\d{2}$/.test(route.page)) return false;
  try {
    const fresh = await api.pages();
    pages = byWeight(fresh);
    reconcileTrace(fresh);
    await held.keepIndex(fresh);
    const arrived = dayPage(route.page);
    if (arrived === undefined || document.visibilityState !== 'visible') return false;
    await openPage(arrived.id, null, { fromUrl: true, replaceRoute: true });
    return true;
  } catch {
    // Sin conexión se conserva el día escribible que ya estaba a la vista.
    return false;
  }
}

/**
 * Volver del fondo también es volver a Vera.
 *
 * En una PWA móvil la ventana no se recarga al cambiar de aplicación: puede
 * quedar suspendida horas con la página que tenía delante. Los temporizadores
 * tampoco corren de forma fiable mientras está suspendida, de modo que el
 * sondeo periódico no basta. El resultado observado era especialmente malo en
 * la bitácora: otro aparato escribía hoy y el teléfono seguía enseñando el día
 * vacío hasta matar y abrir nuevamente la aplicación.
 *
 * Primero se mira el registro, para que una edición pendiente y una edición
 * canónica concurrente puedan quedar retenidas como desacuerdo. Después se
 * drena lo local y se vuelve a pedir la página visible. Nunca se recompone
 * encima de una caja de edición activa: lo que la mano todavía está escribiendo
 * manda sobre una actualización de fondo.
 *
 * Una caja puede seguir bajo la mano aunque el sistema operativo le quite foco.
 *
 * Al volver desde otra aplicación, WebKit suele dejar `activeElement` en `body`.
 * Preguntar sólo por el foco hacía parecer terminada una edición que seguía
 * abierta y permitía que la sincronización desmontara su DOM. La existencia de
 * la superficie editable es la señal durable durante esa transición.
 */
function hasLiveWritingSurface(): boolean {
  return document.querySelector(
    '#text .body.editing textarea.editor, ' +
    '#text .block-gloss.editing textarea.gloss-editor, ' +
    '#text .inline-edit, #text .inline-boolean input, ' +
    '#text [contenteditable]:not([contenteditable="false"]):not([hidden])',
  ) !== null;
}

async function resumeVisiblePage(): Promise<void> {
  if (document.visibilityState !== 'visible' || isAnybody()) return;

  await catchUpWithCorpus();
  // Preguntar y anunciar es seguro; repintar o drenar mientras hay una caja
  // abierta no lo es. El borrador permanece exactamente donde estaba.
  if (hasLiveWritingSurface()) return;
  await api.drain();

  const page = workspace.activePage;
  if (document.visibilityState !== 'visible') return;
  if (page === null) {
    /*
     * Un día que estaba vacío no tiene `activePage`: todavía no había entidad
     * que señalar. Si nació en otro aparato mientras esta PWA dormía, salir aquí
     * conservaría para siempre el dibujo provisional aunque el corpus ya tenga
     * la página. Revalidamos únicamente esa ruta fechada y la sustituimos por la
     * bitácora canónica en cuanto exista.
     */
    await revalidateUnstartedDay();
    return;
  }
  if (hasLiveWritingSurface()) return;

  // Lo que otra mano cambió en esta página se anuncia y espera a ser tomado.
  // Reanudar la PWA no es el acto de aceptar esa actualización.
  if ((waiting?.here ?? 0) > 0) return;

  // Una página ya canónica y sin novedades no necesita ser desmontada al volver.
  if (showingKept) await openPage(page, null, { fromUrl: true, replaceRoute: true });
}

/** Enciende —o apaga— el aviso de la barra. rule AnnounceWaitingCanonicalWork. */
function announce(): void {
  const deletedOpen = workspace.activePage !== null &&
    waiting?.deletedPages.includes(workspace.activePage) === true && hasLocalWorkForDeletedOpenPage();
  if (deletedOpen) {
    announcing = {
      state: 'attention-required',
      message: 'página borrada · resolver',
      title: 'El corpus borró esta página mientras había una edición local. Decide si aceptas el borrado o restituyes el texto como una página nueva.',
    };
    markDeletedPageAwaitingDecision();
    paintSync();
    return;
  }
  clearDeletedPageMark();
  const dicho = waiting === null ? null : said(waiting);
  announcing =
    dicho === null
      ? null
      : {
          state: (waiting?.here ?? 0) > 0 ? 'waiting-here' : 'waiting',
          message: dicho.message,
          title: dicho.title,
        };
  paintSync();
}

function markDeletedPageAwaitingDecision(): void {
  const text = $('#text');
  text.classList.add('deleted-page-awaiting-decision');
  if (text.querySelector('.deleted-page-warning') !== null) return;
  const warning = document.createElement('p');
  warning.className = 'deleted-page-warning';
  warning.textContent = 'Borrada en el corpus · este aparato conserva una edición local. ';
  const resolve = document.createElement('button');
  resolve.type = 'button';
  resolve.textContent = 'Resolver';
  resolve.addEventListener('click', () => void takeWaitingWork());
  warning.append(resolve);
  (text.querySelector('.page-header') ?? text.firstElementChild)?.append(warning);
}

function clearDeletedPageMark(): void {
  const text = $('#text');
  text.classList.remove('deleted-page-awaiting-decision');
  text.querySelector('.deleted-page-warning')?.remove();
}

function localDraftsFor(page: PageView): {
  blocks: Map<string, string>;
  glosses: Map<string, string>;
} {
  const blocks = new Map<string, string>();
  const glosses = new Map<string, string>();
  for (const block of page.blocks) {
    const row = document.querySelector<HTMLElement>(`.block[data-id="${CSS.escape(block.stableId)}"]`);
    const editor = row?.querySelector<HTMLTextAreaElement>('.body.editing textarea.editor');
    const durable = recoverEditingDraft(block.stableId, block.content);
    if (editor !== null && editor !== undefined) blocks.set(block.stableId, editor.value);
    else if (durable !== null) blocks.set(block.stableId, durable.content);
    const gloss = row?.querySelector<HTMLTextAreaElement>('.block-gloss.editing textarea.gloss-editor');
    if (gloss !== null && gloss !== undefined) glosses.set(block.stableId, gloss.value);
  }
  return { blocks, glosses };
}

function localPageSnapshot(page: PageView): PageView {
  const titleField = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    '#text .page-title .inline-edit',
  );
  const pendingTitle = [...(outbox?.pending() ?? [])].reverse().find((pending) =>
    pending.change.kind === 'rename_page' && pending.change.page === page.id
  );
  const localPage = replica?.page === page.id ? replica.graph.page(page.id) : null;
  return {
    ...page,
    title: titleField?.value.trim() ||
      (pendingTitle?.change.kind === 'rename_page' ? pendingTitle.change.title : undefined) ||
      localPage?.title || page.title,
    ...(replica?.page === page.id
      ? {
          blocks: blocksOf(replica),
          blockProperties: blockPropertiesOf(replica),
          properties: pagePropertiesOf(replica),
          visibility: localPage?.visibility ?? page.visibility,
        }
      : {}),
  };
}

function pendingBelongsTo(page: PageView, pending: ReturnType<Outbox['pending']>[number]): boolean {
  return pendingTouchesDeletedPage(
    pending,
    page.id,
    new Set(page.blocks.map((block) => block.stableId)),
  );
}

function hasLocalWorkForDeletedOpenPage(): boolean {
  if (hasLiveWritingSurface()) return true;
  const page = openView;
  if (page === null || workspace.activePage !== page.id) return false;
  if ((outbox?.pending() ?? []).some((pending) => pendingBelongsTo(page, pending))) return true;
  return page.blocks.some((block) => recoverEditingDraft(block.stableId, block.content) !== null);
}

async function discardLocalWorkFor(page: PageView): Promise<void> {
  for (const pending of outbox?.pending() ?? []) {
    if (pendingBelongsTo(page, pending)) await outbox?.settle(pending.originId);
  }
  for (const block of page.blocks) forgetEditingDraft(block.stableId);
}

async function resolveDeletedPage(taking: Behind): Promise<void> {
  const source = openView;
  if (source === null || workspace.activePage !== source.id) return;
  const decision = await askDeletedPageDecision(source.title);

  if (decision === 'restore') {
    const local = localPageSnapshot(source);
    const drafts = localDraftsFor(local);
    let plan;
    try {
      plan = planRestoredPage(local, drafts.blocks, drafts.glosses);
    } catch (error) {
      notice(`No se pudo preparar la restitución: ${error instanceof Error ? error.message : 'la copia local está incompleta'}.`);
      return;
    }
    let result;
    try {
      result = await api.submitCanonicalBatch(plan.entries);
    } catch {
      notice('No se pudo restituir: se perdió la conexión. La copia local sigue intacta.');
      return;
    }
    if (result.status === 'rejected') {
      notice(`No se pudo restituir: ${result.reason}. La copia local sigue intacta.`);
      return;
    }
    await discardLocalWorkFor(source);
    await held.keepCursor(taking.upTo);
    waiting = null;
    contested = new Set();
    pages = pages.filter((page) => page.id !== source.id);
    workspace.trace = workspace.trace.filter((step) => step.page !== source.id);
    saveTrace(workspace.trace);
    await held.forgetPage(source.id);
    pages.unshift({
      id: plan.page, title: local.title, visibility: 'private',
      blockCount: local.blocks.length, linkCount: 0,
    });
    await held.keepIndex(pages);
    clearDeletedPageMark();
    await openPage(plan.page, null, { replaceRoute: true });
    notice(`«${local.title}» fue restituida como una página privada nueva; la identidad borrada permanece borrada.`);
    return;
  }

  await discardLocalWorkFor(source);
  await held.keepCursor(taking.upTo);
  waiting = null;
  contested = new Set();
  clearDeletedPageMark();
  await recoverDeletedRoute(source.id, new Error('no such page'));
}

/**
 * Trae lo que esperaba. rule TakeWaitingCanonicalWork.
 *
 * Es el único camino por el que algo del corpus entra en lo que hay en pantalla.
 * @guarantee WhatArrivesIsAnnouncedAndNotImposed.
 */
/** Si hay una toma en marcha, para que pulsar dos veces no la duplique. */
let takingNow = false;

async function takeWaitingWork(): Promise<void> {
  if (waiting === null || takingNow) return;
  const taking = waiting;
  takingNow = true;
  /*
   * Pase lo que pase, la barra vuelve a decir la verdad.
   *
   * Sin esto, cualquier salida que no fuera el éxito dejaba el botón en «trayendo…»
   * para siempre: apagado, sin color, y sin forma de saber si había pasado algo. Un
   * botón que se apaga y no vuelve es peor que no tenerlo, porque además de no
   * traer nada convence de que ya se trajo.
   */
  try {
    await bringItOver(taking);
  } finally {
    takingNow = false;
    announce();
  }
}

async function bringItOver(taking: Behind): Promise<void> {

  const openBeforeTaking = workspace.activePage;
  if (
    openBeforeTaking !== null && taking.deletedPages.includes(openBeforeTaking) &&
    hasLocalWorkForDeletedOpenPage()
  ) {
    await resolveDeletedPage(taking);
    return;
  }

  /*
   * Lo retenido de otras páginas que dejó de valer se suelta.
   *
   * Soltar no es perder —lo canónico está en el corpus— y es lo único honesto que
   * se puede hacer con una copia que se sabe vieja: la próxima visita la traerá
   * entera, una vez, en vez de enseñarla al instante y equivocada.
   */
  for (const page of taking.staleElsewhere) await held.forgetPage(page);

  const open = workspace.activePage;
  const deletedElsewhere = new Set(taking.deletedPages.filter((page) => page !== open));
  if (deletedElsewhere.size > 0) {
    pages = pages.filter((page) => !deletedElsewhere.has(page.id));
    workspace.trace = workspace.trace.filter((step) => !deletedElsewhere.has(step.page));
    saveTrace(workspace.trace);
    await held.keepIndex(pages);
  }
  if (taking.here > 0 && open !== null) {
    /*
     * Con plazo. Un `fetch` sin él no falla nunca sobre un túnel a medias: se queda.
     * Diez segundos son de sobra para la página más escrita de este corpus —0,81 s
     * en bucle local— y poco para que alguien crea que se colgó.
     */
    let canonical;
    try {
      canonical = await api.page(open, 10_000);
    } catch (error) {
      /*
       * Que ya no esté es una respuesta, y hay que tratarla como tal.
       *
       * Otra mano puede haber borrado la página que se estaba leyendo. Aquí se
       * seguía enseñando lo retenido de ella y el aviso volvía a encenderse con
       * lo mismo cada vez, sin manera de traerlo ni de quitarlo: pedirla otra
       * vez sólo podía volver a fallar. Se suelta lo que este aparato guardaba,
       * se avanza el cursor —porque lo que esperaba ya se sabe— y se dice.
       */
      const gone = error instanceof Error && /no such page/i.test(error.message);
      if (gone) {
        await held.keepCursor(taking.upTo);
        waiting = null;
        await recoverDeletedRoute(open, error);
        return;
      }
      const why = error instanceof Error && error.name === 'TimeoutError'
        ? 'el corpus tardó demasiado'
        : error instanceof Error
          ? error.message
          : 'no contestó';
      notice(`No se pudo traer lo que cambió: ${why}. Lo que esperaba sigue esperando.`);
      return;
    }

    /*
     * Dónde las dos manos dicen cosas distintas del mismo bloque.
     *
     * Sólo cuenta lo que todavía no ha llegado al corpus: si lo mío ya está
     * confirmado, lo que el corpus dice *es* lo mío y no hay nada que preguntar.
     */
    const pending = (outbox?.pending() ?? [])
      .filter((one) => one.status !== 'rejected')
      .flatMap((one) =>
        one.change.kind === 'edit_block'
          ? [{ block: one.change.block as string, content: one.change.content as string }]
          : [],
      );
    const found = disagreements(
      new Map(canonical.blocks.map((one) => [one.stableId, one.content])),
      pending,
      new Map(
        Object.entries(canonical.authorship ?? {}).map(([block, who]) => [block, who.participant]),
      ),
    );

    if (found.length > 0) {
      const decided = await askAboutDisagreements(found);
      // Dejarlo no es elegir: lo pendiente sigue pendiente y el aviso encendido.
      if (decided === null) return;
      const applied = await applyResolutions(found, decided, {
        outbox,
        submit: (change) => api.submit(change),
        notice,
      });
      if (!applied) return;
    }
  }

  await held.keepCursor(taking.upTo);
  waiting = null;
  contested = new Set();
  // Y ahora sí sale lo que estaba retenido: ya se decidió qué hacer con ello.
  await api.drain();

  // Y ahora sí se vuelve a abrir: lo que se paga una vez, cuando hubo motivo.
  if (taking.here > 0 && open !== null) {
    await openPage(open);
    return;
  }

  /*
   * Y si lo que cambió no era de esta página, se dice.
   *
   * Pulsar y que no pase nada visible es indistinguible de pulsar y que falle. Lo
   * que ocurrió es real —el cursor avanzó, lo retenido que envejeció se soltó— y no
   * tiene por qué verse en la página que se está mirando.
   */
  const cuantas = taking.staleElsewhere.length;
  notice(
    cuantas === 0
      ? 'Al día. Lo que cambió no era de esta página.'
      : cuantas === 1
        ? 'Al día. Lo que cambió era de otra página, que se traerá entera al abrirla.'
        : `Al día. Lo que cambió era de otras ${cuantas} páginas, que se traerán al abrirlas.`,
  );
}

let graphTurn = 0;
let graphDelivery: AbortController | null = null;
let graphSnapshot: {
  key: string;
  depth: number;
  data: GraphData;
} | null = null;

/** Hace visible que el mapa está pidiendo o componiendo una entrega. */
function setMapBusy(working: boolean): void {
  const eye = document.querySelector<HTMLButtonElement>('#map-panel-toggle');
  if (eye === null) return;
  eye.dataset['working'] = String(working);
  eye.setAttribute('aria-busy', String(working));
  eye.setAttribute(
    'aria-label',
    working ? 'Controles del mapa; mapa trabajando' : 'Controles del mapa',
  );
}

async function drawGraph(reach = 1, reuse = false): Promise<void> {
  if (federatedGraphContext !== null) {
    await drawFederatedReplicaGraph(federatedGraphContext.view, federatedGraphContext.current);
    return;
  }
  const graphFocus = journalMapPage ?? workspace.activePage;
  if (graphFocus === null) return;
  const container = $('#graph');
  const turn = ++graphTurn;
  graphDelivery?.abort();
  const delivery = new AbortController();
  graphDelivery = delivery;
  setMapBusy(true);

  try {
  /*
   * Confirmar un cuadro con el ojo trabajando antes de pedir y componer.
   *
   * En Desktop el servidor vive en la misma máquina y puede contestar antes de
   * que el navegador alcance a pintar el cambio de `data-working`. D4 toma
   * después el hilo principal durante su layout finito: la señal existía en el
   * DOM, pero la persona veía el mapa anterior inmóvil hasta que todo terminaba.
   * Un solo cuadro basta para que el estado de trabajo sea visible sin volver
   * asíncrono ni indeterminista el layout.
   */
  await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
  if (turn !== graphTurn) return;

  /*
   * Las páginas rectoras no necesitan el vecindario del corpus para gobernar:
   * necesitan ver la estructura que declaran. El panel sigue siendo el segundo
   * lado de Vera —texto a la izquierda, figura a la derecha—, pero su contenido
   * se deriva del mismo `/ontology` que alimenta las tablas.
   */
  const governing = governingKind(openView?.properties ?? []);
  if (governing !== null) {
    $('#vera-root').classList.add('ontology-government-open');
    try {
      const [ontology, diagram] = await Promise.all([
        api.ontology(),
        import('./ontology-governance-map.ts'),
      ]);
      if (turn !== graphTurn || governingKind(openView?.properties ?? []) !== governing) return;
      await diagram.renderOntologyGovernanceMap(
        container,
        ontology,
        governing,
        async (change) => {
          const result = await api.submit(change, 'drawn');
          if (result.status === 'rejected') {
            notice(`No se pudo cambiar la ontología: ${result.reason}`);
            return false;
          }
          const notation = document.querySelector('.governing-tables') ?? document;
          notation.dispatchEvent(new CustomEvent('vera:ontology-local-change', {
            bubbles: true,
            detail: { change },
          }));
          return true;
        },
      );
    } catch {
      if (turn !== graphTurn) return;
      container.classList.add('map-stale');
      container.innerHTML = '<p class="map-unavailable">el esquema necesita la ontología · sin conexión</p>';
    }
    return;
  }
  $('#vera-root').classList.remove('ontology-government-open');
  container.classList.remove('ontology-government-map');
  container.querySelector<HTMLElement>('#map-controls')?.removeAttribute('hidden');
  container.querySelector<HTMLElement>('#map-trail')?.removeAttribute('hidden');
  if (
    workspace.mapScope === 'published' &&
    openView?.publication?.publishedAt == null
  ) {
    workspace.mapScope = 'own_space';
    notice('Esta página no está publicada; el mapa vuelve a mostrar tu espacio.');
  }
  let data;
  const targetDepth = workspace.depth;
  const snapshotKey = [
    graphFocus,
    workspace.mapScope,
    workspace.graphView === 'graph_d4' ? 'd4' : 'spatial',
    workspace.graphJournals ? 'journals' : 'without-journals',
  ].join('\n');
  const held = reuse && graphSnapshot?.key === snapshotKey && graphSnapshot.depth >= targetDepth
    ? graphSnapshot
    : null;
  const previousFocus = graphSnapshot?.key.split('\n', 1)[0] ?? null;
  const focusChanged = previousFocus !== null && previousFocus !== graphFocus;
  // Un cambio puramente visual vuelve a usar el anillo completo que ya llegó.
  // No debe enseñar grado 1 y volver a pedir grado 2 como si el mapa fuese nuevo.
  const requestedDepth = held !== null || focusChanged
    ? targetDepth
    : Math.min(targetDepth, Math.max(1, reach));
  try {
    if (held !== null) {
      data = held.data;
    } else {
      data = await api.graph(
        graphFocus,
        requestedDepth,
        workspace.mapScope === 'published',
        workspace.graphView === 'graph_d4' ? 'd4' : 'spatial',
        delivery.signal,
      );
      data = journalsInMap(data, graphFocus, workspace.graphJournals);
      data = {
        ...data,
        resources: (data.resources ?? []).filter(
          resource => externalDestination(resource.url) !== null,
        ),
      };
      graphSnapshot = { key: snapshotKey, depth: requestedDepth, data };
    }
  } catch {
    if (delivery.signal.aborted) return;
    /*
     * El mapa es lo único que no se puede leer sin corpus, y hay que decirlo.
     *
     * Una página retenida es esa página entera; el vecindario no lo es: quién
     * enlaza a quién a dos saltos se calcula sobre el grafo completo, y este
     * aparato no lo tiene. Retenerlo no es opción —sería replicar el corpus, que
     * es justo lo que retener por lectura evita.
     *
     * Antes esto se rompía sin más: la promesa se rechazaba, nadie la recogía y
     * el mapa se quedaba con el vecindario de la página anterior sin decirlo —un
     * grafo verdadero, de otra cosa. Ahora se queda igual pero atenuado y con la
     * razón escrita, que es lo que lo separa de una mentira: sigue sirviendo para
     * orientarse y ya no se lee como el vecindario de lo que está abierto.
     * @invariant SilenceNeverPretendsToBeSuccess.
     */
    if (turn !== graphTurn) return;
    container.classList.add('map-stale');
    container.querySelector('.map-unavailable')?.remove();
    const said = document.createElement('p');
    said.className = 'map-unavailable';
    said.textContent = 'el mapa necesita el corpus · sin conexión';
    container.append(said);
    return;
  }
  container.classList.remove('map-stale');
  container.querySelector('.map-unavailable')?.remove();
  // Mientras se pedía éste, alguien pidió otro: el que manda es el último.
  if (turn !== graphTurn) return;

  /*
   * D4 necesita la ontología para ofrecer los tipos de relación, pero pedirla
   * puede esperar red. El ojo y el rastro todavía deben seguir disponibles
   * durante esa espera: apartarlos antes deja al mapa sin salida y permite que
   * un segundo dibujo intente retirar controles que ya no están en el DOM.
   */
  const canAuthorRelations = !isReadOnly();
  const relationTypes = workspace.graphView === 'graph_d4' && canAuthorRelations
    ? await api.ontology()
      .then((ontology) => ontology.relations
        .filter((one) => one.status?.trim().toLowerCase() !== 'obsoleta')
        .map((one) => one.name))
      .catch(() => [] as string[])
    : [];
  // La vista o la página pueden haber cambiado mientras llegaba la ontología.
  if (turn !== graphTurn) return;

  /*
   * El ojo y el rastro se apartan aquí, y no antes de pedir el grafo.
   *
   * Viven dentro del mapa y el renderizador vacía su contenedor, así que hay que
   * sacarlos y devolverlos. Lo que importa es dónde: mientras se apartaban antes
   * de la espera, un segundo dibujo que empezara durante esa espera no los
   * encontraba en el DOM —`$` devolvía null y `null.remove()` cortaba el dibujo
   * a la mitad—. Se quedaban fuera para siempre: el mapa en blanco y sin
   * controles con que salir de ahí. Bastaba pulsar 2D y 3D seguido.
   *
   * De aquí al `append` del final no hay ninguna espera, así que nadie puede
   * colarse entre sacarlos y devolverlos. El turno de más arriba se encarga de
   * que sólo el último dibujo llegue hasta aquí.
   */
  const controls = $('#map-controls');
  const trail = $('#map-trail');
  controls.remove();
  trail.remove();

  // La página que se está leyendo es el nodo señalado: las dos vistas hablan de
  // lo mismo y deben decirlo a la vez.
  selectNode(graphFocus);
  selectNode3D(graphFocus);

  const onClick = (id: string): void => {
    // @invariant GraphNodeOpensTextPage: en un teléfono, tocar un nodo abre su
    // página y cambia a la vista de texto.
    void openPage(id, null, { gesture: 'pressed_on_the_map' }).then(() => {
      if (isPhone()) setLayout('text_only');
    });
  };

  const settings = {
    dark: workspace.scheme === 'dark',
    // El mapa colorea por dónde se ha pasado, y para eso le basta la lista de
    // páginas. El rastro guarda llegadas —con su gesto y de dónde se venía—,
    // que es más de lo que el mapa necesita y menos de lo que sabría usar.
    history: pagesOf(workspace.trace),
    showEdges: true,
    representation: workspace.graphRepresentation,
    autoRotate: workspace.graphAutoRotate,
    openExternalResource: (url: string) => {
      const destination = externalDestination(url);
      if (destination !== null) openExternalLink(destination);
    },
    preserveDirection: requestedDepth > 1,
    // @guarantee GraphNodesAreTheirNames. En 2D los nombres no se traslapan:
    // dos nombres uno encima de otro no son ninguno de los dos.
    // Si lo abierto es un recorrido, su hilo. Ver ThreadSettings en render.ts.
    // El foco que nace del scroll orienta el mapa, pero no convierte un tramo
    // anterior en la página abierta ni le presta el recorrido de la cabecera.
    thread: graphFocus === workspace.activePage ? openTrail : null,
    fontFamily:
      getComputedStyle(document.documentElement).getPropertyValue('--font-ui').trim() ||
      'system-ui, sans-serif',
  };

  /*
   * Los controles del mapa vuelven pase lo que pase con el dibujo.
   *
   * Estaban fuera del `try` y se sacan del panel antes de dibujar: si dibujar
   * fallaba, no se volvían a poner, y el mapa quedaba en blanco *y sin el ojo*,
   * o sea sin manera de volver a 2D ni de cambiar el alcance. Un fallo al pintar
   * dejaba la aplicación sin la salida de ese fallo, que es la peor forma de
   * romperse: la que se lleva por delante el remedio.
   */
  try {
    if (data.nodes.length === 0) {
      cleanupGraph3D();
      cleanupGraphD4();
      container.innerHTML = '<p class="map-aviso">Los diarios están apagados.</p>';
    } else if (workspace.graphView === 'graph_3d') {
      cleanupGraphD4();
      renderGraph3D(container, data, onClick, settings);
    } else if (workspace.graphView === 'graph_d4') {
      cleanupGraph3D();
      renderGraphD4(container, data, onClick, {
        ...settings,
        ...(canAuthorRelations ? { relations: {
          types: relationTypes,
          editBlock: async (block: string, content: string): Promise<boolean> => {
            // Los bloques de una relación no viven en el outline de la página
            // abierta. La réplica local los rechazaría como inexistentes antes
            // de que el cambio alcanzara el corpus canónico.
            const result = await api.submitCanonical({ kind: 'edit_block', block, content });
            if (result.status === 'rejected') notice(`No se pudo editar la relación: ${result.reason}`);
            return result.status !== 'rejected';
          },
          createBlock: async (
            crossing: string,
            page: string,
            parent: string | null,
            position: number,
            content = '',
          ): Promise<boolean> => {
            const result = await api.submitCanonical({
              kind: 'create_block', page, crossing, parent, position, content,
            });
            if (result.status === 'rejected') {
              notice(`No se pudo añadir el bloque: ${result.reason}`);
              return false;
            }
            await drawGraph();
            return true;
          },
          createRelation: async (fromPage: string, toPage: string, content: string, term?: string): Promise<string | null> => {
            const result = await api.submitCanonical({
              kind: 'create_crossing', fromPage, toPage, content, term,
            });
            if (result.status === 'rejected') {
              notice(`No se pudo crear la relación: ${result.reason}`);
              return null;
            }
            return result.subjectId;
          },
          setType: async (crossing: string, content: string, term?: string): Promise<boolean> => {
            const result = await api.submitCanonical({ kind: 'edit_crossing', crossing, content, term });
            if (result.status === 'rejected') notice(`No se pudo cambiar el tipo: ${result.reason}`);
            return result.status !== 'rejected';
          },
          refresh: drawGraph,
        } } : {}),
      });
    } else {
      cleanupGraph3D();
      cleanupGraphD4();
      renderGraph(container, data, onClick, settings);
    }
  } finally {
    container.append(controls, trail);
    drawTrail();
  }

  /*
   * El mapa llega por anillos. El que ya llegó queda pintado e interactivo;
   * sólo entonces se pide el salto siguiente. `requestAnimationFrame` fuerza
   * esa pintura antes de iniciar el trabajo que puede volver a ocupar el hilo.
   * La entrega presente permanece intacta durante la espera y cualquier
   * navegación aborta la siguiente mediante `graphTurn`.
   */
  if (requestedDepth < targetDepth && turn === graphTurn) {
    window.requestAnimationFrame(() => {
      if (turn === graphTurn) void drawGraph(requestedDepth + 1);
    });
  }
  } finally {
    // Una entrega abortada no apaga la señal de la que la reemplazó.
    if (turn === graphTurn) setMapBusy(false);
  }
}

/**
 * Por dónde se ha pasado, acumulándose.
 *
 * Vive en el mapa y no en la barra porque el mapa es la superficie de saber
 * dónde está uno: el rastro es una respuesta a esa misma pregunta.
 * @guarantee TheTraceIsWhereOneIsLocated.
 */
function drawTrail(): void {
  const trail = $('#map-trail');
  trail.innerHTML = '';
  const current = journalMapPage ?? workspace.activePage;
  let draggedFrom: number | null = null;
  let dropTarget: { index: number; side: 'before' | 'after' } | null = null;

  const clearDropMark = (): void => {
    for (const marked of trail.querySelectorAll('.drop-before, .drop-after')) {
      marked.classList.remove('drop-before', 'drop-after');
    }
    dropTarget = null;
  };

  const markDrop = (target: HTMLElement, event: { clientX: number }): void => {
    clearDropMark();
    const index = Number(target.dataset['traceIndex']);
    if (!Number.isInteger(index)) return;
    const box = target.getBoundingClientRect();
    const side = event.clientX < box.left + box.width / 2 ? 'before' : 'after';
    target.classList.add(side === 'before' ? 'drop-before' : 'drop-after');
    dropTarget = { index, side };
  };

  const reorder = (from: number, target: number, side: 'before' | 'after', focusAt?: number): void => {
    workspace.trace = movedBeside(workspace.trace, from, target, side);
    saveTrace(workspace.trace);
    drawTrail();
    if (focusAt !== undefined) {
      requestAnimationFrame(() => trail.querySelector<HTMLButtonElement>(
        `.trail-step[data-trace-index="${focusAt}"] .trail-pill`,
      )?.focus());
    }
  };

  for (const [index, step] of workspace.trace.entries()) {
    const id = step.page;
    const page = pages.find((candidate) => candidate.id === id);
    const item = document.createElement('span');
    item.className = 'trail-step';
    item.dataset['traceIndex'] = String(index);

    let touchDrag: { pointer: number; x: number; y: number; moved: boolean } | null = null;
    let suppressOpen = false;
    item.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' || (event.target as Element).closest('.trail-remove') !== null) return;
      touchDrag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
      item.setPointerCapture(event.pointerId);
    });
    item.addEventListener('pointermove', (event) => {
      if (touchDrag?.pointer !== event.pointerId) return;
      if (!touchDrag.moved && Math.hypot(event.clientX - touchDrag.x, event.clientY - touchDrag.y) <= 4) return;
      touchDrag.moved = true;
      item.classList.add('moving');
      const hit = document.elementFromPoint(event.clientX, event.clientY);
      const under = hit instanceof Element ? hit.closest<HTMLElement>('.trail-step') : null;
      if (under !== null) markDrop(under, event);
      else clearDropMark();
    });
    item.addEventListener('pointerup', (event) => {
      if (touchDrag?.pointer !== event.pointerId) return;
      item.releasePointerCapture(event.pointerId);
      const moved = touchDrag.moved;
      touchDrag = null;
      item.classList.remove('moving');
      const destination = dropTarget;
      clearDropMark();
      suppressOpen = moved;
      if (moved && destination !== null) reorder(index, destination.index, destination.side);
    });
    item.addEventListener('pointercancel', () => {
      touchDrag = null;
      item.classList.remove('moving');
      clearDropMark();
    });

    item.draggable = true;
    item.addEventListener('dragstart', (event) => {
      draggedFrom = index;
      event.dataTransfer?.setData('text/plain', String(index));
      item.classList.add('moving');
    });
    item.addEventListener('dragend', () => {
      draggedFrom = null;
      item.classList.remove('moving');
      clearDropMark();
    });
    item.addEventListener('dragover', (event) => {
      event.preventDefault();
      markDrop(item, event);
      if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'move';
    });
    item.addEventListener('dragleave', (event) => {
      if (!(event.relatedTarget instanceof Node) || !item.contains(event.relatedTarget)) clearDropMark();
    });
    item.addEventListener('drop', (event) => {
      event.preventDefault();
      const from = draggedFrom ?? Number(event.dataTransfer?.getData('text/plain'));
      const destination = dropTarget;
      clearDropMark();
      if (Number.isInteger(from) && destination !== null) {
        reorder(from, destination.index, destination.side);
      }
    });

    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = id === current ? 'trail-pill here' : 'trail-pill';
    pill.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight');
    const label = document.createElement('span');
    label.className = 'trail-label';
    label.textContent = page?.title ?? id;
    pill.append(label);
    pill.addEventListener('click', (event) => {
      if (suppressOpen) {
        suppressOpen = false;
        event.preventDefault();
        return;
      }
      void openPage(id);
    });
    pill.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const target = event.key === 'ArrowLeft' ? index - 1 : index + 1;
      if (target < 0 || target >= workspace.trace.length) return;
      reorder(index, target, event.key === 'ArrowLeft' ? 'before' : 'after', target);
    });
    /*
     * Y desde cualquier parada, sembrar con el tramo que va de ahí hasta aquí.
     *
     * Con el botón secundario y no con uno propio: el rastro es para volver, y
     * un botón por paso al lado de cada nombre convertiría la fila en una
     * botonera. Quien quiera llevarlo a una mesa pulsa donde quiere empezar.
     */
    pill.title = `volver a ${page?.title ?? id} · con el botón derecho, abrir una mesa desde aquí`;
    pill.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      void promoteTrace(index);
    });

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'trail-remove';
    remove.innerHTML = icon('x');
    remove.title = `quitar ${page?.title ?? id} del rastro`;
    remove.setAttribute('aria-label', `quitar ${page?.title ?? id} del rastro`);
    remove.addEventListener('click', () => {
      workspace.trace = dropped(workspace.trace, index);
      saveTrace(workspace.trace);
      drawTrail();
    });

    item.append(pill, remove);
    trail.append(item);
  }

  /*
   * Llevar lo andado a una mesa de trabajo.
   *
   * Uno solo y al final de la fila: el gesto corriente sobre el rastro es
   * volver, y promover es el que se hace de vez en cuando. Guarda el rastro
   * entero; para empezar más tarde se pulsa con el botón derecho en la parada
   * por donde se quiere empezar.
   */
  if (workspace.trace.length > 0) {
    const booklet = document.createElement('button');
    booklet.type = 'button';
    booklet.className = 'trail-booklet';
    booklet.innerHTML = icon('book-down');
    booklet.title = 'exportar lo andado como un solo PDF en formato librillo';
    booklet.setAttribute('aria-label', 'exportar el rastro como librillo PDF');
    booklet.addEventListener('click', () => void exportTraceBooklet());
    trail.append(booklet);

    if (workspace.trace.length >= 2) {
      const keep = document.createElement('button');
      keep.type = 'button';
      keep.className = 'trail-keep';
      // El icono y no la palabra: la fila del rastro son nombres de páginas, y
      // un botón con texto ahí dentro compite con ellos por lo mismo que uno
      // viene a leer. Lo que dice la palabra va en el título, donde no estorba.
      keep.innerHTML = icon('feather');
      keep.title = 'abrir una mesa de trabajo con todo lo andado';
      keep.setAttribute('aria-label', 'crear una composición desde el rastro');
      keep.addEventListener('click', () => void promoteTrace(null));
      trail.append(keep);
    }

    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'trail-clear';
    clear.innerHTML = icon('circle-x');
    clear.title = 'limpiar rastro';
    clear.setAttribute('aria-label', 'limpiar rastro');
    clear.addEventListener('click', async () => {
      if (!await veraConfirm('¿Limpiar todo el rastro de este dispositivo?', true)) return;
      workspace.trace = [];
      clearTrace();
      drawTrail();
      void drawGraph();
    });
    trail.append(clear);
  }
}

/** Descarga las paradas del breadcrumb, en su orden visible, como un documento. */
async function exportTraceBooklet(): Promise<void> {
  // El botón debe seguir siendo útil aunque se pulse antes de que la
  // reconciliación asíncrona del índice haya limpiado una parada huérfana.
  const known = new Set(pages.map((page) => page.id));
  const ids = workspace.trace.map((step) => step.page).filter((id) => known.has(id));
  if (ids.length === 0) return;
  const query = new URLSearchParams();
  for (const id of ids) query.append('page', id);
  query.set('title', 'Recorrido de Vera');
  /*
   * Safari móvil —y especialmente una PWA instalada— puede descartar una
   * descarga iniciada después de un `await`, y también una pestaña nueva
   * abierta por una aplicación autónoma. Navegar la ventana actual no depende
   * de ninguno de esos dos mecanismos. El servidor marca esta respuesta como
   * `inline` para que Quick Look la presente; «Atrás» devuelve a Vera y el
   * rastro sigue ahí. Escritorio conserva la descarga con blob.
   */
  const iosWebKit = /iP(?:ad|hone|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (iosWebKit) {
    query.set('inline', '1');
    globalThis.location.assign(`/booklet/pdf?${query.toString()}`);
    return;
  }

  const endpoint = `/booklet/pdf?${query.toString()}`;
  notice('componiendo el librillo…');
  try {
    const answer = await fetch(endpoint);
    if (!answer.ok) {
      const said = await answer.json().catch(() => ({})) as { error?: string };
      notice(said.error ?? 'no se pudo componer el librillo');
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await answer.blob());
    link.download = 'Recorrido de Vera.pdf';
    document.body.append(link);
    link.click();
    setTimeout(() => {
      URL.revokeObjectURL(link.href);
      link.remove();
    }, 60_000);
    notice('librillo descargado');
  } catch {
    notice('no se pudo componer el librillo');
  }
}

/**
 * Siembra un argumento inmaduro, desde una parada o desde el principio.
 *
 * Sembrar un tramo no vacía el rastro ni lo marca: se sigue andando y se sigue
 * acumulando, y el mismo tramo puede alimentar dos argumentos distintos.
 * @invariant TheTraceItselfIsNotConsumed.
 */
async function promoteTrace(from: number | null): Promise<void> {
  const ontology = await api.ontology();
  const template = ontology.objects.find((one) => one.composition?.ordered === true);
  if (template === undefined) {
    notice('La biblioteca no declara una composición ordenada en Gobierno.');
    return;
  }
  const walkedTrace = workspace.trace.slice(from === null ? 0 : Math.max(0, from));
  const sourcePages = await Promise.all(
    [...new Set(walkedTrace.slice(0, -1).map((step) => step.page))]
      .map((id) => api.page(id)),
  );
  const relations = new Map<string, { id: string; revision: string; content: string }>();
  for (const source of sourcePages) {
    for (const crossing of source.crossingsOut) {
      if (crossing.toPage === null || crossing.revision === null) continue;
      relations.set(`${source.id}->${crossing.toPage}`, {
        id: crossing.stableId,
        revision: crossing.revision,
        content: crossing.said,
      });
    }
  }
  const trace = fillTraceCrossings(
    walkedTrace,
    (source, target) => relations.get(`${source}->${target}`) ?? null,
  );
  if (trace.length === 0) {
    notice('No hay nada andado que guardar.');
    return;
  }

  const titleOf = (id: string): string =>
    pages.find((one) => one.id === id)?.title ?? id;
  const title = provisionalTitle(new Date(), (name) =>
    pages.some((one) => one.title.trim().toLowerCase() === name.trim().toLowerCase()),
  );

  const seed = seedArgument(trace, { title, kind: template.name });
  const page = mint('page');
  const entries: {
    change: Parameters<typeof api.submitCanonicalBatch>[0][number]['change'];
    channel?: 'typed_text' | 'walked';
  }[] = [
    {
      change: {
        kind: 'create_page',
        stableId: page,
        title: seed.page.title,
        visibility: seed.page.visibility,
      },
    },
    ...seed.properties(page).map((change) => ({ change })),
  ];
  let position = 0;
  for (const one of blocksFor(trace, titleOf)) {
    position += 1;
    const block = mint('block');
    entries.push({
      change: {
        kind: 'create_block',
        stableId: block,
        page,
        parent: null,
        position,
        content: one.content,
      },
    });
    if (one.testimony !== null) {
      entries.push({
        change: {
          kind: 'set_property',
          block,
          propertyKey: TESTIMONY_KEY,
          propertyValue: one.testimony,
        },
        channel: 'walked',
      });
      if (one.crossing != null) {
        for (const [propertyKey, propertyValue] of [
          ['conectiva', one.crossing.id],
          ['revisión de conectiva', one.crossing.revision],
        ] as const) {
          entries.push({
            change: { kind: 'set_property', block, propertyKey, propertyValue },
            channel: 'walked',
          });
        }
      }
    }
  }

  let born;
  try {
    born = await api.submitCanonicalBatch(entries);
  } catch {
    notice('No se pudo crear la preparación: sin conexión con el servidor.');
    return;
  }
  if (born.status === 'rejected') {
    notice(`No se pudo crear la preparación: ${born.reason}.`);
    return;
  }

  await loadPages();
  await openPage(page, null, { gesture: 'opened_directly' });
  notice('Mesa de trabajo creada. La fase queda abierta para que tú la declares.');
}

async function refreshGraph(reuse = false): Promise<void> {
  if (workspace.layout !== 'text_only') await drawGraph(1, reuse);
}

// ---------------------------------------------------------------------------
// Búsqueda
// ---------------------------------------------------------------------------

let searchTimer: number | undefined;
/** Cada búsqueda lleva turno: una respuesta lenta no pisa a una más reciente. */
let searchTurn = 0;

/**
 * La búsqueda comprometida: una superficie y una dirección, no un menú grande.
 *
 * El menú ayuda mientras se escribe. Esta página contesta lo que se preguntó,
 * conserva la consulta al recargar y enseña también la ausencia de resultados.
 */
async function openSearchResults(text: string, push = true): Promise<void> {
  const query = text.trim();
  if (query === '') return;

  stopJournalPull();
  opening += 1;
  pageDelivery?.abort();
  pageDelivery = null;
  graphDelivery?.abort();
  workspace.activePage = null;
  workspace.focusRoot = null;
  openView = null;
  replica = null;
  closeSettings();
  setSpecialSurface(true);
  nameWindow(`Buscar: ${query}`);

  const url = searchRoute(query);
  if (push && window.location.pathname + window.location.search !== url) {
    window.history.pushState({}, '', url);
  }

  const barInput = $<HTMLInputElement>('#search');
  // La consulta ya vive en la página y en su URL. Conservarla además en el
  // campo transitorio mantiene `#bar.searching` abierto en móvil y tapa Atrás,
  // inicio, voz y vistas después de terminada la búsqueda.
  barInput.value = '';
  $('#bar').classList.remove('searching');
  const menu = $('#results');
  menu.innerHTML = '';
  menu.hidden = true;

  const host = $('#text');
  host.innerHTML = '';
  const header = document.createElement('header');
  header.className = 'search-page-header';
  const title = document.createElement('h1');
  title.textContent = 'Resultados de búsqueda';
  const form = document.createElement('form');
  form.className = 'search-page-form';
  const field = document.createElement('input');
  field.type = 'search';
  field.value = query;
  field.setAttribute('aria-label', 'Buscar en Vera');
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.textContent = 'Buscar';
  form.append(field, submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void openSearchResults(field.value);
  });
  header.append(title, form);
  host.append(header);

  const status = document.createElement('p');
  status.className = 'search-page-status';
  status.textContent = `Buscando “${query}”…`;
  status.setAttribute('aria-live', 'polite');
  host.append(status);
  const counting = countInto(status, `Buscando “${query}”…`, 'search:corpus');

  let hits: Hit[];
  try {
    hits = await api.searchPages(query);
  } catch {
    counting.close('failed');
    status.textContent = `No se pudo completar la búsqueda de “${query}”.`;
    return;
  }
  counting.close();
  // Otra búsqueda pudo reemplazar ésta mientras llegaba la red.
  if (new URL(window.location.href).searchParams.get('q')?.trim() !== query) return;

  const found = pageSearchResults(query, searchablePages(), hits);
  status.textContent = found.length === 0
    ? `No hay resultados para “${query}”.`
    : `${found.length} ${found.length === 1 ? 'página' : 'páginas'} para “${query}”.`;
  if (found.length === 0) return;

  const list = document.createElement('ol');
  list.className = 'search-page-results';
  for (const result of found) {
    const item = document.createElement('li');
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'search-page-result';
    const heading = document.createElement('strong');
    heading.textContent = result.page.title;
    const evidence = document.createElement('span');
    evidence.className = 'search-page-excerpt';
    const count = result.matches === 1 ? '1 coincidencia interna' : `${result.matches} coincidencias internas`;
    const federated = federatedPageRoutes.get(result.page.id);
    evidence.innerHTML = renderMarkdown(federated !== undefined
      ? `Réplica de ${federated.sourceName} · ${federated.sourceInstance}`
      : result.excerpt === null ? count : `${result.excerpt} · ${count}`);
    link.append(heading, evidence);
    link.addEventListener('click', () => {
      barInput.value = '';
      void openPage(result.page.id, null, { gesture: 'searched', title: result.page.title });
    });
    item.append(link);
    list.append(item);
  }
  host.append(list);
}

function wireSearch(): void {
  const input = $<HTMLInputElement>('#search');
  const results = $('#results');
  const wrap = $('#search-wrap');

  const close = (): void => {
    results.innerHTML = '';
    results.hidden = true;
  };

  /*
   * Dónde empieza la lista, medido y no supuesto.
   *
   * En un teléfono la lista va `fixed` —tiene que salirse de la barra, que
   * recorta— y entonces su sitio no lo puede saber la hoja de estilo: la barra
   * crece con lo que lleve dentro y con el hueco que reserva el aparato arriba.
   * Se mide el campo, que es lo que la lista continúa.
   */
  const place = (): void => {
    const under = Math.round(input.getBoundingClientRect().bottom) + 4;
    results.style.setProperty('--results-top', `${under}px`);
  };

  /*
   * Lo señalado ahora mismo, para poder abrirlo con Enter.
   *
   * Sin esto, en un teléfono hay que apuntar con el dedo a un renglón de una
   * lista que acaba de aparecer, y en un teclado no hay forma de llegar al
   * primer resultado sin soltar las manos.
   */
  const pick = (delta: number): void => {
    const items = [...results.querySelectorAll<HTMLElement>('.hit')];
    if (items.length === 0) return;
    const at = items.findIndex((one) => one.classList.contains('picked'));
    const next = at === -1 ? (delta > 0 ? 0 : items.length - 1) : (at + delta + items.length) % items.length;
    items.forEach((one) => one.classList.remove('picked'));
    items[next]?.classList.add('picked');
    items[next]?.scrollIntoView({ block: 'nearest' });
  };

  const row = (className: string): HTMLDivElement => {
    const item = document.createElement('div');
    item.className = className;
    item.tabIndex = 0;
    item.setAttribute('role', 'button');
    return item;
  };

  /*
   * Una sugerencia por página, aunque el asunto aparezca en muchos bloques.
   *
   * Los títulos se pueden responder inmediatamente con el índice retenido. Al
   * llegar la búsqueda completa, la misma lista suma la evidencia interior y
   * vuelve a ordenarse: repetir un asunto vuelve más pertinente a la página, no
   * más larga a la lista.
   */
  const suggest = (text: string, hits: readonly Hit[] = []): void => {
    const suggestions = pageSearchResults(text, searchablePages(), hits).slice(0, 24);
    results.innerHTML = '';
    for (const suggestion of suggestions) {
      const page = suggestion.page;
      const item = row('hit hit-title');
      const where = document.createElement('span');
      where.className = 'hit-page';
      where.textContent = page.title;
      const what = document.createElement('span');
      what.className = 'hit-excerpt';
      const count = suggestion.matches === 1 ? '1 coincidencia' : `${suggestion.matches} coincidencias`;
      const excerpt =
        suggestion.excerpt === null
          ? federatedPageRoutes.has(page.id)
            ? `réplica de ${federatedPageRoutes.get(page.id)?.sourceName ?? 'otra VERA'}`
            : isDay(page.title)
            ? 'un día de la bitácora'
            : 'página'
          : `${suggestion.excerpt} · ${count}`;
      what.innerHTML = renderMarkdown(excerpt);
      what.addEventListener('click', (event) => {
        const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a.wiki[data-page]');
        if (link === null) return;
        event.preventDefault();
        event.stopPropagation();
        close();
        void openPage(link.dataset['page'] ?? '', null, { gesture: 'searched' });
      });
      item.append(where, what);
      const open = (): void => {
        close();
        /*
         * El acuse: lo elegido se queda escrito hasta que la página llega.
         *
         * Vaciaba el campo y cerraba la lista, así que entre el clic y la página
         * no quedaba en pantalla ni una señal de que el clic hubiera entrado.
         * Dejar puesto el título cuesta nada y contesta la primera pregunta —¿me
         * ha oído?— sin prometer nada sobre la segunda —¿cuánto falta?—.
         */
        input.value = page.title;
        void openPage(page.id, null, { gesture: 'searched', title: page.title }).then(() => {
          if (input.value === page.title) input.value = '';
        });
      };
      item.addEventListener('click', (event) => {
        // Un enlace Markdown dentro del extracto conserva su propio destino.
        // El resto del renglón abre la página que produjo el resultado.
        if ((event.target as HTMLElement).closest('a') !== null) return;
        open();
      });
      item.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        open();
      });
      results.append(item);
    }
    if (suggestions.length === 0) return;
    place();
    results.hidden = false;
  };

  input.addEventListener('input', () => {
    const text = input.value.trim();
    if (text === '') {
      window.clearTimeout(searchTimer);
      close();
      return;
    }

    // Los títulos, ya: no esperan a nada. Cuando llegue el contenido se funde
    // con ellos y la lista se reordena por página.
    suggest(text);

    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(async () => {
      const turn = ++searchTurn;
      let hits;
      try {
        // Dos letras todavía se resuelven inmediatamente contra los títulos
        // retenidos. El índice trigram empieza a aportar evidencia interior
        // desde tres caracteres, sin barrer el corpus por cada tecla.
        if (text.length < 3) return;
        hits = await api.searchPages(text);
      } catch {
        return;
      }
      if (turn !== searchTurn || input.value.trim() !== text) return;

      const complete = pageSearchResults(text, searchablePages(), hits);
      if (complete.length === 0) {
        // Mientras se escribe, una consulta todavía incompleta no es una
        // decisión. Cambiar aquí a la página de resultados vaciaba este campo
        // y le quitaba el foco —en un teléfono parecía que la última letra
        // había borrado la búsqueda entera—. Enter sigue siendo el gesto que
        // compromete la consulta, incluso cuando no tiene coincidencias.
        close();
        return;
      }
      suggest(text, hits);
    }, 120);
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      input.value = '';
      close();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      pick(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const chosen = results.querySelector<HTMLElement>('.hit.picked');
      if (chosen !== null) {
        chosen.click();
        return;
      }
      close();
      void openSearchResults(input.value);
    }
  });

  document.addEventListener('pointerdown', (event) => {
    // El campo y su lista son dos elementos, no uno: la lista cuelga de la barra
    // para poder ocupar su ancho. Preguntar sólo por el campo dejaba «fuera» a
    // los propios resultados, y pulsar uno los borraba antes de que el clic
    // llegara a abrir la página.
    const target = event.target as Node;
    if (!wrap.contains(target) && !results.contains(target)) close();
  });

  document.addEventListener('keydown', (event) => {
    if (!is('find-page', event) || workspace.activePage === null) return;
    if (!openPageFind(workspace.activePage)) return;
    event.preventDefault();
  });

  const desktopPageSearch = (window as typeof window & {
    veraPageSearch?: { onOpen: (listener: () => void) => void };
  }).veraPageSearch;
  desktopPageSearch?.onOpen(() => {
    if (workspace.activePage !== null) openPageFind(workspace.activePage);
  });
}

// ---------------------------------------------------------------------------
// Tema
// ---------------------------------------------------------------------------

function wireTheme(): void {
  applyTokens(tokens, workspace.scheme);

  // La marca y el micrófono no cambian nunca, así que se dibujan una vez.
  $('#brand').innerHTML = brandMark();
  $('#insert-voice').innerHTML = icon('mic');
  const drawVoiceControl = (): void => {
    const button = $<HTMLButtonElement>('#insert-voice');
    button.hidden = isAnybody() || !voiceControl.enabled;
    document.documentElement.dataset['textToSpeech'] = String(voiceControl.enabled && voiceControl.textToSpeech);
    const label = voiceControl.speechToText
      ? t('shell.recordAudioToTranscribe')
      : t('shell.recordAudio');
    button.title = label;
    button.setAttribute('aria-label', label);
  };
  document.addEventListener('vera:voice-configuration', (event) => {
    const detail = (event as CustomEvent<{
      enabled?: unknown; speechToText?: unknown; textToSpeech?: unknown;
    }>).detail;
    voiceControl = {
      enabled: detail?.enabled === true,
      speechToText: detail?.speechToText === true,
      textToSpeech: detail?.textToSpeech === true,
    };
    drawVoiceControl();
  });
  void api.voiceConfiguration().then((state) => {
    voiceControl = {
      enabled: state.switches.enabled,
      speechToText: state.speechToText.effective,
      textToSpeech: state.textToSpeech.effective,
    };
    drawVoiceControl();
  }).catch(() => drawVoiceControl());
  $('#search-open').innerHTML = icon('search');
  $('#search-close').innerHTML = icon('x');
  $('#settings').innerHTML = icon('settings');
  $('#librarian').innerHTML = icon('message-square');
  document.addEventListener('vera:librarian-identity', (event) => {
    if (corpus === null) return;
    const detail = (event as CustomEvent<{ id?: unknown; name?: unknown }>).detail;
    if (typeof detail?.id !== 'string' || typeof detail.name !== 'string') return;
    useCorpus({ ...corpus, librarian: { id: detail.id, name: detail.name } });
  });

  const theme = $<HTMLButtonElement>('#theme');
  const drawTheme = (): void => {
    theme.innerHTML = icon(workspace.scheme === 'dark' ? 'sun' : 'moon');
    const label = t(workspace.scheme === 'dark' ? 'shell.useLightTheme' : 'shell.useDarkTheme');
    theme.title = label;
    theme.setAttribute('aria-label', label);
  };
  document.addEventListener('vera:locale-changed', () => {
    drawVoiceControl();
    drawTheme();
  });
  drawTheme();
  theme.addEventListener('click', () => {
    const next = workspace.scheme === 'dark' ? 'light' : 'dark';
    workspace.scheme = next;
    if (isAnybody()) session.setPublicScheme(next);
    else session.setScheme(next);
    applyTokens(tokens, next);
    drawTheme();
    void refreshGraph(true);
    void repaintMermaid($('#text'));
  });

  const librarian = $<HTMLButtonElement>('#librarian');
  librarian.addEventListener('click', () => {
    if (openView === null || corpus?.canAskLibrarian !== true) {
      notice(corpus?.librarian?.name === undefined
        ? 'El agente de biblioteca estará disponible cuando esta Vera tenga uno conectado.'
        : `${corpus.librarian.name} no está disponible en esta superficie.`);
      return;
    }
    const page = openView;
    setSpecialSurface(true);
    closeSettings();
    nameWindow(`Conversación con ${corpus.librarian?.name ?? 'Agente de biblioteca'}`);
    void openLibrarianConversation($('#text'), page, callbacksFor(page), { kind: 'library' });
  });

  // Atrás y adelante son los del navegador, no un rastro propio: cada documento
  // tiene dirección, así que el historial que ya existe es el correcto y no hay
  // dos ideas de dónde se estuvo.
  $('#back').innerHTML = icon('chevron-left');
  $('#forward').innerHTML = icon('chevron-right');

  // Hoy es un calendario. Escrita, la fecha ocupaba en la barra el sitio de algo
  // que se lee una vez —el día ya está en el título de la página que se abre— y
  // obligaba además a un temporizador para que no mintiera pasada la medianoche.
  // El icono no puede quedar viejo: nombra el destino, no lo enseña.
  $('#back').addEventListener('click', () => window.history.back());
  $('#forward').addEventListener('click', () => window.history.forward());
  $('#brand').addEventListener('click', () => void openHome());

  /*
   * El ojo abre y cierra el panel de controles del mapa.
   *
   * No oculta el mapa: lo que se aparta es lo que se le pone encima. Un mapa es
   * para mirarlo, y sus propios controles no pueden quedarse ocupando sitio
   * sobre lo que se está mirando. Para dejar de ver el mapa está el switch de la
   * vista, que es donde vive esa decisión.
   */
  const panelToggle = $('#map-panel-toggle');
  const mapPanel = $('#map-panel');

  const drawPanel = (): void => {
    mapPanel.hidden = !mapPanelOpen;
    panelToggle.setAttribute('aria-expanded', String(mapPanelOpen));
    // Siempre el mismo ojo. Tacharlo diría «no se ve» de algo que sí se ve —el
    // mapa— y el estado del menú ya lo dice el menú, que está o no está.
    panelToggle.innerHTML = icon('eye');
    panelToggle.title = t(mapPanelOpen ? 'shell.hideMapControls' : 'shell.mapControls');
  };
  drawPanel();

  const setPanel = (open: boolean): void => {
    if (mapPanelOpen === open) return;
    mapPanelOpen = open;
    drawPanel();
  };

  panelToggle.addEventListener('click', (event) => {
    // Sin esto, el mismo clic que lo abre llega al documento y lo cierra.
    event.stopPropagation();
    setPanel(!mapPanelOpen);
  });

  /*
   * Un menú abierto se cierra pulsando fuera, como cualquier menú.
   *
   * Es lo que la mano ya espera, y aquí además hace falta: el menú del mapa no
   * tiene botón de cerrar —es un ojo, no un diálogo— así que sin esto la única
   * forma de recogerlo sería volver a dar con el mismo botón.
   */
  document.addEventListener('click', (event) => {
    if (!mapPanelOpen) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('#map-controls') != null) return;
    setPanel(false);
  });

  /*
   * El alcance: cuántos saltos desde la página en foco.
   *
   * @guarantee TheMapIsBoundedByReach. Saltos y no cantidad de nodos, porque la
   * pregunta que uno se hace es «qué tan lejos de aquí». Y por eso mismo se pide
   * de uno en uno: aquí había un deslizador, que sirve para apuntar dentro de un
   * continuo, y esto no es un continuo —son tres valores— ni una magnitud.
   * Cada flecha es un salto, que es la unidad de la que habla la garantía.
   *
   * Tres y no cuatro: al cuarto salto el mapa ya no dice «qué hay cerca de aquí»
   * sino «qué hay», y eso no cabe en la mirada.
   */
  const reachLess = $<HTMLButtonElement>('#map-reach-less');
  const reachMore = $<HTMLButtonElement>('#map-reach-more');
  reachLess.innerHTML = icon('chevron-left');
  reachMore.innerHTML = icon('chevron-right');

  reachLess.addEventListener('click', () => setGraphReach(workspace.depth - 1));
  reachMore.addEventListener('click', () => setGraphReach(workspace.depth + 1));
  showGraphReach();

  /*
   * Los diarios pueden dominar una vecindad, pero el interruptor hace justamente
   * lo que promete: los admite o los retira del mapa visible. El día que ocupa
   * el foco permanece aunque se apaguen, porque sigue siendo el centro del mapa.
   */
  const journalSwitch = $<HTMLInputElement>('#map-journals');
  $('#map-journals-icon').innerHTML = icon('calendar');
  const showJournals = (): void => {
    journalSwitch.checked = workspace.graphJournals;
  };
  journalSwitch.addEventListener('change', () => {
    workspace.graphJournals = journalSwitch.checked;
    session.setGraphJournals(workspace.graphJournals);
    showJournals();
    forgetPositions();
    forgetCamera();
    void refreshGraph();
  });
  showJournals();

  /* Reorganizar descarta el lugar acumulado y vuelve a aplicar la geometría
   * propia de Vera: conceptos dominantes con una tensión topológica mínima.
   * @guarantee ConceptualGravityCanStepAside. */
  const reorganize = $<HTMLButtonElement>('#map-reorganize');
  reorganize.innerHTML = icon('refresh-cw');
  reorganize.addEventListener('click', () => {
    forgetPositions();
    forgetCamera();
    void refreshGraph();
  });

  /*
   * Girar es una propiedad de la cámara 3D, no de los datos ni de las otras
   * proyecciones. Por eso el control sólo aparece junto a esa dimensión. La
   * preferencia se recuerda, pero una petición del sistema de reducir movimiento
   * tiene precedencia sobre ella.
   */
  const autoRotateSwitch = $<HTMLInputElement>('#map-auto-rotate');
  $('#map-auto-rotate-icon').innerHTML = icon('refresh-cw');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const showAutoRotate = (): void => {
    const allowed = !reducedMotion.matches;
    autoRotateSwitch.disabled = !allowed;
    autoRotateSwitch.checked = allowed && workspace.graphAutoRotate;
    autoRotateSwitch.title = allowed ? '' : t('shell.autoRotateReducedMotion');
  };
  autoRotateSwitch.addEventListener('change', () => {
    if (reducedMotion.matches) return;
    workspace.graphAutoRotate = autoRotateSwitch.checked;
    session.setGraphAutoRotate(workspace.graphAutoRotate);
    showAutoRotate();
    setGraph3DAutoRotate(workspace.graphAutoRotate);
  });
  reducedMotion.addEventListener('change', () => {
    showAutoRotate();
    setGraph3DAutoRotate(workspace.graphAutoRotate && !reducedMotion.matches);
  });
  showAutoRotate();
  document.addEventListener('vera:locale-changed', () => {
    drawPanel();
    showAutoRotate();
  });

  /* Zoom extents: la cámara vuelve a abarcar todo lo dibujado sin pedir ni
   * reconstruir el grafo. Cada proyección resuelve su propia geometría. */
  const zoomExtents = $<HTMLButtonElement>('#map-zoom-extents');
  zoomExtents.innerHTML = icon('maximize');
  zoomExtents.addEventListener('click', () => {
    document.dispatchEvent(new CustomEvent('constel:center'));
  });

  const copyMap = $<HTMLButtonElement>('#map-copy-embed');
  copyMap.innerHTML = icon('copy');
  copyMap.addEventListener('click', async () => {
    const page = pages.find((one) => one.id === workspace.activePage);
    const view = workspace.graphView === 'graph_3d' ? '3d' : workspace.graphView === 'graph_d4' ? 'd4' : '2d';
    const camera = view === '3d' ? graph3DCamera() : view === 'd4' ? graphD4Camera() : graph2DCamera();
    if (page === undefined || camera === null) {
      notice('La vista todavía no está lista para copiarse.');
      return;
    }
    const source = mapEmbeddingSource(
      page.title,
      view,
      workspace.depth as 1 | 2 | 3,
      workspace.graphAutoRotate,
      camera,
    );
    try {
      await navigator.clipboard.writeText(source);
      notice('Incrustación del mapa copiada.');
    } catch {
      notice('No se pudo copiar la incrustación; el portapapeles no está disponible.');
    }
  });

  // El switch de la vista, en el orden del espacio que gobierna.
  const SWITCH: Record<string, IconName> = {
    graph_only: 'affiliate',
    split: 'spread',
    text_only: 'text',
  };
  for (const button of document.querySelectorAll<HTMLButtonElement>('#view-switch [data-layout]')) {
    const shape = SWITCH[button.dataset['layout'] ?? ''];
    if (shape !== undefined) button.innerHTML = icon(shape);
  }

  // La configuración vive en su propia superficie, no en un panel suelto: son
  // varias secciones y van a ser más.
  const panel = $('#tokens');
  let section: Section = 'biblioteca';


  const openSettings = (): void => {
    const activeSetting = panel.contains(document.activeElement) && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const focusLabel = activeSetting?.getAttribute('aria-label');
    const heldScroll = panel.scrollTop;
    if (isAnybody()) section = corpus?.canEdit === true ? 'biblioteca' : 'apariencia';
    renderSettings(panel, tokens, section, {
      drawMemory,
      onSectionChange: (next) => { section = next; },
      onOpenPage: (title) => {
        closeSettings();
        void openTitle(title, 'opened_directly');
      },
      onImportDocuments: () => openDocumentImportDialog({
        sharedSpace: corpus?.sharedSpace ?? null,
        onOpen: (title) => {
          closeSettings();
          void openTitle(title, 'opened_directly');
        },
      }),
      sharedSpace: () => corpus?.sharedSpace ?? null,
      scheme: () => workspace.scheme,
      onScheme: (next) => {
        if (next === workspace.scheme) return;
        workspace.scheme = next;
        if (isAnybody()) session.setPublicScheme(next);
        else session.setScheme(next);
        applyTokens(tokens, next);
        void refreshGraph(true);
        void repaintMermaid($('#text'));
        openSettings();
      },
      onTokenChange: (token, value) => {
        // Cada token guarda su valor por esquema, así que editar el oscuro no
        // puede pisar el claro.
        if (workspace.scheme === 'dark') token.dark = value;
        else token.light = value;
        saveTokens(tokens);
        applyTokens(tokens, workspace.scheme);
        void refreshGraph(true);
      },
      onTokensImported: (next) => {
        tokens = next;
        saveTokens(tokens);
        applyTokens(tokens, workspace.scheme);
        void refreshGraph(true);
        openSettings();
      },
      designs: () => loadDesignLibrary(),
      onDesignSelected: (id) => {
        tokens = selectDesign(id);
        applyTokens(tokens, workspace.scheme);
        void refreshGraph(true);
        openSettings();
      },
      onDesignCreated: (copyCurrent) => {
        tokens = createDesign(copyCurrent);
        applyTokens(tokens, workspace.scheme);
        void refreshGraph(true);
        openSettings();
      },
      onDesignImported: (name, imported) => {
        tokens = importDesign(name, imported);
        applyTokens(tokens, workspace.scheme);
        void refreshGraph(true);
        openSettings();
      },
      onDesignRenamed: (name) => {
        renameActiveDesign(name);
        openSettings();
      },
      onDesignRemoved: () => {
        const next = removeActiveDesign();
        if (next === null) {
          notice('Debe quedar al menos un diseño.');
          return;
        }
        tokens = next;
        applyTokens(tokens, workspace.scheme);
        void refreshGraph(true);
        openSettings();
      },
      onReset: () => {
        tokens = resetActiveDesign();
        applyTokens(tokens, workspace.scheme);
        openSettings();
      },
      onTokenGroupReset: (names) => {
        const restored = resetTokenGroup(tokens, names);
        tokens.splice(0, tokens.length, ...restored);
        saveTokens(tokens);
        applyTokens(tokens, workspace.scheme);
        void refreshGraph(true);
      },
      onPresentationStylesheetReset: async () => {
        try {
          const page = await api.page(DEFAULT_PRESENTATION_STYLESHEET);
          const source = [...page.blocks]
            .sort((a, b) => a.position - b.position)
            .find((block) => /^\s*```css\b/i.test(block.content));
          const result = source === undefined
            ? await api.submitCanonicalBatch([{
                change: {
                  kind: 'create_block',
                  page: page.id,
                  parent: null,
                  position: 0,
                  content: DEFAULT_PRESENTATION_BLOCK,
                },
              }])
            : await api.submitCanonicalBatch(
                [{ change: { kind: 'edit_block', block: source.stableId, content: DEFAULT_PRESENTATION_BLOCK } }],
                undefined,
                typeof source.revision === 'string' ? { [source.stableId]: source.revision } : undefined,
              );
          return result.status !== 'rejected';
        } catch {
          return false;
        }
      },
      onClose: closeSettings,
      onOpenFiles: () => void openFilesAdministration(true),
      onOpenIdentity: () => void openHumanIdentityProfile(true),
      onOpenPeople: () => void openParticipantsAdministration(true),
      onOpenAgents: () => void openAgentAdministration(true),
      onOpenParticipant: (participant) => {
        window.history.pushState({}, '', participantProfilePath(participant));
        void openParticipantProfile(participant);
      },
      onOpenSharing: () => void openSharingAdministration(true),
      onOpenActivity: () => void openActivityAdministration(true),
      onOpenDiagnostics: () => void openDiagnosticsAdministration(true),
    });
    for (const sibling of panel.parentElement?.children ?? []) {
      if (sibling !== panel && sibling instanceof HTMLElement) sibling.inert = true;
    }
    document.body.classList.add('settings-open');
    // Recordar la sección entre aperturas: se vuelve a la misma que se dejó.
    panel.querySelectorAll('.settings-pill').forEach((tab) => {
      const allowedInSharedEditor = corpus?.canEdit === true && tab.textContent === 'Biblioteca';
      if (isAnybody() && tab.textContent !== 'Apariencia' && !allowedInSharedEditor) {
        (tab as HTMLElement).hidden = true;
      }
    });
    if (focusLabel !== null && focusLabel !== undefined) {
      requestAnimationFrame(() => {
        panel.scrollTop = heldScroll;
        panel.querySelector<HTMLElement>(`[aria-label="${CSS.escape(focusLabel)}"]`)
          ?.focus({ preventScroll: true });
      });
    }
  };

  document.addEventListener('vera:open-centre', (event) => {
    const requested = (event as CustomEvent<{ section?: Section }>).detail?.section;
    if (requested !== undefined) section = requested;
    openSettings();
  });

  /** Hablar desde la barra conserva el punto de escritura, igual que `/audio`. */
  /*
   * El buscador plegado, en un teléfono.
   *
   * Se despliega al pulsar la lupa y se recoge al terminar. En un teléfono,
   * salir del campo también termina la búsqueda: conservar el texto dentro del
   * campo ocultaba Atrás, inicio, voz y vistas aunque la persona ya estuviera
   * actuando en otra parte. En pantalla ancha el campo sigue siendo persistente,
   * porque allí no reemplaza a la barra.
   *
   * La clase va en la barra y no en el campo: lo que cambia es la barra entera
   * —el campo pasa a ocuparla— y el CSS de una pantalla ancha la ignora, donde
   * el buscador está siempre a la vista porque ahí sí cabe.
   */
  const bar = $('#bar');
  const search = $<HTMLInputElement>('#search');

  const openSearch = (): void => {
    bar.classList.add('searching');
    search.focus();
  };
  const closeSearch = (cancel = false): void => {
    if (!cancel && search.value !== '') return;
    if (cancel) {
      search.value = '';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    }
    bar.classList.remove('searching');
    search.blur();
  };

  $('#search-open').addEventListener('click', () => {
    if (bar.classList.contains('searching')) closeSearch();
    else openSearch();
  });
  $('#search-close').addEventListener('click', () => closeSearch(true));
  search.addEventListener('blur', () => {
    window.setTimeout(() => closeSearch(window.matchMedia('(max-width: 640px)').matches), 120);
  });
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    // El propio buscador ya vacía el campo con Escape; esto recoge lo que queda.
    window.setTimeout(() => bar.classList.remove('searching'), 0);
  });

  // La barra dice si se está grabando. Ver `onRecording` en audio-block.ts: el
  // estado lo lleva quien lo conoce, y aquí sólo se pinta.
  onRecording((on) => $('#insert-voice').classList.toggle('live', on));

  const insertVoice = $('#insert-voice');
  insertVoice.addEventListener('pointerdown', (event) => {
    // Pulsar la barra no debe quitar el cursor antes de preguntar dónde estaba.
    const active = document.activeElement;
    if (active instanceof HTMLTextAreaElement && active.classList.contains('editor')) {
      event.preventDefault();
    }
  });
  insertVoice.addEventListener('click', () => {
    if (isAnybody()) return;
    if (!speakAtCursor()) notice('Pon el cursor en el bloque donde quieres dejar el audio.');
  });

  $('#settings').addEventListener('click', () => {
    if (panel.hidden) openSettings();
    else closeSettings();
  });

  /*
   * La configuración se cierra pulsando fuera, igual que el menú del mapa.
   *
   * `mousedown` y no `click`: mientras se edita un token, soltar el ratón fuera
   * del panel tras arrastrar un selector de color llegaría como un clic de
   * cierre, y el panel se iría a mitad de un ajuste.
   */
  document.addEventListener('mousedown', (event) => {
    if (panel.hidden) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('#tokens, #settings') != null) return;
    closeSettings();
  });

  // Escape cierra la configuración, como cierra cualquier cosa abierta encima.
  // Se pregunta a `bindings` y no a la tecla: es la misma lista que la página de
  // configuración enseña, así que lo que dice allí no puede dejar de ser verdad.
  document.addEventListener('keydown', (event) => {
    if (!is('close', event)) return;
    if (!panel.hidden) closeSettings();
    if (mapPanelOpen) setPanel(false);
  });

  /*
   * Deshacer lo último, fuera del editor.
   *
   * Dentro de un campo manda el deshacer del navegador: mientras se escribe,
   * Ctrl+Z tiene que devolver la palabra que se acaba de borrar y no la página
   * al momento anterior. Son dos deshaceres a escalas distintas y cada uno vive
   * donde se le espera.
   */
  document.addEventListener('keydown', (event) => {
    const undoing = is('undo', event);
    const redoing = is('redo', event);
    if (!undoing && !redoing) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, [contenteditable]') !== null) return;
    event.preventDefault();
    void undoLast(undoing ? 'deshacer' : 'rehacer');
  });

}

/**
 * Deshace el último gesto y cuenta qué deshizo.
 *
 * Lo calcula el servidor leyendo el registro hacia atrás —no hay pila de
 * deshacer, no hace falta: los estados anteriores ya están todos guardados— y lo
 * que aplica son operaciones nuevas. Por eso queda dicho quién deshizo y cuándo,
 * y por eso deshacer se puede deshacer.
 */
export async function undoLast(direction: 'deshacer' | 'rehacer' = 'deshacer'): Promise<void> {
  if (workspace.activePage === null) return;
  const said = await api.undo(workspace.activePage, direction);
  if (said.error !== undefined) {
    notice(said.error);
    return;
  }
  if (said.nothing !== undefined) {
    notice(said.nothing);
    return;
  }
  const done = said.done ?? [];
  notice(done.length === 0 ? 'No había nada que deshacer.' : `Deshecho: ${done.join(' · ')}.`);
  // Se rehace la página entera: deshacer un gesto puede haber movido bloques de
  // sitio, devuelto uno que no estaba y cambiado el texto de otro a la vez.
  if (workspace.activePage !== null) await openPage(workspace.activePage);
}

// ---------------------------------------------------------------------------
// Divisor
// ---------------------------------------------------------------------------

function wireDivider(): void {
  const handle = $('#divider');
  let dragging = false;

  const place = (at: number, finish = false): void => {
    workspace.divider = Math.min(0.85, Math.max(0.15, at));
    $('#vera-root').style.setProperty('--divider', String(workspace.divider));
    handle.setAttribute('aria-valuenow', String(Math.round(workspace.divider * 100)));
    if (finish) {
      session.setDivider(workspace.divider);
      void refreshGraph(true);
    }
  };

  handle.addEventListener('pointerdown', (event) => {
    dragging = true;
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    place(event.clientX / window.innerWidth);
  });
  handle.addEventListener('pointerup', () => {
    dragging = false;
    place(workspace.divider, true);
  });
  handle.addEventListener('keydown', (event) => {
    const next = event.key === 'Home' ? .15 : event.key === 'End' ? .85
      : event.key === 'ArrowLeft' ? workspace.divider - .05
        : event.key === 'ArrowRight' ? workspace.divider + .05 : null;
    if (next === null) return;
    event.preventDefault();
    place(next, true);
  });
  place(workspace.divider);
}

// ---------------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------------

async function start(): Promise<void> {
  await activatePageShareFromLocation();
  wireTheme();
  wireSubmissionState();

  /*
   * Quién aplica un cambio en casa antes de que salga a la red.
   *
   * `api` no sabe qué es una réplica y no debe saberlo: es el transporte. Aquí
   * se le dice a quién preguntar, y la respuesta gobierna si el gesto espera.
   * Ver specs/offline-reconciliation.allium, rule AcceptChangeIntoAvailableReplica.
   */
  /*
   * La bandeja durable, antes que nada.
   *
   * Se abre y se restituye lo que hubiera quedado: lo que se estaba mandando
   * vuelve a estar sólo aplicado aquí, porque reenviarlo es inocuo. Después se
   * drena. Ver rule ReturnPendingChangeAfterRestart.
   *
   * Si no hay dónde guardar —navegación privada, permiso denegado— se sigue con
   * un almacén de memoria: perder lo pendiente al cerrar es peor que hoy, pero
   * no poder escribir sería mucho peor que eso.
   */
  const durable = await durableOrNot();
  outbox = createOutbox(durable.store);
  await outbox.restore();
  api.usesOutbox(outbox);
  if (!durable.durable) {
    notice('Este navegador no deja guardar lo pendiente, así que lo que se escriba sin red se pierde al cerrar.');
  }

  const voiceStorage = await voice.prepare();
  if (!voiceStorage.durable) {
    notice('Este navegador no deja conservar grabaciones pendientes al cerrar.');
  }
  // Pide que el sistema trate estas bandejas como trabajo durable y no como un
  // caché prescindible bajo presión. La negativa no impide escribir ni grabar.
  void navigator.storage?.persist?.().catch(() => false);
  // Un audio puede haberse detenido antes de que el bloque que lo sostiene
  // llegara al servidor. Cada confirmación estructural vuelve a intentar la voz.
  onSubmissionActivity((activity) => {
    if (activity.phase === 'synchronised') void voice.drain();
  });
  /*
   * No se drena todavía.
   *
   * Pero la bandeja sí tiene que estar lista antes de dibujar un control de
   * escritura. Antes se abría en segundo plano: una mano muy rápida podía crear
   * el día sin servidor mientras `outbox` aún era nula y perderlo al cerrar.
   * Lo pendiente sale al final del arranque, después de la primera pregunta al
   * corpus, para conservar la guarda de conflictos.
   */

  /*
   * Y cuando vuelve la red, lo que quedó sale solo — y lo que se leía se pone al
   * día.
   *
   * El orden importa: primero drena y después vuelve a abrir. Al revés, la página
   * llegaría del servidor sin lo que todavía está en la bandeja y lo escrito sin
   * red parpadearía fuera de la vista antes de volver.
   *
   * Sólo si lo que hay delante venía de lo retenido. Volver a abrir una página que
   * ya era canónica sería pedirle al servidor algo que no cambió, cada vez que un
   * túnel de metro devuelve la señal.
   */
  /*
   * Y cada tanto, mientras se lee.
   *
   * Un minuto, que es poco para una lectura y mucho para 4 KB. Es lo que hace que
   * el aviso aparezca mientras se está mirando la página y no sólo al abrirla:
   * otra mano puede escribir en cualquier momento, y enterarse al rato es la
   * diferencia entre un aviso y un archivo.
   */
  window.setInterval(() => void catchUpWithCorpus(), 60_000);

  /*
   * Al volver la red: primero se pregunta, después se manda.
   *
   * En ese orden y no al revés. Drenando primero, una edición que este aparato tenía
   * sin mandar salía antes de que nadie supiera que el corpus ya había cambiado ese
   * mismo bloque, y ganaba por ser posterior: la otra versión se perdía sin que se
   * dijera. Preguntando primero, el bloque queda retenido y el aviso se enciende.
   */
  window.addEventListener('online', () => {
    void catchUpWithCorpus().then(() =>
      api.drain().then(async () => {
        await voice.drain();
        if (!showingKept || workspace.activePage === null) return;
        void openPage(workspace.activePage);
      }),
    );
  });

  /*
   * Una aplicación instalada vuelve del fondo sin un `load` ni un `online`.
   * Esa reanudación tiene que tomar el estado canónico por sí misma; exigir que
   * alguien cierre la PWA era dejar la sincronización escondida detrás de un
   * gesto que no pertenece a Vera.
   */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void resumeVisiblePage();
  });

  /*
   * Y qué no puede salir mientras haya un desacuerdo sin resolver.
   *
   * Ver `contested`. Se instala aquí, junto a lo demás que el espacio de trabajo le
   * presta al transporte.
   */
  api.holdsBack(
    (pending) => {
      if (pending.change.kind === 'edit_block' && contested.has(pending.change.block as string)) return true;
      const page = openView;
      return page !== null && waiting?.deletedPages.includes(page.id) === true &&
        pendingBelongsTo(page, pending);
    },
  );

  api.writesLocally((change, origin) => {
    if (replica === null) return null;
    const said = applyLocally(replica, change, origin);
    if (said.kind === 'defer') return null;
    if (said.kind === 'rejected') return { applied: false, reason: said.reason };
    if (said.staleDerived) derivedStale = true;
    return { applied: true, subjectId: said.subjectId };
  });

  // Lo recordado del participante llega del servidor y puede diferir de lo que
  // este navegador tenía. Se pide después de pintar, no antes: dibujar con lo
  // local es instantáneo, y esperar al servidor haría que abrir Vera empezara
  // por una pantalla en blanco.
  reconcilePresentation();
  wireSearch();
  wireDivider();

  for (const button of document.querySelectorAll<HTMLButtonElement>('#view-switch [data-layout]')) {
    button.addEventListener('click', () => setLayout(button.dataset['layout'] as WorkspaceLayout));
  }
  /*
   * En el gobierno ontológico el teléfono no rompe el espejo: lo vuelve
   * secuencial. Ambos lados emiten el mismo gesto para pasar de la declaración
   * al esquema y regresar, y `setLayout` conserva la preferencia por el mismo
   * camino que usa la barra general.
   */
  document.addEventListener('vera:ontology-layout', (event) => {
    const layout = (event as CustomEvent<{ layout?: WorkspaceLayout }>).detail?.layout;
    if (layout === 'text_only' || layout === 'graph_only') setLayout(layout);
  });
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
    button.addEventListener('click', () => {
      setGraphView(button.dataset['view'] as GraphViewMode);
    });
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-representation]')) {
    const representation = button.dataset['representation'] as GraphRepresentation;
    button.innerHTML = icon(representation === 'title' ? 'letter-t' : 'circle-small');
    button.addEventListener('click', () => {
      if (representation === workspace.graphRepresentation) return;
      workspace.graphRepresentation = representation;
      session.setGraphRepresentation(representation);
      applyLayout('reuse');
    });
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-node-finish]')) {
    const finish = button.dataset['nodeFinish'] as GraphNodeFinish;
    button.addEventListener('click', () => {
      if (finish === workspace.graphNodeFinish) return;
      workspace.graphNodeFinish = finish;
      session.setGraphNodeFinish(finish);
      applyLayout('reuse');
    });
  }

  // Atrás y adelante del navegador. Sin esto la dirección cambiaría y la
  // aplicación se quedaría enseñando otra cosa.
  window.addEventListener('popstate', () => void applyRoute());

  // Redibujar el grafo pide datos al servidor: un arrastre del borde de la
  // ventana no puede disparar una petición por cuadro.
  let resizeTimer: number | undefined;
  window.addEventListener('resize', () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => applyLayout('reuse'), 150);
  });

  /*
   * Lo que este aparato ya tenía, antes de preguntarle nada a la red.
   *
   * rule OpenWorkspaceWithoutTheServer: abrir no puede depender de una respuesta.
   * Se pide primero porque todo lo que viene después quiere poder caer aquí.
   */
  held = await heldHere();

  /*
   * Local primero también en el arranque, no sólo dentro de `openPage`.
   *
   * `/health` iba antes de la lista y de la ruta. Eso convertía una comprobación
   * remota en la puerta de todo el taller: aunque página, índice y estado ya
   * vivieran en este aparato, nada podía pintarse hasta que contestara. Se inicia
   * la consulta ya, pero si hay estado retenido se usa y se continúa; la respuesta
   * canónica lo reemplaza después sin bloquear lectura.
   *
   * En el primer uso no hay de dónde arrancar y sí se espera: inventar un corpus
   * vacío sería decir que no existen páginas que simplemente aún no se conocen.
   */
  // Se recoge el rechazo desde el primer instante. IndexedDB puede tardar lo
  // bastante para que un fallo de red ocurra antes de que decidamos si hay una
  // copia local; dejar la promesa rechazada sin observador produciría un error
  // global aunque un arranque local perfectamente válido estuviera en curso.
  const canonicalHealth = api.health().then(
    (fresh) => ({ fresh } as const),
    (error: unknown) => ({ error } as const),
  );
  const rememberedCorpus = await held.corpus();
  if (rememberedCorpus === null) {
    const answer = await canonicalHealth;
    if ('error' in answer) throw answer.error;
    useCorpus(answer.fresh);
    if (!isAnybody()) void held.keepCorpus(answer.fresh);
  } else {
    useCorpus(rememberedCorpus);
    void canonicalHealth.then((answer) => {
      if ('error' in answer) return;
      useCorpus(answer.fresh);
      if (!isAnybody()) void held.keepCorpus(answer.fresh);
    });
  }

  /*
   * En el sitio público el centro del primer mapa ya se conoce antes del índice:
   * es la página nombrada por la ruta canónica o la portada declarada por el
   * sitio. Pedir el grafo ahora deja que viaje a la vez que `/pages` y la página
   * legible. Esperar esas dos respuestas en serie hacía que el mapa comenzara
   * varios segundos después de que el navegador ya supiera qué debía mostrar.
   *
   * Una ruta amistosa necesita el índice para resolverse y no se adivina. En ese
   * caso se conserva el arranque ordinario.
   */
  const initialRoute = parseRoute(new URL(window.location.href));
  const eagerPublicCentre = isAnybody()
    ? (initialRoute.page ?? ((window.location.pathname === '/' || isPageShareRoute())
        ? corpus?.entryPoint ?? null : null))
    : null;
  if (eagerPublicCentre !== null) {
    workspace.activePage = eagerPublicCentre;
    applyLayout();
  }

  await loadPages();

  /*
   * Una dirección pública amistosa (`/vera/`) sólo se puede resolver cuando
   * llega el índice. Aun así no hay razón para esperar después la página
   * legible: en cuanto el índice traduce la ruta se inicia el mapa, y ambos
   * viajes continúan en paralelo.
   */
  let resolvedPublicCentre = eagerPublicCentre;
  if (resolvedPublicCentre === null && isAnybody()) {
    const here = new URL(window.location.href);
    const route = parseRoute(here);
    if (route.page !== null) resolvedPublicCentre = route.page;
    else if (here.pathname !== '/') {
      let asked = '';
      try {
        asked = decodeURIComponent(here.pathname).replace(/^\/+|\/+$/g, '');
      } catch {
        asked = '';
      }
      resolvedPublicCentre = pages.find((page) => page.publicationPath === asked)?.id ?? null;
    }
    if (resolvedPublicCentre !== null) workspace.activePage = resolvedPublicCentre;
  }
  if (eagerPublicCentre === null) applyLayout();
  await applyRoute();
  offerPasskeyEnrollment();

  /*
   * Y ahora sí: primero qué ha pasado, después lo que estaba por salir.
   *
   * En ese orden, y es la última pieza de lo mismo: preguntar es lo que descubre
   * que un bloque tiene dos versiones, y descubrirlo es lo que retiene la mía en la
   * bandeja hasta que alguien elija.
   */
  await catchUpWithCorpus();
  await api.drain();
  await voice.drain();
}

/**
 * Arrancar puede fallar, y hasta ahora fallaba en silencio.
 *
 * `start()` pedía `/health` sin recoger el error: bastaba que el servidor
 * estuviera un segundo caído —un reinicio, la máquina despertando, Tailscale
 * reconectando— para que la promesa se rechazara, no se dibujara nada, y la
 * aplicación quedara en blanco sin decir por qué ni recuperarse sola.
 *
 * Ahora lo dice y lo reintenta. Un servidor que vuelve en unos segundos no
 * debería costar una recarga a mano.
 */
async function boot(attempt = 1): Promise<void> {
  // El aviso del HTML sólo tiene sentido mientras el guion no haya arrancado.
  // Que lo retire esto y no el HTML es lo que lo vuelve fiable: aparece salvo
  // que este código llegue a correr.
  document.querySelector('#sin-arranque')?.remove();
  try {
    await start();
  } catch (error) {
    const why = error instanceof Error ? error.message : 'error desconocido';
    const wait = Math.min(attempt * 2, 10);

    const root = $('#text');
    root.innerHTML = '';
    const message = document.createElement('p');
    message.className = 'notice';
    message.textContent =
      `No se pudo hablar con el servidor de Vera (${why}). ` +
      `Reintentando en ${wait} segundos…`;
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'notice-retry';
    retry.textContent = 'reintentar ahora';
    let timer: number | undefined;
    const again = (): void => {
      window.clearTimeout(timer);
      void boot(attempt + 1);
    };
    retry.addEventListener('click', again);
    message.append(' ', retry);
    root.append(message);

    timer = window.setTimeout(again, wait * 1000);
  }
}

window.addEventListener('message', (event: MessageEvent<unknown>) => {
  const data = event.data as { type?: unknown; page?: unknown } | null;
  if (event.origin !== location.origin || data?.type !== 'vera-embedded-map-open' || typeof data.page !== 'string') return;
  const belongsToMap = [...document.querySelectorAll<HTMLIFrameElement>('.embedded-map iframe')]
    .some((frame) => frame.contentWindow === event.source);
  if (!belongsToMap) return;
  void openPage(data.page, null, { gesture: 'pressed_on_the_map' });
});

if (!handlesSharedAccess()) void boot();

const pullRefresh = $('#pull-refresh');
pullRefresh.querySelector<HTMLElement>('.pull-refresh-icon')!.innerHTML = icon('refresh-cw');
wirePullToRefresh({
  container: $('#text'),
  indicator: pullRefresh,
  canRefresh: () => openView !== null && workspace.activePage === openView.id,
  refresh: refreshVisiblePage,
  failed: (message) => notice(`No se pudo actualizar la página: ${message}.`),
});

/*
 * Registrar el service worker, y además ocuparse de que se renueve.
 *
 * Registrarlo y nada más basta en una pestaña, que se abre y se cierra todo el
 * tiempo. No basta en una Vera instalada como aplicación del sistema: esa se
 * lanza una vez y se queda semanas abierta, y en ese régimen el navegador sólo
 * va a mirar si hay un worker nuevo cada tantas horas. El código nuevo existía
 * en el servidor y la aplicación seguía corriendo el viejo, sin nada que
 * indicara la diferencia; la única salida era desinstalarla y volver a
 * instalarla, que es pedirle a la persona que haga de mecanismo de despliegue.
 *
 * Así que se pregunta cuando hay motivo para preguntar: al arrancar y cada vez
 * que la ventana vuelve al frente. Es cuando alguien acaba de volver a Vera, y
 * es exactamente cuando conviene que lo que vea ya sea lo último.
 */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').then((registration) => {
      let announcedWaitingUpdate = false;
      const activateWaitingUpdate = (): void => {
        const waiting = registration.waiting;
        if (waiting === null) return;
        if (hasLiveWritingSurface()) {
          if (!announcedWaitingUpdate) {
            announcedWaitingUpdate = true;
            notice('Hay una actualización lista. Vera la aplicará cuando termines de editar.');
          }
          return;
        }
        waiting.postMessage({ type: 'VERA_ACTIVATE_UPDATE' });
      };
      const ask = (): void => {
        if (document.visibilityState !== 'visible') return;
        void registration.update().then(activateWaitingUpdate);
      };
      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        installing?.addEventListener('statechange', () => {
          if (installing.state === 'installed') activateWaitingUpdate();
        });
      });
      document.addEventListener('focusout', () => queueMicrotask(activateWaitingUpdate));
      ask();
      document.addEventListener('visibilitychange', ask);
    });
  });

  /*
   * Un worker nuevo toma el control: la página que está a la vista es vieja.
   *
   * El worker toma el control sólo después de que Vera comprueba que no hay una
   * edición abierta. Eso cambia quién sirve los archivos, no lo que ya está
   * corriendo en la ventana. Sin recargar, la
   * aplicación se queda con el JavaScript de la versión anterior hasta que
   * alguien la cierre, que es el problema entero visto desde el otro lado.
   *
   * La guarda del control previo es lo que evita el bucle: en la primera visita
   * el worker también toma el control —no había ninguno— y recargar ahí sería
   * recargar cada vez que alguien abre Vera por primera vez.
   */
  let renewing = false;
  const hadWorker = navigator.serviceWorker.controller !== null;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadWorker || renewing) return;
    if (hasLiveWritingSurface()) {
      notice('La actualización esperará: hay una edición abierta.');
      return;
    }
    renewing = true;
    rememberReadingPlace();
    window.location.reload();
  });
}

/**
 * Una recarga del documento no es una navegación: conserva el lugar de lectura.
 *
 * El bloque visible es el testigo principal y `scrollTop` queda como respaldo.
 * Se recuerda al salir para cubrir también la recarga del navegador, no sólo la
 * que Vera inicia al descubrir una compilación nueva.
 */
function rememberReadingPlace(): void {
  const page = workspace.activePage;
  const text = document.getElementById('text');
  if (page === null || text === null || text.dataset['page'] !== page) return;
  rememberViewportForReload(
    sessionStorage,
    page,
    window.location.pathname + window.location.search + window.location.hash,
    holdTextViewport(text),
  );
}

window.addEventListener('pagehide', rememberReadingPlace);

// Los fallos del cliente dejan de vivir sólo en DevTools. Se registra el
// mensaje acotado, nunca el estado de la página, el cuerpo de una petición ni
// una credencial. Si el servidor también está caído, fallar al registrar se
// ignora para evitar una cascada de errores sobre el propio diagnóstico.
window.addEventListener('error', (event) => {
  const source = event.filename === '' ? 'Navegador' : `Navegador · ${event.filename.split('/').pop() ?? 'script'}`;
  void api.reportDiagnostic({ level: 'error', component: source, message: event.message || 'Error de navegador' })
    .catch(() => undefined);
});
window.addEventListener('unhandledrejection', (event) => {
  const message = event.reason instanceof Error ? event.reason.message : String(event.reason ?? 'Promesa rechazada');
  void api.reportDiagnostic({ level: 'error', component: 'Navegador', message }).catch(() => undefined);
});

/*
 * Si el compilado que sirve el servidor ya no es el que esta ventana cargó,
 * recargar.
 *
 * Renovar el service worker no alcanza, y conviene entender por qué: el worker
 * se reemplaza cuando cambian los bytes de `sw.js`, y un cambio en una hoja de
 * estilo o en este mismo archivo no lo toca. Con sólo aquello, una Vera
 * instalada y dejada abierta puede pasar semanas corriendo la versión del día
 * que se abrió mientras el servidor sirve otra, sin ninguna señal.
 *
 * Lo que sí distingue una versión de otra es la huella de lo compilado. El
 * `index.html` del servidor nombra el suyo, y compararlo con el que esta
 * ventana está corriendo responde la pregunta exacta: ¿lo que tengo a la vista
 * es todavía lo que hay?
 *
 * Se pregunta al volver al frente, no en un temporizador: recargar es descartar
 * la ventana entera y no puede caer encima de alguien que está escribiendo.
 * Quien acaba de volver de otra aplicación no lo está.
 */
const running = document
  .querySelector<HTMLScriptElement>('script[type="module"][src^="/build/"]')
  ?.getAttribute('src');

/*
 * La hoja de estilo con hash, además del script de entrada.
 *
 * Antes se comparaba sólo el `.js`, y un recompilado que tocara únicamente el
 * CSS —lo más habitual mientras se ajusta la interfaz— dejaba el mismo script:
 * la huella no cambiaba y la ventana se quedaba con el estilo viejo sin
 * enterarse. La hoja también lleva su hash en la ruta, así que mirarla cierra
 * ese hueco sin depender de que el bundle haya cambiado.
 */
const runningCss = document
  .querySelector<HTMLLinkElement>('link[rel="stylesheet"][href^="/build/"]')
  ?.getAttribute('href');

if (running != null) {
  let checking = false;
  let stale = false;

  const compareBuild = async (): Promise<void> => {
    if (checking || stale || document.visibilityState !== 'visible') return;
    checking = true;
    try {
      // `fresh` esquiva al service worker —que si no devolvería su propia copia
      // del index y haría la comparación siempre verdadera— y `no-store` evita
      // que la respuesta se quede en ningún caché: es una pregunta, no un dato.
      const response = await fetch('/index.html?fresh=1', { cache: 'no-store' });
      if (!response.ok) return;
      const html = await response.text();
      const servedJs = /src="(\/build\/[^"]+\.js)"/.exec(html)?.[1];
      const servedCss = /href="(\/build\/[^"]+\.css)"/.exec(html)?.[1];
      // Basta con que cambie uno, el script o la hoja. Se compara sólo lo que el
      // servido nombra: medir contra un `undefined` diría siempre que hay cambio
      // y recargaría en vano ante una respuesta a medias.
      const jsStale = servedJs !== undefined && servedJs !== running;
      const cssStale = servedCss !== undefined && servedCss !== runningCss;
      if (!jsStale && !cssStale) return;
      stale = true;
      rememberReadingPlace();
      window.location.reload();
    } catch {
      // Sin red no hay nada que comparar, y no saber si hay versión nueva no es
      // motivo para molestar a nadie: se vuelve a preguntar la próxima vez.
    } finally {
      checking = false;
    }
  };

  document.addEventListener('visibilitychange', () => void compareBuild());
  window.addEventListener('focus', () => void compareBuild());

  /*
   * Y además cada tanto, porque hay ventanas que nunca hacen ninguna de las dos
   * cosas.
   *
   * Volver al frente y recibir el foco son transiciones: sirven para quien deja
   * Vera y vuelve. No sirven para una Vera instalada que se queda abierta en una
   * segunda pantalla, visible y enfocada durante días — no pierde la visibilidad
   * porque se ve, ni recupera el foco porque nunca lo perdió, así que no había
   * nada que la hiciera preguntar y se quedaba con la versión del día que se
   * abrió. Es exactamente el caso que este mecanismo existe para resolver.
   *
   * Un cuarto de hora entre preguntas: la respuesta son siete kilobytes contra
   * el servidor de uno mismo. La comprobación se abstiene sola si la ventana no
   * está a la vista, así que una dejada de fondo no pregunta nada.
   */
  const CADA = 15 * 60 * 1000;
  window.setInterval(() => void compareBuild(), CADA);
}
