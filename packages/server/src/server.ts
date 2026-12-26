// Servidor local de Vera.
//
// Es deliberadamente pequeño: sin framework, sobre el HTTP que trae Node. La
// única entrada de escritura es POST /operations, que valida contra @vera/core
// y sólo entonces persiste. No hay ningún camino que escriba en la base sin
// pasar por ahí.

import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { createReadStream, existsSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { hostname, userInfo } from 'node:os';

import { observeServiceStatuses } from './service-status.ts';
import { appendDiagnostic, clearDiagnostics, readDiagnostics } from './diagnostics.ts';
import {
  composeLibrarianContext,
  composeLibrarianContextReceipt,
  LibrarianContextCursorError,
  librarianContextExposure,
  librarianSelectionReceipt,
} from './librarian-context.ts';

import {
  TESTIMONY_KEY,
  VeraGraph,
  compositionTemplateFor,
  projectTrail,
  readTrail,
  type Trail,
  answersIn,
  listedValues,
  checkInvariants,
  FIELD_KINDS,
  SPECIAL_KIND,
  invert,
  nextToRedo,
  nextToUndo,
  gesturesIn,
  inverseOf,
  namesFromRoles,
  readObjectDeclarations,
  readFieldValue,
  propertyDeclarationForKey,
  readPropertyDeclarations,
  readRelationDeclarations,
  readPropertyNames,
  readQuery,
  referencedTitles,
  canonicalUrl,
  suggestedPathFor,
  titleKey,
  calendarDay,
  writeQuery,
  STARTER_RELATIONS,
  namesFromRelationRoles,
  CHANGE_KINDS as CORE_CHANGE_KINDS,
  CONTRIBUTION_CHANNELS,
} from '@vera/core';
import type {
  Change,
  ContributionChannel,
  ContributionLineage,
  DeclaredBlock,
  Operation,
  OriginEvidence,
  ParticipantId,
  ContributionRelation,
  NeighbourhoodEdge,
  QueryExpression,
} from '@vera/core';
import {
  createRecording,
  foldedOnPage,
  presentationFoldsOnPage,
  loadGraph,
  discardAudio,
  describeMedia,
  listedMedia,
  mediaByHash,
  mediaReferences,
  openStore,
  operationAuthorization,
  placeRecording,
  recordOperation,
  recordMedia,
  recordingById,
  recordings,
  recordingsInPage,
  removeRecording,
  restoreAudio,
  removePublication,
  savePublication,
  saveParticipant,
  saveSite,
  saveWorkspace,
  setFold,
  setPresentationFold,
  setTranscript,
  setSpokenOrigin,
  spokenOriginsOnPage,
  workspaceOf,
  type Store,
  type OperationAuthorization,
} from '@vera/store';
import {
  composeBooklet, composePaper, toPdf,
  type DiagramRenderer, type PdfRenderer,
} from './paper.ts';
import { googleMapEmbedUrl, resolveGoogleMapPoint } from './google-map.ts';
import { HASH, hashBytes, mediaTypeFor, objectPath, putObject, sniffMediaType } from '@vera/store/objects';
import { activityOf } from './activity.ts';
import { forgetSecret, revealSecret, saveSecret, secretsOf, useSecret } from '@vera/store/secrets';
import { clientsSeen, exposuresOf, recordExposure } from '@vera/store/exposures';
import { publicDesignLibrary } from '@vera/store/public-projection';
import { parseDocument } from '@vera/importer/document';
import { extractAcademicPdf } from './academic-pdf.ts';
import {
  SCOPES,
  bearerOf,
  issueCredential,
  listCredentials,
  resolveSecret,
  revokeCredential,
  renameCredential,
  rescopeCredential,
  rotateCredential,
  credentialById,
  scopeRefusal,
  type Credential,
  type Scope,
} from './credentials.ts';
import {
  OAUTH_SCOPES,
  agentsGovernedBy,
  approveOAuthAuthorization,
  beginOAuthAuthorization,
  denyOAuthAuthorization,
  exchangeOAuthCode,
  isOAuthScope,
  pendingOAuthAuthorization,
  pendingOAuthAuthorizations,
  refreshOAuthToken,
  registerOAuthClient,
  revokeOAuthToken,
} from './oauth.ts';
import {
  activateLibrarianConversation,
  addLibrarianProgress,
  activeLibrarianRequestsFor,
  activeLibrarianConversation,
  answerLibrarianRequest,
  cancelLibrarianRequest,
  claimLibrarianRequest,
  closeLibrarianConversation,
  createLibrarianConversation,
  createLibrarianRequest,
  decideLibrarianOperationProposal,
  failLibrarianRequest,
  librarianConversation,
  librarianConversations,
  librarianOperationProposal,
  librarianRequest,
  librarianRequestsInConversation,
  librarianRequestsFor,
  markLibrarianDispatched,
  pendingLibrarianDispatches,
  recoverStaleLibrarianRequests,
  removeLibrarianRequest,
  type LibrarianRequest,
} from './librarian.ts';
import {
  activeOwnerLibrarian,
  eligibleOwnerLibrarians,
  ensureOwnerLibrarian,
  ownerLibrarianHistory,
  replaceOwnerLibrarian,
} from './owner-librarian.ts';
import {
  clearanceForGeneral,
  clearanceForPage,
  ensureTerritoryPolicy,
  pagesWithinClearance,
  territoryAdministration,
  territoryPolicy,
  updateTerritoryPolicy,
  type ClearanceAction,
  type SurfaceDisposition,
  type SurfaceKind,
  type SurfacePermission,
  type TerritoryMode,
} from './library-clearance.ts';
import {
  LIBRARIAN_CAPABILITIES,
  librarianToolInstructions,
  readLibrarianToolCall,
  resemblesLibrarianToolCall,
  runLibrarianTool,
} from './librarian-tools.ts';
import { closeExternalResearch } from './external-research.ts';
import {
  LIBRARIAN_RUNTIME_ID,
  LIBRARIAN_RUNTIME_LABEL,
  activeDialecticGate,
  abandonDialecticGate,
  beginLibrarianRuntimeRun,
  completeDialecticGate,
  dialecticGateForRequest,
  finishLibrarianRuntimeRun,
  formativeChallenge,
  librarianContributionLineageFor,
  librarianResearchQueryFor,
  librarianRequestDispositionFor,
  librarianRequestPrompt,
  librarianRoutineTimeFor,
  librarianRuntimeConfiguration,
  librarianRuntimeRuns,
  openDialecticGate,
  readDialecticDecision,
  reopenDialecticGate,
  reserveDialecticGate,
  saveLibrarianRuntimeConfiguration,
  type LibrarianExecutionAdapter,
  type LibrarianRuntimePermission,
  type LibrarianRuntimeStatus,
} from './librarian-runtime.ts';
import type { Reading } from './model.ts';
import {
  createOperationReviewProposal,
  decideOperationReviewProposal,
  operationReviewProposal,
  operationReviewProposals,
} from './operation-proposals.ts';
import { entityResolutionCandidates } from './entity-resolution.ts';
import {
  canReadCollective,
  canWriteCollective,
  collectiveGovernanceView,
  collectiveRoles,
  ensureInstanceProfile,
  instanceLibraryName,
  inspectCollectiveInvitation,
  inviteToCollective,
  isCollectiveAdministrator,
  redeemCollectiveInvitation,
  renameInstanceLibrary,
  revokeCollectiveInvitation,
  revokeCollectiveRole,
  revokeCollectiveSessions,
  type CollectiveRole,
  type InstanceProfile,
  type InvitableCollectiveRole,
} from './instance-governance.ts';
import { identityPolicy, updateIdentityPolicy } from './identity-policy.ts';
import {
  canonicalParticipant,
  declareParticipant,
  eraseEmptyParticipant,
  participantAliases,
  participantSummaries,
  reconcileParticipants,
  renameParticipant,
  suspendParticipant,
} from './participant-identities.ts';
import {
  addHumanContactPoint,
  beginHumanContactVerification,
  cancelHumanContactVerification,
  humanIdentityProfile,
  renameRegisteredDevice,
  revokeHumanContactPoint,
  revokeRegisteredDevice,
  revokeHumanSession,
  verifyHumanContactPoint,
} from './human-identity-profile.ts';
import { approvePortableIdentityIntent } from './portable-human-identity.ts';
import {
  activeManifest,
  activateManifest,
  agentAdministration,
  buildManifest,
  chooseConstitutionSources,
  establishAgentPrincipal,
  humanPrincipal,
  reportRuntimeReceipt,
  reissueActiveManifestIdentity,
  type AgentRuntimeStatus,
  type ConstitutionRole,
} from './agent-manifests.ts';
import {
  ask,
  readPage,
  mergeReadings,
  modelPresence,
  processingModels,
  isLocalOllamaEndpoint,
  proposeHierarchy,
  MOST_PASSES,
  READABLE_CHARS,
  STARTER_TYPES,
} from './model.ts';
import { relevantConcepts, type ConceptCandidate } from './ontology-context.ts';
import { STARTER_OBJECT_DEFINITIONS } from './starter-governance.ts';
import { LOCAL_MODEL, LOCAL_MODEL_NAME, promptFor, readAnswer } from './answer.ts';
import {
  arrangePictos,
  composePictos,
  generatePictos,
  jsonFromProcessBlock,
  understandPictos,
  validatePictosMeaning,
  validatePictosPlan,
} from './pictos-process.ts';
import { runRemoteProcess, type ProcessConnection } from './remote-process.ts';
import { formalizationOf, mentionsOf } from './mentions.ts';
import { CLIENT_KEY, CONNECTIONS_KIND, connectionsPage } from './mcp-page.ts';
import { mcpConnect } from './mcp-connect.ts';
import {
  confinementOf,
  confinements,
  discardRequests,
  fenceRefusal,
  grantConfinement,
  withdrawConfinement,
} from './confinement.ts';
import {
  BIBLIOGRAPHY_NAMES,
  blocksFor,
  propertiesFor,
  servicePages,
  titleFor,
} from './services.ts';
import { children, item, search, whoami, type ZoteroItem } from './zotero.ts';
import { propertiesForClip, readClipReference } from './clip-reference.ts';
import { clipContentChanges } from './clip-content.ts';
import { youtubeTranscript, youtubeTranscriptChoices } from './youtube-transcript.ts';
import { readLinks, urlsIn } from './process.ts';
import { describeStructure, readingPasses, readStructure } from './structure.ts';
import { describePlan, planTabularity } from './tabularity.ts';
import { transcribeAudio, type Transcription } from './transcribe.ts';
import type { SpeechSynthesizer } from './speech.ts';
import type { VoiceConfiguration, VoiceRuntimePaths } from './voice-configuration.ts';
import { renderPage } from '@vera/store/projection';
import {
  p5FrameDocument,
  p5RuntimePath,
  projectPublicSiteAtomically,
} from '@vera/store/public-projection';
import { makeVeraFile, readVeraFile } from './vera-file.ts';
import {
  administrationOf,
  addSharedSpaceCriterion,
  changeGrantPermissions,
  createSharedProposal,
  createSharedSpace,
  decideSharedProposal,
  deleteInvitation,
  deleteSharedSpace,
  includeManualPage,
  inspectInvitation,
  inviteToSpace,
  DEFAULT_INVITATION_LIFETIME,
  pageBelongsToSharedSpace,
  propertyMatchesSharedSpaceCriterion,
  redeemInvitation,
  removeManualPage,
  removeSharedSpaceCriterion,
  revokeGrant,
  revokeInvitation,
  revokeParticipantSessions,
  sharedSpaceBySlug,
  sharedProposal,
  proposalsForSpace,
  sharedSpaces,
  updateSharedSpace,
  withdrawSharedSpace,
  type InvitationProofMode,
  type SharedPermission,
} from './shared-spaces.ts';
import { surfaceManifest } from './federated-surface.ts';
import {
  changesForSurface,
  admitFederatedParticipant,
  federationConvergenceRounds,
  federationInvitations,
  federationIdentityLinks,
  federationProposalOutbox,
  federationSubscription,
  federationSubscriptions,
  followFederatedSurface,
  flushFederatedProposalOutbox,
  issueFederationInvitation,
  refreshFederatedSurface,
  replaceFederatedSourceOrigin,
  replicaMedia,
  replicaPages,
  replicaRetirements,
  resolveFederatedProposalConflict,
  resolveFederationInvitation,
  revokeFederationInvitation,
  queueFederatedProposal,
  deliverFederatedProposalOutbox,
  snapshotForSurface,
  stopFederatedSurface,
  type FederationPermission,
} from './federated-subscription.ts';
import {
  authenticationOptions,
  authenticatorForSession,
  beginDeviceEnrollment,
  ceremonyFor,
  finishAuthentication,
  finishRegistration,
  issueSession,
  participantForSession,
  registrationOptions,
  replaceHumanAccess,
  revokeSession,
  sessionIdForSecret,
} from './human-auth.ts';
import { completeOwnerBootstrapIfDue } from './owner-bootstrap.ts';
import {
  createPageShare,
  pageShares,
  resolvePageShare,
  revokePageShare,
} from './page-shares.ts';

const CHANGE_KINDS = new Set<string>(CORE_CHANGE_KINDS);

/*
 * Cuántas páginas viajan en una respuesta.
 *
 * Una pregunta puede seleccionar dos mil, y ninguna pantalla las lee. Se manda un
 * tramo y se dice cuántas quedaron fuera: recortar en silencio convertiría «hay
 * doscientas» en «hay doscientas y son éstas».
 */
const MOST_ANSWERS = 200;

/**
 * La lectura pública no suplanta a una persona del grafo.
 *
 * Es una identidad de frontera: sirve para decidir y auditar el alcance de una
 * petición, pero no se admite como participante ni puede firmar operaciones.
 */
const ANYBODY = 'participant:anybody' as ParticipantId;

// Del dominio y no repetida aquí: una lista copiada es una lista que se queda
// atrás el día que el vocabulario crece, y el borde HTTP rechazaría por
// desconocido algo que @vera/core acepta.
const CHANNELS: ReadonlySet<string> = new Set<string>(CONTRIBUTION_CHANNELS);

/** Propiedades nombradas por una consulta, sin descargar la ficha completa. */
const propertyKeysInQuery = (expression: QueryExpression): string[] => {
  if (expression.kind === 'PropertyTerm') return [expression.key];
  if (expression.kind === 'NotTerm') return propertyKeysInQuery(expression.operand);
  if (expression.kind === 'AndTerm' || expression.kind === 'OrTerm') {
    return [...new Set(expression.operands.flatMap(propertyKeysInQuery))];
  }
  return [];
};

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.md': 'text/markdown; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  // Las fuentes las sirve Vera. Sin su tipo declarado viajan como binario
  // cualquiera, y aunque el navegador suele tragárselo por el `format()` del
  // @font-face, no hay razón para servir algo diciendo que no se sabe qué es.
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
};

/*
 * Cuánto puede guardarse cada archivo del cliente.
 *
 * Sin decirlo, el navegador lo decide por su cuenta con una heurística, y una
 * Vera instalada como aplicación puede quedarse corriendo una versión de hace
 * días sin ninguna forma de enterarse. Que el código nuevo llegue a quien ya la
 * tiene abierta no es una optimización: es la diferencia entre arreglar algo y
 * que el arreglo exista sólo en el repositorio.
 *
 * La regla es el prefijo, no la forma del nombre. Todo lo que vite compila cae
 * en `/build/` con una huella en el nombre: no puede cambiar de contenido sin
 * cambiar de ruta, así que guardarlo un año no puede servir nunca una versión
 * equivocada. Fuera de ahí —el index, el manifiesto, el propio service worker,
 * los iconos, las fuentes— los nombres se repiten entre versiones, y por eso
 * hay que volver a preguntar por ellos cada vez.
 */
const FINGERPRINTED = '/build/';
const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'no-cache';

export interface ServerOptions {
  databasePath: string;
  /** Registro operativo local y purgable; nunca forma parte del corpus. */
  diagnosticLogPath?: string;
  /** Raíz de archivos estáticos del cliente. */
  webRoot?: string;
  /** Almacén de objetos direccionado por hash, donde viven los binarios. */
  objectsRoot?: string;
  /** Voz local derivada: no escribe en el grafo ni abandona la máquina. */
  speech?: SpeechSynthesizer;
  /** Activación, diagnóstico y ejecución gobernada de STT/TTS. */
  voiceConfiguration?: VoiceConfiguration;
  /** Transcripción efímera inyectable; producción usa la configuración local. */
  transcribe?: (audio: Uint8Array) => Promise<Transcription>;
  owner?: { id: ParticipantId; name: string };
  /** Perfil de una instancia nueva. Un corpus existente nunca cambia por configuración. */
  instanceProfile?: InstanceProfile;
  /**
   * En qué puerto quedó escuchando, para poder decirlo.
   *
   * El servidor no lo necesitaba: lo abre `listen` y quien maneja una petición
   * nunca se lo pregunta. Hace falta para la página de la puerta, que tiene que
   * dictar el `VERA_URL` que va en el formulario de cada IA, y ese valor no se
   * puede adivinar desde dentro de un manejador.
   */
  port?: number;
  librarianHook?: { url: string; token: string };
  /** Entrega fuera de Vera el código que prueba control de un contacto. */
  contactVerification?: {
    deliver(message: { contact: string; value: string; code: string; expiresAt: number }): Promise<void>;
  };
  /** Conexiones gobernadas que una fuente /proceso puede nombrar sin ver su secreto. */
  processConnections?: Record<string, ProcessConnection>;
  /**
   * Por dónde se alcanza esta Vera desde otro equipo, si alguien lo declaró.
   *
   * Vera escucha en loopback y quien la publica elige el frente. Esa dirección
   * la sabe quien la configuró; el proceso que corre detrás no.
   */
  reachableAt?: string;
  /** Credencial cifrada para una puerta MCP lanzada por ssh. No contiene el secreto. */
  remoteMcpCredential?: { client: string; file: string; name: string };
  /** Sitio estático que esta instancia publica, si su dueño lo configuró. */
  publicSite?: { title: string; canonicalDomain: string };
  /**
   * Desafíos públicos que prueban a Google que esta instancia gobierna el
   * dominio de su Connected App. No son credenciales y pueden rotarse sin
   * cambiar la identidad OAuth ni el corpus.
   */
  googleConnectedAppsVerificationTokens?: readonly string[];
  /** Origen loopback de la única ruta MCP expuesta por el dominio público. */
  publicMcpOrigin?: string;
  /** Origen que la instancia debe sondear para comprobar su propia puerta MCP. */
  mcpStatusOrigin?: string;
  /** Endpoint público que demuestra identidad y versión de Vera Conecta. */
  conectaHealthUrl?: string;
  /** Puerta MCP autenticada embebida por Vera Desktop para el relay saliente. */
  localMcpHandler?: (request: IncomingMessage, response: ServerResponse) => void | Promise<void>;
  /** Directorio estable que Tailscale Serve o el alojamiento público sirven. */
  publicOutput?: string;
  /** Iconos y manifiesto que acompañan a la proyección pública. */
  publicBranding?: string;
  /** Puerto loopback que sirve sólo la proyección, para una vista previa privada. */
  publicPreviewPort?: number;
  /** Dirección privada que el dueño puede abrir para ver esa proyección. */
  publicPreviewUrl?: string;
  /** Compositor local provisto por el cliente nativo (Electron en Desktop). */
  pdfRenderer?: PdfRenderer;
  /** Mermaid local provisto por el cliente nativo, sin navegador externo. */
  diagramRenderer?: DiagramRenderer;
  /**
   * Cadencia de conciliación federada en segundo plano. Ausente o cero la
   * desactiva; producción la declara de forma explícita para que los tests y
   * herramientas efímeras no abran red por sorpresa.
   */
  federationAutoReconcileIntervalMs?: number;
}

export interface VeraServer {
  handle(request: IncomingMessage, response: ServerResponse): void;
  /** La misma aplicación, atravesando obligatoriamente la frontera pública. */
  handlePublic(request: IncomingMessage, response: ServerResponse): void;
  graph: VeraGraph;
  store: Store;
  close(): void;
}

interface SubmitBody {
  originId?: unknown;
  participant?: unknown;
  channel?: unknown;
  evidence?: unknown;
  lineage?: unknown;
  /** Última revisión del bloque observada por quien intenta reescribirlo. */
  ifRevision?: unknown;
  /** La herramienta estrecha puede pedir un límite adicional aunque la credencial sea amplia. */
  ownOnly?: unknown;
  change?: unknown;
}

interface SubmitBatchBody {
  originId?: unknown;
  participant?: unknown;
  changes?: unknown;
  /**
   * Secuencia global sobre la que se preparó el lote.
   *
   * Opcional para conservar los lotes existentes. Una aceptación externa la
   * envía siempre: si Vera avanzó entretanto, el servidor rechaza el lote
   * completo y obliga a conciliar sobre estado fresco.
   */
  expectedSequence?: unknown;
  /** Canal paralelo a cada cambio. Ausente conserva el lote antiguo: todo tecleado. */
  channels?: unknown;
  /** Linaje paralelo a cada cambio. Ausente conserva autoría directa. */
  lineages?: unknown;
  /** Precondiciones por bloque para las ediciones incluidas en el lote. */
  ifRevisions?: unknown;
}

interface LibrarianOutputBlockInput {
  key: string;
  page?: string;
  parent?: string;
  position?: number;
  content: string;
}

interface LibrarianRemovalInput {
  subject: string;
  reason: string;
}

// Una migración ontológica puede tocar una clave usada en más de mil sujetos.
// El lote sigue acotado, pero el límite debe permitir que el renombrado sea
// realmente atómico en una biblioteca de este tamaño.
const MAX_BATCH_CHANGES = 5_000;
const MAX_BATCH_BYTES = 8 * 1024 * 1024;

/** Quién resultó ser quien escribe, y por qué canal se registra lo que escriba. */
interface Submitter {
  participant: ParticipantId;
  channel: ContributionChannel | null;
  credential: Credential | null;
}

/**
 * Congela la concesión que abrió la puerta, sin confundirla con la mano que
 * firma. No contiene el secreto. Si la credencial nació de OAuth, conserva
 * además el cliente y la concesión concretos que existían en ese instante.
 */
function authorizationForCredential(
  store: Store,
  credential: Credential | null,
): OperationAuthorization | null {
  if (credential === null) return null;
  const oauth = store.db.prepare(`SELECT g.id AS grant_id,c.id AS client_id,c.name AS client_name
    FROM oauth_grants g JOIN oauth_clients c ON c.id=g.client_id
    WHERE g.credential_id=? LIMIT 1`).get(credential.id) as {
      grant_id: string; client_id: string; client_name: string;
    } | undefined;
  return {
    credentialId: credential.id,
    credentialLabel: credential.label,
    scopes: [...credential.scopes],
    authorizedBy: credential.issuedBy,
    oauthGrantId: oauth?.grant_id ?? null,
    oauthClientId: oauth?.client_id ?? null,
    oauthClientName: oauth?.client_name ?? null,
    recordedAt: Date.now(),
  };
}

/**
 * Decide quién está escribiendo.
 *
 * @invariant IdentityComesFromTheCredential. Con credencial, el participante
 * sale de ella; lo que el cuerpo diga sólo puede coincidir o ser rechazado.
 * Nunca se honra una identidad distinta de la que la credencial nombra.
 *
 * En una instancia personal se conserva la compatibilidad local: sin sesión ni
 * credencial se asume al dueño. En una colectiva esa ausencia no identifica a
 * nadie y se rechaza. En ambos perfiles una credencial de agente sólo firma como
 * el participante que nombra.
 */
function authorise(
  store: Store,
  graph: VeraGraph,
  header: string | undefined,
  humanSession: string | null,
  profile: InstanceProfile,
  claimed: unknown,
  changeKind: string,
): { error: string; status: number } | Submitter {
  const secret = bearerOf(header);

  if (secret === null) {
    const participant = humanSession ?? (profile === 'personal' ? graph.owner : null);
    if (participant === null) {
      return { error: 'hace falta una sesión humana activa', status: 401 };
    }
    if (profile === 'collective' && !canWriteCollective(store, participant)) {
      return { error: 'esta identidad no tiene autoridad editorial en la instancia', status: 403 };
    }
    if (typeof claimed === 'string' && claimed !== '' && claimed !== participant) {
      return {
        status: 403,
        error:
          `esta sesión sólo escribe como ${participant}. ` +
          `Para escribir como ${claimed} hace falta su credencial.`,
      };
    }
    return { participant, channel: null, credential: null };
  }

  const resolved = resolveSecret(store, secret);
  if (!resolved.ok) return { error: resolved.detail, status: 401 };

  const credential = resolved.credential;
  if (typeof claimed === 'string' && claimed !== '' && claimed !== credential.participant) {
    return {
      status: 403,
      error: `la credencial escribe como ${credential.participant}, no como ${claimed}`,
    };
  }

  const refusal = scopeRefusal(credential, changeKind);
  if (refusal !== null) return { error: refusal, status: 403 };

  // @invariant ChannelFollowsParticipantKind: el canal se deriva de qué es quien
  // escribe, no se lee del cuerpo. Un agente no puede presentar su generación
  // como texto tecleado ni aunque lo pida.
  const kind = graph.participant(credential.participant)?.kind;
  return {
    participant: credential.participant,
    channel: kind === 'agent' ? 'agent_generation' : null,
    credential,
  };
}

const EXCERPT = 140;

/** La revisión canónica más reciente que tocó un bloque. */
function latestBlockRevision(graph: VeraGraph, block: string): string | null {
  return graph.revisions().filter((revision) => revision.block === block).at(-1)?.operation ?? null;
}

/**
 * Los bloques en orden de lectura y con profundidad explícita.
 *
 * La profundidad viaja porque un tramo puede comenzar dentro de un subárbol:
 * si sólo llevara `parent`, el cliente no podría reconstruir una sangría cuyo
 * padre quedó en la página anterior del cursor.
 */
function orderedPageBlocks(
  graph: VeraGraph,
  page: string,
  root: string | null,
): { block: ReturnType<VeraGraph['blocksOf']>[number]; depth: number }[] | null {
  const blocks = graph.blocksOf(page);
  if (root !== null && !blocks.some((block) => block.stableId === root)) return null;
  const children = new Map<string | null, typeof blocks>();
  for (const block of blocks) {
    const kin = children.get(block.parent) ?? [];
    kin.push(block);
    children.set(block.parent, kin);
  }
  for (const kin of children.values()) kin.sort((a, b) => a.position - b.position);

  const ordered: { block: (typeof blocks)[number]; depth: number }[] = [];
  const walk = (parent: string | null, depth: number): void => {
    for (const block of children.get(parent) ?? []) {
      ordered.push({ block, depth });
      walk(block.stableId, depth + 1);
    }
  };
  if (root === null) walk(null, 0);
  else {
    const named = blocks.find((block) => block.stableId === root);
    if (named === undefined) return null;
    ordered.push({ block: named, depth: 0 });
    walk(named.stableId, 1);
  }
  return ordered;
}

function boundedInteger(value: string | null, fallback: number, most: number): number {
  if (value === null || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) ? Math.max(0, Math.min(most, parsed)) : fallback;
}

/** Sólo la forma exacta nombra infraestructura diaria reservada. */
function isLibrarianDailyRootId(id: string): boolean {
  return /^block:librarian-daily:\d{4}-\d{2}-\d{2}:[^:]+$/.test(id);
}

function agentMutationPrecondition(
  graph: VeraGraph,
  who: Submitter,
  change: Change,
  expected: unknown,
  ownOnly: boolean,
): { status: number; reason: string; current?: { revision: string | null; content: string } } | null {
  const participant = graph.participant(who.participant);
  const ownDailyRootSuffix = `:${who.participant.replace(/^participant:/, '')}`;
  const canonicalDailyHeading = participant === undefined ? null : `**Bitácora de ${participant.name}:**`;
  const repairsOwnDailyHeading =
    change.kind === 'edit_block' &&
    isLibrarianDailyRootId(change.block) &&
    change.block.endsWith(ownDailyRootSuffix) &&
    canonicalDailyHeading !== null &&
    change.content === canonicalDailyHeading;
  if (
    (change.kind === 'edit_block' || change.kind === 'move_block' || change.kind === 'remove_block') &&
    who.credential !== null &&
    participant?.kind === 'agent' &&
    isLibrarianDailyRootId(change.block) &&
    !repairsOwnDailyHeading
  ) {
    return {
      status: 403,
      reason: 'la raíz diaria de una bitácora de agente es infraestructura reservada; sólo se intervienen sus descendientes',
    };
  }
  if (
    (change.kind !== 'edit_block' && change.kind !== 'move_block') ||
    who.credential === null ||
    graph.participant(who.participant)?.kind !== 'agent'
  ) return null;

  const block = graph.block(change.block);
  if (block === undefined) return { status: 404, reason: 'el bloque ya no existe' };
  const hand = graph.authorship(change.block);
  if (ownOnly && hand?.participant !== who.participant) {
    return {
      status: 403,
      reason:
        `el texto vigente de ${change.block} pertenece a ${hand?.participant ?? 'una autoría desconocida'}. ` +
        'Esta herramienta estrecha sólo permite a un agente corregir o mover bloques cuya autoría vigente es propia.',
    };
  }
  if (typeof expected !== 'string' || expected.trim() === '') {
    return {
      status: 428,
      reason: `${change.kind === 'move_block' ? 'mover' : 'editar'} un bloque como agente exige ifRevision, obtenida al leer la página`,
    };
  }
  const revision = latestBlockRevision(graph, change.block);
  if (revision !== expected) {
    return {
      status: 409,
      reason: `conflicto de revisión: se leyó ${expected}, pero ${change.block} está en ${revision ?? 'ninguna revisión'}`,
      current: { revision, content: block.content },
    };
  }
  return null;
}

/**
 * Un retiro no puede borrar una versión que quien lo pidió nunca alcanzó a ver.
 *
 * Esta guarda es independiente de la identidad del participante: la interfaz
 * humana y los agentes deben recibir el mismo conflicto antes de que el lote
 * de descarte toque el grafo de prueba.
 */
function blockRemovalPrecondition(
  graph: VeraGraph,
  change: Change,
  expected: unknown,
): { status: number; reason: string; current?: { revision: string | null; content: string } } | null {
  if (change.kind !== 'remove_block') return null;
  const block = graph.block(change.block);
  if (block === undefined) return { status: 404, reason: 'el bloque ya no existe' };
  if (typeof expected !== 'string' || expected.trim() === '') {
    return {
      status: 428,
      reason: `retirar ${change.block} exige su revisión vigente`,
    };
  }
  const revision = latestBlockRevision(graph, change.block);
  if (revision !== expected) {
    return {
      status: 409,
      reason: `conflicto de revisión: se leyó ${expected}, pero ${change.block} está en ${revision ?? 'ninguna revisión'}`,
      current: { revision, content: block.content },
    };
  }
  return null;
}

/**
 * Detecta cuando una identidad agente intenta esconder varios nodos de outline
 * dentro del texto de un solo bloque.
 *
 * Un bloque puede contener prosa multilínea, tablas o código. Lo que no puede
 * contener es una cabecera o ítem Markdown acompañado de otra unidad
 * estructural: eso debe viajar como bloques separados unidos por parent. Los
 * fences se omiten para que un ejemplo de sintaxis siga siendo texto, no árbol.
 */
function flattenedAgentOutline(content: string): boolean {
  let fenced = false;
  const visible: string[] = [];
  for (const line of content.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (!fenced && line.trim() !== '') visible.push(line);
  }
  const structural = visible.filter((line) =>
    /^\s{0,3}#{1,6}\s+\S/.test(line) ||
    /^\s*(?:[-+*]|\d+[.)])\s+\S/.test(line));
  return structural.length >= 2 || (structural.length === 1 && visible.length >= 2);
}

function agentStructureRefusal(
  graph: VeraGraph,
  who: Submitter,
  change: Change,
): string | null {
  if (
    who.credential === null ||
    graph.participant(who.participant)?.kind !== 'agent' ||
    (change.kind !== 'create_block' && change.kind !== 'edit_block') ||
    !flattenedAgentOutline(change.content)
  ) return null;
  return 'una identidad agente no puede guardar un outline Markdown dentro de un solo bloque. ' +
    'Separa cada título, ítem y afirmación en create_block y expresa la jerarquía con parent y position.';
}

/** Una línea legible del bloque, sin arrastrar transcripciones enteras. */
function excerpt(content: string): string {
  const flat = content.replace(/\s+/g, ' ').trim();
  return flat.length <= EXCERPT ? flat : `${flat.slice(0, EXCERPT).trimEnd()}…`;
}

const regexEscape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** La grafía portable que escriben los bloques, sin perder el nombre humano. */
function portableMediaPath(fileName: string): { path: string; name: string } | null {
  const clean = fileName.trim().replace(/^.*[\\/]/, '').replace(/[^\p{L}\p{N}._ -]/gu, '_');
  if (clean === '' || clean === '.' || clean === '..') return null;
  return { path: `../assets/${clean}`, name: clean };
}

function mediaFamily(mediaType: string): 'image' | 'audio' | 'pdf' | 'document' | null {
  if (mediaType.startsWith('image/')) return 'image';
  if (mediaType.startsWith('audio/')) return 'audio';
  if (mediaType === 'application/pdf') return 'pdf';
  if (mediaType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mediaType === 'application/rtf' || mediaType === 'text/rtf' ||
    mediaType === 'text/plain' || mediaType === 'text/markdown') return 'document';
  return null;
}

/** Reescribe las dos grafías que Vera reconoce para una ruta con blancos. */
function renameMediaPaths(content: string, paths: readonly string[], next: string): string {
  let rewritten = content;
  const destination = next.replace(/ /g, '%20');
  for (const path of paths) {
    rewritten = rewritten.split(path).join(destination);
    rewritten = rewritten.split(path.replace(/ /g, '%20')).join(destination);
  }
  return rewritten;
}

/**
 * Retira una incrustación, no sólo sus bytes.
 *
 * Primero quita las formas Markdown y HTML completas; al final limpia cualquier
 * referencia desnuda que haya quedado. Así borrar desde el catálogo no deja un
 * `![texto]()` roto en el bloque ni un enlace que apunta a ninguna parte.
 */
function removeMediaPaths(content: string, paths: readonly string[]): string {
  let rewritten = content;
  let touched = false;
  for (const path of paths) {
    for (const spelling of new Set([path, path.replace(/ /g, '%20')])) {
      const target = regexEscape(spelling);
      const next = rewritten
        .replace(new RegExp(`!?\\[[^\\]]*\\]\\(\\s*<?${target}>?(?:\\s+["'][^"']*["'])?\\s*\\)`, 'g'), '')
        .replace(new RegExp(`<(?:img|source)\\b[^>]*(?:src|href)=["']${target}["'][^>]*>`, 'gi'), '')
        .replace(new RegExp(`<(?:audio|video|iframe|a)\\b[^>]*(?:src|href)=["']${target}["'][^>]*>[\\s\\S]*?<\\/(?:audio|video|iframe|a)>`, 'gi'), '')
        .split(spelling).join('');
      if (next !== rewritten) touched = true;
      rewritten = next;
    }
  }
  // Un bloque que no menciona el archivo debe volver byte por byte igual. La
  // antigua limpieza final aplicaba `trim()` a todo el corpus y convertía una
  // acción del almacén en ediciones textuales ajenas al archivo retirado.
  return touched ? rewritten : content;
}

/** Valida la forma del cuerpo antes de dejarlo entrar al dominio. */
/**
 * A qué página tocó un cambio.
 *
 * Lo pregunta `GET /ops`, y es lo que convierte una lista de identificadores en
 * una respuesta útil: quien lleva un cursor quiere saber si lo que pasó le pasó a
 * la página que tiene delante. @guarantee KnowingIsCheapAndTakingIsNot.
 *
 * `pageOf` resuelve un bloque a su página, y puede no saber: un `remove_block` se
 * pregunta cuando el bloque ya no está. Se contesta nulo, que quien pregunta sabe
 * leer como «no se puede saber» y no como «ninguna».
 */
export function pageTouchedBy(
  change: Change,
  subjectId: string | null,
  pageOf: (block: string) => string | undefined,
): string | null {
  switch (change.kind) {
    case 'create_page':
      return subjectId;
    case 'rename_page':
    case 'set_page_visibility':
    case 'recover_page_origin':
    case 'remove_page':
      return change.page;
    case 'create_block':
    case 'move_block':
      return change.page;
    case 'edit_block':
    case 'remove_block':
    case 'set_block_gloss':
      return pageOf(change.block) ?? null;
    case 'set_property':
    case 'remove_property':
      // Una propiedad cuelga de una página o de un bloque, y sólo de uno de los dos.
      return change.page ?? (change.block === undefined ? null : (pageOf(change.block) ?? null));
    default:
      return null;
  }
}

function clearanceRefusalForChange(store: Store, graph: VeraGraph, participant: string,
  change: Change): string | null {
  if (
    graph.participant(participant)?.kind === 'agent' &&
    change.kind === 'remove_page' &&
    graph.blocksOf(change.page).some((block) => isLibrarianDailyRootId(block.stableId))
  ) return 'una identidad agente no puede retirar una página que contiene una raíz diaria reservada';
  if (change.kind === 'create_page') {
    const decision = clearanceForGeneral(store, participant, 'contribute');
    return decision.outcome === 'granted' ? null : decision.explanation;
  }
  const action: ClearanceAction = change.kind === 'create_block' || change.kind === 'create_crossing'
    ? 'contribute'
    : change.kind === 'set_page_visibility' ? 'publish' : 'edit';
  const pages = new Set<string>();
  if (change.kind === 'create_crossing') {
    pages.add(change.fromPage);
    pages.add(change.toPage);
  } else if (change.kind === 'edit_crossing') {
    const crossing = graph.crossing(change.crossing);
    if (crossing === undefined) return null;
    pages.add(crossing.fromPage);
    if (crossing.toPage !== null) pages.add(crossing.toPage);
  } else if (change.kind === 'move_block') {
    const held = graph.block(change.block);
    if (held === undefined) return null;
    pages.add(held.page);
    pages.add(change.page);
  } else {
    const page = pageTouchedBy(change, null, (block) => graph.block(block)?.page);
    if (page === null) return null;
    pages.add(page);
  }
  for (const page of pages) {
    const decision = clearanceForPage(store, graph, participant, page, action);
    if (decision.outcome === 'refused') return decision.explanation;
  }
  return null;
}

function readChange(value: unknown): { error: string } | { change: Change } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { error: 'change must be an object' };
  const raw = value as Record<string, unknown>;
  const kind = raw['kind'];
  if (typeof kind !== 'string' || !CHANGE_KINDS.has(kind)) {
    return { error: `change.kind must be one of ${[...CHANGE_KINDS].join(', ')}` };
  }
  const string = (field: string): boolean => typeof raw[field] === 'string';
  const optionalString = (field: string): boolean => raw[field] === undefined || typeof raw[field] === 'string';
  const nullableString = (field: string): boolean => raw[field] === null || typeof raw[field] === 'string';
  const position = (): boolean => Number.isSafeInteger(raw['position']) && Number(raw['position']) >= 0;
  let valid = false;
  switch (kind) {
    case 'create_page': valid = string('title') && ['private', 'public'].includes(String(raw['visibility'])) && optionalString('stableId'); break;
    case 'recover_page_origin': valid = string('page') && Number.isSafeInteger(raw['originCreatedAt']); break;
    case 'rename_page': valid = string('page') && string('title'); break;
    case 'set_page_visibility': valid = string('page') && ['private', 'public'].includes(String(raw['visibility'])); break;
    case 'remove_page': valid = string('page'); break;
    case 'create_block': valid = string('page') && nullableString('parent') && position() && string('content') &&
      optionalString('stableId') && optionalString('crossing'); break;
    case 'edit_block': valid = string('block') && string('content'); break;
    case 'move_block': valid = string('block') && string('page') && nullableString('parent') && position() && optionalString('crossing'); break;
    case 'remove_block': valid = string('block'); break;
    case 'set_block_gloss': valid = string('block') && string('content'); break;
    case 'create_crossing': valid = string('fromPage') && string('toPage') && string('content') && optionalString('stableId') &&
      (raw['term'] === undefined || nullableString('term')); break;
    case 'edit_crossing': valid = string('crossing') && string('content') && (raw['term'] === undefined || nullableString('term')); break;
    case 'set_property': valid = string('propertyKey') && string('propertyValue') &&
      ((string('page') && raw['block'] === undefined) || (string('block') && raw['page'] === undefined)); break;
    case 'remove_property': valid = string('propertyKey') &&
      ((string('page') && raw['block'] === undefined) || (string('block') && raw['page'] === undefined)); break;
  }
  return valid ? { change: raw as unknown as Change } : { error: `${kind} has malformed or missing fields` };
}

function readOperation(body: SubmitBody): { error: string } | {
  originId: string;
  channel: ContributionChannel;
  evidence?: OriginEvidence;
  lineage?: ContributionLineage;
  change: Change;
} {
  if (typeof body.originId !== 'string' || body.originId === '') {
    return { error: 'originId must be a non-empty string' };
  }
  // `participant` ya no se exige ni se cree: quien escribe lo decide authorise()
  // a partir de la credencial. Si el cuerpo lo trae, es una afirmación que se
  // comprueba, y afirmarlo distinto se rechaza allí (@invariant
  // IdentityComesFromTheCredential).
  if (body.participant !== undefined && typeof body.participant !== 'string') {
    return { error: 'participant, if given, must be a string' };
  }
  const channel = body.channel ?? 'typed_text';
  if (typeof channel !== 'string' || !CHANNELS.has(channel)) {
    return { error: `channel must be one of ${[...CHANNELS].join(', ')}` };
  }
  const parsedChange = readChange(body.change);
  if ('error' in parsedChange) return parsedChange;
  const change = parsedChange.change;

  let evidence: OriginEvidence | undefined;
  if (body.evidence !== undefined && body.evidence !== null) {
    const raw = body.evidence as { reference?: unknown; capturedAt?: unknown };
    if (typeof raw.reference !== 'string' || typeof raw.capturedAt !== 'number') {
      return { error: 'evidence needs a reference string and a capturedAt number' };
    }
    evidence = { reference: raw.reference, capturedAt: raw.capturedAt };
  }

  let lineage: ContributionLineage | undefined;
  if (body.lineage !== undefined && body.lineage !== null) {
    if (typeof body.lineage !== 'object') return { error: 'lineage must be an object' };
    const raw = body.lineage as Record<string, unknown>;
    if (!['direct', 'mediated', 'derived', 'coauthored'].includes(String(raw.relation))) {
      return { error: 'lineage.relation must be direct, mediated, derived or coauthored' };
    }
    if (raw.relatedParticipant !== undefined && typeof raw.relatedParticipant !== 'string') {
      return { error: 'lineage.relatedParticipant must be a string' };
    }
    if (raw.sourceKind !== undefined && !['conversation', 'recording', 'page', 'block', 'document', 'external'].includes(String(raw.sourceKind))) {
      return { error: 'lineage.sourceKind is not recognised' };
    }
    if (raw.sourceReference !== undefined && typeof raw.sourceReference !== 'string') {
      return { error: 'lineage.sourceReference must be a string' };
    }
    lineage = {
      relation: raw.relation as ContributionLineage['relation'],
      ...(raw.relatedParticipant === undefined ? {} : { relatedParticipant: raw.relatedParticipant as string }),
      ...(raw.sourceKind === undefined ? {} : { sourceKind: raw.sourceKind as NonNullable<ContributionLineage['sourceKind']> }),
      ...(raw.sourceReference === undefined ? {} : { sourceReference: raw.sourceReference as string }),
    };
  }

  return {
    originId: body.originId,
    channel: channel as ContributionChannel,
    change,
    ...(evidence === undefined ? {} : { evidence }),
    ...(lineage === undefined ? {} : { lineage }),
  };
}

export function createVeraServer(options: ServerOptions): VeraServer {
  const store = openStore({ path: options.databasePath, graphName: 'mind' });
  const diagnosticLogPath = options.diagnosticLogPath;
  const diagnose = (level: 'info' | 'warning' | 'error', component: string, message: string): void => {
    if (diagnosticLogPath !== undefined) appendDiagnostic(diagnosticLogPath, { level, component, message });
  };
  diagnose('info', 'Servidor', 'Vera abrió el registro de diagnóstico.');
  let librarianDispatchInProgress = false;
  let wakeEmbeddedLibrarian: ((id: string) => boolean) | null = null;

  const dispatchLibrarianRequest = async (id: string): Promise<void> => {
    if (wakeEmbeddedLibrarian?.(id) === true) {
      markLibrarianDispatched(store, id, true);
      return;
    }
    // Una bibliotecaria residente nunca cae al puente externo. El hook sólo
    // conserva instalaciones anteriores que todavía no constituyeron el oficio.
    if (activeOwnerLibrarian(store) !== null) {
      markLibrarianDispatched(store, id, false, 'el runtime residente no está listo');
      return;
    }
    if (options.librarianHook === undefined) {
      markLibrarianDispatched(store, id, false, 'no hay runtime embebido ni puente externo configurado');
      return;
    }
    try {
      const wake = await fetch(options.librarianHook.url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${options.librarianHook.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ requestId: id }),
        signal: AbortSignal.timeout(10_000),
      });
      markLibrarianDispatched(store, id, wake.ok, wake.ok ? undefined : `OpenClaw respondió ${wake.status}`);
    } catch (error) {
      markLibrarianDispatched(store, id, false, error instanceof Error ? error.message : 'OpenClaw no respondió');
    }
  };
  const dispatchNextLibrarianRequest = async (): Promise<void> => {
    if (librarianDispatchInProgress) return;
    librarianDispatchInProgress = true;
    try {
      const [id] = pendingLibrarianDispatches(store);
      if (id !== undefined) await dispatchLibrarianRequest(id);
    } finally {
      librarianDispatchInProgress = false;
    }
  };
  const retryLibrarianDispatches = setInterval(() => {
    recoverStaleLibrarianRequests(store);
    void dispatchNextLibrarianRequest();
  }, 30_000);
  retryLibrarianDispatches.unref();
  // El runtime embebido se resuelve más abajo. Despachar antes de conocerlo
  // permitiría que el puente externo reclamara una solicitud que corresponde
  // a la bibliotecaria residente y eludiera su dialéctica.

  /*
   * El grafo en memoria se reconstruye del log al arrancar y responde las
   * lecturas; el disco conserva la verdad.
   *
   * Y por eso puede volver a reconstruirse: `let` y no `const` porque cuando
   * persistir falla hay que rehacerlo. Ver más abajo, donde se recoge ese fallo.
   */
  let graph = loadGraph(store, 'mind');

  /*
   * Persistir puede fallar por algo que el dominio no vio venir. La
   * transacción revierte sola, pero sin este intento la excepción subía hasta
   * el proceso, o —peor— dejaba la memoria diciendo un cambio que el disco ya
   * no tiene.
   *
   * @invariant IdempotentOrderedApplication (change-application.allium):
   * aplicación todo-o-nada. El dominio ya mutó `graph` quando esto se llama;
   * si `recordOperation` lanza, sólo el disco revierte, así que reconstruir
   * `graph` del log es la única forma de que memoria y disco vuelvan a decir
   * lo mismo. Cada llamador decide qué hacer con el mensaje de fallo según su
   * propio idioma (lanzar, devolver `null`, devolver `{ error }`).
   */
  const persist = (operation: Operation): string | null => {
    try {
      recordOperation(store, graph, operation);
      return null;
    } catch (error) {
      graph = loadGraph(store, 'mind');
      return error instanceof Error ? error.message : String(error);
    }
  };

  /*
   * De quién es este grafo lo dice el grafo, no la configuración.
   *
   * Un grafo con historia ya tiene dueño: es quien firmó lo que hay dentro, y
   * eso no lo puede cambiar una variable de entorno sin volver falsa la
   * procedencia de todo lo escrito. La configuración sólo decide para un grafo
   * que todavía no tiene a nadie, que es el caso de quien acaba de instalar.
   *
   * Antes había un nombre escrito aquí, así que toda instalación nueva nacía
   * firmando como el dueño de la primera. Ya no hay ninguno: sin grafo previo y
   * sin `VERA_OWNER`, Vera se planta en vez de inventar una identidad, porque
   * escribir durante días como otra persona es un error que no avisa.
   */
  const established = graph.owner;
  const newGraph = established === null;
  let owner: { id: ParticipantId; name: string };
  if (established !== null) {
    owner = { id: established, name: graph.participant(established)?.name ?? established };
  } else if (options.owner !== undefined) {
    owner = options.owner;
    saveParticipant(store, { id: owner.id, name: owner.name, kind: 'human' });
    graph.addParticipant({ id: owner.id, name: owner.name, kind: 'human' });
    graph.admit(owner.id);
  } else {
    throw new Error(
      'este grafo todavía no tiene dueño y nadie dijo quién es: ' +
        'declara VERA_OWNER y VERA_OWNER_NAME en .env, o corre `npm run setup`',
    );
  }
  const profile = ensureInstanceProfile(store, owner.id, options.instanceProfile, newGraph);

  let embeddedLibrarianBusy = false;
  let embeddedRuntimeStatus: LibrarianRuntimeStatus = 'unconstituted';

  const resolvedRuntimeSecret = (reference: string | null, model: string | null = null): string | undefined =>
    reference === null
      ? model?.startsWith('gemini:') === true
        ? process.env['GEMINI_API_KEY']
        : process.env['OPENAI_API_KEY']
      : process.env[reference];

  const assessEmbeddedRuntime = (): LibrarianRuntimeStatus => {
    const config = librarianRuntimeConfiguration(store);
    if (config === null) return activeOwnerLibrarian(store) === null ? 'unconstituted' : 'stopped';
    if (!config.enabled) return 'stopped';
    if (embeddedLibrarianBusy) return 'working';
    if (config.model === null || activeManifest(store, config.agent) === null) return 'degraded';
    if ((config.model.startsWith('openai:') || config.model.startsWith('gemini:')) &&
      !isLocalOllamaEndpoint(config.endpoint ?? '') &&
      (resolvedRuntimeSecret(config.secretReference, config.model) ?? '').trim() === '') {
      return 'degraded';
    }
    return 'ready';
  };

  const librarianRuntimeFailure = (): string | null => {
    const config = librarianRuntimeConfiguration(store);
    if (config === null) {
      // El hook explícito es un runtime completo de instalaciones anteriores y
      // de integraciones administradas: no depende de la configuración embebida.
      if (options.librarianHook !== undefined) return null;
      return activeOwnerLibrarian(store) === null
        ? 'El agente de biblioteca todavía no está constituido. Abre su configuración para constituirlo.'
        : null;
    }
    if (!config.enabled) return 'El runtime del agente de biblioteca está detenido. Actívalo en su configuración.';
    if (config.model === null) return 'Falta elegir el proveedor y modelo en la configuración del agente de biblioteca.';
    if (activeManifest(store, config.agent) === null) return 'El agente de biblioteca no tiene un manifiesto activo.';
    if ((config.model.startsWith('openai:') || config.model.startsWith('gemini:')) &&
      !isLocalOllamaEndpoint(config.endpoint ?? '') &&
      (resolvedRuntimeSecret(config.secretReference, config.model) ?? '').trim() === '') {
      return 'La biblioteca conserva el modelo y su configuración, pero este dispositivo no tiene la credencial local. Abre la configuración del agente de biblioteca para guardarla en este equipo.';
    }
    return null;
  };

  const writeLibrarianInscription = (
    turn: LibrarianRequest,
    agent: ParticipantId,
    summary: string,
    blocks: readonly LibrarianOutputBlockInput[],
    changes: readonly Change[],
    ifRevisions: Readonly<Record<string, unknown>>,
    removals: readonly LibrarianRemovalInput[],
    credential: Credential | null,
    instruction = turn.text,
    declaredLineage?: ContributionRelation,
  ): string | null => {
    if (summary.length > 1_200) return 'el recibo del chat debe ser breve (máximo 1200 caracteres)';
    if (blocks.length > 500 || changes.length > 500) return 'la inscripción excede 500 bloques u operaciones';
    for (const change of changes) {
      const parsed = readChange(change);
      if ('error' in parsed) return `la inscripción contiene una operación malformada: ${parsed.error}`;
    }
    if (!removals.every((one) => one !== null && typeof one === 'object' &&
      typeof one.subject === 'string' && one.subject.trim() !== '' &&
      typeof one.reason === 'string' && one.reason.trim() !== '')) {
      return 'cada retiro necesita sujeto y motivo';
    }

    const removalSubject = (change: Change): string | null => {
      if (change.kind === 'remove_block') return change.block;
      if (change.kind === 'remove_page') return change.page;
      if (change.kind === 'remove_property') {
        const holder = change.page ?? change.block;
        return holder === undefined ? null : `${holder}::${change.propertyKey}`;
      }
      return null;
    };
    const destructive = changes.map(removalSubject).filter((subject): subject is string => subject !== null);
    for (const subject of destructive) {
      const declaration = removals.find((one) => one.subject === subject);
      if (declaration === undefined) return `el retiro de ${subject} no tiene declaración`;
      if (!summary.includes(subject) || !summary.includes(declaration.reason)) {
        return `el chat debe declarar el retiro de ${subject} y su motivo`;
      }
    }
    for (const declaration of removals) {
      if (!destructive.includes(declaration.subject)) {
        return `la declaración de retiro ${declaration.subject} no corresponde a una operación destructiva`;
      }
    }

    const trial = graph.replayFromLog();
    const applied: Operation[] = [];
    const lineage = librarianContributionLineageFor(turn, declaredLineage);
    const fence = credential === null ? null : confinementOf(store, credential.id);
    const apply = (change: Change, origin: string): string | null => {
      const known = trial.operations().find((operation) => operation.originId === origin);
      if (known !== undefined) {
        return known.submission.submittedBy === agent &&
          known.submission.channel === 'agent_generation' &&
          JSON.stringify(known.submission.change) === JSON.stringify(change)
          ? null
          : `el origen ${origin} ya nombra otra operación`;
      }
      if (credential !== null) {
        const scope = scopeRefusal(credential, change.kind);
        if (scope !== null) return scope;
      }
      const territorial = clearanceRefusalForChange(store, trial, agent, change);
      if (territorial !== null) return territorial;
      const structural = agentStructureRefusal(trial, { participant: agent, credential, channel: 'agent_generation' }, change);
      if (structural !== null) return structural;
      if (
        (change.kind === 'edit_block' || change.kind === 'move_block' || change.kind === 'remove_block') &&
        isLibrarianDailyRootId(change.block)
      ) return 'la raíz diaria propia es infraestructura reservada y no se puede alterar';
      const expected = change.kind === 'edit_block' || change.kind === 'move_block' || change.kind === 'remove_block'
        ? ifRevisions[change.block]
        : undefined;
      const removalPrecondition = blockRemovalPrecondition(trial, change, expected);
      if (removalPrecondition !== null) return removalPrecondition.reason;
      const precondition = agentMutationPrecondition(
        trial,
        { participant: agent, credential, channel: 'agent_generation' },
        change,
        expected,
        false,
      );
      if (precondition !== null) return precondition.reason;
      if (fence !== null) {
        const refusal = fenceRefusal(store, fence, agent, change, (block) => trial.block(block)?.page ?? null);
        if (refusal !== null) return refusal.error;
      }
      const outcome = trial.submitOperation({
        originId: origin,
        participant: agent,
        channel: 'agent_generation',
        lineage,
        change,
      });
      if (outcome.status === 'rejected') return outcome.reason;
      if (outcome.status === 'duplicate') return 'una operación de la inscripción ya existe con otro estado';
      applied.push(outcome.operation);
      return null;
    };

    const day = calendarDay(Date.now());
    const librarianName = trial.participant(agent)?.name ?? 'Agente de biblioteca';
    const dailyHeading = `**Bitácora de ${librarianName}:**`;
    let dailyPage: string | null = null;
    let dailyRoot: string | null = null;
    const ensureDaily = (): string | null => {
      if (dailyPage !== null && dailyRoot !== null) return null;
      let page = trial.pageTitled(day);
      if (page === undefined) {
        const pageId = `page:daily:${day}`;
        const failure = apply(
          { kind: 'create_page', stableId: pageId, title: day, visibility: 'private' },
          `librarian:${turn.id}:daily-page`,
        );
        if (failure !== null) return failure;
        page = trial.page(pageId);
        if (page === undefined) return 'no se pudo crear la bitácora de hoy';
        const typed = apply(
          { kind: 'set_property', page: page.id, propertyKey: 'tipo', propertyValue: 'bitácora' },
          `librarian:${turn.id}:daily-type`,
        );
        if (typed !== null) return typed;
      }
      if (!trial.propertiesOf(page.id).some((property) =>
        titleKey(property.key) === titleKey('fecha') && property.value === day)) {
        const dated = apply(
          { kind: 'set_property', page: page.id, propertyKey: 'fecha', propertyValue: day },
          `librarian:${turn.id}:daily-date`,
        );
        if (dated !== null) return dated;
      }
      const rootId = `block:librarian-daily:${day}:${agent.slice('participant:'.length)}`;
      let root = trial.block(rootId);
      if (root !== undefined && (root.page !== page.id || root.parent !== null || root.content.trim() !== dailyHeading)) {
        return 'la raíz diaria propia fue alterada y debe repararse antes de seguir escribiendo';
      }
      if (root === undefined) {
        root = trial.blocksOf(page.id).find((block) => block.parent === null && block.content.trim() === dailyHeading);
      }
      if (root === undefined) {
        const position = trial.blocksOf(page.id).filter((block) => block.parent === null).length;
        const failure = apply(
          { kind: 'create_block', stableId: rootId, page: page.id, parent: null, position, content: dailyHeading },
          `librarian:${turn.id}:daily-root`,
        );
        if (failure !== null) return failure;
        root = trial.block(rootId);
      }
      if (root === undefined) return 'no se pudo crear la raíz diaria propia';
      dailyPage = page.id;
      dailyRoot = root.stableId;
      return null;
    };

    const keys = new Set<string>();
    for (const block of blocks) {
      if (block === null || typeof block !== 'object' || typeof block.key !== 'string' ||
        typeof block.content !== 'string' || block.key.trim() === '' || block.content.trim() === '') {
        return 'cada bloque necesita clave y contenido';
      }
      if (block.page !== undefined && typeof block.page !== 'string') return `la página de ${block.key} no es válida`;
      if (block.parent !== undefined && typeof block.parent !== 'string') return `el padre de ${block.key} no es válido`;
      if (keys.has(block.key)) return `la clave de bloque ${block.key} está repetida`;
      if (flattenedAgentOutline(block.content)) return `el bloque ${block.key} contiene un outline aplanado`;
      keys.add(block.key);
    }
    const unresolved = [...blocks];
    const written = new Map<string, { id: string; page: string }>();
    let guard = 0;
    while (unresolved.length > 0 && guard <= blocks.length) {
      guard += 1;
      let progressed = false;
      for (let at = 0; at < unresolved.length;) {
        const block = unresolved[at]!;
        const localParent = block.parent === undefined ? undefined : written.get(block.parent);
        if (block.parent !== undefined && keys.has(block.parent) && localParent === undefined) {
          at += 1;
          continue;
        }
        let parent: string | null = localParent?.id ?? block.parent ?? null;
        let pageId = localParent?.page ?? null;
        if (parent !== null && localParent === undefined) {
          const existing = trial.block(parent);
          if (existing === undefined) return `el padre ${parent} no existe`;
          pageId = existing.page;
        }
        if (block.page === 'bitacora_hoy') {
          const failure = ensureDaily();
          if (failure !== null) return failure;
          if (pageId !== null && pageId !== dailyPage) return `el bloque ${block.key} cruza páginas mediante su padre`;
          pageId = dailyPage;
          if (parent === null) parent = dailyRoot;
        } else if (block.page !== undefined) {
          const page = trial.page(block.page) ?? trial.pageTitled(block.page);
          if (page === undefined) return `la página ${block.page} no existe`;
          if (pageId !== null && pageId !== page.id) return `el bloque ${block.key} cruza páginas mediante su padre`;
          pageId = page.id;
        }
        if (pageId === null) {
          if (parent === null && /\bbit[aá]cora\s+de\s+hoy\b/i.test(instruction)) {
            const failure = ensureDaily();
            if (failure !== null) return failure;
            pageId = dailyPage;
            parent = dailyRoot;
          } else if (turn.sourcePageId !== null) pageId = turn.sourcePageId;
        }
        if (pageId === null || trial.page(pageId) === undefined) return `el bloque ${block.key} no tiene una página válida`;
        const position = block.position ?? trial.blocksOf(pageId).filter((one) => one.parent === parent).length;
        if (!Number.isSafeInteger(position) || position < 0) return `la posición de ${block.key} no es válida`;
        const suffix = createHash('sha256').update(block.key).digest('hex').slice(0, 16);
        const stableId = `block:librarian-output:${turn.id.slice('agent-request:'.length)}:${suffix}`;
        const failure = apply(
          { kind: 'create_block', stableId, page: pageId, parent, position, content: block.content.trim() },
          `librarian:${turn.id}:block:${suffix}`,
        );
        if (failure !== null) return failure;
        written.set(block.key, { id: stableId, page: pageId });
        unresolved.splice(at, 1);
        progressed = true;
      }
      if (!progressed) break;
    }
    if (unresolved.length > 0) return `la jerarquía contiene padres cíclicos o desconocidos: ${unresolved.map((one) => one.key).join(', ')}`;

    if (removals.length > 0) {
      const failure = ensureDaily();
      if (failure !== null) return failure;
      for (const [at, removal] of removals.entries()) {
        const content = `Retiro declarado: ${removal.subject} — ${removal.reason}.`;
        const suffix = createHash('sha256').update(`${removal.subject}:${at}`).digest('hex').slice(0, 16);
        const position = trial.blocksOf(dailyPage!).filter((block) => block.parent === dailyRoot).length;
        const declared = apply(
          { kind: 'create_block', stableId: `block:librarian-removal:${turn.id.slice('agent-request:'.length)}:${suffix}`,
            page: dailyPage!, parent: dailyRoot, position, content },
          `librarian:${turn.id}:removal-declaration:${suffix}`,
        );
        if (declared !== null) return declared;
      }
    }
    for (const [at, change] of changes.entries()) {
      const failure = apply(change, `librarian:${turn.id}:change:${at}`);
      if (failure !== null) return failure;
    }

    if (applied.length === 0) return null;
    const authorization = authorizationForCredential(store, credential);
    store.db.exec('BEGIN');
    try {
      for (const operation of applied) recordOperation(store, trial, operation, authorization);
      store.db.exec('COMMIT');
      graph = trial;
      return null;
    } catch (error) {
      store.db.exec('ROLLBACK');
      return error instanceof Error ? error.message : 'no se pudo persistir la inscripción bibliotecaria';
    }
  };

  /**
   * Red de seguridad para motores que todavía devuelven Markdown.
   *
   * El oficio nativo pide bloques estructurados. Un proveedor embebido que no
   * pueda emitir el contrato no obtiene permiso para guardar el chorizo: Vera
   * separa títulos, ítems y párrafos y materializa relaciones padre reales.
   */
  const structuredBlocksFromMarkdown = (text: string, page: string): LibrarianOutputBlockInput[] => {
    const blocks: LibrarianOutputBlockInput[] = [];
    const headingParents = new Map<number, string>();
    let paragraph: string[] = [];
    let paragraphParent: string | undefined;
    let serial = 0;
    const nextKey = (kind: string): string => `${kind}-${serial += 1}`;
    const currentHeading = (): string | undefined => [...headingParents.entries()]
      .sort((a, b) => b[0] - a[0])[0]?.[1];
    const flush = (): void => {
      const content = paragraph.join('\n').trim();
      if (content !== '') blocks.push({ key: nextKey('texto'), page, ...(paragraphParent === undefined ? {} : { parent: paragraphParent }), content });
      paragraph = [];
      paragraphParent = undefined;
    };
    let fenced = false;
    for (const raw of text.split(/\r?\n/)) {
      if (/^\s*```/.test(raw)) {
        if (paragraph.length === 0) paragraphParent = currentHeading();
        paragraph.push(raw);
        fenced = !fenced;
        continue;
      }
      if (!fenced) {
        const heading = /^\s{0,3}(#{1,6})\s+(.+)$/.exec(raw);
        if (heading !== null) {
          flush();
          const level = heading[1]!.length;
          for (const held of [...headingParents.keys()]) if (held >= level) headingParents.delete(held);
          const parent = [...headingParents.entries()].filter(([held]) => held < level)
            .sort((a, b) => b[0] - a[0])[0]?.[1];
          const key = nextKey('seccion');
          blocks.push({ key, page, ...(parent === undefined ? {} : { parent }), content: `**${heading[2]!.trim()}**` });
          headingParents.set(level, key);
          continue;
        }
        const item = /^(\s*)(?:[-+*]|\d+[.)])\s+(.+)$/.exec(raw);
        if (item !== null) {
          flush();
          const parent = currentHeading();
          blocks.push({ key: nextKey('item'), page, ...(parent === undefined ? {} : { parent }), content: item[2]!.trim() });
          continue;
        }
        if (raw.trim() === '') { flush(); continue; }
      }
      if (paragraph.length === 0) paragraphParent = currentHeading();
      paragraph.push(raw);
    }
    flush();
    return blocks;
  };

  const briefLibrarianSummary = (text: string, count: number): string => {
    if (text.length <= 1_200 && !flattenedAgentOutline(text)) return text.trim();
    const title = text.split(/\r?\n/).map((line) => line.trim())
      .find((line) => /^#{1,6}\s+\S/.test(line))?.replace(/^#{1,6}\s+/, '').trim();
    const first = text.split(/\n\s*\n/).map((part) => part.replace(/^#{1,6}\s+/gm, '').replace(/\s+/g, ' ').trim())
      .find((part) => part !== '' && !/^(?:[-+*]|\d+[.)])\s+/.test(part));
    const core = (first ?? 'Trabajo bibliotecario completado').slice(0, 760).trimEnd();
    return `${title === undefined ? '' : `${title}: `}${core} La inscripción completa quedó organizada en ${count} bloques.`;
  };

  const executeEmbeddedRequest = async (id: string): Promise<void> => {
    const config = librarianRuntimeConfiguration(store);
    if (config === null || !config.enabled || config.model === null || embeddedLibrarianBusy) return;
    const librarianName = graph.participant(config.agent)?.name ?? 'Agente de biblioteca';
    const turn = librarianRequest(store, id);
    const chat = turn === undefined ? undefined : librarianConversation(store, turn.conversationId);
    if (turn === undefined || chat?.agent !== config.agent) return;
    const claimed = claimLibrarianRequest(store, id);
    if (claimed?.status !== 'working') return;
    embeddedLibrarianBusy = true;
    embeddedRuntimeStatus = 'working';
    const run = beginLibrarianRuntimeRun(store, { kind: 'request', request: id, model: config.model });
    addLibrarianProgress(store, {
      requestId: id, kind: 'stage', text: `${librarianName} leyó la solicitud`, createdBy: config.agent,
    });
    try {
      if (claimed.sourcePageId !== null) {
        const clearance = clearanceForPage(store, graph, config.agent, claimed.sourcePageId, 'read');
        if (clearance.outcome === 'refused') throw new Error(clearance.explanation);
      }
      const gate = dialecticGateForRequest(store, id);
      const disposition = config.dialectic.enabled
        ? librarianRequestDispositionFor(claimed.text)
        : { mode: 'answer' as const, reason: 'ordinary' as const };
      const requiredPractice = gate === null && disposition.mode === 'challenge'
        ? disposition.practice
        : null;
      if (requiredPractice !== null) {
        const challenge = formativeChallenge(requiredPractice);
        openDialecticGate(store, {
          conversation: claimed.conversationId,
          openingRequest: claimed.id,
          practice: requiredPractice,
          challenge,
        });
        const answered = answerLibrarianRequest(store, {
          id, answeredBy: config.agent as ParticipantId, text: challenge,
        });
        if (answered === undefined) throw new Error('no se pudo dejar abierto el umbral formativo');
        finishLibrarianRuntimeRun(store, run.id, { output: challenge });
        return;
      }
      const modelOptions = {
        model: config.model,
        ...(config.endpoint === null ? {} : { endpoint: config.endpoint }),
        ...(resolvedRuntimeSecret(config.secretReference, config.model) === undefined
          ? {} : { apiKey: resolvedRuntimeSecret(config.secretReference, config.model)! }),
        maxTokens: 2_400,
        contextTokens: 12_288,
        timeoutMs: 300_000,
      };
      const contextExposure = librarianContextExposure(claimed.contextSnapshot);
      recordExposure(store, {
        participant: config.agent,
        credential: null,
        client: 'resident-librarian',
        surface: 'resident-librarian/context',
        subject: claimed.id,
        delivered: contextExposure.delivered,
        volume: contextExposure.volume,
        at: Date.now(),
      });
      const basePrompt = `${librarianRequestPrompt(store, config, claimed, gate)}\n\n${librarianToolInstructions()}`;
      let transcript = basePrompt;
      let final = '';
      const proposedChanges: Change[] = [];
      let relevantEvidence = 0;
      let successfulRelevantInspections = 0;
      let surveyObservation: string | null = null;
      let contradictoryAbsences = 0;
      let successfulExternalInspections = 0;
      const original = gate === null ? claimed : librarianRequest(store, gate.openingRequest) ?? claimed;
      const externalContext = {
        request: claimed.id,
        librarian: config.agent as ParticipantId,
        requestedBy: claimed.askedBy as ParticipantId,
        purpose: original.text,
      };
      const externalUrls = [...new Set((`${original.text}\n${claimed.contextSnapshot}`
        .match(/https?:\/\/[^\s"<>\\]+/g) ?? [])
        .map((value) => value.replace(/[),.;!?]+$/g, ''))
        .filter((value) => URL.canParse(value)))];
      const evidenceGroundedSurveyReply = (): string => {
        if (surveyObservation === null) return 'La inspección encontró evidencia positiva, pero no pudo componer el inventario.';
        try {
          const survey = JSON.parse(surveyObservation) as {
            query: string; retrievalTerm: string; count: number; titleMatches: number; catalogue: string[];
            pages: Array<{ title: string; properties: string[]; excerpts: string[]; tasks: string[]; backlinks: number }>;
            omitted: number;
          };
          const usefulTasks = [...new Set(survey.pages.flatMap((page) => page.tasks)
            .filter((task) => task.trim().length > 12 && !/^(todo|con todo esto)/i.test(task.trim())))];
          const lines = [
            '## Síntesis del levantamiento',
            '',
            `Vera recuperó **${survey.count} coincidencias** por «${survey.retrievalTerm}» y las ordenó en el contexto «${survey.query}»; ` +
              `**${survey.titleMatches}** coinciden en títulos. ` +
              `La síntesis siguiente describe las ${survey.pages.length} páginas más pertinentes y usa el catálogo de títulos para ordenar el conjunto; ` +
              `quedan ${survey.omitted} coincidencias fuera de la lectura detallada, por lo que esto es un inventario fundamentado y no la ficción de haber leído cada bloque.`,
            '',
            '## Páginas observadas',
          ];
          for (const page of survey.pages) {
            lines.push('', `### [[${page.title}]]`);
            const excerpt = page.excerpts.find((one) => !/^#/.test(one.trim()));
            if (excerpt !== undefined) lines.push(excerpt);
            if (page.properties.length > 0) lines.push(`Metadatos observados: ${page.properties.join('; ')}.`);
            lines.push(`Conectividad observada: ${page.backlinks} enlace(s) entrante(s).`);
          }
          lines.push('', '## Tareas observadas');
          if (usefulTasks.length === 0) lines.push('La inspección no expuso tareas atómicas suficientes para proponer una organización sin otra lectura.');
          else for (const task of usefulTasks.slice(0, 8)) lines.push(`- ${task}`);
          lines.push('', '## Catálogo observado');
          for (const title of survey.catalogue.slice(0, 20)) lines.push(`- [[${title}]]`);
          lines.push('', 'Esta salida conserva sólo lo observado. Cualquier reordenamiento, fusión o cambio de propiedades requiere una propuesta posterior basada en la ontología vigente.');
          return lines.join('\n');
        } catch {
          return 'La inspección encontró evidencia positiva, pero el dossier no pudo interpretarse como inventario estructurado.';
        }
      };
      const researchQuery = librarianResearchQueryFor(original.text);
      const foldedInspectionText = (value: string): string => value.normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const requestedSubject = researchQuery === null
        ? null
        : foldedInspectionText(researchQuery).split(/\s+/).find((term) => term !== '') ?? null;
      const relevantInspection = (call: Parameters<typeof runLibrarianTool>[3]): boolean => {
        if (requestedSubject === null) return false;
        const effectiveArgument = call.name === 'search_memory' || call.name === 'query_graph'
          ? call.arguments['query']
          : call.name === 'survey_topic'
            ? String(call.arguments['query'] ?? '').split(/\s+/)[0]
            : call.name === 'read_page' || call.name === 'inspect_relations'
              ? call.arguments['page']
              : null;
        if (typeof effectiveArgument !== 'string') return false;
        const effective = foldedInspectionText(effectiveArgument).trim();
        return call.name === 'survey_topic'
          ? effective === requestedSubject
          : effective === requestedSubject || effective.includes(requestedSubject);
      };
      const observe = async (call: Parameters<typeof runLibrarianTool>[3]): Promise<void> => {
        addLibrarianProgress(store, {
          requestId: id, kind: 'tool', text: `${librarianName} usó ${call.name}`, createdBy: config.agent,
        });
        const observation = await runLibrarianTool(
          store, graph, config.agent as ParticipantId, call, externalContext,
        );
        if (observation.ok) {
          if (call.name === 'search_web' || call.name === 'read_web_source') {
            successfulExternalInspections += 1;
          }
          const relevant = relevantInspection(call);
          if (relevant && call.name === 'survey_topic' &&
              ((observation.evidenceCount ?? 0) > 0 || surveyObservation === null)) {
            surveyObservation = observation.result;
          }
          if (relevant) {
            successfulRelevantInspections += 1;
            relevantEvidence += observation.evidenceCount ?? 0;
          }
          for (const change of observation.proposedChanges ?? []) {
            if (!proposedChanges.some((existing) => JSON.stringify(existing) === JSON.stringify(change))) {
              proposedChanges.push(change);
            }
          }
        }
        transcript = `${transcript}\n\nSolicitud de herramienta: ${JSON.stringify(call)}\n` +
          `Observación: ${observation.ok ? observation.result : `ERROR: ${observation.error}`}\n\n` +
          (observation.ok && call.name === 'survey_topic' && (observation.evidenceCount ?? 0) > 0
            ? `La inspección encontró ${observation.evidenceCount} coincidencia(s): existe evidencia positiva y no puedes concluir ausencia. `
            : '') +
          'Responde al encargo original o pide otra herramienta con el mismo formato.';
      };
      if (researchQuery !== null) {
        await observe({ name: 'survey_topic', arguments: { query: researchQuery, limit: 5 } });
      }
      if (externalUrls.length > 0 && /\b(repo(?:sitorio)?|url|sitio|web|internet|fuente|enlace|link|p[aá]gina)\b/i.test(
        `${original.text}\n${claimed.contextSnapshot}`,
      )) {
        await observe({ name: 'read_web_source', arguments: { url: externalUrls[0] } });
      }
      for (let step = 0; step < 8; step += 1) {
        const answered = await ask(transcript, modelOptions);
        if ('error' in answered) throw new Error(answered.error);
        const call = readLibrarianToolCall(answered.text);
        if (call === null) {
          if (resemblesLibrarianToolCall(answered.text)) {
            transcript = `${transcript}\n\nLa salida anterior parece una llamada de herramienta, pero no es válida. ` +
              'Emite solamente el objeto JSON correcto, con o sin un cerco Markdown, o responde en prosa final.';
            continue;
          }
          const provisional = readDialecticDecision(answered.text);
          if (gate === null && disposition.mode === 'answer' && provisional.mode === 'challenge') {
            transcript = `${transcript}\n\nLa respuesta anterior intentó abrir un umbral que el harness descartó ` +
              `porque esta solicitud es ${disposition.reason}. Responde directamente, realiza el trabajo y no devuelvas otro desafío.`;
            continue;
          }
          const claimsAbsence = /\b(no (?:se )?(?:encuentran?|hallan?|localizan?)|no hay|no existen?|ninguna? (?:p[aá]gina|dato|proyecto|tarea))\b/i.test(provisional.text);
          if (claimsAbsence && successfulRelevantInspections === 0) {
            transcript = `${transcript}\n\nLa respuesta anterior afirma una ausencia sin evidencia de biblioteca. ` +
              'Usa search_memory, survey_topic, query_graph o read_page antes de concluir.';
            continue;
          }
          if (claimsAbsence && relevantEvidence > 0) {
            contradictoryAbsences += 1;
            if (contradictoryAbsences >= 2 && surveyObservation !== null) {
              final = evidenceGroundedSurveyReply();
              break;
            }
            transcript = `${transcript}\n\nLa respuesta anterior afirma una ausencia, pero las herramientas devolvieron ` +
              `${relevantEvidence} coincidencia(s) o lecturas pertinentes. Corrige la conclusión y responde desde esa evidencia.`;
            continue;
          }
          const claimsExternalInspection = /\b(revis[eé]|consult[eé]|abr[ií]|le[ií]|inspeccion[eé]|analic[eé])\b.{0,50}\b(web|sitio|fuente|repositorio|repo|url|internet)\b/i
            .test(provisional.text);
          if (claimsExternalInspection && successfulExternalInspections === 0) {
            transcript = `${transcript}\n\nLa respuesta anterior afirma haber consultado una fuente externa sin un recibo de lectura. ` +
              'Usa search_web o read_web_source antes de repetir esa afirmación; si no puedes abrirla, declara el límite.';
            continue;
          }
          final = answered.text;
          break;
        }
        await observe(call);
      }
      if (final === '') throw new Error('el runtime agotó el límite de herramientas sin responder');
      const decision = readDialecticDecision(final);
      if (gate !== null && decision.mode === 'challenge') {
        throw new Error('un umbral ya respondido no puede abrir otro desafío en el mismo turno');
      }
      if (decision.mode === 'challenge') {
        const practice = decision.practice;
        const challenge = decision.text;
        openDialecticGate(store, {
          conversation: claimed.conversationId,
          openingRequest: claimed.id,
          practice,
          challenge,
        });
        const answered = answerLibrarianRequest(store, {
          id, answeredBy: config.agent as ParticipantId, text: challenge,
        });
        if (answered === undefined) throw new Error('no se pudo dejar abierto el umbral formativo');
        finishLibrarianRuntimeRun(store, run.id, { output: challenge });
        return;
      }
      const target = /\bbit[aá]cora\s+de\s+hoy\b/i.test(original.text)
        ? 'bitacora_hoy'
        : claimed.sourcePageId ?? 'bitacora_hoy';
      const structured = structuredBlocksFromMarkdown(decision.text, target);
      const summary = briefLibrarianSummary(decision.text, structured.length);
      const writeFailure = writeLibrarianInscription(
        claimed,
        config.agent as ParticipantId,
        summary,
        structured,
        [],
        {},
        [],
        null,
        original.text,
      );
      if (writeFailure !== null) throw new Error(writeFailure);
      const answered = answerLibrarianRequest(store, {
        id, answeredBy: config.agent as ParticipantId, text: decision.text,
        lineage: librarianContributionLineageFor(claimed),
        changes: proposedChanges,
      });
      if (answered === undefined) throw new Error('no se pudo guardar la respuesta final');
      if (gate !== null) completeDialecticGate(store, id);
      closeExternalResearch(store, id, 'completed');
      finishLibrarianRuntimeRun(store, run.id, { output: decision.text });
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'el runtime no pudo responder';
      closeExternalResearch(store, id, 'failed');
      abandonDialecticGate(store, id);
      reopenDialecticGate(store, id);
      failLibrarianRequest(store, id, reason);
      finishLibrarianRuntimeRun(store, run.id, { error: reason });
    } finally {
      embeddedLibrarianBusy = false;
      embeddedRuntimeStatus = assessEmbeddedRuntime();
      void dispatchNextLibrarianRequest();
    }
  };

  const executeLibrarianRoutine = async (): Promise<void> => {
    const config = librarianRuntimeConfiguration(store);
    if (config === null || !config.enabled || config.model === null || embeddedLibrarianBusy ||
      !config.permissions.includes('daily_round')) return;
    embeddedLibrarianBusy = true;
    embeddedRuntimeStatus = 'working';
    const run = beginLibrarianRuntimeRun(store, { kind: 'routine', model: config.model });
    try {
      const violations = checkInvariants(graph);
      const output = violations.length === 0
        ? 'SIN_NOVEDAD'
        : violations.slice(0, 5)
          .map((violation) => `- **${violation.invariant}:** ${violation.detail}`)
          .join('\n');
      finishLibrarianRuntimeRun(store, run.id, { output });
    } catch (error) {
      finishLibrarianRuntimeRun(store, run.id, {
        error: error instanceof Error ? error.message : 'la ronda no pudo terminar',
      });
    } finally {
      embeddedLibrarianBusy = false;
      embeddedRuntimeStatus = assessEmbeddedRuntime();
    }
  };

  const refreshEmbeddedRuntime = (): void => {
    embeddedRuntimeStatus = assessEmbeddedRuntime();
    const config = librarianRuntimeConfiguration(store);
    if (config === null || !config.enabled || embeddedRuntimeStatus === 'degraded') {
      wakeEmbeddedLibrarian = null;
      return;
    }
    wakeEmbeddedLibrarian = (id) => {
      const turn = librarianRequest(store, id);
      const chat = turn === undefined ? undefined : librarianConversation(store, turn.conversationId);
      if (chat?.agent !== config.agent) return false;
      setImmediate(() => void executeEmbeddedRequest(id));
      return true;
    };
    const manifest = activeManifest(store, config.agent);
    if (manifest !== null) {
      reportRuntimeReceipt(store, config.agent, { id: LIBRARIAN_RUNTIME_ID, label: LIBRARIAN_RUNTIME_LABEL },
        manifest.summary.id, manifest.summary.digest, 'ready', 'runtime embebido iniciado');
    }
    void dispatchNextLibrarianRequest();
  };

  const librarianRoutineTimer = setInterval(() => {
    const config = librarianRuntimeConfiguration(store);
    if (config === null || !config.enabled || !config.routine.enabled || embeddedLibrarianBusy) return;
    const now = new Date();
    const scheduled = librarianRoutineTimeFor(now, config.routine.timezone);
    if (scheduled.hour !== config.routine.hour) return;
    const day = scheduled.day;
    const latest = librarianRuntimeRuns(store, 20).find((run) => run.kind === 'routine');
    if (latest !== undefined && librarianRoutineTimeFor(new Date(latest.startedAt), config.routine.timezone).day === day) return;
    void executeLibrarianRoutine();
  }, 60_000);
  librarianRoutineTimer.unref();
  recoverStaleLibrarianRequests(store);
  refreshEmbeddedRuntime();
  // El puente externo también funciona sin runtime embebido configurado.
  // Tras recuperar un arriendo no debe esperar treinta segundos para despertar.
  void dispatchNextLibrarianRequest();

  const webRoot = options.webRoot === undefined ? null : resolve(options.webRoot);
  const objectsRoot = options.objectsRoot === undefined ? null : resolve(options.objectsRoot);
  // El compositor vuelve a entrar por `/paper` sin la sesión HTTP de quien
  // pidió el PDF. Un token efímero conserva exactamente su divulgación sin
  // poner identidades privadas ni listas potencialmente largas en la URL.
  const paperFoldSnapshots = new Map<string, readonly string[]>();

  /*
   * Una conciliación automática no es otra estrategia ni otra autoridad: usa
   * exactamente el mismo recorrido que el botón humano. Primero incorpora la
   * historia canónica de la fuente y sólo después reintenta la salida durable.
   * La promesa compartida evita que el temporizador y un clic concurrente
   * corran dos rondas sobre el mismo cursor.
   */
  const federationReconciliations = new Map<string, Promise<{
    subscription: NonNullable<ReturnType<typeof federationSubscription>>;
    outbox: ReturnType<typeof federationProposalOutbox>;
  }>>();
  const reconcileFederatedSubscription = (id: string): Promise<{
    subscription: NonNullable<ReturnType<typeof federationSubscription>>;
    outbox: ReturnType<typeof federationProposalOutbox>;
  }> => {
    const running = federationReconciliations.get(id);
    if (running !== undefined) return running;
    const next = (async () => {
      const subscription = await refreshFederatedSurface({ store, objectsRoot, subscription: id });
      const outbox = await flushFederatedProposalOutbox(store, id);
      return { subscription, outbox };
    })();
    federationReconciliations.set(id, next);
    void next.finally(() => {
      if (federationReconciliations.get(id) === next) federationReconciliations.delete(id);
    }).catch(() => undefined);
    return next;
  };
  let federationAutoReconcileInProgress = false;
  const autoReconcileFederatedSubscriptions = async (): Promise<void> => {
    if (federationAutoReconcileInProgress) return;
    federationAutoReconcileInProgress = true;
    try {
      for (const subscription of federationSubscriptions(store).filter((one) => one.status === 'active')) {
        try {
          await reconcileFederatedSubscription(subscription.id);
        } catch {
          // refreshFederatedSurface ya conserva frescura, fecha y error. Una
          // fuente caída no detiene las otras ni borra la réplica retenida.
        }
      }
    } finally {
      federationAutoReconcileInProgress = false;
    }
  };
  const federationAutoReconcileInterval = options.federationAutoReconcileIntervalMs ?? 0;
  const federationAutoReconcileTimer = federationAutoReconcileInterval > 0
    ? setInterval(() => void autoReconcileFederatedSubscriptions(), federationAutoReconcileInterval)
    : null;
  federationAutoReconcileTimer?.unref();
  if (federationAutoReconcileTimer !== null) setImmediate(() => void autoReconcileFederatedSubscriptions());

  const publicSite = () => {
    const owned = graph.sites().filter((site) => site.owner === owner.id);
    const declared = options.publicSite === undefined
      ? undefined
      : graph.siteByDomain(options.publicSite.canonicalDomain);
    return declared ?? (owned.length === 1 ? owned[0] : undefined);
  };

  const publicPageIds = (): ReadonlySet<string> => {
    const site = publicSite();
    return new Set(
      site === undefined
        ? []
        : graph.publicationsOf(site.id)
            // Las páginas que gobiernan Vera no forman parte de su discurso
            // público aunque alguien las marque por error.
            .filter((one) =>
              !graph.propertiesOf(one.page).some((property) => property.key === SPECIAL_KIND),
            )
            .map((one) => one.page),
    );
  };

  const isPublicPage = (page: string): boolean => publicPageIds().has(page);

  /**
   * La vía por la que una operación llegó no es su autoría.
   *
   * `originId` sigue siendo la llave auditable e idempotente, pero una persona
   * no debería tener que conocer nuestros prefijos internos para saber que una
   * captura entró mediante Vera Clip o que una referencia vino de Zotero.
   */
  const routeForOrigin = (originId: string): string | null => {
    if (originId.startsWith('capture:')) return 'Vera Clip';
    if (originId.startsWith('zotero:')) return 'Zotero';
    if (originId.startsWith('vera-file:')) return 'archivo administrado por Vera';
    if (originId.startsWith('media-remove:')) return 'retiro de archivo administrado por Vera';
    if (originId.startsWith('media-rename:')) return 'renombre de archivo administrado por Vera';
    if (originId.startsWith('repair-media-collateral:')) return 'rectificación del almacén de Vera';
    if (originId.startsWith('media:')) return 'acción histórica del almacén de Vera';
    if (originId.startsWith('voice:')) return 'captura de voz';
    if (originId.startsWith('librarian:')) return 'bibliotecario de Vera';
    if (originId.startsWith('local-model:')) return 'modelo local';
    return null;
  };

  /** Procedencia duradera del bloque, distinta de quién hizo su última edición. */
  const historicalOriginOf = (blockId: string): {
    kind: 'capture';
    route: string;
    source: string;
    sourceKind: 'selection' | 'article';
    capturedAt: string;
  } | null => {
    const captureRoot = /^block:capture:[^:]+/.exec(blockId)?.[0];
    const sourceId = captureRoot === undefined ? '' : `${captureRoot}:source`;
    const sourceCreation = graph.operations().find((operation) =>
      operation.subjectId === sourceId && operation.submission.change.kind === 'create_block');
    const source = sourceCreation?.submission.change.kind === 'create_block'
      ? sourceCreation.submission.change.content
      : '';
    const parsed = /^Fuente: (https?:\/\/\S+) · captura de (selección|artículo) · (.+)$/.exec(source);
    if (parsed !== null) return {
      kind: 'capture',
      route: 'Vera Clip',
      source: parsed[1]!,
      sourceKind: parsed[2] === 'selección' ? 'selection' : 'article',
      capturedAt: parsed[3]!,
    };
    if (/^block:(?:reference:[^:]+:body|capture:[^:]+:fragment)$/.test(blockId)) {
      const block = graph.block(blockId);
      if (block === undefined) return null;
      const properties = graph.propertiesOf(block.page);
      const value = (key: string): string | null =>
        properties.find((one) => titleKey(one.key) === titleKey(key))?.value ?? null;
      const source = value('url');
      const capturedAt = value('consultado');
      if (source === null || capturedAt === null) return null;
      return {
        kind: 'capture', route: 'Vera Clip', source,
        sourceKind: blockId.endsWith(':fragment') ? 'selection' : 'article',
        capturedAt,
      };
    }
    return null;
  };

  /** La publicación que ocupa una ruta canónica legible del sitio. */
  const publicationAtPath = (pathname: string) => {
    const site = publicSite();
    if (site === undefined) return undefined;
    let wanted: string;
    try {
      wanted = decodeURIComponent(pathname).replace(/^\/+|\/+$/g, '');
    } catch {
      return undefined;
    }
    return graph.publicationsOf(site.id).find((publication) => publication.path === wanted);
  };

  /** Sólo los objetos nombrados desde una publicación explícita pueden salir. */
  const publicMediaHashes = (pages: ReadonlySet<string> = publicPageIds()): ReadonlySet<string> =>
    new Set(
      [...pages].flatMap((page) =>
        [
          ...assetsOf(page).map((asset) => asset.url.slice('/media/'.length)),
          ...recordingsInPage(store, page).flatMap((recording) =>
            recording.audioHash === null ? [] : [recording.audioHash],
          ),
        ],
      ),
    );

  const publicationView = (pageId: string) => {
    const site = publicSite();
    const page = graph.page(pageId);
    if (page === undefined) return null;
    const title = site?.title ?? options.publicSite?.title;
    const domain = site?.canonicalDomain ?? options.publicSite?.canonicalDomain;
    if (title === undefined || domain === undefined) return null;
    const publication = site === undefined
      ? undefined
      : graph.publicationsOf(site.id).find((candidate) => candidate.page === pageId);
    const path = publication?.path ?? suggestedPathFor(page.title);
    return {
      site: site?.id ?? null,
      siteTitle: title,
      canonicalDomain: domain,
      path,
      url: canonicalUrl(domain, path),
      publishedAt: publication?.publishedAt ?? null,
      entryPoint: site?.entryPoint === pageId,
    };
  };

  /** La página VERA:Publicación lee esta vista; no guarda una segunda copia. */
  const publicationSiteView = () => {
    const site = publicSite();
    const title = site?.title ?? options.publicSite?.title ?? '';
    const canonicalDomain = site?.canonicalDomain ?? options.publicSite?.canonicalDomain ?? '';
    const publications = site === undefined
      ? []
      : graph.publicationsOf(site.id).map((publication) => {
          const page = graph.page(publication.page);
          return {
            page: publication.page,
            title: page?.title ?? publication.page,
            path: publication.path,
            url: canonicalUrl(site.canonicalDomain, publication.path),
            firstRevision: publication.firstRevision,
            publishedAt: publication.publishedAt,
            publishedBy: publication.publishedBy,
            entryPoint: site.entryPoint === publication.page,
          };
        });
    let previewUrl = options.publicPreviewUrl ?? null;
    if (
      previewUrl === null &&
      options.reachableAt !== undefined &&
      options.publicPreviewPort !== undefined
    ) {
      try {
        const reachable = new URL(options.reachableAt);
        const labels = reachable.hostname.split('.');
        labels[0] = hostname().split('.')[0] ?? hostname();
        reachable.hostname = labels.join('.');
        reachable.port = String(options.publicPreviewPort);
        reachable.pathname = '/';
        reachable.search = '';
        reachable.hash = '';
        previewUrl = reachable.toString();
      } catch {
        // Una dirección operativa mal declarada no invalida la configuración
        // editorial: simplemente no se ofrece un enlace que no se conoce.
      }
    }
    let publicReady = false;
    try {
      // El origen dinámico y la proyección estática son dos adaptadores de la
      // misma publicación. Un dominio canónico HTTPS ya declara la salida que
      // el enlace usará; publicOutput sólo decide si además se hornea HTML.
      publicReady = new URL(canonicalDomain).protocol === 'https:';
    } catch {
      publicReady = false;
    }
    return {
      site: site?.id ?? null,
      title,
      canonicalDomain,
      publicReady,
      entryPoint: site?.entryPoint ?? null,
      transparentBlockTraceability: site?.transparentBlockTraceability ?? false,
      previewUrl,
      publications,
    };
  };

  /** La base nunca se sirve: sólo este directorio reemplazado atómicamente. */
  const rebuildPublicSite = (): void => {
    if (options.publicOutput === undefined) return;
    const site = publicSite();
    if (site === undefined) return;
    projectPublicSiteAtomically(graph, resolve(options.publicOutput), {
      site,
      publications: graph.publicationsOf(site.id),
      ownerDesignLibrary: workspaceOf(store, site.owner).designTokens,
      ...(options.publicBranding === undefined
        ? {}
        : { brandingAssets: resolve(options.publicBranding) }),
    });
  };

  // Las rutas del grafo y su objeto. Se leen una vez: el mapa cambia cuando se
  // ingiere un medio, no cuando se lee una página.
  const media = mediaReferences(store);

  // Si ya había publicaciones, el proceso vuelve a dejar su proyección al día
  // antes de aceptar peticiones. Una salida vieja no se sirve como si fuera la
  // revisión vigente.
  rebuildPublicSite();

  /*
   * El vocabulario de relaciones, leído de donde manda.
   *
   * Vive en la página de ontología, bajo un bloque que empiece por «Relaciones»,
   * con un término por hijo y su recíproco detrás de un separador:
   *
   *     Relaciones iniciales
   *       profundiza · es profundizada por
   *       se opone a · se opone a
   *
   * Sin esa página, o sin ese bloque, rige lo que Vera trae —@invariant
   * DefaultsLiveInTheCode—, que es un mínimo para que explicar una relación no
   * exija antes construir un vocabulario.
   */
  /*
   * La página que gobierna el vocabulario.
   *
   * Se encuentra por `special-kind`, que es la única palabra que Vera no puede
   * dejar que declare el corpus: es con la que se encuentra la página donde el
   * corpus declara las demás.
   */
  const ontologyPage = () => governing('ontology');

  /*
   * Los hijos del bloque de la ontología que empieza por esa palabra.
   *
   * Se le quitan las almohadillas antes de mirar: un apartado de una página se
   * escribe como encabezado, y exigir el texto desnudo hacía que declarar algo
   * bien escrito no sirviera de nada — sin decirlo, además.
   */
  const opens = (content: string, opening: RegExp): boolean =>
    opening.test(content.trim().replace(/^#{1,6}\s+/, ''));

  const declared = (opening: RegExp): string[] => {
    const ontology = ontologyPage();
    if (ontology === undefined) return [];
    const heading = graph.blocksOf(ontology.id).find((block) => opens(block.content, opening));
    if (heading === undefined) return [];
    return graph
      .blocksOf(ontology.id)
      .filter((block) => block.parent === heading.stableId)
      .map((block) => block.content.trim())
      .filter((line) => line !== '');
  };

  /*
   * Cómo llama este corpus a las propiedades que el dominio necesita conocer.
   *
   * Se lee al arrancar y cada vez que hace falta, porque la página que las
   * declara se edita como cualquier otra y cambiarla no debería pedir reiniciar.
   */
  /*
   * Las páginas que dicen de qué está hecho este corpus.
   *
   * Se buscan por lo que declaran gobernar y no por su título: una página se
   * puede llamar como quiera y seguir siendo la de las propiedades. Ver
   * specs/special-pages.allium.
   */
  const governing = (kind: string) =>
    graph
      .pages()
      .find((candidate) =>
        graph
          .propertiesOf(candidate.id)
          .some((property) => property.key === SPECIAL_KIND && property.value === kind),
      );

  /**
   * Las páginas que gobiernan Vera son permanentes y deliberadas.
   *
   * Se acepta tanto la junta canónica `special-kind` como la declaración humana
   * `tipo=página especial`: durante una migración una puede llegar antes que la
   * otra, y en esa ventana conviene proteger de más, no de menos.
   */
  const isSpecialPage = (pageId: string): boolean => {
    const folded = (value: string): string =>
      value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es').trim();
    const names = propertyNames();
    return graph.propertiesOf(pageId).some(
      (property) =>
        property.key === SPECIAL_KIND ||
        (folded(property.key) === folded(names.kind) && folded(property.value) === 'pagina especial'),
    );
  };

  /**
   * Una declaración rectora (`special-kind`) no se retira nunca desde la
   * interfaz. Una página heredada que sólo conserva el tipo humano puede salir
   * de circulación, pero únicamente después de dos decisiones explícitas:
   * declararla obsoleta y marcarla para borrar.
   */
  const isSpecialPageProtectedFromDeletion = (pageId: string): boolean => {
    const folded = (value: string): string =>
      value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es').trim();
    const properties = graph.propertiesOf(pageId);
    if (properties.some((property) => property.key === SPECIAL_KIND)) return true;
    if (!isSpecialPage(pageId)) return false;
    const obsolete = properties.some(
      (property) => folded(property.key) === 'estado' && folded(property.value) === 'obsoleta',
    );
    const marked = properties.some(
      (property) => folded(property.key) === folded(propertyNames().discard_request),
    );
    return !(obsolete && marked);
  };

  /*
   * Los bloques de una página especial que declaran algo.
   *
   * Un bloque declara cuando lleva propiedades colgando; la prosa que lo rodea
   * —lo que alguien escribió para explicar de qué va la página, por qué se
   * decidió tal cosa— no lleva ninguna y por eso no se lee como una declaración.
   * Así la página no necesita apartados con nombres mágicos, y quien la escribe
   * puede ordenarla como quiera.
   */
  const declaredIn = (kind: string): DeclaredBlock[] => {
    const page = governing(kind);
    if (page === undefined) return [];
    return graph
      .blocksOf(page.id)
      .map((block) => ({
        // Se nombra el bloque para que lo declarado se pueda corregir donde se
        // lee. Ver `DeclaredBlock.block`.
        block: block.stableId,
        content: block.content,
        properties: graph
          .propertiesOf(block.stableId)
          .map((one) => ({ key: one.key, value: one.value })),
      }))
      .filter((block) => block.content.trim() !== '' && block.properties.length > 0);
  };

  /** Cada propiedad de este corpus, con qué clase de campo es. */
  const declaredProperties = () => readPropertyDeclarations(declaredIn('properties'));

  /** Cada clase de cosa, con qué propiedades la constituyen. */
  const declaredObjects = () => readObjectDeclarations(declaredIn('objects'));

  /**
   * Tipos que la puerta de captura puede ofrecer sin abrir el corpus.
   *
   * `Referencia` es parte del contrato histórico de Vera Clip incluso en una
   * biblioteca antigua que todavía no materializó VERA: Objetos. Los tipos de
   * arranque conservan esa compatibilidad; las declaraciones vivas agregan o
   * reemplazan su grafía sin exponer páginas ordinarias.
   */
  const captureTypeNames = (): string[] => {
    const names = new Map<string, string>();
    for (const name of ['Referencia', 'Web', 'Libro', 'Repositorio']) names.set(titleKey(name), name);
    for (const one of STARTER_OBJECT_DEFINITIONS) names.set(titleKey(one.name), one.name);
    for (const one of declaredObjects()) names.set(titleKey(one.name), one.name);
    return [...names.values()];
  };

  /** Las clases que una página declara, con los nombres canónicos del corpus. */
  const pageTypesOf = (page: string): string[] => {
    const kind = propertyNames().kind;
    return graph.propertiesOf(page)
      .filter((one) => titleKey(one.key) === titleKey(kind))
      .flatMap((one) => answersIn(one.value));
  };

  type PropertyReferenceView = {
    property: string;
    definition: string;
    targetTitle: string;
    targetPage: string | null;
    expectedTypes: string[];
    actualTypes: string[];
    status: 'resolved' | 'unresolved' | 'incompatible';
  };

  /**
   * Las aristas escritas como propiedades de página.
   *
   * El título limpio sigue siendo el dato portable. La identidad y la
   * compatibilidad se reconstruyen al leer, de modo que una página renombrada o
   * una ontología corregida no deje una segunda verdad persistida y divergente.
   */
  const propertyReferencesOf = (
    page: string,
    canRead: (page: string) => boolean,
    definitions: ReturnType<typeof declaredProperties> = declaredProperties(),
  ): PropertyReferenceView[] => {
    return graph.propertiesOf(page).flatMap((property) => {
      const definition = propertyDeclarationForKey(definitions, property.key);
      if (definition?.field !== 'enlace') return [];
      const values = definition.many ? listedValues(property.value) : [property.value.trim()].filter(Boolean);
      return values.map((targetTitle) => {
        const found = graph.pageTitled(targetTitle);
        const readable = found !== undefined && canRead(found.id);
        const actualTypes = readable ? pageTypesOf(found.id) : [];
        const expected = new Set(definition.range.map(titleKey));
        const compatible = expected.size === 0 || actualTypes.some((one) => expected.has(titleKey(one)));
        return {
          property: property.key,
          definition: definition.block,
          targetTitle,
          targetPage: readable ? found.id : null,
          expectedTypes: definition.range,
          actualTypes,
          status: !readable ? 'unresolved' : compatible ? 'resolved' : 'incompatible',
        } satisfies PropertyReferenceView;
      });
    });
  };

  /** Propiedades portables con la declaración que gobierna su presentación. */
  const propertyViewsOf = (
    page: string,
    definitions: ReturnType<typeof declaredProperties> = declaredProperties(),
  ) => {
    return graph.propertiesOf(page).map((property) => {
      const definition = propertyDeclarationForKey(definitions, property.key);
      const reading = definition === undefined
        ? null
        : readFieldValue(definition.field, property.value, definition.values);
      return {
        key: property.key,
        value: property.value,
        ...(reading === null ? {} : {
          valueState: reading.state,
          canonicalValue: reading.canonical,
          valueProblem: reading.reason,
        }),
        ...(definition === undefined ? {} : {
          definition: {
            block: definition.block,
            field: definition.field,
            input: definition.input,
            many: definition.many,
            range: definition.range,
            values: definition.values,
          },
        }),
      };
    });
  };

  let propertyReferenceEdgesCache: { sequence: number; edges: NeighbourhoodEdge[] } | null = null;
  const propertyReferenceEdges = (canRead: (page: string) => boolean): NeighbourhoodEdge[] => {
    const sequence = graph.log().lastSequence;
    if (propertyReferenceEdgesCache?.sequence === sequence) {
      return propertyReferenceEdgesCache.edges.filter((edge) => canRead(edge.source) && canRead(edge.target));
    }
    const definitions = declaredProperties();
    /*
     * El mapa necesita sólo los extremos y la frase que origina la arista.
     *
     * Pasar por `propertyReferencesOf` calculaba además compatibilidad de tipos
     * para cada referencia. Esa lectura vuelve a resolver el vocabulario rector
     * y sirve en la ficha de la página, pero el mapa no la muestra ni la usa.
     * En un corpus grande convertía cada apertura del mapa en cientos de lecturas
     * repetidas de Objetos y Propiedades. Proyectar aquí únicamente el contrato
     * de la arista conserva la autorización y el rango declarado sin pagar una
     * vista que se descarta inmediatamente.
     */
    const edges = graph.pages().flatMap((page) => graph.propertiesOf(page.id).flatMap((property) => {
      const definition = propertyDeclarationForKey(definitions, property.key);
      if (definition?.field !== 'enlace' || definition.range.length === 0) return [];
      const values = definition.many
        ? listedValues(property.value)
        : [property.value.trim()].filter(Boolean);
      return values.flatMap((targetTitle) => {
        const target = graph.pageTitled(targetTitle);
        if (target === undefined) return [];
        return [{
          source: page.id,
          target: target.id,
          evidence: {
            kind: 'property_reference' as const,
            relation: 'property_reference',
            block: `property-reference:${page.id}:${definition.block}`,
            phrase: `${property.key}:: ${targetTitle}`,
            revision: null,
          },
        }];
      });
    }));
    propertyReferenceEdgesCache = { sequence, edges };
    return edges.filter((edge) => canRead(edge.source) && canRead(edge.target));
  };

  /**
   * Qué se puede contestar a una propiedad en esta página.
   *
   * La declaración gobierna el orden y hace ofrecibles incluso palabras que
   * todavía no se han usado. Lo observado conserva su frecuencia verdadera y
   * aporta la cola que aún no fue curada. Separar ambas procedencias evita la
   * vieja trampa de fingir usos para conseguir un selector.
   */
  const domainOf = (
    key: string,
    canRead: (page: string) => boolean,
    sourcePage?: string,
  ): { value: string; uses: number; declared?: boolean }[] => {
    const observed = graph.observedValuesOf(key);
    const declaration = propertyDeclarationForKey(declaredProperties(), key);
    if (declaration === undefined) return observed;

    /*
     * Un rango de referencia no es una lista copiada de nombres. Se deriva de
     * las páginas que hoy pertenecen a las plantillas admitidas y por eso el
     * autocompletado sigue altas, bajas y cambios de tipo sin una migración.
     */
    if (declaration.field === 'enlace') {
      const admitted = new Set(declaration.range.map(titleKey));
      const used = new Map(observed.map((one) => [titleKey(one.value), one.uses]));
      const candidates = graph.pages()
        .filter((page) => canRead(page.id))
        .filter((page) => page.id !== sourcePage)
        .filter((page) => admitted.size === 0
          || pageTypesOf(page.id).some((one) => admitted.has(titleKey(one))))
        .sort((left, right) => left.title.localeCompare(right.title, 'es'))
        .map((page) => ({
          value: page.title,
          uses: used.get(titleKey(page.title)) ?? 0,
          // Un rango declara qué páginas son admisibles. Sin rango, todas las
          // páginas existentes son buscables, pero no forman un vocabulario
          // cerrado que deba desplegarse entero como menú.
          ...(admitted.size > 0 ? { declared: true } : {}),
        }));
      const named = new Set(candidates.map((one) => titleKey(one.value)));
      return admitted.size > 0
        ? [...candidates, ...observed.filter((one) => !named.has(titleKey(one.value)))]
        : candidates;
    }

    /*
     * `tipo` no mantiene una segunda lista en Propiedades: sus respuestas son
     * exactamente las clases declaradas en VERA: Objetos. Duplicarlas aquí
     * permitiría que ambas páginas discreparan y volvería a introducir la
     * errata que esto evita —por ejemplo, ofrecer `Nota` y `nota` como si
     * fueran dos clases. Los demás dominios cerrados sí toman sus `valores::`
     * de la declaración de la propiedad.
     */
    const values =
      titleKey(declaration.role ?? '') === 'kind'
        ? declaredObjects().map((one) => one.name)
        : declaration.values;
    if (values.length === 0) return observed;

    // Las variantes de caja y diacríticos son una sola respuesta; sus usos se
    // suman bajo la grafía canónica en vez de competir en el desplegable.
    const used = new Map<string, number>();
    for (const one of observed) {
      const named = titleKey(one.value);
      used.set(named, (used.get(named) ?? 0) + one.uses);
    }
    const declared = values.map((value) => ({
      value,
      uses: used.get(titleKey(value)) ?? 0,
      declared: true,
    }));
    const named = new Set(values.map(titleKey));
    return [...declared, ...observed.filter((one) => !named.has(titleKey(one.value)))];
  };

  /**
   * Las claves que una página ya escribe y las que su objeto declara que le
   * corresponden. Esto permite que una propiedad gobernada ofrezca su dominio
   * antes de tener valor: precisamente cuando hace falta elegir el primero.
   */
  const domainKeysOf = (page: string): string[] => {
    const keys = new Map<string, string>();
    for (const property of graph.propertiesOf(page)) {
      keys.set(titleKey(property.key), property.key);
    }
    const names = propertyNames();
    const kinds = graph.propertiesOf(page)
      .filter((one) => titleKey(one.key) === titleKey(names.kind))
      .flatMap((one) => answersIn(one.value))
      .map(titleKey);
    for (const object of declaredObjects()) {
      if (!kinds.includes(titleKey(object.name))) continue;
      for (const property of object.properties) keys.set(titleKey(property), property);
    }
    return [...keys.values()];
  };

  /** Cada tipo de arista que este corpus ofrece al escribir una relación. */
  const declaredRelations = () => readRelationDeclarations(declaredIn('relations'));

  /** Cambia sólo el nombre de la primera línea y conserva su explicación. */
  const renamedDeclarationContent = (content: string, next: string): string => {
    const lines = content.split('\n');
    const first = lines[0] ?? '';
    const prefix = first.match(/^\s*[-*·]\s*/u)?.[0] ?? '';
    const marked = first.slice(prefix.length).trim();
    const suffix = marked.match(/\s+[—–:]\s+.*$/u)?.[0] ?? '';
    lines[0] = `${prefix}${next}${suffix}`;
    return lines.join('\n');
  };

  /**
   * Plan de renombrado de una propiedad identificada por su bloque rector.
   *
   * Sólo toca asignaciones y referencias estructurales. Encontrar la palabra en
   * una frase no convierte esa frase en propiedad, de modo que el texto libre no
   * entra jamás al plan.
   */
  const propertyRenameImpact = (blockId: string, next: string, language: string) => {
    const definition = declaredProperties().find((one) => one.block === blockId);
    const block = graph.block(blockId);
    if (definition === undefined || block === undefined) return null;
    const fromKey = titleKey(definition.name);
    const toKey = titleKey(next);
    const changes: Change[] = [];
    const conflicts: { subject: string; current: string; target: string }[] = [];
    let pages = 0;
    let blocks = 0;

    const migrateSubject = (subject: string, kind: 'page' | 'block'): void => {
      const properties = graph.propertiesOf(subject);
      const sources = properties.filter((one) => titleKey(one.key) === fromKey);
      if (sources.length === 0) return;
      const source = sources[0]!;
      const target = properties.find((one) => titleKey(one.key) === toKey && !sources.includes(one));
      // Dos variantes de la misma clave sobre un sujeto colapsarían en una sola
      // asignación. Aunque coincidan en valor, eso requiere una conciliación
      // explícita; un renombrado no decide cuál de las dos era canónica.
      if (sources.length > 1 || target !== undefined) {
        conflicts.push({ subject, current: source.value, target: target?.value ?? sources[1]?.value ?? source.value });
        return;
      }
      if (source.key === next) return;
      const targetSubject = kind === 'page' ? { page: subject } : { block: subject };
      changes.push({
        kind: 'set_property', ...targetSubject,
        propertyKey: next, propertyValue: source.value,
      });
      changes.push({ kind: 'remove_property', ...targetSubject, propertyKey: source.key });
      if (kind === 'page') pages += 1;
      else blocks += 1;
    };

    for (const page of graph.pages()) migrateSubject(page.id, 'page');
    for (const one of graph.allBlocks()) migrateSubject(one.stableId, 'block');

    let templates = 0;
    for (const object of declaredObjects()) {
      const declaredBlock = graph.block(object.block);
      if (declaredBlock === undefined) continue;
      const properties = graph.propertiesOf(object.block);
      const held = properties.find((one) => titleKey(one.key) === 'propiedades');
      if (held !== undefined) {
        const listed = held.value.split(',').map((one) => one.trim()).filter(Boolean);
        if (listed.some((one) => titleKey(one) === fromKey)) {
          const rewritten = listed.map((one) => titleKey(one) === fromKey ? next : one).join(', ');
          changes.push({
            kind: 'set_property', block: object.block,
            propertyKey: held.key, propertyValue: rewritten,
          });
          templates += 1;
        }
      }
      const stage = properties.find((one) => titleKey(one.key) === 'etapa');
      if (stage !== undefined && titleKey(stage.value) === fromKey) {
        changes.push({
          kind: 'set_property', block: object.block,
          propertyKey: stage.key, propertyValue: next,
        });
        templates += 1;
      }
    }

    changes.push({
      kind: 'edit_block', block: blockId,
      content: renamedDeclarationContent(block.content, next),
    });
    changes.push({
      kind: 'set_property', block: blockId,
      propertyKey: `rótulo ${language}`, propertyValue: next,
    });

    const revision = latestBlockRevision(graph, blockId);
    return {
      definition: blockId,
      from: definition.name,
      to: next,
      language,
      assignments: { pages, blocks },
      templates,
      conflicts,
      changes,
      ifRevisions: revision === null ? {} : { [blockId]: revision },
    };
  };

  /*
   * Cómo llama este corpus a lo que el dominio necesita conocer.
   *
   * De las dos páginas donde puede estar dicho, porque los papeles no son todos
   * de claves: `kind` o `topic` nombran una propiedad y se declaran en
   * «Propiedades»; `day` nombra la clase con que nace un día, que es un valor de
   * `tipo` y por tanto una clase de «Objetos». Leer sólo la primera obligaba a
   * escribir `bitácora` allí como si fuera una clave, y quedaba declarada dos
   * veces —bien como clase, mal como propiedad—.
   *
   * Y si no hay ninguna, la lista de la ontología, que es como se declaraba
   * antes. Un corpus que ya lo escribió así no tiene por qué enterarse de que
   * Vera cambió de sitio.
   */
  const propertyNames = () => {
    const roles = [...declaredProperties(), ...declaredObjects()].filter(
      (one) => one.role !== null,
    );
    if (roles.length > 0) return namesFromRoles(roles);
    return readPropertyNames(declared(/^Nombres de propiedades/i));
  };

  type AxiomImpactState = 'conforming' | 'missing' | 'incompatible';
  type AxiomImpactPage = {
    id: string;
    title: string;
    state: AxiomImpactState;
    says: string;
  };

  /**
   * Contrasta una frase completa con las páginas reales del objeto elegido.
   *
   * Leer no corrige: el resultado conserva la diferencia entre ausencia y
   * contradicción, nombra páginas concretas y fija la secuencia observada para
   * que la vista no parezca una verdad eterna del corpus.
   */
  const propertyAxiomImpact = (said: {
    object: string;
    property: string;
    many: boolean;
    targetKind: 'field' | 'object';
    target: string;
  }, canRead: (page: string) => boolean) => {
    const objectName = said.object.trim();
    const propertyName = said.property.trim();
    const target = said.target.trim();
    if (objectName === '' || propertyName === '' || target === '') return null;
    const declarations = declaredProperties();
    const definition = propertyDeclarationForKey(declarations, propertyName);
    const field = said.targetKind === 'field'
      ? FIELD_KINDS.find((one) => titleKey(one) === titleKey(target)) ?? null
      : null;
    if (said.targetKind === 'field' && field === null) return null;

    const matchesProperty = (key: string): boolean => {
      const held = propertyDeclarationForKey(declarations, key);
      return definition === undefined
        ? titleKey(key) === titleKey(propertyName)
        : held?.block === definition.block;
    };
    const candidates = graph.pages()
      .filter((page) => canRead(page.id))
      .filter((page) => pageTypesOf(page.id).some((one) => titleKey(one) === titleKey(objectName)))
      .sort((left, right) => left.title.localeCompare(right.title, 'es'));

    const pages: AxiomImpactPage[] = candidates.map((page) => {
      const assignments = graph.propertiesOf(page.id).filter((one) => matchesProperty(one.key));
      if (assignments.length === 0) {
        return {
          id: page.id, title: page.title, state: 'missing',
          says: `No declara «${propertyName}».`,
        };
      }
      const values = assignments.flatMap((one) =>
        said.many ? listedValues(one.value) : [one.value.trim()].filter(Boolean));
      if (values.length === 0) {
        return {
          id: page.id, title: page.title, state: 'missing',
          says: `Declara «${propertyName}» sin valor.`,
        };
      }
      if (!said.many && (assignments.length !== 1 || values.length !== 1)) {
        return {
          id: page.id, title: page.title, state: 'incompatible',
          says: `Declara más de un valor para «${propertyName}».`,
        };
      }
      if (said.targetKind === 'field') {
        const problem = values
          .map((value) => readFieldValue(field, value, definition?.values ?? []))
          .find((one) => one.state === 'invalid' || one.state === 'unlisted');
        return problem === undefined
          ? {
              id: page.id, title: page.title, state: 'conforming',
              says: `«${propertyName}» cumple el tipo «${target}».`,
            }
          : {
              id: page.id, title: page.title, state: 'incompatible',
              says: problem.reason ?? `«${propertyName}» no cumple el tipo «${target}».`,
            };
      }
      const incompatible = values.find((value) => {
        const referenced = graph.pageTitled(value);
        return referenced === undefined || !canRead(referenced.id) ||
          !pageTypesOf(referenced.id).some((one) => titleKey(one) === titleKey(target));
      });
      return incompatible === undefined
        ? {
            id: page.id, title: page.title, state: 'conforming',
            says: `«${propertyName}» referencia ${said.many ? 'páginas' : 'una página'} de tipo «${target}».`,
          }
        : {
            id: page.id, title: page.title, state: 'incompatible',
            says: `«${incompatible}» no resuelve a una página legible de tipo «${target}».`,
          };
    });
    const counts = {
      conforming: pages.filter((one) => one.state === 'conforming').length,
      missing: pages.filter((one) => one.state === 'missing').length,
      incompatible: pages.filter((one) => one.state === 'incompatible').length,
    };
    const sample = (['incompatible', 'missing', 'conforming'] as const)
      .flatMap((state) => pages.filter((one) => one.state === state).slice(0, 10));
    const latest = graph.operations().slice(-1)[0];
    return {
      observedSequence: latest?.sequence ?? 0,
      total: pages.length,
      counts,
      pages: sample,
      truncated: pages.length > sample.length,
    };
  };

  /** Usos reales de una relación, leídos desde las conectivas del corpus. */
  const relationAxiomImpact = (said: {
    name: string;
    inverse: string;
    domain: string;
    range: string;
  }, canRead: (page: string) => boolean) => {
    const name = said.name.trim();
    const inverse = said.inverse.trim();
    const domain = said.domain.trim();
    const range = said.range.trim();
    if ([name, inverse, domain, range].some((one) => one === '')) return null;
    const observed: Array<{
      id: string;
      fromPage: string;
      fromTitle: string;
      toPage: string | null;
      toTitle: string;
      state: 'conforming' | 'incompatible' | 'unresolved';
      says: string;
    }> = [];
    for (const crossing of graph.crossings()) {
      const direct = crossing.term !== null && titleKey(crossing.term) === titleKey(name);
      const reversed = crossing.term !== null && titleKey(crossing.term) === titleKey(inverse);
      if (!direct && !reversed) continue;
      const fromId = direct ? crossing.fromPage : crossing.toPage;
      const toId = direct ? crossing.toPage : crossing.fromPage;
      if (fromId === null || !canRead(fromId)) continue;
      const from = graph.page(fromId);
      if (from === undefined) continue;
      const to = toId === null || !canRead(toId) ? undefined : graph.page(toId);
      const fromTitle = from.title;
      const toTitle = to?.title ?? crossing.targetTitle;
      if (to === undefined) {
        observed.push({
          id: crossing.stableId, fromPage: fromId, fromTitle, toPage: null, toTitle,
          state: 'unresolved' as const,
          says: `El destino «${toTitle}» no resuelve a una página legible.`,
        });
        continue;
      }
      const fromFits = pageTypesOf(from.id).some((one) => titleKey(one) === titleKey(domain));
      const toFits = pageTypesOf(to.id).some((one) => titleKey(one) === titleKey(range));
      observed.push({
        id: crossing.stableId, fromPage: from.id, fromTitle, toPage: to.id, toTitle,
        state: fromFits && toFits ? 'conforming' as const : 'incompatible' as const,
        says: fromFits && toFits
          ? `El origen es «${domain}» y el destino es «${range}».`
          : `Se esperaba «${domain}» → «${range}».`,
      });
    }
    const counts = {
      conforming: observed.filter((one) => one.state === 'conforming').length,
      incompatible: observed.filter((one) => one.state === 'incompatible').length,
      unresolved: observed.filter((one) => one.state === 'unresolved').length,
    };
    const sample = (['incompatible', 'unresolved', 'conforming'] as const)
      .flatMap((state) => observed.filter((one) => one.state === state).slice(0, 10));
    return {
      observedSequence: graph.operations().slice(-1)[0]?.sequence ?? 0,
      total: observed.length,
      counts,
      uses: sample,
      truncated: observed.length > sample.length,
    };
  };

  /*
   * Qué páginas vinieron de fuera, y de qué ítem cada una.
   *
   * Se deriva del corpus y no de una tabla: la procedencia está escrita en la
   * página que vino —`fuente:: zotero`, `zotero:: ABCD1234`— y por eso sobrevive
   * a exportar el corpus, a reconstruirlo del log y a mirarlo con un editor de
   * texto. Una tabla aparte diciendo lo mismo es una tabla que un día dice otra
   * cosa.
   */
  const broughtFrom = (source: string): Map<string, { page: string; version: number }> => {
    const found = new Map<string, { page: string; version: number }>();
    for (const page of graph.pages()) {
      const properties = graph.propertiesOf(page.id);
      const from = properties.find((one) => one.key === BIBLIOGRAPHY_NAMES.source);
      if (from === undefined || from.value.trim().toLowerCase() !== source) continue;
      const key = properties.find((one) => one.key === BIBLIOGRAPHY_NAMES.key);
      if (key === undefined) continue;
      const version = properties.find((one) => one.key === BIBLIOGRAPHY_NAMES.version);
      found.set(key.value.trim(), {
        page: page.id,
        version: Number(version?.value ?? 0) || 0,
      });
    }
    return found;
  };

  /*
   * Traer un ítem: se vuelve una página, o refresca la que ya era.
   *
   * Escribe por la puerta de siempre —una operación por cambio, con su autor y
   * su secuencia— y por el canal `import`, que es lo que este acto es: material
   * que viene de fuera. Firma quien es dueño del grafo, porque es quien pidió
   * traerlo; el ítem no lo escribió nadie de aquí, y eso lo dice la procedencia
   * que la página lleva puesta.
   */
  const bringItem = (
    found: ZoteroItem,
    library: string,
    notes: readonly string[],
  ): { page: string; title: string; created: boolean; refreshed: boolean } => {
    const stamp = Date.now();
    let step = 0;
    const write = (change: Change): string | null => {
      const outcome = graph.submitOperation({
        originId: `zotero:${found.key}:${stamp}:${(step += 1)}`,
        participant: owner.id,
        channel: 'import',
        change,
      });
      if (outcome.status !== 'applied') return null;
      if (persist(outcome.operation) !== null) return null;
      return outcome.operation.subjectId;
    };

    const kind = propertyNames().kind;
    const held = broughtFrom('zotero').get(found.key);
    const properties = propertiesFor(found, library, kind, 'Referencia');

    if (held !== undefined) {
      /*
       * Ya estaba. Se refresca sólo si Zotero tiene algo más nuevo.
       *
       * Y se refrescan las propiedades, no los bloques: lo que alguien escribió
       * en esa página después de traerla es suyo, y una sincronización que lo
       * pisara convertiría el corpus en una copia de Zotero. @guarantee
       * VeraAggregatesResearchContext.
       */
      if (found.version > held.version) {
        for (const property of properties) {
          write({
            kind: 'set_property',
            page: held.page,
            propertyKey: property.key,
            propertyValue: property.value,
          });
        }
      }
      return {
        page: held.page,
        title: graph.page(held.page)?.title ?? found.title,
        created: false,
        refreshed: found.version > held.version,
      };
    }

    const title = titleFor(found, (name) => graph.pageTitled(name) !== undefined);
    const made = write({ kind: 'create_page', title, visibility: 'private' });
    if (made === null) throw new Error('el dominio rechazó crear la página del ítem');
    for (const property of properties) {
      write({
        kind: 'set_property',
        page: made,
        propertyKey: property.key,
        propertyValue: property.value,
      });
    }
    const blocks = blocksFor(found, notes);
    blocks.forEach((content, index) => {
      write({ kind: 'create_block', page: made, parent: null, position: index, content });
    });
    return { page: made, title, created: true, refreshed: false };
  };

  /*
   * Los medios que una página nombra, con a qué objeto resuelve cada ruta.
   *
   * El bloque conserva su `../assets/foo.png` —lo que mantiene portable la
   * proyección Markdown— y aquí viaja a qué apunta. Lo necesitan la vista de la
   * página y el papel del que sale un PDF.
   */
  /**
   * La página leída como recorrido si prepara o ya sostiene un argumento.
   *
   * Nada de esto se guarda: los nodos son las referencias que el texto lleva, las
   * conectivas son lo que queda del texto al quitarlas y los cruces son los pares
   * de nodos consecutivos. Se calcula al mirar, y por eso un cruce a campo través
   * puede contestar distinto mañana sin que el recorrido se toque.
   *
   * Ver packages/core/src/trail.ts y specs/trail.allium.
   */
  const trailOf = (pageId: string): Trail | null => {
    if (isSpecialPage(pageId)) return null;
    const names = propertyNames();
    const template = compositionTemplateFor(
      graph.propertiesOf(pageId),
      declaredObjects(),
      names.kind,
    );
    if (template?.composition?.ordered !== true) return null;
    const intent = graph
      .propertiesOf(pageId)
      .find((one) => one.key.trim().toLowerCase() === 'propósito');
    return readTrail({
      page: pageId,
      intent: intent?.value.trim() ?? null,
      blocks: graph.blocksOf(pageId).map((block) => ({
        stableId: block.stableId,
        parent: block.parent,
        position: block.position,
        content: block.content,
        testimony:
          graph
            .propertiesOf(block.stableId)
            .find((one) => one.key.trim().toLowerCase() === TESTIMONY_KEY)
            ?.value ?? null,
        citedCrossing:
          graph.propertiesOf(block.stableId)
            .find((one) => one.key.trim().toLowerCase() === 'conectiva')
            ?.value ?? null,
        citedRevision:
          graph.propertiesOf(block.stableId)
            .find((one) => one.key.trim().toLowerCase() === 'revisión de conectiva')
            ?.value ?? null,
      })),
      resolve: (title) => graph.pageTitled(title)?.id ?? null,
      resolveBlock: (id) => {
        const block = graph.block(id);
        if (block === undefined) return null;
        const page = graph.page(block.page);
        return page === undefined ? null : { page: page.id, title: page.title };
      },
      /*
       * Sin contar los enlaces que salen del propio recorrido. Un recorrido
       * enlaza a todas sus paradas —es lo que lo hace encontrable desde cada
       * una— y contarlos haría que todo cruce fuera por camino por construcción.
       */
      linked: (a, b) =>
        graph
          .backlinks(b)
          .some((link) => link.sourcePage === a && link.sourcePage !== pageId) ||
        graph
          .backlinks(a)
          .some((link) => link.sourcePage === b && link.sourcePage !== pageId),
      relation: (from, to) => {
        const crossing = graph.crossingsOut(from).find((one) => one.toPage === to);
        if (crossing === undefined) return null;
        const revision = graph.revisions()
          .filter((one) => one.crossing === crossing.stableId)
          .at(-1)?.operation;
        if (revision === undefined) return null;
        return { id: crossing.stableId, revision, content: crossing.said };
      },
    });
  };

  const assetsOf = (pageId: string): { path: string; url: string; mediaType: string; description: string | null; alternativeText: string | null }[] => {
    const text = graph
      .blocksOf(pageId)
      .map((block) => block.content)
      .join('\n');
    return media
      // El editor escribe los blancos codificados para que el destino Markdown
      // sea inequívoco; el almacén conserva el nombre humano. Ambas grafías
      // nombran la misma referencia y tienen que hacer viajar el objeto.
      .filter((entry) => text.includes(entry.path) || text.includes(entry.path.replace(/ /g, '%20')))
      .map((entry) => ({ ...entry, url: `/media/${entry.hash}` }));
  };

  /*
   * De qué servidores acepta este corpus una incrustación.
   *
   * Ninguno por omisión: que algo de fuera corra dentro de una página propia no
   * puede decidirlo quien pegó la dirección —una dirección se copia sin mirar—,
   * así que lo decide el corpus, en la página que ya gobierna el resto de su
   * vocabulario. Ver specs/executable-content-sandbox.allium.
   */
  const embedHosts = (): string[] => {
    const page = governing('embeddings');
    const current = page === undefined
      ? []
      : graph.blocksOf(page.id)
        .flatMap((block) => {
          const host = graph.propertiesOf(block.stableId)
            .find((property) => property.key.trim().toLowerCase() === 'servidor')
            ?.value.trim();
          return host === undefined || host === '' ? [] : [host];
        });
    const written = current.length > 0 ? current : declared(/^Incrustaciones/i);
    return written
      .map((line) => line.replace(/^[-*·]\s*/, '').trim())
      // Un renglón puede llevar una explicación detrás del servidor; lo que vale
      // es la primera palabra, que es la que nombra a quien aloja.
      .map((line) => (line.split(/[\s—·]/)[0] ?? '').trim().toLowerCase())
      // Y sólo cuenta si tiene forma de servidor, para que el apartado pueda
      // llevar prosa entre los renglones sin que una frase acabe leyéndose como
      // un permiso.
      .filter((host) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host));
  };
  graph.namesProperties(propertyNames());
  graph.namesRelations(namesFromRelationRoles(declaredRelations()));

  const relationVocabulary = (): { name: string; inverse: string }[] => {
    const current = declaredRelations();
    if (current.length > 0) {
      return current
        .filter((relation) => relation.status?.trim().toLowerCase() !== 'obsoleta')
        .map((relation) => ({ name: relation.name, inverse: relation.inverse }));
    }
    const ontology = ontologyPage();
    if (ontology === undefined) return STARTER_RELATIONS;

    const heading = graph
      .blocksOf(ontology.id)
      .find((block) => opens(block.content, /^Relaciones/i));
    if (heading === undefined) return STARTER_RELATIONS;

    const written = graph
      .blocksOf(ontology.id)
      .filter((block) => block.parent === heading.stableId)
      .map((block) => block.content.split(/\s+[·/|]\s+/).map((one) => one.trim()))
      .filter((pair) => pair[0] !== undefined && pair[0] !== '')
      // Un término sin recíproco escrito es su propio recíproco: se lee igual
      // desde los dos lados, que es lo que un simétrico hace.
      .map((pair) => ({ name: pair[0] as string, inverse: pair[1] ?? (pair[0] as string) }));

    return written.length > 0 ? written : STARTER_RELATIONS;
  };

  const send = (response: ServerResponse, status: number, payload: unknown): void => {
    const plain = Buffer.from(JSON.stringify(payload));
    const acceptsGzip = String(response.req.headers['accept-encoding'] ?? '')
      .split(',')
      .some((offered) => {
        const [encoding, ...parameters] = offered.split(';').map((part) => part.trim().toLowerCase());
        if (encoding !== 'gzip') return false;
        const quality = parameters.find((parameter) => parameter.startsWith('q='));
        return quality === undefined || Number(quality.slice(2)) > 0;
      });
    // Los mapas profundos superan con facilidad el megabyte. Comprimir sólo
    // respuestas no triviales conserva barata la API pequeña y evita pagar por
    // la red una representación JSON extraordinariamente repetitiva.
    const compressed = acceptsGzip && plain.byteLength >= 1024;
    const body = compressed ? gzipSync(plain, { level: 1 }) : plain;
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': body.byteLength,
      'vary': 'Accept-Encoding',
      ...(compressed ? { 'content-encoding': 'gzip' } : {}),
    });
    response.end(body);
  };

  const serveStatic = (
    response: ServerResponse,
    pathname: string,
    publicResponse = false,
  ): boolean => {
    if (webRoot === null) return false;
    const wanted = pathname === '/' ? '/index.html' : pathname;
    // normalize + prefijo: sin esto, `..` en la ruta saldría del directorio.
    const target = join(webRoot, normalize(wanted));
    if (!target.startsWith(webRoot) || !existsSync(target) || !statSync(target).isFile()) {
      return false;
    }
    response.writeHead(200, {
      'content-type': MIME[extname(target)] ?? 'application/octet-stream',
      'cache-control': wanted.startsWith(FINGERPRINTED) ? IMMUTABLE : REVALIDATE,
      ...(publicResponse
        ? {
            'content-security-policy':
              "default-src 'self'; connect-src 'self'; img-src 'self' data: blob: https:; " +
              "media-src 'self' blob:; frame-src 'self' data: https:; style-src 'self' 'unsafe-inline'; " +
              "script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'",
            'x-content-type-options': 'nosniff',
          }
        : {}),
    });
    createReadStream(target).pipe(response);
    return true;
  };

  /**
   * Quién está leyendo.
   *
   * Igual que al escribir: sale de la credencial o de la sesión humana. La
   * compatibilidad que asume al dueño sin prueba existe sólo en el perfil
   * personal; una colectiva exige sesión y concesión activa.
   */
  const reader = (
    header: string | undefined,
    humanSession: string | null,
  ):
    | { ok: true; participant: ParticipantId; credential: string | null }
    | { ok: false; detail: string } => {
    const secret = bearerOf(header);
    if (secret === null) {
      const participant = humanSession ?? (profile === 'personal' ? owner.id : null);
      if (participant === null) return { ok: false, detail: 'hace falta una sesión humana activa' };
      if (profile === 'collective' && !canReadCollective(store, participant)) {
        return { ok: false, detail: 'esta identidad no tiene acceso activo a la instancia' };
      }
      return { ok: true, participant, credential: null };
    }
    const resolved = resolveSecret(store, secret);
    /*
     * Una credencial que no resuelve se rechaza. No asciende.
     *
     * Antes caía al dueño, igual que la ausencia de credencial, y las dos cosas
     * no son la misma. No traer ninguna es lo que hoy es cierto en casa —la
     * aplicación corre en localhost y las personas todavía no se autentican—, y
     * se registra como lo que es. Traer una que está revocada, vencida o
     * inventada es otra cosa: es alguien presentando una llave que ya no abre, y
     * dársela por buena convertía la revocación en una operación sin efecto —el
     * cliente revocado seguía leyendo, ahora con el nombre del dueño encima— y
     * ensuciaba el único registro que promete decir quién leyó qué.
     *
     * Escribir ya lo hacía bien: `authorise` devuelve 401 desde el primer día.
     * Esto es leer poniéndose al día con escribir.
     */
    if (!resolved.ok) return { ok: false, detail: resolved.detail };
    return {
      ok: true,
      participant: resolved.credential.participant,
      credential: resolved.credential.id,
    };
  };

  /** Qué cliente dice ser. Se registra y no se cree. */
  const clientOf = (request: IncomingMessage): string | null => {
    const said =
      request.headers['mcp-name'] ??
      request.headers['x-vera-client'] ??
      request.headers['user-agent'];
    const one = Array.isArray(said) ? said[0] : said;
    return one === undefined ? null : one.slice(0, 200);
  };

  const handle = async (
    request: IncomingMessage,
    response: ServerResponse,
    forcedPublic = false,
  ): Promise<void> => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const readSmallJson = async (maximum = 64 * 1024): Promise<Record<string, unknown>> => {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of request) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += bytes.length;
        if (size > maximum) throw new Error(`el cuerpo excede ${maximum} bytes`);
        chunks.push(bytes);
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
    };
    const cookie = (name: string): string => {
      for (const part of (request.headers.cookie ?? '').split(';')) {
        const [key, ...value] = part.trim().split('=');
        if (key === name) return decodeURIComponent(value.join('='));
      }
      return '';
    };

    /*
     * Un origen público no es una segunda aplicación: es esta misma Vera bajo
     * otra autoridad. El dominio canónico decide la frontera en producción y
     * el segundo listener loopback la fuerza para la previsualización privada.
     * Una cabecera del cliente nunca puede elegirla.
     */
    const host = (request.headers.host ?? '').split(':')[0]?.toLowerCase() ?? '';
    let canonicalHost = '';
    try {
      canonicalHost = new URL(publicSite()?.canonicalDomain ?? '').hostname.toLowerCase();
    } catch {
      canonicalHost = '';
    }
    const publicOrigin = forcedPublic || (canonicalHost !== '' && host === canonicalHost);
    const publicAccess = publicOrigin;
    const humanSession = participantForSession(store, cookie('vera_session'));

    /*
     * Google exige que este archivo viva exactamente en el dominio del MCP,
     * responda 200 sin redirecciones y contenga el desafío emitido por
     * Connected Console. Sólo existe en la superficie pública: que alguien
     * alcance la Vera privada no demuestra autoridad sobre su dominio.
     */
    if (request.method === 'GET' && path === '/.well-known/google-connected-apps' && publicOrigin) {
      const tokens = options.googleConnectedAppsVerificationTokens ?? [];
      if (tokens.length === 0) { send(response, 404, { error: 'verificación de Google no configurada' }); return; }
      response.setHeader('cache-control', 'public, max-age=300');
      send(response, 200, { verification_tokens: tokens }); return;
    }

    const oauthIssuer = (publicSite()?.canonicalDomain ?? options.publicSite?.canonicalDomain ??
      `https://${request.headers.host ?? 'localhost'}`).replace(/\/$/, '');
    const oauthMetadata = {
      issuer: oauthIssuer,
      authorization_endpoint: `${oauthIssuer}/oauth/authorize`,
      token_endpoint: `${oauthIssuer}/oauth/token`,
      registration_endpoint: `${oauthIssuer}/oauth/register`,
      revocation_endpoint: `${oauthIssuer}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: OAUTH_SCOPES,
    };
    if (request.method === 'GET' && (path === '/.well-known/oauth-authorization-server' ||
      path === '/.well-known/oauth-authorization-server/mcp')) {
      send(response, 200, oauthMetadata); return;
    }
    if (request.method === 'GET' && (path === '/.well-known/oauth-protected-resource' ||
      path === '/.well-known/oauth-protected-resource/mcp')) {
      send(response, 200, { resource: `${oauthIssuer}/mcp`, authorization_servers: [oauthIssuer],
        scopes_supported: OAUTH_SCOPES, bearer_methods_supported: ['header'] }); return;
    }
    if (request.method === 'POST' && path === '/oauth/register') {
      try {
        const body = await readSmallJson();
        if (body['token_endpoint_auth_method'] !== undefined && body['token_endpoint_auth_method'] !== 'none') {
          send(response, 400, { error: 'invalid_client_metadata', error_description: 'sólo se admiten clientes públicos con PKCE' }); return;
        }
        const redirects = Array.isArray(body['redirect_uris'])
          ? body['redirect_uris'].filter((one): one is string => typeof one === 'string') : [];
        const client = registerOAuthClient(store, { clientName: typeof body['client_name'] === 'string'
          ? body['client_name'] : 'Cliente MCP', redirectUris: redirects });
        send(response, 201, { client_id: client.id, client_name: client.name, redirect_uris: client.redirectUris,
          token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'] });
      } catch (error) {
        send(response, 400, { error: 'invalid_client_metadata',
          error_description: error instanceof Error ? error.message : String(error) });
      }
      return;
    }
    if (request.method === 'GET' && path === '/oauth/authorize') {
      try {
        const pending = beginOAuthAuthorization(store, {
          clientId: url.searchParams.get('client_id') ?? '', redirectUri: url.searchParams.get('redirect_uri') ?? '',
          state: url.searchParams.get('state') ?? '', scope: url.searchParams.get('scope') ?? 'read',
          codeChallenge: url.searchParams.get('code_challenge') ?? '',
          codeChallengeMethod: url.searchParams.get('code_challenge_method') ?? '',
          responseType: url.searchParams.get('response_type') ?? '',
        });
        const consentOrigin = (options.reachableAt ?? `https://${request.headers.host ?? 'localhost'}`).replace(/\/$/, '');
        response.writeHead(302, { location: `${consentOrigin}/oauth/consent?id=${encodeURIComponent(pending.id)}`,
          'cache-control': 'no-store' }); response.end();
      } catch (error) {
        send(response, 400, { error: 'invalid_request', error_description: error instanceof Error ? error.message : String(error) });
      }
      return;
    }
    const readForm = async (): Promise<URLSearchParams> => {
      const chunks: Buffer[] = []; let size = 0;
      for await (const chunk of request) { const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += bytes.length; if (size > 64 * 1024) throw new Error('formulario demasiado grande'); chunks.push(bytes); }
      return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
    };
    if (request.method === 'POST' && path === '/oauth/token') {
      try {
        const form = await readForm(); const grant = form.get('grant_type'); const clientId = form.get('client_id') ?? '';
        const result = grant === 'authorization_code'
          ? exchangeOAuthCode(store, { code: form.get('code') ?? '', clientId,
            redirectUri: form.get('redirect_uri') ?? '', verifier: form.get('code_verifier') ?? '' })
          : grant === 'refresh_token'
            ? refreshOAuthToken(store, { refreshToken: form.get('refresh_token') ?? '', clientId })
            : null;
        if (result === null) { send(response, 400, { error: 'unsupported_grant_type' }); return; }
        response.setHeader('cache-control', 'no-store');
        response.setHeader('pragma', 'no-cache');
        send(response, 200, result);
      } catch (error) { send(response, 400, { error: 'invalid_grant',
        error_description: error instanceof Error ? error.message : String(error) }); }
      return;
    }
    if (request.method === 'POST' && path === '/oauth/revoke') {
      try { const form = await readForm(); revokeOAuthToken(store, form.get('token') ?? '');
        response.writeHead(200, { 'cache-control': 'no-store', 'content-length': '0' }); response.end();
      } catch { response.writeHead(200, { 'cache-control': 'no-store', 'content-length': '0' }); response.end(); }
      return;
    }
    if (path === '/oauth/consent' && (request.method === 'GET' || request.method === 'POST')) {
      const id = request.method === 'GET' ? url.searchParams.get('id') ?? '' : '';
      const loginPath = (requestId: string): string => `/login?returnTo=${encodeURIComponent(`/oauth/consent?id=${requestId}`)}`;
      if (request.method === 'GET') {
        if (humanSession === null) { response.writeHead(302, { location: loginPath(id), 'cache-control': 'no-store' }); response.end(); return; }
        const pending = pendingOAuthAuthorization(store, id);
        if (pending === null) { send(response, 410, { error: 'la autorización venció o ya fue decidida' }); return; }
        const agents = agentsGovernedBy(store, humanSession);
        const escape = (value: string): string => value.replace(/[&<>"']/g, (one) =>
          ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[one] ?? one);
        const optionsHtml = agents.map((agent) => `<option value="${escape(agent.id)}">${escape(agent.name)}</option>`).join('');
        const scopeHtml = pending.scopes.map((scope) => `<label><input type="checkbox" name="scope" value="${scope}" checked> ${scope}</label>`).join('');
        const html = `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Autorizar ${escape(pending.client.name)}</title><style>body{font:16px system-ui;max-width:42rem;margin:8vh auto;padding:1.5rem;color:#25231f;background:#f4f0e8}main{border:1px solid #b7ad9e;padding:1.5rem;background:#fff}label{display:block;margin:.8rem 0}select,button{font:inherit;padding:.65rem}.actions{display:flex;gap:.7rem;margin-top:1.4rem}button[name=decision][value=approve]{background:#9d2f2f;color:white;border:1px solid #9d2f2f}</style>
<main><h1>Autorizar una conexión con Vera</h1><p><strong>${escape(pending.client.name)}</strong> solicita entrar por MCP. Elige qué agente hablará y limita sus permisos.</p>
<form method="post" action="/oauth/consent"><input type="hidden" name="id" value="${escape(id)}"><label>Agente<select name="agent" required>${optionsHtml}</select></label>
<fieldset><legend>Alcances solicitados</legend>${scopeHtml}</fieldset><div class="actions"><button name="decision" value="deny">Cancelar</button><button name="decision" value="approve">Autorizar</button></div></form></main>`;
        const bytes = Buffer.from(html); response.writeHead(200, { 'content-type': 'text/html; charset=utf-8',
          'content-length': bytes.byteLength, 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'" });
        response.end(bytes); return;
      }
      if (humanSession === null) { send(response, 401, { error: 'hace falta una sesión humana activa' }); return; }
      try {
        const form = await readForm(); const requestId = form.get('id') ?? '';
        const result = form.get('decision') === 'approve'
          ? approveOAuthAuthorization(store, { request: requestId, human: humanSession, agent: form.get('agent') ?? '',
            scopes: form.getAll('scope').filter(isOAuthScope) })
          : denyOAuthAuthorization(store, requestId);
        response.writeHead(302, { location: result.redirect, 'cache-control': 'no-store' }); response.end();
      } catch (error) { send(response, 400, { error: error instanceof Error ? error.message : String(error) }); }
      return;
    }

    /*
     * Vera Desktop recibe sobres MCP por su WebSocket saliente y los deposita
     * aquí. La página GET /mcp sigue describiendo conexiones; sólo POST habla
     * protocolo. El manejador vuelve a autenticar el bearer antes de enumerar
     * herramientas o leer el corpus.
     */
    if (!publicOrigin && request.method === 'POST' && path === '/mcp' && options.localMcpHandler !== undefined) {
      await options.localMcpHandler(request, response);
      return;
    }

    /*
     * La puerta pública es una sola grieta deliberada en el origen público.
     *
     * Se reenvía antes del guard de `anybody`, porque éste rechaza todo POST;
     * pero sólo para la ruta exacta y sólo hacia un origen loopback declarado.
     * El proceso MCP vuelve a comprobar el bearer antes de hablar protocolo.
     * Ninguna otra ruta, incluida /operations, comparte este reenvío.
     */
    if (publicOrigin && path === '/mcp' && options.publicMcpOrigin !== undefined) {
      const requestOrigin = request.headers.origin;
      if (requestOrigin !== undefined) {
        let allowed = false;
        try {
          const origin = new URL(requestOrigin);
          allowed = origin.protocol === 'https:' && origin.host === request.headers.host;
        } catch {
          allowed = false;
        }
        if (!allowed) {
          send(response, 403, { error: 'origin no permitido' });
          return;
        }
      }
      const target = new URL('/mcp', options.publicMcpOrigin);
      const headers: Record<string, string> = {};
      for (const name of [
        'authorization',
        'x-auth-token',
        'content-type',
        'accept',
        'mcp-session-id',
        'mcp-protocol-version',
        'x-vera-client',
      ]) {
        const value = request.headers[name];
        if (typeof value === 'string') headers[name] = value;
      }
      const upstream = httpRequest(target, { method: request.method, headers }, (fromMcp) => {
        response.writeHead(fromMcp.statusCode ?? 502, {
          ...fromMcp.headers,
          'cache-control': 'no-store',
          'strict-transport-security': 'max-age=63072000; includeSubDomains',
          'x-content-type-options': 'nosniff',
        });
        fromMcp.pipe(response);
      });
      upstream.setTimeout(30_000, () => upstream.destroy(new Error('MCP timeout')));
      upstream.on('error', () => {
        if (!response.headersSent) send(response, 502, { error: 'la puerta MCP no está disponible' });
        else response.end();
      });
      request.pipe(upstream);
      return;
    }

    // Una capacidad privada cerca sólo la navegación que permanece bajo su
    // propia dirección. La cookie no puede encerrar después el sitio público:
    // al salir de `/share/<id>`, deja de gobernar aunque siga viva para volver.
    const pathPageShare = /^\/share\/([^/]+)(?:\/.*)?$/.exec(path);
    let referringPageShare: RegExpExecArray | null = null;
    try {
      const referred = request.headers.referer;
      referringPageShare = referred === undefined
        ? null
        : /^\/share\/([^/]+)(?:\/.*)?$/.exec(new URL(referred).pathname);
    } catch {
      referringPageShare = null;
    }
    const pageShareSegment = pathPageShare?.[1] ?? referringPageShare?.[1] ?? null;
    const pageShareId = pageShareSegment === null ? null : decodeURIComponent(pageShareSegment);
    const presentedPageShare = cookie('vera_page_share');
    const resolvedPageShare = publicAccess && pageShareId !== null
      ? resolvePageShare(store, presentedPageShare === '' ? null : presentedPageShare)
      : null;
    const pageShare = resolvedPageShare?.id === pageShareId ? resolvedPageShare : null;

    // Un espacio elige un subgrafo, no una aplicación distinta. Las rutas bajo
    // `/s/<slug>` llevan el ámbito consigo; las peticiones de la PWA a `/pages`,
    // `/graph`, `/search` y medios lo heredan del documento que las inició.
    //
    // Antes se persistía ese ámbito en una cookie con `Path=/`. Después de leer
    // un espacio, la cookie cercaba también cualquier publicación canónica del
    // mismo dominio: todas las URL públicas parecían llevar de vuelta al poema.
    // El referente no sobrevive como autoridad global y sólo puede estrechar la
    // lectura a otro espacio que ya sea público.
    const pathSpace = /^\/s\/([^/]+)(?:\/.*)?$/.exec(path);
    let referringSpace: RegExpExecArray | null = null;
    try {
      const referred = request.headers.referer;
      referringSpace = referred === undefined
        ? null
        : /^\/s\/([^/]+)(?:\/.*)?$/.exec(new URL(referred).pathname);
    } catch {
      referringSpace = null;
    }
    const scopedSegment = pathSpace?.[1] ?? referringSpace?.[1] ?? null;
    const scopedSlug = scopedSegment === null ? null : decodeURIComponent(scopedSegment);
    const scopedSpace = scopedSlug === null ? null : sharedSpaceBySlug(store, scopedSlug);
    const scopedParticipant = publicAccess ? humanSession : null;
    const scopedGrant = scopedSpace === null || scopedParticipant === null
      ? undefined
      : store.db.prepare(`SELECT permissions FROM access_grants
          WHERE space_id=? AND participant_id=? AND status='active'`)
        .get(scopedSpace.id, scopedParticipant) as { permissions: string } | undefined;
    const canReadScopedSpace = scopedSpace !== null && scopedSpace.status === 'active' && (
      scopedSpace.audience === 'anybody' ||
      String(scopedGrant?.permissions ?? '').split(',').includes('read')
    );
    const scopedPermissions = String(scopedGrant?.permissions ?? '').split(',');
    const canEditScopedSpace = canReadScopedSpace && scopedParticipant !== null &&
      scopedPermissions.includes('edit');
    const canContributeScopedSpace = canReadScopedSpace && scopedParticipant !== null &&
      scopedPermissions.includes('contribute');
    const publicScopedSpace = pageShare === null && canReadScopedSpace ? scopedSpace : null;
    const scopedPageIds = pageShare !== null
      ? new Set([pageShare.page])
      : publicScopedSpace === null
        ? publicPageIds()
        : new Set(graph.pages().filter((page) => pageBelongsToSharedSpace(graph, publicScopedSpace, page.id))
          .map((page) => page.id));
    const isPublicPage = (page: string): boolean => scopedPageIds.has(page);
    const creatorOf = (page: string): { participant: string; name: string } | null => {
      const creation = graph.operations().find((operation) =>
        operation.subjectId === page && operation.submission.change.kind === 'create_page');
      if (creation === undefined) return null;
      const participant = creation.submission.submittedBy;
      return { participant, name: graph.participant(participant)?.name ?? participant };
    };
    if (publicAccess && pathSpace !== null) {
      // Retira la cookie de versiones anteriores; ya no gobierna el ámbito.
      response.setHeader('set-cookie', 'vera_public_space=; Path=/; Max-Age=0; SameSite=Lax');
    }

    const publicReadThroughBody = request.method === 'POST' && path === '/query';
    // La invitación nace precisamente para alguien que todavía no pertenece a
    // Vera. Su canje y la ceremonia WebAuthn deben, por tanto, poder ocurrir en
    // el origen público sin convertir ese origen en una superficie de escritura
    // general.
    const humanAdmission = (
      request.method === 'GET' && (
        /^\/invitations\/[^/]+$/.test(path) ||
        /^\/collective-invitations\/[^/]+$/.test(path)
      )
    ) || (request.method === 'POST' && (
      /^\/invitations\/[^/]+\/redeem$/.test(path) ||
      /^\/collective-invitations\/[^/]+\/redeem$/.test(path) ||
      /^\/page-shares\/[^/]+\/open$/.test(path) ||
      path === '/human-auth/device-enrollments' ||
      path === '/human-auth/registration/options' ||
      path === '/human-auth/registration/verify' ||
      path === '/human-auth/authentication/options' ||
      path === '/human-auth/authentication/verify'
    ));
    const publicAdmission = humanAdmission;
    const publicSharedEdit = request.method === 'POST' && path === '/operations' &&
      publicScopedSpace !== null && canEditScopedSpace;
    const publicSharedImport = request.method === 'POST' &&
      (path === '/import' || path === '/import/preview') &&
      publicScopedSpace !== null && canEditScopedSpace;
    const publicSharedContribution = request.method === 'POST' && path === '/shared-proposals' &&
      publicScopedSpace !== null && canContributeScopedSpace;
    const publicFederatedContribution = request.method === 'POST' &&
      /^\/federation\/surfaces\/[^/]+\/proposals$/.test(path);
    const publicSharedConversation = publicScopedSpace !== null && scopedParticipant !== null &&
      scopedGrant !== undefined && (
        (request.method === 'POST' && path === '/librarian/requests') ||
        (request.method === 'GET' && path === '/librarian/requests') ||
        ((request.method === 'GET' || request.method === 'DELETE') &&
          /^\/librarian\/requests\/[^/]+$/.test(path))
      );
    if (publicAccess && request.method !== 'GET' && request.method !== 'HEAD' &&
      !publicReadThroughBody && !publicAdmission && !publicSharedEdit && !publicSharedContribution &&
      !publicFederatedContribution && !publicSharedConversation && !publicSharedImport) {
      send(response, 405, { error: 'anybody sólo puede leer' });
      return;
    }

    if (publicAccess) {
      const canonicalPublication = publicationAtPath(path);
      const sharedSegments = pathSpace;
      const sharedSlug = sharedSegments === null ? null : decodeURIComponent(sharedSegments[1] ?? '');
      const publicSharedSpace = sharedSlug === null ? null : sharedSpaceBySlug(store, sharedSlug);
      const publicSharedPath = publicSharedSpace !== null && canReadScopedSpace;
      const safe =
        path === '/' ||
        path === '/index.html' ||
        path === '/health' ||
        path === '/public-designs' ||
        path === '/pages' ||
        path === '/buscar' ||
        path === '/search' ||
        path === '/search/pages' ||
        path === '/query' ||
        path === '/embeds/google-map' ||
        path === '/p5-frame.html' ||
        path === '/p5.min.js' ||
        path.startsWith('/pages/') ||
        (/^\/blocks\/[^/]+\/history$/.test(path) &&
          publicSite()?.transparentBlockTraceability === true) ||
        path.startsWith('/graph/') ||
        path.startsWith('/media/') ||
        path.startsWith('/invite/') ||
        path.startsWith('/share/') ||
        path.startsWith('/enroll-device/') ||
        path === '/human-auth/me' ||
        /^\/invitations\/[^/]+$/.test(path) ||
        path.startsWith('/collective-invite/') ||
        path.startsWith('/federation/surfaces/') ||
        /^\/collective-invitations\/[^/]+$/.test(path) ||
        publicAdmission ||
        publicSharedEdit ||
        publicSharedImport ||
        publicSharedContribution ||
        publicFederatedContribution ||
        publicSharedConversation ||
        publicSharedPath ||
        (publicScopedSpace !== null && path.startsWith('/p/')) ||
        canonicalPublication !== undefined ||
        path.startsWith('/build/') ||
        path.startsWith('/assets/') ||
        /^\/(?:manifest\.webmanifest|sw\.js|favicon\.(?:ico|svg)|apple-touch-icon\.png|icon-[^/]+|fonts\/)/.test(path);
      if (!safe) {
        send(response, 404, { error: 'not found' });
        return;
      }
    }

    /*
     * Puerta federada estrecha. La capacidad sólo abre la superficie nombrada;
     * nunca se convierte en participante, sesión humana ni credencial general.
     * Se resuelve antes del lector ordinario precisamente para impedir esa
     * escalada semántica. Es lectura salvo una propuesta revisable cuando la
     * capacidad la concede explícitamente.
     */
    if (request.method === 'GET' && /^\/federation\/surfaces\/[^/]+\/(?:snapshot|changes|media\/[^/]+)$/.test(path)) {
      const parts = path.split('/');
      const slug = decodeURIComponent(parts[3] ?? '');
      const space = sharedSpaceBySlug(store, slug);
      const secret = bearerOf(request.headers.authorization);
      const invitation = space === null || secret === null
        ? null : resolveFederationInvitation(store, secret, space.id);
      if (space === null) { send(response, 404, { error: 'la superficie no existe' }); return; }
      if (invitation === null) { send(response, 401, { error: 'la invitación federada no está vigente' }); return; }
      // Una suscripción existente debe poder observar el manifiesto retirado y
      // purgar su réplica. Una suscripción nueva jamás nace desde contenido que
      // la fuente ya retiró.
      if (parts[4] === 'snapshot' && space.status === 'withdrawn') {
        send(response, 410, { error: 'la superficie fue retirada por la fuente' }); return;
      }
      try {
        if (parts[4] === 'snapshot') {
          send(response, 200, snapshotForSurface({ store, graph, space, invitation })); return;
        }
        if (parts[4] === 'changes') {
          const after = Number(url.searchParams.get('after') ?? '');
          send(response, 200, changesForSurface({ store, graph, space, invitation, after })); return;
        }
        const hash = decodeURIComponent(parts[5] ?? '');
        const snapshot = snapshotForSurface({ store, graph, space, invitation });
        const asset = snapshot.manifest.media.find((one) => one.hash === hash);
        if (asset === undefined || objectsRoot === null || !existsSync(objectPath(objectsRoot, hash))) {
          send(response, 404, { error: 'el medio no pertenece a esta superficie' }); return;
        }
        response.writeHead(200, {
          'content-type': asset.mediaType,
          'content-length': asset.byteSize,
          'cache-control': 'private, max-age=31536000, immutable',
          'x-content-type-options': 'nosniff',
        });
        createReadStream(objectPath(objectsRoot, hash)).pipe(response);
      } catch (error) {
        send(response, error instanceof RangeError ? 409 : 500,
          { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'POST' && /^\/federation\/surfaces\/[^/]+\/proposals$/.test(path)) {
      const slug = decodeURIComponent(path.split('/')[3] ?? '');
      const space = sharedSpaceBySlug(store, slug);
      const secret = bearerOf(request.headers.authorization);
      const invitation = space === null || secret === null
        ? null : resolveFederationInvitation(store, secret, space.id);
      if (space === null) { send(response, 404, { error: 'la superficie no existe' }); return; }
      if (invitation === null) { send(response, 401, { error: 'la invitación federada no está vigente' }); return; }
      if (!invitation.permissions.includes('contribute')) {
        send(response, 403, { error: 'esta invitación federada no concede contribuciones' }); return;
      }
      try {
        const body = await readSmallJson();
        const originId = typeof body['originId'] === 'string' ? body['originId'].trim() : '';
        const blockId = typeof body['block'] === 'string' ? body['block'].trim() : '';
        const revision = typeof body['revision'] === 'string' ? body['revision'].trim() : '';
        const content = body['content'];
        const contributor = body['contributor'];
        if (originId === '' || blockId === '' || revision === '' || typeof content !== 'string' ||
          contributor === null || typeof contributor !== 'object') {
          send(response, 400, { error: 'la propuesta necesita origen, bloque, revisión, contenido y autor' }); return;
        }
        const asserted = contributor as Record<string, unknown>;
        const instance = typeof asserted['instance'] === 'string' ? asserted['instance'].trim() : '';
        const participant = typeof asserted['participant'] === 'string' ? asserted['participant'].trim() : '';
        const name = typeof asserted['name'] === 'string' ? asserted['name'].trim() : '';
        const kind = asserted['kind'];
        const relationship = typeof asserted['relationship'] === 'string' ? asserted['relationship'].trim() : '';
        const subject = typeof asserted['subject'] === 'string' ? asserted['subject'].trim() : '';
        if (!/^vera:[^\s]+$/.test(instance) || !/^participant:[^\s]+$/.test(participant) || name === '' ||
          (kind !== 'human' && kind !== 'agent')) {
          send(response, 400, { error: 'la identidad federada afirmada no es válida' }); return;
        }
        const block = graph.block(blockId);
        if (block === undefined || !pageBelongsToSharedSpace(graph, space, block.page)) {
          send(response, 403, { error: 'el bloque no pertenece a esta superficie' }); return;
        }
        const current = latestBlockRevision(graph, blockId);
        if (current !== revision) {
          send(response, 409, { error: 'la réplica quedó atrás; actualízala antes de proponer',
            current: { revision: current, content: block.content } }); return;
        }
        let author: string;
        if (invitation.identity !== null) {
          const identity = invitation.identity;
          if (kind !== 'human' || instance !== identity.remoteVera || participant !== identity.remoteParticipant ||
            relationship !== identity.relationship || subject !== identity.remoteSubject) {
            send(response, 403, { error: 'la contribución no corresponde a la identidad humana invitada' }); return;
          }
          author = identity.localParticipant;
        } else {
          author = admitFederatedParticipant(store, graph, { instance, participant, name, kind });
        }
        const proposal = createSharedProposal(store, space, author, block.page, originId, 'typed_text',
          { kind: 'edit_block', block: blockId, content }, { target: revision, original: block.content });
        if (invitation.identity !== null) {
          store.db.prepare(`INSERT OR IGNORE INTO shared_proposal_federated_origins
            (proposal_id,relationship_id,source_instance,source_participant,source_subject,recorded_at)
            VALUES (?,?,?,?,?,?)`).run(
            proposal.id, invitation.identity.relationship, instance, participant, subject, Date.now(),
          );
        }
        send(response, 201, { status: 'awaiting_review', proposal: proposal.id, page: block.page,
          identityBound: invitation.identity !== null });
      } catch (error) {
        send(response, 400, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    /*
     * La cáscara de ingreso no es el corpus. Una Vera colectiva sin sesión
     * puede cargar únicamente el HTML y los recursos compilados que permiten
     * autenticarse; toda API privada sigue cerrada más abajo. La raíz conduce
     * a una dirección inequívoca para que el cliente no tenga que deducir por
     * un fallo de red que debe mostrar el ingreso.
     */
    const noPresentedIdentity = bearerOf(request.headers.authorization) === null && humanSession === null;
    if (!publicAccess && profile === 'collective' && noPresentedIdentity &&
      (request.method === 'GET' || request.method === 'HEAD')) {
      if (path === '/') {
        response.writeHead(302, { location: '/login', 'cache-control': 'no-store' });
        response.end();
        return;
      }
      const shellPath = path === '/login' || path.startsWith('/invite/') ||
        path.startsWith('/collective-invite/') || path.startsWith('/enroll-owner/');
      const staticPath = path.startsWith('/build/') || path.startsWith('/assets/') ||
        /^\/(?:manifest\.webmanifest|sw\.js|favicon\.(?:ico|svg)|apple-touch-icon\.png|icon-[^/]+|fonts\/)/.test(path);
      if (staticPath && serveStatic(response, path, false)) return;
      if (shellPath && serveStatic(response, '/index.html', false)) return;
    }

    /*
     * Quién lee, resuelto una vez y antes de nada.
     *
     * Antes que el enrutado, para que valga en todas las superficies y no en las
     * que alguien se acuerde de comprobar: una credencial muerta no debe abrir ni
     * una página, ni el índice, ni la ontología.
     *
     * Y una sola vez por petición, porque `resolveSecret` marca la credencial
     * como usada: resolverla dos veces contaría dos usos donde hubo uno.
     */
    const who = publicAccess || humanAdmission
      ? { ok: true as const, participant: ANYBODY, credential: null }
      : reader(request.headers.authorization, humanSession);
    if (!who.ok) {
      /*
       * No se anota en el registro de exposición, y no por descuido.
       *
       * Ese registro dice qué memoria salió y hacia quién, y aquí no salió nada.
       * Anotarlo exigiría además ponerle un participante —la columna no admite
       * vacío— y el único a mano sería el dueño, que es exactamente la mentira
       * que este arreglo viene a quitar. Un registro de intentos rechazados es
       * otra cosa y va con la identidad, no con la exposición.
       */
      send(response, 401, { error: who.detail });
      return;
    }
    const conversationalHuman = publicAccess && publicSharedConversation
      ? scopedParticipant
      : who.participant;
    const isCollectivePerson = (): boolean => profile === 'collective' && who.credential === null &&
      canReadCollective(store, who.participant);
    const canDeclareOwnAgent = (): boolean => profile === 'personal'
      ? who.credential === null && who.participant === owner.id
      : isCollectivePerson();
    const canGovernAgent = (agent: string): boolean => profile === 'personal'
      ? who.credential === null && who.participant === owner.id
      : isCollectivePerson() && humanPrincipal(store, agent) === who.participant;

    if (path === '/diagnostics') {
      if (publicAccess) { send(response, 404, { error: 'not found' }); return; }
      if (who.participant !== owner.id) {
        send(response, 403, { error: 'sólo la persona dueña puede leer o limpiar el diagnóstico' });
        return;
      }
      if (request.method === 'GET') {
        send(response, 200, { entries: diagnosticLogPath === undefined ? [] : readDiagnostics(diagnosticLogPath) });
        return;
      }
      if (request.method === 'DELETE') {
        if (diagnosticLogPath !== undefined) clearDiagnostics(diagnosticLogPath);
        send(response, 200, { cleared: true });
        return;
      }
    }

    if (request.method === 'POST' && path === '/diagnostics/client') {
      if (publicAccess) { send(response, 404, { error: 'not found' }); return; }
      if (who.participant !== owner.id) {
        send(response, 403, { error: 'sólo la persona dueña puede registrar diagnóstico del cliente' });
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      const message = typeof body.message === 'string' ? body.message : '';
      if (message.trim() === '') { send(response, 400, { error: 'falta el mensaje' }); return; }
      diagnose(
        body.level === 'warning' || body.level === 'error' ? body.level : 'info',
        typeof body.component === 'string' ? body.component : 'Navegador',
        message,
      );
      send(response, 201, { recorded: true });
      return;
    }
    let readablePageIdsCache: ReadonlySet<string> | null = null;
    const readablePageIds = (): ReadonlySet<string> => {
      readablePageIdsCache ??= publicAccess
        ? scopedPageIds
        : pagesWithinClearance(store, graph, who.participant, 'read');
      return readablePageIdsCache;
    };
    const isReadablePage = (page: string): boolean => readablePageIds().has(page);
    const pageActionRefusal = (page: string, action: ClearanceAction): string | null => {
      if (publicAccess) return isPublicPage(page) ? null : 'la página no pertenece a esta superficie';
      const decision = clearanceForPage(store, graph, who.participant, page, action);
      return decision.outcome === 'granted' ? null : decision.explanation;
    };
    const generalActionRefusal = (action: ClearanceAction): string | null => {
      const decision = clearanceForGeneral(store, who.participant, action);
      return decision.outcome === 'granted' ? null : decision.explanation;
    };
    const recordingActionRefusal = (recording: { placedInPage: string | null },
      action: ClearanceAction): string | null => recording.placedInPage === null
        ? generalActionRefusal(action)
        : pageActionRefusal(recording.placedInPage, action);

    // Una credencial de captura es una ranura, no una llave de lectura. Puede
    // depositar exactamente en /captures y no abre ninguna otra superficie.
    const presentedCredential = who.credential === null ? null : credentialById(store, who.credential);
    if (
      presentedCredential?.scopes.includes('capture') === true &&
      !presentedCredential.scopes.includes('read') &&
      !(request.method === 'POST' && path === '/captures') &&
      !(request.method === 'GET' && path === '/captures/schema') &&
      !(request.method === 'GET' && path === '/public-designs')
    ) {
      send(response, 403, { error: 'esta credencial sólo autoriza capturas' });
      return;
    }

    /*
     * Anotar que algo salió.
     *
     * @invariant NoDeliveryWithoutItsRecord: se anota antes de escribir en el
     * cable. Al revés, un proceso que se cae entre responder y anotar convierte
     * una lectura en una lectura invisible, que es justo lo que este registro
     * existe para que no pase.
     */
    const note = (
      surface: string,
      subject: string,
      volume: number,
      delivered: readonly string[] = [],
      outcome = 'served',
    ): void => {
      // `anybody` no es un participante del grafo. El registro nominal actual
      // exige uno; el tráfico público tendrá su contador agregado sin inventar
      // una autoría ni una membresía.
      if (publicAccess) return;
      recordExposure(store, {
        participant: who.participant,
        credential: who.credential,
        client: clientOf(request),
        surface,
        subject,
        delivered,
        outcome,
        volume,
        at: Date.now(),
      });
    };

    /** Entregar memoria: se anota lo que sale, y después sale. */
    const deliver = (
      payload: unknown,
      about: { surface: string; subject: string; delivered?: readonly string[] },
    ): void => {
      const body = JSON.stringify(payload);
      note(about.surface, about.subject, body.length, about.delivered ?? []);
      response.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(body),
      });
      response.end(body);
    };

    /**
     * Cambia referencias de archivos y texto del grafo en una sola transacción.
     *
     * Renombrar y eliminar pueden tocar varios bloques. Se ensayan contra una
     * réplica y sólo después se persisten junto con el catálogo: o cambian ambos
     * lados, o no cambia ninguno.
     */
    const commitMediaChange = (
      gesture: 'rename' | 'remove',
      permission: 'write' | 'discard',
      changes: readonly { block: string; content: string }[],
      mutateCatalogue: () => void,
    ): { ok: true; operations: number } | { ok: false; status: number; error: string } => {
      const credential = who.credential === null ? null : credentialById(store, who.credential);
      if (who.credential !== null && credential === null) {
        return { ok: false, status: 401, error: 'la credencial ya no está disponible' };
      }
      if (credential !== null) {
        const refusal = scopeRefusal(credential, permission === 'discard' ? 'remove_block' : 'edit_block');
        if (refusal !== null) return { ok: false, status: 403, error: refusal };
      }

      const trial = graph.replayFromLog();
      const applied: Operation[] = [];
      const channel: ContributionChannel =
        trial.participant(who.participant)?.kind === 'agent' ? 'agent_generation' : 'typed_text';
      const fence = credential === null ? null : confinementOf(store, credential.id);
      const origin = `media-${gesture}:${randomUUID()}`;
      for (const [at, change] of changes.entries()) {
        const proposal: Change = { kind: 'edit_block', block: change.block, content: change.content };
        const territorialRefusal = clearanceRefusalForChange(store, trial, who.participant, proposal);
        if (territorialRefusal !== null) return { ok: false, status: 403, error: territorialRefusal };
        if (fence !== null) {
          const refusal = fenceRefusal(
            store,
            fence,
            who.participant,
            proposal,
            (block) => trial.block(block)?.page ?? null,
          );
          if (refusal !== null) return { ok: false, status: refusal.status, error: refusal.error };
        }
        const outcome = trial.submitOperation({
          originId: `${origin}:${at}`,
          participant: who.participant,
          channel,
          change: proposal,
        });
        if (outcome.status !== 'applied') {
          return {
            ok: false,
            status: 422,
            error: outcome.status === 'duplicate' ? 'la edición ya existe' : outcome.reason,
          };
        }
        applied.push(outcome.operation);
      }

      store.db.exec('BEGIN');
      try {
        const authorization = authorizationForCredential(
          store,
          who.credential === null ? null : credentialById(store, who.credential),
        );
        for (const operation of applied) recordOperation(store, trial, operation, authorization);
        mutateCatalogue();
        store.db.exec('COMMIT');
        if (applied.length > 0) graph = trial;
        return { ok: true, operations: applied.length };
      } catch (error) {
        store.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 500,
          error: error instanceof Error ? error.message : 'no se pudo cambiar el archivo',
        };
      }
    };

    // La conversación pertenece a la bibliotecaria constituida de esta Vera.
    // Cotito permanece sólo como compatibilidad para instalaciones anteriores,
    // nunca como identidad prestada a Lucienne.
    const librarianAgent = (activeOwnerLibrarian(store)?.agent ?? 'participant:cotito') as ParticipantId;
    const effectiveLibrarianName = graph.participant(librarianAgent)?.name;
    const librarianSubject = effectiveLibrarianName ?? 'El agente de biblioteca';
    const librarianObject = effectiveLibrarianName ?? 'el agente de biblioteca';
    if (activeOwnerLibrarian(store) === null && graph.participant(librarianAgent) !== undefined) {
      // Compatibilidad de la transición: el antiguo puente de Cotito atendía
      // toda la biblioteca antes de que existieran territorios. No se le reduce
      // retroactivamente al constituirse después de arrancar una instalación.
      ensureTerritoryPolicy(store, librarianAgent, owner.id, { mode: 'all', includeGeneral: true });
    }
    const librarianRequestView = (turn: LibrarianRequest) => ({
      ...turn,
      contextReceipt: librarianSelectionReceipt(turn.contextSnapshot),
      dialectic: dialecticGateForRequest(store, turn.id),
      recording: turn.recordingId === null ? null : recordingById(store, turn.recordingId),
      sourcePageTitle: turn.sourcePageId === null
        ? null
        : graph.page(turn.sourcePageId)?.title ?? null,
    });
    const isLibrarianExecutor = (): boolean => who.participant === librarianAgent;
    const canAnswerAsLibrarian = (): boolean => {
      if (!isLibrarianExecutor() || who.credential === null) return false;
      return credentialById(store, who.credential)?.scopes.includes('write') ?? false;
    };
    const embeddedRuntimeView = () => {
      const binding = activeOwnerLibrarian(store);
      const config = librarianRuntimeConfiguration(store);
      return {
        ownerName: owner.name,
        librarian: binding === null ? null : {
          id: binding.id, agent: binding.agent, name: binding.name, owner: binding.owner,
        },
        eligible: eligibleOwnerLibrarians(store),
        history: ownerLibrarianHistory(store),
        status: assessEmbeddedRuntime(),
        configuration: config,
        harness: binding === null ? null : (() => {
          const row = store.db.prepare('SELECT version FROM librarian_harnesses WHERE id=?')
            .get(binding.harness) as { version: string } | undefined;
          return { id: binding.harness, version: row?.version ?? 'desconocido', capabilities: LIBRARIAN_CAPABILITIES };
        })(),
        territory: binding === null ? null : territoryPolicy(store, binding.agent),
        runs: librarianRuntimeRuns(store),
        secret: config?.secretReference === null || config?.secretReference === undefined
          ? { reference: null, available: (resolvedRuntimeSecret(null, config?.model ?? null) ?? '').trim() !== '' }
          : { reference: config.secretReference, available: (process.env[config.secretReference] ?? '').trim() !== '' },
      };
    };
    /*
     * Leer en voz alta es una proyección efímera del texto, no una edición ni
     * un archivo del corpus. La puerta es privada y estrecha: un fragmento por
     * vez, para poder detener una página entre bloques.
     */
    if (request.method === 'GET' && path === '/voice/configuration') {
      if (publicAccess || options.voiceConfiguration === undefined) {
        send(response, 404, { error: 'not found' });
        return;
      }
      send(response, 200, await options.voiceConfiguration.view(url.searchParams.get('diagnose') !== 'false'));
      return;
    }

    if (request.method === 'PUT' && path === '/voice/configuration') {
      if (publicAccess || options.voiceConfiguration === undefined) {
        send(response, 404, { error: 'not found' });
        return;
      }
      if (who.participant !== owner.id) {
        send(response, 403, { error: 'sólo el dueño puede configurar la voz de esta Vera' });
        return;
      }
      const body = await readSmallJson();
      const switches = Object.fromEntries(
        ['enabled', 'speechToText', 'textToSpeech']
          .filter((key) => typeof body[key] === 'boolean')
          .map((key) => [key, body[key]]),
      );
      const rawPaths = body['paths'] !== null && typeof body['paths'] === 'object'
        ? body['paths'] as Record<string, unknown> : {};
      const allowedPaths = [
        'ffmpeg', 'speechToTextEngine', 'speechToTextModel', 'speechToTextLanguage',
        'textToSpeechPython', 'textToSpeechWorker', 'textToSpeechModelRoot',
        'textToSpeechVoice', 'textToSpeechCacheRoot',
      ] as const satisfies readonly (keyof VoiceRuntimePaths)[];
      const paths = Object.fromEntries(allowedPaths
        .filter((key) => typeof rawPaths[key] === 'string')
        .map((key) => [key, String(rawPaths[key]).trim()]));
      send(response, 200, await options.voiceConfiguration.update({ ...switches, paths }));
      return;
    }

    if (request.method === 'POST' && path === '/speech') {
      if (publicAccess) {
        send(response, 404, { error: 'not found' });
        return;
      }
      if (options.voiceConfiguration === undefined && options.speech === undefined) {
        send(response, 503, { error: 'la voz local no está configurada' });
        return;
      }
      const body = await readSmallJson(4 * 1024);
      const text = typeof body['text'] === 'string' ? body['text'].trim().replace(/\s+/g, ' ') : '';
      if (text.length === 0 || text.length > 300) {
        send(response, 422, { error: 'el fragmento debe tener entre 1 y 300 caracteres' });
        return;
      }
      const controller = new AbortController();
      const stop = (): void => controller.abort();
      request.once('aborted', stop);
      response.once('close', stop);
      let spoken: Awaited<ReturnType<SpeechSynthesizer['speak']>>;
      try {
        spoken = options.voiceConfiguration === undefined
          ? await options.speech!.speak(text, controller.signal)
          : await options.voiceConfiguration.speak(text, controller.signal);
      } catch (problem) {
        if (controller.signal.aborted || (problem instanceof Error && problem.name === 'AbortError')) return;
        throw problem;
      } finally {
        request.off('aborted', stop);
        response.off('close', stop);
      }
      if (controller.signal.aborted || response.destroyed) return;
      response.writeHead(200, {
        'content-type': spoken.mediaType,
        'content-length': spoken.bytes.byteLength,
        'cache-control': 'private, max-age=31536000, immutable',
        'x-vera-speech-cache': spoken.cached ? 'hit' : 'miss',
        'x-content-type-options': 'nosniff',
      });
      response.end(spoken.bytes);
      return;
    }

    /*
     * Puerta estrecha de Vera Clip.
     *
     * La web entra como una Referencia unitaria, no como ruido cronológico en
     * la bitácora. Cada gesto añade un subárbol fechado a esa referencia,
     * tanto si captura el artículo completo como una selección. DOI o URL canónica reúnen nuevas
     * capturas de la misma fuente, mientras la clave del gesto hace idempotente
     * cada entrega concreta.
     */
    if (path === '/captures/schema') {
      if (presentedCredential === null) {
        send(response, 401, { error: 'el vocabulario de captura requiere una credencial delegada' });
        return;
      }
      if (!presentedCredential.scopes.includes('capture')) {
        send(response, 403, { error: 'la credencial no tiene alcance capture' });
        return;
      }
      if (request.method !== 'GET') {
        send(response, 405, { error: 'método no permitido' });
        return;
      }
      const names = propertyNames();
      send(response, 200, {
        version: 1,
        properties: { kind: names.kind, concepts: names.topic },
        defaultType: 'Referencia',
        types: captureTypeNames(),
      });
      return;
    }

    if (request.method === 'POST' && path === '/captures') {
      if (presentedCredential === null) {
        send(response, 401, { error: 'la captura requiere una credencial delegada por la persona propietaria' });
        return;
      }
      if (!presentedCredential.scopes.includes('capture')) {
        send(response, 403, { error: 'la credencial no tiene alcance capture' });
        return;
      }
      let body: Record<string, unknown>;
      try { body = await readSmallJson(2_100_000); }
      catch (error) { send(response, 400, { error: error instanceof Error ? error.message : 'JSON inválido' }); return; }

      const kind = body.kind === 'selection' || body.kind === 'article' ? body.kind : null;
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const url = typeof body.url === 'string' ? body.url.trim() : '';
      const content = typeof body.content === 'string' ? body.content.trim() : '';
      const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
      const capturedAt = typeof body.capturedAt === 'string' ? Date.parse(body.capturedAt) : Number.NaN;
      if (kind === null || title === '' || title.length > 4_096 || content === '' || idempotencyKey === '' || !Number.isFinite(capturedAt)) {
        send(response, 422, { error: 'la captura necesita kind, title, content, capturedAt e idempotencyKey válidos' });
        return;
      }
      if (Buffer.byteLength(content, 'utf8') > 2_000_000) {
        send(response, 413, { error: 'la captura supera 2 MB' });
        return;
      }
      let parsedUrl: URL;
      try { parsedUrl = new URL(url); }
      catch { send(response, 422, { error: 'la captura necesita una URL válida' }); return; }
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
        send(response, 422, { error: 'la captura sólo admite fuentes HTTP o HTTPS' });
        return;
      }

      let reference;
      try {
        reference = readClipReference(body, {
          title,
          url: parsedUrl.toString(),
          capturedAt: new Date(capturedAt).toISOString(),
        });
      } catch (error) {
        send(response, 422, { error: 'los metadatos de la referencia no son válidos', detail: error instanceof Error ? error.message : String(error) });
        return;
      }

      const rawClassification = body.classification !== null
        && typeof body.classification === 'object'
        && !Array.isArray(body.classification)
        ? body.classification as Record<string, unknown>
        : {};
      const requestedType = typeof rawClassification.type === 'string'
        ? rawClassification.type.trim()
        : 'Referencia';
      const declaredType = captureTypeNames().find((one) => titleKey(one) === titleKey(requestedType));
      if (declaredType === undefined) {
        send(response, 422, { error: `el tipo «${requestedType || '(vacío)'}» no está declarado en VERA: Objetos` });
        return;
      }
      const rawConcepts = Array.isArray(rawClassification.concepts) ? rawClassification.concepts : [];
      const namedConcepts = new Map<string, string>();
      for (const entry of rawConcepts.slice(0, 24)) {
        if (typeof entry !== 'string') continue;
        const value = entry.replace(/\s+/gu, ' ').trim();
        if (value !== '' && value.length <= 200 && !namedConcepts.has(titleKey(value))) {
          namedConcepts.set(titleKey(value), value);
        }
      }
      const concepts = [...namedConcepts.values()];

      const fingerprint = hashBytes(Buffer.from(idempotencyKey, 'utf8'));
      const referenceFingerprint = hashBytes(Buffer.from(reference.identity, 'utf8')).slice(0, 32);
      const origin = `capture:${fingerprint}`;
      const blockId = `block:capture:${fingerprint.slice(0, 32)}:${kind === 'selection' ? 'fragment' : 'body'}`;
      const prior = graph.operations().find((operation) => operation.originId === `${origin}:receipt`);
      if (prior !== undefined) {
        const page = pageTouchedBy(prior.submission.change, prior.subjectId, (block) => graph.block(block)?.page);
        const originalBlock = graph.operations().find((operation) => [
          `${origin}:content:0`, `${origin}:fragment`, `${origin}:body`,
        ].includes(operation.originId))?.subjectId;
        const block = originalBlock ?? (graph.block(blockId) !== undefined || kind === 'selection'
          ? blockId : `block:reference:${referenceFingerprint}:body`);
        send(response, 200, { status: 'duplicate', page, block, reference: { kind: reference.kind, identity: reference.identity } });
        return;
      }

      const captureTypes = new Set(captureTypeNames().map(titleKey));
      const sameReference = graph.pages().find((page) => {
        const properties = graph.propertiesOf(page.id);
        if (properties.some((one) => titleKey(one.key) === titleKey('clip') && one.value === reference.identity)) return true;
        const isReference = properties.some((one) =>
          titleKey(one.key) === titleKey(propertyNames().kind) && captureTypes.has(titleKey(one.value)));
        if (!isReference) return false;
        if (reference.doi !== null && properties.some((one) =>
          titleKey(one.key) === titleKey('doi') && one.value.trim().toLocaleLowerCase() === reference.doi!.toLocaleLowerCase())) return true;
        return properties.some((one) => {
          if (titleKey(one.key) !== titleKey('url')) return false;
          try { return readClipReference({}, { title, url: one.value, capturedAt: reference.accessedAt }).identity === reference.identity; }
          catch { return false; }
        });
      });
      const pageId = sameReference?.id ?? `page:reference:${referenceFingerprint}`;
      const changes: Array<{ originId: string; change: Change }> = [];
      if (sameReference === undefined) {
        const domain = new URL(reference.canonicalUrl).hostname.replace(/^www\./, '');
        const year = reference.publishedAt?.match(/\d{4}/)?.[0] ?? '';
        const suffix = [domain, year].filter(Boolean).join(', ');
        const firstAlternative = suffix === '' ? `${title} (web)` : `${title} (${suffix})`;
        const pageTitle = graph.pageTitled(title) === undefined
          ? title
          : graph.pageTitled(firstAlternative) === undefined
            ? firstAlternative
            : `${firstAlternative} · ${referenceFingerprint.slice(0, 8)}`;
        changes.push({ originId: `${origin}:page`, change: { kind: 'create_page', stableId: pageId, title: pageTitle, visibility: 'private' } });
      }

      const currentProperties = sameReference === undefined ? [] : graph.propertiesOf(pageId);
      const fromClip = currentProperties.some((one) =>
        titleKey(one.key) === titleKey('fuente') && one.value.trim().toLocaleLowerCase() === 'vera-clip');
      const names = propertyNames();
      const properties = propertiesForClip(reference, names.kind, declaredType);
      if (concepts.length > 0) {
        const existing = currentProperties.find((one) => titleKey(one.key) === titleKey(names.topic));
        const combined = new Map<string, string>();
        for (const concept of [...listedValues(existing?.value ?? ''), ...concepts]) {
          if (!combined.has(titleKey(concept))) combined.set(titleKey(concept), concept);
        }
        properties.push({ key: names.topic, value: [...combined.values()].join(', ') });
      }
      for (const [index, property] of properties.entries()) {
        const existing = currentProperties.find((one) => titleKey(one.key) === titleKey(property.key));
        const always = titleKey(property.key) === titleKey('consultado');
        const classification = titleKey(property.key) === titleKey(names.kind);
        if (existing !== undefined && classification) continue;
        if (existing !== undefined && !always && !fromClip && titleKey(property.key) !== titleKey(names.topic)) continue;
        if (existing?.value === property.value && !always) continue;
        changes.push({
          originId: always ? `${origin}:receipt` : `${origin}:property:${index}`,
          change: { kind: 'set_property', page: pageId, propertyKey: property.key, propertyValue: property.value },
        });
      }

      const rawSource = body.source !== null && typeof body.source === 'object' && !Array.isArray(body.source)
        ? body.source as Record<string, unknown> : {};
      const sourceTitle = typeof rawSource.title === 'string' && rawSource.title.replace(/\s+/gu, ' ').trim() !== ''
        ? rawSource.title.replace(/\s+/gu, ' ').trim().slice(0, 4_096)
        : reference.title;
      const planned = clipContentChanges(graph, {
        page: pageId, root: blockId, origin, content, kind, capturedAt: new Date(capturedAt).toISOString(), url: parsedUrl.toString(), sourceTitle,
      });
      if ('error' in planned) { send(response, planned.status, { error: planned.error }); return; }
      changes.push(...planned.changes);

      const trial = graph.replayFromLog();
      const applied: Operation[] = [];
      const captureChannel: ContributionChannel = graph.participant(who.participant)?.kind === 'agent'
        ? 'agent_generation'
        : 'import';
      for (const entry of changes) {
        const outcome = trial.submitOperation({
          originId: entry.originId,
          participant: who.participant,
          channel: captureChannel,
          change: entry.change,
        });
        if (outcome.status !== 'applied') {
          send(response, 422, { error: outcome.status === 'rejected' ? outcome.reason : 'la captura ya existe parcialmente' });
          return;
        }
        applied.push(outcome.operation);
      }
      store.db.exec('BEGIN');
      try {
        const authorization = authorizationForCredential(
          store,
          who.credential === null ? null : credentialById(store, who.credential),
        );
        for (const operation of applied) recordOperation(store, trial, operation, authorization);
        store.db.exec('COMMIT');
        graph = trial;
      } catch (error) {
        store.db.exec('ROLLBACK');
        send(response, 500, { error: 'no se pudo depositar la captura', detail: error instanceof Error ? error.message : String(error) });
        return;
      }
      send(response, 202, {
        status: 'accepted', page: pageId, block: blockId,
        reference: { kind: reference.kind, identity: reference.identity },
      });
      return;
    }

    if (request.method === 'GET' && path === '/librarian/runtime') {
      if (who.participant !== owner.id) { send(response, 403, { error: 'sólo la persona dueña gobierna este runtime' }); return; }
      send(response, 200, embeddedRuntimeView());
      return;
    }

    if (request.method === 'POST' && path === '/librarian/runtime/constitute') {
      if (who.participant !== owner.id) { send(response, 403, { error: 'sólo la persona dueña constituye su agente de biblioteca' }); return; }
      let body: Record<string, unknown> = {};
      try { body = await readSmallJson(); } catch { /* el oficio tiene un nombre neutro si se omite */ }
      try {
        const requestedName = typeof body['name'] === 'string' ? body['name'].trim() : 'Bibliotecaria';
        const binding = ensureOwnerLibrarian(store, graph, owner.id, requestedName || 'Bibliotecaria');
        if (activeManifest(store, binding.agent) === null) {
          const defaults = [
            { title: binding.name, role: 'identity' as ConstitutionRole },
            { title: 'VERA — Principios', role: 'purpose' as ConstitutionRole },
            { title: 'VERA: Gobierno', role: 'governance' as ConstitutionRole },
            { title: 'VERA — Conectar una inteligencia artificial', role: 'practice' as ConstitutionRole },
          ].flatMap((source) => {
            const page = graph.pageTitled(source.title);
            return page === undefined ? [] : [{ page: page.id, role: source.role }];
          });
          if (defaults.length === 0) throw new Error('faltan las páginas rectoras para constituir el manifiesto inicial');
          chooseConstitutionSources(store, graph, owner.id, binding.agent, defaults);
          const draft = buildManifest(store, graph, owner.id, binding.agent);
          activateManifest(store, owner.id, binding.agent, draft.id);
        }
        if (librarianRuntimeConfiguration(store) === null) {
          saveLibrarianRuntimeConfiguration(store, {
            updatedBy: owner.id, enabled: false,
            model: null, endpoint: null,
            secretReference: 'VERA_LIBRARIAN_API_KEY',
            permissions: ['read_request_context', 'reply', 'daily_round'],
            dialectic: { enabled: true },
            routine: { enabled: false, hour: 9, timezone: 'local' },
            context: { budgetCharacters: 24_000, neighbourDepth: 1, searchLimit: 8 },
          });
        }
        refreshEmbeddedRuntime();
        send(response, 201, embeddedRuntimeView());
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'POST' && path === '/librarian/runtime/designate') {
      if (who.participant !== owner.id) {
        send(response, 403, { error: 'sólo la persona dueña designa el agente de biblioteca' }); return;
      }
      if (embeddedLibrarianBusy) {
        send(response, 409, { error: `${activeOwnerLibrarian(store)?.name ?? 'El agente de biblioteca'} todavía está trabajando` });
        return;
      }
      try {
        const body = await readSmallJson();
        const successor = typeof body['agent'] === 'string' ? body['agent'].trim() : '';
        if (successor === '') throw new Error('elige un agente sucesor');
        replaceOwnerLibrarian(store, owner.id, successor);
        refreshEmbeddedRuntime();
        send(response, 200, embeddedRuntimeView());
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'PUT' && path === '/librarian/runtime') {
      if (who.participant !== owner.id) { send(response, 403, { error: 'sólo la persona dueña gobierna este runtime' }); return; }
      try {
        const body = await readSmallJson();
        const permissions = Array.isArray(body['permissions'])
          ? body['permissions'].filter((one): one is LibrarianRuntimePermission =>
              typeof one === 'string' && ['read_request_context', 'reply', 'daily_round'].includes(one))
          : [];
        const routine = body['routine'] !== null && typeof body['routine'] === 'object'
          ? body['routine'] as Record<string, unknown> : {};
        const context = body['context'] !== null && typeof body['context'] === 'object'
          ? body['context'] as Record<string, unknown> : {};
        saveLibrarianRuntimeConfiguration(store, {
          updatedBy: owner.id,
          enabled: body['enabled'] === true,
          model: typeof body['model'] === 'string' ? body['model'] : null,
          endpoint: typeof body['endpoint'] === 'string' ? body['endpoint'] : null,
          secretReference: typeof body['secretReference'] === 'string' ? body['secretReference'] : null,
          permissions,
          dialectic: {
            enabled: body['dialectic'] === null || typeof body['dialectic'] !== 'object'
              ? true
              : (body['dialectic'] as Record<string, unknown>)['enabled'] !== false,
          },
          routine: {
            enabled: routine['enabled'] === true,
            hour: typeof routine['hour'] === 'number' ? routine['hour'] : 9,
            timezone: typeof routine['timezone'] === 'string' ? routine['timezone'] : 'local',
          },
          context: {
            budgetCharacters: typeof context['budgetCharacters'] === 'number' ? context['budgetCharacters'] : 24_000,
            neighbourDepth: typeof context['neighbourDepth'] === 'number' ? context['neighbourDepth'] : 1,
            searchLimit: typeof context['searchLimit'] === 'number' ? context['searchLimit'] : 8,
          },
        });
        refreshEmbeddedRuntime();
        send(response, 200, embeddedRuntimeView());
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'POST' && path === '/librarian/runtime/routine') {
      if (who.participant !== owner.id) { send(response, 403, { error: 'sólo la persona dueña inicia esta ronda' }); return; }
      const config = librarianRuntimeConfiguration(store);
      if (config === null || !config.enabled || !config.permissions.includes('daily_round')) {
        send(response, 409, { error: 'el runtime y el permiso de ronda deben estar activos' }); return;
      }
      if (embeddedLibrarianBusy) {
        send(response, 409, { error: `${activeOwnerLibrarian(store)?.name ?? 'El agente de biblioteca'} ya está trabajando` });
        return;
      }
      void executeLibrarianRoutine();
      send(response, 202, embeddedRuntimeView());
      return;
    }

    if (request.method === 'GET' && path === '/territories') {
      if (profile === 'personal' && who.participant !== owner.id) {
        send(response, 403, { error: 'sólo la persona dueña gobierna territorios' }); return;
      }
      if (profile === 'collective' && !isCollectivePerson()) {
        send(response, 403, { error: 'se necesita una participación humana activa' }); return;
      }
      const ownAgents = profile === 'collective'
        ? new Set(agentAdministration(store, graph, who.participant).map((one) => one.agent.id))
        : undefined;
      send(response, 200, territoryAdministration(store, graph, ownAgents));
      return;
    }

    const territoryMatch = /^\/territories\/([^/]+)$/.exec(path);
    if (request.method === 'PUT' && territoryMatch !== null) {
      const governed = decodeURIComponent(territoryMatch[1] ?? '');
      if (!canGovernAgent(governed)) {
        send(response, 403, { error: 'sólo su principal humano gobierna el territorio de este agente' }); return;
      }
      let body: Record<string, unknown>;
      try { body = await readSmallJson(); }
      catch (error) { send(response, 400, { error: error instanceof Error ? error.message : 'JSON inválido' }); return; }
      const mode = body['mode'];
      if (mode !== 'selected' && mode !== 'all') { send(response, 400, { error: 'modo territorial inválido' }); return; }
      const saidRules = Array.isArray(body['rules']) ? body['rules'] : [];
      const rules: { kind: SurfaceKind; surface: string; disposition: SurfaceDisposition;
        permissions: SurfacePermission[] }[] = [];
      for (const value of saidRules) {
        if (value === null || typeof value !== 'object') { send(response, 400, { error: 'regla territorial inválida' }); return; }
        const rule = value as Record<string, unknown>;
        if ((rule['kind'] !== 'shared' && rule['kind'] !== 'public') ||
          typeof rule['surface'] !== 'string' ||
          (rule['disposition'] !== 'included' && rule['disposition'] !== 'excluded')) {
          send(response, 400, { error: 'regla territorial inválida' }); return;
        }
        const permissions = Array.isArray(rule['permissions'])
          ? rule['permissions'].filter((one): one is SurfacePermission =>
              typeof one === 'string' && ['read', 'contribute', 'edit', 'publish', 'administer'].includes(one))
          : [];
        rules.push({ kind: rule['kind'], surface: rule['surface'], disposition: rule['disposition'], permissions });
      }
      try {
        const policy = updateTerritoryPolicy(store, {
          administrator: who.participant,
          participant: governed,
          mode,
          includeGeneral: body['includeGeneral'] === true,
          rules,
        });
        send(response, 200, policy);
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'GET' && path === '/librarian/conversations') {
      if (conversationalHuman === null || graph.participant(conversationalHuman)?.kind !== 'human') {
        send(response, 403, { error: 'sólo una persona puede leer sus conversaciones' });
        return;
      }
      send(response, 200, librarianConversations(store, conversationalHuman, librarianAgent));
      return;
    }

    if (request.method === 'POST' && path === '/librarian/conversations') {
      if (conversationalHuman === null || graph.participant(conversationalHuman)?.kind !== 'human') {
        send(response, 403, { error: 'sólo una persona puede iniciar una conversación' });
        return;
      }
      let body: Record<string, unknown> = {};
      try { body = await readSmallJson(); } catch { /* el título es opcional */ }
      const scopeKind = body.scopeKind === 'page' || body.scopeKind === 'block' ? body.scopeKind : 'library';
      const scopePageId = typeof body.pageId === 'string' ? body.pageId : null;
      const scopeBlockId = typeof body.blockId === 'string' ? body.blockId : null;
      const scopePage = scopePageId === null ? undefined : graph.page(scopePageId);
      const scopeBlock = scopeBlockId === null ? undefined : graph.block(scopeBlockId);
      if ((scopeKind !== 'library' && scopePage === undefined) ||
        (scopeKind === 'block' && (scopeBlock === undefined || scopeBlock.page !== scopePageId))) {
        send(response, 404, { error: 'el alcance de la conversación ya no existe' }); return;
      }
      const declared = typeof body.title === 'string' ? body.title.trim() : '';
      const blockExcerpt = scopeBlock?.content.replace(/\s+/g, ' ').trim().slice(0, 56) ?? '';
      const title = declared || (scopeKind === 'library' ? 'Biblioteca'
        : scopeKind === 'page' ? scopePage!.title
          : `${scopePage!.title} / ${blockExcerpt || 'bloque vacío'}`);
      send(response, 201, createLibrarianConversation(store, {
        human: conversationalHuman, agent: librarianAgent, title,
        scope: { kind: scopeKind, pageId: scopePageId, blockId: scopeBlockId },
      }));
      return;
    }

    const activateConversation = path.match(/^\/librarian\/conversations\/([^/]+)\/activate$/);
    if (request.method === 'POST' && activateConversation !== null) {
      if (conversationalHuman === null || graph.participant(conversationalHuman)?.kind !== 'human') {
        send(response, 403, { error: 'sólo una persona puede reabrir su conversación' });
        return;
      }
      const selected = activateLibrarianConversation(store, {
        id: decodeURIComponent(activateConversation[1]!), human: conversationalHuman, agent: librarianAgent,
      });
      send(response, selected === undefined ? 404 : 200, selected ?? { error: 'la conversación no existe' });
      return;
    }

    const closeConversation = path.match(/^\/librarian\/conversations\/([^/]+)\/close$/);
    if (request.method === 'POST' && closeConversation !== null) {
      if (conversationalHuman === null || graph.participant(conversationalHuman)?.kind !== 'human') {
        send(response, 403, { error: 'sólo una persona puede archivar su conversación' });
        return;
      }
      const selected = closeLibrarianConversation(store, {
        id: decodeURIComponent(closeConversation[1]!), human: conversationalHuman, agent: librarianAgent,
      });
      send(response, selected === undefined ? 404 : 200, selected ?? { error: 'la conversación no existe' });
      return;
    }

    if (request.method === 'GET' && path === '/librarian/conversation') {
      if (conversationalHuman === null || graph.participant(conversationalHuman)?.kind !== 'human') {
        send(response, 403, { error: `sólo una persona puede leer su conversación con ${librarianObject}` });
        return;
      }
      const requestedConversation = url.searchParams.get('id');
      const requestedScope = url.searchParams.get('scope');
      const requestedPage = url.searchParams.get('page');
      const requestedBlock = url.searchParams.get('block');
      if ((requestedScope === 'page' && requestedPage === null) ||
        (requestedScope === 'block' && (requestedPage === null || requestedBlock === null))) {
        send(response, 400, { error: 'el alcance solicitado está incompleto' });
        return;
      }
      const scope = requestedScope === null ? undefined : requestedScope === 'page'
        ? { kind: 'page' as const, pageId: requestedPage }
        : requestedScope === 'block'
          ? { kind: 'block' as const, pageId: requestedPage, blockId: requestedBlock }
          : { kind: 'library' as const };
      const conversation = requestedConversation === null
        ? activeLibrarianConversation(store, conversationalHuman, librarianAgent, scope)
        : librarianConversation(store, requestedConversation);
      if (requestedConversation !== null && conversation === undefined) {
        send(response, 404, { error: 'la conversación no existe' });
        return;
      }
      if (conversation !== undefined &&
        (conversation.human !== conversationalHuman || conversation.agent !== librarianAgent)) {
        send(response, 404, { error: 'la conversación no existe' });
        return;
      }
      const turns = conversation === undefined
        ? []
        : librarianRequestsInConversation(store, conversation.id, conversationalHuman)
            .map(librarianRequestView);
      deliver({
        conversation: conversation ?? null,
        human: {
          id: conversationalHuman,
          name: graph.participant(conversationalHuman)?.name ?? conversationalHuman,
        },
        agent: {
          id: librarianAgent,
          name: graph.participant(librarianAgent)?.name ?? 'Agente de biblioteca',
        },
        turns,
      }, {
        surface: 'GET /librarian/conversation',
        subject: conversation?.id ?? `${conversationalHuman}:${librarianAgent}`,
        delivered: turns.map((turn) => turn.id),
      });
      return;
    }

    if (request.method === 'POST' && path === '/librarian/requests') {
      if (conversationalHuman === null || graph.participant(conversationalHuman)?.kind !== 'human') {
        send(response, 403, { error: `sólo una persona puede solicitar a ${librarianObject}` });
        return;
      }
      let body: Record<string, unknown>;
      try { body = await readSmallJson(); }
      catch (error) { send(response, 400, { error: error instanceof Error ? error.message : 'JSON inválido' }); return; }
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      const pageId = typeof body.pageId === 'string' ? body.pageId : '';
      const blockId = typeof body.blockId === 'string' ? body.blockId : null;
      const conversationId = typeof body.conversationId === 'string' ? body.conversationId : undefined;
      const recordingId = typeof body.recordingId === 'string' ? body.recordingId : null;
      const declaredScope = body.scopeKind === 'library' || body.scopeKind === 'page' || body.scopeKind === 'block'
        ? body.scopeKind : null;
      const dialecticBypass = body.dialecticBypass === true;
      const requireRuntime = body.requireRuntime === true;
      const page = graph.page(pageId);
      const block = blockId === null ? undefined : graph.block(blockId);
      if (text === '') { send(response, 400, { error: 'el pedido no puede estar vacío' }); return; }
      if (conversationId !== undefined) {
        const selected = librarianConversation(store, conversationId);
        if (selected === undefined || selected.status !== 'active' ||
          selected.human !== conversationalHuman || selected.agent !== librarianAgent) {
          send(response, 409, { error: 'la conversación ya no está activa' }); return;
        }
      }
      const selectedConversation = conversationId === undefined ? undefined : librarianConversation(store, conversationId);
      const scope = selectedConversation === undefined
        ? (declaredScope === 'library'
            ? { kind: 'library' as const }
            : declaredScope === 'page'
              ? { kind: 'page' as const, pageId }
              : declaredScope === 'block' || blockId !== null
                ? { kind: 'block' as const, pageId, blockId }
                : { kind: 'page' as const, pageId })
        : { kind: selectedConversation.scopeKind, pageId: selectedConversation.scopePageId, blockId: selectedConversation.scopeBlockId };
      if ((declaredScope === 'block' && blockId === null) ||
        (selectedConversation?.scopeKind === 'page' && selectedConversation.scopePageId !== pageId) ||
        (selectedConversation?.scopeKind === 'block' &&
          (selectedConversation.scopePageId !== pageId || selectedConversation.scopeBlockId !== blockId))) {
        send(response, 409, { error: 'el mensaje no coincide con el alcance de la conversación' });
        return;
      }
      const activeGate = conversationId === undefined ? null : activeDialecticGate(store, conversationId);
      if (dialecticBypass && activeGate === null) {
        send(response, 409, { error: 'no hay un umbral formativo que franquear' }); return;
      }
      if (activeGate?.status === 'responding') {
        send(response, 409, { error: `${librarianSubject} ya está respondiendo al umbral formativo` }); return;
      }
      if (recordingId !== null && recordingById(store, recordingId) === null) {
        send(response, 404, { error: 'la grabación no existe' }); return;
      }
      if (page === undefined || (blockId !== null && (block === undefined || block.page !== page.id))) {
        send(response, 404, { error: 'la página o el bloque ya no existe' });
        return;
      }
      if (publicAccess && !isPublicPage(page.id)) {
        send(response, 404, { error: 'la página o el bloque ya no existe' });
        return;
      }
      if (!publicAccess) {
        const readerRefusal = pageActionRefusal(page.id, 'read');
        if (readerRefusal !== null) { send(response, 403, { error: readerRefusal }); return; }
        const librarianClearance = clearanceForPage(store, graph, librarianAgent, page.id, 'read');
        if (librarianClearance.outcome === 'refused') {
          send(response, 409, { error: `${librarianSubject} no puede leer este contexto: ${librarianClearance.explanation}` });
          return;
        }
      }
      const runtime = librarianRuntimeConfiguration(store);
      const principalPages = conversationalHuman === null
        ? []
        : humanIdentityProfile(store, conversationalHuman).semanticPeople.map((person) => person.id);
      const snapshot = composeLibrarianContext({
        graph,
        participant: librarianAgent,
        principalPages,
        page: page.id,
        focus: block?.stableId ?? null,
        request: text,
        policy: runtime?.context ?? { budgetCharacters: 24_000, neighbourDepth: 1, searchLimit: 8 },
        canRead: (candidate) => clearanceForPage(store, graph, librarianAgent, candidate, 'read').outcome !== 'refused',
      });
      const created = createLibrarianRequest(store, {
        askedBy: conversationalHuman,
        agent: librarianAgent,
        modality: recordingId !== null ? 'audio' : (block === undefined ? 'page' : 'block'),
        text,
        sourcePageId: page.id,
        sourceBlockId: block?.stableId ?? null,
        recordingId,
        ...(conversationId === undefined ? {} : { conversationId }),
        scope,
        contextSnapshot: snapshot,
      });
      const runtimeFailure = requireRuntime ? librarianRuntimeFailure() : null;
      if (runtimeFailure !== null) {
        const failed = failLibrarianRequest(store, created.id, runtimeFailure);
        send(response, 201, failed === undefined ? failed : librarianRequestView(failed));
        return;
      }
      try {
        reserveDialecticGate(store, {
          conversation: created.conversationId,
          request: created.id,
          bypass: dialecticBypass,
        });
      } catch (error) {
        removeLibrarianRequest(store, created.id);
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
        return;
      }
      await dispatchNextLibrarianRequest();
      const stored = librarianRequest(store, created.id);
      send(response, 201, stored === undefined ? stored : librarianRequestView(stored));
      return;
    }

    const cancelLibrarianMatch = /^\/librarian\/requests\/([^/]+)\/cancel$/.exec(path);
    if (request.method === 'POST' && cancelLibrarianMatch !== null) {
      if (conversationalHuman === null || graph.participant(conversationalHuman)?.kind !== 'human') {
        send(response, 403, { error: 'sólo quien inició la conversación puede detenerla' });
        return;
      }
      const id = decodeURIComponent(cancelLibrarianMatch[1] ?? '');
      const before = librarianRequest(store, id);
      if (before === undefined || before.askedBy !== conversationalHuman) {
        send(response, 404, { error: 'la solicitud no existe' }); return;
      }
      if (before.status !== 'queued' && before.status !== 'working') {
        send(response, 409, { error: 'la solicitud ya terminó' }); return;
      }
      const cancelled = cancelLibrarianRequest(store, id, conversationalHuman);
      send(response, cancelled === undefined ? 404 : 200,
        cancelled === undefined ? { error: 'la solicitud no existe' } : librarianRequestView(cancelled));
      return;
    }

    if (request.method === 'GET' && path === '/librarian/requests') {
      if (url.searchParams.get('active') === 'true') {
        if (conversationalHuman === null || graph.participant(conversationalHuman)?.kind !== 'human') {
          send(response, 403, { error: 'sólo una persona puede leer su actividad bibliotecaria' });
          return;
        }
        const active = activeLibrarianRequestsFor(store, conversationalHuman).map(librarianRequestView);
        deliver(active, {
          surface: 'GET /librarian/requests?active=true',
          subject: conversationalHuman,
          delivered: active.map((turn) => turn.id),
        });
        return;
      }
      const pageId = url.searchParams.get('page');
      const block = url.searchParams.has('block') ? url.searchParams.get('block') : undefined;
      if (pageId === null || graph.page(pageId) === undefined) {
        send(response, 400, { error: 'falta una página válida' });
        return;
      }
      if (publicAccess && !isPublicPage(pageId)) {
        send(response, 404, { error: 'falta una página válida' });
        return;
      }
      const turns = librarianRequestsFor(
        store,
        pageId,
        block,
        publicAccess ? (conversationalHuman ?? undefined) : undefined,
      ).map(librarianRequestView);
      deliver(turns, {
        surface: 'GET /librarian/requests', subject: pageId, delivered: [pageId, ...(block ? [block] : [])],
      });
      return;
    }

    const librarianProposalMatch = /^\/librarian\/proposals\/([^/]+)\/(accept|reject)$/.exec(path);
    if (request.method === 'POST' && librarianProposalMatch !== null) {
      const blocked = who.credential !== null
        ? { error: 'la revisión humana no se delega a una credencial de agente' }
        : profile === 'collective'
          ? isCollectiveAdministrator(store, who.participant)
            ? null
            : { error: 'sólo un administrador activo revisa propuestas en esta instancia colectiva' }
          : who.participant === owner.id
            ? null
            : { error: 'sólo el dueño revisa propuestas en esta instancia personal' };
      if (blocked !== null) { send(response, 403, blocked); return; }
      const id = decodeURIComponent(librarianProposalMatch[1] ?? '');
      const decision = librarianProposalMatch[2];
      const proposal = librarianOperationProposal(store, id);
      if (proposal === null) { send(response, 404, { error: 'la propuesta no existe' }); return; }
      if (decision === 'reject') {
        if (proposal.status === 'rejected') {
          send(response, 200, { status: 'rejected', duplicate: true }); return;
        }
        if (proposal.status !== 'proposed') {
          send(response, 409, { error: 'la propuesta ya no está pendiente' }); return;
        }
        const changed = decideLibrarianOperationProposal(store, {
          id, reviewer: graph.owner!, status: 'rejected', changes: [],
        });
        send(response, changed ? 200 : 409, changed
          ? { status: 'rejected' }
          : { error: 'la propuesta ya no está pendiente' });
        return;
      }

      let body: Record<string, unknown>;
      try { body = await readSmallJson(128_000); }
      catch (error) { send(response, 400, { error: error instanceof Error ? error.message : 'JSON inválido' }); return; }
      const selected = Array.isArray(body['changes']) ? body['changes'] as Change[] : [];
      const bases = Array.isArray(body['bases']) ? body['bases'] as Array<Record<string, unknown>> : [];
      if (proposal.status === 'accepted') {
        const same = JSON.stringify(proposal.decidedChanges ?? []) === JSON.stringify(selected);
        send(response, same ? 200 : 409, same
          ? { status: 'accepted', duplicate: true }
          : { error: 'la propuesta ya fue aceptada con otra selección' });
        return;
      }
      if (proposal.status !== 'proposed') {
        send(response, 409, { error: 'la propuesta ya no está pendiente' }); return;
      }
      if (selected.length === 0) {
        send(response, 400, { error: 'aceptar requiere al menos un campo; para ninguno, rechaza la propuesta' }); return;
      }

      const proposed = new Map<string, Extract<Change, { kind: 'set_property' }>>(proposal.changes.flatMap((change) =>
        change.kind === 'set_property' && change.page !== undefined && change.block === undefined
          ? [[`${change.page}\u0000${titleKey(change.propertyKey)}`, change] as const]
          : []));
      const baseByKey = new Map<string, string | null>(bases.flatMap((base) => {
        const page = typeof base['page'] === 'string' ? base['page'] : '';
        const propertyKey = typeof base['propertyKey'] === 'string' ? base['propertyKey'] : '';
        const propertyValue = base['propertyValue'];
        return page === '' || propertyKey === '' || (propertyValue !== null && typeof propertyValue !== 'string')
          ? []
          : [[`${page}\u0000${titleKey(propertyKey)}`, propertyValue as string | null] as const];
      }));
      const canonical: Change[] = [];
      let modified = selected.length !== proposal.changes.length;
      for (const change of selected) {
        if (change.kind !== 'set_property' || change.page === undefined || change.block !== undefined) {
          send(response, 400, { error: 'esta propuesta sólo admite propiedades de página' }); return;
        }
        const key = `${change.page}\u0000${titleKey(change.propertyKey)}`;
        const offered = proposed.get(key);
        if (offered === undefined) {
          send(response, 400, { error: `el campo ${change.propertyKey} no pertenecía a la propuesta` }); return;
        }
        const expected = baseByKey.get(key);
        if (expected === undefined) {
          send(response, 400, { error: `falta el valor base de ${change.propertyKey}` }); return;
        }
        const current = graph.propertiesOf(change.page).find(
          (property) => titleKey(property.key) === titleKey(change.propertyKey),
        )?.value ?? null;
        if (current !== expected) {
          send(response, 409, {
            status: 'conflicted',
            error: `${change.propertyKey} cambió después de mostrarse; hay que revisar de nuevo`,
            current,
          }); return;
        }
        const definition = propertyDeclarationForKey(declaredProperties(), change.propertyKey);
        const reading = readFieldValue(definition?.field ?? null, change.propertyValue, definition?.values ?? []);
        if (reading.state === 'invalid' || reading.state === 'unlisted') {
          send(response, 422, { error: `${change.propertyKey}: ${reading.reason ?? 'valor incompatible'}` }); return;
        }
        const normalized: Change = {
          ...change,
          propertyKey: definition?.name ?? change.propertyKey,
          propertyValue: reading.canonical ?? change.propertyValue.trim(),
        };
        canonical.push(normalized);
        if (normalized.propertyValue !== offered.propertyValue) modified = true;
      }

      const trial = graph.replayFromLog();
      const operations: Operation[] = [];
      for (const [at, change] of canonical.entries()) {
        const territorialRefusal = clearanceRefusalForChange(store, trial, proposal.proposedBy, change);
        if (territorialRefusal !== null) {
          send(response, 403, { status: 'rejected', reason: territorialRefusal }); return;
        }
        const outcome = trial.submitOperation({
          originId: `librarian-proposal:${proposal.id}:${at}`,
          participant: modified ? graph.owner! : proposal.proposedBy,
          channel: modified ? 'typed_text' : 'agent_generation',
          lineage: modified
            ? {
                relation: 'coauthored',
                relatedParticipant: proposal.proposedBy,
                sourceKind: 'conversation',
                sourceReference: proposal.id,
              }
            : { relation: 'direct', sourceKind: 'conversation', sourceReference: proposal.id },
          change,
        });
        if (outcome.status !== 'applied') {
          send(response, 422, {
            status: 'rejected',
            reason: outcome.status === 'duplicate' ? 'la propuesta ya produjo una operación' : outcome.reason,
          }); return;
        }
        operations.push(outcome.operation);
      }

      store.db.exec('BEGIN');
      try {
        for (const operation of operations) recordOperation(store, trial, operation);
        const decided = decideLibrarianOperationProposal(store, {
          id, reviewer: graph.owner!, status: 'accepted', changes: canonical,
        });
        if (!decided) throw new Error('la propuesta dejó de estar pendiente');
        store.db.exec('COMMIT');
        graph = trial;
      } catch (error) {
        store.db.exec('ROLLBACK');
        send(response, 500, {
          error: 'no se pudo aceptar la propuesta; no se aplicó ningún campo',
          detail: error instanceof Error ? error.message : String(error),
        }); return;
      }
      send(response, 200, {
        status: 'accepted',
        modified,
        operations: operations.map((operation) => ({ sequence: operation.sequence, subjectId: operation.subjectId })),
      });
      return;
    }

    const librarianMatch = /^\/librarian\/requests\/([^/]+)(?:\/(claim|progress|reply))?$/.exec(path);
    if (librarianMatch !== null) {
      const id = decodeURIComponent(librarianMatch[1] ?? '');
      const action = librarianMatch[2] ?? null;
      const current = librarianRequest(store, id);
      if (current === undefined) { send(response, 404, { error: 'la solicitud no existe' }); return; }
      if (publicAccess && (current.sourcePageId === null || !isPublicPage(current.sourcePageId))) {
        send(response, 404, { error: 'la solicitud no existe' }); return;
      }
      if (request.method === 'GET' && action === null) {
        if (conversationalHuman !== current.askedBy && !isLibrarianExecutor()) {
          send(response, publicAccess ? 404 : 403, {
            error: publicAccess ? 'la solicitud no existe' : 'la solicitud pertenece a otra conversación',
          }); return;
        }
        deliver(librarianRequestView(current), {
          surface: 'GET /librarian/requests/:id', subject: id, delivered: [id],
        });
        return;
      }
      if (request.method === 'DELETE' && action === null) {
        if (conversationalHuman !== current.askedBy) {
          send(response, publicAccess ? 404 : 403, {
            error: publicAccess ? 'la solicitud no existe' : 'sólo quien hizo la solicitud puede eliminarla',
          }); return;
        }
        removeLibrarianRequest(store, id);
        send(response, 200, { status: 'removed', id });
        void dispatchNextLibrarianRequest();
        return;
      }
      if (request.method === 'POST' && action === 'claim') {
        if (activeOwnerLibrarian(store) !== null) {
          send(response, 409, { error: 'las solicitudes de la bibliotecaria residente sólo las ejecuta el runtime de Vera' });
          return;
        }
        if (!canAnswerAsLibrarian()) { send(response, 403, { error: 'se necesita la credencial del agente de biblioteca con escritura' }); return; }
        const claimed = claimLibrarianRequest(store, id);
        if (claimed?.status !== 'working') { send(response, 409, { error: 'la solicitud ya no está en cola' }); return; }
        const contextExposure = librarianContextExposure(claimed.contextSnapshot);
        note('external-librarian/context', id, contextExposure.volume, contextExposure.delivered);
        send(response, 200, librarianRequestView(claimed));
        return;
      }
      if (request.method === 'POST' && action === 'progress') {
        if (!canAnswerAsLibrarian()) { send(response, 403, { error: 'se necesita la credencial del agente de biblioteca con escritura' }); return; }
        let body: Record<string, unknown>;
        try { body = await readSmallJson(); }
        catch (error) { send(response, 400, { error: error instanceof Error ? error.message : 'JSON inválido' }); return; }
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        const kind = body.kind === 'tool' || body.kind === 'pending' ? body.kind : 'stage';
        if (text === '') { send(response, 400, { error: 'el progreso no puede estar vacío' }); return; }
        const progressed = addLibrarianProgress(store, {
          requestId: id, kind, text, createdBy: who.participant,
        });
        if (progressed === undefined) { send(response, 409, { error: 'la solicitud no está en trabajo' }); return; }
        send(response, 201, librarianRequestView(progressed));
        return;
      }
      if (request.method === 'POST' && action === 'reply') {
        if (!canAnswerAsLibrarian()) { send(response, 403, { error: 'se necesita la credencial del agente de biblioteca con escritura' }); return; }
        if (current.sourcePageId !== null) {
          const refusal = pageActionRefusal(current.sourcePageId, current.modality === 'block' ? 'edit' : 'contribute');
          if (refusal !== null) { send(response, 403, { error: refusal }); return; }
        }
        let body: Record<string, unknown>;
        // Una respuesta sobre bloque debe reenviar su contenido completo. Las
        // transcripciones y otros bloques documentales superan legítimamente
        // el límite pequeño de 64 KiB usado por formularios ordinarios.
        try { body = await readSmallJson(2_100_000); }
        catch (error) { send(response, 400, { error: error instanceof Error ? error.message : 'JSON inválido' }); return; }
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        const changes = Array.isArray(body.changes) ? body.changes as Change[] : [];
        const ifRevisions = body.ifRevisions !== null && typeof body.ifRevisions === 'object' && !Array.isArray(body.ifRevisions)
          ? body.ifRevisions as Record<string, unknown>
          : {};
        const removals = Array.isArray(body.removals) ? body.removals as LibrarianRemovalInput[] : [];
        const declaredLineage = ['direct', 'mediated', 'derived', 'coauthored'].includes(String(body.lineageRelation))
          ? body.lineageRelation as ContributionRelation
          : null;
        if (declaredLineage === null) {
          send(response, 400, { error: 'declara la procedencia: direct, mediated, derived o coauthored' }); return;
        }
        const lineage = librarianContributionLineageFor(current, declaredLineage);
        let blocks: LibrarianOutputBlockInput[];
        if (Array.isArray(body.blocks)) blocks = body.blocks as LibrarianOutputBlockInput[];
        else {
          const target = /\bbit[aá]cora\s+de\s+hoy\b/i.test(current.text)
            ? 'bitacora_hoy'
            : current.sourcePageId ?? 'bitacora_hoy';
          blocks = structuredBlocksFromMarkdown(text, target);
        }
        if (text === '') { send(response, 400, { error: 'la respuesta no puede estar vacía' }); return; }
        if (current.modality === 'block' && body.blocks === undefined && body.removals === undefined && body.ifRevisions === undefined) {
          const replacement = changes.length === 1 ? changes[0] : undefined;
          if (
            replacement?.kind !== 'edit_block' ||
            replacement.block !== current.sourceBlockId
          ) {
            send(response, 400, {
              error: 'un pedido sobre un bloque debe reemplazar ese mismo bloque con una única operación edit_block',
            });
            return;
          }
          let focus: { id?: string; content?: string } | null;
          try {
            focus = (JSON.parse(current.contextSnapshot) as {
              focus?: { id?: string; content?: string } | null;
            }).focus ?? null;
          } catch {
            send(response, 409, { error: 'el contexto original del bloque no se puede comprobar' }); return;
          }
          const source = current.sourceBlockId === null ? undefined : graph.block(current.sourceBlockId);
          if (source === undefined || focus?.id !== source.stableId || focus.content !== source.content) {
            send(response, 409, {
              error: `el bloque cambió después del pedido; ${librarianSubject} no puede reemplazar una versión antigua`,
            });
            return;
          }
          const outcome = graph.submitOperation({
            originId: `librarian:${current.id}:replacement`,
            participant: who.participant,
            channel: 'agent_generation',
            lineage,
            change: replacement,
          });
          if (outcome.status === 'rejected') {
            send(response, 422, { error: outcome.reason }); return;
          }
          if (outcome.status === 'applied') {
            const failure = persist(outcome.operation);
            if (failure !== null) { send(response, 500, { error: failure }); return; }
          }
          const answered = answerLibrarianRequest(store, {
            id, answeredBy: who.participant, text, changes: [],
            lineage,
          });
          if (answered === undefined) { send(response, 409, { error: 'la solicitud no está esperando respuesta' }); return; }
          const externalRun = librarianRuntimeRuns(store, 100)
            .find((run) => run.request === id && run.status === 'running');
          if (externalRun !== undefined) finishLibrarianRuntimeRun(store, externalRun.id, { output: text });
          send(response, 201, answered);
          void dispatchNextLibrarianRequest();
          return;
        }
        if (current.modality !== 'block' && blocks.length === 0 && changes.length === 0) {
          send(response, 400, { error: 'una respuesta sobre página necesita bloques nativos u operaciones estructuradas' });
          return;
        }
        /*
         * Una respuesta sobre una página es escritura, no una tarjeta auxiliar.
         *
         * El bloque lleva una identidad derivada de la solicitud y una operación
         * idempotente propia. Así un reintento puede terminar de cerrar la solicitud
         * sin duplicar el texto, y el historial conserva mano y canal como en toda
         * escritura del bibliotecario.
         */
        const writingFailure = writeLibrarianInscription(
          current,
          who.participant,
          text,
          blocks,
          changes,
          ifRevisions,
          removals,
          who.credential === null ? null : credentialById(store, who.credential),
          current.text,
          declaredLineage,
        );
        if (writingFailure !== null) { send(response, 422, { error: writingFailure }); return; }
        const answered = answerLibrarianRequest(store, {
          id, answeredBy: who.participant, text, changes: [],
          lineage,
        });
        if (answered === undefined) { send(response, 409, { error: 'la solicitud no está esperando respuesta' }); return; }
        const externalRun = librarianRuntimeRuns(store, 100)
          .find((run) => run.request === id && run.status === 'running');
        if (externalRun !== undefined) finishLibrarianRuntimeRun(store, externalRun.id, { output: text });
        send(response, 201, answered);
        void dispatchNextLibrarianRequest();
        return;
      }
    }

    if (request.method === 'POST' && path === '/operations/batch') {
      const chunks: Buffer[] = [];
      let size = 0;
      request.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size <= MAX_BATCH_BYTES) chunks.push(chunk);
      });
      request.on('end', () => {
        if (size > MAX_BATCH_BYTES) {
          send(response, 413, { status: 'rejected', reason: `el lote excede ${MAX_BATCH_BYTES} bytes` });
          return;
        }
        let body: SubmitBatchBody;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as SubmitBatchBody;
        } catch {
          send(response, 400, { error: 'the body must be JSON' });
          return;
        }
        if (typeof body.originId !== 'string' || body.originId.trim() === '') {
          send(response, 400, { error: 'originId must be a non-empty string' });
          return;
        }
        if (!Array.isArray(body.changes) || body.changes.length === 0) {
          send(response, 400, { error: 'changes must be a non-empty array' });
          return;
        }
        if (body.changes.length > MAX_BATCH_CHANGES) {
          send(response, 413, {
            status: 'rejected',
            reason: `el lote contiene ${body.changes.length} cambios; el máximo es ${MAX_BATCH_CHANGES}`,
          });
          return;
        }
        if (
          body.channels !== undefined
          && (!Array.isArray(body.channels) || body.channels.length !== body.changes.length)
        ) {
          send(response, 400, { error: 'channels, if given, must match changes length' });
          return;
        }
        if (
          body.lineages !== undefined
          && (!Array.isArray(body.lineages) || body.lineages.length !== body.changes.length)
        ) {
          send(response, 400, { error: 'lineages, if given, must match changes length' });
          return;
        }
        if (
          body.ifRevisions !== undefined
          && (typeof body.ifRevisions !== 'object'
            || body.ifRevisions === null
            || Array.isArray(body.ifRevisions))
        ) {
          send(response, 400, { error: 'ifRevisions, if given, must map block ids to revision ids' });
          return;
        }
        const ifRevisions = (body.ifRevisions ?? {}) as Record<string, unknown>;
        if (
          body.expectedSequence !== undefined
          && (!Number.isSafeInteger(body.expectedSequence) || Number(body.expectedSequence) < 0)
        ) {
          send(response, 400, { error: 'expectedSequence must be a non-negative safe integer' });
          return;
        }

        const inputs = body.changes.map((change, at) =>
          readOperation({
            originId: `${body.originId}:${at}`,
            participant: body.participant,
            change,
            ...(Array.isArray(body.channels) ? { channel: body.channels[at] } : {}),
            ...(Array.isArray(body.lineages) ? { lineage: body.lineages[at] } : {}),
          }));
        const malformed = inputs.find((input) => 'error' in input);
        if (malformed !== undefined && 'error' in malformed) {
          send(response, 400, malformed);
          return;
        }
        const submissions = inputs as Exclude<(typeof inputs)[number], { error: string }>[];
        const existing = submissions.map((input) =>
          graph.operations().find((operation) => operation.originId === input.originId));
        if (existing.every((operation) => operation !== undefined)) {
          const same = existing.every((operation, at) =>
            JSON.stringify(operation?.submission.change) === JSON.stringify(submissions[at]?.change)
            && operation?.submission.channel === submissions[at]?.channel
            && JSON.stringify(operation?.submission.lineage) === JSON.stringify(submissions[at]?.lineage ?? { relation: 'direct' }));
          if (!same) {
            send(response, 409, { status: 'rejected', reason: 'ese origen de lote ya nombra otros cambios' });
            return;
          }
          send(response, 200, {
            status: 'duplicate',
            operations: existing.map((operation) => ({
              sequence: operation?.sequence,
              subjectId: operation?.subjectId,
            })),
          });
          return;
        }
        if (existing.some((operation) => operation !== undefined)) {
          send(response, 409, { status: 'rejected', reason: 'el origen del lote coincide con un prefijo incompleto' });
          return;
        }

        const currentSequence = graph.operations().at(-1)?.sequence ?? 0;
        if (
          body.expectedSequence !== undefined
          && Number(body.expectedSequence) !== currentSequence
        ) {
          send(response, 409, {
            status: 'rejected',
            reason: `el corpus avanzó desde la secuencia ${String(body.expectedSequence)} hasta ${currentSequence}; hay que conciliar antes de aceptar`,
            currentSequence,
          });
          return;
        }

        const trial = graph.replayFromLog();
        const applied: Operation[] = [];
        let submitter: Submitter | null = null;
        for (const input of submissions) {
          const who = authorise(store, trial, request.headers.authorization, humanSession, profile,
            body.participant, input.change.kind);
          if ('error' in who) {
            send(response, who.status, { status: 'rejected', reason: who.error });
            return;
          }
          submitter ??= who;
          const territorialRefusal = clearanceRefusalForChange(store, trial, who.participant, input.change);
          if (territorialRefusal !== null) {
            send(response, 403, { status: 'rejected', reason: territorialRefusal });
            return;
          }
          const structuralRefusal = agentStructureRefusal(trial, who, input.change);
          if (structuralRefusal !== null) {
            send(response, 422, { status: 'rejected', reason: structuralRefusal });
            return;
          }
          const fence = who.credential === null ? null : confinementOf(store, who.credential.id);
          const expectedRevision =
            input.change.kind === 'edit_block' || input.change.kind === 'move_block' || input.change.kind === 'remove_block'
              ? ifRevisions[input.change.block]
              : undefined;
          const removalPrecondition = blockRemovalPrecondition(trial, input.change, expectedRevision);
          if (removalPrecondition !== null) {
            send(response, removalPrecondition.status, {
              status: 'rejected',
              reason: removalPrecondition.reason,
              ...(removalPrecondition.current === undefined ? {} : { current: removalPrecondition.current }),
            });
            return;
          }
          const precondition = agentMutationPrecondition(
            trial,
            who,
            input.change,
            expectedRevision,
            fence !== null,
          );
          if (precondition !== null) {
            send(response, precondition.status, {
              status: 'rejected',
              reason: precondition.reason,
              ...(precondition.current === undefined ? {} : { current: precondition.current }),
            });
            return;
          }
          if (fence !== null) {
            const refusal = fenceRefusal(
              store, fence, who.participant, input.change,
              (block) => trial.block(block)?.page ?? null,
            );
            if (refusal !== null) {
              send(response, refusal.status, { status: 'rejected', reason: refusal.error });
              return;
            }
          }
          const outcome = trial.submitOperation({
            ...input,
            participant: who.participant,
            ...(who.channel === null ? {} : { channel: who.channel }),
          });
          if (outcome.status !== 'applied') {
            send(response, outcome.status === 'duplicate' ? 409 : 422, {
              status: 'rejected',
              reason: outcome.status === 'duplicate' ? 'un cambio del lote ya existe' : outcome.reason,
            });
            return;
          }
          applied.push(outcome.operation);
        }

        store.db.exec('BEGIN');
        try {
          const authorization = authorizationForCredential(store, submitter?.credential ?? null);
          for (const operation of applied) recordOperation(store, trial, operation, authorization);
          store.db.exec('COMMIT');
          graph = trial;
        } catch (error) {
          store.db.exec('ROLLBACK');
          send(response, 500, {
            status: 'rejected',
            reason: 'no se pudo persistir el lote; no se aplicó ningún cambio',
            detail: error instanceof Error ? error.message : String(error),
          });
          return;
        }
        send(response, 201, {
          status: 'applied',
          operations: applied.map((operation) => ({
            sequence: operation.sequence,
            subjectId: operation.subjectId,
          })),
        });
      });
      return;
    }

    if (request.method === 'POST' && path === '/operations') {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: SubmitBody;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as SubmitBody;
        } catch {
          send(response, 400, { error: 'the body must be JSON' });
          return;
        }
        if (body.ownOnly !== undefined && typeof body.ownOnly !== 'boolean') {
          send(response, 400, { error: 'ownOnly, if given, must be boolean' });
          return;
        }

        const input = readOperation(body);
        if ('error' in input) {
          send(response, 400, input);
          return;
        }

        // Quién escribe se decide aquí y no se lee del cuerpo. Antes de esto, el
        // cuerpo declaraba su propio participante: cualquiera que alcanzara el
        // puerto podía firmar como Herbert o como el bibliotecario.
        const who = publicSharedEdit && scopedParticipant !== null
          ? { participant: scopedParticipant, channel: null, credential: null } satisfies Submitter
          : authorise(
              store,
              graph,
              request.headers.authorization,
              humanSession,
              profile,
              body.participant,
              input.change.kind,
            );
        if ('error' in who) {
          send(response, who.status, { status: 'rejected', reason: who.error });
          return;
        }

        if (!publicSharedEdit) {
          const territorialRefusal = clearanceRefusalForChange(store, graph, who.participant, input.change);
          if (territorialRefusal !== null) {
            send(response, 403, { status: 'rejected', reason: territorialRefusal });
            return;
          }
        }

        const alreadyKnown = graph.operations().some((operation) => operation.originId === input.originId);
        const structuralRefusal = alreadyKnown ? null : agentStructureRefusal(graph, who, input.change);
        if (structuralRefusal !== null) {
          send(response, 422, { status: 'rejected', reason: structuralRefusal });
          return;
        }

        if (publicSharedEdit) {
          const touched = pageTouchedBy(input.change, null, (block) => graph.block(block)?.page);
          if (input.change.kind !== 'create_page' && (touched === null || !scopedPageIds.has(touched))) {
            send(response, 403, {
              status: 'rejected',
              reason: 'el permiso de edición sólo alcanza páginas de este espacio compartido',
            });
            return;
          }
        }

        /*
         * Y si esa credencial está cercada, si el cambio cabe dentro del cerco.
         *
         * Aquí y no en `authorise`, que decide identidad y alcance y sólo mira la
         * clase del cambio: el cerco necesita saber sobre qué página se escribe,
         * y eso está en el cambio entero.
         *
         * @invariant TheFenceIsInTheCredentialAndNotInTheDoor: se comprueba en la
         * única puerta de escritura y no en la herramienta MCP. El mismo secreto
         * entra por aquí sin pasar por ninguna herramienta, y un límite que sólo
         * comprueba la herramienta es una sugerencia dirigida a quien ya decidió
         * obedecerla. Ver specs/confined-writing.allium.
         */
        const fence =
          who.credential === null ? null : confinementOf(store, who.credential.id);
        if (fence !== null) {
          const refusal = fenceRefusal(
            store,
            fence,
            who.participant,
            input.change,
            (block) => graph.block(block)?.page ?? null,
          );
          if (refusal !== null) {
            send(response, refusal.status, { status: 'rejected', reason: refusal.error });
            return;
          }
        }

        const precondition = agentMutationPrecondition(
          graph,
          who,
          input.change,
          body.ifRevision,
          fence !== null || body.ownOnly === true,
        );
        if (precondition !== null) {
          send(response, precondition.status, {
            status: 'rejected',
            reason: precondition.reason,
            ...(precondition.current === undefined ? {} : { current: precondition.current }),
          });
          return;
        }

        const protectedPage = pageTouchedBy(
          input.change,
          null,
          (block) => graph.block(block)?.page,
        );
        if (protectedPage !== null && isSpecialPage(protectedPage)) {
          if (
            input.change.kind === 'remove_page' &&
            isSpecialPageProtectedFromDeletion(protectedPage)
          ) {
            send(response, 422, {
              status: 'rejected',
              reason: 'una página especial gobierna Vera y no se puede eliminar',
            });
            return;
          }
          if (
            input.change.kind === 'set_property' &&
            input.change.page === protectedPage &&
            input.change.propertyKey.trim().toLocaleLowerCase('es') ===
              propertyNames().kind.trim().toLocaleLowerCase('es') &&
            input.change.propertyValue.trim().toLocaleLowerCase('es') === 'argumento'
          ) {
            send(response, 422, {
              status: 'rejected',
              reason: 'una página especial no se puede leer como recorrido',
            });
            return;
          }
        }

        const outcome = graph.submitOperation({
          ...input,
          participant: who.participant,
          ...(who.channel === null ? {} : { channel: who.channel }),
        });
        if (outcome.status === 'rejected') {
          send(response, 422, { status: 'rejected', reason: outcome.reason });
          return;
        }
        if (outcome.status === 'duplicate') {
          // Reenviar no aplica dos veces: se devuelve lo que ya había.
          send(response, 200, {
            status: 'duplicate',
            sequence: outcome.operation.sequence,
            subjectId: outcome.operation.subjectId,
          });
          return;
        }

        // Persistir puede fallar por algo que el dominio no vio venir. La
        // transacción revierte sola, pero sin este intento la excepción subía
        // hasta el proceso y se llevaba el servidor por delante: una operación
        // que no se puede guardar tiene que devolver un error, no un reinicio.
        const createsSharedPage = publicSharedEdit && publicScopedSpace !== null &&
          scopedParticipant !== null && input.change.kind === 'create_page';
        const sharedPageSavepoint = `shared_page_${outcome.operation.sequence}`;
        if (createsSharedPage) store.db.exec(`SAVEPOINT ${sharedPageSavepoint}`);
        try {
          const authorization = authorizationForCredential(store, who.credential);
          recordOperation(store, graph, outcome.operation, authorization);
          if (createsSharedPage) {
            includeManualPage(store, scopedParticipant, publicScopedSpace, outcome.subjectId);
            store.db.exec(`RELEASE ${sharedPageSavepoint}`);
          }
        } catch (error) {
          if (createsSharedPage) {
            store.db.exec(`ROLLBACK TO ${sharedPageSavepoint}`);
            store.db.exec(`RELEASE ${sharedPageSavepoint}`);
          }
          /*
           * La memoria vuelve a ser la del disco.
           *
           * El dominio ya había aplicado el cambio cuando la escritura falló, y
           * la transacción sólo revierte el disco: sin esto quedaba un bloque
           * que existía en memoria y en ninguna parte más. Se dibujaba como
           * cualquier otro, todo lo que colgara de él fallaba con un error que
           * hablaba de otra cosa, y al reiniciar desaparecía sin que nadie
           * hubiera borrado nada.
           *
           * Reconstruir del log cuesta unos segundos y ocurre casi nunca. La
           * alternativa —seguir sirviendo un grafo que no es el que está
           * guardado— cuesta que ya no se sepa cuál de los dos es Vera.
           */
          graph = loadGraph(store, 'mind');
          send(response, 500, {
            error: 'no se pudo persistir la operación',
            detail: error instanceof Error ? error.message : String(error),
          });
          return;
        }

        /*
         * Una página plantada por una credencial cercada nace marcada.
         *
         * @invariant TheKindAndTheSourceComeFromTheFence: las dos propiedades las
         * pone Vera y no viajan en el cambio. Un agente que pudiera mandarlas
         * escribiría una página que dice ser de otra clase y venir de otra parte,
         * y las dos cosas son justamente lo que el cerco existe para fijar.
         *
         * Entran por la misma puerta y como operaciones suyas, así que quedan en
         * el registro con su autor y su sitio en la secuencia, como todo lo
         * demás. Si alguna fallara, la página existe igual y sin marca: es un
         * resultado pobre y legible, y mejor que una página que no llegó a nacer.
         */
        if (fence !== null && input.change.kind === 'create_page') {
          const born = outcome.subjectId;
          const names = propertyNames();
          const mark = (key: string, value: string, step: number): void => {
            const stamped = graph.submitOperation({
              originId: `${input.originId}:${step}`,
              participant: who.participant,
              ...(who.channel === null ? {} : { channel: who.channel }),
              change: { kind: 'set_property', page: born, propertyKey: key, propertyValue: value },
            });
            if (stamped.status === 'applied') {
              recordOperation(store, graph, stamped.operation, authorizationForCredential(store, who.credential));
            }
          };
          mark(names.kind, fence.kind, 1);
          if (fence.source !== null) mark(BIBLIOGRAPHY_NAMES.source, fence.source, 2);
        }

        const touched = pageTouchedBy(
          input.change,
          outcome.subjectId,
          (block) => graph.block(block)?.page,
        );
        const site = publicSite();
        if (
          touched !== null &&
          site !== undefined &&
          graph.publicationsOf(site.id).some((publication) => publication.page === touched)
        ) {
          try {
            rebuildPublicSite();
          } catch (error) {
            console.error('la proyección pública quedó en su versión anterior:', error);
          }
        }

        send(response, 201, {
          status: 'applied',
          sequence: outcome.operation.sequence,
          subjectId: outcome.subjectId,
        });
      });
      return;
    }

    // -----------------------------------------------------------------------
    // Agentes y credenciales (agent-participation.allium)
    // -----------------------------------------------------------------------
    //
    // En una instancia personal administra el dueño; en una colectiva, una
    // sesión humana con rol administrador. Una credencial de agente nunca puede
    // emitir autoridad humana: @invariant SovereignOwnerCredentials.

    const ownerOnly = (): { error: string } | null => {
      if (who.credential !== null) {
        return { error: 'la administración humana no se delega a una credencial de agente' };
      }
      if (profile === 'collective') {
        return isCollectiveAdministrator(store, who.participant)
          ? null
          : { error: 'sólo un administrador activo gobierna esta instancia colectiva' };
      }
      return who.participant === owner.id
        ? null
        : { error: 'sólo el dueño administra esta instancia personal' };
    };

    /*
     * Bandeja derivada de decisiones vivas, no otro registro de actividad.
     *
     * Nada se copia a una tabla de notificaciones: una solicitud OAuth deja de
     * aparecer al decidirse o vencer, una propuesta al revisarse y un problema
     * federado al conciliarse. Así el Centro no acumula fósiles ni puede
     * contradecir el estado que gobierna.
     */
    if (request.method === 'GET' && path === '/attention') {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const oauth = pendingOAuthAuthorizations(store).map((pending) => ({
        id: pending.id,
        client: pending.client.name,
        scopes: pending.scopes,
        createdAt: pending.createdAt,
        expiresAt: pending.expiresAt,
        consentPath: `/oauth/consent?id=${encodeURIComponent(pending.id)}`,
      }));
      const sharedTotal = Number((store.db.prepare(`SELECT count(*) AS count
        FROM shared_proposals proposal
        JOIN shared_spaces space ON space.id=proposal.space_id
        WHERE proposal.status='awaiting_review' AND space.graph_id=?`)
        .get(store.graphId) as { count: number }).count);
      const shared = store.db.prepare(`SELECT proposal.id,space.slug,space.name AS space_name,
          page.title AS page_title,author.name AS author_name,proposal.proposed_at
        FROM shared_proposals proposal
        JOIN shared_spaces space ON space.id=proposal.space_id
        JOIN pages page ON page.id=proposal.page_id
        JOIN participants author ON author.id=proposal.author_id
        WHERE proposal.status='awaiting_review' AND space.graph_id=?
        ORDER BY proposal.proposed_at DESC,proposal.id LIMIT 5`).all(store.graphId) as Array<{
          id: string; slug: string; space_name: string; page_title: string;
          author_name: string; proposed_at: number;
        }>;
      const federation = store.db.prepare(`SELECT subscription.id,subscription.source_name,
          subscription.last_error,
          sum(CASE WHEN outbox.status='conflicted' THEN 1 ELSE 0 END) AS conflicted
        FROM federation_subscriptions subscription
        LEFT JOIN federation_proposal_outbox outbox ON outbox.subscription_id=subscription.id
        WHERE subscription.status='active'
        GROUP BY subscription.id,subscription.source_name,subscription.last_error
        HAVING subscription.last_error IS NOT NULL OR conflicted>0
        ORDER BY subscription.created_at DESC,subscription.id`).all() as Array<{
          id: string; source_name: string; last_error: string | null; conflicted: number;
        }>;
      send(response, 200, {
        generatedAt: Date.now(),
        oauth,
        shared: {
          total: sharedTotal,
          recent: shared.map((item) => ({
            id: item.id, space: item.slug, spaceName: item.space_name,
            page: item.page_title, author: item.author_name, proposedAt: item.proposed_at,
          })),
        },
        federation: federation.map((item) => ({
          id: item.id, sourceName: item.source_name, lastError: item.last_error,
          conflicted: Number(item.conflicted),
        })),
      });
      return;
    }

    /*
     * Resolver juntas las decisiones sobre las páginas marcadas.
     *
     * Es una sola petición, no una operación opaca: cada bloque, página y marca
     * sigue saliendo por submitOperation y conserva su lugar propio en el
     * registro. Se valida el lote entero antes de tocar nada para que una página
     * ya resuelta no deje las demás decisiones a medias.
     */
    if (request.method === 'POST' && path === '/mcp/discards') {
      const blocked = ownerOnly();
      if (blocked !== null) {
        send(response, 403, blocked);
        return;
      }
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: { decisions?: unknown };
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
        } catch {
          send(response, 400, { error: 'the body must be JSON' });
          return;
        }
        if (!Array.isArray(body.decisions) || body.decisions.length === 0) {
          send(response, 400, { error: 'decisions must be a non-empty array' });
          return;
        }

        const markKey = propertyNames().discard_request;
        const seen = new Set<string>();
        const plans: {
          page: string;
          decision: 'delete' | 'keep';
          blocks: ReturnType<typeof graph.blocksOf>;
        }[] = [];
        for (const raw of body.decisions) {
          const said = raw as { page?: unknown; decision?: unknown };
          const page = typeof said.page === 'string' ? said.page : '';
          const decision = said.decision;
          if (page === '' || (decision !== 'delete' && decision !== 'keep')) {
            send(response, 400, { error: 'each decision needs a page and delete or keep' });
            return;
          }
          if (seen.has(page)) {
            send(response, 400, { error: `la página ${page} aparece dos veces` });
            return;
          }
          seen.add(page);
          if (graph.page(page) === undefined) {
            send(response, 409, { error: `la página ${page} ya no existe` });
            return;
          }
          const marked = graph
            .propertiesOf(page)
            .some((one) => one.key.trim().toLowerCase() === markKey.trim().toLowerCase());
          if (!marked) {
            send(response, 409, { error: `la página ${page} ya no está marcada para borrar` });
            return;
          }
          if (decision === 'delete' && isSpecialPageProtectedFromDeletion(page)) {
            send(response, 422, { error: `la página especial ${page} no se puede eliminar` });
            return;
          }
          plans.push({ page, decision, blocks: graph.blocksOf(page) });
        }

        const stamp = Date.now();
        let step = 0;
        const write = (change: Change): void => {
          const outcome = graph.submitOperation({
            originId: `discard-review:${stamp}:${(step += 1)}`,
            participant: owner.id,
            channel: 'typed_text',
            change,
          });
          if (outcome.status !== 'applied') {
            throw new Error(outcome.status === 'rejected' ? outcome.reason : 'operación duplicada');
          }
          const failure = persist(outcome.operation);
          if (failure !== null) throw new Error(failure);
        };

        try {
          for (const plan of plans) {
            if (plan.decision === 'keep') {
              write({ kind: 'remove_property', page: plan.page, propertyKey: markKey });
              continue;
            }

            const parents = new Map(plan.blocks.map((block) => [block.stableId, block.parent]));
            const depthOf = (id: string): number => {
              let depth = 0;
              let at = parents.get(id) ?? null;
              while (at !== null && depth < 1000) {
                depth += 1;
                at = parents.get(at) ?? null;
              }
              return depth;
            };
            const deepestFirst = [...plan.blocks].sort(
              (left, right) => depthOf(right.stableId) - depthOf(left.stableId),
            );
            for (const block of deepestFirst) {
              write({ kind: 'remove_block', block: block.stableId });
            }
            write({ kind: 'remove_page', page: plan.page });
          }
          rebuildPublicSite();
        } catch (error) {
          graph = loadGraph(store, 'mind');
          send(response, 500, {
            error: 'no se pudieron aplicar todas las decisiones',
            detail: error instanceof Error ? error.message : String(error),
          });
          return;
        }

        send(response, 200, {
          applied: plans.map(({ page, decision }) => ({ page, decision })),
        });
      });
      return;
    }

    const openingPageShare = /^\/page-shares\/([^/]+)\/open$/.exec(path);
    if (request.method === 'POST' && openingPageShare !== null) {
      const body = await readSmallJson();
      const shareId = decodeURIComponent(openingPageShare[1] ?? '');
      const proof = typeof body['secret'] === 'string' ? body['secret'] : '';
      const share = resolvePageShare(store, `${shareId}.${proof}`);
      if (share === null) {
        send(response, 404, { error: 'el enlace no existe, venció o fue revocado' });
        return;
      }
      // El listener público de previsualización es HTTP loopback; el origen
      // canónico sí exige HTTPS y por eso su cookie lleva Secure.
      const secure = publicOrigin && !forcedPublic ? '; Secure' : '';
      response.setHeader('set-cookie',
        `vera_page_share=${encodeURIComponent(`${shareId}.${proof}`)}; Path=/; HttpOnly; SameSite=Strict${secure}`);
      send(response, 200, { page: share.page });
      return;
    }

    if (request.method === 'GET' && path === '/page-shares') {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const page = url.searchParams.get('page') ?? '';
      if (graph.page(page) === undefined) { send(response, 404, { error: 'la página no existe' }); return; }
      send(response, 200, { shares: pageShares(store, page) });
      return;
    }

    const pageSharePage = /^\/pages\/([^/]+)\/shares$/.exec(path);
    if (request.method === 'POST' && pageSharePage !== null) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const page = decodeURIComponent(pageSharePage[1] ?? '');
      if (graph.page(page) === undefined) { send(response, 404, { error: 'la página no existe' }); return; }
      const canonicalDomain = publicSite()?.canonicalDomain ?? options.publicSite?.canonicalDomain;
      if (canonicalDomain === undefined || canonicalDomain.trim() === '' ||
          publicationSiteView().publicReady !== true) {
        send(response, 409, { error: 'esta Vera todavía no tiene una salida pública configurada' });
        return;
      }
      const body = await readSmallJson();
      const lifetimeMs = body['lifetimeMs'];
      const allowed = [24 * 60 * 60 * 1000, 7 * 24 * 60 * 60 * 1000, 30 * 24 * 60 * 60 * 1000];
      if (lifetimeMs !== null && lifetimeMs !== undefined &&
          (typeof lifetimeMs !== 'number' || !allowed.includes(lifetimeMs))) {
        send(response, 400, { error: 'la duración del enlace no está permitida' });
        return;
      }
      try {
        const share = createPageShare(store, owner.id, page,
          typeof lifetimeMs === 'number' ? Date.now() + lifetimeMs : null);
        const destination = new URL(`/share/${encodeURIComponent(share.id)}`,
          `${canonicalDomain.replace(/\/$/, '')}/`);
        destination.hash = new URLSearchParams({ secret: share.secret }).toString();
        send(response, 201, { ...share, url: destination.toString() });
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    const revokingPageShare = /^\/page-shares\/([^/]+)$/.exec(path);
    if (request.method === 'DELETE' && revokingPageShare !== null) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const changed = revokePageShare(store, decodeURIComponent(revokingPageShare[1] ?? ''));
      send(response, changed ? 200 : 409,
        changed ? { status: 'revoked' } : { error: 'el enlace ya no estaba activo' });
      return;
    }

    const publicationPage = path.startsWith('/publications/')
      ? decodeURIComponent(path.slice('/publications/'.length))
      : null;

    /** La configuración editorial del único sitio que esta instancia proyecta. */
    if (request.method === 'GET' && path === '/publication-site') {
      send(response, 200, publicationSiteView());
      return;
    }

    if (request.method === 'PUT' && path === '/publication-site') {
      const blocked = ownerOnly();
      if (blocked !== null) {
        send(response, 403, blocked);
        return;
      }
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: { title?: unknown; canonicalDomain?: unknown; entryPoint?: unknown;
          transparentBlockTraceability?: unknown };
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
        } catch {
          send(response, 400, { error: 'the body must be JSON' });
          return;
        }
        if (typeof body.title !== 'string' || typeof body.canonicalDomain !== 'string') {
          send(response, 400, { error: 'title and canonicalDomain must be strings' });
          return;
        }
        if (body.entryPoint !== null && typeof body.entryPoint !== 'string') {
          send(response, 400, { error: 'entryPoint must be a page id or null' });
          return;
        }
        if (body.transparentBlockTraceability !== undefined &&
            typeof body.transparentBlockTraceability !== 'boolean') {
          send(response, 400, { error: 'transparentBlockTraceability must be boolean' });
          return;
        }

        store.db.exec('SAVEPOINT configure_public_site');
        try {
          let site = publicSite();
          if (site === undefined) {
            site = graph.createSite({
              owner: owner.id,
              title: body.title,
              canonicalDomain: body.canonicalDomain,
              transparentBlockTraceability: body.transparentBlockTraceability ?? false,
            });
          } else {
            graph.configureSite({
              site: site.id,
              participant: owner.id,
              title: body.title,
              canonicalDomain: body.canonicalDomain,
              transparentBlockTraceability: body.transparentBlockTraceability ??
                site.transparentBlockTraceability,
            });
          }
          graph.setSiteEntryPoint({
            site: site.id,
            participant: owner.id,
            page: body.entryPoint as string | null,
          });
          saveSite(store, site);
          store.db.exec('RELEASE configure_public_site');
        } catch (error) {
          store.db.exec('ROLLBACK TO configure_public_site');
          store.db.exec('RELEASE configure_public_site');
          graph = loadGraph(store, 'mind');
          send(response, 422, { error: error instanceof Error ? error.message : String(error) });
          return;
        }
        try {
          rebuildPublicSite();
          send(response, 200, publicationSiteView());
        } catch (error) {
          send(response, 200, {
            ...publicationSiteView(),
            projectionError: error instanceof Error ? error.message : String(error),
          });
        }
      });
      return;
    }

    /** La puerta pública es un destino: al entrar, abre también la visibilidad. */
    if (request.method === 'POST' && publicationPage !== null) {
      const blocked = ownerOnly();
      if (blocked !== null) {
        send(response, 403, blocked);
        return;
      }
      if (publicSite() === undefined && options.publicSite === undefined) {
        send(response, 409, { error: 'configura primero el sitio en VERA:Publicación' });
        return;
      }
      const page = graph.page(publicationPage);
      if (page === undefined) {
        send(response, 404, { error: 'no such page' });
        return;
      }
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: { path?: unknown; entryPoint?: unknown } = {};
        try {
          if (chunks.length > 0) {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
          }
        } catch {
          send(response, 400, { error: 'the body must be JSON' });
          return;
        }
        if (body.path !== undefined && typeof body.path !== 'string') {
          send(response, 400, { error: 'path must be a string' });
          return;
        }
        if (body.entryPoint !== undefined && typeof body.entryPoint !== 'boolean') {
          send(response, 400, { error: 'entryPoint must be boolean' });
          return;
        }

        store.db.exec('SAVEPOINT publish_page');
        try {
          let site = publicSite();
          if (site === undefined) {
            site = graph.createSite({
              owner: owner.id,
              title: options.publicSite!.title,
              canonicalDomain: options.publicSite!.canonicalDomain,
            });
            saveSite(store, site);
          }
          if (page.visibility !== 'public') {
            const visibility = graph.submitOperation({
              originId: `publication:${randomUUID()}`,
              participant: owner.id,
              channel: 'typed_text',
              change: { kind: 'set_page_visibility', page: page.id, visibility: 'public' },
            });
            if (visibility.status === 'rejected') throw new Error(visibility.reason);
            if (visibility.status === 'applied') recordOperation(store, graph, visibility.operation);
          }
          const publication =
            graph.publicationsOf(site.id).find((candidate) => candidate.page === page.id) ??
            graph.publish({
              site: site.id,
              page: page.id,
              path: typeof body.path === 'string' && body.path.trim() !== ''
                ? body.path
                : suggestedPathFor(page.title),
              participant: owner.id,
            });
          savePublication(store, publication);
          if (site.entryPoint === null || body.entryPoint === true) {
            graph.setSiteEntryPoint({ site: site.id, page: page.id, participant: owner.id });
            saveSite(store, site);
          }
          store.db.exec('RELEASE publish_page');
        } catch (error) {
          store.db.exec('ROLLBACK TO publish_page');
          store.db.exec('RELEASE publish_page');
          graph = loadGraph(store, 'mind');
          send(response, 422, { error: error instanceof Error ? error.message : String(error) });
          return;
        }

        try {
          rebuildPublicSite();
          send(response, 201, publicationView(page.id));
        } catch (error) {
          // Publicar quedó persistido; la proyección anterior sigue intacta por
          // el reemplazo atómico y puede reconstruirse en el siguiente intento.
          console.error('la publicación se guardó, pero su proyección falló:', error);
          send(response, 201, {
            ...publicationView(page.id),
            projectionError: error instanceof Error ? error.message : String(error),
          });
        }
      });
      return;
    }

    /** Retirar borra la dirección del sitio, no la página del corpus. */
    if (request.method === 'DELETE' && publicationPage !== null) {
      const blocked = ownerOnly();
      if (blocked !== null) {
        send(response, 403, blocked);
        return;
      }
      const site = publicSite();
      const publication = site === undefined
        ? undefined
        : graph.publicationsOf(site.id).find((candidate) => candidate.page === publicationPage);
      if (site === undefined || publication === undefined) {
        send(response, 200, publicationView(publicationPage));
        return;
      }
      store.db.exec('SAVEPOINT withdraw_page');
      try {
        graph.unpublish({ site: site.id, path: publication.path, participant: owner.id });
        removePublication(store, site.id, publication.path);
        const page = graph.page(publication.page);
        if (page?.visibility === 'public' &&
            !graph.publications().some((candidate) => candidate.page === publication.page)) {
          const visibility = graph.submitOperation({
            originId: `publication:${randomUUID()}`,
            participant: owner.id,
            channel: 'typed_text',
            change: { kind: 'set_page_visibility', page: publication.page, visibility: 'private' },
          });
          if (visibility.status === 'rejected') throw new Error(visibility.reason);
          if (visibility.status === 'applied') recordOperation(store, graph, visibility.operation);
        }
        saveSite(store, site);
        store.db.exec('RELEASE withdraw_page');
      } catch (error) {
        store.db.exec('ROLLBACK TO withdraw_page');
        store.db.exec('RELEASE withdraw_page');
        graph = loadGraph(store, 'mind');
        send(response, 422, { error: error instanceof Error ? error.message : String(error) });
        return;
      }

      try {
        rebuildPublicSite();
        send(response, 200, publicationView(publicationPage));
      } catch (error) {
        console.error('el retiro se guardó, pero su proyección falló:', error);
        send(response, 200, {
          ...publicationView(publicationPage),
          projectionError: error instanceof Error ? error.message : String(error),
        });
      }
      return;
    }

    /** Crear el primer límite compartido, gobernado por una propiedad de página. */
    if (request.method === 'GET' && path === '/shared-spaces') {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const effectivePages = (space: ReturnType<typeof sharedSpaceBySlug> & object) => graph.pages()
        .filter((page) => pageBelongsToSharedSpace(graph, space, page.id)).map((page) => {
          const properties = graph.propertiesOf(page.id);
          const reasons = space.criteria.filter((criterion) => properties.some((property) =>
            propertyMatchesSharedSpaceCriterion(property, criterion)))
            .map((criterion) => `${criterion.key}:: ${criterion.value}`);
          if (space.manualPages.includes(page.id)) reasons.push('inclusión explícita');
          return { page: page.id, reasons };
        });
      send(response, 200, { spaces: sharedSpaces(store).map((space) =>
        administrationOf(store, space, effectivePages(space))) });
      return;
    }

    if (request.method === 'GET' && /^\/shared-spaces\/[^/]+\/federation-invitations$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const space = sharedSpaceBySlug(store, decodeURIComponent(path.split('/')[2] ?? ''));
      if (space === null) { send(response, 404, { error: 'la superficie no existe' }); return; }
      send(response, 200, { invitations: federationInvitations(store, space.id) });
      return;
    }

    if (request.method === 'GET' && path === '/federation/identity-links') {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      send(response, 200, { links: federationIdentityLinks(store) });
      return;
    }

    if (request.method === 'POST' && /^\/shared-spaces\/[^/]+\/federation-invitations$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const space = sharedSpaceBySlug(store, decodeURIComponent(path.split('/')[2] ?? ''));
      if (space === null) { send(response, 404, { error: 'la superficie no existe' }); return; }
      try {
        const body = await readSmallJson();
        const expiresAt = typeof body['expiresAt'] === 'number' ? body['expiresAt'] : undefined;
        const permissions = Array.isArray(body['permissions'])
          ? body['permissions'].filter((one): one is FederationPermission => one === 'read' || one === 'contribute')
          : ['read'] satisfies FederationPermission[];
        const pairwiseLink = typeof body['pairwiseLink'] === 'string' && body['pairwiseLink'] !== ''
          ? body['pairwiseLink'] : null;
        send(response, 201, issueFederationInvitation(
          store, space, who.participant, permissions, expiresAt, pairwiseLink,
        ));
      } catch (error) {
        send(response, 400, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'DELETE' && /^\/federation-invitations\/[^/]+$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const invitation = revokeFederationInvitation(store, decodeURIComponent(path.split('/')[2] ?? ''));
      send(response, invitation === null ? 409 : 200,
        invitation ?? { error: 'la invitación ya no estaba vigente' });
      return;
    }

    if (request.method === 'GET' && path === '/federation/subscriptions') {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      send(response, 200, { subscriptions: federationSubscriptions(store).map((subscription) => ({
        ...subscription,
        autoReconcileIntervalMs: federationAutoReconcileInterval,
        pages: replicaPages(store, subscription.id).length,
        convergence: federationConvergenceRounds(store, subscription.id)[0] ?? null,
        outbox: federationProposalOutbox(store, subscription.id).reduce((count, item) => ({
          ...count, [item.status]: count[item.status] + 1,
        }), { queued: 0, sent: 0, conflicted: 0 }),
      })) });
      return;
    }

    if (request.method === 'GET' && path === '/federation/pages') {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const pages = store.db.prepare(`SELECT p.subscription_id AS subscriptionId,
          p.source_page_id AS sourcePageId, p.title, p.visibility,
          s.source_name AS sourceName, s.source_instance AS sourceInstance,
          count(b.source_block_id) AS blockCount
        FROM federated_replica_pages p
        JOIN federation_subscriptions s ON s.id=p.subscription_id
        LEFT JOIN federated_replica_blocks b
          ON b.subscription_id=p.subscription_id AND b.source_page_id=p.source_page_id
        WHERE s.status='active'
        GROUP BY p.subscription_id,p.source_page_id,p.title,p.visibility,s.source_name,s.source_instance
        ORDER BY p.title COLLATE NOCASE, p.source_page_id`).all() as Array<{
          subscriptionId: string; sourcePageId: string; title: string;
          visibility: 'private' | 'public'; sourceName: string; sourceInstance: string; blockCount: number;
        }>;
      send(response, 200, { pages });
      return;
    }

    if (request.method === 'POST' && path === '/federation/subscriptions') {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      try {
        const body = await readSmallJson();
        const sourceOrigin = typeof body['sourceOrigin'] === 'string' ? body['sourceOrigin'] : '';
        const slug = typeof body['slug'] === 'string' ? body['slug'] : '';
        const secret = typeof body['secret'] === 'string' ? body['secret'] : '';
        if (sourceOrigin === '' || slug === '' || secret === '') throw new Error('origen, superficie e invitación son obligatorios');
        const subscription = await followFederatedSurface({ store, objectsRoot, sourceOrigin, slug, secret,
          localParticipant: graph.owner });
        send(response, 201, { subscription, pages: replicaPages(store, subscription.id) });
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'GET' && /^\/federation\/subscriptions\/[^/]+\/media\/[a-f0-9]{64}$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const parts = path.split('/');
      const id = decodeURIComponent(parts[3] ?? '');
      const hash = decodeURIComponent(parts[5] ?? '');
      const asset = replicaMedia(store, id).find((candidate) => candidate.hash === hash);
      const file = objectsRoot === null ? null : objectPath(objectsRoot, hash);
      if (asset === undefined || file === null || !existsSync(file)) {
        send(response, 404, { error: 'el medio no pertenece a esta suscripción' }); return;
      }
      response.writeHead(200, {
        'content-type': asset.mediaType,
        'content-length': asset.byteSize,
        'cache-control': 'private, max-age=31536000, immutable',
        'content-security-policy': "default-src 'none'; sandbox",
        'x-content-type-options': 'nosniff',
      });
      createReadStream(file).pipe(response);
      return;
    }

    if (request.method === 'GET' && /^\/federation\/subscriptions\/[^/]+$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const id = decodeURIComponent(path.split('/')[3] ?? '');
      const subscription = federationSubscription(store, id);
      if (subscription === null) { send(response, 404, { error: 'la suscripción no existe' }); return; }
      send(response, 200, {
        subscription,
        pages: replicaPages(store, id),
        media: replicaMedia(store, id).map((asset) => ({
          ...asset,
          url: `/federation/subscriptions/${encodeURIComponent(id)}/media/${encodeURIComponent(asset.hash)}`,
        })),
        retirements: replicaRetirements(store, id),
        convergence: federationConvergenceRounds(store, id),
        outbox: federationProposalOutbox(store, id),
      });
      return;
    }

    if (request.method === 'POST' && /^\/federation\/subscriptions\/[^/]+\/proposals$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const id = decodeURIComponent(path.split('/')[3] ?? '');
      try {
        const body = await readSmallJson();
        const originId = typeof body['originId'] === 'string' ? body['originId'].trim() : '';
        const block = typeof body['block'] === 'string' ? body['block'].trim() : '';
        const revision = typeof body['revision'] === 'string' ? body['revision'].trim() : '';
        const content = body['content'];
        const purpose = typeof body['purpose'] === 'string' ? body['purpose'].trim() : '';
        if (originId === '' || block === '' || revision === '' || typeof content !== 'string') {
          send(response, 400, { error: 'la propuesta necesita origen, bloque, revisión y contenido' }); return;
        }
        const contributor = graph.owner === null ? undefined : graph.participant(graph.owner);
        if (contributor === undefined) throw new Error('esta VERA no tiene una persona dueña que pueda firmar la propuesta');
        const queued = queueFederatedProposal({ store, subscription: id, originId, block, revision,
          content, purpose, contributor: { id: contributor.id, name: contributor.name, kind: contributor.kind } });
        const delivered = await deliverFederatedProposalOutbox({ store, item: queued.id });
        const page = replicaPages(store, id).find((one) => one.blocks.some((oneBlock) => oneBlock.id === block))?.id ?? '';
        if (delivered.status === 'sent') {
          send(response, 201, { status: queued.status === 'sent' ? 'duplicate' : 'awaiting_review',
            proposal: delivered.remoteProposal, page, outbox: delivered });
        } else if (delivered.status === 'conflicted') {
          send(response, 202, { status: 'conflicted', page, outbox: delivered });
        } else {
          send(response, 202, { status: 'queued', page, outbox: delivered });
        }
      } catch (error) {
        send(response, error instanceof Error && /atrás|revisión/.test(error.message) ? 409 : 400,
          { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'POST' && /^\/federation\/subscriptions\/[^/]+\/refresh$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const id = decodeURIComponent(path.split('/')[3] ?? '');
      try {
        const { subscription, outbox } = await reconcileFederatedSubscription(id);
        send(response, 200, { subscription, pages: replicaPages(store, id), outbox });
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error),
          subscription: federationSubscription(store, id) });
      }
      return;
    }

    if (request.method === 'POST' && /^\/federation\/subscriptions\/[^/]+\/source$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const id = decodeURIComponent(path.split('/')[3] ?? '');
      try {
        const body = await readSmallJson();
        const sourceOrigin = typeof body['sourceOrigin'] === 'string' ? body['sourceOrigin'].trim() : '';
        if (sourceOrigin === '') { send(response, 400, { error: 'la dirección de la fuente es obligatoria' }); return; }
        const subscription = await replaceFederatedSourceOrigin({ store, subscription: id, sourceOrigin });
        send(response, 200, { subscription });
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error),
          subscription: federationSubscription(store, id) });
      }
      return;
    }

    if (request.method === 'POST' && /^\/federation\/subscriptions\/[^/]+\/outbox\/[^/]+\/resolve$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const parts = path.split('/');
      const id = decodeURIComponent(parts[3] ?? '');
      const item = decodeURIComponent(parts[5] ?? '');
      try {
        const body = await readSmallJson();
        const decision = body['decision'];
        if (decision !== 'source' && decision !== 'local') {
          send(response, 400, { error: 'elige la fuente o la copia local' }); return;
        }
        const submittedContent = body['content'];
        if (decision === 'local' && typeof submittedContent !== 'string') {
          send(response, 400, { error: 'la copia local debe contener texto' }); return;
        }
        const content = typeof submittedContent === 'string' ? submittedContent : undefined;
        const resolved = resolveFederatedProposalConflict({
          store, subscription: id, item, decision,
          ...(typeof content === 'string' ? { content } : {}),
        });
        if (resolved === null) {
          send(response, 200, { status: 'adopted_source', outbox: null }); return;
        }
        const delivered = await deliverFederatedProposalOutbox({ store, item: resolved.id });
        send(response, delivered.status === 'sent' ? 200 : 202, {
          status: delivered.status === 'sent' ? 'awaiting_review' : delivered.status,
          outbox: delivered,
        });
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'POST' && /^\/federation\/subscriptions\/[^/]+\/stop$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const id = decodeURIComponent(path.split('/')[3] ?? '');
      const subscription = stopFederatedSurface(store, id);
      if (subscription === null) { send(response, 404, { error: 'la suscripción no existe' }); return; }
      send(response, 200, { subscription, pages: replicaPages(store, id) });
      return;
    }

    if (request.method === 'GET' && /^\/federation\/subscriptions\/[^/]+\/media\/[0-9a-f]{64}$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const parts = path.split('/'); const id = decodeURIComponent(parts[3] ?? ''); const hash = parts[5] ?? '';
      const asset = store.db.prepare(`SELECT media_type,byte_size FROM federated_replica_media
        WHERE subscription_id=? AND hash=?`).get(id, hash) as { media_type: string; byte_size: number } | undefined;
      if (asset === undefined || objectsRoot === null || !existsSync(objectPath(objectsRoot, hash))) {
        send(response, 404, { error: 'el medio no existe en esta réplica' }); return;
      }
      response.writeHead(200, { 'content-type': asset.media_type, 'content-length': asset.byte_size,
        'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
      createReadStream(objectPath(objectsRoot, hash)).pipe(response);
      return;
    }

    if (request.method === 'POST' && path === '/shared-spaces') {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: Record<string, unknown>;
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>; }
        catch { send(response, 400, { error: 'the body must be JSON' }); return; }
        const name = typeof body['name'] === 'string' ? body['name'].trim() : '';
        const slug = typeof body['slug'] === 'string' ? body['slug'].trim() : '';
        const key = typeof body['selectorKey'] === 'string' ? body['selectorKey'].trim() : '';
        const value = typeof body['selectorValue'] === 'string' ? body['selectorValue'].trim() : '';
        const audience = body['audience'] === 'anybody' ? 'anybody' : 'restricted';
        if (name === '' || (key === '') !== (value === '') || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
          send(response, 400, { error: 'el espacio necesita nombre, slug canónico y, si se inicia con criterio, propiedad y valor' }); return;
        }
        try { send(response, 201, createSharedSpace(store, graph.owner!, {
          name, slug, selectorKey: key, selectorValue: value, audience,
        })); }
        catch (error) { send(response, 409, { error: error instanceof Error ? error.message : String(error) }); }
      });
      return;
    }

    if (request.method === 'PATCH' && /^\/shared-spaces\/[^/]+$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const slugNow = decodeURIComponent(path.split('/')[2] ?? '');
      const space = sharedSpaceBySlug(store, slugNow);
      if (space === null) { send(response, 404, { error: 'el espacio no existe' }); return; }
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
          const name = String(body['name'] ?? '').trim();
          const slug = String(body['slug'] ?? '').trim();
          const criterionCombination = body['criterionCombination'] === 'all' ? 'all' : 'any';
          const audience = body['audience'] === 'anybody' ? 'anybody' : 'restricted';
          const entryPoint = body['entryPoint'] === null || body['entryPoint'] === undefined
            ? null : String(body['entryPoint']);
          if (name === '' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
            send(response, 400, { error: 'nombre y slug canónico son obligatorios' }); return;
          }
          if (entryPoint !== null && !pageBelongsToSharedSpace(graph, space, entryPoint)) {
            send(response, 400, { error: 'la portada debe pertenecer a la superficie compartida' }); return;
          }
          send(response, 200, updateSharedSpace(store, space, {
            name, slug, criterionCombination, audience, entryPoint,
          }));
        } catch (error) { send(response, 409, { error: error instanceof Error ? error.message : String(error) }); }
      });
      return;
    }

    if (request.method === 'POST' && /^\/shared-spaces\/[^/]+\/withdraw$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const space = sharedSpaceBySlug(store, decodeURIComponent(path.split('/')[2] ?? ''));
      if (space === null) { send(response, 404, { error: 'el espacio no existe' }); return; }
      send(response, 200, withdrawSharedSpace(store, space));
      return;
    }

    if (request.method === 'DELETE' && /^\/shared-spaces\/[^/]+$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const space = sharedSpaceBySlug(store, decodeURIComponent(path.split('/')[2] ?? ''));
      if (space === null) { send(response, 404, { error: 'el espacio no existe' }); return; }
      try {
        const changed = deleteSharedSpace(store, space);
        send(response, changed ? 200 : 404,
          changed ? { status: 'deleted' } : { error: 'el espacio no existe' });
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'POST' && /^\/shared-spaces\/[^/]+\/criteria$/.test(path)) {
      const blocked = ownerOnly(); if (blocked !== null) { send(response, 403, blocked); return; }
      const space = sharedSpaceBySlug(store, decodeURIComponent(path.split('/')[2] ?? ''));
      if (space === null) { send(response, 404, { error: 'el espacio no existe' }); return; }
      const chunks: Buffer[] = []; request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
          const key = String(body['key'] ?? '').trim(); const value = String(body['value'] ?? '').trim();
          if (key === '' || value === '') { send(response, 400, { error: 'propiedad y valor son obligatorios' }); return; }
          send(response, 201, addSharedSpaceCriterion(store, graph.owner!, space, key, value));
        } catch (error) { send(response, 409, { error: error instanceof Error ? error.message : String(error) }); }
      }); return;
    }

    if (request.method === 'DELETE' && /^\/shared-spaces\/[^/]+\/criteria\/[^/]+$/.test(path)) {
      const blocked = ownerOnly(); if (blocked !== null) { send(response, 403, blocked); return; }
      const parts = path.split('/'); const space = sharedSpaceBySlug(store, decodeURIComponent(parts[2] ?? ''));
      if (space === null) { send(response, 404, { error: 'el espacio no existe' }); return; }
      try {
        const changed = removeSharedSpaceCriterion(store, space, decodeURIComponent(parts[4] ?? ''));
        send(response, changed ? 200 : 404, changed ? { status: 'removed' } : { error: 'el criterio no estaba activo' });
      } catch (error) { send(response, 409, { error: error instanceof Error ? error.message : String(error) }); }
      return;
    }

    if (request.method === 'POST' && /^\/shared-spaces\/[^/]+\/pages$/.test(path)) {
      const blocked = ownerOnly(); if (blocked !== null) { send(response, 403, blocked); return; }
      const space = sharedSpaceBySlug(store, decodeURIComponent(path.split('/')[2] ?? ''));
      if (space === null) { send(response, 404, { error: 'el espacio no existe' }); return; }
      const chunks: Buffer[] = []; request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
          const page = String(body['page'] ?? '');
          if (graph.page(page) === undefined) { send(response, 404, { error: 'la página no existe' }); return; }
          send(response, 201, { id: includeManualPage(store, graph.owner!, space, page) });
        } catch (error) { send(response, 409, { error: error instanceof Error ? error.message : String(error) }); }
      }); return;
    }

    if (request.method === 'DELETE' && /^\/shared-spaces\/[^/]+\/pages\/[^/]+$/.test(path)) {
      const blocked = ownerOnly(); if (blocked !== null) { send(response, 403, blocked); return; }
      const parts = path.split('/'); const space = sharedSpaceBySlug(store, decodeURIComponent(parts[2] ?? ''));
      if (space === null) { send(response, 404, { error: 'el espacio no existe' }); return; }
      const changed = removeManualPage(store, space, decodeURIComponent(parts[4] ?? ''));
      send(response, changed ? 200 : 404, changed ? { status: 'removed' } : { error: 'la inclusión no estaba activa' });
      return;
    }

    if (request.method === 'DELETE' && /^\/shared-spaces\/[^/]+\/invitations\/[^/]+$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const parts = path.split('/');
      const space = sharedSpaceBySlug(store, decodeURIComponent(parts[2] ?? ''));
      if (space === null) { send(response, 404, { error: 'el espacio no existe' }); return; }
      const changed = revokeInvitation(store, space, decodeURIComponent(parts[4] ?? ''));
      send(response, changed ? 200 : 409, changed ? { status: 'revoked' } : { error: 'la invitación ya no estaba pendiente' });
      return;
    }

    if (request.method === 'DELETE' && /^\/shared-spaces\/[^/]+\/invitations\/[^/]+\/permanent$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const parts = path.split('/');
      const space = sharedSpaceBySlug(store, decodeURIComponent(parts[2] ?? ''));
      if (space === null) { send(response, 404, { error: 'el espacio no existe' }); return; }
      const changed = deleteInvitation(store, space, decodeURIComponent(parts[4] ?? ''));
      send(response, changed ? 200 : 404, changed ? { status: 'deleted' } : { error: 'la invitación no existe' });
      return;
    }

    if (request.method === 'DELETE' && /^\/shared-spaces\/[^/]+\/grants\/[^/]+$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const parts = path.split('/');
      const space = sharedSpaceBySlug(store, decodeURIComponent(parts[2] ?? ''));
      if (space === null) { send(response, 404, { error: 'el espacio no existe' }); return; }
      const changed = revokeGrant(store, space, decodeURIComponent(parts[4] ?? ''));
      send(response, changed ? 200 : 409, changed ? { status: 'revoked' } : { error: 'el acceso ya no estaba activo' });
      return;
    }

    if (request.method === 'PATCH' && /^\/shared-spaces\/[^/]+\/grants\/[^/]+$/.test(path)) {
      const blocked = ownerOnly(); if (blocked !== null) { send(response, 403, blocked); return; }
      const parts = path.split('/'); const space = sharedSpaceBySlug(store, decodeURIComponent(parts[2] ?? ''));
      if (space === null) { send(response, 404, { error: 'el espacio no existe' }); return; }
      const chunks: Buffer[] = []; request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
          const permissions = Array.isArray(body['permissions'])
            ? body['permissions'].filter((one): one is SharedPermission => ['read', 'contribute', 'edit'].includes(String(one))) : [];
          const changed = changeGrantPermissions(store, space, decodeURIComponent(parts[4] ?? ''), permissions);
          send(response, changed ? 200 : 404, changed ? { permissions } : { error: 'el acceso no estaba activo' });
        } catch (error) { send(response, 409, { error: error instanceof Error ? error.message : String(error) }); }
      }); return;
    }

    if (request.method === 'DELETE' && /^\/shared-spaces\/[^/]+\/participants\/[^/]+\/sessions$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const parts = path.split('/');
      const space = sharedSpaceBySlug(store, decodeURIComponent(parts[2] ?? ''));
      if (space === null) { send(response, 404, { error: 'el espacio no existe' }); return; }
      const count = revokeParticipantSessions(store, space, decodeURIComponent(parts[4] ?? ''));
      send(response, 200, { status: 'revoked', sessions: count });
      return;
    }

    if (request.method === 'POST' && path === '/operation-proposals') {
      const chunks: Buffer[] = []; request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
          const originId = typeof body['originId'] === 'string' ? body['originId'].trim() : '';
          const blockId = typeof body['block'] === 'string' ? body['block'].trim() : '';
          const revision = typeof body['revision'] === 'string' ? body['revision'].trim() : '';
          const purpose = typeof body['purpose'] === 'string' ? body['purpose'].trim() : '';
          const content = body['content'];
          if (originId === '' || blockId === '' || revision === '' || purpose === '' || typeof content !== 'string') {
            send(response, 400, { error: 'la propuesta necesita originId, block, revision, purpose y content' }); return;
          }
          const change: Change = { kind: 'edit_block', block: blockId, content };
          const who = authorise(store, graph, request.headers.authorization, humanSession, profile,
            undefined, 'edit_block');
          if ('error' in who) { send(response, who.status, { error: who.error }); return; }
          if (who.credential === null || graph.participant(who.participant)?.kind !== 'agent') {
            send(response, 403, { error: 'sólo una identidad agente autenticada puede dejar esta propuesta' }); return;
          }
          const block = graph.block(blockId);
          if (block === undefined) { send(response, 404, { error: 'el bloque ya no existe' }); return; }
          const fence = confinementOf(store, who.credential.id);
          if (fence !== null) {
            const refusal = fenceRefusal(store, fence, who.participant, change,
              (named) => graph.block(named)?.page ?? null);
            if (refusal !== null) { send(response, refusal.status, { error: refusal.error }); return; }
          }
          const current = latestBlockRevision(graph, blockId);
          if (current !== revision) {
            send(response, 409, {
              error: `conflicto de revisión: se leyó ${revision}, pero ${blockId} está en ${current ?? 'ninguna revisión'}`,
              current: { revision: current, content: block.content },
            }); return;
          }
          const made = createOperationReviewProposal(store, {
            proposedBy: who.participant,
            originId,
            channel: who.channel ?? 'agent_generation',
            page: block.page,
            block: blockId,
            change,
            targetRevision: revision,
            originalContent: block.content,
            purpose,
          });
          send(response, made.duplicate ? 200 : 201, {
            status: made.duplicate ? 'duplicate' : 'awaiting_review',
            proposal: made.proposal.id,
            page: block.page,
            block: blockId,
          });
        } catch (error) {
          send(response, 409, { error: error instanceof Error ? error.message : String(error) });
        }
      }); return;
    }

    if (request.method === 'GET' && path === '/operation-proposals') {
      const blocked = ownerOnly(); if (blocked !== null) { send(response, 403, blocked); return; }
      send(response, 200, operationReviewProposals(store));
      return;
    }

    if (request.method === 'POST' && /^\/operation-proposals\/[^/]+\/(accept|reject|revert)$/.test(path)) {
      const blocked = ownerOnly(); if (blocked !== null) { send(response, 403, blocked); return; }
      const parts = path.split('/');
      const proposal = operationReviewProposal(store, decodeURIComponent(parts[2] ?? ''));
      if (proposal === null) { send(response, 404, { error: 'la propuesta no existe' }); return; }
      if (parts[3] === 'reject') {
        if (proposal.status === 'rejected') {
          send(response, 200, { status: 'rejected', duplicate: true }); return;
        }
        if (proposal.status !== 'awaiting_review') {
          send(response, 409, { error: 'la propuesta ya no está pendiente' }); return;
        }
        const changed = decideOperationReviewProposal(store, {
          id: proposal.id, reviewer: graph.owner!, status: 'rejected',
        });
        send(response, changed ? 200 : 409, changed ? { status: 'rejected' } : { error: 'la propuesta ya no está pendiente' });
        return;
      }
      const acceptedOperation = graph.operations().find(
        (one) => one.originId === `proposal:${proposal.id}` && one.subjectId === proposal.block,
      );
      if (parts[3] === 'revert') {
        if (proposal.status !== 'accepted' || acceptedOperation === undefined) {
          send(response, 409, { error: 'sólo una propuesta aceptada puede revertirse' }); return;
        }
        const reverted = graph.operations().find(
          (one) => one.originId === `proposal-revert:${proposal.id}` && one.subjectId === proposal.block,
        );
        if (reverted !== undefined) {
          send(response, 200, { status: 'reverted', duplicate: true, operation: reverted.sequence }); return;
        }
        const currentRevision = latestBlockRevision(graph, proposal.block);
        if (currentRevision !== acceptedOperation.id) {
          send(response, 409, {
            status: 'conflicted',
            error: 'el bloque cambió después de aceptar la propuesta; revertirlo sobrescribiría otro trabajo',
            current: { revision: currentRevision, content: graph.block(proposal.block)?.content ?? null },
          }); return;
        }
        const revertedOutcome = graph.submitOperation({
          originId: `proposal-revert:${proposal.id}`,
          participant: graph.owner!,
          channel: 'typed_text',
          change: { kind: 'edit_block', block: proposal.block, content: proposal.originalContent },
        });
        if (revertedOutcome.status === 'rejected') {
          send(response, 422, { error: revertedOutcome.reason }); return;
        }
        try {
          if (revertedOutcome.status === 'applied') recordOperation(store, graph, revertedOutcome.operation);
        } catch (error) {
          graph = loadGraph(store, 'mind');
          send(response, 500, {
            error: 'no se pudo revertir la propuesta',
            detail: error instanceof Error ? error.message : String(error),
          }); return;
        }
        send(response, 200, {
          status: 'reverted',
          duplicate: revertedOutcome.status === 'duplicate',
          operation: revertedOutcome.operation.sequence,
        });
        return;
      }
      if (proposal.status === 'accepted' && acceptedOperation !== undefined) {
        send(response, 200, {
          status: 'accepted', duplicate: true, operation: acceptedOperation.sequence,
        }); return;
      }
      if (proposal.status !== 'awaiting_review') {
        send(response, 409, { error: 'la propuesta ya no está pendiente' }); return;
      }
      const current = latestBlockRevision(graph, proposal.block);
      if (current !== proposal.targetRevision) {
        decideOperationReviewProposal(store, {
          id: proposal.id, reviewer: graph.owner!, status: 'conflicted',
        });
        send(response, 409, {
          status: 'conflicted',
          error: 'el bloque cambió después de la propuesta; hay que leerlo y proponer de nuevo',
          current: { revision: current, content: graph.block(proposal.block)?.content ?? null },
        });
        return;
      }
      const outcome = graph.submitOperation({
        originId: `proposal:${proposal.id}`,
        participant: proposal.proposedBy,
        channel: proposal.channel,
        change: proposal.change,
      });
      if (outcome.status === 'rejected') { send(response, 422, { error: outcome.reason }); return; }
      store.db.exec('BEGIN');
      try {
        if (outcome.status === 'applied') recordOperation(store, graph, outcome.operation);
        const decided = decideOperationReviewProposal(store, {
          id: proposal.id, reviewer: graph.owner!, status: 'accepted',
        });
        if (!decided) throw new Error('la propuesta dejó de estar pendiente');
        store.db.exec('COMMIT');
      } catch (error) {
        store.db.exec('ROLLBACK'); graph = loadGraph(store, 'mind');
        send(response, 500, { error: 'no se pudo aceptar la propuesta', detail: error instanceof Error ? error.message : String(error) });
        return;
      }
      send(response, 200, { status: 'accepted', operation: outcome.status === 'applied' ? outcome.operation.sequence : null });
      return;
    }

    if (request.method === 'POST' && path === '/shared-proposals') {
      if (publicScopedSpace === null || scopedParticipant === null || !canContributeScopedSpace) {
        send(response, 403, { error: 'esta identidad no puede proponer cambios aquí' }); return;
      }
      const chunks: Buffer[] = []; request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
          const originId = String(body['originId'] ?? '').trim();
          const channel = body['channel'] === 'drawn' || body['channel'] === 'walked' ? body['channel'] : 'typed_text';
          const change = body['change'] as Change | undefined;
          if (originId === '' || change === undefined) {
            send(response, 400, { error: 'la propuesta necesita originId y change' }); return;
          }
          const page = pageTouchedBy(change, null, (block) => graph.block(block)?.page);
          if (page === null || !pageBelongsToSharedSpace(graph, publicScopedSpace, page)) {
            send(response, 403, { error: 'la propuesta debe actuar sobre una página de este espacio' }); return;
          }
          const proposal = createSharedProposal(store, publicScopedSpace, scopedParticipant, page, originId, channel, change);
          send(response, 201, { status: 'awaiting_review', proposal: proposal.id, page });
        } catch (error) { send(response, 400, { error: error instanceof Error ? error.message : String(error) }); }
      }); return;
    }

    if (request.method === 'POST' && /^\/shared-spaces\/[^/]+\/proposals\/[^/]+\/(accept|reject)$/.test(path)) {
      const blocked = ownerOnly(); if (blocked !== null) { send(response, 403, blocked); return; }
      const parts = path.split('/'); const space = sharedSpaceBySlug(store, decodeURIComponent(parts[2] ?? ''));
      if (space === null) { send(response, 404, { error: 'el espacio no existe' }); return; }
      const proposal = sharedProposal(store, space, decodeURIComponent(parts[4] ?? ''));
      if (proposal === null || proposal.status !== 'awaiting_review') {
        send(response, 409, { error: 'la propuesta ya no está pendiente' }); return;
      }
      const decision = parts[5] === 'accept' ? 'accepted' : 'rejected';
      if (decision === 'accepted') {
        if (proposal.targetRevision !== null) {
          const block = 'block' in (proposal.change as object)
            ? String((proposal.change as { block?: unknown }).block ?? '') : '';
          const current = block === '' ? null : latestBlockRevision(graph, block);
          if (current !== proposal.targetRevision) {
            send(response, 409, { error: 'el bloque cambió después de recibir la propuesta; hay que actualizar la réplica y proponer de nuevo',
              current: { revision: current, content: block === '' ? null : graph.block(block)?.content ?? null } });
            return;
          }
        }
        const author = canonicalParticipant(store, proposal.author) as ParticipantId;
        const outcome = graph.submitOperation({ originId: `proposal:${proposal.id}`,
          participant: author, channel: proposal.channel, change: proposal.change as Change });
        if (outcome.status === 'rejected') {
          const reason = outcome.reason === 'no active membership in this graph'
            ? 'la persona autora ya no participa activamente en esta VERA'
            : outcome.reason;
          send(response, 422, { error: reason }); return;
        }
        if (outcome.status === 'applied') {
          const failure = persist(outcome.operation);
          if (failure !== null) { send(response, 500, { error: 'no se pudo persistir la operación', detail: failure }); return; }
        }
      }
      const changed = decideSharedProposal(store, space, proposal.id, graph.owner!, decision);
      send(response, changed ? 200 : 409, changed ? { status: decision } : { error: 'la propuesta ya no está pendiente' });
      return;
    }

    if (request.method === 'GET' && /^\/shared-spaces\/[^/]+\/pages$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const slug = decodeURIComponent(path.split('/')[2] ?? '');
      const space = sharedSpaceBySlug(store, slug);
      if (space === null) { send(response, 404, { error: 'el espacio no existe' }); return; }
      const pages = graph.pages().filter((page) => pageBelongsToSharedSpace(graph, space, page.id));
      send(response, 200, { space, pages: pages.map((page) => ({ id: page.id, title: page.title })) });
      return;
    }

    if (request.method === 'POST' && /^\/shared-spaces\/[^/]+\/invitations$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const slug = decodeURIComponent(path.split('/')[2] ?? '');
      const space = sharedSpaceBySlug(store, slug);
      if (space === null) { send(response, 404, { error: 'el espacio no existe' }); return; }
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: Record<string, unknown>;
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>; }
        catch { send(response, 400, { error: 'the body must be JSON' }); return; }
        const permissions = Array.isArray(body['permissions'])
          ? body['permissions'].filter((one): one is SharedPermission => ['read', 'contribute', 'edit'].includes(String(one))) : [];
        try {
          const participant = typeof body['participant'] === 'string' ? body['participant'] : '';
          const proofMode: InvitationProofMode = body['proofMode'] === 'identified' ? 'identified' : 'bearer';
          const invitation = inviteToSpace(store, graph.owner!, space, participant, permissions,
            typeof body['intendedContact'] === 'string' ? body['intendedContact'] : undefined,
            typeof body['lifetimeMs'] === 'number' ? body['lifetimeMs'] : DEFAULT_INVITATION_LIFETIME,
            proofMode);
          const invitationPath = `/invite/${encodeURIComponent(invitation.id)}?secret=${encodeURIComponent(invitation.secret)}`;
          const canonicalDomain = publicSite()?.canonicalDomain ?? options.publicSite?.canonicalDomain;
          const invitationUrl = canonicalDomain === undefined
            ? invitationPath
            : new URL(invitationPath, `${canonicalDomain.replace(/\/$/, '')}/`).toString();
          send(response, 201, { ...invitation, space: space.name, url: invitationUrl });
        } catch (error) { send(response, 400, { error: error instanceof Error ? error.message : String(error) }); }
      });
      return;
    }

    /** Un enlace privado es una invitación identificada a un espacio restringido
     * de una sola página. La URL porta localización, no identidad: el canje exige
     * la passkey ya registrada de la persona nombrada. */
    if (request.method === 'POST' && /^\/pages\/[^/]+\/private-invitations$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const page = decodeURIComponent(path.split('/')[2] ?? '');
      if (graph.page(page) === undefined) { send(response, 404, { error: 'la página no existe' }); return; }
      try {
        const body = await readSmallJson();
        const participant = typeof body['participant'] === 'string' ? body['participant'] : '';
        const lifetime = typeof body['lifetimeMs'] === 'number'
          ? body['lifetimeMs'] : DEFAULT_INVITATION_LIFETIME;
        const identified = store.db.prepare(`SELECT 1 FROM participants p
          JOIN memberships m ON m.participant_id=p.id AND m.graph_id=? AND m.status='active'
          JOIN human_authenticators a ON a.participant_id=p.id AND a.status='active'
          LEFT JOIN participant_reconciliations r ON r.duplicate_id=p.id
          WHERE p.id=? AND p.kind='human' AND p.status='active' AND r.duplicate_id IS NULL LIMIT 1`)
          .get(store.graphId, participant);
        if (identified === undefined) {
          send(response, 400, { error: 'elige una persona activa que ya tenga una passkey' }); return;
        }
        const suffix = createHash('sha256').update(`${store.graphId}\0${page}`).digest('hex').slice(0, 20);
        const slug = `privada-${suffix}`;
        let space = sharedSpaceBySlug(store, slug);
        if (space === null) {
          space = createSharedSpace(store, graph.owner!, {
            name: 'Página privada', slug, audience: 'restricted',
          });
          includeManualPage(store, graph.owner!, space, page);
          space = updateSharedSpace(store, { ...space, manualPages: [page] }, {
            name: 'Página privada', slug, criterionCombination: 'any',
            audience: 'restricted', entryPoint: page,
          });
        } else if (space.entryPoint !== page || !space.manualPages.includes(page)) {
          send(response, 409, { error: 'el límite privado de esta página no es coherente' }); return;
        }
        const invitation = inviteToSpace(store, graph.owner!, space, participant, ['read'],
          typeof body['intendedContact'] === 'string' ? body['intendedContact'] : undefined,
          lifetime, 'identified');
        const invitationPath = `/invite/${encodeURIComponent(invitation.id)}?secret=${encodeURIComponent(invitation.secret)}`;
        const canonicalDomain = publicSite()?.canonicalDomain ?? options.publicSite?.canonicalDomain;
        const invitationUrl = canonicalDomain === undefined
          ? invitationPath : new URL(invitationPath, `${canonicalDomain.replace(/\/$/, '')}/`).toString();
        send(response, 201, { ...invitation, url: invitationUrl, participant, page });
      } catch (error) {
        send(response, 400, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    const ceremony = () => ceremonyFor(request.headers.host ?? 'localhost',
      typeof request.headers['x-forwarded-proto'] === 'string' ? request.headers['x-forwarded-proto'] : undefined);
    const setHumanSession = (secret: string, expiresAt: number): void => {
      const secure = ceremony().origin.startsWith('https:') ? '; Secure' : '';
      response.setHeader('set-cookie', `vera_session=${encodeURIComponent(secret)}; Path=/; HttpOnly; SameSite=Strict${secure}; Expires=${new Date(expiresAt).toUTCString()}`);
    };

    if (request.method === 'GET' && path === '/instance-profile') {
      send(response, 200, {
        profile,
        libraryName: instanceLibraryName(store),
        identityPolicy: identityPolicy(store),
        dataLocation: 'managed',
        participant: who.participant,
        roles: profile === 'collective' ? collectiveRoles(store, who.participant) : ['owner'],
      });
      return;
    }

    if (request.method === 'GET' && path === '/human-identity') {
      try {
        const sessionSecret = cookie('vera_session');
        const sessionParticipant = participantForSession(store, sessionSecret);
        send(response, 200, {
          ...humanIdentityProfile(store, who.participant, authenticatorForSession(store, sessionSecret),
            sessionIdForSecret(store, sessionSecret)),
          access: { mode: sessionParticipant === who.participant ? 'human-session' : 'local-owner' },
          contactVerification: { available: options.contactVerification !== undefined },
        });
      } catch (error) {
        send(response, 403, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'POST' && path === '/human-auth/local-enrollment') {
      const remote = request.socket.remoteAddress ?? '';
      const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
      if (!loopback || profile !== 'personal' || who.participant !== owner.id) {
        send(response, 403, { error: 'esta matrícula inicial sólo se crea desde la Vera personal local' });
        return;
      }
      if (participantForSession(store, cookie('vera_session')) !== null) {
        send(response, 409, { error: 'ya existe una sesión humana activa; usa Agregar dispositivo' });
        return;
      }
      send(response, 201, beginDeviceEnrollment(store, owner.id));
      return;
    }

    if (request.method === 'PATCH' && /^\/human-identity\/devices\/[^/]+$/.test(path)) {
      const participant = participantForSession(store, cookie('vera_session'));
      if (participant === null) { send(response, 401, { error: 'hace falta una sesión humana activa' }); return; }
      try {
        const credential = decodeURIComponent(path.slice('/human-identity/devices/'.length));
        const body = await readSmallJson();
        if (!renameRegisteredDevice(store, participant, credential, body['label'])) {
          send(response, 404, { error: 'el dispositivo no existe en este perfil' }); return;
        }
        send(response, 200, { status: 'renamed' });
      } catch (error) {
        send(response, 400, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'DELETE' && /^\/human-identity\/devices\/[^/]+$/.test(path)) {
      const participant = participantForSession(store, cookie('vera_session'));
      if (participant === null) { send(response, 401, { error: 'hace falta una sesión humana activa' }); return; }
      try {
        const credential = decodeURIComponent(path.slice('/human-identity/devices/'.length));
        send(response, 200, revokeRegisteredDevice(store, participant, credential));
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'DELETE' && /^\/human-identity\/sessions\/[^/]+$/.test(path)) {
      const sessionSecret = cookie('vera_session');
      const participant = participantForSession(store, sessionSecret);
      if (participant === null) { send(response, 401, { error: 'hace falta una sesión humana activa' }); return; }
      const currentSession = sessionIdForSecret(store, sessionSecret);
      const session = decodeURIComponent(path.slice('/human-identity/sessions/'.length));
      if (!revokeHumanSession(store, participant, session)) {
        send(response, 404, { error: 'la sesión no existe en este perfil o ya terminó' }); return;
      }
      const current = currentSession === session;
      if (current) response.setHeader('set-cookie', 'vera_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
      send(response, 200, { status: 'revoked', current });
      return;
    }

    if (request.method === 'POST' && /^\/human-identity\/portable-intents\/[^/]+\/approve$/.test(path)) {
      const sessionSecret = cookie('vera_session');
      const participant = participantForSession(store, sessionSecret);
      const authenticator = authenticatorForSession(store, sessionSecret);
      if (participant === null || authenticator === null) {
        send(response, 401, { error: 'hace falta una sesión humana ligada a un dispositivo activo' });
        return;
      }
      try {
        const intent = decodeURIComponent(path
          .slice('/human-identity/portable-intents/'.length, -'/approve'.length));
        send(response, 200, { identity: approvePortableIdentityIntent(
          store, participant, intent, authenticator,
        ) });
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'POST' && path === '/human-identity/contacts') {
      try {
        const body = await readSmallJson();
        const value = typeof body['value'] === 'string' ? body['value'] : '';
        const contact = addHumanContactPoint(store, who.participant, value, body['purposes']);
        send(response, 201, { contact });
      } catch (error) {
        send(response, 400, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'POST' && /^\/human-identity\/contacts\/[^/]+\/verification$/.test(path)) {
      const participant = participantForSession(store, cookie('vera_session'));
      if (participant === null) { send(response, 401, { error: 'hace falta una sesión humana activa' }); return; }
      if (options.contactVerification === undefined) {
        send(response, 503, { error: 'esta Vera todavía no tiene entrega de verificación configurada' }); return;
      }
      const contact = decodeURIComponent(path.slice('/human-identity/contacts/'.length, -'/verification'.length));
      let verification: ReturnType<typeof beginHumanContactVerification>;
      try {
        verification = beginHumanContactVerification(store, participant, contact);
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
        return;
      }
      try {
        await options.contactVerification.deliver({
          contact: verification.contact,
          value: verification.value,
          code: verification.code,
          expiresAt: verification.expiresAt,
        });
      } catch (error) {
        cancelHumanContactVerification(store, verification.id);
        send(response, 502, { error: error instanceof Error ? error.message : String(error) });
        return;
      }
      send(response, 202, { expiresAt: verification.expiresAt });
      return;
    }

    if (request.method === 'POST' && /^\/human-identity\/contacts\/[^/]+\/verify$/.test(path)) {
      const participant = participantForSession(store, cookie('vera_session'));
      if (participant === null) { send(response, 401, { error: 'hace falta una sesión humana activa' }); return; }
      const contact = decodeURIComponent(path.slice('/human-identity/contacts/'.length, -'/verify'.length));
      try {
        const body = await readSmallJson();
        const code = typeof body['code'] === 'string' ? body['code'].trim() : '';
        send(response, 200, { contact: verifyHumanContactPoint(store, participant, contact, code) });
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'DELETE' && /^\/human-identity\/contacts\/[^/]+$/.test(path)) {
      const contact = decodeURIComponent(path.slice('/human-identity/contacts/'.length));
      if (!revokeHumanContactPoint(store, who.participant, contact)) {
        send(response, 404, { error: 'el contacto no existe en este perfil' });
        return;
      }
      send(response, 200, { status: 'revoked' });
      return;
    }

    if (request.method === 'PATCH' && path === '/instance-profile') {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      try {
        const body = await readSmallJson();
        const libraryName = renameInstanceLibrary(store,
          typeof body['libraryName'] === 'string' ? body['libraryName'] : '');
        send(response, 200, { profile, libraryName, dataLocation: 'managed' });
      } catch (error) {
        send(response, 400, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'PUT' && path === '/instance-profile/identity-policy') {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      try {
        const body = await readSmallJson();
        send(response, 200, { identityPolicy: updateIdentityPolicy(store, body) });
      } catch (error) {
        send(response, 400, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'GET' && path === '/collective-governance') {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      send(response, 200, collectiveGovernanceView(store, who.participant));
      return;
    }

    if (request.method === 'GET' && path === '/participants') {
      const administrator = ownerOnly() === null;
      if (!administrator && !isCollectivePerson()) {
        send(response, 403, { error: 'se necesita una participación humana activa' }); return;
      }
      send(response, 200, {
        profile,
        self: who.participant,
        canAdministerPeople: administrator,
        canDeclareAgents: canDeclareOwnAgent(),
        participants: participantSummaries(store).map((participant) => ({
          ...participant,
          canManage: participant.kind === 'agent' ? canGovernAgent(participant.id) : administrator,
        })),
      });
      return;
    }

    if (request.method === 'POST' && path === '/participants') {
      try {
        const body = await readSmallJson();
        const name = typeof body['name'] === 'string' ? body['name'] : '';
        const kind = body['kind'] === 'agent' ? 'agent' : 'human';
        if (kind === 'human') {
          const blocked = ownerOnly();
          if (blocked !== null) { send(response, 403, blocked); return; }
        } else if (!canDeclareOwnAgent()) {
          send(response, 403, { error: 'sólo una persona activa puede declarar sus agentes' }); return;
        }
        const requestedPrincipal = typeof body['principal'] === 'string' ? body['principal'] : who.participant;
        if (kind === 'agent' && profile === 'collective' && requestedPrincipal !== who.participant) {
          send(response, 403, { error: 'cada persona declara únicamente sus propios agentes' }); return;
        }
        if (kind === 'agent' && profile === 'personal' && requestedPrincipal !== owner.id) {
          send(response, 403, { error: 'en una Vera personal todos los agentes permanecen bajo la persona dueña' }); return;
        }
        const participant = declareParticipant(store, name, kind);
        if (kind === 'agent') {
          const principal = profile === 'collective' ? who.participant : owner.id;
          establishAgentPrincipal(store, participant.id, principal, who.participant);
        }
        graph.addParticipant({ id: participant.id, name: participant.name, kind: participant.kind });
        graph.admit(participant.id);
        const summary = participantSummaries(store).find((one) => one.id === participant.id) ?? participant;
        send(response, 201, {
          participant: { ...summary, canManage: kind === 'agent' ? canGovernAgent(participant.id) : ownerOnly() === null },
        });
      } catch (error) {
        send(response, 400, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'GET' && path === '/agent-administration') {
      if (profile === 'personal') {
        const blocked = ownerOnly();
        if (blocked !== null) { send(response, 403, blocked); return; }
      } else if (!isCollectivePerson()) {
        send(response, 403, { error: 'se necesita una participación humana activa' }); return;
      }
      send(response, 200, { agents: agentAdministration(store, graph,
        profile === 'collective' ? who.participant : undefined) });
      return;
    }

    if (request.method === 'POST' && /^\/agents\/[^/]+\/principal$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      try {
        const agent = decodeURIComponent(path.split('/')[2] ?? '');
        const body = await readSmallJson();
        const human = typeof body['human'] === 'string' ? body['human'] : '';
        establishAgentPrincipal(store, agent, human, who.participant);
        send(response, 200, { agent, human });
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'PUT' && /^\/agents\/[^/]+\/constitution$/.test(path)) {
      try {
        const agent = decodeURIComponent(path.split('/')[2] ?? '');
        const body = await readSmallJson();
        const raw = Array.isArray(body['sources']) ? body['sources'] : [];
        const roles = new Set<ConstitutionRole>(['identity', 'purpose', 'practice', 'memory', 'governance']);
        const sources = raw.map((one) => {
          const said = one as Record<string, unknown>;
          const page = typeof said['page'] === 'string' ? said['page'] : '';
          const role = typeof said['role'] === 'string' && roles.has(said['role'] as ConstitutionRole)
            ? said['role'] as ConstitutionRole : 'practice';
          return { page, role };
        });
        chooseConstitutionSources(store, graph, who.participant, agent, sources);
        send(response, 200, { agent, sources });
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'POST' && /^\/agents\/[^/]+\/manifests$/.test(path)) {
      try {
        const agent = decodeURIComponent(path.split('/')[2] ?? '');
        send(response, 201, { manifest: buildManifest(store, graph, who.participant, agent) });
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'POST' && /^\/agents\/[^/]+\/manifests\/[^/]+\/activate$/.test(path)) {
      try {
        const parts = path.split('/');
        const agent = decodeURIComponent(parts[2] ?? '');
        const manifest = decodeURIComponent(parts[4] ?? '');
        const activated = activateManifest(store, who.participant, agent, manifest);
        if (activeOwnerLibrarian(store)?.agent === agent) refreshEmbeddedRuntime();
        send(response, 200, { manifest: activated });
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'PATCH' && /^\/participants\/[^/]+$/.test(path)) {
      try {
        const participantId = decodeURIComponent(path.split('/')[2] ?? '');
        const kind = graph.participant(participantId)?.kind;
        const blocked = kind === 'agent' ? (canGovernAgent(participantId) ? null : { error: 'sólo su principal humano gobierna este agente' }) : ownerOnly();
        if (blocked !== null) { send(response, 403, blocked); return; }
        const body = await readSmallJson();
        if (typeof body['name'] !== 'string') throw new Error('el nuevo nombre es obligatorio');
        const participant = renameParticipant(store, who.participant, participantId, body['name']);
        graph.renameParticipant(participant.id, participant.name);
        if (participant.kind === 'agent') {
          reissueActiveManifestIdentity(store, who.participant, participant.id);
          if (activeOwnerLibrarian(store)?.agent === participant.id) refreshEmbeddedRuntime();
        } else {
          const governed = store.db.prepare(`SELECT agent_id FROM agent_principals
            WHERE human_id=? AND status='active'`).all(participant.id) as Array<{ agent_id: string }>;
          for (const { agent_id: agent } of governed) reissueActiveManifestIdentity(store, participant.id, agent);
          if (governed.some(({ agent_id: agent }) => activeOwnerLibrarian(store)?.agent === agent)) {
            refreshEmbeddedRuntime();
          }
        }
        const summary = participantSummaries(store).find((one) => one.id === participant.id) ?? participant;
        send(response, 200, {
          participant: { ...summary, canManage: participant.kind === 'agent' ? canGovernAgent(participant.id) : ownerOnly() === null },
        });
      } catch (error) {
        send(response, 400, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'POST' && /^\/participants\/[^/]+\/suspend$/.test(path)) {
      try {
        const participantId = decodeURIComponent(path.split('/')[2] ?? '');
        const kind = graph.participant(participantId)?.kind;
        const blocked = kind === 'agent' ? (canGovernAgent(participantId) ? null : { error: 'sólo su principal humano gobierna este agente' }) : ownerOnly();
        if (blocked !== null) { send(response, 403, blocked); return; }
        const participant = suspendParticipant(store, who.participant, participantId);
        graph.suspend(participant.id);
        const summary = participantSummaries(store).find((one) => one.id === participant.id) ?? participant;
        send(response, 200, {
          participant: { ...summary, canManage: participant.kind === 'agent' ? canGovernAgent(participant.id) : ownerOnly() === null },
        });
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'POST' && /^\/participants\/[^/]+\/replace-access$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      try {
        const participantId = decodeURIComponent(path.split('/')[2] ?? '');
        const participant = graph.participant(canonicalParticipant(store, participantId));
        if (participant?.kind !== 'human') {
          send(response, 409, { error: 'sólo una persona humana puede renovar su acceso' }); return;
        }
        if (participant.id === who.participant) {
          send(response, 409, { error: 'esta acción recupera el acceso de otra persona; tu sesión añade dispositivos desde el QR propio' }); return;
        }
        const made = replaceHumanAccess(store, participantId, who.participant);
        const destination = new URL(`/enroll-device/${encodeURIComponent(made.enrollment)}`, ceremony().origin);
        destination.searchParams.set('returnTo', '/');
        destination.hash = new URLSearchParams({ secret: made.secret }).toString();
        const summary = participantSummaries(store).find((one) => one.id === participant.id);
        if (summary === undefined) throw new Error('no se pudo releer la identidad renovada');
        send(response, 201, {
          url: destination.toString(), expiresAt: made.expiresAt,
          revokedAuthenticators: made.revokedAuthenticators, revokedSessions: made.revokedSessions,
          participant: { ...summary, canManage: true },
        });
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'POST' && /^\/participants\/[^/]+\/reconcile$/.test(path)) {
      try {
        const duplicate = decodeURIComponent(path.split('/')[2] ?? '');
        const body = await readSmallJson();
        const canonical = typeof body['canonical'] === 'string' ? body['canonical'] : '';
        const kind = graph.participant(duplicate)?.kind;
        const blocked = kind === 'agent'
          ? (canGovernAgent(duplicate) && canGovernAgent(canonical)
              ? null : { error: 'sólo el principal común reconcilia sus agentes' })
          : ownerOnly();
        if (blocked !== null) { send(response, 403, blocked); return; }
        const reason = typeof body['reason'] === 'string' ? body['reason'] : '';
        const source = canonicalParticipant(store, duplicate);
        reconcileParticipants(store, who.participant, source, canonical, reason);
        graph.suspend(source);
        send(response, 200, { canonical: canonicalParticipant(store, canonical), duplicate: source });
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'DELETE' && /^\/participants\/[^/]+$/.test(path)) {
      try {
        const participantId = decodeURIComponent(path.split('/')[2] ?? '');
        const kind = graph.participant(participantId)?.kind;
        const blocked = kind === 'agent' ? (canGovernAgent(participantId) ? null : { error: 'sólo su principal humano gobierna este agente' }) : ownerOnly();
        if (blocked !== null) { send(response, 403, blocked); return; }
        const canonical = canonicalParticipant(store, participantId);
        eraseEmptyParticipant(store, who.participant, canonical);
        graph.forgetParticipant(canonical);
        send(response, 200, { erased: canonical });
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'POST' && path === '/collective-invitations') {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const chunks: Buffer[] = []; request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
          const role = String(body['role'] ?? '') as InvitableCollectiveRole;
          if (!['administrator', 'editor', 'reader'].includes(role)) {
            send(response, 400, { error: 'el rol de la invitación no es válido' }); return;
          }
          const participant = typeof body['participant'] === 'string' ? body['participant'] : '';
          const invitation = inviteToCollective(store, who.participant, participant, role,
            typeof body['intendedContact'] === 'string' ? body['intendedContact'] : undefined);
          const invitationPath = `/collective-invite/${encodeURIComponent(invitation.id)}?secret=${encodeURIComponent(invitation.secret)}`;
          const canonicalDomain = publicSite()?.canonicalDomain ?? options.publicSite?.canonicalDomain;
          const url = canonicalDomain === undefined ? invitationPath
            : new URL(invitationPath, `${canonicalDomain.replace(/\/$/, '')}/`).toString();
          send(response, 201, { ...invitation, role, url });
        } catch (error) {
          send(response, 400, { error: error instanceof Error ? error.message : String(error) });
        }
      });
      return;
    }

    if (request.method === 'DELETE' && /^\/collective-invitations\/[^/]+$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const invitation = decodeURIComponent(path.split('/')[2] ?? '');
      if (!revokeCollectiveInvitation(store, invitation)) {
        send(response, 409, { error: 'la invitación no está pendiente o no existe' }); return;
      }
      send(response, 200, { status: 'revoked' });
      return;
    }

    if (request.method === 'DELETE' && /^\/collective-participants\/[^/]+\/sessions$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const participant = decodeURIComponent(path.split('/')[2] ?? '');
      send(response, 200, { revoked: revokeCollectiveSessions(store, participant) });
      return;
    }

    if (request.method === 'DELETE' && /^\/collective-participants\/[^/]+\/roles\/[^/]+$/.test(path)) {
      const blocked = ownerOnly();
      if (blocked !== null) { send(response, 403, blocked); return; }
      const participant = decodeURIComponent(path.split('/')[2] ?? '');
      const role = decodeURIComponent(path.split('/')[4] ?? '') as CollectiveRole;
      if (!['administrator', 'editor', 'contributor', 'reader', 'publisher'].includes(role)) {
        send(response, 400, { error: 'el rol no es revocable desde esta puerta' }); return;
      }
      try {
        revokeCollectiveRole(store, participant, role);
        send(response, 200, { status: 'revoked' });
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'GET' && path === '/human-auth/me') {
      const participant = participantForSession(store, cookie('vera_session'));
      if (participant === null) { send(response, 401, { error: 'hace falta una sesión humana activa' }); return; }
      const person = graph.participant(participant);
      if (person?.kind !== 'human') { send(response, 403, { error: 'esta identidad no es humana' }); return; }
      const authenticators = Number((store.db.prepare(`SELECT count(*) AS count FROM human_authenticators
        WHERE participant_id=? AND status='active'`).get(participant) as { count: number }).count);
      const sessions = Number((store.db.prepare(`SELECT count(*) AS count FROM human_sessions
        WHERE participant_id=? AND status='active' AND expires_at>?`).get(participant, Date.now()) as { count: number }).count);
      send(response, 200, { participant, name: person.name, authenticators, activeSessions: sessions });
      return;
    }

    if (request.method === 'POST' && path === '/human-auth/device-enrollments') {
      const participant = participantForSession(store, cookie('vera_session'));
      if (participant === null) { send(response, 401, { error: 'hace falta una sesión humana activa' }); return; }
      const person = graph.participant(participant);
      if (person?.kind !== 'human') { send(response, 403, { error: 'esta identidad no es humana' }); return; }
      try {
        const body = await readSmallJson();
        const requestedReturn = typeof body['returnTo'] === 'string' ? body['returnTo'] : '/';
        const returnTo = /^\/s\/[^/]+(?:\/.*)?$/.test(requestedReturn) ? requestedReturn : '/';
        const made = beginDeviceEnrollment(store, participant);
        const destination = new URL(`/enroll-device/${encodeURIComponent(made.enrollment)}`, ceremony().origin);
        destination.searchParams.set('returnTo', returnTo);
        destination.hash = new URLSearchParams({ secret: made.secret }).toString();
        send(response, 201, { url: destination.toString(), expiresAt: made.expiresAt });
      } catch (error) {
        send(response, 400, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'GET' && /^\/collective-invitations\/[^/]+$/.test(path)) {
      const invitation = decodeURIComponent(path.split('/')[2] ?? '');
      const proof = url.searchParams.get('secret') ?? '';
      const view = inspectCollectiveInvitation(store, invitation, proof);
      if (view === null) { send(response, 404, { error: 'la invitación no existe o el secreto no coincide' }); return; }
      send(response, 200, view);
      return;
    }

    if (request.method === 'POST' && /^\/collective-invitations\/[^/]+\/redeem$/.test(path)) {
      const invitation = decodeURIComponent(path.split('/')[2] ?? '');
      const chunks: Buffer[] = []; request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
          const proof = typeof body['secret'] === 'string' ? body['secret'] : '';
          if (proof === '') { send(response, 400, { error: 'el canje necesita secret' }); return; }
          const redeemed = redeemCollectiveInvitation(store, invitation, proof);
          const session = issueSession(store, redeemed.participant);
          setHumanSession(session.secret, session.expiresAt);
          send(response, 201, { ...redeemed, sessionExpiresAt: session.expiresAt });
        } catch (error) {
          send(response, 409, { error: error instanceof Error ? error.message : String(error) });
        }
      });
      return;
    }

    if (request.method === 'GET' && /^\/invitations\/[^/]+$/.test(path)) {
      const invitation = decodeURIComponent(path.split('/')[2] ?? '');
      const proof = url.searchParams.get('secret') ?? '';
      const view = inspectInvitation(store, invitation, proof);
      if (view === null) { send(response, 404, { error: 'la invitación no existe o el secreto no coincide' }); return; }
      send(response, 200, view);
      return;
    }

    if (request.method === 'POST' && /^\/invitations\/[^/]+\/redeem$/.test(path)) {
      const invitation = decodeURIComponent(path.split('/')[2] ?? '');
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: Record<string, unknown>;
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>; }
        catch { send(response, 400, { error: 'the body must be JSON' }); return; }
        const proof = typeof body['secret'] === 'string' ? body['secret'] : '';
        if (proof === '') { send(response, 400, { error: 'el canje necesita secret' }); return; }
        try {
          const authenticated = participantForSession(store, cookie('vera_session'));
          const preview = inspectInvitation(store, invitation, proof);
          if (preview === null) { send(response, 404, { error: 'la invitación no existe o el secreto no coincide' }); return; }
          if (preview.proofMode === 'identified' && authenticated === null) {
            send(response, 401, { error: 'este enlace exige entrar con la passkey de la persona destinataria' }); return;
          }
          if (preview.proofMode === 'identified' && authenticated !== preview.participant) {
            send(response, 403, { error: 'la sesión activa no corresponde a la persona destinataria' }); return;
          }
          const redeemed = redeemInvitation(store, invitation, proof, authenticated);
          if (redeemed.proofMode === 'bearer') {
            const session = issueSession(store, redeemed.participant);
            setHumanSession(session.secret, session.expiresAt);
            send(response, 201, { ...redeemed, sessionExpiresAt: session.expiresAt });
          } else {
            send(response, 201, { ...redeemed });
          }
        } catch (error) { send(response, 409, { error: error instanceof Error ? error.message : String(error) }); }
      });
      return;
    }

    if (request.method === 'POST' && path === '/human-auth/registration/options') {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => void (async () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
          send(response, 200, await registrationOptions(store, String(body['enrollment'] ?? ''),
            String(body['secret'] ?? ''), ceremony()));
        } catch (error) { send(response, 409, { error: error instanceof Error ? error.message : String(error) }); }
      })());
      return;
    }

    if (request.method === 'POST' && path === '/human-auth/registration/verify') {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => void (async () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, any>;
          const made = await finishRegistration(store, String(body['enrollment'] ?? ''),
            String(body['secret'] ?? ''), body['response'],
            typeof body['label'] === 'string' ? body['label'] : undefined);
          completeOwnerBootstrapIfDue(store, owner.id, made.participant);
          setHumanSession(made.secret, made.expiresAt);
          send(response, 201, { participant: made.participant, expiresAt: made.expiresAt });
        } catch (error) { send(response, 409, { error: error instanceof Error ? error.message : String(error) }); }
      })());
      return;
    }

    if (request.method === 'POST' && path === '/human-auth/authentication/options') {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => void (async () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
          send(response, 200, await authenticationOptions(store, String(body['participant'] ?? ''), ceremony()));
        } catch (error) { send(response, 409, { error: error instanceof Error ? error.message : String(error) }); }
      })());
      return;
    }

    if (request.method === 'POST' && path === '/human-auth/authentication/verify') {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => void (async () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, any>;
          const made = await finishAuthentication(store, String(body['participant'] ?? ''), body['response']);
          setHumanSession(made.secret, made.expiresAt);
          send(response, 201, { expiresAt: made.expiresAt });
        } catch (error) { send(response, 409, { error: error instanceof Error ? error.message : String(error) }); }
      })());
      return;
    }

    if (request.method === 'POST' && path === '/human-auth/logout') {
      const gone = revokeSession(store, cookie('vera_session'));
      response.setHeader('set-cookie', 'vera_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
      send(response, gone ? 200 : 401, gone ? { status: 'revoked' } : { error: 'no había una sesión activa' });
      return;
    }

    if (request.method === 'GET' && /^\/s\/[^/]+\/api\/pages(?:\/[^/]+)?$/.test(path)) {
      const segments = path.split('/');
      const slug = decodeURIComponent(segments[2] ?? '');
      const space = sharedSpaceBySlug(store, slug);
      if (space === null || space.status !== 'active') { send(response, 404, { error: 'el espacio no existe' }); return; }
      if (space.audience !== 'anybody') {
        const participant = participantForSession(store, cookie('vera_session'));
        if (participant === null) { send(response, 401, { error: 'hace falta una sesión humana activa' }); return; }
        const grant = store.db.prepare(`SELECT permissions FROM access_grants
          WHERE space_id=? AND participant_id=? AND status='active'`).get(space.id, participant) as any;
        if (grant === undefined || !String(grant.permissions).split(',').includes('read')) {
          send(response, 403, { error: 'esta identidad no puede leer este espacio' }); return;
        }
      }
      const inside = (page: { id: string }): boolean => pageBelongsToSharedSpace(graph, space, page.id);
      if (segments.length === 6) {
        const named = decodeURIComponent(segments[5] ?? '');
        const page = graph.page(named) ?? graph.pageTitled(named);
        if (page === undefined || !inside(page)) { send(response, 404, { error: 'la página no existe en este espacio' }); return; }
        const blocks = graph.blocksOf(page.id);
        send(response, 200, { space: { name: space.name, slug: space.slug }, page: {
          id: page.id, title: page.title,
          properties: graph.propertiesOf(page.id).map(({ key, value }) => ({ key, value })),
          blocks: blocks.map(({ stableId, parent, position, content }) => ({ stableId, parent, position, content }))
            .sort((a, b) => a.position - b.position),
          blockProperties: Object.fromEntries(blocks.map((block) => [block.stableId,
            graph.propertiesOf(block.stableId).map(({ key, value }) => ({ key, value }))])),
        }});
        return;
      }
      send(response, 200, { space: { name: space.name, slug: space.slug },
        pages: graph.pages().filter(inside).map(({ id, title }) => ({ id, title })) });
      return;
    }

    /** Quién dice ser quien llama, para que un agente pueda comprobarlo. */
    if (request.method === 'GET' && path === '/agents/whoami') {
      const secret = bearerOf(request.headers.authorization);
      if (secret === null) {
        send(response, 200, { participant: graph.owner, kind: 'human', scopes: null });
        return;
      }
      const resolved = resolveSecret(store, secret);
      if (!resolved.ok) {
        send(response, 401, { error: resolved.detail, reason: resolved.reason });
        return;
      }
      send(response, 200, {
        participant: resolved.credential.participant,
        kind: graph.participant(resolved.credential.participant)?.kind ?? null,
        scopes: resolved.credential.scopes,
        label: resolved.credential.label,
      });
      return;
    }

    /** Constitución efectiva para el runtime que porta la credencial. */
    if (request.method === 'GET' && path === '/agent-manifest') {
      if (who.credential === null || graph.participant(who.participant)?.kind !== 'agent') {
        send(response, 403, { error: 'esta puerta exige la credencial de un agente' });
        return;
      }
      const manifest = activeManifest(store, who.participant);
      if (manifest === null) { send(response, 404, { error: 'el agente no tiene manifiesto activo' }); return; }
      send(response, 200, manifest);
      return;
    }

    /** Recibo verificable de la constitución que el runtime cargó efectivamente. */
    if (request.method === 'POST' && path === '/agent-runtime/receipt') {
      if (who.credential === null || graph.participant(who.participant)?.kind !== 'agent') {
        send(response, 403, { error: 'esta puerta exige la credencial de un agente' });
        return;
      }
      try {
        const runtimeCredential = credentialById(store, who.credential);
        if (runtimeCredential === null) {
          send(response, 401, { error: 'la credencial del runtime ya no existe' });
          return;
        }
        const body = await readSmallJson();
        const manifest = typeof body['manifest'] === 'string' ? body['manifest'].trim() : '';
        const digest = typeof body['digest'] === 'string' ? body['digest'].trim() : '';
        const status = typeof body['status'] === 'string' ? body['status'] : '';
        const detail = typeof body['detail'] === 'string' && body['detail'].trim() !== ''
          ? body['detail'].trim().slice(0, 500) : null;
        if (manifest === '' || !/^[a-f0-9]{64}$/.test(digest) ||
          !['ready', 'degraded', 'failed'].includes(status)) {
          send(response, 400, { error: 'el recibo necesita manifest, digest y un estado válido' });
          return;
        }
        const receipt = reportRuntimeReceipt(store, who.participant, {
          id: runtimeCredential.id,
          label: runtimeCredential.label,
        }, manifest, digest, status as AgentRuntimeStatus, detail);
        send(response, 201, { receipt });
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    /** Admitir un agente en el grafo. rule OwnerInvitesParticipant. */
    if (request.method === 'POST' && path === '/agents') {
      const blocked = ownerOnly();
      if (blocked !== null) {
        send(response, 403, blocked);
        return;
      }
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: { id?: unknown; name?: unknown; principal?: unknown };
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
        } catch {
          send(response, 400, { error: 'the body must be JSON' });
          return;
        }
        const id = typeof body.id === 'string' ? body.id.trim() : '';
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        if (id === '' || name === '') {
          send(response, 400, { error: 'un agente necesita id y name' });
          return;
        }
        if (graph.participant(id) !== undefined) {
          send(response, 409, { error: `${id} ya participa en este grafo` });
          return;
        }
        try {
          saveParticipant(store, { id, name, kind: 'agent' });
          const principal = typeof body.principal === 'string' ? body.principal : who.participant;
          establishAgentPrincipal(store, id, principal, who.participant);
          graph.addParticipant({ id, name, kind: 'agent' });
          graph.admit(id);
        } catch (error) {
          send(response, 500, {
            error: 'no se pudo admitir el agente',
            detail: error instanceof Error ? error.message : String(error),
          });
          return;
        }
        send(response, 201, { id, name, kind: 'agent', status: 'active' });
      });
      return;
    }

    /*
     * Conectar una IA nueva, de una vez.
     *
     * Son cinco escrituras —admitir el participante, emitir la credencial,
     * cercarla, escribir su fila en la página de la puerta y ponerle sus
     * propiedades— y ninguna sirve sola: un participante sin credencial no entra,
     * una credencial sin fila lee sin que nadie sepa quién es, y una fila sin
     * credencial es una intención. Pedirlas por separado dejaría a alguien a
     * medias sin manera de saber por dónde iba.
     *
     * Va aquí y no en la herramienta MCP porque es un acto del dueño sobre su
     * corpus, y porque el bloque de la fila entra por la puerta de siempre, con
     * su autor y su sitio en la secuencia, como cualquier edición hecha a mano.
     *
     * `read`, `write` y `discard` siguen siendo familias legibles. La superficie
     * puede enviarlas una por una; `todo` es sólo la suma de las tres. Se aceptan
     * además los tratos antiguos para no romper clientes ya instalados.
     */
    if (request.method === 'POST' && path === '/mcp/connections') {
      const blocked = ownerOnly();
      if (blocked !== null) {
        send(response, 403, blocked);
        return;
      }
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: {
          name?: unknown;
          client?: unknown;
          deal?: unknown;
          scopes?: unknown;
          confined?: unknown;
          kind?: unknown;
          source?: unknown;
          says?: unknown;
        };
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
        } catch {
          send(response, 400, { error: 'the body must be JSON' });
          return;
        }

        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const client = typeof body.client === 'string' ? body.client.trim() : '';
        const deal = typeof body.deal === 'string' ? body.deal.trim() : '';
        if (name === '' || client === '') {
          send(response, 400, {
            error: 'una conexión necesita un nombre y con qué palabra se declara el cliente',
          });
          return;
        }
        const DEALS: Record<string, { scopes: Scope[]; permission: string; fenced: boolean; capture: boolean }> = {
          leer: { scopes: ['read'], permission: 'leer', fenced: false, capture: false },
          propio: { scopes: ['read', 'write'], permission: 'escribe en lo suyo', fenced: true, capture: false },
          todo: { scopes: ['read', 'write', 'discard'], permission: 'todo', fenced: false, capture: false },
          capturar: { scopes: ['capture'], permission: 'depositar capturas', fenced: false, capture: true },
        };
        let chosen = DEALS[deal];
        if (body.scopes !== undefined) {
          const asked = Array.isArray(body.scopes) ? body.scopes : [];
          const scopes = asked.filter((scope): scope is Scope =>
            scope !== 'capture' && SCOPES.includes(scope as Scope));
          if (scopes.length !== asked.length || scopes.length === 0) {
            send(response, 400, { error: 'scopes debe elegir al menos uno de read, write, discard' });
            return;
          }
          if (scopes.includes('discard') && !scopes.includes('write')) {
            send(response, 400, { error: 'discard necesita write' });
            return;
          }
          const ordered = [...new Set(scopes)].sort();
          chosen = {
            scopes: ordered,
            permission: ordered.length === 3 ? 'todo' : ordered.join(' + '),
            fenced: body.confined === true,
            capture: false,
          };
        }
        if (chosen === undefined) {
          send(response, 400, { error: `indica scopes o uno de estos tratos: ${Object.keys(DEALS).join(', ')}` });
          return;
        }
        if (chosen.fenced && chosen.scopes.includes('discard')) {
          send(response, 400, { error: 'una credencial cercada no puede descartar; puede marcar para revisión' });
          return;
        }
        const kind = typeof body.kind === 'string' ? body.kind.trim() : '';
        if (chosen.fenced && kind === '') {
          send(response, 400, {
            error: 'para escribir en lo suyo hace falta decir qué clase de página puede crear',
          });
          return;
        }

        const door = governing(CONNECTIONS_KIND);
        if (door === undefined) {
          send(response, 409, {
            error: 'no hay página que gobierne la puerta MCP, y la conexión vive en ella',
          });
          return;
        }
        const owner = graph.owner;
        if (owner === null) {
          send(response, 500, { error: 'this graph has no owner' });
          return;
        }

        /*
         * Una IA habla como un participante propio. Una herramienta de captura
         * no: demuestra qué cliente ejecutó el gesto, pero quien incorpora el
         * material sigue siendo la persona propietaria y el canal será import.
         */
        const participant = chosen.capture
          ? owner
          : `participant:${client.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}`;
        if (!chosen.capture && graph.participant(participant) === undefined) {
          saveParticipant(store, { id: participant, name, kind: 'agent' });
          establishAgentPrincipal(store, participant, owner, owner);
          graph.addParticipant({ id: participant, name, kind: 'agent' });
          graph.admit(participant);
        }

        let issued;
        try {
          issued = issueCredential(store, {
            participant,
            scopes: chosen.scopes,
            label: name,
            issuedBy: owner,
            expiresAt: null,
          });
        } catch (error) {
          send(response, 500, {
            error: 'no se pudo emitir la credencial',
            detail: error instanceof Error ? error.message : String(error),
          });
          return;
        }

        const source = typeof body.source === 'string' && body.source.trim() !== ''
          ? body.source.trim()
          : client;
        if (chosen.fenced) {
          grantConfinement(store, {
            token: issued.credential.id,
            kind,
            source,
            grantedBy: owner,
          });
        }

        /*
         * Y su fila, colgando del apartado que las reúne.
         *
         * Se busca el encabezado por lo que dice y no por su posición: la página
         * es de quien la escribe y puede reordenarla. Si no aparece, la fila va al
         * final de la página, que es peor sitio y sigue siendo la página.
         */
        const stamp = Date.now();
        let step = 0;
        const write = (change: Change): string | null => {
          const outcome = graph.submitOperation({
            originId: `connection:${issued.credential.id}:${(step += 1)}`,
            participant: owner,
            channel: 'typed_text',
            change,
          });
          if (outcome.status !== 'applied') return null;
          if (persist(outcome.operation) !== null) return null;
          return outcome.subjectId;
        };

        const blocks = graph.blocksOf(door.id);
        const heading = blocks.find((one) =>
          /^conexiones/i.test(one.content.trim().replace(/^#{1,6}\s+/, '')),
        );
        const parent = heading?.stableId ?? null;
        const position = blocks.filter((one) => one.parent === parent).length;

        const row = write({ kind: 'create_block', page: door.id, parent, position, content: name });
        if (row === null) {
          send(response, 500, { error: 'la credencial quedó emitida pero su fila no se pudo escribir' });
          return;
        }
        write({ kind: 'set_property', block: row, propertyKey: CLIENT_KEY, propertyValue: client });
        write({ kind: 'set_property', block: row, propertyKey: 'participante', propertyValue: participant });
        write({ kind: 'set_property', block: row, propertyKey: 'permiso', propertyValue: chosen.permission });
        if (typeof body.says === 'string' && body.says.trim() !== '') {
          write({ kind: 'set_property', block: row, propertyKey: 'qué', propertyValue: body.says.trim() });
        }

        // @guarantee TheSecretIsShownOnce: la única vez que el secreto sale de
        // aquí. No se vuelve a poder leer, y decirlo es parte de entregarlo.
        send(response, 201, {
          ...issued.credential,
          secret: issued.secret,
          block: row,
          participant,
          client,
          stamp,
        });
      });
      return;
    }

    if (request.method === 'GET' && path === '/agents/credentials') {
      const administrator = ownerOnly() === null;
      if (!administrator && !isCollectivePerson()) {
        send(response, 403, { error: 'se necesita una participación humana activa' });
        return;
      }
      /*
       * @guarantee TheSecretIsShownOnce: aquí nunca hay secretos que mostrar.
       *
       * El cerco viaja con su credencial y no en otra petición. @guarantee
       * AFenceIsReadWhereTheCredentialIsRead: un permiso que hay que ir a buscar
       * a otra pantalla es un permiso que se olvida de revisar.
       */
      const fenced = new Map(confinements(store).map((one) => [one.token, one]));
      send(
        response,
        200,
        listCredentials(store).filter((one) => canGovernAgent(one.participant)).map((one) => ({
          ...one,
          confinement: fenced.get(one.id) ?? null,
        })),
      );
      return;
    }

    /*
     * Cercar una credencial, y quitarle el cerco.
     *
     * Cosa de la persona principal, como emitirla: @invariant
     * AFenceIsGrantedByAPerson. Y quitar el cerco es ampliar un permiso, no
     * retirarlo —una credencial sin cerco escribe donde quiera—, así que pasa
     * por la misma puerta.
     */
    if (request.method === 'POST' && /^\/agents\/credentials\/[^/]+\/confinement$/.test(path)) {
      const token = decodeURIComponent(path.split('/')[3] ?? '');
      const credential = credentialById(store, token);
      if (credential === null) {
        send(response, 404, { error: `no existe la credencial ${token}` });
        return;
      }
      if (!canGovernAgent(credential.participant)) {
        send(response, 403, { error: 'sólo el principal humano gobierna esta credencial' });
        return;
      }
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: { kind?: unknown; source?: unknown };
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
        } catch {
          send(response, 400, { error: 'the body must be JSON' });
          return;
        }
        const kind = typeof body.kind === 'string' ? body.kind.trim() : '';
        if (kind === '') {
          send(response, 400, {
            error: 'un cerco concede una clase de página, y hace falta decir cuál',
          });
          return;
        }
        const source =
          typeof body.source === 'string' && body.source.trim() !== '' ? body.source.trim() : null;
        send(response, 200, grantConfinement(store, {
          token, kind, source, grantedBy: who.participant,
        }));
      });
      return;
    }

    if (request.method === 'DELETE' && /^\/agents\/credentials\/[^/]+\/confinement$/.test(path)) {
      const token = decodeURIComponent(path.split('/')[3] ?? '');
      const credential = credentialById(store, token);
      if (credential === null) {
        send(response, 404, { error: `no existe la credencial ${token}` });
        return;
      }
      if (!canGovernAgent(credential.participant)) {
        send(response, 403, { error: 'sólo el principal humano gobierna esta credencial' });
        return;
      }
      send(response, withdrawConfinement(store, token) ? 200 : 404, {
        token,
        confined: false,
      });
      return;
    }

    if (request.method === 'POST' && path === '/agents/credentials') {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: { participant?: unknown; scopes?: unknown; label?: unknown; expiresAt?: unknown };
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
        } catch {
          send(response, 400, { error: 'the body must be JSON' });
          return;
        }

        const participant = typeof body.participant === 'string' ? body.participant : '';
        const held = graph.participant(participant);
        if (held === undefined) {
          send(response, 404, { error: `no existe el participante ${participant}` });
          return;
        }
        if (held.kind !== 'agent') {
          send(response, 400, {
            error: 'las credenciales son para agentes; una persona no se autentica con un token',
          });
          return;
        }
        if (!canGovernAgent(participant)) {
          send(response, 403, { error: 'sólo el principal humano emite credenciales para este agente' });
          return;
        }

        const asked = Array.isArray(body.scopes) ? body.scopes : [];
        const scopes = asked.filter((s): s is Scope => SCOPES.includes(s as Scope));
        if (scopes.length !== asked.length || scopes.length === 0) {
          send(response, 400, { error: `scopes debe ser un subconjunto de ${SCOPES.join(', ')}` });
          return;
        }

        try {
          const issued = issueCredential(store, {
            participant,
            scopes,
            label: typeof body.label === 'string' && body.label !== '' ? body.label : participant,
            issuedBy: who.participant,
            expiresAt: typeof body.expiresAt === 'number' ? body.expiresAt : null,
          });
          // La única vez que el secreto viaja. No se vuelve a poder leer.
          send(response, 201, { ...issued.credential, secret: issued.secret });
        } catch (error) {
          send(response, 500, {
            error: 'no se pudo emitir la credencial',
            detail: error instanceof Error ? error.message : String(error),
          });
        }
      });
      return;
    }

    if (request.method === 'POST' && /^\/agents\/credentials\/[^/]+\/revoke$/.test(path)) {
      const id = decodeURIComponent(path.split('/')[3] ?? '');
      const credential = credentialById(store, id);
      if (credential === null) {
        send(response, 404, { error: `no existe la credencial ${id}` });
        return;
      }
      if (!canGovernAgent(credential.participant)) {
        send(response, 403, { error: 'sólo el principal humano gobierna esta credencial' });
        return;
      }
      const revoked = revokeCredential(store, id);
      if (revoked === null) throw new Error(`la credencial ${id} desapareció durante la revocación`);
      send(response, 200, revoked);
      return;
    }

    if (request.method === 'POST' && /^\/agents\/credentials\/[^/]+\/rotate$/.test(path)) {
      const id = decodeURIComponent(path.split('/')[3] ?? '');
      const credential = credentialById(store, id);
      if (credential === null) {
        send(response, 404, { error: `no existe la credencial ${id}` });
        return;
      }
      if (!canGovernAgent(credential.participant)) {
        send(response, 403, { error: 'sólo el principal humano gobierna esta credencial' });
        return;
      }
      let body: { label?: unknown; scopes?: unknown; expiresAt?: unknown };
      try { body = await readSmallJson(); }
      catch (error) { send(response, 400, { error: error instanceof Error ? error.message : 'JSON inválido' }); return; }
      const asked = body.scopes === undefined ? credential.scopes : Array.isArray(body.scopes) ? body.scopes : null;
      if (asked === null) { send(response, 400, { error: 'scopes debe ser una lista' }); return; }
      const scopes = asked.filter((scope): scope is Scope => SCOPES.includes(scope as Scope));
      if (scopes.length !== asked.length || scopes.length === 0) {
        send(response, 400, { error: `scopes debe ser un subconjunto de ${SCOPES.join(', ')}` });
        return;
      }
      try {
        const rotated = rotateCredential(store, id, who.participant, {
          scopes,
          ...(typeof body.label === 'string' ? { label: body.label } : {}),
          ...(body.expiresAt === undefined
            ? {}
            : { expiresAt: typeof body.expiresAt === 'number' ? body.expiresAt : null }),
        });
        send(response, 201, rotated);
      } catch (error) {
        send(response, 409, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method === 'PATCH' && /^\/agents\/credentials\/[^/]+$/.test(path)) {
      const id = decodeURIComponent(path.split('/')[3] ?? '');
      const credential = credentialById(store, id);
      if (credential === null) {
        send(response, 404, { error: `no existe la credencial ${id}` });
        return;
      }
      if (!canGovernAgent(credential.participant)) {
        send(response, 403, { error: 'sólo el principal humano gobierna esta credencial' });
        return;
      }
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: { label?: unknown; scopes?: unknown };
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
        } catch {
          send(response, 400, { error: 'the body must be JSON' });
          return;
        }
        const changesLabel = body.label !== undefined;
        const changesScopes = body.scopes !== undefined;
        if (!changesLabel && !changesScopes) {
          send(response, 400, { error: 'indica label, scopes o ambos' });
          return;
        }
        try {
          let changed = credentialById(store, id);
          if (changed === null) {
            send(response, 404, { error: `no existe la credencial ${id}` });
            return;
          }
          if (changesLabel) {
            const label = typeof body.label === 'string' ? body.label.trim() : '';
            if (label === '') throw new Error('el alias de una credencial no puede quedar vacío');
            changed = renameCredential(store, id, label);
          }
          if (changesScopes) {
            const asked = Array.isArray(body.scopes) ? body.scopes : [];
            const scopes = asked.filter((scope): scope is Scope =>
              scope !== 'capture' && SCOPES.includes(scope as Scope));
            if (scopes.length !== asked.length || scopes.length === 0) {
              throw new Error('scopes debe elegir al menos uno de read, write, discard');
            }
            changed = rescopeCredential(store, id, scopes);
          }
          send(response, 200, changed);
        } catch (error) {
          send(response, 400, { error: error instanceof Error ? error.message : String(error) });
        }
      });
      return;
    }

    // -----------------------------------------------------------------------
    // La cascada de validación desde la voz
    // -----------------------------------------------------------------------
    //
    // Tres cosas y nada más: grabar, transcribir —cuantas veces se quiera— y
    // borrar el audio. No hay estado que avanzar ni paso que completar; lo demás
    // es la edición ordinaria de un bloque ordinario.

    /*
     * Una copia portable del grafo entero: estado, registro y objetos.
     *
     * No es la proyección Markdown. Ésta conserva también la historia y los
     * bytes, y por eso vuelve como un único archivo propio de Vera.
     */
    if (request.method === 'GET' && path === '/graph.vera') {
      if (who.participant !== owner.id) {
        send(response, 403, { error: 'el archivo portable completo sólo está disponible para la persona dueña' });
        return;
      }
      try {
        const body = Buffer.from(JSON.stringify(makeVeraFile(store, graph, objectsRoot)));
        const day = new Date().toISOString().slice(0, 10);
        response.writeHead(200, {
          'content-type': 'application/vnd.vera.graph+json',
          'content-length': body.byteLength,
          'content-disposition': `attachment; filename="vera-${day}.vera"`,
          'cache-control': 'no-store',
        });
        response.end(body);
      } catch (error) {
        send(response, 500, {
          error: 'no se pudo construir el archivo Vera',
          detail: error instanceof Error ? error.message : String(error),
        });
      }
      return;
    }

    /*
     * Incorporar otro archivo Vera al corpus abierto.
     *
     * Es aditivo. Las identidades reciben un espacio propio y los títulos que
     * ya existen se distinguen, igual que al importar un documento. Así un
     * archivo nunca reemplaza contenido existente por el mero hecho de abrirlo.
     */
    if (request.method === 'POST' && path === '/import/vera') {
      if (who.participant !== owner.id) {
        send(response, 403, { error: 'sólo la persona dueña puede incorporar un archivo Vera completo' });
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      let tooLarge = false;
      request.on('data', (chunk: Buffer) => {
        size += chunk.byteLength;
        if (size > 1024 * 1024 * 1024) tooLarge = true;
        else chunks.push(chunk);
      });
      request.on('end', () => {
        if (tooLarge) return send(response, 413, { error: 'el archivo .vera supera 1 GB' });
        const file = readVeraFile(Buffer.concat(chunks));
        if ('error' in file) return send(response, 422, file);
        if (graph.owner === null) return send(response, 409, { error: 'el corpus no tiene dueño' });
        if (file.assets.length > 0 && objectsRoot === null) {
          return send(response, 409, { error: 'esta instancia no tiene almacén de objetos' });
        }

        const namespace =
          `${file.exportedAt.toString(36)}-${Date.now().toString(36)}-` +
          Buffer.from(file.graph.id).toString('base64url').slice(0, 12);
        const pageIds = new Map<string, string>();
        const blockIds = new Map<string, string>();
        const titles = new Map<string, string>();
        for (const page of file.graph.pages) {
          let id = `import:${namespace}:${page.id}`;
          for (let attempt = 2; graph.page(id) !== undefined; attempt += 1) id = `import:${namespace}:${attempt}:${page.id}`;
          pageIds.set(page.id, id);
          let title = page.title;
          for (let attempt = 2; graph.pageTitled(title) !== undefined || [...titles.values()].includes(title); attempt += 1) {
            title = `${page.title} (${attempt})`;
          }
          titles.set(page.title, title);
          for (const block of page.blocks) {
            let blockId = `import:${namespace}:${block.id}`;
            for (let attempt = 2; graph.block(blockId) !== undefined || [...blockIds.values()].includes(blockId); attempt += 1) {
              blockId = `import:${namespace}:${attempt}:${block.id}`;
            }
            blockIds.set(block.id, blockId);
          }
        }

        const assetPaths = new Map<string, string>();
        try {
          for (const asset of file.assets) {
            const bytes = Buffer.from(asset.bytes, 'base64');
            if (bytes.byteLength !== asset.byteSize || hashBytes(bytes) !== asset.hash) {
              return send(response, 422, { error: `el asset ${asset.path} no coincide con su hash o tamaño` });
            }
            const stored = putObject(objectsRoot as string, bytes);
            let wanted = asset.path;
            const occupied = media.find((one) => one.path === wanted);
            if (occupied !== undefined && occupied.hash !== stored.hash) {
              const dot = wanted.lastIndexOf('.');
              wanted = dot < 1
                ? `${wanted}-${stored.hash.slice(0, 8)}`
                : `${wanted.slice(0, dot)}-${stored.hash.slice(0, 8)}${wanted.slice(dot)}`;
            }
            assetPaths.set(asset.path, wanted);
            recordMedia(store, {
              path: wanted,
              hash: stored.hash,
              mediaType: asset.mediaType,
              byteSize: stored.byteSize,
              at: file.exportedAt,
              originalName: asset.originalName ?? asset.path,
            });
            describeMedia(store, stored.hash, {
              description: asset.description,
              alternativeText: asset.alternativeText,
            });
            if (!media.some((one) => one.path === wanted)) {
              media.push({ path: wanted, hash: stored.hash, mediaType: asset.mediaType, description: asset.description, alternativeText: asset.alternativeText });
            }
          }
        } catch (error) {
          return send(response, 422, { error: error instanceof Error ? error.message : String(error) });
        }

        let made = 0;
        const write = (change: Change): string => {
          const outcome = graph.submitOperation({
            originId: `vera-file:${namespace}:${made}`,
            participant: graph.owner as ParticipantId,
            channel: 'import',
            change,
          });
          if (outcome.status === 'rejected') throw new Error(outcome.reason);
          if (outcome.status === 'applied') {
            const failure = persist(outcome.operation);
            if (failure !== null) throw new Error(failure);
          }
          made += 1;
          return outcome.operation.subjectId;
        };
        const replace = (content: string): string => {
          let rewritten = content;
          for (const [before, after] of assetPaths) rewritten = rewritten.split(before).join(after);
          for (const [before, after] of titles) {
            if (before !== after) rewritten = rewritten.split(`[[${before}]]`).join(`[[${after}]]`);
          }
          for (const [before, after] of blockIds) rewritten = rewritten.split(`((${before}))`).join(`((${after}))`);
          return rewritten;
        };

        try {
          for (const page of file.graph.pages) {
            const pageId = pageIds.get(page.id) as string;
            write({ kind: 'create_page', title: titles.get(page.title) as string, visibility: page.visibility, stableId: pageId });
            if (page.originCreatedAt !== null) write({ kind: 'recover_page_origin', page: pageId, originCreatedAt: page.originCreatedAt });
            for (const property of page.properties) write({ kind: 'set_property', page: pageId, propertyKey: property.key, propertyValue: property.value });
            const pending = [...page.blocks];
            const created = new Set<string>();
            while (pending.length > 0) {
              const at = pending.findIndex((block) => block.parent === null || created.has(block.parent));
              if (at < 0) throw new Error(`la página «${page.title}» tiene padres de bloque inexistentes o circulares`);
              const block = pending.splice(at, 1)[0] as (typeof page.blocks)[number];
              const blockId = blockIds.get(block.id) as string;
              write({
                kind: 'create_block',
                page: pageId,
                parent: block.parent === null ? null : (blockIds.get(block.parent) as string),
                position: block.position,
                content: replace(block.content),
                stableId: blockId,
              });
              created.add(block.id);
              for (const property of block.properties) write({ kind: 'set_property', block: blockId, propertyKey: property.key, propertyValue: property.value });
              if (block.gloss !== null) write({ kind: 'set_block_gloss', block: blockId, content: replace(block.gloss) });
            }
          }
        } catch (error) {
          return send(response, 422, {
            error: 'el archivo empezó a importarse pero contiene un cambio incompatible',
            detail: error instanceof Error ? error.message : String(error),
          });
        }
        send(response, 201, { pages: file.graph.pages.length, assets: file.assets.length, operations: made });
      });
      return;
    }

    if (request.method === 'POST' && path === '/media') {
      const chunks: Buffer[] = [];
      let size = 0;
      let tooLarge = false;
      request.on('data', (chunk: Buffer) => {
        size += chunk.byteLength;
        if (size > 50 * 1024 * 1024) tooLarge = true;
        else chunks.push(chunk);
      });
      request.on('end', () => {
        if (tooLarge) return send(response, 413, { error: 'el archivo supera los 50 MB' });
        const bytes = Buffer.concat(chunks);
        if (bytes.byteLength === 0) return send(response, 400, { error: 'no llegó ningún archivo' });
        if (objectsRoot === null) return send(response, 500, { error: 'esta instancia no tiene almacén de objetos' });

        const original = decodeURIComponent(String(request.headers['x-filename'] ?? 'archivo')).trim() || 'archivo';
        const clean = original.replace(/^.*[\\/]/, '').replace(/[^\p{L}\p{N}._ -]/gu, '_');
        const declared = String(request.headers['content-type'] ?? '').split(';')[0] ?? '';
        const mediaType = sniffMediaType(bytes) ?? (declared && declared !== 'application/octet-stream' ? declared : mediaTypeFor(original));
        if (!(mediaType.startsWith('image/') || mediaType.startsWith('audio/') || mediaType === 'application/pdf')) {
          return send(response, 415, { error: 'Vera admite imágenes, audios y PDF' });
        }
        const stored = putObject(objectsRoot, bytes);
        let asset = `../assets/${clean}`;
        const occupied = media.find((one) => one.path === asset);
        if (occupied !== undefined && occupied.hash !== stored.hash) {
          const dot = clean.lastIndexOf('.');
          asset = dot < 1
            ? `../assets/${clean}-${stored.hash.slice(0, 8)}`
            : `../assets/${clean.slice(0, dot)}-${stored.hash.slice(0, 8)}${clean.slice(dot)}`;
        }
        recordMedia(store, { path: asset, hash: stored.hash, mediaType, byteSize: stored.byteSize, at: Date.now(), originalName: original });
        const held = media.findIndex((one) => one.path === asset);
        const entry = { path: asset, hash: stored.hash, mediaType, description: null, alternativeText: null };
        if (held < 0) media.push(entry);
        else media[held] = entry;
        send(response, 201, { path: asset, url: `/media/${stored.hash}`, mediaType, byteSize: stored.byteSize, originalName: original });
      });
      return;
    }

    if (request.method === 'GET' && path === '/media') {
      const visibleHashes = who.participant === owner.id ? null : publicMediaHashes(readablePageIds());
      send(
        response,
        200,
        listedMedia(store)
          .filter((entry) => visibleHashes === null || visibleHashes.has(entry.hash))
          .map((entry) => ({ ...entry, url: `/media/${entry.hash}` })),
      );
      return;
    }

    if (request.method === 'POST' && /^\/media\/[^/]+\/rename$/.test(path)) {
      const hash = path.split('/')[2] ?? '';
      if (!HASH.test(hash)) return send(response, 400, { error: 'hash inválido' });
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: { name?: unknown };
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
        } catch {
          return send(response, 400, { error: 'nombre inválido' });
        }
        if (typeof body.name !== 'string') return send(response, 400, { error: 'falta el nombre' });
        const wanted = portableMediaPath(body.name);
        if (wanted === null) return send(response, 400, { error: 'el nombre está vacío o no es válido' });
        const held = media.filter((entry) => entry.hash === hash);
        if (held.length === 0) return send(response, 404, { error: 'no existe ese archivo' });
        if (held.some((entry) => entry.path.startsWith('recording/'))) {
          return send(response, 409, { error: 'las grabaciones se nombran desde su bloque de voz' });
        }
        const occupied = media.find((entry) => entry.path === wanted.path && entry.hash !== hash);
        if (occupied !== undefined) return send(response, 409, { error: 'ya existe un archivo con ese nombre' });

        const paths = held.map((entry) => entry.path);
        const changes = graph.pages().flatMap((page) =>
          graph.blocksOf(page.id).flatMap((block) => {
            const content = renameMediaPaths(block.content, paths, wanted.path);
            return content === block.content ? [] : [{ block: block.stableId, content }];
          }));
        const committed = commitMediaChange('rename', 'write', changes, () => {
          store.db.prepare('DELETE FROM media_references WHERE graph_id = ? AND hash = ?').run(store.graphId, hash);
          store.db.prepare('INSERT INTO media_references (graph_id, path, hash) VALUES (?, ?, ?)')
            .run(store.graphId, wanted.path, hash);
          store.db.prepare('UPDATE media SET original_name = ? WHERE hash = ?').run(wanted.name, hash);
        });
        if (!committed.ok) return send(response, committed.status, { error: committed.error });

        const first = held[0];
        for (let at = media.length - 1; at >= 0; at -= 1) if (media[at]?.hash === hash) media.splice(at, 1);
        if (first !== undefined) media.push({ ...first, path: wanted.path });
        const result = listedMedia(store).find((entry) => entry.hash === hash);
        send(response, 200, result === undefined ? { error: 'no se pudo releer el archivo' } : { ...result, url: `/media/${hash}` });
      });
      return;
    }

    if (request.method === 'PUT' && /^\/media\/[^/]+$/.test(path)) {
      const hash = path.slice('/media/'.length);
      if (!HASH.test(hash)) return send(response, 400, { error: 'hash inválido' });
      const chunks: Buffer[] = [];
      let size = 0;
      let tooLarge = false;
      request.on('data', (chunk: Buffer) => {
        size += chunk.byteLength;
        if (size > 50 * 1024 * 1024) tooLarge = true;
        else chunks.push(chunk);
      });
      request.on('end', () => {
        if (tooLarge) return send(response, 413, { error: 'el archivo supera los 50 MB' });
        if (objectsRoot === null) return send(response, 500, { error: 'esta instancia no tiene almacén de objetos' });
        const previous = mediaByHash(store, hash);
        const held = media.filter((entry) => entry.hash === hash);
        if (previous === null || held.length === 0) return send(response, 404, { error: 'no existe ese archivo' });
        if (held.some((entry) => entry.path.startsWith('recording/'))) {
          return send(response, 409, { error: 'el audio de una grabación se administra desde su bloque de voz' });
        }
        const bytes = Buffer.concat(chunks);
        if (bytes.byteLength === 0) return send(response, 400, { error: 'no llegó ningún archivo' });
        const declared = String(request.headers['content-type'] ?? '').split(';')[0] ?? '';
        const incomingName = decodeURIComponent(String(request.headers['x-filename'] ?? previous.originalName ?? 'archivo'));
        const mediaType = sniffMediaType(bytes) ?? (declared && declared !== 'application/octet-stream' ? declared : mediaTypeFor(incomingName));
        if (mediaFamily(mediaType) === null) return send(response, 415, {
          error: 'Vera admite imágenes, audios, PDF y documentos de texto',
        });
        if (mediaFamily(mediaType) !== mediaFamily(previous.mediaType)) {
          return send(response, 409, { error: 'el reemplazo debe conservar el tipo general del archivo' });
        }

        const stored = putObject(objectsRoot, bytes);
        let deleteOldObject = false;
        const committed = commitMediaChange('rename', 'write', [], () => {
          for (const entry of held) {
            recordMedia(store, {
              path: entry.path,
              hash: stored.hash,
              mediaType,
              byteSize: stored.byteSize,
              at: Date.now(),
              originalName: previous.originalName ?? entry.path.split('/').pop() ?? 'archivo',
            });
          }
          describeMedia(store, stored.hash, {
            description: previous.description,
            alternativeText: previous.alternativeText,
          });
          const remaining = store.db.prepare('SELECT 1 FROM media_references WHERE hash = ? LIMIT 1').get(hash);
          const recording = store.db.prepare('SELECT 1 FROM recordings WHERE audio_hash = ? LIMIT 1').get(hash);
          if (hash !== stored.hash && remaining === undefined && recording === undefined) {
            store.db.prepare('DELETE FROM media WHERE hash = ?').run(hash);
            deleteOldObject = true;
          }
        });
        if (!committed.ok) return send(response, committed.status, { error: committed.error });
        if (deleteOldObject) {
          const old = objectPath(objectsRoot, hash);
          if (existsSync(old)) unlinkSync(old);
        }
        for (const entry of media) {
          if (entry.hash !== hash) continue;
          entry.hash = stored.hash;
          entry.mediaType = mediaType;
          entry.description = previous.description;
          entry.alternativeText = previous.alternativeText;
        }
        const result = listedMedia(store).find((entry) => entry.hash === stored.hash);
        send(response, 200, result === undefined
          ? { error: 'no se pudo releer el reemplazo' }
          : { ...result, url: `/media/${stored.hash}`, replaced: hash });
      });
      return;
    }

    if (request.method === 'PATCH' && path.startsWith('/media/')) {
      const hash = path.slice('/media/'.length);
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: { description?: unknown; alternativeText?: unknown };
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
        } catch {
          return send(response, 400, { error: 'metadatos inválidos' });
        }
        const clean = (value: unknown): string | null => {
          if (typeof value !== 'string') return null;
          const trimmed = value.trim();
          return trimmed === '' ? null : trimmed.slice(0, 4000);
        };
        const updated = describeMedia(store, hash, {
          description: clean(body.description),
          alternativeText: clean(body.alternativeText),
        });
        if (updated === null) return send(response, 404, { error: 'no existe ese archivo' });
        for (const entry of media) {
          if (entry.hash !== hash) continue;
          entry.description = updated.description;
          entry.alternativeText = updated.alternativeText;
        }
        send(response, 200, updated);
      });
      return;
    }

    if (request.method === 'DELETE' && path.startsWith('/media/')) {
      const hash = path.slice('/media/'.length);
      if (!HASH.test(hash)) return send(response, 400, { error: 'hash inválido' });
      const held = media.filter((entry) => entry.hash === hash);
      if (held.length === 0) return send(response, 404, { error: 'no existe ese archivo' });
      if (held.some((entry) => entry.path.startsWith('recording/'))) {
        return send(response, 409, { error: 'el audio de una grabación se elimina desde su bloque de voz' });
      }
      const paths = held.map((entry) => entry.path);
      const changes = graph.pages().flatMap((page) =>
        graph.blocksOf(page.id).flatMap((block) => {
          const content = removeMediaPaths(block.content, paths);
          return content === block.content ? [] : [{ block: block.stableId, content }];
        }));
      let deleteObject = false;
      const committed = commitMediaChange('remove', 'discard', changes, () => {
        store.db.prepare('DELETE FROM media_references WHERE graph_id = ? AND hash = ?').run(store.graphId, hash);
        const remaining = store.db.prepare('SELECT 1 FROM media_references WHERE hash = ? LIMIT 1').get(hash);
        const recording = store.db.prepare('SELECT 1 FROM recordings WHERE audio_hash = ? LIMIT 1').get(hash);
        if (remaining === undefined && recording === undefined) {
          store.db.prepare('DELETE FROM media WHERE hash = ?').run(hash);
          deleteObject = true;
        }
      });
      if (!committed.ok) return send(response, committed.status, { error: committed.error });
      if (deleteObject && objectsRoot !== null) {
        const file = objectPath(objectsRoot, hash);
        if (existsSync(file)) unlinkSync(file);
      }
      for (let at = media.length - 1; at >= 0; at -= 1) {
        if (media[at]?.hash === hash) media.splice(at, 1);
      }
      send(response, 200, { deleted: true, detached: changes.length });
      return;
    }

    if (request.method === 'POST' && path === '/recordings') {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const audio = Buffer.concat(chunks);
        if (audio.byteLength === 0) {
          send(response, 400, { error: 'no llegó audio' });
          return;
        }
        if (objectsRoot === null) {
          send(response, 500, { error: 'esta instancia no tiene almacén de objetos' });
          return;
        }

        const mediaType = String(request.headers['content-type'] ?? 'audio/webm').split(';')[0] ?? 'audio/webm';
        const duration = Number(request.headers['x-duration-ms'] ?? '');
        const declaredCapture = Number(request.headers['x-captured-at'] ?? '');
        const capturedAt = Number.isFinite(declaredCapture) && declaredCapture > 0
          ? Math.round(declaredCapture)
          : Date.now();
        // El bloque donde se estaba escribiendo cuando se habló, si se habló
        // dentro de un documento. Va en una cabecera porque el cuerpo son los
        // bytes del audio y no cabe nada más.
        const inBlock = String(request.headers['x-in-block'] ?? '').trim();
        const targetPage = inBlock === '' ? null : graph.block(inBlock)?.page ?? null;
        const territorialRefusal = targetPage === null
          ? generalActionRefusal('contribute') : pageActionRefusal(targetPage, 'contribute');
        if (territorialRefusal !== null) {
          send(response, 403, { error: territorialRefusal });
          return;
        }

        // El audio entra al mismo almacén direccionado por contenido que todo
        // lo demás: grabar dos veces lo mismo no lo guarda dos veces.
        const stored = putObject(objectsRoot, audio);
        const at = Date.now();
        recordMedia(store, {
          path: `recording/${stored.hash}`,
          hash: stored.hash,
          mediaType,
          byteSize: stored.byteSize,
          at,
        });

        // Quien habla y cuándo. Sin autenticación se asume el propietario, y la
        // referencia lo dice en vez de fingir que está probado.
        const recording = createRecording(store, {
          audioHash: stored.hash,
          mediaType,
          durationMs: Number.isFinite(duration) && duration > 0 ? Math.round(duration) : null,
          evidence: {
            reference: `speaker:${owner.id} (asumido, sin autenticación)`,
            capturedAt,
          },
          capturedBy: owner.id,
          capturedAt,
          placedInBlock: inBlock === '' ? null : inBlock,
        });

        if ('error' in recording) {
          send(response, 422, recording);
          return;
        }

        send(response, 201, recording);
      });
      return;
    }

    /*
     * Preparar o importar un documento.
     *
     * Ver specs/document-import.allium. La vista previa sólo lee. La importación
     * prueba primero todas las operaciones sobre una réplica y persiste página,
     * propiedades, bloques, archivo original e inclusión compartida dentro de
     * una sola transacción.
     */
    if (request.method === 'POST' && (path === '/import' || path === '/import/preview')) {
      const chunks: Buffer[] = [];
      let size = 0;
      let tooLarge = false;
      request.on('data', (chunk: Buffer) => {
        size += chunk.byteLength;
        if (size > 50 * 1024 * 1024) tooLarge = true;
        else chunks.push(chunk);
      });
      request.on('end', () => void (async () => {
        if (tooLarge) return send(response, 413, { error: 'el archivo supera los 50 MB' });
        const bytes = Buffer.concat(chunks);
        if (bytes.byteLength === 0) {
          send(response, 400, { error: 'no llegó ningún archivo' });
          return;
        }

        const filename = decodeURIComponent(String(request.headers['x-filename'] ?? '')).trim();
        if (filename === '') {
          send(response, 400, { error: 'el archivo tiene que venir con su nombre' });
          return;
        }
        const mediaType = String(request.headers['content-type'] ?? '').split(';')[0] ?? '';

        const parsed = await parseDocument(bytes, filename, mediaType, {
          academicPdfExtractor: extractAcademicPdf,
        });
        if ('error' in parsed) {
          send(response, 422, parsed);
          return;
        }

        if (path === '/import/preview') {
          send(response, 200, {
            filename,
            title: parsed.title ?? filename.replace(/\.[^.]+$/, ''),
            blocks: parsed.pieces.length,
            format: parsed.format,
            losses: parsed.losses,
            extraction: parsed.extractionEngine === undefined ? null : {
              engine: parsed.extractionEngine,
              pages: parsed.pages ?? null,
              artifact: parsed.extractionArtifact?.filename ?? null,
            },
            excerpt: parsed.pieces.slice(0, 3).map((piece) => piece.content).join('\n\n').slice(0, 900),
          });
          return;
        }

        const submitter = publicSharedImport && scopedParticipant !== null
          ? { participant: scopedParticipant, channel: null, credential: null } satisfies Submitter
          : authorise(store, graph, request.headers.authorization, humanSession, profile, undefined, 'create_page');
        if ('error' in submitter) {
          send(response, submitter.status, { error: submitter.error });
          return;
        }
        if (!publicSharedImport) {
          const clearance = clearanceForGeneral(store, submitter.participant, 'contribute');
          if (clearance.outcome === 'refused') {
            send(response, 403, { error: clearance.explanation });
            return;
          }
        }

        const header = (name: string): string => {
          const raw = request.headers[name];
          if (raw === undefined || Array.isArray(raw)) return '';
          try { return decodeURIComponent(raw).trim(); } catch { return String(raw).trim(); }
        };
        const provenance = header('x-import-provenance') === 'external' ? 'external' : 'own';
        const declaredAuthor = header('x-import-author');
        if (provenance === 'external' && declaredAuthor === '') {
          send(response, 422, { error: 'una fuente de otra persona necesita autoría' });
          return;
        }
        const author = declaredAuthor || graph.participant(submitter.participant)?.name || submitter.participant;
        const importedDate = header('x-import-date');
        const tags = header('x-import-tags');

        /*
         * El título sale del documento, y si no, de su nombre.
         *
         * @invariant ImportNeverMergesIntoAnExistingPage: cuando el título ya
         * está tomado, la importación nace aparte y con un título que la
         * distingue. Escribir dentro de una página que alguien ya tenía es una
         * pérdida que no se deshace mirando el registro.
         */
        const wanted = header('x-import-title') || parsed.title || filename.replace(/\.[^.]+$/, '');
        let title = wanted;
        for (let attempt = 2; graph.pageTitled(title) !== undefined; attempt += 1) {
          title = `${wanted} (${attempt})`;
        }

        if (objectsRoot === null) {
          send(response, 500, { error: 'esta instancia no tiene almacén de objetos' });
          return;
        }
        const portable = portableMediaPath(filename);
        if (portable === null) {
          send(response, 422, { error: 'el nombre del archivo no se puede conservar' });
          return;
        }
        const objectHash = hashBytes(bytes);
        let assetPath = portable.path;
        const occupied = media.find((entry) => entry.path === assetPath);
        if (occupied !== undefined && occupied.hash !== objectHash) {
          const dot = portable.name.lastIndexOf('.');
          assetPath = dot < 1
            ? `../assets/${portable.name}-${objectHash.slice(0, 8)}`
            : `../assets/${portable.name.slice(0, dot)}-${objectHash.slice(0, 8)}${portable.name.slice(dot)}`;
        }
        const declaredMediaType = sniffMediaType(bytes) ??
          (mediaType !== '' && mediaType !== 'application/octet-stream' ? mediaType : mediaTypeFor(filename));

        const page = `page:${randomUUID()}`;
        const batch = `import:${randomUUID()}`;
        const changes: Change[] = [
          { kind: 'create_page', stableId: page, title, visibility: 'private' },
          { kind: 'set_property', page, propertyKey: propertyNames().kind, propertyValue: 'documento' },
          { kind: 'set_property', page, propertyKey: 'autor', propertyValue: author },
          { kind: 'set_property', page, propertyKey: 'procedencia', propertyValue: provenance === 'own' ? 'documento propio' : 'fuente externa' },
          { kind: 'set_property', page, propertyKey: 'archivo original', propertyValue: filename },
        ];
        if (parsed.extractionEngine !== undefined) {
          changes.push({ kind: 'set_property', page, propertyKey: 'motor de extracción', propertyValue: parsed.extractionEngine });
        }
        if (importedDate !== '') changes.push({ kind: 'set_property', page, propertyKey: 'fecha', propertyValue: importedDate });
        if (tags !== '') changes.push({ kind: 'set_property', page, propertyKey: 'etiquetas', propertyValue: tags });

        const attachment = `block:${randomUUID()}`;
        changes.push({
          kind: 'create_block', stableId: attachment, page, parent: null, position: 0,
          content: `[Archivo original: ${portable.name.replace(/[\[\]]/g, '')}](${assetPath.replace(/ /g, '%20')})`,
        });

        let extractionAsset: {
          path: string;
          hash: string;
          mediaType: string;
          filename: string;
          bytes: Buffer;
        } | null = null;
        if (parsed.extractionArtifact !== undefined) {
          const artifactPortable = portableMediaPath(parsed.extractionArtifact.filename);
          if (artifactPortable === null) {
            send(response, 422, { error: 'el nombre del artefacto de extracción no se puede conservar' });
            return;
          }
          const artifactHash = hashBytes(parsed.extractionArtifact.bytes);
          let artifactPath = artifactPortable.path;
          const artifactOccupied = media.find((entry) => entry.path === artifactPath);
          if (artifactOccupied !== undefined && artifactOccupied.hash !== artifactHash) {
            const dot = artifactPortable.name.lastIndexOf('.');
            artifactPath = dot < 1
              ? `../assets/${artifactPortable.name}-${artifactHash.slice(0, 8)}`
              : `../assets/${artifactPortable.name.slice(0, dot)}-${artifactHash.slice(0, 8)}${artifactPortable.name.slice(dot)}`;
          }
          extractionAsset = {
            path: artifactPath,
            hash: artifactHash,
            mediaType: parsed.extractionArtifact.mediaType,
            filename: artifactPortable.name,
            bytes: parsed.extractionArtifact.bytes,
          };
          changes.push({
            kind: 'create_block', stableId: `block:${randomUUID()}`, page, parent: null, position: 1,
            content: `[Extracción estructurada: ${artifactPortable.name.replace(/[\[\]]/g, '')}](${artifactPath.replace(/ /g, '%20')})`,
          });
        }

        /*
         * De profundidades a padres.
         *
         * El padre de un trozo es el último trozo de profundidad menor que vino
         * antes que él. `open` guarda, para cada profundidad, cuál es ese bloque;
         * un trozo más somero borra lo que colgaba de él, porque lo que venga
         * después ya no es hijo de aquello.
         */
        const open = new Map<number, string>();
        let rootPosition = extractionAsset === null ? 1 : 2;
        for (const piece of parsed.pieces) {
          const depth = Math.max(0, piece.depth);
          let parent: string | null = null;
          for (let above = depth - 1; above >= 0; above -= 1) {
            const found = open.get(above);
            if (found !== undefined) {
              parent = found;
              break;
            }
          }
          const block = `block:${randomUUID()}`;
          changes.push({
            kind: 'create_block', stableId: block, page, parent,
            position: parent === null ? rootPosition++ : Number.MAX_SAFE_INTEGER,
            content: piece.content,
          });
          open.set(depth, block);
          for (const level of [...open.keys()]) if (level > depth) open.delete(level);
        }

        const trial = graph.replayFromLog();
        const applied: Operation[] = [];
        for (const [at, change] of changes.entries()) {
          const outcome = trial.submitOperation({
            originId: `${batch}:${at}`,
            participant: submitter.participant,
            // @invariant ImportKeepsOperationalAuthorship: `import` nombra el
            // gesto humano; un agente conserva su canal derivado de identidad.
            channel: submitter.channel ?? 'import',
            change,
          });
          if (outcome.status !== 'applied') {
            send(response, 422, {
              error: outcome.status === 'duplicate' ? 'la importación ya existe' : outcome.reason,
            });
            return;
          }
          applied.push(outcome.operation);
        }

        const stored = putObject(objectsRoot, bytes);
        const storedExtraction = extractionAsset === null ? null : putObject(objectsRoot, extractionAsset.bytes);
        store.db.exec('BEGIN');
        try {
          recordMedia(store, {
            path: assetPath, hash: stored.hash, mediaType: declaredMediaType,
            byteSize: stored.byteSize, at: Date.now(), originalName: filename,
          });
          if (extractionAsset !== null && storedExtraction !== null) {
            recordMedia(store, {
              path: extractionAsset.path,
              hash: storedExtraction.hash,
              mediaType: extractionAsset.mediaType,
              byteSize: storedExtraction.byteSize,
              at: Date.now(),
              originalName: extractionAsset.filename,
            });
          }
          const authorization = authorizationForCredential(store, submitter.credential);
          for (const operation of applied) recordOperation(store, trial, operation, authorization);
          if (publicSharedImport && publicScopedSpace !== null) {
            includeManualPage(store, submitter.participant, publicScopedSpace, page);
          }
          store.db.exec('COMMIT');
          graph = trial;
          const held = media.findIndex((entry) => entry.path === assetPath);
          const entry = { path: assetPath, hash: stored.hash, mediaType: declaredMediaType, description: null, alternativeText: null };
          if (held < 0) media.push(entry);
          else media[held] = entry;
          if (extractionAsset !== null && storedExtraction !== null) {
            const extractionHeld = media.findIndex((candidate) => candidate.path === extractionAsset.path);
            const extractionEntry = {
              path: extractionAsset.path,
              hash: storedExtraction.hash,
              mediaType: extractionAsset.mediaType,
              description: null,
              alternativeText: null,
            };
            if (extractionHeld < 0) media.push(extractionEntry);
            else media[extractionHeld] = extractionEntry;
          }
        } catch (error) {
          store.db.exec('ROLLBACK');
          send(response, 500, {
            error: 'no se pudo persistir el documento; no se aplicó ningún cambio',
            detail: error instanceof Error ? error.message : String(error),
          });
          return;
        }

        send(response, 201, {
          page,
          title,
          blocks: parsed.pieces.length,
          format: parsed.format,
          losses: parsed.losses,
          extraction: parsed.extractionEngine === undefined ? null : {
            engine: parsed.extractionEngine,
            pages: parsed.pages ?? null,
            artifact: storedExtraction === null || extractionAsset === null
              ? null
              : { path: extractionAsset.path, url: `/media/${storedExtraction.hash}` },
          },
          asset: { path: assetPath, url: `/media/${stored.hash}` },
          scope: publicSharedImport && publicScopedSpace !== null
            ? { slug: publicScopedSpace.slug, name: publicScopedSpace.name }
            : null,
        });
      })().catch((error: unknown) => {
        send(response, 500, { error: error instanceof Error ? error.message : String(error) });
      }));
      return;
    }

    /*
     * Transcripción autónoma para una conversación. Conserva el audio y el
     * texto juntos, pero no inventa un bloque documental donde nadie habló.
     */
    if (request.method === 'POST' && /^\/recordings\/[^/]+\/transcript$/.test(path)) {
      const id = decodeURIComponent(path.split('/')[2] ?? '');
      const held = recordingById(store, id);
      if (held === null) { send(response, 404, { error: 'no such recording' }); return; }
      const territorialRefusal = recordingActionRefusal(held, 'edit');
      if (territorialRefusal !== null) { send(response, 403, { error: territorialRefusal }); return; }
      if (held.audioHash === null || objectsRoot === null) {
        send(response, 422, { error: 'esta grabación ya no tiene audio que transcribir' }); return;
      }
      const audio = readFileSync(objectPath(objectsRoot, held.audioHash));
      void (options.voiceConfiguration?.transcribe(audio) ?? transcribeAudio(audio)).then((outcome) => {
        if ('error' in outcome) { send(response, 502, outcome); return; }
        const kept = setTranscript(store, id, outcome.text);
        send(response, 200, { recording: kept, text: outcome.text });
      }).catch((error: unknown) => {
        send(response, 500, { error: error instanceof Error ? error.message : String(error) });
      });
      return;
    }

    /*
     * Transcribir escribe el texto del bloque.
     *
     * No deja una propuesta en un cajón que alguien tenga que aceptar: deja el
     * texto donde el texto va, por una operación ordinaria y firmada como lo que
     * es. Canal `authenticated_voice` con la evidencia de la grabación, que es lo
     * que el registro guardará de por vida sobre este texto.
     *
     * Volver a transcribir es esta misma ruta otra vez: reemplaza el texto y no
     * toca el audio.
     */
    if (request.method === 'POST' && /^\/recordings\/[^/]+\/transcribe$/.test(path)) {
      const id = decodeURIComponent(path.split('/')[2] ?? '');
      const held = recordingById(store, id);
      if (held === null) {
        send(response, 404, { error: 'no such recording' });
        return;
      }
      const territorialRefusal = recordingActionRefusal(held, 'edit');
      if (territorialRefusal !== null) { send(response, 403, { error: territorialRefusal }); return; }
      if (held.audioHash === null || objectsRoot === null) {
        send(response, 422, { error: 'esta grabación ya no tiene audio que transcribir' });
        return;
      }
      if (held.placedInBlock === null) {
        send(response, 422, { error: 'esta grabación no tiene bloque donde escribir' });
        return;
      }
      const block = held.placedInBlock;

      const audio = readFileSync(objectPath(objectsRoot, held.audioHash));
      void (options.voiceConfiguration?.transcribe(audio) ?? transcribeAudio(audio)).then((outcome) => {
        if ('error' in outcome) {
          send(response, 502, outcome);
          return;
        }
        try {
          const written = graph.submitOperation({
            // Cada transcripción es una operación distinta: volver a transcribir
            // no puede confundirse con un reenvío de la anterior.
            originId: `voice:${id}:${Date.now()}`,
            participant: owner.id,
            channel: 'authenticated_voice',
            evidence: held.evidence,
            change: { kind: 'edit_block', block, content: outcome.text },
          });
          if (written.status !== 'applied') {
            send(response, 422, { error: `no se pudo escribir la transcripción: ${written.status}` });
            return;
          }
          const failure = persist(written.operation);
          if (failure !== null) throw new Error(failure);
          setSpokenOrigin(store, block, id);
          const kept = setTranscript(store, id, outcome.text);
          send(response, 200, { recording: kept, block, text: outcome.text });
        } catch (error) {
          send(response, 500, {
            error: 'no se pudo escribir la transcripción',
            detail: error instanceof Error ? error.message : String(error),
          });
        }
      });
      return;
    }

    // Borrar el audio. En cualquier momento, transcrito o no, y sólo cuando se
    // pide exactamente eso. Exigir haber recorrido una cascada entera hacía a
    // Vera dueña de una grabación que no es suya.
    if (request.method === 'DELETE' && /^\/recordings\/[^/]+\/audio$/.test(path)) {
      const id = decodeURIComponent(path.split('/')[2] ?? '');
      const held = recordingById(store, id);
      if (held === null) { send(response, 404, { error: 'no such recording' }); return; }
      const refusal = recordingActionRefusal(held, 'edit');
      if (refusal !== null) { send(response, 403, { error: refusal }); return; }
      const outcome = discardAudio(store, id);
      send(response, 'error' in outcome ? 422 : 200, outcome);
      return;
    }

    if (request.method === 'POST' && /^\/recordings\/[^/]+\/audio\/restore$/.test(path)) {
      const id = decodeURIComponent(path.split('/')[2] ?? '');
      const held = recordingById(store, id);
      if (held === null) { send(response, 404, { error: 'no such recording' }); return; }
      const refusal = recordingActionRefusal(held, 'edit');
      if (refusal !== null) { send(response, 403, { error: refusal }); return; }
      const outcome = restoreAudio(store, id);
      if ('error' in outcome) return send(response, 422, outcome);
      if (objectsRoot === null || outcome.audioHash === null || !existsSync(objectPath(objectsRoot, outcome.audioHash))) {
        // No promete recuperación cuando sólo sobrevivió la ficha catalográfica.
        discardAudio(store, id);
        return send(response, 410, { error: 'los bytes de este audio ya no están en el almacén' });
      }
      send(response, 200, outcome);
      return;
    }

    /*
     * Quitar la grabación entera, y no sólo su audio.
     *
     * Faltaba. `DELETE …/audio` suelta los bytes y deja la fila, y no había
     * ninguna ruta que borrara una grabación: una que perdiera su bloque quedaba
     * en la lista de voz sin lugar para siempre, porque nada podía sacarla de
     * ahí. Desde ahora el bloque se lleva la suya al morir, y esto queda para lo
     * que haya que barrer de antes.
     */
    if (request.method === 'DELETE' && /^\/recordings\/[^/]+$/.test(path)) {
      const id = decodeURIComponent(path.split('/')[2] ?? '');
      const held = recordingById(store, id);
      if (held === null) { send(response, 404, { error: 'no such recording' }); return; }
      const refusal = recordingActionRefusal(held, 'edit');
      if (refusal !== null) { send(response, 403, { error: refusal }); return; }
      const outcome = removeRecording(store, id);
      send(response, 'error' in outcome ? 404 : 200, outcome);
      return;
    }

    // Dónde queda una grabación en la escritura. Se puede dar o quitar mientras
    // no se haya asentado; después el lugar es el de su contenido.
    if (request.method === 'POST' && /^\/recordings\/[^/]+\/place$/.test(path)) {
      const id = decodeURIComponent(path.split('/')[2] ?? '');
      const held = recordingById(store, id);
      if (held === null) { send(response, 404, { error: 'no such recording' }); return; }
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: { block?: unknown } = {};
        try {
          if (chunks.length > 0) body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          send(response, 400, { error: 'the body must be JSON' });
          return;
        }
        const block = typeof body.block === 'string' && body.block !== '' ? body.block : null;
        const sourceRefusal = recordingActionRefusal(held, 'edit');
        const target = block === null ? null : (graph.block(block) ?? null);
        const targetRefusal = target === null ? generalActionRefusal('edit') : pageActionRefusal(target.page, 'edit');
        const refusal = sourceRefusal ?? targetRefusal;
        if (refusal !== null) { send(response, 403, { error: refusal }); return; }
        const outcome = placeRecording(store, id, block);
        send(response, 'error' in outcome ? 422 : 200, outcome);
      });
      return;
    }

    // La presentación recordada de quien pregunta.
    //
    // @guarantee RememberedSessionPresentation: va con el participante y no con
    // el navegador, para que ajustar el sistema de diseño en una máquina no haya
    // que repetirlo en la siguiente.
    // Los modelos que esta instalación puede usar para procesar.
    //
    // Sólo sale identidad presentable y procedencia. Las rutas locales y las
    // credenciales remotas no atraviesan esta frontera.
    if (request.method === 'GET' && path === '/processing/models') {
      send(response, 200, { models: await processingModels() });
      return;
    }

    /*
     * PICTOS se deja ver como tres transformaciones encadenables. Cada una
     * recibe el bloque aceptado anterior; ninguna es una estación escondida de
     * la siguiente.
     */
    if (request.method === 'POST' && path === '/processes/pictos/understand') {
      let body: Record<string, unknown>;
      try { body = await readSmallJson(16 * 1024); }
      catch { send(response, 400, { error: 'the body must be small JSON' }); return; }
      const input = typeof body['input'] === 'string' ? body['input'].trim() : '';
      const model = typeof body['model'] === 'string' ? body['model'] : undefined;
      if (input === '' || input.length > 1_200) {
        send(response, 422, { error: 'Comprender necesita una frase de hasta 1.200 caracteres' });
        return;
      }
      const made = await understandPictos(input, { ...(model === undefined ? {} : { model }) });
      send(response, 'error' in made ? 503 : 200, made);
      return;
    }

    if (request.method === 'POST' && path === '/processes/pictos/arrange') {
      let body: Record<string, unknown>;
      try { body = await readSmallJson(16 * 1024); }
      catch { send(response, 400, { error: 'the body must be small JSON' }); return; }
      const meaning = validatePictosMeaning(jsonFromProcessBlock(
        typeof body['input'] === 'string' ? body['input'] : '',
      ));
      const model = typeof body['model'] === 'string' ? body['model'] : undefined;
      if (meaning === null) {
        send(response, 422, { error: 'Componer necesita la salida JSON aceptada de Comprender' });
        return;
      }
      const made = await arrangePictos(meaning, { ...(model === undefined ? {} : { model }) });
      send(response, 'error' in made ? 503 : 200, made);
      return;
    }

    if (request.method === 'POST' && path === '/processes/pictos/produce') {
      let body: Record<string, unknown>;
      try { body = await readSmallJson(16 * 1024); }
      catch { send(response, 400, { error: 'the body must be small JSON' }); return; }
      const plan = validatePictosPlan(jsonFromProcessBlock(
        typeof body['input'] === 'string' ? body['input'] : '',
      ));
      if (plan === null) {
        send(response, 422, { error: 'Producir necesita la salida JSON aceptada de Componer' });
        return;
      }
      const made = composePictos(plan);
      send(response, 200, { content: made.content, plan: made.plan, svg: made.svg });
      return;
    }

    /*
     * Primer proceso generativo visible: el modelo propone sólo un plan
     * pictográfico acotado. El servidor valida el vocabulario y compone el SVG;
     * ningún texto del modelo se ejecuta ni escribe por sí mismo en el grafo.
     */
    if (request.method === 'POST' && path === '/processes/pictos/generate') {
      const chunks: Buffer[] = [];
      let bytes = 0;
      let refused = false;
      request.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 16 * 1024) refused = true;
        else chunks.push(chunk);
      });
      request.on('end', () => {
        if (refused) {
          send(response, 413, { error: 'la entrada del proceso es demasiado grande' });
          return;
        }
        let body: { input?: unknown; model?: unknown };
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
        } catch {
          send(response, 400, { error: 'the body must be JSON' });
          return;
        }
        const input = typeof body.input === 'string' ? body.input.trim() : '';
        const model = typeof body.model === 'string' && body.model !== '' ? body.model : undefined;
        if (input === '') {
          send(response, 422, { error: 'una frase vacía no puede volverse pictograma' });
          return;
        }
        if (input.length > 1_200) {
          send(response, 422, { error: 'el ejemplo admite frases de hasta 1.200 caracteres' });
          return;
        }
        void generatePictos(input, { ...(model === undefined ? {} : { model }) }).then((made) => {
          if ('error' in made) {
            send(response, 503, made);
            return;
          }
          send(response, 200, {
            content: made.content,
            plan: made.plan,
            svg: made.svg,
          });
        }).catch((error: unknown) => {
          send(response, 500, {
            error: error instanceof Error ? error.message : 'el proceso generativo falló',
          });
        });
      });
      return;
    }

    /*
     * La persona puede corregir la lectura propuesta sin escribir JSON ni
     * volver a invocar al modelo. Se valida el mismo contrato y Vera recompone
     * el SVG; el navegador nunca entrega código ejecutable como plan.
     */
    if (request.method === 'POST' && path === '/processes/pictos/compose') {
      const chunks: Buffer[] = [];
      let bytes = 0;
      let refused = false;
      request.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 16 * 1024) refused = true;
        else chunks.push(chunk);
      });
      request.on('end', () => {
        if (refused) {
          send(response, 413, { error: 'el plan pictográfico es demasiado grande' });
          return;
        }
        let body: { plan?: unknown };
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
        } catch {
          send(response, 400, { error: 'the body must be JSON' });
          return;
        }
        const plan = validatePictosPlan(body.plan);
        if (plan === null) {
          send(response, 422, { error: 'el ajuste no forma un plan pictográfico válido' });
          return;
        }
        const made = composePictos(plan);
        send(response, 200, { content: made.content, plan: made.plan, svg: made.svg });
      });
      return;
    }

    /*
     * Ejecutor declarativo común. El bloque proporciona ruta, cuerpo y lectura
     * de respuesta; la instalación resuelve el nombre de conexión a un único
     * host y una credencial que jamás atraviesa esta frontera.
     */
    if (request.method === 'POST' && path === '/processes/http-json') {
      let body: Record<string, unknown>;
      try { body = await readSmallJson(256 * 1024); }
      catch { send(response, 400, { error: 'the body must be small JSON' }); return; }
      const connectionName = typeof body['connection'] === 'string' ? body['connection'] : '';
      const connection = options.processConnections?.[connectionName];
      if (connection === undefined) {
        send(response, 422, { error: `conexión de proceso no disponible: ${connectionName || 'sin nombre'}` });
        return;
      }
      const remotePath = typeof body['path'] === 'string' ? body['path'] : '';
      if (body['method'] !== 'POST' || body['body'] === undefined) {
        send(response, 422, { error: 'la declaración remota necesita método POST y cuerpo JSON' });
        return;
      }
      const made = await runRemoteProcess(connection, {
        path: remotePath,
        method: 'POST',
        body: body['body'],
      });
      send(response, 'error' in made ? 503 : 200, made);
      return;
    }

    // Procesar una página: leerla y decir qué se ve en ella.
    //
    // Deliberado y sobre una página concreta, nunca de oficio. Salen
    // proposiciones y ninguna decisión: no escribe contenido, no cambia una
    // propiedad y no asienta un tipo.
    if (request.method === 'POST' && /^\/pages\/[^/]+\/process$/.test(path)) {
      const id = decodeURIComponent(path.split('/')[2] ?? '');
      const page = graph.page(id) ?? graph.pageTitled(id);
      if (page === undefined) {
        send(response, 404, { error: 'no such page' });
        return;
      }
      const territorialRefusal = pageActionRefusal(page.id, 'edit');
      if (territorialRefusal !== null) { send(response, 403, { error: territorialRefusal }); return; }
      if (isSpecialPage(page.id)) {
        send(response, 422, {
          error: 'una página especial gobierna Vera y no se procesa automáticamente',
        });
        return;
      }
      const requestedModel = url.searchParams.get('model') ?? undefined;
      const withoutModel = requestedModel === 'none';
      const availableModels = await processingModels();
      const chosenModel = withoutModel
        ? undefined
        : requestedModel === undefined
        ? availableModels[0]
        : availableModels.find((model) => model.id === requestedModel);
      if (requestedModel !== undefined && !withoutModel && chosenModel === undefined) {
        send(response, 422, { error: 'ese modelo no está disponible en esta instalación' });
        return;
      }

      const text = graph
        .blocksOf(page.id)
        .map((block) => block.content)
        .join('\n');

      // La ontología estructurada manda. La lista antigua se conserva como
      // respaldo para corpus que todavía no migraron sus páginas especiales.
      // @invariant DefaultsLiveInTheCode.
      const objects = declaredObjects();
      const ontologyProperties = declaredProperties();
      const ontology = graph
        .pages()
        .find((candidate) =>
          graph
            .propertiesOf(candidate.id)
            .some((property) => property.key === 'special-kind' && property.value === 'ontology'),
        );
      const vocabulary = objects.length > 0
        ? objects.map((object) => object.name)
        : ontology === undefined
          ? STARTER_TYPES
          : (() => {
              // Los tipos son los hijos del bloque que los encabeza. Se leen del
              // texto porque la página es la fuente: si dice otra cosa mañana,
              // mañana rige otra cosa.
              const heading = graph
                .blocksOf(ontology.id)
                .find((block) => opens(block.content, /^Tipos iniciales/i));
              if (heading === undefined) return STARTER_TYPES;
              const listed = graph
                .blocksOf(ontology.id)
                .filter((block) => block.parent === heading.stableId)
                .flatMap((block) => block.content.split('·'))
                .map((word) => word.trim())
                .filter((word) => word !== '' && word.length < 40 && !word.includes(' a propósito'));
              return listed.length > 0 ? listed : STARTER_TYPES;
            })();

      /*
       * El vocabulario conceptual se recupera desde Vera, no desde el modelo.
       *
       * Se prepara un catálogo con identidad estable y evidencia barata: uso
       * como `concepto`, enlaces entrantes, vínculo desde esta página y una
       * glosa tomada de su primer bloque. Para cada pase se ordena de nuevo por
       * afinidad con ese texto; Qwen ve como máximo 24 candidatos, no dos mil.
       */
      const topicName = propertyNames().topic;
      const uses = new Map<string, number>();
      for (const observed of graph.observedValuesOf(topicName)) {
        const held = graph.pageTitled(observed.value);
        if (held !== undefined) uses.set(held.id, (uses.get(held.id) ?? 0) + observed.uses);
      }
      const linked = new Set(
        graph.links()
          .filter((link) => link.sourcePage === page.id && link.target !== null)
          .map((link) => link.target!),
      );
      const conceptPool: ConceptCandidate[] = graph.pages()
        // Una página relacionada no es por eso un concepto. Sólo entra en este
        // vocabulario si el corpus ya la usó como respuesta de `concepto`; los
        // enlaces sirven para ordenar dentro del vocabulario, no para convertir
        // personas, fechas y proyectos en temas por accidente.
        .filter((candidate) => isReadablePage(candidate.id) && candidate.id !== page.id && (uses.get(candidate.id) ?? 0) > 0)
        .map((candidate) => {
          const first = graph.blocksOf(candidate.id)
            .find((block) => block.content.trim() !== '')?.content
            .replace(/\s+/g, ' ')
            .slice(0, 140) ?? null;
          return {
            id: candidate.id,
            title: candidate.title,
            uses: uses.get(candidate.id) ?? 0,
            backlinks: graph.backlinks(candidate.id).length,
            linked: linked.has(candidate.id),
            excerpt: first,
          };
        });

      /*
       * Procesar se cuenta mientras pasa, no al terminar.
       *
       * Antes era una sola respuesta al final: leer una página con veinte
       * enlaces y un modelo local tarda, y en todo ese rato la interfaz decía
       * «leyendo…» sin más. Quien mira no puede distinguir eso de algo colgado,
       * y lo que hace entonces es volver a pulsar.
       *
       * Se transmite en NDJSON —una línea por hecho, según ocurre— porque lo que
       * hace falta no es una barra que avanza sino saber qué está haciendo: qué
       * dirección está consultando ahora, cuál no contestó, si el modelo local
       * está ahí. Esa es la verbosidad que sirve.
       */
      response.writeHead(200, {
        'content-type': 'application/x-ndjson; charset=utf-8',
        'cache-control': 'no-store',
      });
      const say = (event: Record<string, unknown>): void => {
        response.write(`${JSON.stringify(event)}\n`);
      };

      const blocks = graph.blocksOf(page.id);
      say({ step: 'reading', blocks: blocks.length, chars: text.length });
      say({
        step: 'model_selected',
        model: chosenModel?.name ?? null,
        provider: chosenModel?.provider ?? null,
      });

      // Dónde vive cada dirección, para poder proponer el arreglo sobre el
      // bloque que la lleva y no sobre la página entera.
      const holder = (url: string): { block: string; content: string } | null => {
        // Sobre un bloque que la puesta en forma acaba de rehacer no se propone
        // nada: el texto que esta sugerencia arreglaría ya no es el suyo.
        const found = blocks.find(
          (block) => !remade.has(block.stableId) && block.content.includes(url),
        );
        return found === undefined ? null : { block: found.stableId, content: found.content };
      };

      /*
       * La forma de la página se lee primero, y se dice antes que nada.
       *
       * Ver specs/page-processing.allium. Son dos preguntas distintas —qué forma
       * tiene esto, y de qué trata— y hasta ahora iban juntas: el modelo recibía
       * todos los bloques concatenados con saltos de línea, sin identidades, sin
       * padres y sin posiciones. Para quien lo recibía no había documento, había
       * una sábana de texto, y de ahí salía que ninguna propuesta sobre la
       * estructura pudiera apuntar a nada.
       *
       * Esta mitad se contesta contando: no tiene modelo, no tiene red, no tiene
       * azar y no se trunca. Por eso ocurre aquí, síncrona, antes de esperar a
       * nadie —@invariant StructureIsReportedBeforeTheModelAnswers— y por eso
       * sigue estando aunque no haya modelo local instalado
       * —@invariant ItWorksWithoutAModel—, que hasta hoy se perdía con él sin
       * ninguna razón.
       *
       * @invariant ReadingDecidesNothing: esto describe la página y no la cambia.
       * Lo que se hace con lo encontrado sigue siendo una pregunta abierta, y las
       * observaciones viajan como observaciones y no como sugerencias aplicables.
       */
      const structure = readStructure(blocks);
      say({
        step: 'structure',
        summary: describeStructure(structure),
        blocks: structure.units.length,
        sections: structure.sections.filter((section) => section.heading !== null).length,
        chars: structure.chars,
        observations: structure.observations,
      });

      /*
       * La puesta en forma, que ocurre sin preguntar.
       *
       * Es la Fase B de «VERA — Procesamiento automático de páginas»: partir
       * párrafos largos, marcar títulos implícitos, enderezar jerarquías
       * torcidas, separar unidades pegadas y borrar los huecos. Ninguna añade ni
       * quita sentido, y por eso pueden aplicarse solas.
       *
       * El plan se calcula aquí y lo aplica el cliente, operación por operación,
       * contra POST /operations. No porque sea más cómodo: es que la única
       * entrada de escritura de Vera es ésa, y un endpoint de lectura que además
       * escribiera en la base abriría una segunda puerta que después nadie
       * audita. Así cada paso lleva su autoría, su canal y su secuencia, como
       * cualquier edición hecha a mano.
       */
      const plan = planTabularity(page.id, blocks, structure);
      say({
        step: 'plan',
        did: describePlan(plan.steps),
        changes: plan.steps.map((step) => step.change),
      });

      /*
       * El sentido de la página se lee de la página, no de su principio.
       *
       * Hasta ahora se le daban al modelo los primeros tres mil caracteres y el
       * resultado se presentaba como la lectura de la página: para una nota es
       * la nota, para una transcripción de dos horas es el saludo del principio.
       * Ahora la página se reparte en pases del tamaño que el modelo aguanta
       * —cortados por las secciones que la lectura estructural ya encontró—, se
       * lee cada uno, y lo que dijeron se junta contando.
       *
       * @invariant TheBeginningIsNotThePage y @invariant WhatDidNotFitIsCounted,
       * de specs/page-processing.allium: si el tope de pases deja algo fuera, se
       * cuenta y aparece en `notDone`.
       */
      const contentOf = new Map(blocks.map((block) => [block.stableId, block.content]));
      const reparto = readingPasses(structure, contentOf, {
        chars: READABLE_CHARS,
        passes: MOST_PASSES,
      });

      const asked: Promise<{ reading: Reading; hierarchy: { changes: Change[]; explanation: string }; notDone: string[] }> = (async () => {
        const notDone: string[] = [];
        // Sin modelo no se pregunta ocho veces para fallar ocho veces: se dice
        // una. @invariant TheModelIsLocalOrThereIsNone.
        const presence = withoutModel
          ? { ready: false, binary: null, model: null }
          : await modelPresence(chosenModel?.id);
        if (!presence.ready) {
          say({ step: 'model', state: 'failed', why: 'no hay un modelo disponible' });
          return {
            reading: { types: [], existingConcepts: [], newConcepts: [] },
            hierarchy: { changes: [], explanation: '' },
            notDone: [...notDone, 'no hay un modelo disponible'],
          };
        }
        if (reparto.left > 0) {
          notDone.push(
            `el modelo leyó ${reparto.passes.length} partes de la página y ${reparto.left} caracteres quedaron sin leer`,
          );
        }

        const readings: Reading[] = [];
        for (const pass of reparto.passes) {
          say({
            step: 'model',
            state: 'asking',
            pass: pass.ordinal,
            of: reparto.passes.length,
            section: pass.title,
          });
          const candidates = relevantConcepts(`${page.title}\n${pass.title}\n${pass.text}`, conceptPool);
          const understood = await readPage(page.title, pass.text, vocabulary, {
            objects,
            properties: ontologyProperties,
            candidates,
          }, chosenModel?.id);
          if ('error' in understood) {
            // Una respuesta ilegible puede ser propia de este pase y deja
            // aprovechar los demás. Un freno de la ejecución —memoria, modelo
            // ocupado o ausente— no va a cambiar al preguntar la sección
            // siguiente: se dice una vez y se deja de insistir.
            say({ step: 'model', state: 'failed', why: understood.error, pass: pass.ordinal });
            notDone.push(`la parte ${pass.ordinal} de la página no se pudo leer: ${understood.error}`);
            if (understood.fatal === true) break;
            continue;
          }
          readings.push(understood);
        }

        const reading = mergeReadings(readings);
        if (readings.length > 0) {
          say({
            step: 'model',
            state: 'done',
            types: reading.types,
            existingConcepts: reading.existingConcepts,
            newConcepts: reading.newConcepts,
          });
        }
        let hierarchy = { changes: [] as Change[], explanation: '' };
        if (readings.length > 0 && structure.observations.some((one) => one.defect === 'flat_list')) {
          say({ step: 'model', state: 'structuring' });
          const proposed = await proposeHierarchy(page.title, blocks, chosenModel?.id);
          if ('error' in proposed) {
            notDone.push(`la estructura latente no se pudo proponer: ${proposed.error}`);
            say({ step: 'model', state: 'structure_failed', why: proposed.error });
          } else {
            const remade = new Set(plan.touched);
            hierarchy = {
              ...proposed,
              changes: proposed.changes.filter(
                (change) =>
                  change.kind === 'move_block' &&
                  !remade.has(change.block) &&
                  (change.parent === null || !remade.has(change.parent)),
              ),
            };
            say({ step: 'model', state: 'structured', moves: hierarchy.changes.length });
          }
        }
        return { reading, hierarchy, notDone };
      })();

      const followed = readLinks(text, {}, (link, done, total) => {
        say({ step: 'link', done, total, url: link.url, title: link.title, kind: link.kind, unreachable: link.unreachable });
      });

      /*
       * Lo que esta página nombra y el corpus ya tiene.
       *
       * Una captura habla de una persona, de un taller o de un proyecto que en
       * Vera ya son páginas, y no las enlaza: queda escrita y no queda
       * encontrable. Desde el otro lado no se llega en absoluto, porque los
       * enlaces entrantes de esa página no la mencionan.
       *
       * Se busca contando y no con el modelo, así que ocurre aquí mismo, sin
       * esperar a nadie y esté o no instalado el binario. Lo que sale son
       * proposiciones: un nombre escrito en una frase no siempre es una
       * referencia a la página que se llama igual, y eso lo decide quien lee.
       */
      const known = graph.pages().filter((one) => isReadablePage(one.id)).map((one) => ({
        id: one.id,
        title: one.title,
        backlinks: graph.backlinks(one.id).length,
      }));
      /*
       * Lo que la forma tocó no se propone en la misma vuelta.
       *
       * Una sugerencia de enlace nombra un bloque y el texto que ese bloque
       * decía; si el plan acaba de partirlo o de marcarlo, ese texto ya no es el
       * suyo, y aplicar la sugerencia encima lo devolvería a como estaba. Se
       * calla y vuelve a proponerse la próxima vez, cuando la página se lea tal
       * como quedó.
       */
      const remade = new Set(plan.touched);
      const settled = blocks
        .filter((block) => !remade.has(block.stableId))
        .map((block) => ({ stableId: block.stableId, content: block.content }));

      /*
       * También se busca en la forma que el plan acaba de declarar.
       *
       * Antes, partir un bloque y proponer un enlace sobre él eran mutuamente
       * excluyentes: la mención se callaba para no volver a escribir el texto
       * monolítico encima de los bloques nuevos. Las unidades estructuradas ya
       * nacen con identidad estable, así que se puede proponer sobre su destino
       * verdadero en esta misma vuelta. El último `edit_block` gana y lo que el
       * plan elimina no vuelve a entrar.
       */
      const projected = new Map<string, string>();
      const removed = new Set<string>();
      for (const step of plan.steps) {
        const change = step.change;
        if (change.kind === 'edit_block') projected.set(change.block, change.content);
        if (change.kind === 'remove_block') removed.add(change.block);
        if (change.kind === 'create_block' && change.stableId !== undefined) {
          projected.set(change.stableId, change.content);
        }
      }
      const afterPlan = [...projected]
        .filter(([stableId]) => !removed.has(stableId))
        .map(([stableId, content]) => ({ stableId, content }));
      const mentions = mentionsOf([...settled, ...afterPlan], known, { self: page.id });

      say({
        step: 'mentions',
        found: mentions.length,
        titles: mentions.map((mention) => mention.title),
      });

      void Promise.all([followed, asked]).then(([linked, understood]) => {
        // @invariant TheModelIsLocalOrThereIsNone y @guarantee
        // ProcessingSaysWhatItDidAndWhatItCouldNot: lo que no se pudo hacer se
        // dice, porque un resultado parcial callado se lee como uno completo.
        const notDone = [...linked.notDone, ...understood.notDone];

        say({
          step: 'done',
          page: page.id,
          /*
           * Cómo llama este corpus a lo que se va a proponer.
           *
           * Viaja con el resultado en vez de que el cliente se sepa las palabras:
           * quien escribe en otra lengua no tiene por qué recibir sugerencias que
           * escriban `type` en sus páginas.
           */
          names: propertyNames(),
          // La estructura viaja también en el final, para que quien reciba el
          // resultado entero no tenga que haber ido guardando los pasos.
          structure: {
            blocks: structure.units.length,
            sections: structure.sections.length,
            chars: structure.chars,
            observations: structure.observations,
          },
          links: linked.links.map((link) => ({ ...link, ...(holder(link.url) ?? { block: null, content: null }) })),
          types: understood.reading.types,
          /*
           * Cada concepto dice si el corpus ya lo tiene.
           *
           * Un concepto que ya es una página del grafo une esta página a lo que
           * hay; uno que no, abre un nombre nuevo. Son dos cosas distintas y
           * quien revisa tiene que poder distinguirlas de un vistazo: aceptar
           * «diseño» cuando existe «Diseño» y no unirlos parte en dos un
           * vecindario que era uno.
           *
           * Se dice y no se decide: el valor que se propone es el título tal
           * como la página existente se llama, para que aceptar una y aceptar la
           * otra lleven al mismo sitio.
           */
          concepts: [
            ...understood.reading.existingConcepts.map((id) => ({ id, value: null as string | null })),
            ...understood.reading.newConcepts.map((value) => ({ id: null, value })),
          ]
            .map(({ id, value }) => {
              // Una identidad elegida entre candidatos se resuelve por ID. Un
              // nombre nuevo aún puede coincidir exactamente con una página
              // creada entre la recuperación y este cierre; entonces se une.
              const held = id === null ? graph.pageTitled(value ?? '') : graph.page(id);
              return {
                value: held?.title ?? value ?? '',
                page: held?.id ?? null,
                backlinks: held === undefined ? 0 : graph.backlinks(held.id).length,
              };
            })
            // Una página no trata de sí misma. El modelo lo propone a menudo
            // —lee «Amy Pavel» en el título y en cada línea— y aceptarlo sólo
            // añade un valor que no separa esta página de ninguna otra.
            .filter((concept) => concept.page !== page.id),
          mentions: mentions.map((mention) => ({
            title: mention.title,
            page: mention.page,
            block: mention.block,
            content: mention.content,
            next: mention.next,
            written: mention.written,
            backlinks: mention.backlinks,
          })),
          hierarchy: understood.hierarchy,
          notDone,
        });
        response.end();
      });
      return;
    }

    // Las páginas que gobiernan a Vera.
    //
    // @invariant SpecialityIsDeclaredNotGuessed: una página es especial porque
    // lo dice en una propiedad que cualquiera puede leer y cambiar. Vera no
    // guarda una lista privada de títulos que trata distinto, porque una regla
    // que no se puede leer del corpus es una regla contra la que el corpus no se
    // puede auditar.
      /*
       * Las conexiones con servicios de fuera, con lo que se puede saber de
       * ellas sin abrir ninguna.
       *
       * El estado es derivado y no está escrito en ninguna parte: si hay clave
       * lo dice la tabla de secretos, cuándo se usó por última vez también, y
       * cuántas páginas vinieron de ahí se cuenta mirando el corpus. Escribirlo
       * en la página sería tener dos sitios diciendo lo mismo.
       */
      /*
       * De qué está hecho este corpus: sus propiedades y sus objetos.
       *
       * Sale de las dos páginas que lo declaran, leídas cada vez y no cacheadas:
       * se editan como cualquier otra página y cambiarlas no debería pedir
       * reiniciar. Ver specs/controlled-ontology.allium.
       */
      if (request.method === 'GET' && path === '/ontology/axiom-impact') {
        const targetKind = url.searchParams.get('targetKind');
        if (targetKind !== 'field' && targetKind !== 'object') {
          send(response, 400, { error: 'targetKind debe ser field u object' });
          return;
        }
        const impact = propertyAxiomImpact({
          object: url.searchParams.get('object') ?? '',
          property: url.searchParams.get('property') ?? '',
          many: url.searchParams.get('many') === 'true',
          targetKind,
          target: url.searchParams.get('target') ?? '',
        }, isReadablePage);
        if (impact === null) {
          send(response, 400, { error: 'el axioma está incompleto o usa un tipo desconocido' });
          return;
        }
        send(response, 200, impact);
        return;
      }

      if (request.method === 'GET' && path === '/ontology/relation-impact') {
        const impact = relationAxiomImpact({
          name: url.searchParams.get('name') ?? '',
          inverse: url.searchParams.get('inverse') ?? '',
          domain: url.searchParams.get('domain') ?? '',
          range: url.searchParams.get('range') ?? '',
        }, isReadablePage);
        if (impact === null) {
          send(response, 400, { error: 'la relación está incompleta' });
          return;
        }
        send(response, 200, impact);
        return;
      }

      if (request.method === 'POST' && path === '/ontology/axiom-dictation') {
        if (publicAccess) {
          send(response, 403, { error: 'el dictado axiomático pertenece a la biblioteca privada' });
          return;
        }
        const chunks: Buffer[] = [];
        let bytes = 0;
        let tooLarge = false;
        request.on('data', (chunk: Buffer) => {
          bytes += chunk.byteLength;
          if (bytes > 16 * 1024 * 1024) {
            tooLarge = true;
            return;
          }
          chunks.push(chunk);
        });
        request.on('end', () => {
          if (tooLarge) {
            send(response, 413, { error: 'el dictado supera 16 MiB' });
            return;
          }
          const audio = Buffer.concat(chunks);
          if (audio.byteLength === 0) {
            send(response, 400, { error: 'no llegó audio' });
            return;
          }
          void (options.transcribe?.(audio) ?? options.voiceConfiguration?.transcribe(audio) ?? transcribeAudio(audio))
            .then((outcome) => {
              if ('error' in outcome) {
                send(response, 502, outcome);
                return;
              }
              send(response, 200, { text: outcome.text, persisted: false });
            }).catch((error: unknown) => {
              send(response, 500, { error: error instanceof Error ? error.message : String(error) });
            });
        });
        return;
      }

      if (request.method === 'GET' && path.startsWith('/ontology/properties/') && path.endsWith('/rename')) {
        const blockId = decodeURIComponent(
          path.slice('/ontology/properties/'.length, -'/rename'.length),
        );
        const next = (url.searchParams.get('to') ?? '').trim();
        const language = (url.searchParams.get('language') ?? 'es').trim().toLowerCase();
        if (next === '') {
          send(response, 400, { error: 'el nuevo rótulo no puede quedar vacío' });
          return;
        }
        if (language === '') {
          send(response, 400, { error: 'el idioma del rótulo no puede quedar vacío' });
          return;
        }
        const impact = propertyRenameImpact(blockId, next, language);
        if (impact === null) {
          send(response, 404, { error: 'no existe esa declaración de propiedad' });
          return;
        }
        send(response, 200, impact);
        return;
      }

      if (path === '/ontology') {
        /*
         * Cuántas veces usa el corpus cada clave, declarada o no.
         *
         * Se cuenta una vez y sirve para las dos listas. Que una propiedad esté
         * declarada no dice que se use —de las treinta y tres de este corpus,
         * diecisiete no aparecen ni una vez— y no decirlo dejaba a quien pone
         * una propiedad eligiendo entre nombres que pesan igual en la pantalla y
         * no pesan igual en la memoria.
         *
         * Sin mirar las páginas que gobiernan: `campo::`, `papel::`,
         * `propiedades::` son la gramática con que se declara, no propiedades
         * del corpus, y contarlas sería pedirle a la ontología que se declare a
         * sí misma para siempre.
         *
         * Se reconocen por llevar `special-kind` y no por una lista de clases
         * escrita aquí. @invariant SpecialityIsDeclaredNotGuessed: la lista
         * enumeraba cinco clases y `governing` devuelve la primera de cada una,
         * así que la página de un servicio —y la segunda de cualquier clase que
         * llegue a tener dos— quedaba fuera, y su `special-kind::` y su
         * `servicio::` se contaban como propiedades del corpus.
         */
        const usesByKey = (): Map<string, number> => {
          const counted = new Map<string, number>();
          const governed = new Set(
            graph
              .pages()
              .filter((page) =>
                graph.propertiesOf(page.id).some((property) => property.key === SPECIAL_KIND),
              )
              .map((page) => page.id),
          );
          const subjects = [
            ...graph.pages().filter((one) => isReadablePage(one.id)).map((one) => one.id),
            ...graph
              .allBlocks()
              .filter((one) => isReadablePage(one.page) && !governed.has(one.page))
              .map((one) => one.stableId),
          ].filter((one) => !governed.has(one));
          /*
           * Tal como está escrita, sin bajarla a minúsculas.
           *
           * `Estado` y `estado` conviven en este corpus, y unirlas aquí
           * escondería justamente lo que hay que ver: dos formas de la misma
           * palabra es una decisión que alguien puede tomar, y no la puede tomar
           * quien no las ve separadas.
           */
          for (const subject of subjects) {
            for (const property of graph.propertiesOf(subject)) {
              const key = property.key.trim();
              if (key === '') continue;
              counted.set(key, (counted.get(key) ?? 0) + 1);
            }
          }
          return counted;
        };

        const counted = usesByKey();
        const declaredNow = declaredProperties();

        // Lo declarado sí suma sus variantes: una propiedad declarada es una
        // sola, y cuántas veces se usó es cuántas veces se usó, se escribiera
        // con mayúscula o sin ella.
        const usesOf = (definition: (typeof declaredNow)[number]): number => {
          const wanted = new Set([
            definition.name,
            ...Object.values(definition.labels),
          ].map((name) => name.trim().toLowerCase()));
          let total = 0;
          for (const [key, uses] of counted) if (wanted.has(key.toLowerCase())) total += uses;
          return total;
        };

        send(response, 200, {
          properties: declaredNow.map((one) => ({ ...one, uses: usesOf(one) })),
          objects: declaredObjects(),
          relations: declaredRelations(),
          names: propertyNames(),
          fields: FIELD_KINDS,
          /*
           * Y las que el corpus usa sin haberlas declarado.
           *
           * No es un reproche: casi todo lo que hay en un corpus vivo llegó sin
           * pedir permiso, y declarar es una decisión que se toma después. Está
           * aquí para que esa decisión se pueda tomar mirando, en vez de tener
           * que acordarse de qué se escribió alguna vez.
           *
           * Van todas y no las sesenta primeras. Se recortaban, y el recorte se
           * notaba justo donde más duele: al poner una propiedad, donde lo que
           * uno busca suele ser precisamente una de las que escribió pocas veces
           * y no recuerda cómo deletreó. El tope que queda es un seguro contra
           * un corpus enfermo, no un criterio.
           */
          undeclared: [...counted]
            .filter(([key]) => propertyDeclarationForKey(declaredNow, key) === undefined)
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'))
            .slice(0, 500)
            .map(([key, uses]) => ({ key, uses })),
        });
        return;
      }

      /*
       * La historia de un bloque: todo lo que dijo, y cuándo.
       *
       * Sale del registro, doblando su propia historia desde que nació. No hay
       * nada que guardar para esto —ya estaba guardado— y aun así no había forma
       * de mirarlo sin abrir la base de datos. Un corpus que promete que nada se
       * pierde tiene que poder enseñarlo, o la promesa hay que creérsela.
       */
      if (path.startsWith('/blocks/') && path.endsWith('/history')) {
        const id = decodeURIComponent(path.slice('/blocks/'.length, -'/history'.length));
        const block = graph.block(id);
        if (!publicAccess && who.participant !== owner.id && (block === undefined || !isReadablePage(block.page))) {
          send(response, 404, { error: 'no such block' });
          return;
        }
        const completeLog = graph.operations();
        let log = completeLog;
        let publicBoundary: { sequence: number; publishedAt: number } | null = null;
        if (publicAccess) {
          const site = publicScopedSpace === null ? publicSite() : undefined;
          const publication = block === undefined || site === undefined
            ? undefined
            : graph.publicationsOf(site.id).find((one) => one.page === block.page);
          if (site?.transparentBlockTraceability !== true || publication === undefined) {
            send(response, 404, { error: 'not found' });
            return;
          }
          const boundary = log.find((one) => one.id === publication.firstRevision)?.sequence;
          if (boundary === undefined) {
            send(response, 404, { error: 'not found' });
            return;
          }
          publicBoundary = { sequence: boundary, publishedAt: publication.publishedAt };
          log = log.filter((one) => one.sequence >= boundary);
        }
        const said: {
          operationId: string;
          sequence: number;
          at: number;
          by: string;
          participant: string;
          channel: string;
          originId: string;
          route: string | null;
          lineage: {
            relation: ContributionLineage['relation'];
            relatedParticipant: string | null;
            relatedName: string | null;
            sourceKind: NonNullable<ContributionLineage['sourceKind']> | null;
            sourceReference: string | null;
          };
          authorization: {
            credentialId: string;
            credentialLabel: string;
            scopes: string[];
            authorizedBy: string;
            authorizedByName: string;
            oauthGrantId: string | null;
            oauthClientId: string | null;
            oauthClientName: string | null;
            recordedAt: number;
          } | null;
          what: string;
          content: string | null;
        }[] = [];
        const blockOperations: Operation[] = [];
        const authorizationView = (operationId: string) => {
          if (publicAccess) return null;
          const authorization = operationAuthorization(store, operationId);
          if (authorization === null) return null;
          return {
            ...authorization,
            authorizedByName:
              graph.participant(authorization.authorizedBy)?.name ?? authorization.authorizedBy,
          };
        };
        for (const one of log) {
          const change = one.submission.change;
          const mine =
            (change.kind === 'create_block' && one.subjectId === id) ||
            ((change.kind === 'edit_block' ||
              change.kind === 'move_block' ||
              change.kind === 'remove_block') &&
              change.block === id);
          if (!mine) continue;
          blockOperations.push(one);
          said.push({
            operationId: one.id,
            sequence: one.sequence,
            at: one.appliedAt,
            by: graph.participant(one.submission.submittedBy)?.name ?? one.submission.submittedBy,
            participant: one.submission.submittedBy,
            channel: one.submission.channel,
            originId: one.originId,
            route: routeForOrigin(one.originId),
            lineage: {
              relation: one.submission.lineage.relation,
              relatedParticipant: one.submission.lineage.relatedParticipant ?? null,
              relatedName: one.submission.lineage.relatedParticipant === undefined
                ? null
                : graph.participant(one.submission.lineage.relatedParticipant)?.name ?? one.submission.lineage.relatedParticipant,
              sourceKind: one.submission.lineage.sourceKind ?? null,
              sourceReference: one.submission.lineage.sourceReference ?? null,
            },
            authorization: authorizationView(one.id),
            what:
              change.kind === 'create_block'
                ? 'nació'
                : change.kind === 'edit_block'
                  ? 'se escribió'
                  : change.kind === 'move_block'
                    ? 'se mudó'
                    : 'se borró',
            content:
              change.kind === 'create_block' || change.kind === 'edit_block'
                ? change.content
                : null,
          });
        }
        if (publicBoundary !== null && !said.some((state) => state.sequence === publicBoundary.sequence)) {
          const prior = [...completeLog].reverse().find((one) => {
            const change = one.submission.change;
            return one.sequence < publicBoundary!.sequence && (
              (change.kind === 'create_block' && one.subjectId === id) ||
              (change.kind === 'edit_block' && change.block === id)
            );
          });
          if (prior !== undefined) {
            const change = prior.submission.change;
            said.unshift({
              operationId: `publication-boundary:${publicBoundary.sequence}`,
              sequence: publicBoundary.sequence,
              at: publicBoundary.publishedAt,
              by: graph.participant(prior.submission.submittedBy)?.name ?? 'autor desconocido',
              participant: prior.submission.submittedBy,
              channel: prior.submission.channel,
              originId: prior.originId,
              route: routeForOrigin(prior.originId),
              lineage: {
                relation: prior.submission.lineage.relation,
                relatedParticipant: prior.submission.lineage.relatedParticipant ?? null,
                relatedName: prior.submission.lineage.relatedParticipant === undefined
                  ? null
                  : graph.participant(prior.submission.lineage.relatedParticipant)?.name ?? prior.submission.lineage.relatedParticipant,
                sourceKind: prior.submission.lineage.sourceKind ?? null,
                sourceReference: prior.submission.lineage.sourceReference ?? null,
              },
              authorization: null,
              what: 'al publicarse',
              content: change.kind === 'create_block' || change.kind === 'edit_block'
                ? change.content
                : null,
            });
          }
        }
        const revisions = gesturesIn(blockOperations).map((gesture) => {
          const first = gesture[0]!;
          const last = gesture.at(-1)!;
          const sequences = new Set(gesture.map((operation) => operation.sequence));
          const states = said.filter((state) => sequences.has(state.sequence));
          return {
            id: `revision:${first.id}:${last.id}`,
            beganAt: first.appliedAt,
            endedAt: last.appliedAt,
            by: graph.participant(first.submission.submittedBy)?.name ?? first.submission.submittedBy,
            participant: first.submission.submittedBy,
            operationIds: gesture.map((operation) => operation.id),
            sequences: states.map((state) => state.sequence),
          };
        });
        for (const state of said) {
          if (revisions.some((revision) => revision.sequences.includes(state.sequence))) continue;
          revisions.push({
            id: `revision:${state.operationId}`,
            beganAt: state.at,
            endedAt: state.at,
            by: state.by,
            participant: state.participant,
            operationIds: [state.operationId],
            sequences: [state.sequence],
          });
        }
        // La historia de un bloque es todo lo que ese bloque dijo alguna vez,
        // incluido lo que se borró: se lleva más que leerlo.
        deliver(
          {
            block: id,
            alive: graph.block(id) !== undefined,
            now: graph.block(id)?.content ?? null,
            origin: historicalOriginOf(id),
            revisions: revisions.sort((a, b) => a.beganAt - b.beganAt),
            states: said,
          },
          { surface: 'GET /blocks/:id/history', subject: id, delivered: [id] },
        );
        return;
      }

      /*
       * La puerta MCP y quién entra por ella.
       *
       * Lo declarado y lo observado en la misma respuesta, para que la página
       * los pueda poner en la misma fila. Ver mcp-page.ts.
       */
      if (path === '/mcp') {
        const seen = clientsSeen(store);
        const door = connectionsPage(graph, SPECIAL_KIND, seen);
        /*
         * Y con qué datos se enchufa una IA a esta instancia.
         *
         * Van con la página y no en una petición aparte porque son la mitad de
         * la respuesta a la única pregunta que se hace ahí: qué entra por esta
         * puerta y cómo se la abre. Se calculan de este despliegue —ver
         * mcp-connect.ts—, así que no se desactualizan.
         */
        const connect = mcpConnect({
          here: import.meta.dirname,
          port: options.port ?? 4173,
          execPath: process.execPath,
          nodeVersion: process.version,
          user: userInfo().username,
          host: hostname(),
          reachableAt: options.reachableAt ?? null,
          publicMcp: options.publicMcpOrigin === undefined
            ? null
            : new URL('/mcp', publicSite()?.canonicalDomain ?? options.publicSite?.canonicalDomain).toString(),
          remoteCredential: options.remoteMcpCredential ?? null,
        });
        /*
         * Y lo que las máquinas pidieron que se fuera.
         *
         * Se dibuja aquí porque aquí está quien lo pidió: la página de la puerta
         * es donde se ve qué entra, qué se le permite y qué hizo. La lista es del
         * corpus y no de la puerta —una persona también puede marcar—, y si algún
         * día se mira desde otro sitio, se mueve.
         */
        const names = propertyNames();
        const marked = discardRequests(store, {
          key: names.discard_request,
          pages: graph.pages().filter((one) => isReadablePage(one.id))
            .map((one) => ({ id: one.id, title: one.title })),
          propertiesOf: (page) => graph.propertiesOf(page),
          nameOf: (participant) => graph.participant(participant)?.name ?? null,
        });

        send(response, 200, {
          ...(door ?? { id: null, connections: [], undeclared: seen }),
          connect,
          marked,
          markKey: names.discard_request,
        });
        return;
      }

      if (path === '/services') {
        const brought = broughtFrom('zotero');
        send(
          response,
          200,
          servicePages(graph, SPECIAL_KIND).filter((service) => isReadablePage(service.id)).map((service) => ({
            ...service,
            secrets: secretsOf(store, service.id),
            pages: service.service === 'zotero'
              ? [...brought.values()].filter((one) => isReadablePage(one.page)).length
              : 0,
          })),
        );
        return;
      }

    if (request.method === 'GET' && path === '/special-pages') {
      const found = graph
        .pages()
        .filter((page) => isReadablePage(page.id))
        .map((page) => ({
          page,
          kind: graph
            .propertiesOf(page.id)
            .find((property) => property.key === SPECIAL_KIND)?.value,
        }))
        .filter((entry) => entry.kind !== undefined)
        .map((entry) => ({
          id: entry.page.id,
          title: entry.page.title,
          kind: String(entry.kind).trim().toLowerCase(),
        }));
      send(response, 200, found);
      return;
    }

    if (request.method === 'GET' && path === '/workspace') {
      const participant = publicAccess ? owner.id : who.participant;
      send(response, 200, workspaceOf(store, participant));
      return;
    }

    /*
     * La biblioteca de apariencia que el sitio ofrece a cualquiera.
     *
     * No es `/workspace`: aquella proyección pertenece a una identidad y trae
     * decisiones privadas de lectura. Aquí sólo salen nombres y tokens de los
     * diseños del dueño, filtrados por la misma frontera que usa la proyección
     * estática. Una página compartida o un espacio invitado no heredan por
     * accidente la apariencia del sitio personal.
     */
    if (request.method === 'GET' && path === '/public-designs') {
      if (publicAccess && (publicScopedSpace !== null || pageShare !== null)) {
        send(response, 404, { error: 'not found' });
        return;
      }
      const designOwner = publicAccess ? publicSite()?.owner : owner.id;
      if (designOwner === undefined) {
        send(response, 404, { error: 'not found' });
        return;
      }
      const library = publicDesignLibrary(workspaceOf(store, designOwner).designTokens);
      send(response, 200, { designTokens: library === null ? null : JSON.stringify(library) });
      return;
    }

    if (request.method === 'PUT' && path === '/workspace') {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
          // Se acepta lo que se reconoce y se ignora lo demás: un cliente más
          // nuevo que mande un campo que este servidor no conoce no debe fallar.
          const patch: Parameters<typeof saveWorkspace>[2] = {};
          if (body['layout'] === 'text_only' || body['layout'] === 'graph_only' || body['layout'] === 'split') {
            patch.layout = body['layout'];
          }
          if (typeof body['dividerPosition'] === 'number' && Number.isFinite(body['dividerPosition'])) {
            patch.dividerPosition = Math.min(0.95, Math.max(0.05, body['dividerPosition']));
          }
          if (body['graphView'] === 'graph_2d' || body['graphView'] === 'graph_3d' || body['graphView'] === 'graph_d4') {
            patch.graphView = body['graphView'];
          }
          if (body['colourScheme'] === 'light' || body['colourScheme'] === 'dark') {
            patch.colourScheme = body['colourScheme'];
          }
          if (typeof body['designTokens'] === 'string' || body['designTokens'] === null) {
            patch.designTokens = body['designTokens'];
          }
          if (typeof body['graphReach'] === 'number' && Number.isFinite(body['graphReach'])) {
            patch.graphReach = Math.min(4, Math.max(1, Math.round(body['graphReach'])));
          }
          if (typeof body['frontMatterOpen'] === 'boolean') patch.frontMatterOpen = body['frontMatterOpen'];
          if (typeof body['graphJournals'] === 'boolean') patch.graphJournals = body['graphJournals'];
          if (typeof body['graphAutoRotate'] === 'boolean') patch.graphAutoRotate = body['graphAutoRotate'];
          const participant = publicAccess ? owner.id : who.participant;
          send(response, 200, saveWorkspace(store, participant, patch));
        } catch {
          send(response, 400, { error: 'the body must be JSON' });
        }
      });
      return;
    }

    if (request.method === 'GET' && path === '/recordings') {
      // Con `page`, lo que tiene lugar en ella: es lo que deja ver el audio
      // donde se habló en vez de en un limbo aparte.
      const page = url.searchParams.get('page');
      if (page !== null && !isReadablePage(page)) {
        send(response, 404, { error: 'no such page' });
        return;
      }
      send(response, 200, page === null
        ? recordings(store).filter((recording) => who.participant === owner.id ||
            (recording.placedInPage !== null && isReadablePage(recording.placedInPage)))
        : recordingsInPage(store, page));
      return;
    }

    if (request.method === 'GET' && /^\/recordings\/[^/]+$/.test(path)) {
      const held = recordingById(store, decodeURIComponent(path.split('/')[2] ?? ''));
      if (held === null) {
        send(response, 404, { error: 'no such recording' });
        return;
      }
      if (who.participant !== owner.id && (held.placedInPage === null || !isReadablePage(held.placedInPage))) {
        send(response, 404, { error: 'no such recording' });
        return;
      }
      send(response, 200, held);
      return;
    }

    // Plegar no es un cambio del grafo, así que no pasa por /operations: no
    // genera operación ni revisión, y por eso tiene su propia ruta.
    /*
     * Un bloque que se procesa a sí mismo: lo escrito es el pedido.
     *
     * El bloque pasa a ser la respuesta y los ítems cuelgan de él. El pedido no
     * se pierde —queda en las revisiones del bloque, como cualquier edición— y
     * deja de estar a la vista, que es lo que se quiere: después uno vuelve a
     * leer la lista, no lo que pidió.
     *
     * Firma el modelo local y no el bibliotecario, y no es una formalidad: el bibliotecario tiene
     * criterio sobre el corpus y lo que dice se lee como suyo; esto es una
     * máquina contestando una pregunta, y mañana será otra máquina. Ver
     * answer.ts. La autoría del bloque cambia de mano al procesarlo, que es
     * exactamente lo que pasó.
     *
     * Se aplica y ya, sin panel de sugerencias: lo que quedó mal se corrige
     * escribiendo, como todo lo demás en Vera.
     */
    if (request.method === 'POST' && path.startsWith('/blocks/') && path.endsWith('/process')) {
      const id = decodeURIComponent(path.slice('/blocks/'.length, -'/process'.length));
      const block = graph.block(id);
      if (block === undefined) {
        send(response, 404, { error: 'no such block' });
        return;
      }
      const territorialRefusal = pageActionRefusal(block.page, 'edit');
      if (territorialRefusal !== null) { send(response, 403, { error: territorialRefusal }); return; }
      const said = block.content.trim();
      if (said === '') {
        send(response, 422, { error: 'un bloque vacío no pide nada' });
        return;
      }

      const context = graph.childrenOf(block.stableId).map((child) => child.content);
      void ask(promptFor(said, context), { maxTokens: 700, timeoutMs: 300_000 }).then((answered) => {
        if ('error' in answered) {
          send(response, 503, answered);
          return;
        }
        const read = readAnswer(answered.text);
        if (read === null) {
          send(response, 502, { error: 'el modelo no contestó nada que se pueda escribir' });
          return;
        }

        /*
         * El modelo entra al grafo la primera vez que contesta.
         *
         * No se crea al arrancar: un grafo donde nunca se procesó un bloque no
         * tiene por qué llevar dentro un participante que no escribió nada.
         */
        if (graph.participant(LOCAL_MODEL) === undefined) {
          const human = graph.owner;
          if (human === null) { send(response, 500, { error: 'this graph has no owner' }); return; }
          saveParticipant(store, { id: LOCAL_MODEL, name: LOCAL_MODEL_NAME, kind: 'agent' });
          establishAgentPrincipal(store, LOCAL_MODEL, human, human);
          graph.addParticipant({ id: LOCAL_MODEL, name: LOCAL_MODEL_NAME, kind: 'agent' });
          graph.admit(LOCAL_MODEL);
        }

        const stamp = Date.now();
        let step = 0;
        const write = (change: Change): string | null => {
          const outcome = graph.submitOperation({
            originId: `local-model:${block.stableId}:${stamp}:${(step += 1)}`,
            participant: LOCAL_MODEL,
            // @invariant TheChannelIsObservedAndNeverDeclared: un agente escribe
            // por este canal y no por otro, y por eso lo escrito se dibuja como
            // lo que es sin que nadie tenga que acordarse de marcarlo.
            channel: 'agent_generation',
            change,
          });
          if (outcome.status !== 'applied') return null;
          if (persist(outcome.operation) !== null) return null;
          return outcome.operation.subjectId;
        };

        try {
          if (write({ kind: 'edit_block', block: block.stableId, content: read.title }) === null) {
            send(response, 422, { error: 'no se pudo escribir la respuesta en el bloque' });
            return;
          }

          /*
           * Los ítems, en orden y colgando de quien les toque.
           *
           * La pila guarda al último bloque escrito de cada nivel: un ítem de
           * nivel dos cuelga del último de nivel uno, que es lo que significa
           * estar sangrado debajo de él. Lo que ya colgaba del bloque se queda
           * donde estaba y lo nuevo nace detrás.
           */
          const stack: string[] = [block.stableId];
          for (const item of read.items) {
            const depth = Math.min(item.depth, stack.length - 1);
            stack.length = depth + 1;
            const parent = stack[depth] ?? block.stableId;
            const made = write({
              kind: 'create_block',
              page: block.page,
              parent,
              // Al final de lo que ya cuelgue de ese padre: lo que hubiera
              // debajo del bloque estaba antes y sigue estando.
              position: graph.childrenOf(parent).length,
              content: item.text,
            });
            if (made === null) break;
            stack.push(made);
          }

          send(response, 200, {
            block: block.stableId,
            title: read.title,
            items: read.items.length,
            participant: LOCAL_MODEL,
          });
        } catch (error) {
          send(response, 500, {
            error: 'no se pudo escribir lo que el modelo contestó',
            detail: error instanceof Error ? error.message : String(error),
          });
        }
      });
      return;
    }

    /*
     * Los servicios de fuera, gobernados desde el corpus.
     *
     * Una conexión vive en una página especial que se lee y se edita como
     * cualquier otra —qué servicio, qué biblioteca, qué se trae— y lo único que
     * no está ahí es el secreto, que vive fuera del log porque un log
     * append-only no sabe olvidar. Ver services.ts, secrets.ts y
     * specs/service-connections.allium.
     */
    if (path.startsWith('/services/')) {
      const rest = path.slice('/services/'.length);
      const slash = rest.lastIndexOf('/');
      const named = decodeURIComponent(slash === -1 ? rest : rest.slice(0, slash));
      const what = slash === -1 ? '' : rest.slice(slash + 1);
      const page = graph.page(named) ?? graph.pageTitled(named);
      if (page === undefined) {
        send(response, 404, { error: 'no such page' });
        return;
      }
      const service = servicePages(graph, SPECIAL_KIND).find((one) => one.id === page.id);
      if (service === undefined) {
        send(response, 422, {
          error: `«${page.title}» no declara ser un servicio: le falta special-kind:: service y servicio::`,
        });
        return;
      }

      /*
       * Mirar la clave.
       *
       * Sólo el dueño y nunca con credencial: un agente que puede leer el corpus
       * no puede por eso leer las llaves de las casas de al lado. Y queda
       * anotado en el registro de exposición, porque mirar una clave es
       * exactamente la clase de cosa que uno quiere poder ver que ocurrió.
       *
       * No se manda con la página: viaja sólo cuando se pide, y se pide al
       * pulsar el ojo. Así no está en la respuesta que el navegador cachea ni en
       * la que se copia al depurar.
       */
      if (request.method === 'GET' && what === 'secret') {
        const blocked = ownerOnly();
        if (blocked !== null) {
          send(response, 403, blocked);
          return;
        }
        const name = url.searchParams.get('name') ?? 'clave';
        const clear = revealSecret(store, page.id, name);
        if (clear === null) {
          send(response, 404, { error: 'ahí no había ninguna clave guardada' });
          return;
        }
        note(`GET /services/:id/secret (${name})`, page.id, clear.length, [page.id], 'revealed');
        send(response, 200, { page: page.id, name, secret: clear });
        return;
      }

      /*
       * Guardar el secreto, y olvidarlo.
       *
       * Entra por aquí y no por `POST /operations` a propósito: no es una
       * operación, no genera revisión y no se puede replicar. Olvidarlo lo borra
       * de verdad, que es lo único que «olvidar» significa tratándose de una
       * clave.
       */
      if (request.method === 'PUT' && what === 'secret') {
        const chunks: Buffer[] = [];
        request.on('data', (chunk: Buffer) => chunks.push(chunk));
        request.on('end', () => {
          let body: { name?: unknown; secret?: unknown };
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
          } catch {
            send(response, 400, { error: 'the body must be JSON' });
            return;
          }
          const secret = typeof body.secret === 'string' ? body.secret.trim() : '';
          const name = typeof body.name === 'string' && body.name.trim() !== '' ? body.name.trim() : 'clave';
          if (secret === '') {
            send(response, 400, { error: 'una clave vacía no es una clave' });
            return;
          }
          saveSecret(store, page.id, name, secret, Date.now());
          send(response, 200, { page: page.id, secrets: secretsOf(store, page.id) });
        });
        return;
      }

      if (request.method === 'DELETE' && what === 'secret') {
        const name = url.searchParams.get('name') ?? 'clave';
        const gone = forgetSecret(store, page.id, name);
        send(response, gone ? 200 : 404, gone ? { page: page.id, secrets: secretsOf(store, page.id) } : { error: 'ahí no había ninguna clave guardada' });
        return;
      }

      // De aquí en adelante hace falta la clave. Sin ella no se pregunta nada:
      // una petición sin credencial a un servicio de fuera es una petición que
      // igualmente le dice que aquí hay alguien.
      const key = useSecret(store, page.id, 'clave', Date.now());
      if (key === null) {
        send(response, 428, { error: `«${page.title}» todavía no tiene una clave guardada` });
        return;
      }
      if (service.service !== 'zotero') {
        send(response, 501, { error: `Vera todavía no sabe hablar con ${service.service}` });
        return;
      }

      /** Con qué biblioteca hablar: la declarada, o la de quien es dueño de la clave. */
      const libraryOf = async (): Promise<string | { error: string }> => {
        if (service.library !== null) return service.library;
        const who = await whoami(key);
        if ('error' in who) return who;
        return `users/${who.userId}`;
      };

      /*
       * Probar la conexión: quién soy y qué puedo.
       *
       * Es esta petición y no una búsqueda vacía: una búsqueda que no devuelve
       * nada no distingue entre una clave mala y una biblioteca vacía.
       */
      if (request.method === 'POST' && what === 'check') {
        void whoami(key).then((who) => {
          if ('error' in who) {
            send(response, 502, who);
            return;
          }
          send(response, 200, {
            page: page.id,
            service: service.service,
            identity: who,
            library: service.library ?? `users/${who.userId}`,
            declared: service.library !== null,
          });
        });
        return;
      }

      /** Buscar en la biblioteca: autor, título, año. */
      if (request.method === 'GET' && what === 'search') {
        const text = (url.searchParams.get('q') ?? '').trim();
        if (text === '') {
          send(response, 400, { error: 'no se busca nada sin decir qué' });
          return;
        }
        void libraryOf().then(async (library) => {
          if (typeof library !== 'string') {
            send(response, 502, library);
            return;
          }
          const found = await search(key, library, text);
          if ('error' in found) {
            send(response, 502, found);
            return;
          }
          /*
           * Cada resultado dice si ya está en el corpus.
           *
           * Sin esto, citar dos veces el mismo libro crea dos páginas, y quien
           * busca no tiene forma de saberlo hasta que ya pasó.
           */
          const here = broughtFrom('zotero');
          send(response, 200, {
            page: page.id,
            library,
            total: found.total,
            items: found.items.map((one) => ({ ...one, alreadyHere: here.get(one.key) ?? null })),
          });
        });
        return;
      }

      /*
       * Traer un ítem: se vuelve una página del corpus, con su procedencia.
       *
       * Si ya estaba, no nace otra: se refresca la que hay cuando Zotero tiene
       * una versión más nueva, y si no, se devuelve tal cual. @invariant
       * ZoteroRecordIdentityIsUniqueWithinLibrary.
       */
      if (request.method === 'POST' && what === 'bring') {
        const chunks: Buffer[] = [];
        request.on('data', (chunk: Buffer) => chunks.push(chunk));
        request.on('end', () => {
          let body: { item?: unknown };
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
          } catch {
            send(response, 400, { error: 'the body must be JSON' });
            return;
          }
          const itemKey = typeof body.item === 'string' ? body.item.trim() : '';
          if (itemKey === '') {
            send(response, 400, { error: 'no se dijo qué ítem traer' });
            return;
          }
          void libraryOf().then(async (library) => {
            if (typeof library !== 'string') {
              send(response, 502, library);
              return;
            }
            const found = await item(key, library, itemKey);
            if ('error' in found) {
              send(response, 502, found);
              return;
            }
            const notes = await children(key, library, itemKey);
            try {
              const made = bringItem(found, library, 'notes' in notes ? notes.notes : []);
              send(response, 200, made);
            } catch (error) {
              send(response, 500, {
                error: 'no se pudo escribir la página del ítem',
                detail: error instanceof Error ? error.message : String(error),
              });
            }
          });
        });
        return;
      }

      send(response, 404, { error: 'no such service route' });
      return;
    }

    /*
     * Deshacer lo último.
     *
     * No hay pila de deshacer y no hace falta: el registro ya tiene todos los
     * estados anteriores de todo, y deshacer es calcular la operación contraria
     * leyéndolo hacia atrás. Lo que se aplica son operaciones nuevas —queda
     * dicho quién deshizo y cuándo— y por eso deshacer se puede deshacer sin una
     * línea de código más. Ver core/undo.ts y specs/undo.allium.
     *
     * `GET` dice qué se desharía, sin tocar nada, para poder enseñarlo antes de
     * hacerlo. `POST` lo hace.
     */
    if ((request.method === 'GET' || request.method === 'POST') && path === '/undo') {
      const log = graph.operations();
      const world = {
        childrenOf: (block: string) => graph.childrenOf(block).map((one) => one.stableId),
        exists: (block: string) => graph.block(block) !== undefined,
      };

      /*
       * Sólo se deshace lo propio.
       *
       * Deshacer lo que escribió otra mano —un agente, el modelo local— no es
       * deshacer: es corregir a alguien, y eso se hace escribiendo y firmando el
       * cambio con el propio nombre. @invariant TheOnlyHandYouCanUndoIsYourOwn.
       */
      /*
       * Y rehacer es deshacer un deshacer: la misma máquina, otro objetivo.
       *
       * Se distinguen porque si no, pulsar deshacer dos veces rebotaría entre
       * dos estados en vez de caminar hacia atrás.
       */
      const redoing = url.searchParams.get('rehacer') !== null;
      /*
       * Y sobre una página, no sobre el corpus entero.
       *
       * Deshacer es «vuelve esto al momento anterior», y «esto» es la página que
       * se está mirando. Sin acotarlo, dos cosas que ocurren a la vez en sitios
       * distintos —otra ventana, un guion escribiendo mientras alguien teclea—
       * se leen como un solo gesto y deshacer se lleva por delante trabajo ajeno
       * al que se quería deshacer.
       */
      const said = url.searchParams.get('pagina');
      const here = said === null ? undefined : (graph.page(said) ?? graph.pageTitled(said))?.id;
      if (said !== null && here === undefined) {
        send(response, 404, { error: 'no such page' });
        return;
      }
      const scope: { by: string; page?: string } = { by: owner.id };
      if (here !== undefined) scope.page = here;
      const gesture = redoing ? nextToRedo(log, scope) : nextToUndo(log, scope);
      if (gesture.length === 0) {
        send(response, 200, {
          nothing: redoing ? 'no hay nada que rehacer' : 'no hay nada tuyo que deshacer',
        });
        return;
      }

      const undoing = invert(log, gesture, world);
      if ('refusal' in undoing) {
        send(response, 200, { nothing: undoing.refusal, operations: gesture.length });
        return;
      }

      if (request.method === 'GET') {
        send(response, 200, {
          says: undoing.says,
          operations: gesture.length,
          when: gesture.at(-1)?.appliedAt ?? null,
        });
        return;
      }

      const stamp = Date.now();
      let step = 0;
      const done: string[] = [];
      const applied: Operation[] = [];

      const write = (change: Change, why: string): string | null => {
        const outcome = graph.submitOperation({
          originId: `${why}:${gesture.at(-1)?.sequence ?? 0}:${stamp}:${(step += 1)}`,
          participant: owner.id,
          channel: 'typed_text',
          change,
        });
        if (outcome.status !== 'applied') {
          return outcome.status === 'rejected' ? outcome.reason : 'repetido';
        }
        const failure = persist(outcome.operation);
        if (failure !== null) return failure;
        applied.push(outcome.operation);
        return null;
      };

      /*
       * Si un paso falla, se devuelve lo que ya se había aplicado.
       *
       * Media reversión deja un estado que nadie eligió y del que nadie se
       * acuerda —es peor que no haber deshecho nada—, y por eso el plan se
       * calcula entero antes de tocar nada. Aun así, aplicar puede fallar por
       * algo que el plan no vio: entonces se deshace el deshacer, con la misma
       * máquina, y se dice que no se pudo.
       */
      const putBack = (): void => {
        const back = invert(graph.operations(), applied, world);
        if ('refusal' in back) return;
        for (const change of back.changes) {
          const outcome = graph.submitOperation({
            originId: `undo-back:${stamp}:${(step += 1)}`,
            participant: owner.id,
            channel: 'typed_text',
            change,
          });
          if (outcome.status !== 'applied') return;
          if (persist(outcome.operation) !== null) return;
        }
      };

      try {
        for (const change of undoing.changes) {
          const failed = write(change, 'undo');
          if (failed !== null) {
            putBack();
            send(response, 422, {
              error: `no se pudo deshacer: ${failed}. Nada cambió.`,
            });
            return;
          }
          done.push(undoing.says[done.length] ?? '');
        }
      } catch (error) {
        putBack();
        send(response, 500, {
          error: 'no se pudo deshacer. Nada cambió.',
          detail: error instanceof Error ? error.message : String(error),
        });
        return;
      }
      send(response, 200, { done, operations: gesture.length, undone: undoing.undoing });
      return;
    }

    if (request.method === 'POST' && path === '/folds') {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: { block?: unknown; folded?: unknown };
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
        } catch {
          send(response, 400, { error: 'the body must be JSON' });
          return;
        }

        const block = typeof body.block === 'string' ? body.block : '';
        if (graph.block(block) === undefined) {
          send(response, 404, { error: 'no such block' });
          return;
        }
        // @invariant OnlyParentsFold: un bloque sin hijos no tiene qué plegar.
        if (graph.childrenOf(block).length === 0) {
          send(response, 422, { error: 'a block with no children has nothing to fold' });
          return;
        }

        const participant = who.participant;
        setFold(store, participant, block, body.folded === true);
        if (participant === owner.id) {
          setPresentationFold(store, owner.id, block, body.folded === true);
        }
        send(response, 200, { block, folded: body.folded === true });
      });
      return;
    }

    /*
     * Componer contexto verificable para una inteligencia externa.
     *
     * La frontera resuelve la grafía humana una vez y compone con identidades
     * estables. La identidad y el territorio salen de la credencial efectiva;
     * el cuerpo no puede ampliarlos ni suplantarlos. El recibo es el mismo que
     * usa la bibliotecaria residente y su volumen se registra antes de salir.
     */
    if (request.method === 'POST' && path === '/context') {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: {
          page?: unknown;
          focus?: unknown;
          request?: unknown;
          budgetCharacters?: unknown;
          neighbourDepth?: unknown;
          searchLimit?: unknown;
          allowedRelations?: unknown;
          maxDegree?: unknown;
          cursor?: unknown;
          asOfSequence?: unknown;
        };
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
        } catch {
          send(response, 400, { error: 'the body must be JSON' });
          return;
        }
        const pageRef = typeof body.page === 'string' ? body.page.trim() : '';
        const asked = typeof body.request === 'string' ? body.request.trim() : '';
        if (pageRef === '' || asked === '') {
          send(response, 422, { error: 'page and request are required' });
          return;
        }
        const currentSequence = graph.operations().at(-1)?.sequence ?? 0;
        if (body.asOfSequence !== undefined &&
          (!Number.isSafeInteger(body.asOfSequence) || Number(body.asOfSequence) < 0 ||
            Number(body.asOfSequence) > currentSequence)) {
          send(response, 422, {
            error: 'asOfSequence must be an existing non-negative sequence',
            currentSequence,
          });
          return;
        }
        const asOfSequence = body.asOfSequence === undefined ? null : Number(body.asOfSequence);
        const contextGraph = asOfSequence === null ? graph : graph.replayFromLog(asOfSequence);
        const currentPage = graph.page(pageRef) ?? graph.pageTitled(pageRef);
        const page = currentPage === undefined
          ? contextGraph.page(pageRef) ?? contextGraph.pageTitled(pageRef)
          : contextGraph.page(currentPage.id);
        if (page === undefined || !isReadablePage(page.id)) {
          send(response, 404, { error: 'la página de contexto no existe' });
          return;
        }
        const focus = typeof body.focus === 'string' && body.focus.trim() !== ''
          ? contextGraph.block(body.focus.trim())
          : undefined;
        if (focus !== undefined && focus.page !== page.id) {
          send(response, 404, { error: 'el bloque de contexto no pertenece a la página' });
          return;
        }
        if (typeof body.focus === 'string' && body.focus.trim() !== '' && focus === undefined) {
          send(response, 404, { error: 'el bloque de contexto no existe' });
          return;
        }
        const integer = (value: unknown, fallback: number, least: number, most: number): number =>
          typeof value === 'number' && Number.isInteger(value)
            ? Math.max(least, Math.min(most, value))
            : fallback;
        const allowedRelations = Array.isArray(body.allowedRelations)
          ? [...new Set(body.allowedRelations
            .filter((one): one is string => typeof one === 'string')
            .map((one) => one.trim()).filter((one) => one !== '').slice(0, 24))]
          : ['link'];
        if (body.cursor !== undefined && typeof body.cursor !== 'string') {
          send(response, 400, { error: 'cursor must be a string' });
          return;
        }
        let receipt;
        try {
          receipt = composeLibrarianContextReceipt({
            graph: contextGraph,
            participant: who.participant,
            page: page.id,
            focus: focus?.stableId ?? null,
            request: asked,
            policy: {
              budgetCharacters: integer(body.budgetCharacters, 24_000, 4_000, 60_000),
              neighbourDepth: integer(body.neighbourDepth, 1, 0, 2),
              searchLimit: integer(body.searchLimit, 8, 0, 20),
              allowedRelations,
              maxDegree: integer(body.maxDegree, 12, 0, 50),
            },
            canRead: isReadablePage,
            currentSequence,
            ...(asOfSequence === null ? {} : { asOfSequence }),
            ...(body.cursor === undefined ? {} : { cursor: body.cursor }),
          });
        } catch (error) {
          if (error instanceof LibrarianContextCursorError) {
            send(response, error.code === 'stale_context_cursor' ? 409 : 400, {
              error: error.code,
              reason: error.message,
            });
            return;
          }
          throw error;
        }
        const serialized = JSON.stringify(receipt);
        const exposure = librarianContextExposure(serialized);
        deliver(receipt, {
          surface: 'POST /context',
          subject: `${page.id} · ${asked}`,
          delivered: exposure.delivered,
        });
      });
      return;
    }

    /*
     * Resolver entidades sin confundir una semejanza con una identidad.
     *
     * La detección ve sólo páginas autorizadas. Por omisión devuelve candidatos
     * explicados; `propose` deja las coincidencias únicas en la cola humana,
     * todavía fuera del corpus. Homónimos y equivalencias nunca eligen destino.
     */
    if (request.method === 'POST' && path === '/entity-resolutions') {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: { page?: unknown; most?: unknown; propose?: unknown };
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
        } catch {
          send(response, 400, { error: 'the body must be JSON' });
          return;
        }
        const pageRef = typeof body.page === 'string' ? body.page.trim() : '';
        if (pageRef === '') { send(response, 422, { error: 'page is required' }); return; }
        const page = graph.page(pageRef) ?? graph.pageTitled(pageRef);
        if (page === undefined || !isReadablePage(page.id)) {
          send(response, 404, { error: 'la página no existe en este territorio' }); return;
        }
        const most = typeof body.most === 'number' && Number.isInteger(body.most)
          ? Math.max(1, Math.min(100, body.most)) : 24;
        const shouldPropose = body.propose === true;
        let proposingAs: ParticipantId | null = null;
        let proposalCredential: Credential | null = null;
        if (shouldPropose) {
          const authorised = authorise(store, graph, request.headers.authorization, humanSession, profile,
            undefined, 'edit_block');
          if ('error' in authorised) {
            send(response, authorised.status, { error: authorised.error }); return;
          }
          if (authorised.credential === null || graph.participant(authorised.participant)?.kind !== 'agent') {
            send(response, 403, { error: 'sólo una identidad agente autenticada puede dejar propuestas' }); return;
          }
          proposingAs = authorised.participant;
          proposalCredential = authorised.credential;
        }
        const candidates = entityResolutionCandidates({ graph, page: page.id, canRead: isReadablePage, most });
        const projected = candidates.map((candidate) => {
          if (!shouldPropose || candidate.status !== 'proposable' || candidate.draft === null ||
            proposingAs === null || proposalCredential === null) return { ...candidate, proposal: null };
          const block = graph.block(candidate.draft.block);
          const revision = latestBlockRevision(graph, candidate.draft.block);
          if (block === undefined || revision === null || block.content !== candidate.draft.content) {
            return { ...candidate, proposal: { status: 'conflicted', id: null } };
          }
          const change: Change = {
            kind: 'edit_block', block: candidate.draft.block, content: candidate.draft.next,
          };
          const fence = confinementOf(store, proposalCredential.id);
          if (fence !== null) {
            const refusal = fenceRefusal(store, fence, proposingAs, change,
              (named) => graph.block(named)?.page ?? null);
            if (refusal !== null) {
              return { ...candidate, proposal: { status: 'refused', id: null, reason: refusal.error } };
            }
          }
          const originId = `entity-resolution:${createHash('sha256')
            .update(`${candidate.id}\u0000${revision}`).digest('hex').slice(0, 24)}`;
          const made = createOperationReviewProposal(store, {
            proposedBy: proposingAs,
            originId,
            channel: 'agent_generation',
            page: page.id,
            block: candidate.draft.block,
            change,
            targetRevision: revision,
            originalContent: block.content,
            purpose: candidate.draft.purpose,
          });
          return {
            ...candidate,
            proposal: {
              status: made.duplicate ? 'duplicate' : 'awaiting_review',
              id: made.proposal.id,
            },
          };
        });
        deliver({
          page: { id: page.id, title: page.title },
          proposed: projected.filter((one) => one.proposal?.id != null).length,
          candidates: projected,
        }, {
          surface: 'POST /entity-resolutions',
          subject: page.id,
          delivered: [
            page.id,
            ...projected.flatMap((one) => [
              ...(one.sourceBlock === null ? [] : [one.sourceBlock]),
              ...one.matches.map((match) => match.page),
            ]),
          ],
        });
      });
      return;
    }

    /*
     * Preguntarle al grafo.
     *
     * POST y no GET aunque sea una lectura: la pregunta va en el cuerpo porque en
     * una dirección se guarda —en el historial, en un registro del servidor, en lo
     * que se comparte al copiar el enlace— y una consulta puede nombrar a una
     * persona, una dirección o un asunto que no tiene por qué quedar escrito
     * fuera del corpus.
     *
     * Una pregunta que no se entiende contesta 200 y dice qué no entendió: la
     * petición estaba bien hecha, y devolver cero resultados sería una respuesta
     * —@invariant WhatCannotBeReadSaysSo—.
     */
    if (request.method === 'POST' && path === '/query') {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let body: {
          source?: unknown;
          participant?: unknown;
          sort?: unknown;
          cursor?: unknown;
          limit?: unknown;
          contextPage?: unknown;
        };
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
        } catch {
          send(response, 400, { error: 'the body must be JSON' });
          return;
        }

        const source = typeof body.source === 'string' ? body.source : '';
        const cursor = typeof body.cursor === 'number' && Number.isInteger(body.cursor)
          ? Math.max(0, body.cursor)
          : 0;
        const limit = typeof body.limit === 'number' && Number.isInteger(body.limit)
          ? Math.max(1, Math.min(MOST_ANSWERS, body.limit))
          : MOST_ANSWERS;
        const read = readQuery(source);
        if ('error' in read) {
          send(response, 200, { error: read.error, at: read.at, near: read.near });
          return;
        }

        let outcome;
        try {
          const requestedParticipant = typeof body.participant === 'string' && body.participant !== ''
            ? body.participant
            : who.participant;
          outcome = graph.query({
            expression: read.expression,
            // `anybody` no es miembro del grafo privado. La autoridad técnica
            // evalúa, pero `within` fija antes el universo público inducido.
            participant: publicAccess ? owner.id : requestedParticipant,
            within: [...readablePageIds()],
            ...(typeof body.contextPage === 'string' && isReadablePage(body.contextPage)
              ? { contextPage: body.contextPage }
              : {}),
          });
        } catch (problem) {
          send(response, 403, { error: problem instanceof Error ? problem.message : 'refused' });
          return;
        }

        // Dónde lo dice, para las preguntas por texto: una sola muestra por
        // página, que es la que hace falta para saber si el acierto es el bueno.
        const says = new Map<string, { block: string; excerpt: string }>();
        for (const id of outcome.matchingBlocks) {
          const block = graph.block(id);
          if (block === undefined || says.has(block.page)) continue;
          says.set(block.page, { block: id, excerpt: excerpt(block.content) });
        }

        const names = propertyNames();
        const valueOf = (page: string, key: string): string | null =>
          graph.propertiesOf(page).find((property) => property.key === key)?.value ?? null;

        const referenceDefinitions = declaredProperties();
        const askedPropertyKeys = propertyKeysInQuery(read.expression);
        const askedPropertyBlocks = new Set(
          askedPropertyKeys.flatMap((key) => {
            const definition = propertyDeclarationForKey(referenceDefinitions, key);
            return definition === undefined ? [] : [definition.block];
          }),
        );
        const askedPropertyNames = new Set(askedPropertyKeys.map(titleKey));
        const asksForProperty = (key: string): boolean => {
          const definition = propertyDeclarationForKey(referenceDefinitions, key);
          return (definition !== undefined && askedPropertyBlocks.has(definition.block))
            || askedPropertyNames.has(titleKey(key));
        };
        const found = outcome.matchingPages
          .map((id) => graph.page(id))
          .filter((page): page is NonNullable<typeof page> => page !== undefined)
          .map((page) => ({
            id: page.id,
            title: page.title,
            type: valueOf(page.id, names.kind),
            /*
             * Los conceptos, ya partidos.
             *
             * Una página es varias cosas a la vez y el corpus lo escribe con
             * comas; partirlo aquí y no en la pantalla es lo que permite que cada
             * palabra sea un enlace en vez de una cadena que no lleva a ninguna
             * parte. La regla de partir vive en el dominio: si el cliente
             * partiera por su cuenta, las palabras que ofrece y las que dibuja
             * podrían dejar de ser las mismas.
             */
            topic: answersIn(valueOf(page.id, names.topic) ?? ''),
            created: page.createdAt,
            updated: graph.updatedAt(page.id),
            says: says.get(page.id) ?? null,
            // La consulta lleva tipo y diagnóstico de lo que pregunta, no la
            // ficha completa de cada resultado. Ésta sigue en la página.
            properties: propertyViewsOf(page.id, referenceDefinitions)
              .filter((property) => asksForProperty(property.key)),
            propertyReferences: propertyReferencesOf(page.id, isReadablePage, referenceDefinitions)
              .filter((reference) => asksForProperty(reference.property)),
          }));

        const matchingBlocks = outcome.matchingBlocks.flatMap((id) => {
          const block = graph.block(id);
          if (block === undefined) return [];
          const page = graph.page(block.page);
          if (page === undefined) return [];
          return [{
            id: block.stableId,
            content: block.content,
            parent: block.parent,
            position: block.position,
            page: { id: page.id, title: page.title },
          }];
        });

        if (read.view === 'blocks' || read.view === 'blocks-by-page' || read.view === 'kanban') {
          const blocks = matchingBlocks.slice(cursor, cursor + limit);
          send(response, 200, {
            view: read.view,
            asked: writeQuery(read.expression, read.view),
            count: matchingBlocks.length,
            cursor,
            limit,
            nextCursor: cursor + blocks.length < matchingBlocks.length ? cursor + blocks.length : null,
            blocks,
            more: Math.max(0, matchingBlocks.length - cursor - blocks.length),
          });
          return;
        }

        /*
         * Ordenar antes de recortar, siempre.
         *
         * Es la diferencia entre ordenar la respuesta y ordenar el trozo de la
         * respuesta que cupo: con dos mil páginas seleccionadas, lo segundo
         * enseñaría las doscientas primeras por título ordenadas por fecha, que
         * no es lo que nadie pidió.
         *
         * Y el orden no se escribe en la pregunta: es cómo se está mirando, no
         * qué se seleccionó. Pulsar una cabecera no debería reescribir el bloque
         * de nadie.
         */
        const sort = body.sort as { by?: unknown; desc?: unknown } | undefined;
        const by = typeof sort?.by === 'string' ? sort.by : 'title';
        const desc = sort?.desc === true;
        const dicho = (value: string | null): string => value ?? '';
        const compare: Record<string, (a: (typeof found)[number], b: (typeof found)[number]) => number> = {
          title: (a, b) => a.title.localeCompare(b.title, 'es'),
          type: (a, b) => dicho(a.type).localeCompare(dicho(b.type), 'es'),
          topic: (a, b) => (a.topic[0] ?? '').localeCompare(b.topic[0] ?? '', 'es'),
          created: (a, b) => a.created - b.created,
          updated: (a, b) => (a.updated ?? 0) - (b.updated ?? 0),
        };
        const order = compare[by] ?? compare['title'];
        // Desempate por título: dos páginas del mismo tipo no pueden bailar entre
        // dos lecturas de la misma pregunta.
        found.sort((a, b) => (order?.(a, b) ?? 0) || a.title.localeCompare(b.title, 'es'));
        if (desc) found.reverse();

        // Se contesta entero cuánto es y se manda un tramo: una pregunta puede
        // seleccionar dos mil páginas, y ninguna pantalla las lee. Lo recortado
        // se declara, como todo lo demás.
        const pages = found.slice(cursor, cursor + limit);
        send(response, 200, {
          view: read.view,
          /*
           * La pregunta tal como Vera la entendió.
           *
           * No es un adorno: cuando la respuesta es cero, lo único que quien
           * mira necesita saber es si el corpus no tiene nada o si la pregunta
           * decía otra cosa. Devolver el árbol vuelto a escribir contesta eso sin
           * que haya que adivinarlo —@guarantee AnEmptyAnswerExplainsItself—.
           */
          asked: writeQuery(read.expression, read.view),
          /** Cómo llama este corpus a lo que la tabla enseña en sus columnas. */
          names: { kind: names.kind, topic: names.topic },
          sort: { by, desc },
          count: found.length,
          cursor,
          limit,
          nextCursor: cursor + pages.length < found.length ? cursor + pages.length : null,
          pages,
          more: Math.max(0, found.length - cursor - pages.length),
        });
      });
      return;
    }

    if (request.method === 'GET' && path === '/youtube/transcripts') {
      const source = url.searchParams.get('url') ?? '';
      try {
        send(response, 200, await youtubeTranscriptChoices(source));
      } catch (problem) {
        send(response, 502, { error: problem instanceof Error ? problem.message : 'YouTube no contestó' });
      }
      return;
    }

    if (request.method === 'POST' && path === '/youtube/transcripts') {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      let body: { url?: unknown; language?: unknown; source?: unknown };
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
      } catch {
        send(response, 400, { error: 'el cuerpo debe ser JSON' });
        return;
      }
      if (typeof body.url !== 'string' || typeof body.language !== 'string' ||
          (body.source !== 'published' && body.source !== 'automatic')) {
        send(response, 400, { error: 'falta elegir una pista' });
        return;
      }
      try {
        send(response, 200, await youtubeTranscript(body.url, body.language, body.source));
      } catch (problem) {
        send(response, 502, { error: problem instanceof Error ? problem.message : 'YouTube no entregó la pista' });
      }
      return;
    }

    if (request.method !== 'GET') {
      send(response, 405, { error: 'method not allowed' });
      return;
    }

    const participant = publicAccess ? ANYBODY : who.participant;

    try {
      if (path === '/embeds/google-map') {
        const authorised = embedHosts().some((host) => {
          const named = host.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
          return named !== '' && ('google.com' === named || 'google.com'.endsWith(`.${named}`));
        });
        if (!authorised) {
          send(response, 404, { error: 'Google Maps no está autorizado como incrustación' });
          return;
        }
        try {
          const point = await resolveGoogleMapPoint(url.searchParams.get('url') ?? '');
          if (point === null) {
            send(response, 422, { error: 'la dirección no contiene un lugar reconocible' });
            return;
          }
          response.writeHead(302, {
            location: googleMapEmbedUrl(point),
            'cache-control': 'private, max-age=86400',
            'referrer-policy': 'no-referrer',
            'x-content-type-options': 'nosniff',
          });
          response.end();
        } catch {
          send(response, 502, { error: 'Google Maps no respondió' });
        }
        return;
      }

      if (path === '/health') {
        const visiblePages = graph.pages().filter((page) => isReadablePage(page.id));
        const canAskResident = publicAccess
          ? publicScopedSpace !== null && scopedParticipant !== null && scopedGrant !== undefined
          : true;
        const librarianParticipant = canAskResident ? graph.participant(librarianAgent) : undefined;
          const siteEntry = pageShare?.page ?? (publicScopedSpace === null
            ? (publicSite()?.entryPoint ?? null)
            : (publicScopedSpace.entryPoint !== null && isPublicPage(publicScopedSpace.entryPoint)
              ? publicScopedSpace.entryPoint
              : graph.pages().filter((page) => isPublicPage(page.id))
                  .sort((a, b) => a.title.localeCompare(b.title, 'es'))[0]?.id ?? null));
        send(response, 200, {
          graph: graph.name,
          libraryName: instanceLibraryName(store),
          librarian: librarianParticipant === undefined
            ? null
            : { id: librarianParticipant.id, name: librarianParticipant.name },
          access: publicAccess ? 'anybody' : (who.participant === owner.id ? 'owner' : 'participant'),
          canEdit: publicAccess ? canEditScopedSpace : true,
          canContribute: publicAccess ? canContributeScopedSpace : false,
          canAskLibrarian: canAskResident,
          canViewOwner: !publicOrigin,
          sharedSpace: publicAccess && publicScopedSpace !== null
            ? { slug: publicScopedSpace.slug, name: publicScopedSpace.name }
            : null,
          entryPoint: publicAccess && siteEntry !== null && isPublicPage(siteEntry) ? siteEntry : null,
          transparentBlockTraceability: publicAccess && pageShare === null && publicScopedSpace === null
            ? (publicSite()?.transparentBlockTraceability ?? false)
            : false,
          /*
           * Cómo llama este corpus a las propiedades que Vera necesita conocer.
           *
           * Viaja aquí porque el cliente las necesita antes de escribir nada
           * —un día nace con su clase puesta— y ésta es la primera petición que
           * hace al arrancar.
           */
          names: propertyNames(),
          embedHosts: embedHosts(),
          pages: visiblePages.length,
          blocks: visiblePages.reduce((count, page) => count + graph.blocksOf(page.id).length, 0),
          // El cursor del log privado no es información de la publicación.
          lastSequence: publicAccess ? 0 : graph.log().lastSequence,
        });
        return;
      }

      if (path === '/service-status') {
        const mcpStatusOrigin = options.mcpStatusOrigin ?? options.publicMcpOrigin;
        send(response, 200, await observeServiceStatuses({
          ...(mcpStatusOrigin === undefined ? {} : { mcpOrigin: mcpStatusOrigin }),
          ...(options.conectaHealthUrl === undefined ? {} : { conectaHealthUrl: options.conectaHealthUrl }),
        }));
        return;
      }

      if (path === '/pages') {
        const visible = graph.pages().filter((page) => isReadablePage(page.id));
        const readable = new Set(visible.map((page) => page.id));
        const linkCounts = new Map<string, number>();
        const touch = (page: string): void => {
          linkCounts.set(page, (linkCounts.get(page) ?? 0) + 1);
        };
        /*
         * Una sola pasada por las aristas.
         *
         * Antes cada página volvía a calcular todos sus retroenlaces y cada
         * bloque sus enlaces salientes. Con más de dos mil páginas eso hacía
         * miles de recorridos del grafo para entregar un índice de 340 KB: la
         * base estaba sana, pero el arranque parecía detenido durante varios
         * segundos. Una arista legible cuenta en sus dos extremos; un
         * autoenlace cuenta dos veces, igual que la suma histórica de entrada
         * y salida.
         */
        for (const link of graph.links()) {
          if (
            link.target === null ||
            !readable.has(link.sourcePage) ||
            !readable.has(link.target)
          ) continue;
          touch(link.sourcePage);
          touch(link.target);
        }
        send(
          response,
          200,
          visible.map((page) => ({
            id: page.id,
            title: page.title,
            visibility: page.visibility,
            publicationPath: publicAccess
              ? publicScopedSpace === null
                ? graph.publicationsOf(publicSite()?.id ?? '').find((one) => one.page === page.id)?.path ?? null
                : `s/${publicScopedSpace.slug}/p/${encodeURIComponent(page.title)}`
              : null,
            blockCount: graph.blocksOf(page.id).length,
            // Cuántas aristas toca. El cliente lo usa para no abrir de entrada
            // una página aislada, que se vería como un grafo vacío.
            linkCount: linkCounts.get(page.id) ?? 0,
          })),
        );
        return;
      }

      if (request.method === 'GET' && /^\/shared-spaces\/[^/]+\/manifest$/.test(path)) {
        const slug = decodeURIComponent(path.split('/')[2] ?? '');
        const space = sharedSpaceBySlug(store, slug);
        if (space === null) { send(response, 404, { error: 'la superficie no existe' }); return; }
        const pages = new Set(graph.pages()
          .filter((page) => pageBelongsToSharedSpace(graph, space, page.id) && isReadablePage(page.id))
          .map((page) => page.id));
        const manifest = surfaceManifest({ store, graph, space, readablePages: pages });
        deliver(manifest, {
          surface: 'GET /shared-spaces/:slug/manifest',
          subject: space.id,
          delivered: [space.id, ...manifest.pages.flatMap((page) => [page.id, ...page.blocks.map((block) => block.id)])],
        });
        return;
      }

      /* El rastro hecho librillo: cada `page` es una parada y conserva el orden. */
      if (path === '/booklet/paper' || path === '/booklet/pdf') {
        const asPdf = path.endsWith('/pdf');
        const ids = url.searchParams.getAll('page').slice(0, 64);
        const bookletPages = ids.map((id) => graph.page(id) ?? graph.pageTitled(id));
        if (ids.length === 0 || bookletPages.some((page) => page === undefined)) {
          send(response, 404, { error: 'el recorrido contiene una página que ya no existe' });
          return;
        }
        const found = bookletPages.filter((page): page is NonNullable<typeof page> => page !== undefined);
        if (found.some((page) => !isReadablePage(page.id))) {
          send(response, 404, { error: 'el recorrido contiene una página fuera del territorio' });
          return;
        }
        const title = url.searchParams.get('title')?.trim() || 'Recorrido de Vera';
        const foldSnapshot = url.searchParams.get('fold-snapshot');
        if (foldSnapshot !== null && !paperFoldSnapshots.has(foldSnapshot)) {
          send(response, 410, { error: 'el estado de plegado de este papel expiró' });
          return;
        }
        const explicitFolds = foldSnapshot === null ? null : paperFoldSnapshots.get(foldSnapshot)!;
        const foldsFor = (page: string): readonly string[] => explicitFolds ?? (publicAccess
          ? presentationFoldsOnPage(store, page)
          : foldedOnPage(store, participant, page));
        note(asPdf ? 'GET /booklet/pdf' : 'GET /booklet/paper', found[0]!.id, 0, found.map((page) => page.id));
        if (!asPdf) {
          void composeBooklet({
            title,
            pages: found.map((page) => ({
              title: page.title,
              blocks: graph.blocksOf(page.id).map((block) => ({
                stableId: block.stableId, parent: block.parent,
                position: block.position, content: block.content,
              })),
              folded: foldsFor(page.id),
              assets: assetsOf(page.id),
              embedHosts: embedHosts(),
              indent: url.searchParams.get('sangria') !== null,
              resolveBlock: (stableId) => {
                const cited = graph.block(stableId);
                if (cited === undefined || !isReadablePage(cited.page)) return null;
                return { page: graph.page(cited.page)?.title ?? cited.page, excerpt: cited.content };
              },
            })),
          }, options.diagramRenderer === undefined ? {} : { diagramRenderer: options.diagramRenderer }).then((html) => {
            const body = Buffer.from(html, 'utf8');
            response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': body.byteLength });
            response.end(body);
          }, (error: unknown) => send(response, 500, {
            error: error instanceof Error ? error.message : 'no se pudo componer el librillo',
          }));
          return;
        }
        if (publicAccess && options.publicPreviewPort === undefined) {
          send(response, 503, { error: 'la salida pública para componer PDF no está configurada' });
          return;
        }
        const port = publicAccess ? options.publicPreviewPort! : (request.socket.localPort ?? 4173);
        const query = new URLSearchParams();
        for (const page of found) query.append('page', page.id);
        query.set('title', title);
        if (url.searchParams.get('sangria') !== null) query.set('sangria', '1');
        const foldToken = randomUUID();
        paperFoldSnapshots.set(foldToken, found.flatMap((page) => foldsFor(page.id)));
        query.set('fold-snapshot', foldToken);
        const where = `http://127.0.0.1:${port}/booklet/paper?${query.toString()}`;
        const renderPdf = options.pdfRenderer ?? toPdf;
        void renderPdf(where).then((made) => {
          if ('error' in made) return send(response, 503, made);
          const disposition = url.searchParams.get('inline') !== null ? 'inline' : 'attachment';
          response.writeHead(200, {
            'content-type': 'application/pdf',
            'content-length': made.pdf.byteLength,
            'content-disposition': `${disposition}; filename="recorrido-vera.pdf"; filename*=UTF-8''${encodeURIComponent(`${title}.pdf`)}`,
          });
          response.end(made.pdf);
        }).finally(() => paperFoldSnapshots.delete(foldToken));
        return;
      }

      // El Markdown de una página, tal como git lo recibiría. Se sirve la misma
      // proyección determinista que baja el corpus a disco: exportar y versionar
      // no pueden dar dos textos distintos.
      /*
       * La página en papel, y el PDF que sale de ella.
       *
       * Dos rutas y no una porque son dos cosas distintas: `/paper` es el
       * documento compuesto, que se puede mirar en una pestaña mientras se
       * decide cómo tiene que verse, y `/pdf` es ese mismo documento pasado por
       * un Chrome sin ventana. Componer aquí y no en el navegador de quien lo
       * pide es lo que hace que el PDF sea siempre el mismo: carta, sin
       * encabezados del sistema y sin depender de la impresora que hubiera
       * configurada. Ver paper.ts.
       */
      if (path.startsWith('/pages/') && (path.endsWith('/paper') || path.endsWith('/pdf'))) {
        const asPdf = path.endsWith('/pdf');
        const named = decodeURIComponent(
          path.slice('/pages/'.length, asPdf ? -'/pdf'.length : -'/paper'.length),
        );
        const requested = graph.page(named) ?? graph.pageTitled(named);
        if (requested === undefined) {
          send(response, 404, { error: 'no such page' });
          return;
        }
        if (!isReadablePage(requested.id)) {
          send(response, 404, { error: 'no such page' });
          return;
        }
        const canonical = graph.canonicalPage(requested.id) ?? requested;
        const page = url.searchParams.get('redirect') === 'yes' && isReadablePage(canonical.id)
          ? canonical
          : requested;
        // El papel y el PDF son la página entera, compuesta para irse de aquí.
        // El PDF de verdad se compone pidiéndose el papel a sí mismo por el
        // bucle local, así que ese viaje interno queda anotado también: es la
        // única lectura del registro que no sale a ninguna parte, y verla
        // repetida es la señal de que alguien está bajando páginas en papel.
        note(asPdf ? 'GET /pages/:id/pdf' : 'GET /pages/:id/paper', page.id, 0, [page.id]);

        const foldSnapshot = url.searchParams.get('fold-snapshot');
        if (foldSnapshot !== null && !paperFoldSnapshots.has(foldSnapshot)) {
          send(response, 410, { error: 'el estado de plegado de este papel expiró' });
          return;
        }
        const folded = foldSnapshot === null
          ? publicAccess
            ? presentationFoldsOnPage(store, page.id)
            : foldedOnPage(store, participant, page.id)
          : paperFoldSnapshots.get(foldSnapshot)!;

        if (!asPdf) {
          /*
           * Los diagramas se dibujan aquí, y por eso esto espera.
           *
           * @invariant ADiagramIsDrawnOnPaper. Componer el papel deja de ser
           * inmediato en las páginas que traen figuras —hay que arrancar un
           * navegador— y no en las demás: sin diagramas, `composePaper` no llama
           * a nadie y contesta lo mismo que antes.
           *
           * El PDF no paga esto dos veces: se compone pidiéndose este mismo
           * papel, que ya viene con las figuras puestas.
           */
          void composePaper({
            title: page.title,
            blocks: graph.blocksOf(page.id).map((block) => ({
              stableId: block.stableId,
              parent: block.parent,
              position: block.position,
              content: block.content,
            })),
            folded,
            assets: assetsOf(page.id),
            embedHosts: embedHosts(),
            indent: url.searchParams.get('sangria') !== null,
            /*
             * Lo que dice cada bloque citado, entero.
             *
             * @invariant AQuotedBlockTravelsAsItsWords. Se resuelve aquí porque
             * aquí está el grafo: una cita puede nombrar un bloque de cualquier
             * página, y el papel sólo trae los de ésta.
             */
            resolveBlock: (stableId) => {
              const cited = graph.block(stableId);
              if (cited === undefined || !isReadablePage(cited.page)) return null;
              const from = graph.page(cited.page);
              return { page: from?.title ?? cited.page, excerpt: cited.content };
            },
          }, options.diagramRenderer === undefined ? {} : { diagramRenderer: options.diagramRenderer }).then(
            (html) => {
              const body = Buffer.from(html, 'utf8');
              response.writeHead(200, {
                'content-type': 'text/html; charset=utf-8',
                'content-length': body.byteLength,
              });
              response.end(body);
            },
            (error: unknown) => {
              // Componer no debería fallar —lo que puede fallar es dibujar, y eso
              // se contesta con la fuente a la vista— así que si llega aquí es
              // otra cosa y se dice como lo que es.
              send(response, 500, {
                error: error instanceof Error ? error.message : 'no se pudo componer el papel',
              });
            },
          );
          return;
        }

        /*
         * Chrome pide el papel al propio Vera, por el bucle local.
         *
         * Por su dirección y no por un archivo temporal: así las imágenes, las
         * fuentes y los medios se piden por su ruta de siempre y a su propio
         * origen, y mirar el papel en una pestaña y componerlo en un PDF son la
         * misma página y no dos parecidas.
         */
        if (publicAccess && options.publicPreviewPort === undefined) {
          send(response, 503, { error: 'la salida pública para componer PDF no está configurada' });
          return;
        }
        const port = publicAccess
          ? options.publicPreviewPort!
          : (request.socket.localPort ?? 4173);
        const foldToken = randomUUID();
        paperFoldSnapshots.set(foldToken, folded);
        const paperQuery = new URLSearchParams({ 'fold-snapshot': foldToken });
        if (url.searchParams.get('sangria') !== null) paperQuery.set('sangria', '1');
        const where = `http://127.0.0.1:${port}/pages/${encodeURIComponent(page.id)}/paper?${paperQuery.toString()}`;
        const renderPdf = options.pdfRenderer ?? toPdf;
        void renderPdf(where).then((made) => {
          if ('error' in made) {
            send(response, 503, made);
            return;
          }
          response.writeHead(200, {
            'content-type': 'application/pdf',
            'content-length': made.pdf.byteLength,
            // El nombre del archivo va en las dos formas: la simple para quien
            // sólo entienda ASCII y la codificada para el título de verdad, que
            // lleva tildes y rayas.
            'content-disposition':
              `attachment; filename="${page.title.replace(/[^\w .-]/g, '_')}.pdf"; ` +
              `filename*=UTF-8''${encodeURIComponent(`${page.title}.pdf`)}`,
          });
          response.end(made.pdf);
        }).finally(() => paperFoldSnapshots.delete(foldToken));
        return;
      }

      if (path.startsWith('/pages/') && path.endsWith('/markdown')) {
        const named = decodeURIComponent(
          path.slice('/pages/'.length, -'/markdown'.length),
        );
        const requested = graph.page(named) ?? graph.pageTitled(named);
        if (requested === undefined) {
          send(response, 404, { error: 'no such page' });
          return;
        }
        if (!isReadablePage(requested.id)) {
          send(response, 404, { error: 'no such page' });
          return;
        }
        const canonical = graph.canonicalPage(requested.id) ?? requested;
        const page = url.searchParams.get('redirect') === 'no' || !isReadablePage(canonical.id)
          ? requested
          : canonical;
        const { text } = renderPage(graph, page);
        const body = Buffer.from(text, 'utf8');
        // Esto es la página entera en texto plano, lista para pegarse en otra
        // parte: la forma más completa en que el corpus sale de casa.
        note('GET /pages/:id/markdown', page.id, text.length, [page.id]);
        response.writeHead(200, {
          'content-type': 'text/markdown; charset=utf-8',
          'content-length': body.byteLength,
        });
        response.end(body);
        return;
      }

      if (path.startsWith('/pages/')) {
        const named = decodeURIComponent(path.slice('/pages/'.length));
        // Por identidad primero, por título después. La URL nombra la página por
        // su título porque es lo legible, pero un enlace viejo escrito con el
        // identificador tiene que seguir funcionando después de un renombrado.
        const requestedPage = graph.page(named) ?? graph.pageTitled(named);
        if (requestedPage === undefined) {
          send(response, 404, { error: 'no such page' });
          return;
        }
        if (!isReadablePage(requestedPage.id)) {
          send(response, 404, { error: 'no such page' });
          return;
        }
        const resolution = graph.pageResolution(requestedPage.id);
        // Equivalencia no significa sustitución de la superficie documental.
        // Dos nombres pueden compartir referente y seguir teniendo sentido,
        // tipo y uso propios. Sólo una petición explícita sigue el destino.
        const followsRedirect = url.searchParams.get('redirect') === 'yes';
        const resolvedPage = resolution?.status === 'redirected' &&
          isReadablePage(resolution.canonical.id)
          ? resolution.canonical
          : requestedPage;
        const page = followsRedirect ? resolvedPage : requestedPage;
        const equivalents = graph.equivalentPages(requestedPage.id)
          .filter((member) => member.id !== requestedPage.id)
          .map((member) => ({ id: member.id, title: member.title }));
        const redirection = equivalents.length > 0 && resolution !== undefined
          ? {
              followed: followsRedirect && page.id !== requestedPage.id,
              from: { id: requestedPage.id, title: requestedPage.title },
              target: { id: resolution.canonical.id, title: resolution.canonical.title },
              equivalents,
              chain: resolution.chain.flatMap((id) => {
                const member = graph.page(id);
                return member === undefined ? [] : [{ id: member.id, title: member.title }];
              }),
            }
          : null;
        const pendingSharedProposals = publicAccess ? [] : sharedSpaces(store).flatMap((space) =>
          proposalsForSpace(store, space)
            .filter((proposal) => proposal.page === page.id && proposal.status === 'awaiting_review')
            .map((proposal) => ({ ...proposal, space: space.slug, spaceName: space.name })),
        );
        const root = url.searchParams.get('root');
        const ordered = orderedPageBlocks(graph, page.id, root);
        if (ordered === null) {
          send(response, 404, { error: 'el bloque raíz no existe en esta página' });
          return;
        }
        const cursor = boundedInteger(url.searchParams.get('cursor'), 0, ordered.length);
        const requestedLimit = url.searchParams.get('limit');
        const limit = requestedLimit === null
          ? ordered.length
          : Math.max(1, boundedInteger(requestedLimit, 80, 200));
        const selected = ordered.slice(cursor, cursor + limit);
        const pageBlocks = selected.map(({ block }) => block);
        const depths = new Map(selected.map(({ block, depth }) => [block.stableId, depth]));
        const pageWindow = {
          root,
          cursor,
          limit,
          total: ordered.length,
          nextCursor: cursor + selected.length < ordered.length ? cursor + selected.length : null,
        };

        /*
         * La escritura antes que las lecturas que exigen recorrer el grafo.
         *
         * Esta vista no es un esqueleto: lleva cuanto hace falta para leer,
         * editar y distinguir la procedencia de cada bloque. Lo que deja vacío
         * es lo derivado de otras páginas —retroenlaces, cruces, pertenencia a un
         * concepto y dominios observados—, que el cliente pide después por la
         * ruta completa. @invariant AUsablePageArrivesBeforeItsEnrichment.
         */
        if (url.searchParams.get('stage') === 'readable') {
          deliver({
            id: page.id,
            title: page.title,
            redirection,
            trail: null,
            visibility: page.visibility,
            publication: publicationView(page.id),
            createdAt: page.createdAt,
            createdBy: creatorOf(page.id),
            originCreatedAt: page.originCreatedAt,
            lastEditedAt: graph.lastEditedAt(page.id),
            properties: propertyViewsOf(page.id),
            sharedProposals: pendingSharedProposals,
            /*
             * La equivalencia se valida contra identidades existentes, de modo
             * que su selector no puede depender de que una segunda composición
             * alcance a reemplazar la página que ya se está editando.
             *
             * Los demás dominios siguen en el enriquecimiento. Éste cruza antes
             * porque es parte de la capacidad mínima de escribir correctamente:
             * una copia retenida antigua o una edición abierta durante el segundo
             * viaje deben poder reconocer una página existente sin adivinar su
             * título exacto.
             */
            domains: publicAccess
              ? {}
              : Object.fromEntries(
                  domainKeysOf(page.id)
                    .filter((key) => titleKey(key) === titleKey(graph.propertyNames.same_as_page))
                    .map((key) => [key, domainOf(key, isReadablePage, page.id)]),
                ),
            blocks: pageBlocks.map((block) => ({
              stableId: block.stableId,
              parent: block.parent,
              position: block.position,
              content: block.content,
              depth: depths.get(block.stableId) ?? 0,
              revision: latestBlockRevision(graph, block.stableId),
            })),
            window: pageWindow,
            concept: null,
            propertyValue: null,
            blockProperties: Object.fromEntries(
              pageBlocks
                .map((block) => [block.stableId, graph.propertiesOf(block.stableId)] as const)
                .filter(([, said]) => said.length > 0)
                .map(([id, said]) => [id, said.map((one) => ({ key: one.key, value: one.value }))]),
            ),
            assets: assetsOf(page.id),
            blockRefs: (() => {
              const seen = new Set<string>();
              const found: { id: string; page: string; excerpt: string }[] = [];
              for (const block of pageBlocks) {
                for (const match of block.content.matchAll(/\(\(([^()\s]+)\)\)/g)) {
                  const id = match[1] ?? '';
                  if (id === '' || seen.has(id)) continue;
                  seen.add(id);
                  const target = graph.block(id);
                  if (target === undefined || !isReadablePage(target.page)) continue;
                  found.push({ id, page: target.page, excerpt: excerpt(target.content) });
                }
              }
              return found;
            })(),
            folded: publicAccess
              ? presentationFoldsOnPage(store, page.id)
              : foldedOnPage(store, participant, page.id),
            foldPersistence: publicAccess ? 'local' : 'participant',
            pendingLinks: [],
            spokenOrigins: spokenOriginsOnPage(store, page.id),
            recordings: recordingsInPage(store, page.id),
            authorship: Object.fromEntries(
              pageBlocks
                .map((block) => [block.stableId, graph.authorship(block.stableId)] as const)
                .filter(([, hand]) => hand !== undefined)
                .map(([id, hand]) => [id, {
                  participant: hand?.participant,
                  kind: graph.participant(hand?.participant ?? '')?.kind ?? null,
                  channel: hand?.channel,
                  writtenAt: hand?.writtenAt,
                }]),
            ),
            // Las glosas son la voz privada del presentador. Publicar la página
            // publica sus láminas, nunca aquello que quien presenta se dice al
            // margen. No basta con ocultarlas en el cliente: no cruzan la API.
            glosses: publicAccess ? {} : Object.fromEntries(
              pageBlocks
                .map((block) => graph.gloss(block.stableId))
                .filter((gloss) => gloss !== undefined)
                .map((gloss) => [gloss.block, {
                  content: gloss.content,
                  createdAt: gloss.createdAt,
                  updatedAt: gloss.updatedAt,
                }]),
            ),
            backlinks: [],
            references: [],
            propertyReferences: propertyReferencesOf(page.id, isReadablePage),
            crossingsOut: [],
            crossingsIn: [],
          }, {
            surface: 'GET /pages/:id?stage=readable',
            subject: page.id,
            delivered: [page.id, ...pageBlocks.map((block) => block.stableId)],
          });
          return;
        }
        const glossCrossings = graph.glosses().flatMap((gloss) => {
          const block = graph.block(gloss.block);
          if (block === undefined) return [];
          return referencedTitles(gloss.content).map((targetTitle) => {
            const target = graph.pageTitled(targetTitle);
            return {
              stableId: block.stableId,
              connective: block.stableId,
              said: gloss.content,
              blocks: [block],
              fromBlock: block.stableId,
              fromPage: block.page,
              targetTitle,
              toPage: target?.id ?? null,
              sense: 'directed' as const,
              term: null,
              createdAt: block.createdAt,
              updatedAt: block.createdAt,
            };
          });
        });
        const crossingRow = (crossing: (typeof glossCrossings)[number], outgoing: boolean) => ({
          ...crossing,
          revision: null,
          title: outgoing
            ? (crossing.toPage === null
                ? crossing.targetTitle
                : (graph.page(crossing.toPage)?.title ?? crossing.targetTitle))
            : (graph.page(crossing.fromPage)?.title ?? crossing.fromPage),
          reads: null,
          says: excerpt(graph.block(crossing.fromBlock)?.content ?? ''),
        });

        const detail = {
          id: page.id,
          title: page.title,
          redirection,
          /*
           * El recorrido, cuando la página dice que su orden es un argumento.
           *
           * Viaja con la página y no en una petición aparte porque leer un
           * recorrido es leer su página: pedirlo dos veces haría que el texto y
           * su hilo llegaran en momentos distintos y la página parpadeara al
           * abrirse. Cuando la página no lo declara, viaja nulo y no cuesta nada.
           */
          // El argumento publicado conserva su figura sin ensanchar el sitio:
          // una parada fuera del ámbito permanece como corte opaco, en vez de
          // desaparecer y fabricar una continuidad que el autor nunca escribió.
          trail: (() => {
            const trail = trailOf(page.id);
            return trail === null ? null : projectTrail(trail, isReadablePage);
          })(),
          visibility: page.visibility,
          publication: publicationView(page.id),
          createdAt: page.createdAt,
          createdBy: creatorOf(page.id),
          originCreatedAt: page.originCreatedAt,
          lastEditedAt: graph.lastEditedAt(page.id),
          properties: propertyViewsOf(page.id),
          sharedProposals: pendingSharedProposals,
          propertyReferences: propertyReferencesOf(page.id, isReadablePage),
          objectTemplates: publicAccess ? [] : declaredObjects(),
          // Lo que puede contestarse a cada una de estas claves. El vocabulario
          // declarado gobierna el control; lo observado conserva la evidencia
          // de uso y la cola aún no curada. Sólo viajan las claves de esta página.
          domains: publicAccess
            ? {}
            : Object.fromEntries(
                domainKeysOf(page.id).map((key) => [
                  key,
                  domainOf(key, isReadablePage, page.id),
                ]),
              ),
          blocks: pageBlocks
            .map((block) => ({
              stableId: block.stableId,
              parent: block.parent,
              position: block.position,
              content: block.content,
              depth: depths.get(block.stableId) ?? 0,
              revision: latestBlockRevision(graph, block.stableId),
            })),
          window: pageWindow,
          concept: (() => {
            const names = graph.propertyNames;
            const isConcept = graph.propertiesOf(page.id).some(
              (property) =>
                property.key === names.kind &&
                answersIn(property.value).some((value) => titleKey(value) === titleKey('concepto')),
            );
            if (!isConcept) return null;

            const needle = titleKey(page.title);
            // El índice inverso ya sabe qué páginas enlazan este concepto. No
            // se vuelve a materializar y recorrer la colección completa de
            // enlaces por cada página candidata: en un corpus de dos mil
            // páginas eso multiplicaba decenas de miles de enlaces dos mil
            // veces, retenía gigabytes y hacía parecer caído al servicio.
            const linkedPages = new Set(graph.backlinks(page.id).map((link) => link.sourcePage));
            const members = graph.pages().flatMap((candidate) => {
              if (candidate.id === page.id || !isReadablePage(candidate.id)) return [];
              const blocks = graph.blocksOf(candidate.id);
              const declared = graph.propertiesOf(candidate.id).some(
                (property) =>
                  property.key === names.topic &&
                  answersIn(property.value).some((value) => titleKey(value) === needle),
              );
              const linked = linkedPages.has(candidate.id);
              const matchingBlock = blocks.find((block) => titleKey(block.content).includes(needle));
              const matchingGloss = blocks
                .map((block) => graph.gloss(block.stableId))
                .find((gloss) => gloss !== undefined && titleKey(gloss.content).includes(needle));
              const mentioned = matchingBlock !== undefined || matchingGloss !== undefined;
              if (!declared && !linked && !mentioned) return [];
              const formalization = !linked && matchingBlock !== undefined
                ? formalizationOf(
                    { stableId: matchingBlock.stableId, content: matchingBlock.content },
                    { id: page.id, title: page.title, backlinks: linkedPages.size },
                  )
                : null;
              return [{
                page: candidate.id,
                title: candidate.title,
                excerpt: excerpt(matchingBlock?.content ?? matchingGloss?.content ?? ''),
                declared,
                linked,
                mentioned,
                formalization,
              }];
            }).sort((a, b) => a.title.localeCompare(b.title));
            return { members };
          })(),
          /*
           * Una respuesta de front matter también es una página semántica.
           * La relación se deriva de asignaciones y vocabularios reales: no se
           * guarda un segundo índice ni se disfraza `es` de Nota para seguirlo.
           */
          propertyValue: (() => {
            const needle = titleKey(page.title);
            if (needle === '') return null;
            const definitions = declaredProperties().filter((definition) =>
              definition.field === 'enlace' ||
              definition.field === 'una de' ||
              definition.many ||
              definition.values.length > 0);
            const objects = declaredObjects();
            const byKey = new Map(definitions.map((definition) => [titleKey(definition.name), definition]));
            const membersByKey = new Map<string, { page: string; title: string; excerpt: string }[]>();
            for (const candidate of graph.pages()) {
              if (candidate.id === page.id || !isReadablePage(candidate.id)) continue;
              const matched = new Set<string>();
              for (const property of graph.propertiesOf(candidate.id)) {
                const key = titleKey(property.key);
                if (matched.has(key) || !answersIn(property.value).some((value) => titleKey(value) === needle)) continue;
                const definition = byKey.get(key);
                if (definition === undefined) continue;
                matched.add(key);
                const first = graph.blocksOf(candidate.id)[0];
                const members = membersByKey.get(key) ?? [];
                members.push({ page: candidate.id, title: candidate.title, excerpt: excerpt(first?.content ?? '') });
                membersByKey.set(key, members);
              }
            }
            const properties = definitions.flatMap((definition) => {
              const declaredValues = titleKey(definition.role ?? '') === 'kind'
                ? objects.map((one) => one.name)
                : definition.values;
              const declared = declaredValues.some((value) => titleKey(value) === needle);
              const members = (membersByKey.get(titleKey(definition.name)) ?? [])
                .sort((a, b) => a.title.localeCompare(b.title));
              if (!declared && members.length === 0) return [];
              return [{
                key: definition.name,
                definition: definition.block,
                declared,
                members,
              }];
            }).sort((a, b) => a.key.localeCompare(b.key));
            return properties.length === 0 ? null : { properties };
          })(),
          /*
           * Lo que cuelga de cada bloque.
           *
           * El corpus las trae de Logseq —453 bloques las llevan— y hasta ahora
           * no salían de aquí, así que el cliente no podía enseñar ni el plazo
           * de una tarea ni el testimonio de un cruce. Sólo los bloques que
           * llevan alguna: mandar una entrada vacía por bloque sería doblar el
           * tamaño de una página para decir que no hay nada.
           */
          blockProperties: Object.fromEntries(
            graph
              .blocksOf(page.id)
              .map((block) => [block.stableId, graph.propertiesOf(block.stableId)] as const)
              .filter(([, said]) => said.length > 0)
              .map(([id, said]) => [id, said.map((one) => ({ key: one.key, value: one.value }))]),
          ),
          // Las referencias viajan ya nombradas: el cliente no puede resolver
          // mil títulos de página con mil peticiones más.
          // Sólo los medios que esta página nombra. El bloque conserva su
          // `../assets/foo.png` —lo que mantiene portable la proyección
          // Markdown— y aquí viaja a qué objeto resuelve.
          assets: assetsOf(page.id),
          /*
           * Las dos columnas: lo que esta página afirma sobre otras y lo que
           * otras afirman sobre ella.
           *
           * Separadas y no juntas porque la diferencia es quién lo dijo, que en
           * un corpus con procedencia es la distinción entera. Cada fila lleva
           * el bloque desde el que se afirma: una relación sin su frase es una
           * flecha sin sujeto, dice que hay algo y no qué, y obliga a irse de la
           * página para saberlo —que es lo que un retroenlace sin extracto ya
           * hace hoy—.
           *
           * Un entrante se lee con el recíproco del término y no con el término:
           * lo que A afirma es que contradice a B, y lo que B tiene que leer es
           * que es contradicha por A. Enseñarlo tal cual invertiría el sujeto de
           * la afirmación sin avisar.
           */
          crossingsOut: graph.crossingsOut(page.id)
            .filter((crossing) => crossing.toPage !== null && isReadablePage(crossing.toPage))
            .map((crossing) => ({
            ...crossing,
            revision: graph.revisions()
              .filter((one) => one.crossing === crossing.stableId)
              .at(-1)?.operation ?? null,
            title: crossing.toPage === null ? crossing.targetTitle : (graph.page(crossing.toPage)?.title ?? crossing.targetTitle),
            reads: crossing.term,
            says: crossing.fromBlock === null ? '' : excerpt(graph.block(crossing.fromBlock)?.content ?? ''),
          })).concat(
            glossCrossings
              .filter((crossing) => crossing.fromPage === page.id)
              .filter((crossing) => crossing.toPage !== null && isReadablePage(crossing.toPage))
              .map((crossing) => crossingRow(crossing, true)),
          ),
          crossingsIn: graph.crossingsIn(page.id)
            .filter((crossing) => isReadablePage(crossing.fromPage))
            .map((crossing) => ({
            ...crossing,
            revision: graph.revisions()
              .filter((one) => one.crossing === crossing.stableId)
              .at(-1)?.operation ?? null,
            title: graph.page(crossing.fromPage)?.title ?? crossing.fromPage,
            reads: inverseOf(crossing.term, relationVocabulary()),
            says: crossing.fromBlock === null ? '' : excerpt(graph.block(crossing.fromBlock)?.content ?? ''),
          })).concat(
            glossCrossings
              .filter((crossing) => crossing.toPage === page.id)
              .filter((crossing) => isReadablePage(crossing.fromPage))
              .map((crossing) => crossingRow(crossing, false)),
          ),
          // La denominación de origen de los bloques hablados de esta página.
          spokenOrigins: spokenOriginsOnPage(store, page.id),
          // @guarantee NothingSpokenIsStrandedFromTheWriting: lo hablado dentro
          // de esta página viaja con ella, para que se vea donde se habló y no
          // haya que ir a buscarlo a una lista aparte.
          recordings: recordingsInPage(store, page.id),
          // @invariant GeneratedContentIsAlwaysDistinguishable: de qué mano
          // salió el texto de cada bloque. Viaja con la página y no en una
          // petición aparte, porque distinguir lo escrito de lo generado tiene
          // que costar lo mismo que leer, o no se hará.
          //
          // Es cosa distinta de spokenOrigins: uno dice de dónde vinieron las
          // palabras y el otro quién las escribió por última vez. Un bloque
          // dictado por Herbert y reescrito por el bibliotecario aparece en los dos, y
          // nombrando participantes distintos.
          authorship: Object.fromEntries(
            graph
              .blocksOf(page.id)
              .map((block) => [block.stableId, graph.authorship(block.stableId)] as const)
              .filter(([, hand]) => hand !== undefined)
              .map(([id, hand]) => [
                id,
                {
                  participant: hand?.participant,
                  kind: graph.participant(hand?.participant ?? '')?.kind ?? null,
                  channel: hand?.channel,
                  writtenAt: hand?.writtenAt,
                },
              ]),
          ),
          glosses: publicAccess ? {} : Object.fromEntries(
            graph
              .blocksOf(page.id)
              .map((block) => graph.gloss(block.stableId))
              .filter((gloss) => gloss !== undefined)
              .map((gloss) => [
                gloss.block,
                { content: gloss.content, createdAt: gloss.createdAt, updatedAt: gloss.updatedAt },
              ]),
          ),
          // @invariant FoldingIsNotAChange: qué tiene plegado ESTE participante.
          // No sale del registro de operaciones porque nunca entró en él.
          folded: publicAccess
            ? presentationFoldsOnPage(store, page.id)
            : foldedOnPage(store, participant, page.id),
          foldPersistence: publicAccess ? 'local' : 'participant',
          // @invariant ReferenceResolvesToItsBlock. Las referencias que esta
          // página nombra viajan resueltas: quién es el bloque, en qué página
          // vive y qué dice. Sin esto el cliente tendría que pedir una por una
          // y una referencia sería más cara de mostrar que de escribir.
          blockRefs: (() => {
            const seen = new Set<string>();
            const found: { id: string; page: string; excerpt: string }[] = [];
            for (const block of graph.blocksOf(page.id)) {
              for (const match of block.content.matchAll(/\(\(([^()\s]+)\)\)/g)) {
                const id = match[1] ?? '';
                if (id === '' || seen.has(id)) continue;
                seen.add(id);
                const target = graph.block(id);
                if (target === undefined || !isReadablePage(target.page)) continue;
                found.push({ id, page: target.page, excerpt: excerpt(target.content) });
              }
            }
            return found;
          })(),
          // Qué páginas nombradas desde aquí existen ya y cuáles todavía no.
          //
          // Un enlace a una página que aún no está no es un enlace roto: es la
          // intención de escribirla, y el corpus está lleno de ellas a propósito.
          // Pero leerlo igual que uno que lleva a alguna parte hace que el
          // lector descubra la diferencia sólo al pulsarlo.
          pendingLinks: (() => {
            const pending = new Set<string>();
            for (const block of graph.blocksOf(page.id)) {
              for (const link of graph.linksOf(block.stableId)) {
                if (link.target === null || !isReadablePage(link.target)) {
                  pending.add(link.targetTitle);
                }
              }
            }
            return [...pending];
          })(),
          backlinks: graph.backlinks(page.id)
            .filter((link) => isReadablePage(link.sourcePage))
            .map((link) => {
            const source = graph.page(link.sourcePage);
            const block = link.sourceBlock === null ? undefined : graph.block(link.sourceBlock);
            return {
              page: link.sourcePage,
              block: link.sourceBlock,
              title: source?.title ?? link.sourcePage,
              excerpt: excerpt(block?.content ?? ''),
            };
          }),
          /*
           * Y las que salen: a quién nombra esta página.
           *
           * Estaban en el texto y en ninguna lista. Un enlace saliente se ve
           * leyendo la página entera; el pie contestaba sólo la mitad de la
           * pregunta —quién habla de esto— y no la otra —de qué habla esto—, que
           * es la que dice de qué es vecina una página sin tener que releerla.
           *
           * Se manda una fila por página nombrada y no una por mención: nombrar
           * cinco veces a la misma página es un dato sobre el texto y no sobre el
           * grafo, y una lista que la repitiera cinco veces se leería como cinco
           * vecinas. La frase que viaja es la primera, que es donde se presenta.
           *
           * Un título que nadie ha escrito viaja igual, con `page` nulo. Es lo
           * que el corpus tiene de más honesto: una página nombrada y todavía sin
           * escribir es una deuda a la vista, no un enlace roto.
           */
          references: (() => {
            const seen = new Map<string, { page: string | null; title: string; block: string; excerpt: string }>();
            for (const block of graph.blocksOf(page.id)) {
              for (const link of graph.linksOf(block.stableId)) {
                const readableTarget = link.target !== null && isReadablePage(link.target);
                const target = readableTarget ? graph.page(link.target!) : undefined;
                const key = titleKey(target?.title ?? link.targetTitle);
                if (key === '' || seen.has(key)) continue;
                seen.set(key, {
                  page: readableTarget ? link.target : null,
                  title: target?.title ?? link.targetTitle,
                  block: block.stableId,
                  excerpt: excerpt(block.content),
                });
              }
            }
            return [...seen.values()];
          })(),
        };
        const enrichment = url.searchParams.get('stage') === 'enrichment';
        deliver(enrichment ? {
          id: detail.id,
          domains: detail.domains,
          concept: detail.concept,
          propertyValue: detail.propertyValue,
          pendingLinks: detail.pendingLinks,
          backlinks: detail.backlinks,
          references: detail.references,
          propertyReferences: detail.propertyReferences,
          crossingsOut: detail.crossingsOut,
          crossingsIn: detail.crossingsIn,
          trail: detail.trail,
        } : detail, {
          surface: enrichment ? 'GET /pages/:id?stage=enrichment' : 'GET /pages/:id',
          subject: page.id,
          // Se registra el tramo efectivamente entregado. El cursor existe para
          // no sacar la página completa, así que atribuírsela entera a la
          // exposición volvería opaca precisamente la economía que introduce.
          delivered: enrichment
            ? [page.id]
            : [page.id, ...pageBlocks.map((block) => block.stableId)],
        });
        return;
      }

      // Un objeto se nombra por el hash de su contenido, así que su respuesta
      // nunca cambia: se puede cachear para siempre.
      if (path.startsWith('/media/')) {
        const hash = path.slice('/media/'.length);
        if (
          objectsRoot === null ||
          !HASH.test(hash) ||
          (who.participant !== owner.id && !publicMediaHashes(readablePageIds()).has(hash))
        ) {
          send(response, 404, { error: 'no such media' });
          return;
        }
        const record = mediaByHash(store, hash);
        const file = objectPath(objectsRoot, hash);
        if (record === null || !existsSync(file)) {
          send(response, 404, { error: 'no such media' });
          return;
        }
        response.writeHead(200, {
          'content-type': record.mediaType,
          'content-length': record.byteSize,
          'cache-control': 'public, max-age=31536000, immutable',
          // @invariant ExecutableContentIsolation. Un SVG servido desde este
          // mismo origen es un documento que puede ejecutar guiones y leer lo
          // que el origen tenga. Estas dos cabeceras se lo impiden: sin fuentes
          // permitidas y en un origen opaco, no alcanza nada del grafo.
          'content-security-policy': "default-src 'none'; sandbox",
          'x-content-type-options': 'nosniff',
        });
        createReadStream(file).pipe(response);
        return;
      }

      if (path === '/search') {
        const asked = url.searchParams.get('q') ?? '';
        // La búsqueda pública usa el algoritmo canónico, pero la identidad de
        // frontera `anybody` no se admite al grafo. El resultado se recorta por
        // publicación antes de salir; no se inventa una membresía anónima.
        const without = url.searchParams.getAll('without').filter((one) => [
          'alias_exact', 'exact_phrase', 'coverage', 'rarity', 'exact_token', 'prefix',
          'morphology', 'substring', 'field_class', 'governed_type',
        ].includes(one)) as import('@vera/core').SearchSignalKind[];
        const outcome = graph.search({
          text: asked,
          participant: publicAccess ? owner.id : participant,
          canRead: isReadablePage,
          without,
        });
        const hits = outcome.hits;
        /*
         * Una búsqueda que devolvió doce extractos expuso doce cosas, y el
         * registro tiene que poder nombrarlas: buscar es la manera barata de
         * llevarse el corpus a trozos sin abrir una sola página.
         */
        deliver(hits, {
          surface: 'GET /search',
          subject: asked,
          delivered: hits.map((hit) => hit.block ?? hit.page),
        });
        return;
      }

      if (path === '/search/pages') {
        const asked = url.searchParams.get('q') ?? '';
        const outcome = graph.search({
          text: asked, participant: publicAccess ? owner.id : participant, canRead: isReadablePage,
        });
        const grouped = new Map<string, typeof outcome.hits[number] & { matches: number }>();
        for (const hit of outcome.hits) {
          if (hit.field === 'page_title') continue;
          const previous = grouped.get(hit.page);
          if (previous === undefined) grouped.set(hit.page, { ...hit, matches: 1 });
          else previous.matches += 1;
        }
        const hits = [...grouped.values()];
        deliver(hits, {
          surface: 'GET /search/pages',
          subject: asked,
          delivered: hits.map((hit) => hit.page),
        });
        return;
      }

      if (path === '/glosses') {
        const asked = url.searchParams.get('q') ?? '';
        const matches = graph
          .glosses()
          .filter((gloss) => asked === '' || gloss.content.toLocaleLowerCase().includes(asked.toLocaleLowerCase()))
          .map((gloss) => ({
            block: gloss.block,
            page: graph.block(gloss.block)?.page ?? null,
            content: gloss.content,
            updatedAt: gloss.updatedAt,
          }))
          .filter((gloss) => gloss.page !== null && isReadablePage(gloss.page));
        deliver(
          { count: graph.glosses().length, matches },
          {
            surface: 'GET /glosses',
            subject: asked,
            delivered: matches.flatMap((match) => [match.block, ...(match.page === null ? [] : [match.page])]),
          },
        );
        return;
      }

      if (path.startsWith('/graph/')) {
        const centre = decodeURIComponent(path.slice('/graph/'.length));
        const depth = Number(url.searchParams.get('depth') ?? '2');
        // 2D y 3D sólo necesitan geometría. Las frases que D4 convierte en
        // hojas se entregan únicamente cuando esa vista las pide; enviarlas en
        // cada mapa público hacía viajar cientos de kilobytes invisibles.
        const d4 = url.searchParams.get('detail') === 'd4';
        const topicName = propertyNames().topic;
        const conceptsOf = (page: string): string[] => {
          const seen = new Set<string>();
          const concepts: string[] = [];
          for (const property of graph.propertiesOf(page)) {
            if (titleKey(property.key) !== titleKey(topicName)) continue;
            for (const answer of answersIn(property.value)) {
              const concept = answer.trim();
              const key = titleKey(concept);
              if (concept === '' || seen.has(key)) continue;
              seen.add(key);
              concepts.push(concept);
            }
          }
          return concepts;
        };
        const resourcesOf = (page: string): {
          id: string; url: string; domain: string; page: string;
        }[] => {
          const resources = new Map<string, { id: string; url: string; domain: string; page: string }>();
          for (const block of graph.blocksOf(page)) {
            for (const raw of urlsIn(block.content)) {
              try {
                const parsed = new URL(raw);
                if (!['http:', 'https:'].includes(parsed.protocol)) continue;
                // Una dirección con credenciales no debe volver a presentarse ni
                // como texto operativo ni como destino desde el mapa.
                if (parsed.username !== '' || parsed.password !== '') continue;
                const url = parsed.href;
                if (resources.has(url)) continue;
                resources.set(url, {
                  id: `resource:${createHash('sha256').update(url).digest('hex').slice(0, 16)}`,
                  url,
                  domain: parsed.hostname,
                  page,
                });
              } catch {
                // `urlsIn` encuentra candidatos; la URL válida sigue mandando.
              }
            }
          }
          return [...resources.values()].sort((left, right) => left.url.localeCompare(right.url));
        };
        // El dueño puede mirar el mismo subgrafo publicado sin dejar de ser
        // dueño. Esto filtra sólo el mapa; no cambia la autoridad de la petición.
        const publishedMap = publicAccess || url.searchParams.get('published') === '1';
        const territorialMap = readablePageIds().size !== graph.pages().length;
        if (publishedMap || territorialMap) {
          const requestedCentre = graph.page(centre) ?? graph.pageTitled(centre);
          const allowed = publishedMap ? scopedPageIds : readablePageIds();
          if (requestedCentre === undefined || !allowed.has(requestedCentre.id)) {
            send(response, 404, { error: 'no such page' });
            return;
          }
          const resolvedCentre = graph.canonicalPage(requestedCentre.id) ?? requestedCentre;
          const centred = allowed.has(resolvedCentre.id) ? resolvedCentre : requestedCentre;

          // El mapa público se calcula sobre el subgrafo inducido. Filtrar un
          // vecindario privado después de recorrerlo revelaría que dos páginas
          // públicas están conectadas por algo oculto.
          const neighbours = new Map<string, Set<string>>();
          const projected = new Set([...allowed].map((id) => {
            const canonical = graph.canonicalPage(id)?.id ?? id;
            return allowed.has(canonical) ? canonical : id;
          }));
          for (const id of projected) neighbours.set(id, new Set());
          for (const id of allowed) {
            const source = graph.canonicalPage(id)?.id ?? id;
            if (!projected.has(source)) continue;
            for (const block of graph.blocksOf(id)) {
              for (const link of graph.linksOf(block.stableId)) {
                if (link.target === null || !allowed.has(link.target)) continue;
                const target = graph.canonicalPage(link.target)?.id ?? link.target;
                if (!projected.has(target) || source === target) continue;
                neighbours.get(source)?.add(target);
                neighbours.get(target)?.add(source);
              }
            }
          }
          const typedEdges = propertyReferenceEdges(isReadablePage);
          for (const edge of typedEdges) {
            if (!allowed.has(edge.source) || !allowed.has(edge.target)) continue;
            const source = graph.canonicalPage(edge.source)?.id ?? edge.source;
            const target = graph.canonicalPage(edge.target)?.id ?? edge.target;
            if (!projected.has(source) || !projected.has(target) || source === target) continue;
            neighbours.get(source)?.add(target);
            neighbours.get(target)?.add(source);
          }
          // Un espacio compartido es la figura completa que su pertenencia
          // recorta. Si se redujera al vecindario de la página abierta, una
          // portada deliberadamente aislada ocultaría las demás componentes
          // del espacio —precisamente la estructura que se vino a mirar.
          // El sitio público canónico conserva, en cambio, el mapa local por
          // profundidad que ya tenía.
          const shown = publicScopedSpace === null
            ? (() => {
                const distances = new Map<string, number>([[centred.id, 0]]);
                const queue = [centred.id];
                while (queue.length > 0) {
                  const current = queue.shift()!;
                  const distance = distances.get(current)!;
                  if (distance >= depth) continue;
                  for (const next of neighbours.get(current) ?? []) {
                    if (distances.has(next)) continue;
                    distances.set(next, distance + 1);
                    queue.push(next);
                  }
                }
                return new Set(distances.keys());
              })()
            : new Set(projected);
          // Una preparación/argumento puede llevar perlas de bloque. Esas citas
          // no son aristas globales, pero al enfocar la obra su página canónica
          // sí pertenece al hilo y tiene que estar disponible para dibujarlo.
          for (const stop of trailOf(centred.id)?.route ?? []) {
            if (stop.page !== null && allowed.has(stop.page)) shown.add(stop.page);
          }
          const links: { source: string; target: string; kind?: 'property-reference'; label?: string }[] = [];
          for (const source of shown) {
            for (const target of neighbours.get(source) ?? []) {
              if (!shown.has(target) || source.localeCompare(target) >= 0) continue;
              const property = typedEdges.find((edge) => {
                const from = graph.canonicalPage(edge.source)?.id ?? edge.source;
                const to = graph.canonicalPage(edge.target)?.id ?? edge.target;
                return (from === source && to === target) || (from === target && to === source);
              });
              links.push(property === undefined
                ? { source, target }
                : {
                    source,
                    target,
                    kind: 'property-reference',
                    label: property.evidence.phrase.split('::', 1)[0]!.trim(),
                  });
            }
          }
          send(response, 200, {
            nodes: [...shown].map((id) => ({
              id,
              name: graph.page(id)?.title ?? id,
              central: id === centred.id,
              distance: id === centred.id ? 0 : 1,
              trail: trailOf(id) !== null,
              degree: neighbours.get(id)?.size ?? 0,
              blockCount: graph.blocksOf(id).length,
              ...(d4 ? {
                lines: graph.blocksOf(id).map((block) => ({
                  block: block.stableId,
                  content: block.content,
                  gloss: graph.gloss(block.stableId)?.content ?? null,
                })),
              } : { concepts: conceptsOf(id) }),
            })),
            links,
            resources: d4 ? [] : resourcesOf(centred.id),
          });
          return;
        }
        const requestedCentre = graph.page(centre) ?? graph.pageTitled(centre);
        const centred = requestedCentre === undefined
          ? undefined
          : graph.canonicalPage(requestedCentre.id) ?? requestedCentre;
        const focusedTrail = centred === undefined ? null : trailOf(centred.id);
        // La frontera acepta título o identidad, como las demás lecturas de
        // página y como promete `vera_vecindario`. El núcleo recorre por
        // identidad estable: una vez resuelto el título no debe volver a pasar
        // la grafía humana como si fuera un PageId.
        const hood = graph.neighbourhood({
          centre: centred?.id ?? centre,
          depth,
          participant,
          additionalEdges: propertyReferenceEdges(isReadablePage),
        });
        const heldPages = new Set(hood.nodes.map((node) => node.page));
        const threadPages = new Set(
          (focusedTrail?.route ?? []).flatMap((stop) => stop.page === null ? [] : [stop.page]),
        );
        const extraThreadNodes = [...threadPages]
          .filter((page) => !heldPages.has(page))
          .map((page) => ({
            page,
            distance: 1,
            degree: 0,
            blockCount: graph.blocksOf(page).length,
          }));
        const mappedNodes = [...hood.nodes, ...extraThreadNodes];
        // El vecindario entrega títulos y aristas de páginas que nadie pidió por
        // su nombre: pedir profundidad 4 desde una página es llevarse el mapa.
        note(
          'GET /graph/:centre',
          `${centre} · profundidad ${depth}`,
          0,
          mappedNodes.map((node) => node.page),
        );
        /*
         * El mapa no es una descarga encubierta de 145 páginas.
         *
         * D4 sólo proyecta el bloque que origina cada arista visible. Antes se
         * enviaban todos los bloques de cada vecino (2,8 MB en un caso real).
         * `neighbourhood` ya conserva la arista escrita y su bloque de evidencia:
         * reutilizarlos evita reconstruir un segundo índice global en cada
         * petición y `neededBlocks` recorta la carga a las frases que sostienen
         * este mapa.
         */
        const referenceLinks = hood.edges.map((edge) => {
            if (edge.evidence.kind === 'property_reference') {
              return {
                source: edge.source,
                target: edge.target,
                block: null,
                targetTitle: graph.page(edge.target)?.title ?? edge.target,
                kind: 'property-reference' as const,
                label: edge.evidence.phrase.split('::', 1)[0]?.trim() ?? null,
                explanation: edge.evidence.phrase,
              };
            }
            return {
              source: edge.source,
              target: edge.target,
              block: edge.evidence.block,
              targetTitle: graph.page(edge.target)?.title ?? edge.target,
              kind: graph.gloss(edge.evidence.block) !== undefined
                ? 'gloss'
                : 'reference',
            };
          });
        const crossingLinks = graph.crossings().flatMap((crossing) => {
              if (crossing.toPage === null) return [];
              const source = graph.canonicalPage(crossing.fromPage)?.id ?? crossing.fromPage;
              const target = graph.canonicalPage(crossing.toPage)?.id ?? crossing.toPage;
              if (source === target || !heldPages.has(source) || !heldPages.has(target)) return [];
              return [{
                source,
                target,
                block: crossing.blocks[0]?.stableId ?? null,
                kind: 'crossing' as const,
                crossing: crossing.stableId,
                blocks: crossing.blocks.map((block) => ({
                  stableId: block.stableId,
                  parent: block.parent,
                  position: block.position,
                  content: block.content,
                })),
                targetTitle: graph.page(target)?.title ?? target,
                label: crossing.term,
                explanation: crossing.blocks.map((block) => block.content).join('\n'),
              }];
            });
        const responseLinks = [...referenceLinks, ...crossingLinks];
        const neededBlocks = new Set(
          referenceLinks.flatMap((link) => link.block === null ? [] : [link.block]),
        );
        for (const stop of focusedTrail?.route ?? []) {
          if (stop.targetBlock !== undefined) neededBlocks.add(stop.targetBlock);
        }
        // La forma que ya consumen renderGraph, renderGraph3D y D4.
        send(response, 200, {
          nodes: mappedNodes.map((node) => ({
            id: node.page,
            name: graph.page(node.page)?.title ?? node.page,
            central: node.distance === 0,
            distance: node.distance,
            trail: trailOf(node.page) !== null,
            degree: node.degree,
            blockCount: node.blockCount,
            ...(d4 ? {
              lines: graph.blocksOf(node.page)
                .filter((block) => neededBlocks.has(block.stableId))
                .map((block) => ({
                  block: block.stableId,
                  content: block.content,
                  gloss: graph.gloss(block.stableId)?.content ?? null,
                })),
            } : { concepts: conceptsOf(node.page) }),
          })),
          links: responseLinks,
          resources: d4 || centred === undefined ? [] : resourcesOf(centred.id),
        });
        return;
      }

      if (request.method === 'GET' && /^\/participants\/[^/]+$/.test(path)) {
        // participant-profiles.allium — una proyección de sistema, no una página
        // editable capaz de conceder permisos o reescribir la historia.
        // El origen público responde como ante cualquier dato privado: ausencia.
        if (publicAccess) {
          send(response, 404, { error: 'no existe el participante' });
          return;
        }
        let participantId: string;
        try {
          participantId = decodeURIComponent(path.slice('/participants/'.length));
        } catch {
          send(response, 400, { error: 'la identidad de participante no es una dirección válida' });
          return;
        }
        const canonicalId = canonicalParticipant(store, participantId);
        const participant = graph.participant(canonicalId);
        if (participant === undefined) {
          send(response, 404, { error: `no existe el participante ${participantId}` });
          return;
        }

        // La relación semántica es declarada y estable: compartir nombre no
        // basta para afirmar que una página habla de esta identidad operativa.
        const aliases = participantAliases(store, canonicalId);
        const semanticPages = graph.pages()
          .filter((page) => isReadablePage(page.id) && graph.propertiesOf(page.id).some(
            (property) => property.key.trim().toLowerCase() === 'identidad participante' &&
              aliases.includes(property.value.trim()),
          ))
          .map((page) => ({ id: page.id, title: page.title }));
        const semanticPageIds = new Set(semanticPages.map((page) => page.id));
        const semanticKind = participant.kind === 'agent' ? 'agente' : 'persona';
        const semanticCandidates = graph.pages()
          .filter((page) => isReadablePage(page.id))
          .filter((page) => semanticPageIds.has(page.id) || graph.propertiesOf(page.id).some(
            (property) => property.key.trim().toLowerCase() === 'tipo' &&
              property.value.trim().toLowerCase() === semanticKind,
          ))
          .filter((page) => !graph.propertiesOf(page.id).some(
            (property) => property.key.trim().toLowerCase() === 'identidad participante' &&
              !aliases.includes(property.value.trim()),
          ))
          .map((page) => ({ id: page.id, title: page.title }))
          .sort((left, right) => left.title.localeCompare(right.title, 'es'));
        const canLinkSemanticIdentity = participant.kind === 'agent'
          ? canGovernAgent(participant.id)
          : ownerOnly() === null || (isCollectivePerson() && who.participant === participant.id);

        const credentials = participant.kind === 'agent'
          ? listCredentials(store).filter((credential) => aliases.includes(credential.participant))
          : [];
        const authorizedBy = [...new Set(credentials.map((credential) => credential.issuedBy))]
          .map((id) => graph.participant(id))
          .filter((one): one is NonNullable<typeof one> => one !== undefined && one.kind === 'human')
          .map((one) => ({ id: one.id, name: one.name, kind: one.kind, status: one.status }));

        send(response, 200, {
          participant: {
            id: participant.id,
            name: participant.name,
            kind: participant.kind,
            status: participant.status,
          },
          aliases: aliases.slice(1).map((id) => {
            const historical = graph.participant(id) ?? store.db.prepare(
              'SELECT id,name,kind,status FROM participants WHERE id=?',
            ).get(id);
            const reconciliation = store.db.prepare(`SELECT reason,reconciled_by,reconciled_at
              FROM participant_reconciliations WHERE duplicate_id=?`).get(id);
            return { historical, reconciliation };
          }),
          nameHistory: store.db.prepare(`SELECT former_name AS formerName,new_name AS newName,
            changed_by AS changedBy,changed_at AS changedAt FROM participant_name_history
            WHERE participant_id=? ORDER BY changed_at`).all(canonicalId),
          semanticPages,
          semanticCandidates: canLinkSemanticIdentity ? semanticCandidates : [],
          canLinkSemanticIdentity,
          authorization: participant.kind === 'agent'
            ? {
                authorizedBy,
                canManage: canGovernAgent(participant.id),
                credentials: {
                  active: credentials.filter((credential) => credential.status === 'active').length,
                  revoked: credentials.filter((credential) => credential.status === 'revoked').length,
                },
                credentialList: credentials,
              }
            : null,
        });
        return;
      }

      if (path === '/activity') {
        const folded = activityOf(graph);
        const requestedParticipant = url.searchParams.get('participant');
        const participant = requestedParticipant === null ? null : canonicalParticipant(store, requestedParticipant);
        const person = participant === null ? null : graph.participant(participant);
        if (requestedParticipant !== null && person === undefined) {
          send(response, 404, { error: `no existe el participante ${requestedParticipant}` });
          return;
        }
        const participantIds = participant === null ? [] : participantAliases(store, participant);
        const before = Number(url.searchParams.get('before') ?? Number.POSITIVE_INFINITY);
        const limit = 200;
        const activity = folded.activity
          .filter((one) => one.sequence < before && one.page !== null && isReadablePage(one.page.id)
            && (participant === null || participantIds.includes(one.participant)))
          .slice(0, limit);
        const more = activity.length === limit;
        send(response, 200, {
          activity,
          deletedPages: who.participant === owner.id ? folded.deletedPages.filter(
            (one) => participant === null || participantIds.includes(one.participant),
          ) : [],
          participant: person == null ? null : {
            id: participant!, name: person.name, kind: person.kind, status: person.status,
          },
          nextBefore: more ? activity[activity.length - 1]?.sequence ?? null : null,
        });
        return;
      }

      if (path === '/ops') {
        const since = Number(url.searchParams.get('since') ?? '0');
        send(
          response,
          200,
          graph
            .operations()
            .filter((op) => op.sequence > since)
            .filter((op) => {
              // Una eliminación debe seguir viajando cuando su página ya no
              // puede aparecer entre las páginas legibles. En la Vera personal
              // el dueño conocía esa página y necesita la lápida para retirar
              // las copias retenidas de sus otros aparatos. Otros lectores no
              // reciben una identidad histórica que su alcance actual no prueba.
              if (op.submission.change.kind === 'remove_page') {
                return who.participant === owner.id;
              }
              const page = pageTouchedBy(op.submission.change, op.subjectId, (id) => graph.block(id)?.page);
              return page !== null && isReadablePage(page);
            })
            .map((op) => ({
              sequence: op.sequence,
              originId: op.originId,
              kind: op.submission.change.kind,
              subjectId: op.subjectId,
              /*
               * A qué página tocó.
               *
               * Sin esto, quien pregunta «¿qué ha pasado desde mi cursor?» recibe
               * identificadores de bloque sueltos y no puede contestar la única
               * pregunta que le importa —«¿tocaron lo que estoy leyendo?»— sin
               * pedir las páginas, que es justamente lo que preguntar por
               * operaciones venía a evitar. @guarantee KnowingIsCheapAndTakingIsNot.
               *
               * Nulo cuando la operación borró aquello por lo que se preguntaría:
               * de un bloque que ya no está no se puede averiguar dónde vivía, y
               * decirlo es más honesto que callar la operación entera.
               */
              page: pageTouchedBy(op.submission.change, op.subjectId, (id) => graph.block(id)?.page),
              authoredBy: op.submission.submittedBy,
              channel: op.submission.channel,
            })),
        );
        return;
      }

      /*
       * El registro de exposición, para poder mirarlo.
       *
       * Un registro que no se puede leer no vigila nada. Dos preguntas: qué se
       * ha llevado alguien —`?participant=`— y cuánto contexto recibió. Las
       * identidades de cada bloque no se duplican aquí: esa materialización
       * crecía mucho más rápido que el corpus que pretendía vigilar.
       *
       * Mirar el registro no se anota a sí mismo: haría crecer el registro cada
       * vez que se abre y el registro dejaría de ser sobre el corpus.
       */
      if (path === '/exposures') {
        const who = url.searchParams.get('participant');
        const most = Number(url.searchParams.get('most') ?? '100');
        const found = exposuresOf(store, {
          participant: who ?? undefined,
          since: Number(url.searchParams.get('since') ?? '0'),
          most,
        });
        send(response, 200, {
          count: found.length,
          exposures: found.map((one) => ({
            ...one,
            name: graph.participant(one.participant)?.name ?? one.participant,
          })),
        });
        return;
      }

      if (path === '/invariants') {
        send(response, 200, checkInvariants(graph));
        return;
      }

      if (path === '/p5-frame.html') {
        response.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-length': Buffer.byteLength(p5FrameDocument),
          'cache-control': IMMUTABLE,
          'x-content-type-options': 'nosniff',
        });
        response.end(p5FrameDocument);
        return;
      }

      if (path === '/p5.min.js') {
        response.writeHead(200, {
          'content-type': 'text/javascript; charset=utf-8',
          'cache-control': IMMUTABLE,
          'x-content-type-options': 'nosniff',
        });
        createReadStream(p5RuntimePath).pipe(response);
        return;
      }

      if (serveStatic(response, path, publicAccess)) return;

      // Reserva para las rutas de la aplicación. `/p/Lectogram` no es un archivo
      // y nunca lo será: es la propia aplicación pidiendo abrirse en esa página.
      // Sin esto, escribir la dirección a mano o recargar devolvía un 404, que
      // es tanto como no tener enrutado.
      if (
        webRoot !== null &&
        !path.startsWith('/api') &&
        serveStatic(response, '/index.html', publicAccess)
      ) {
        return;
      }

      send(response, 404, { error: 'not found' });
    } catch (error) {
      diagnose('error', 'Servidor', error instanceof Error ? error.message : 'fallo desconocido');
      send(response, 400, { error: error instanceof Error ? error.message : 'bad request' });
    }
  };

  // El grafo se expone por función y no por valor: puede reconstruirse, y quien
  // lo tuviera capturado se quedaría mirando el de antes.
  return {
    handle: (request, response) => void handle(request, response, false),
    handlePublic: (request, response) => void handle(request, response, true),
    get graph() {
      return graph;
    },
    store,
    close: () => {
      clearInterval(retryLibrarianDispatches);
      clearInterval(librarianRoutineTimer);
      if (federationAutoReconcileTimer !== null) clearInterval(federationAutoReconcileTimer);
      if (options.voiceConfiguration !== undefined) options.voiceConfiguration.close();
      else options.speech?.close();
      store.close();
    },
  };
}

export function listen(options: ServerOptions & { port: number; host?: string }): {
  close(): Promise<void>;
  vera: VeraServer;
} {
  const vera = createVeraServer(options);
  const http = createServer((request, response) => vera.handle(request, response));
  // Loopback por defecto: Vera no autentica y `POST /operations` muta el grafo,
  // así que escuchar en todas las interfaces la deja escribible por cualquiera
  // en la red física. Quien la publique elige el frente (p. ej. tailscale serve,
  // que termina TLS y reenvía desde esta misma máquina).
  http.listen(options.port, options.host ?? '127.0.0.1');
  const preview = options.publicPreviewPort === undefined
    ? null
    : createServer((request, response) => vera.handlePublic(request, response));
  preview?.listen(options.publicPreviewPort, '127.0.0.1');
  const servers = preview === null ? [http] : [http, preview];
  return {
    vera,
    close: async () => {
      await Promise.all(
        servers.map(
          (server) =>
            new Promise<void>((done) => {
              server.close(() => done());
            }),
        ),
      );
      vera.close();
    },
  };
}
