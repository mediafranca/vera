/**
 * Internacionalización de la interfaz de VERA.
 *
 * El castellano chileno es la fuente canónica y el inglés debe conservar
 * paridad por clave. Una clave ausente nunca deja la interfaz muda: cae al
 * castellano y emite una señal de diagnóstico en desarrollo.
 */

export type InterfaceLocale = 'es-CL' | 'en';
export const DEFAULT_LOCALE: InterfaceLocale = 'es-CL';
export const SUPPORTED_LOCALES: readonly InterfaceLocale[] = [DEFAULT_LOCALE, 'en'];
export const LOCALE_STORAGE_KEY = 'vera.interface-locale';

type Variables = Record<string, string | number>;
type Message = Readonly<{ 'es-CL': string; en: string }>;

export const messages = {
  'language.label': { 'es-CL': 'Idioma de la interfaz', en: 'Interface language' },
  'language.spanish': { 'es-CL': 'Español', en: 'Spanish' },
  'language.english': { 'es-CL': 'Inglés', en: 'English' },
  'common.close': { 'es-CL': 'Cerrar', en: 'Close' },
  'common.revoke': { 'es-CL': 'Revocar', en: 'Revoke' },
  'common.copy': { 'es-CL': 'Copiar invitación', en: 'Copy invitation' },
  'common.copied': { 'es-CL': 'Copiada', en: 'Copied' },
  'common.readOnly': { 'es-CL': 'Sólo lectura', en: 'Read only' },
  'common.noRevision': { 'es-CL': 'sin revisión', en: 'no revision' },
  'shell.startFailed': { 'es-CL': 'Vera no pudo arrancar.', en: 'VERA could not start.' },
  'shell.serverUnavailable': { 'es-CL': 'Puede que el servidor no esté respondiendo. Se reintenta solo.', en: 'The server may not be responding. VERA will retry automatically.' },
  'shell.reload': { 'es-CL': 'recargar', en: 'reload' },
  'shell.todayTitle': { 'es-CL': 'El día de hoy', en: 'Today' },
  'shell.todayAria': { 'es-CL': 'Ir al día de hoy', en: 'Go to today' },
  'shell.publicCover': { 'es-CL': 'Portada publicada', en: 'Published home page' },
  'shell.goPublicCover': { 'es-CL': 'Ir a la portada publicada', en: 'Go to the published home page' },
  'shell.navigation': { 'es-CL': 'Navegación', en: 'Navigation' },
  'shell.back': { 'es-CL': 'Atrás', en: 'Back' },
  'shell.forward': { 'es-CL': 'Adelante', en: 'Forward' },
  'shell.view': { 'es-CL': 'Vista', en: 'View' },
  'shell.graphOnly': { 'es-CL': 'Sólo el mapa', en: 'Map only' },
  'shell.split': { 'es-CL': 'Mapa y texto', en: 'Map and text' },
  'shell.textOnly': { 'es-CL': 'Sólo el texto', en: 'Text only' },
  'shell.search': { 'es-CL': 'Buscar', en: 'Search' },
  'shell.searchGraph': { 'es-CL': 'Buscar en el grafo', en: 'Search the graph' },
  'shell.searchGraphLower': { 'es-CL': 'buscar en el grafo', en: 'search the graph' },
  'shell.searchLabel': { 'es-CL': 'Buscar', en: 'Search' },
  'shell.closeSearch': { 'es-CL': 'Cerrar búsqueda', en: 'Close search' },
  'shell.insertVoice': { 'es-CL': 'Insertar voz', en: 'Insert voice' },
  'shell.voiceTitle': { 'es-CL': 'Hablar: lo grabado queda en el día de hoy', en: 'Speak: the recording stays in today' },
  'shell.changeTheme': { 'es-CL': 'Cambiar tema', en: 'Change theme' },
  'shell.talkLibrarian': { 'es-CL': 'Hablar con el agente de biblioteca', en: 'Talk to the library agent' },
  'shell.talkNamedLibrarian': { 'es-CL': 'Hablar con {name}', en: 'Talk to {name}' },
  'shell.recordAudio': { 'es-CL': 'Grabar audio', en: 'Record audio' },
  'shell.recordAudioToTranscribe': { 'es-CL': 'Grabar audio para transcribir', en: 'Record audio for transcription' },
  'shell.useLightTheme': { 'es-CL': 'Usar tema claro', en: 'Use light theme' },
  'shell.useDarkTheme': { 'es-CL': 'Usar tema oscuro', en: 'Use dark theme' },
  'shell.mapControls': { 'es-CL': 'Controles del mapa', en: 'Map controls' },
  'shell.hideMapControls': { 'es-CL': 'Ocultar los controles', en: 'Hide map controls' },
  'shell.dimension': { 'es-CL': 'dimensión', en: 'dimension' },
  'shell.proximity': { 'es-CL': 'proximidad', en: 'proximity' },
  'shell.lessReach': { 'es-CL': 'Un salto menos', en: 'One fewer hop' },
  'shell.moreReach': { 'es-CL': 'Un salto más', en: 'One more hop' },
  'shell.lens': { 'es-CL': 'lente', en: 'lens' },
  'shell.links': { 'es-CL': 'Enlaces', en: 'Links' },
  'shell.hybrid': { 'es-CL': 'Híbrida', en: 'Hybrid' },
  'shell.concepts': { 'es-CL': 'Conceptos', en: 'Concepts' },
  'shell.lensMix': { 'es-CL': 'Mezcla entre enlaces y conceptos', en: 'Mix between links and concepts' },
  'shell.showJournal': { 'es-CL': 'Mostrar el diario en foco', en: 'Show focused journal' },
  'shell.autoRotate': { 'es-CL': 'Rotación automática', en: 'Auto rotation' },
  'shell.autoRotateReducedMotion': { 'es-CL': 'Desactivada por la preferencia de reducir movimiento', en: 'Disabled by the reduced motion preference' },
  'shell.reorganize': { 'es-CL': 'Reorganizar esta lente', en: 'Reorganize this lens' },
  'shell.fitMap': { 'es-CL': 'Encuadrar todo el mapa', en: 'Fit the whole map' },
  'shell.copyEmbed': { 'es-CL': 'Copiar incrustación de esta vista', en: 'Copy embed for this view' },
  'shell.trail': { 'es-CL': 'Por dónde se ha pasado', en: 'Navigation trail' },
  'shell.pullRefresh': { 'es-CL': 'Arrastra hacia abajo para actualizar', en: 'Pull down to refresh' },
  'settings.title': { 'es-CL': 'Centro de Vera', en: 'VERA Center' },
  'settings.sections': { 'es-CL': 'Secciones del Centro de Vera', en: 'VERA Center sections' },
  'settings.search': { 'es-CL': 'Buscar ajustes', en: 'Search settings' },
  'settings.searchAria': { 'es-CL': 'Buscar en el Centro de Vera', en: 'Search the VERA Center' },
  'settings.searchEmpty': { 'es-CL': 'Prueba con el nombre de una tarea, una conexión o una sección.', en: 'Try the name of a task, connection, or section.' },
  'settings.section.library': { 'es-CL': 'Biblioteca', en: 'Library' },
  'settings.section.governance': { 'es-CL': 'Gobierno', en: 'Governance' },
  'settings.section.people': { 'es-CL': 'Participantes', en: 'Participants' },
  'settings.section.librarian': { 'es-CL': 'Agente de biblioteca', en: 'Library agent' },
  'settings.section.connections': { 'es-CL': 'Conexiones', en: 'Connections' },
  'settings.section.appearance': { 'es-CL': 'Apariencia', en: 'Appearance' },
  'settings.destination.files': { 'es-CL': 'Archivos', en: 'Files' },
  'settings.destination.filesNote': { 'es-CL': 'Imágenes, audios, documentos y adjuntos', en: 'Images, audio, documents, and attachments' },
  'settings.destination.activity': { 'es-CL': 'Registro de actividad', en: 'Activity log' },
  'settings.destination.activityNote': { 'es-CL': 'Cambios, eliminaciones y restauraciones', en: 'Changes, deletions, and restorations' },
  'settings.destination.diagnostics': { 'es-CL': 'Registro de diagnóstico', en: 'Diagnostics log' },
  'settings.destination.diagnosticsNote': { 'es-CL': 'Errores operativos locales, copia y limpieza', en: 'Local operational errors, copying, and cleanup' },
  'settings.destination.profile': { 'es-CL': 'Mi perfil', en: 'My profile' },
  'settings.destination.profileNote': { 'es-CL': 'Identidad, dispositivos, contacto, recuperación y agentes propios', en: 'Identity, devices, contact, recovery, and personal agents' },
  'settings.destination.directory': { 'es-CL': 'Directorio', en: 'Directory' },
  'settings.destination.directoryNote': { 'es-CL': 'Personas y agentes, autoridad, credenciales, sesiones y roles', en: 'People and agents, authority, credentials, sessions, and roles' },
  'settings.destination.agentNote': { 'es-CL': 'Identidad, personalidad, harness, runtime y territorio', en: 'Identity, personality, harness, runtime, and territory' },
  'settings.destination.runtime': { 'es-CL': 'Constitución y runtime', en: 'Constitution and runtime' },
  'settings.destination.runtimeNote': { 'es-CL': 'Fuentes editables, manifiesto, herramientas y ejecución', en: 'Editable sources, manifest, tools, and execution' },
  'settings.destination.voice': { 'es-CL': 'Voz', en: 'Voice' },
  'settings.destination.voiceNote': { 'es-CL': 'Escuchar con STT y hablar con TTS local', en: 'Listen with STT and speak with local TTS' },
  'settings.destination.sharing': { 'es-CL': 'Espacios compartidos', en: 'Shared spaces' },
  'settings.destination.sharingNote': { 'es-CL': 'Superficies, invitaciones y permisos', en: 'Surfaces, invitations, and permissions' },
  'settings.destination.zotero': { 'es-CL': 'Zotero', en: 'Zotero' },
  'settings.destination.zoteroNote': { 'es-CL': 'Biblioteca, credencial y acceso de lectura o escritura', en: 'Library, credential, and read or write access' },
  'settings.destination.embeds': { 'es-CL': 'Incrustaciones', en: 'Embeds' },
  'settings.destination.embedsNote': { 'es-CL': 'Servidores HTTPS autorizados dentro de las páginas', en: 'HTTPS servers authorized inside pages' },
  'settings.destination.editors': { 'es-CL': 'Editores externos', en: 'External editors' },
  'settings.destination.editorsNote': { 'es-CL': 'Aplicaciones predeterminadas para cada archivo', en: 'Default applications for each file type' },
  'settings.destination.governanceNote': { 'es-CL': 'Objetos, propiedades y relaciones de la biblioteca', en: 'Library objects, properties, and relations' },
  'settings.destination.appearanceNote': { 'es-CL': 'Tema de color, lectura, tipografías y medidas', en: 'Color theme, reading, typography, and measurements' },
  'settings.destination.backup': { 'es-CL': 'Respaldo y traslado', en: 'Backup and transfer' },
  'settings.destination.backupNote': { 'es-CL': 'Exportar o incorporar una biblioteca completa', en: 'Export or import a complete library' },
  'settings.destination.library': { 'es-CL': 'Configurar biblioteca', en: 'Configure library' },
  'settings.destination.libraryNote': { 'es-CL': 'Nombre, perfil y ubicación de datos', en: 'Name, profile, and data location' },
  'settings.destination.updates': { 'es-CL': 'Actualizaciones', en: 'Updates' },
  'settings.destination.updatesNote': { 'es-CL': 'Versión instalada y nueva release de Vera Desktop', en: 'Installed version and new VERA Desktop release' },
  'federation.subscriptionsTitle': { 'es-CL': 'Superficies de otras VERAs', en: 'Surfaces from other VERAs' },
  'federation.subscription.one': { 'es-CL': '{count} suscripción', en: '{count} subscription' },
  'federation.subscription.many': { 'es-CL': '{count} suscripciones', en: '{count} subscriptions' },
  'federation.page.one': { 'es-CL': '{count} página', en: '{count} page' },
  'federation.page.many': { 'es-CL': '{count} páginas', en: '{count} pages' },
  'federation.governanceExplanation': { 'es-CL': 'Aquí gobiernas la suscripción. Sus páginas habitan el grafo y la búsqueda normales con su procedencia visible; leerlas o anotarlas localmente nunca escribe en la VERA fuente.', en: 'This is where you govern the subscription. Its pages live in the regular graph and search with visible provenance; reading or annotating them locally never writes to the source VERA.' },
  'federation.reconcile': { 'es-CL': 'Reconciliar ahora', en: 'Reconcile now' },
  'federation.reconciling': { 'es-CL': 'Reconciliando…', en: 'Reconciling…' },
  'federation.reconcileFailed': { 'es-CL': 'No se pudo reconciliar.', en: 'Could not reconcile.' },
  'federation.autoReconcile': { 'es-CL': 'conciliación automática cada {seconds} s', en: 'automatic reconciliation every {seconds} s' },
  'federation.sourceAddress': { 'es-CL': 'Dirección de la VERA fuente', en: 'Source VERA address' },
  'federation.verifySource': { 'es-CL': 'Probar y guardar origen', en: 'Verify and save source' },
  'federation.verifyingSource': { 'es-CL': 'Comprobando origen…', en: 'Verifying source…' },
  'federation.sourceFailed': { 'es-CL': 'No se pudo comprobar la VERA fuente.', en: 'Could not verify the source VERA.' },
  'federation.stop': { 'es-CL': 'Dejar de seguir', en: 'Stop following' },
  'federation.stopConfirm': { 'es-CL': 'Se olvidará la credencial y terminarán las actualizaciones. La réplica visible queda conservada; tus anotaciones locales no se eliminan.', en: 'The credential will be forgotten and updates will stop. The visible replica is preserved; your local annotations are not deleted.' },
  'federation.operations': { 'es-CL': '{count} operaciones', en: '{count} operations' },
  'federation.outbox': { 'es-CL': 'salida {queued} en espera / {conflicted} en conflicto', en: 'outbox {queued} queued / {conflicted} conflicted' },
  'federation.pairedIdentity': { 'es-CL': 'identidad pareada {participant}', en: 'paired identity {participant}' },
  'federation.sourceFacts': { 'es-CL': 'Fuente {source} · cursor {cursor} · comprobada {checked}', en: 'Source {source} · cursor {cursor} · checked {checked}' },
  'federation.lastSuccess': { 'es-CL': 'exitosa {date}', en: 'successful {date}' },
  'federation.reading': { 'es-CL': 'Leyendo la réplica local…', en: 'Reading the local replica…' },
  'federation.replicaOf': { 'es-CL': '{page} · réplica de {source}', en: '{page} · replica from {source}' },
  'federation.readReplica': { 'es-CL': 'Leer réplica', en: 'Read replica' },
  'federation.annotate': { 'es-CL': 'Anotar localmente', en: 'Annotate locally' },
  'federation.proposalsMode': { 'es-CL': 'Acepta propuestas atribuidas; la fuente decide si ingresan.', en: 'Accepts attributed proposals; the source decides whether they enter.' },
  'federation.localSameTitle': { 'es-CL': 'Existe una página local con el mismo título. Son objetos distintos. {mode}', en: 'A local page has the same title. They are distinct objects. {mode}' },
  'federation.remoteCopy': { 'es-CL': 'Copia federada; no es una página local de esta VERA. {mode}', en: 'Federated copy; it is not a local page of this VERA. {mode}' },
  'federation.withdrawnEmpty': { 'es-CL': 'La fuente retiró la superficie; el contenido de la réplica fue purgado.', en: 'The source withdrew the surface; the replica content was purged.' },
  'federation.empty': { 'es-CL': 'La réplica local no contiene páginas vigentes.', en: 'The local replica contains no current pages.' },
  'federation.readFailed': { 'es-CL': 'No se pudo leer la réplica.', en: 'Could not read the replica.' },
  'federation.retirements': { 'es-CL': 'Retiros comprobados · {count}', en: 'Verified retirements · {count}' },
  'federation.surfaceWithdrawn': { 'es-CL': 'superficie retirada', en: 'surface withdrawn' },
  'federation.leftSelection': { 'es-CL': 'fuera de la selección', en: 'left the selection' },
  'federation.none': { 'es-CL': 'Todavía no sigues ninguna superficie de otra VERA.', en: 'You are not following any surface from another VERA yet.' },
  'federation.invitationFromOther': { 'es-CL': 'Invitación de otra VERA', en: 'Invitation from another VERA' },
  'federation.follow': { 'es-CL': 'Seguir superficie', en: 'Follow surface' },
  'federation.invitedPerson': { 'es-CL': 'la persona invitada', en: 'the invited person' },
  'federation.invalidContract': { 'es-CL': 'la invitación no usa el contrato VERA v1', en: 'the invitation does not use the VERA v1 contract' },
  'federation.acceptFailed': { 'es-CL': 'No se pudo aceptar la invitación.', en: 'Could not accept the invitation.' },
  'federation.shareWithVera': { 'es-CL': 'Compartir con otra VERA', en: 'Share with another VERA' },
  'federation.shareExplanation': { 'es-CL': 'Emite una capacidad para que otra VERA conserve una réplica local. Puedes permitir además propuestas atribuidas; siempre llegan a revisión y nunca escriben directamente.', en: 'Issue a capability so another VERA can keep a local replica. You can also allow attributed proposals; they always require review and never write directly.' },
  'federation.allowContributions': { 'es-CL': ' Permitir contribuciones sujetas a revisión', en: ' Allow contributions subject to review' },
  'federation.invitedIdentity': { 'es-CL': 'Identidad humana invitada', en: 'Invited human identity' },
  'federation.unpaired': { 'es-CL': 'Sin vínculo pareado', en: 'No paired link' },
  'federation.unpairedLower': { 'es-CL': 'sin identidad pareada', en: 'no paired identity' },
  'federation.status.active': { 'es-CL': 'activa', en: 'active' },
  'federation.status.revoked': { 'es-CL': 'revocada', en: 'revoked' },
  'federation.status.expired': { 'es-CL': 'vencida', en: 'expired' },
  'federation.readAndContribute': { 'es-CL': 'lectura + contribución revisada', en: 'read + reviewed contribution' },
  'federation.readOnlyLower': { 'es-CL': 'sólo lectura', en: 'read only' },
  'federation.issued': { 'es-CL': 'emitida {date}', en: 'issued {date}' },
  'federation.expires': { 'es-CL': 'vence {date}', en: 'expires {date}' },
  'federation.used': { 'es-CL': 'usada {date}', en: 'used {date}' },
  'federation.linksUnavailable': { 'es-CL': 'Identidad humana invitada · vínculos no disponibles', en: 'Invited human identity · links unavailable' },
  'federation.createInvitation': { 'es-CL': 'Crear invitación para otra VERA', en: 'Create invitation for another VERA' },
  'federation.createAnother': { 'es-CL': 'Crear otra invitación', en: 'Create another invitation' },
  'federation.invitationsFailed': { 'es-CL': 'No se pudieron leer las invitaciones.', en: 'Could not read the invitations.' },
  'federation.createFailed': { 'es-CL': 'No se pudo crear.', en: 'Could not create.' },
  'federation.once': { 'es-CL': 'Se muestra una sola vez y vence {date}. Envíala por un canal privado.', en: 'It is shown only once and expires {date}. Send it through a private channel.' },
  'federation.confirmIdentity': { 'es-CL': 'Esta invitación afirma que {name} en la VERA fuente corresponde a tu identidad pareada. VERA comprobará el vínculo antes de seguir. ¿Continuar?', en: 'This invitation states that {name} in the source VERA corresponds to your paired identity. VERA will verify the link before following. Continue?' },
} as const satisfies Record<string, Message>;

export type MessageKey = keyof typeof messages;

function storedLocale(): InterfaceLocale {
  try {
    const stored = globalThis.localStorage?.getItem(LOCALE_STORAGE_KEY);
    if (stored === 'es-CL' || stored === 'en') return stored;
  } catch { /* El almacenamiento puede estar vedado; el idioma sigue teniendo fallback. */ }
  return DEFAULT_LOCALE;
}

let selectedLocale: InterfaceLocale = storedLocale();

export function locale(): InterfaceLocale { return selectedLocale; }

export function setLocale(next: InterfaceLocale): void {
  selectedLocale = SUPPORTED_LOCALES.includes(next) ? next : DEFAULT_LOCALE;
  try { globalThis.localStorage?.setItem(LOCALE_STORAGE_KEY, selectedLocale); } catch { /* fallback en memoria */ }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = selectedLocale === 'en' ? 'en' : 'es-CL';
    translateDocument(document);
    document.dispatchEvent(new CustomEvent('vera:locale-changed', { detail: { locale: selectedLocale } }));
  }
}

export function t(key: MessageKey, variables: Variables = {}): string {
  const message = messages[key][selectedLocale] ?? messages[key][DEFAULT_LOCALE];
  return message.replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (_, name: string) => String(variables[name] ?? `{${name}}`));
}

export function translateDocument(root: ParentNode = document): void {
  for (const element of root.querySelectorAll<HTMLElement>('[data-i18n]')) {
    element.textContent = t(element.dataset['i18n'] as MessageKey);
  }
  for (const element of root.querySelectorAll<HTMLElement>('[data-i18n-title]')) {
    element.title = t(element.dataset['i18nTitle'] as MessageKey);
  }
  for (const element of root.querySelectorAll<HTMLElement>('[data-i18n-aria]')) {
    element.setAttribute('aria-label', t(element.dataset['i18nAria'] as MessageKey));
  }
  for (const element of root.querySelectorAll<HTMLInputElement>('[data-i18n-placeholder]')) {
    element.placeholder = t(element.dataset['i18nPlaceholder'] as MessageKey);
  }
}

export function tn(one: MessageKey, many: MessageKey, count: number): string {
  return t(count === 1 ? one : many, { count: formatNumber(count) });
}

export function formatDate(d: Date | number, options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }): string {
  return new Intl.DateTimeFormat(selectedLocale, options).format(d);
}
export function formatDateLong(d: Date | number): string { return formatDate(d, { dateStyle: 'long' }); }
export function formatDateTime(d: Date | number): string {
  return new Intl.DateTimeFormat(selectedLocale, { dateStyle: 'medium', timeStyle: 'short' }).format(d);
}
export function formatRelative(value: number, unit: Intl.RelativeTimeFormatUnit): string {
  return new Intl.RelativeTimeFormat(selectedLocale, { numeric: 'auto' }).format(value, unit);
}
export function formatNumber(n: number, opts?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(selectedLocale, opts).format(n);
}
export function compareText(left: string, right: string): number {
  return left.localeCompare(right, selectedLocale, { numeric: true, sensitivity: 'base' });
}
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${formatNumber(bytes / 1024, { maximumFractionDigits: 1 })} KB`;
  return `${formatNumber(bytes / (1024 * 1024), { maximumFractionDigits: 1 })} MB`;
}

setLocale(selectedLocale);
