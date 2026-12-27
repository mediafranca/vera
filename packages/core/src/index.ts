// @vera/core — el dominio de Vera.
//
// Traducido desde specs/core.allium, change-application.allium,
// query-language.allium, search-index.allium y graph-navigation.allium.
// No conoce SQL, HTTP ni el sistema de archivos: eso lo aportan packages/store,
// packages/server y packages/importer sobre esta base.

export { VeraGraph } from './graph.ts';
export { checkInvariants } from './invariants.ts';

export {
  and,
  contentTerm,
  currentPageTerm,
  linkedFrom,
  linksTo,
  not,
  or,
  pageTerm,
  propertyTerm,
  relatedFrom,
  relatesTo,
  tagTerm,
  taskTerm,
  titleTerm,
} from './query.ts';
export type { QueryExpression } from './query.ts';

export { looksLikeQuery, readQuery, writeQuery } from './query-source.ts';

/*
 * Deshacer lo último, calculado sobre el registro y no sobre una pila en
 * memoria: los estados anteriores ya están todos guardados. Ver undo.ts.
 */
export {
  GESTURE_GAP,
  UNDO_ORIGIN,
  blockBefore,
  contraryOf,
  gesturesIn,
  invert,
  lastGesture,
  nextToRedo,
  nextToUndo,
  pageOf,
  pagesOf,
  runOf,
} from './undo.ts';
export type { Inverse, Undoing, World } from './undo.ts';

/*
 * Las dos páginas que dicen de qué está hecho este corpus: qué propiedades hay y
 * qué clase de campo es cada una, y qué objetos hay y qué propiedades los
 * constituyen. Ver ontology.ts.
 */
export {
  canonicalGeographicPosition,
  FIELD_KINDS,
  fieldKindOf,
  geographicPosition,
  missingFor,
  propertyDeclarationForKey,
  readFieldValue,
  readObjectDeclarations,
  readPropertyDeclarations,
  readRelationDeclarations,
} from './ontology.ts';
export type {
  DeclaredBlock,
  FieldKind,
  FieldValueReading,
  FieldValueState,
  ObjectDeclaration,
  PropertyDeclaration,
  PropertySubject,
  RelationDeclaration,
} from './ontology.ts';

/*
 * Cómo se lee un bloque escrito en Markdown.
 *
 * Está en el dominio porque lo necesitan dos superficies —la pantalla y el
 * papel— y una segunda copia habría acabado diciendo otra cosa del mismo texto.
 */
export {
  embedIn,
  embedHostAllowed,
  editorialImages,
  embeddedMapCamera,
  embeddedMapHeight,
  embeddedMapConfig,
  headingAnchor,
  markdownHeadings,
  markdownInlineText,
  inlineMarkdown,
  renderMarkdown,
  uniqueAnchors,
  writeEditorialImage,
} from './markdown.ts';
export { executableFrameBridge } from './markdown.ts';
export type { EditorialImage, EmbedCapability, ImageLayout, MarkdownHeading } from './markdown.ts';
export type {
  EmbeddedMap3DCamera,
  EmbeddedMapCamera,
  EmbeddedMapConfig,
  EmbeddedMapPlanarCamera,
} from './markdown.ts';

/*
 * Lo dibujado a mano: sus trazos son el texto de su bloque. Ver drawing.ts y
 * specs/hand-drawing.allium.
 */
export {
  DRAWING_FENCE,
  DRAWING_INKS,
  NIB,
  drawingSvg,
  extentsOf,
  looksLikeDrawing,
  readDrawing,
  inkOf,
  segmentsOf,
  widthAt,
  writeDrawing,
} from './drawing.ts';
export type { DrawingInk, DrawnSvg, Extents, Nib, Point, Segment, Stroke } from './drawing.ts';
export type { RenderOptions } from './markdown.ts';
export { markdownTableCells, readMarkdownTable, writeMarkdownTable } from './markdown-table.ts';
export type { MarkdownTable, TableAlignment } from './markdown-table.ts';
export { answersIn, listedValues } from './vocabulary.ts';

export {
  STARTER_RELATIONS,
  DEFAULT_RELATION_NAMES,
  inverseOf,
  isSymmetric,
  relationKeyOf,
  senseIn,
  titleIn,
  namesFromRelationRoles,
} from './relations.ts';
export {
  DEFAULT_PROPERTY_NAMES,
  DERIVED,
  SPECIAL_KIND,
  derivedRole,
  namesFromRoles,
  readPropertyNames,
} from './property-names.ts';
export type { PropertyNames, PropertyRole } from './property-names.ts';
export type { Crossing, CrossingSense, RelationNames, RelationRole, RelationTerm } from './relations.ts';
export type { QuerySource, QueryUnreadable, QueryView } from './query-source.ts';

export {
  ARGUMENT_KIND,
  ARGUMENT_MATURITY_KEY,
  ARGUMENT_PREPARATION_KIND,
  argumentMaturity,
  argumentMaturityChanges,
  compositionStage,
  compositionStageChanges,
  compositionTemplateFor,
  isArgumentPreparation,
  isArgumentWork,
} from './argument-workbench.ts';
export type {
  ArgumentMaturity,
  ArgumentMaturityChange,
} from './argument-workbench.ts';

export {
  suggestTitles,
  calendarDay,
  excerpt,
  isDateTitle,
  matches,
  queryMacroText,
  referencedTags,
  referencedTitles,
  searchStem,
  searchTokenMatch,
  searchTokens,
  titleKey,
} from './text.ts';
export type { SearchTokenMatch } from './text.ts';

/*
 * Cómo se escribe la dirección pública de una publicación. En el dominio porque
 * la usan quien publica y el generador del sitio, y dos versiones de la misma
 * regla acabarían sirviendo una URL distinta de la que se prometió.
 */
export {
  canonicalUrl,
  normaliseCanonicalDomain,
  normalisePublicPath,
  suggestedPathFor,
} from './site.ts';

export {
  CHANGE_KINDS,
  CONTRIBUTION_CHANNELS,
  CONTRIBUTION_RELATIONS,
  LINEAGE_SOURCE_KINDS,
  PARTICIPANT_KINDS,
  PARTICIPANT_STATUSES,
  VISIBILITIES,
} from './types.ts';

export type {
  Authorship,
  Block,
  BlockId,
  Change,
  ChangeKind,
  ContributionChannel,
  ContributionLineage,
  ContributionRelation,
  CrossingId,
  GraphId,
  GraphNeighbourhood,
  InvariantViolation,
  LineageSourceKind,
  NeighbourhoodEdge,
  NeighbourhoodEdgeEvidence,
  NeighbourhoodNode,
  NeighbourhoodPathStep,
  NeighbourhoodRelationKind,
  Operation,
  OperationInput,
  OriginEvidence,
  Page,
  PageId,
  PageLink,
  Participant,
  ParticipantId,
  ParticipantKind,
  ParticipantStatus,
  PersonalSite,
  PersonalSiteId,
  PropertyAssignment,
  Publication,
  PublicationId,
  Revision,
  SearchHit,
  SearchOutcome,
  SearchSignal,
  SearchSignalKind,
  SearchableField,
  Submission,
  SubmitOutcome,
  UnportedQuery,
  Visibility,
} from './types.ts';

export {
  TESTIMONY_KEY,
  TRAIL_KIND,
  isTrail,
  readTrail,
  projectTrail,
  readingOrder,
  type CrossingKind,
  type Trail,
  type TrailBlock,
  type TrailCrossing,
  type TrailNode,
  type TrailReading,
} from './trail.ts';

export {
  LIST_KEY,
  NUMBERED,
  hasTypedOrdinal,
  readChildListStyle,
  withoutTypedOrdinal,
  type ChildListStyle,
} from './list.ts';

export {
  DEADLINE_KEY,
  MARKS,
  TASK_STATES,
  convertLegacy,
  looksLegacy,
  nextState,
  readTask,
  writeTask,
  type Converted,
  type Task,
  type TaskState,
} from './task.ts';

export { cellStates, dependentsOf, dependentsOfName, notebookGraph, playPlan } from './notebook.ts';
export type { CellState, NotebookGraph, NotebookNode, PlayPlan, UpstreamPolicy } from './notebook.ts';
