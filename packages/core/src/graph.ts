// El grafo de Vera materializado en memoria.
//
// Regla que gobierna este archivo: submitOperation() es la única vía de
// escritura. Todo lo demás es lectura. Eso es lo que materializa
// @guarantee EqualMutationPath: humanos y agentes cruzan la misma frontera, y
// ninguno tiene una puerta trasera.

import { answersIn, listedValues } from './vocabulary.ts';
import { readTask } from './task.ts';
import type { TaskState } from './task.ts';
import { normaliseCanonicalDomain, normalisePublicPath } from './site.ts';
import { looksLikeQuery, readQuery } from './query-source.ts';
import {
  DEFAULT_RELATION_NAMES,
  relationKeyOf,
  senseIn,
  titleIn,
} from './relations.ts';
import type { Crossing, RelationNames } from './relations.ts';
import { DEFAULT_PROPERTY_NAMES, derivedRole } from './property-names.ts';
import { CONTRIBUTION_RELATIONS, LINEAGE_SOURCE_KINDS } from './types.ts';
import type { PropertyNames, PropertyRole } from './property-names.ts';
import {
  calendarDay,
  excerpt,
  isDateTitle,
  matches,
  queryMacroText,
  referencedTags,
  referencedTitles,
  retitleLinks,
  searchStem,
  searchTokenMatch,
  searchTokens,
  titleKey,
} from './text.ts';
import type { QueryExpression } from './query.ts';
import type {
  Authorship,
  Block,
  BlockId,
  Change,
  ContributionChannel,
  ContributionLineage,
  CrossingId,
  GraphId,
  GraphNeighbourhood,
  NeighbourhoodEdge,
  NeighbourhoodNode,
  NeighbourhoodPathStep,
  OperationInput,
  Operation,
  Page,
  PageId,
  PageLink,
  Participant,
  ParticipantId,
  ParticipantKind,
  PersonalSite,
  PersonalSiteId,
  PropertyAssignment,
  Gloss,
  OperationId,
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

const FIELD_ORDER: Record<SearchableField, number> = {
  page_title: 0,
  block_content: 1,
  property_value: 2,
  audio_transcript: 3,
  gloss_content: 4,
};

const FIELD_SCORE: Record<SearchableField, number> = {
  page_title: 80,
  block_content: 50,
  property_value: 35,
  audio_transcript: 25,
  gloss_content: 30,
};

const TOKEN_SCORE = {
  exact_token: 50,
  prefix: 30,
  morphology: 25,
  substring: 15,
} as const;

interface SearchCandidate {
  page: PageId;
  block: BlockId | null;
  field: SearchableField;
  text: string;
  propertyKey: string | null;
  tokens: string[];
}

interface SearchCandidateCache {
  candidates: SearchCandidate[];
  exact: Map<string, number[]>;
  stems: Map<string, number[]>;
  prefixes: Map<string, number[]>;
}

interface PageEquivalenceIndex {
  adjacency: Map<PageId, Set<PageId>>;
  outgoing: Map<PageId, PageId[]>;
  representative: Map<PageId, PageId>;
  unresolved: Set<PageId>;
}

export class VeraGraph {
  readonly id: GraphId;
  readonly name: string;

  #participants = new Map<ParticipantId, Participant>();
  #memberships = new Map<ParticipantId, 'active' | 'suspended'>();
  #owner: ParticipantId | null = null;

  // @invariant EveryBlockNamesItsHand. Se mantiene junto al bloque y no dentro
  // de él porque responde otra pregunta: el bloque dice qué palabras hay, esto
  // dice de quién son.
  #authorship = new Map<BlockId, Authorship>();

  /*
   * Cómo llama este corpus a las propiedades que el dominio necesita conocer.
   *
   * Lo trae quien carga el grafo, leído de la página de ontología. Aquí sólo
   * está el mínimo que rige mientras esa página no diga otra cosa: escribir la
   * palabra dentro del código convertía en decisión de Vera algo que es del
   * corpus y de la lengua de quien lo escribe.
   */
  #names: PropertyNames = DEFAULT_PROPERTY_NAMES;
  #relationNames: RelationNames = DEFAULT_RELATION_NAMES;

  namesProperties(names: PropertyNames): void {
    this.#names = names;
    this.#queryResultLinksCache = null;
    this.#pageEquivalenceCache = null;
  }

  get propertyNames(): PropertyNames {
    return this.#names;
  }

  namesRelations(names: RelationNames): void {
    this.#relationNames = names;
  }

  get relationNames(): RelationNames {
    return this.#relationNames;
  }

  #pages = new Map<PageId, Page>();
  /** Derivado descartable: se invalida ante toda operación aplicada. */
  #searchCandidatesCache: SearchCandidateCache | null = null;
  /** Cuándo se tocó por última vez cada página. Ver #apply. */
  #updatedAt = new Map<PageId, number>();
  #blocks = new Map<BlockId, Block>();
  #glosses = new Map<BlockId, Gloss>();
  #crossings = new Map<CrossingId, Crossing>();
  #tags = new Map<BlockId, string[]>();

  // Índices. Sin ellos cada bloque nuevo recorre todos los enlaces existentes,
  // y el corpus de 42.000 bloques tarda segundos en importarse en vez de
  // milisegundos. Los mantiene #setLinkTarget y compañía; nada más los toca.
  #blocksByPage = new Map<PageId, Set<BlockId>>();
  #blocksByCrossing = new Map<CrossingId, Set<BlockId>>();
  #childrenByParent = new Map<BlockId, Set<BlockId>>();
  #pageByTitleKey = new Map<string, PageId>();
  #propertiesBySubject = new Map<string, PropertyAssignment[]>();
  #linksByBlock = new Map<BlockId, PageLink[]>();
  /** Consultas alojadas cuyo resultado vigente proyecta relaciones derivadas. */
  #queryBlocks = new Set<BlockId>();
  #queryResultLinksCache: PageLink[] | null = null;
  /** Componentes de `es lo mismo que`; se reconstruyen al cambiar el grafo. */
  #pageEquivalenceCache: PageEquivalenceIndex | null = null;
  #linksByTarget = new Map<PageId, Set<PageLink>>();
  #unresolvedByTitleKey = new Map<string, Set<PageLink>>();
  #unportedByBlock = new Map<BlockId, UnportedQuery>();
  #sites = new Map<PersonalSiteId, PersonalSite>();
  #publications: Publication[] = [];

  /*
   * Reproducir no es someter.
   *
   * Hay dos clases de negativa y confundirlas rompe el registro. Una es
   * estructural —no existe esa página, no existe ese bloque—: si aparece al
   * reproducir, el registro está corrupto y hay que parar. La otra es de
   * política —un día no se queda sin su tipo, un miembro suspendido no escribe—:
   * dice qué se permite hoy, y lo que se permitía ayer ya ocurrió. Aplicarla al
   * reproducir haría que cada regla nueva invalidara la historia anterior a ella,
   * y el grafo dejaría de levantar por haber tenido razón.
   *
   * El precedente ya estaba en loadGraph, que vuelve a suspender a los
   * participantes después de reproducir y no antes, por esta misma razón.
   */
  #replaying = false;

  beginReplay(): void {
    this.#replaying = true;
  }

  endReplay(): void {
    this.#replaying = false;
  }

  #operations: Operation[] = [];
  #revisions: Revision[] = [];
  /*
   * El mapa pide la revisión que sostiene cada arista, no la historia entera.
   *
   * Reconstruir estos dos índices dentro de `neighbourhood` recorría todas las
   * revisiones canónicas en cada anillo del mapa. En el corpus vivo son más de
   * cien mil, de modo que abrir una página pagaba la historia completa una vez
   * por alcance. Mantener la última revisión al inscribirla conserva exactamente
   * la misma respuesta y vuelve proporcional la lectura al vecindario pedido.
   */
  #latestRevisionByBlock = new Map<BlockId, OperationId>();
  #latestRevisionByCrossing = new Map<CrossingId, OperationId>();
  #origins = new Map<string, Operation>();
  #lastSequence = 0;
  #counter = 0;

  private constructor(id: GraphId, name: string) {
    this.id = id;
    this.name = name;
  }

  static create(options: { name: string; id?: string }): VeraGraph {
    return new VeraGraph(options.id ?? 'graph:1', options.name);
  }

  // -------------------------------------------------------------------------
  // Participación (identity-access.allium)
  // -------------------------------------------------------------------------

  addParticipant(input: { id: ParticipantId; name: string; kind: ParticipantKind }): void {
    this.#participants.set(input.id, { ...input, status: 'active' });
    // El primer humano funda la instancia y es su dueño soberano.
    if (this.#owner === null && input.kind === 'human') this.#owner = input.id;
  }

  admit(participant: ParticipantId): void {
    if (!this.#participants.has(participant)) {
      throw new Error(`unknown participant ${participant}`);
    }
    this.#memberships.set(participant, 'active');
  }

  /** @guarantee OwnerCannotBeRemoved */
  suspend(participant: ParticipantId): void {
    if (participant === this.#owner) {
      throw new Error('the sovereign owner cannot be suspended or removed');
    }
    if (!this.#memberships.has(participant)) {
      throw new Error(`no membership for ${participant}`);
    }
    this.#memberships.set(participant, 'suspended');
    const held = this.#participants.get(participant);
    // @invariant HistoricalIdentitySurvivesRemoval: la identidad permanece.
    if (held) held.status = 'suspended';
  }

  /** Retira sólo una identidad sin historia; la capa durable prueba el vacío. */
  forgetParticipant(participant: ParticipantId): void {
    if (participant === this.#owner) {
      throw new Error('the sovereign owner cannot be erased');
    }
    if (this.#operations.some((operation) => operation.submission.submittedBy === participant)) {
      throw new Error(`participant ${participant} has canonical activity`);
    }
    if (this.#revisions.some((revision) => revision.authoredBy === participant)) {
      throw new Error(`participant ${participant} has attributed revisions`);
    }
    this.#memberships.delete(participant);
    this.#participants.delete(participant);
  }

  renameParticipant(participant: ParticipantId, name: string): void {
    const held = this.#participants.get(participant);
    if (held === undefined) throw new Error(`unknown participant ${participant}`);
    this.#participants.set(participant, { ...held, name });
  }

  get owner(): ParticipantId | null {
    return this.#owner;
  }

  participant(id: ParticipantId): Participant | undefined {
    return this.#participants.get(id);
  }

  #isActive(participant: ParticipantId): boolean {
    return this.#memberships.get(participant) === 'active';
  }

  /** surface GraphParticipation */
  participationSurface(participant: ParticipantId): { name: string; pages: Page[] } {
    if (!this.#isActive(participant)) {
      throw new Error(`${participant} has no active membership in this graph`);
    }
    return { name: this.name, pages: this.pages() };
  }

  // -------------------------------------------------------------------------
  // Lectura
  // -------------------------------------------------------------------------

  pages(): Page[] {
    return [...this.#pages.values()];
  }

  page(id: PageId): Page | undefined {
    return this.#pages.get(id);
  }

  allBlocks(): Block[] {
    return [...this.#blocks.values()];
  }

  block(id: BlockId): Block | undefined {
    return this.#blocks.get(id);
  }

  gloss(block: BlockId): Gloss | undefined {
    return this.#glosses.get(block);
  }

  glosses(): Gloss[] {
    return [...this.#glosses.values()];
  }

  crossing(id: CrossingId): Crossing | undefined {
    const crossing = this.#crossings.get(id);
    return crossing === undefined ? undefined : this.#withOutline(crossing);
  }

  declaredCrossings(): Crossing[] {
    return [...this.#crossings.values()].map((crossing) => this.#withOutline(crossing));
  }

  blocksOf(page: PageId): Block[] {
    return this.#idsToBlocks(this.#blocksByPage.get(page));
  }

  blocksOfCrossing(crossing: CrossingId): Block[] {
    return this.#idsToBlocks(this.#blocksByCrossing.get(crossing));
  }

  #withOutline(crossing: Crossing): Crossing {
    const blocks = this.blocksOfCrossing(crossing.stableId);
    const roots = blocks.filter((block) => block.parent === null).sort((a, b) => a.position - b.position);
    const lines: string[] = [];
    const write = (block: Block, depth: number): void => {
      lines.push(`${'  '.repeat(depth)}${block.content}`);
      for (const child of this.childrenOf(block.stableId).sort((a, b) => a.position - b.position)) {
        write(child, depth + 1);
      }
    };
    for (const root of roots) write(root, 0);
    return { ...crossing, blocks, said: lines.join('\n') };
  }

  childrenOf(block: BlockId): Block[] {
    return this.#idsToBlocks(this.#childrenByParent.get(block));
  }

  #idsToBlocks(ids: Set<BlockId> | undefined): Block[] {
    if (ids === undefined) return [];
    const out: Block[] = [];
    for (const id of ids) {
      const block = this.#blocks.get(id);
      if (block !== undefined) out.push(block);
    }
    return out;
  }

  descendantsOf(block: BlockId): Block[] {
    const out: Block[] = [];
    const queue = [block];
    while (queue.length > 0) {
      const next = queue.shift();
      if (next === undefined) break;
      for (const child of this.childrenOf(next)) {
        out.push(child);
        queue.push(child.stableId);
      }
    }
    return out;
  }

  propertiesOf(subject: PageId | BlockId): PropertyAssignment[] {
    return [...(this.#propertiesBySubject.get(subject) ?? [])];
  }

  #allProperties(): PropertyAssignment[] {
    return [...this.#propertiesBySubject.values()].flat();
  }

  /**
   * Qué valores se le han dado ya a una propiedad, y cuántas veces cada uno.
   *
   * El vocabulario real de un corpus heredado no está declarado en ninguna
   * parte: está en lo que se escribió durante años. Esto lo lee, que es lo que
   * permite ofrecer respuestas antes de que exista una ontología que las
   * gobierne — y lo que después alimenta a rule ProposePropertyDomainFromUsage,
   * cuando la haya.
   *
   * Sale ordenado por uso y luego alfabético: lo más dicho primero, porque es lo
   * más probable, y el desempate estable para que la lista no baile entre dos
   * lecturas.
   */
  observedValuesOf(key: string): { value: string; uses: number }[] {
    const counts = new Map<string, number>();
    for (const property of this.#allProperties()) {
      if (property.key !== key) continue;
      for (const value of answersIn(property.value)) {
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
    }
    return [...counts]
      .map(([value, uses]) => ({ value, uses }))
      .sort((a, b) => b.uses - a.uses || a.value.localeCompare(b.value));
  }

  links(): PageLink[] {
    return [...this.#writtenLinks(), ...this.#queryResultLinks()];
  }

  backlinks(target: PageId): PageLink[] {
    const canonical = this.canonicalPage(target)?.id ?? target;
    return this.links().filter((link) =>
      link.target !== null && (this.canonicalPage(link.target)?.id ?? link.target) === canonical);
  }

  /** Enlaces afirmados por contenido ordinario, sin respuestas de consultas. */
  #writtenLinks(): PageLink[] {
    return [...this.#linksByBlock.values()].flat();
  }

  /** Relaciones derivadas desde cada consulta alojada hacia su respuesta vigente. */
  #queryResultLinks(onlyBlock?: BlockId): PageLink[] {
    if (this.#queryResultLinksCache !== null) {
      return onlyBlock === undefined
        ? [...this.#queryResultLinksCache]
        : this.#queryResultLinksCache.filter((link) => link.sourceBlock === onlyBlock);
    }
    const links: PageLink[] = [];
    for (const id of this.#queryBlocks) {
      if (onlyBlock !== undefined && id !== onlyBlock) continue;
      const block = this.#blocks.get(id);
      if (block === undefined) continue;
      const read = readQuery(block.content);
      if ('error' in read) continue;
      for (const target of this.#select(read.expression, null, block.page)) {
        const page = this.#pages.get(target);
        if (page === undefined) continue;
        links.push({
          id: `query-link:${id}:${target}`,
          graph: this.id,
          sourcePage: block.page,
          sourceBlock: id,
          targetTitle: page.title,
          target,
        });
      }
    }
    this.#queryResultLinksCache = links;
    return onlyBlock === undefined
      ? [...links]
      : links.filter((link) => link.sourceBlock === onlyBlock);
  }

  // -------------------------------------------------------------------------
  // La relación explicada (trail.allium)
  // -------------------------------------------------------------------------

  /*
   * Los cruces no se guardan: se ven.
   *
   * Un bloque que lleva `explica:: [[Página]]` está afirmando algo sobre esa
   * página, y eso es todo lo que hace falta para que haya un cruce. No hay
   * entidad que mantener, ni tabla, ni operación de crear: se escribe el bloque
   * y hay relación; se borra el bloque y no la hay.
   *
   * La clave es el bloque y la página, y no el enlace derivado, porque
   * @invariant EdgesAreDerivedFromContent manda que ningún enlace sobreviva a la
   * frase que lo produjo: una explicación colgada de ahí moriría al corregir una
   * tilde, y con ella una grabación que quizá costó decir.
   */
  crossings(): Crossing[] {
    const found: Crossing[] = this.declaredCrossings();
    const seen = new Set(
      found.map((crossing) => `${crossing.fromPage}→${crossing.toPage ?? titleKey(crossing.targetTitle)}`),
    );

    for (const [subject, properties] of this.#propertiesBySubject) {
      const block = this.#blocks.get(subject);
      if (block === undefined || block.page === null) continue;

      let target: string | null = null;
      let term: string | null = null;
      let sense: string | null = null;
      for (const property of properties) {
        const role = relationKeyOf(property.key, this.#names);
        if (role === 'explains') target = property.value;
        else if (role === 'term') term = property.value;
        else if (role === 'sense') sense = property.value;
      }
      if (target === null) continue;

      const title = titleIn(target);
      if (title === '') continue;
      const to = this.#pageTitled(title);

      // Una página no se explica respecto de sí misma: no diría nada.
      if (to !== undefined && to.id === block.page) continue;

      // @invariant OneCrossingPerBlockAndTarget: un bloque dice una sola cosa
      // sobre una página. Si hay dos, rige la primera en el orden del grafo y la
      // otra no se cuenta dos veces; lo que haya que añadir se añade a la
      // conectiva, que es un bloque y crece.
      const from = block.parent ?? block.stableId;
      const key = `${block.page}→${to?.id ?? titleKey(title)}`;
      if (seen.has(key)) continue;
      seen.add(key);

      found.push({
        stableId: block.stableId,
        connective: block.stableId,
        said: block.content,
        blocks: [block],
        fromBlock: from,
        fromPage: block.page,
        targetTitle: title,
        toPage: to?.id ?? null,
        sense: senseIn(sense),
        term: term === null || term.trim() === '' ? null : term.trim(),
        createdAt: block.createdAt,
        updatedAt: this.#updatedAt.get(block.page) ?? block.createdAt,
      });
    }

    return found;
  }

  /** Lo que esta página afirma sobre otras. */
  crossingsOut(page: PageId): Crossing[] {
    const canonical = this.canonicalPage(page)?.id ?? page;
    return this.crossings().filter((crossing) =>
      (this.canonicalPage(crossing.fromPage)?.id ?? crossing.fromPage) === canonical);
  }

  /** Lo que otras páginas afirman sobre ésta. */
  crossingsIn(page: PageId): Crossing[] {
    const canonical = this.canonicalPage(page)?.id ?? page;
    return this.crossings().filter((crossing) =>
      crossing.toPage !== null &&
      (this.canonicalPage(crossing.toPage)?.id ?? crossing.toPage) === canonical);
  }

  /** Enlaces que nacen de un bloque, sin recorrer todos los del grafo. */
  linksOf(block: BlockId): PageLink[] {
    return [
      ...(this.#linksByBlock.get(block) ?? []),
      ...this.#queryResultLinks(block),
    ];
  }

  tagsOf(block: BlockId): string[] {
    return this.#tags.get(block) ?? [];
  }

  unportedQueries(): UnportedQuery[] {
    return [...this.#unportedByBlock.values()];
  }

  operations(): Operation[] {
    return [...this.#operations];
  }

  revisions(): Revision[] {
    return [...this.#revisions];
  }

  /** Última revisión real de una página; recuperar procedencia no la edita. */
  lastEditedAt(page: PageId): number | null {
    const times = this.#revisions
      .filter((revision) => revision.page === page && revision.changeKind !== 'recover_page_origin')
      .map((r) => r.recordedAt);
    return times.length === 0 ? null : Math.max(...times);
  }

  publications(): Publication[] {
    return [...this.#publications];
  }

  log(): { lastSequence: number } {
    return { lastSequence: this.#lastSequence };
  }

  // -------------------------------------------------------------------------
  // Escritura: la única vía
  // -------------------------------------------------------------------------

  submitOperation(input: OperationInput): SubmitOutcome {
    const channel = input.channel ?? 'typed_text';
    const lineage: ContributionLineage = input.lineage ?? { relation: 'direct' };

    // rule AcceptParticipantSubmission
    if (!this.#isActive(input.participant)) {
      return { status: 'rejected', reason: 'no active membership in this graph' };
    }
    if (channel === 'authenticated_voice' && input.evidence === undefined) {
      return { status: 'rejected', reason: 'authenticated voice requires origin evidence' };
    }

    // @invariant ChannelFollowsParticipantKind: la procedencia no la elige quien
    // escribe. Un agente no puede presentar su generación como texto tecleado, y
    // una persona no puede firmar como generada la frase que escribió a mano. Si
    // el canal fuese seleccionable registraría intención, no hecho, y entonces
    // distinguir lo escrito de lo generado dejaría de significar nada.
    const kind = this.#participants.get(input.participant)?.kind;
    if (kind === 'agent' && channel !== 'agent_generation') {
      return {
        status: 'rejected',
        reason: `an agent submits through agent_generation, not ${channel}`,
      };
    }
    if (kind === 'human' && channel === 'agent_generation') {
      return { status: 'rejected', reason: 'agent_generation belongs to agent participants' };
    }
    const lineageRefusal = this.#validateLineage(input.participant, lineage);
    if (lineageRefusal !== null) return { status: 'rejected', reason: lineageRefusal };

    // @invariant OriginIdentityIsTheIdempotencyKey
    const seen = this.#origins.get(input.originId);
    if (seen !== undefined) {
      return { status: 'duplicate', operation: seen };
    }

    /*
     * Dos aparatos pueden crear el mismo día mientras el servidor no está.
     * La bitácora acuña una identidad determinista a partir de la fecha. Cuando
     * esa misma identidad vuelve con el mismo título y visibilidad, reconoce la
     * creación ya registrada. La misma identidad con otro significado conserva
     * el rechazo ordinario.
     */
    if (input.change.kind === 'create_page' && input.change.stableId !== undefined) {
      const page = this.#pages.get(input.change.stableId);
      if (
        page !== undefined &&
        titleKey(page.title) === titleKey(input.change.title) &&
        page.visibility === input.change.visibility
      ) {
        const creation = [...this.#operations]
          .reverse()
          .find((operation) =>
            operation.subjectId === page.id && operation.submission.change.kind === 'create_page',
          );
        if (creation !== undefined) return { status: 'duplicate', operation: creation };
      }
    }

    const refusal = this.#validate(input.change);
    if (refusal !== null) {
      return { status: 'rejected', reason: refusal };
    }

    // Quien envía puede saber cuándo ocurrió esto —lo sabe la importación, y lo
    // sabe la reproducción del registro—. Si no lo sabe nadie, es ahora.
    const at = input.submittedAt ?? Date.now();
    const subjectId = this.#apply(input.change, input.subjectId ?? null, at);
    this.#recordAuthorship(input.change, subjectId, input.participant, channel, at);

    const submission: Submission = {
      graph: this.id,
      originId: input.originId,
      submittedBy: input.participant,
      change: input.change,
      channel,
      evidence: input.evidence,
      lineage,
      submittedAt: at,
      status: 'accepted',
    };

    /*
     * rule RecordAcceptedSubmission: la secuencia se asigna aquí y sólo aquí.
     *
     * Salvo al reproducir, que no asigna sino que recuerda. Numerar de nuevo lo
     * ya numerado parece inofensivo y no lo es: un hueco en el registro —una
     * operación aceptada que no se pudo guardar— deja la cuenta por detrás del
     * último número escrito, y la siguiente escritura reclama un número que ya
     * existe. La base la rechaza, esa tampoco se guarda, y el hueco crece.
     */
    this.#lastSequence = input.sequence ?? this.#lastSequence + 1;
    if (input.operationId !== undefined) this.#observeId(input.operationId);
    // El identificador se resuelve antes de anotar la revisión porque la
    // revisión lo lleva: es la operación la que la nombra.
    const operationId = input.operationId ?? this.#nextId('op');
    this.#recordRevision(submission, subjectId, at, operationId);
    const operation: Operation = {
      id: operationId,
      originId: input.originId,
      submission,
      sequence: this.#lastSequence,
      subjectId,
      appliedAt: at,
    };
    this.#operations.push(operation);
    this.#origins.set(input.originId, operation);

    return { status: 'applied', operation, subjectId };
  }

  /**
   * rule WritingRecordsItsHand y rule RewritingTransfersTheHand.
   *
   * Sólo escribir cambia la mano. Mover un bloque de una página a otra no es
   * haber escrito una palabra suya, así que `move_block` no aparece aquí: es
   * @invariant... bueno, es rule MovingLeavesTheHandAlone, escrita como el
   * silencio deliberado de este switch. Un bibliotecario que ordena no firma.
   */
  #recordAuthorship(
    change: Change,
    subjectId: string,
    participant: ParticipantId,
    channel: ContributionChannel,
    at: number,
  ): void {
    let block = subjectId;
    if (change.kind === 'create_crossing' || change.kind === 'edit_crossing') {
      block = this.blocksOfCrossing(subjectId)
        .filter((one) => one.parent === null)
        .sort((a, b) => a.position - b.position)[0]?.stableId ?? '';
    } else if (change.kind !== 'create_block' && change.kind !== 'edit_block') return;
    if (block === '') return;
    this.#authorship.set(block, {
      block,
      participant,
      channel,
      writtenAt: at,
    });
  }

  /** De qué mano salió el texto que este bloque tiene ahora. */
  authorship(block: BlockId): Authorship | undefined {
    return this.#authorship.get(block);
  }

  /** Toda la autoría del grafo, para materializarla y para verificarla. */
  authorships(): Authorship[] {
    return [...this.#authorship.values()];
  }

  #recordRevision(
    submission: Submission,
    subjectId: string,
    at: number,
    operation: OperationId,
  ): void {
    const change = submission.change;
    const isBlockChange =
      change.kind === 'create_block' ||
      change.kind === 'edit_block' ||
      change.kind === 'move_block' ||
      change.kind === 'remove_block' ||
      change.kind === 'set_block_gloss';

    let page: PageId | null = null;
    let block: BlockId | null = null;
    let crossing: CrossingId | null = null;
    if (isBlockChange) {
      block = subjectId;
      page = this.#blocks.get(subjectId)?.page ?? null;
      crossing = this.#blocks.get(subjectId)?.crossing ?? null;
    } else if (change.kind === 'create_crossing' || change.kind === 'edit_crossing') {
      crossing = subjectId;
      page = this.#crossings.get(subjectId)?.fromPage ?? null;
    } else if (change.kind === 'set_property' || change.kind === 'remove_property') {
      page = change.page ?? null;
      block = change.block ?? null;
    } else {
      page = subjectId;
    }

    this.#revisions.push({
      graph: this.id,
      operation,
      page,
      block,
      crossing,
      authoredBy: submission.submittedBy,
      channel: submission.channel,
      evidence: submission.evidence,
      lineage: submission.lineage,
      recordedAt: at,
      changeKind: change.kind,
      // La voz autenticada prueba autoría, no verdad factual.
      originIsCanonical:
        submission.channel === 'authenticated_voice' && submission.evidence !== undefined,
    });
    if (block !== null) this.#latestRevisionByBlock.set(block, operation);
    if (crossing !== null) this.#latestRevisionByCrossing.set(crossing, operation);
  }

  #validateLineage(participant: ParticipantId, lineage: ContributionLineage): string | null {
    if (!(CONTRIBUTION_RELATIONS as readonly string[]).includes(lineage.relation)) {
      return 'unknown contribution lineage relation';
    }
    const hasSourceKind = lineage.sourceKind !== undefined;
    const hasSourceReference = lineage.sourceReference !== undefined;
    if (hasSourceKind !== hasSourceReference) {
      return 'lineage source kind and reference must appear together';
    }
    if (hasSourceReference && lineage.sourceReference?.trim() === '') {
      return 'lineage source reference must be non-empty';
    }
    if (lineage.sourceKind !== undefined && !(LINEAGE_SOURCE_KINDS as readonly string[]).includes(lineage.sourceKind)) {
      return 'unknown lineage source kind';
    }
    if (lineage.relation === 'direct') {
      return lineage.relatedParticipant === undefined
        ? null
        : 'direct lineage cannot name another participant';
    }
    if (lineage.relatedParticipant === undefined) {
      return 'relational lineage requires another participant';
    }
    if (lineage.relatedParticipant === participant) {
      return 'relational lineage must name a different participant';
    }
    if (!this.#isActive(lineage.relatedParticipant)) {
      return 'lineage participant has no active membership in this graph';
    }
    if (!hasSourceKind) return 'relational lineage requires a source';
    return null;
  }

  // -------------------------------------------------------------------------
  // Precondiciones: los `requires` de change-application.allium
  // -------------------------------------------------------------------------

  #validate(change: Change): string | null {
    switch (change.kind) {
      case 'create_page': {
        if (change.title.trim() === '') return 'a page needs a title';
        if (this.#pageTitled(change.title) !== undefined) {
          return `a page already carries the title ${change.title}`;
        }
        // La identidad que trae quien envía sólo vale si está libre. Aceptar una
        // tomada sería crear escribiendo encima, y eso pierde algo sin dejar
        // rastro. @invariant StableIdentityAcrossApplication.
        if (change.stableId !== undefined && this.#pages.has(change.stableId)) {
          return `a page already holds the stable id ${change.stableId}`;
        }
        return null;
      }
      case 'recover_page_origin':
        if (!this.#pages.has(change.page)) return 'no such page';
        if (!Number.isFinite(change.originCreatedAt) || change.originCreatedAt <= 0) {
          return 'originCreatedAt must be a positive timestamp';
        }
        return null;
      case 'rename_page': {
        if (!this.#pages.has(change.page)) return 'no such page';
        if (change.title.trim() === '') return 'a page needs a title';
        const held = this.#pageTitled(change.title);
        if (held !== undefined && held.id !== change.page) {
          return `a page already carries the title ${change.title}`;
        }
        return null;
      }
      case 'set_page_visibility':
        if (!this.#pages.has(change.page)) return 'no such page';
        if (this.equivalentPages(change.page).some(
          (page) => page.id !== change.page && page.visibility !== change.visibility,
        )) {
          return 'equivalent pages must change visibility together';
        }
        if (
          !this.#replaying &&
          change.visibility === 'public' &&
          this.isPublicationProhibited(change.page)
        ) {
          return 'esta página pertenece a un ámbito cuya publicación está prohibida';
        }
        if (
          change.visibility === 'private' &&
          this.#publications.some((publication) => publication.page === change.page)
        ) {
          return 'a published page must be withdrawn before it becomes private';
        }
        return null;
      case 'remove_page': {
        if (!this.#pages.has(change.page)) return 'no such page';
        if (this.#publications.some((publication) => publication.page === change.page)) {
          return 'a published page must be withdrawn before it is removed';
        }
        if (this.blocksOf(change.page).length > 0) {
          return 'a page is removable only once it is empty';
        }
        if ([...this.#crossings.values()].some((one) =>
          one.fromPage === change.page || one.toPage === change.page)) {
          return 'a page with declared crossings is not removable';
        }
        if (this.equivalentPages(change.page).some((page) => page.id !== change.page)) {
          return 'an equivalent page must be unlinked before it is removed';
        }
        return null;
      }
      case 'create_block': {
        if (!this.#pages.has(change.page)) return 'no such page';
        if (change.crossing !== undefined && !this.#crossings.has(change.crossing)) return 'no such crossing';
        if (change.crossing !== undefined && this.#crossings.get(change.crossing)?.fromPage !== change.page) {
          return 'the contextual page is not the crossing origin';
        }
        if (change.parent !== null) {
          const parent = this.#blocks.get(change.parent);
          if (parent === undefined) return 'no such parent block';
          if (parent.page !== (change.page ?? null) || parent.crossing !== (change.crossing ?? null)) {
            return 'the parent lives in another outline';
          }
        }
        if (change.stableId !== undefined && this.#blocks.has(change.stableId)) {
          return `a block already holds the stable id ${change.stableId}`;
        }
        return null;
      }
      case 'edit_block':
        return this.#blocks.has(change.block) ? null : 'no such block';
      case 'move_block': {
        const block = this.#blocks.get(change.block);
        if (block === undefined) return 'no such block';
        if (!this.#pages.has(change.page)) return 'no such page';
        if (change.crossing !== undefined && !this.#crossings.has(change.crossing)) return 'no such crossing';
        if (change.crossing !== undefined && this.#crossings.get(change.crossing)?.fromPage !== change.page) {
          return 'the contextual page is not the crossing origin';
        }
        if (change.parent === change.block) return 'a block cannot be its own parent';
        if (change.parent !== null) {
          const parent = this.#blocks.get(change.parent);
          if (parent === undefined) return 'no such parent block';
          if (parent.page !== (change.page ?? null) || parent.crossing !== (change.crossing ?? null)) {
            return 'the parent lives in another outline';
          }
          if (this.descendantsOf(change.block).some((d) => d.stableId === change.parent)) {
            return 'a block cannot be moved beneath itself';
          }
        }
        return null;
      }
      case 'remove_block': {
        if (!this.#blocks.has(change.block)) return 'no such block';
        if (this.childrenOf(change.block).length > 0) {
          return 'only a leaf is removable; remove its children first';
        }
        return null;
      }
      case 'set_block_gloss':
        if (!this.#blocks.has(change.block)) return 'no such block';
        if (change.content === this.#glosses.get(change.block)?.content) return 'the gloss is unchanged';
        return null;
      case 'create_crossing': {
        if (!this.#pages.has(change.fromPage) || !this.#pages.has(change.toPage)) return 'no such crossing endpoint';
        if (change.fromPage === change.toPage) return 'a page cannot relate to itself';
        if (change.stableId !== undefined && this.#crossings.has(change.stableId)) {
          return `a crossing already holds the stable id ${change.stableId}`;
        }
        if ([...this.#crossings.values()].some((one) =>
          one.fromPage === change.fromPage && one.toPage === change.toPage)) {
          return 'there is already a crossing for this ordered pair';
        }
        if (
          !this.#replaying &&
          change.term !== null &&
          change.term !== undefined &&
          titleKey(change.term) === titleKey(this.#relationNames.membership) &&
          this.#pages.get(change.fromPage)?.visibility === 'public' &&
          this.isPublicationProhibited(change.toPage)
        ) {
          return 'una página pública no puede pertenecer a un ámbito cuya publicación está prohibida';
        }
        return null;
      }
      case 'edit_crossing': {
        if (!this.#crossings.has(change.crossing)) return 'no such crossing';
        const crossing = this.#crossings.get(change.crossing);
        if (
          !this.#replaying &&
          crossing !== undefined &&
          change.term !== null &&
          change.term !== undefined &&
          titleKey(change.term) === titleKey(this.#relationNames.membership) &&
          this.#pages.get(crossing.fromPage)?.visibility === 'public' &&
          crossing.toPage !== null &&
          this.isPublicationProhibited(crossing.toPage)
        ) {
          return 'una página pública no puede pertenecer a un ámbito cuya publicación está prohibida';
        }
        return null;
      }
      case 'set_property': {
        const refusal = this.#validateSubject(change.page, change.block);
        if (refusal !== null) return refusal;
        if (change.propertyKey.trim() === '') return 'a property needs a key';
        if (titleKey(change.propertyKey) === titleKey(this.#names.same_as_page)) {
          if (change.page === undefined) return 'a page equivalence belongs to a page';
          const named = this.#equivalenceTitles(change.propertyValue);
          /*
           * El front matter nace en dos gestos: primero la clave y después su
           * valor. El vacío intermedio todavía no afirma una equivalencia y
           * `pageResolution` ya lo trata como ausencia de redirección. Exigir
           * aquí un destino haría imposible crear la propiedad desde la misma
           * interfaz que crea todas las demás.
           */
          if (named.length === 0) return null;
          const source = this.#pages.get(change.page);
          const joined = new Map<PageId, Page>();
          for (const member of this.equivalentPages(change.page)) joined.set(member.id, member);
          for (const title of named) {
            const target = this.#pages.get(title) ?? this.#pageTitled(title);
            if (target === undefined) return 'a page equivalence needs existing pages';
            if (target.id === change.page) return 'a page cannot be equivalent to itself';
            for (const member of this.equivalentPages(target.id)) joined.set(member.id, member);
          }
          if (source !== undefined && [...joined.values()].some(
            (member) => member.visibility !== source.visibility,
          )) {
            return 'equivalent pages must share visibility';
          }
        }
        if (
          !this.#replaying &&
          change.page !== undefined &&
          titleKey(change.propertyKey) === titleKey(this.#names.publication_barrier) &&
          /^(sí|si|yes|true)$/i.test(change.propertyValue.trim())
        ) {
          const publicMember = this.#membersOf(change.page).find(
            (page) => this.#pages.get(page)?.visibility === 'public',
          );
          if (publicMember !== undefined) {
            return 'el ámbito contiene páginas públicas; hazlas privadas antes de prohibir su publicación';
          }
        }
        return null;
      }
      case 'remove_property': {
        const refusal = this.#validateSubject(change.page, change.block);
        if (refusal !== null) return refusal;
        if (this.#findProperty(change.page, change.block, change.propertyKey) === undefined) {
          return 'no such property assignment';
        }
        // rule ADayKeepsItsKind: quitar el tipo de un día no hace que la página
        // deje de ser el 6 de agosto; hace que deje de contestar cuando se
        // pregunta por los días, y nada avisa. Se rechaza aquí y no en la
        // interfaz porque una regla que sólo vive en un botón no es una regla.
        //
        // Es política y no estructura: gobierna lo que se somete hoy, no lo que
        // se sometió antes de que existiera. Ver #replaying.
        if (!this.#replaying && change.propertyKey === this.#names.kind && change.page !== undefined) {
          const page = this.#pages.get(change.page);
          if (page !== undefined && isDateTitle(page.title)) {
            return 'un día es una bitácora; su tipo no se quita';
          }
        }
        return null;
      }
    }
  }

  // invariant PropertyTargetsOneSubject
  #validateSubject(page: PageId | undefined, block: BlockId | undefined): string | null {
    const hasPage = page !== undefined;
    const hasBlock = block !== undefined;
    if (hasPage === hasBlock) {
      return 'a property assignment names exactly one of a page or a block';
    }
    if (hasPage && !this.#pages.has(page)) return 'no such page';
    if (hasBlock && !this.#blocks.has(block)) return 'no such block';
    return null;
  }

  #findProperty(
    page: PageId | undefined,
    block: BlockId | undefined,
    key: string,
  ): PropertyAssignment | undefined {
    const subject = page ?? block;
    if (subject === undefined) return undefined;
    return this.#propertiesBySubject.get(subject)?.find((p) => p.key === key);
  }

  /**
   * La página que lleva ese título, sin distinguir mayúsculas ni acentos.
   *
   * Pública porque una URL la nombra por su título: [[LogSeq]] y [[Logseq]] son
   * la misma página, y una dirección escrita a mano también debería serlo.
   */
  pageTitled(title: string): Page | undefined {
    return this.#pageTitled(title);
  }

  #pageTitled(title: string): Page | undefined {
    const id = this.#pageByTitleKey.get(titleKey(title));
    return id === undefined ? undefined : this.#pages.get(id);
  }

  /** Títulos enumerados por la propiedad multivalor `es lo mismo que`. */
  #equivalenceTitles(value: string): string[] {
    const whole = titleIn(value);
    if (whole !== '' && (this.#pages.has(whole) || this.#pageTitled(whole) !== undefined)) {
      return [whole];
    }
    const linked = referencedTitles(value);
    if (linked.length > 1) return linked;
    return listedValues(value).map(titleIn).filter((title) => title !== '');
  }

  /** Índice simétrico y transitivo de referentes compartidos. */
  #pageEquivalenceIndex(): PageEquivalenceIndex {
    if (this.#pageEquivalenceCache !== null) return this.#pageEquivalenceCache;
    const adjacency = new Map<PageId, Set<PageId>>();
    const outgoing = new Map<PageId, PageId[]>();
    const directlyUnresolved = new Set<PageId>();
    for (const page of this.pages()) {
      adjacency.set(page.id, new Set());
      outgoing.set(page.id, []);
    }
    for (const page of this.pages()) {
      const assignment = this.propertiesOf(page.id).find((property) =>
        titleKey(property.key) === titleKey(this.#names.same_as_page));
      const targets: PageId[] = [];
      for (const title of assignment === undefined ? [] : this.#equivalenceTitles(assignment.value)) {
        const target = this.#pages.get(title) ?? this.#pageTitled(title);
        if (target === undefined) {
          directlyUnresolved.add(page.id);
          continue;
        }
        if (target.id === page.id || targets.includes(target.id)) continue;
        targets.push(target.id);
        adjacency.get(page.id)?.add(target.id);
        adjacency.get(target.id)?.add(page.id);
      }
      outgoing.set(page.id, targets);
    }

    const representative = new Map<PageId, PageId>();
    const unresolved = new Set<PageId>();
    const visited = new Set<PageId>();
    for (const page of this.pages()) {
      if (visited.has(page.id)) continue;
      const component: PageId[] = [];
      const queue = [page.id];
      visited.add(page.id);
      while (queue.length > 0) {
        const current = queue.shift();
        if (current === undefined) break;
        component.push(current);
        for (const neighbour of adjacency.get(current) ?? []) {
          if (visited.has(neighbour)) continue;
          visited.add(neighbour);
          queue.push(neighbour);
        }
      }
      const terminals = component.filter((id) => (outgoing.get(id)?.length ?? 0) === 0);
      const candidates = terminals.length > 0 ? terminals : component;
      candidates.sort((a, b) => {
        const left = this.#pages.get(a);
        const right = this.#pages.get(b);
        return (left?.title ?? a).localeCompare(right?.title ?? b, 'es') || a.localeCompare(b);
      });
      const chosen = candidates[0] ?? page.id;
      const broken = component.some((id) => directlyUnresolved.has(id));
      for (const id of component) {
        representative.set(id, chosen);
        if (broken) unresolved.add(id);
      }
    }
    this.#pageEquivalenceCache = { adjacency, outgoing, representative, unresolved };
    return this.#pageEquivalenceCache;
  }

  /** Todas las expresiones que comparten referente con la página nombrada. */
  equivalentPages(reference: PageId | string): Page[] {
    const requested = this.#pages.get(reference) ?? this.#pageTitled(reference);
    if (requested === undefined) return [];
    const { adjacency } = this.#pageEquivalenceIndex();
    const found: Page[] = [];
    const visited = new Set<PageId>([requested.id]);
    const queue = [requested.id];
    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined) break;
      const page = this.#pages.get(current);
      if (page !== undefined) found.push(page);
      for (const neighbour of adjacency.get(current) ?? []) {
        if (visited.has(neighbour)) continue;
        visited.add(neighbour);
        queue.push(neighbour);
      }
    }
    return found;
  }

  /**
   * Proyecta una clase de equivalencia a un representante estable del grafo.
   * La proyección sirve para queries, backlinks y distancia; navegar conserva
   * siempre la página que se nombró.
   */
  pageResolution(reference: PageId | string): {
    requested: Page;
    canonical: Page;
    chain: PageId[];
    status: 'canonical' | 'redirected' | 'unresolved' | 'cycle';
  } | undefined {
    const requested = this.#pages.get(reference) ?? this.#pageTitled(reference);
    if (requested === undefined) return undefined;
    const index = this.#pageEquivalenceIndex();
    const canonicalId = index.representative.get(requested.id) ?? requested.id;
    const canonical = this.#pages.get(canonicalId) ?? requested;
    const previous = new Map<PageId, PageId | null>([[requested.id, null]]);
    const queue = [requested.id];
    while (queue.length > 0 && !previous.has(canonicalId)) {
      const current = queue.shift();
      if (current === undefined) break;
      for (const neighbour of index.adjacency.get(current) ?? []) {
        if (previous.has(neighbour)) continue;
        previous.set(neighbour, current);
        queue.push(neighbour);
      }
    }
    const chain: PageId[] = [];
    let step: PageId | null = canonicalId;
    while (step !== null) {
      chain.unshift(step);
      step = previous.get(step) ?? null;
    }
    if (index.unresolved.has(requested.id)) {
      return { requested, canonical, chain, status: 'unresolved' };
    }
    return {
      requested,
      canonical,
      chain,
      status: canonical.id === requested.id ? 'canonical' : 'redirected',
    };
  }

  /** El representante interno que usan consulta, backlinks y grafo. */
  canonicalPage(reference: PageId | string): Page | undefined {
    return this.pageResolution(reference)?.canonical;
  }

  // -------------------------------------------------------------------------
  // Aplicación: los `ensures` de change-application.allium
  // -------------------------------------------------------------------------

  /**
   * `at` es cuándo ocurrió la operación, no cuándo se está aplicando.
   *
   * Importa porque aplicar pasa dos veces: al enviarse y al reproducir el
   * registro, que es como se levanta el grafo en cada arranque. Con el reloj de
   * la máquina, la segunda vez volvía a estampar cada página con la hora de
   * arranque, y un corpus de años terminaba diciendo que nació hoy. Con la fecha
   * de la operación, reproducir devuelve el mismo grafo — que es lo que
   * @invariant ReplayReconstructsState pide, y esto lo estaba incumpliendo en
   * silencio porque el único síntoma era una fecha.
   */
  /*
   * Aplicar, y anotar cuándo se tocó la página.
   *
   * `Page` tiene fecha de creación y no de actualización, y hacía falta una: una
   * lista de páginas ordenada por cuándo se escribió por última vez es media
   * razón para tener consultas. Se lleva aquí y no en una columna porque el grafo
   * se reconstruye reproduciendo el registro —cada operación trae su fecha— y
   * entonces la cuenta sale sola y no puede discrepar de lo que pasó.
   *
   * La página que una operación toca es la suya si la nombra, la del bloque si
   * nombra un bloque —mirada antes de aplicar, porque borrarlo se lo lleva— y el
   * sujeto mismo cuando el sujeto es una página.
   */
  #apply(change: Change, recordedSubject: string | null, at: number): string {
    // Toda operación puede cambiar la selección o mover la consulta que la aloja.
    this.#queryResultLinksCache = null;
    this.#searchCandidatesCache = null;
    this.#pageEquivalenceCache = null;
    const beforehand =
      'block' in change && typeof change.block === 'string'
        ? (this.#blocks.get(change.block)?.page ?? null)
        : 'crossing' in change && typeof change.crossing === 'string'
          ? (this.#crossings.get(change.crossing)?.fromPage ?? null)
          : null;
    const subjectId = this.#applyChange(change, recordedSubject, at);

    const touched =
      ('page' in change && typeof change.page === 'string' ? change.page : null) ??
      beforehand ??
      (this.#pages.has(subjectId)
        ? subjectId
        : (this.#blocks.get(subjectId)?.page ?? this.#crossings.get(subjectId)?.fromPage ?? null));
    if (touched !== null && this.#pages.has(touched)) {
      this.#updatedAt.set(touched, Math.max(at, this.#updatedAt.get(touched) ?? 0));
    }
    const related = this.#blocks.get(subjectId)?.crossing ??
      ('block' in change && typeof change.block === 'string'
        ? this.#blocks.get(change.block)?.crossing
        : null);
    if (related != null) {
      const crossing = this.#crossings.get(related);
      if (crossing !== undefined) crossing.updatedAt = at;
    }
    return subjectId;
  }

  #applyChange(change: Change, recordedSubject: string | null, at: number): string {
    if (recordedSubject !== null) this.#observeId(recordedSubject);
    switch (change.kind) {
      case 'create_page': {
        // Igual que en `create_block`: la identidad propuesta gana. La trae la
        // importación, para conservar la que el corpus ya tenía, y la trae un
        // cliente que aplicó el cambio antes de enviarlo, para poder nombrar lo
        // que acaba de crear sin preguntar.
        const id = recordedSubject ?? change.stableId ?? this.#nextId('page');
        this.#pages.set(id, {
          id,
          graph: this.id,
          title: change.title,
          visibility: change.visibility,
          createdAt: at,
          originCreatedAt: null,
        });
        this.#pageByTitleKey.set(titleKey(change.title), id);
        this.#resolveWaitingLinks(id);
        return id;
      }
      case 'recover_page_origin': {
        const page = this.#pages.get(change.page);
        if (page !== undefined) page.originCreatedAt = change.originCreatedAt;
        return change.page;
      }
      case 'rename_page': {
        const page = this.#pages.get(change.page);
        if (page === undefined) return change.page;
        const before = page.title;

        /*
         * Renombrar arrastra a los enlaces que la nombraban.
         *
         * Antes no: la frase que decía el título viejo no había cambiado, así
         * que su enlace volvía a quedar esperando. Era coherente y dejaba el
         * grafo peor, porque un enlace roto no le sirve a nadie: la conexión
         * existía, nadie la deshizo, y la única razón de que se perdiera era que
         * el nombre se escribe en dos sitios. Que Vera sepa cuáles son esos dos
         * sitios es exactamente lo que la hace capaz de repararlo.
         *
         * Se reescribe sólo lo que está entre corchetes. El mismo nombre suelto
         * en la prosa no es un enlace y no se toca: cambiarlo sería reescribir
         * lo que alguien dijo, no a dónde apuntaba.
         *
         * Va dentro de aplicar el renombrado y no como operaciones aparte. Un
         * corpus donde renombrar deja treinta `edit_block` a nombre de quien
         * renombró convierte un gesto en treinta hechos falsos sobre quién
         * escribió qué. Aquí es un solo hecho —se renombró— con la consecuencia
         * que le corresponde, y @invariant ReplayReconstructsState se sostiene
         * porque reproducir el registro vuelve a hacer la misma reescritura.
         */
        const naming = [...(this.#linksByTarget.get(change.page) ?? [])].map(
          (link) => link.sourceBlock,
        );

        this.#pageByTitleKey.delete(titleKey(before));
        page.title = change.title;
        this.#pageByTitleKey.set(titleKey(change.title), change.page);

        // Las equivalencias son referencias gobernadas, no prosa. Si una de sus
        // expresiones cambia de nombre, toda lista conserva la misma identidad.
        for (const properties of this.#propertiesBySubject.values()) {
          for (const equivalence of properties.filter((property) =>
            property.page !== null &&
            titleKey(property.key) === titleKey(this.#names.same_as_page))) {
            const values = this.#equivalenceTitles(equivalence.value);
            if (!values.some((value) => titleKey(value) === titleKey(before))) continue;
            equivalence.value = values
              .map((value) => titleKey(value) === titleKey(before) ? change.title : value)
              .join(', ');
          }
        }

        for (const id of new Set(naming)) {
          const block = this.#blocks.get(id);
          if (block === undefined) continue;
          const next = retitleLinks(block.content, before, change.title);
          if (next === block.content) continue;
          block.content = next;
          // Recalcular el bloque entero, como cualquier otro cambio de texto:
          // así el enlace nuevo nace por el mismo camino que los demás.
          this.#settleBlock(id);
        }

        // Lo que quede nombrando el título viejo —prosa que el corchete no
        // cubría, o un enlace que ya esperaba— se recoloca aquí.
        for (const link of [...(this.#linksByTarget.get(change.page) ?? [])]) {
          if (titleKey(link.targetTitle) !== titleKey(change.title)) {
            this.#setLinkTarget(link, null);
          }
        }
        this.#resolveWaitingLinks(change.page);
        return change.page;
      }
      case 'set_page_visibility': {
        const page = this.#pages.get(change.page);
        if (page) page.visibility = change.visibility;
        return change.page;
      }
      case 'remove_page': {
        const page = this.#pages.get(change.page);
        if (page) this.#pageByTitleKey.delete(titleKey(page.title));
        this.#pages.delete(change.page);
        this.#blocksByPage.delete(change.page);
        // La referencia sobrevive a su destino, igual que una página nunca escrita.
        for (const link of [...(this.#linksByTarget.get(change.page) ?? [])]) {
          this.#setLinkTarget(link, null);
        }
        return change.page;
      }
      case 'create_block': {
        // La identidad propuesta por la importación gana: adoptar la que el
        // corpus ya traía es lo que hace que sus referencias sobrevivan.
        const id = recordedSubject ?? change.stableId ?? this.#nextId('block');
        this.#blocks.set(id, {
          stableId: id,
          page: change.page,
          crossing: change.crossing ?? null,
          parent: change.parent,
          position: change.position,
          content: change.content,
          createdAt: at,
        });
        this.#indexBlock(id, change.page, change.crossing ?? null, change.parent);
        this.#reseat(change.page, change.crossing ?? null, change.parent, id, change.position);
        this.#settleBlock(id);
        return id;
      }
      case 'edit_block': {
        const block = this.#blocks.get(change.block);
        // stableId, page, parent y position no se tocan: esa ausencia es la garantía.
        if (block) block.content = change.content;
        this.#settleBlock(change.block);
        return change.block;
      }
      case 'move_block': {
        const block = this.#blocks.get(change.block);
        if (block) {
          const fromPage = block.page;
          const fromCrossing = block.crossing ?? null;
          const fromParent = block.parent;
          this.#deindexBlock(change.block, fromPage, fromCrossing, fromParent);
          block.page = change.page;
          block.crossing = change.crossing ?? null;
          block.parent = change.parent;
          this.#indexBlock(change.block, block.page, block.crossing, change.parent);
          // El grupo que deja atrás cierra su hueco; el que lo recibe lo sienta
          // en el índice pedido. Las dos renumeraciones son parte de aplicar
          // esta operación, no operaciones aparte.
          this.#renumber(fromPage, fromCrossing, fromParent);
          this.#reseat(block.page, block.crossing, change.parent, change.block, change.position);
        }
        // El subárbol viaja con su raíz: el padre debe vivir en la misma página.
        for (const descendant of this.descendantsOf(change.block)) {
          this.#deindexBlock(descendant.stableId, descendant.page, descendant.crossing ?? null, descendant.parent);
          descendant.page = block!.page;
          descendant.crossing = change.crossing ?? null;
          this.#indexBlock(descendant.stableId, descendant.page, descendant.crossing ?? null, descendant.parent);
          this.#settleBlock(descendant.stableId);
        }
        this.#settleBlock(change.block);
        return change.block;
      }
      case 'remove_block': {
        const block = this.#blocks.get(change.block);
        const page = block?.page;
        const parent = block?.parent ?? null;
        const crossing = block?.crossing;
        if (block) this.#deindexBlock(change.block, block.page, block.crossing ?? null, block.parent);
        this.#blocks.delete(change.block);
        this.#clearLinksOf(change.block);
        this.#tags.delete(change.block);
        this.#unportedByBlock.delete(change.block);
        this.#glosses.delete(change.block);
        // El grupo cierra el hueco: las posiciones de un grupo de hermanos son
        // densas, y un hueco haría que el siguiente índice pedido cayera mal.
        if (page !== undefined || crossing !== undefined) this.#renumber(page ?? null, crossing ?? null, parent);
        return change.block;
      }
      case 'create_crossing': {
        const id = recordedSubject ?? change.stableId ?? this.#nextId('crossing');
        const to = this.#pages.get(change.toPage)!;
        this.#crossings.set(id, {
          stableId: id,
          connective: id,
          said: change.content,
          blocks: [],
          fromBlock: null,
          fromPage: change.fromPage,
          targetTitle: to.title,
          toPage: change.toPage,
          sense: 'directed',
          term: change.term?.trim() || null,
          createdAt: at,
          updatedAt: at,
        });
        const first = `block:${id.replace(/^crossing:/, 'crossing-')}:root`;
        this.#observeId(first);
        this.#blocks.set(first, {
          stableId: first,
          page: change.fromPage,
          crossing: id,
          parent: null,
          position: 0,
          content: change.content,
          createdAt: at,
        });
        this.#indexBlock(first, null, id, null);
        return id;
      }
      case 'edit_crossing': {
        const crossing = this.#crossings.get(change.crossing);
        if (crossing !== undefined) {
          const root = this.blocksOfCrossing(change.crossing)
            .filter((block) => block.parent === null)
            .sort((a, b) => a.position - b.position)[0];
          if (root !== undefined) root.content = change.content;
          crossing.said = change.content;
          crossing.term = change.term?.trim() || null;
          crossing.updatedAt = at;
        }
        return change.crossing;
      }
      case 'set_block_gloss': {
        const held = this.#glosses.get(change.block);
        if (held === undefined) {
          this.#glosses.set(change.block, {
            block: change.block,
            content: change.content,
            createdAt: at,
            updatedAt: at,
          });
        } else {
          held.content = change.content;
          held.updatedAt = at;
        }
        return change.block;
      }
      case 'set_property': {
        const held = this.#findProperty(change.page, change.block, change.propertyKey);
        if (held !== undefined) {
          held.value = change.propertyValue;
        } else {
          const subject = change.page ?? change.block ?? '';
          const held = this.#propertiesBySubject.get(subject) ?? [];
          held.push({
            graph: this.id,
            page: change.page ?? null,
            block: change.block ?? null,
            key: change.propertyKey,
            value: change.propertyValue,
          });
          this.#propertiesBySubject.set(subject, held);
        }
        return change.page ?? change.block ?? '';
      }
      case 'remove_property': {
        const subject = change.page ?? change.block ?? '';
        const held = this.#propertiesBySubject.get(subject);
        if (held !== undefined) {
          this.#propertiesBySubject.set(
            subject,
            held.filter((p) => p.key !== change.propertyKey),
          );
        }
        return change.page ?? change.block ?? '';
      }
    }
  }

  // -------------------------------------------------------------------------
  // Índices derivados (graph-navigation.allium, query-language.allium)
  // -------------------------------------------------------------------------

  /**
   * rule RecomputeLinksForSettledBlock. Recalcula el bloque entero en vez de
   * diferenciarlo: así no hay camino por el que un enlace sobreviva a la frase
   * que lo creó.
   */
  #settleBlock(id: BlockId): void {
    const block = this.#blocks.get(id);
    if (block === undefined) return;

    this.#clearLinksOf(id);

    // Las menciones de una conectiva pertenecen al discurso de la relación.
    // Hasta que exista su índice propio no se atribuyen al extremo de origen.
    if (block.crossing != null) {
      this.#queryBlocks.delete(id);
      this.#linksByBlock.set(id, []);
      this.#tags.set(id, []);
      this.#unportedByBlock.delete(id);
      return;
    }

    /*
     * Un bloque que pregunta no aporta enlaces ni etiquetas.
     *
     * `? ->[[Ciudad Abierta]]` nombra esa página, y aun así preguntar por algo no
     * es hablar de algo: con seis consultas en una portada, los retroenlaces de
     * la página más consultada se llenan de preguntas que no dicen nada de ella,
     * y el vecindario del mapa se puebla de aristas que sólo cuentan que alguien
     * quiso una lista. Lo decidió Herbert el 7 de agosto de 2026, mirando a
     * «Vera» aparecer entre los retroenlaces de sí misma por una consulta.
     *
     * El enlace se sigue viendo y se sigue pulsando en el texto de la pregunta:
     * lo que no ocurre es que cuente como un enlace del corpus.
     */
    if (looksLikeQuery(block.content)) {
      this.#queryBlocks.add(id);
      this.#linksByBlock.set(id, []);
      this.#tags.set(id, []);
      this.#unportedByBlock.delete(id);
      return;
    }

    this.#queryBlocks.delete(id);

    const fresh: PageLink[] = [];
    for (const title of referencedTitles(block.content)) {
      const target = this.#pageTitled(title);
      const link: PageLink = {
        id: this.#nextId('link'),
        graph: this.id,
        sourcePage: block.page,
        sourceBlock: id,
        targetTitle: title,
        target: null,
      };
      fresh.push(link);
      this.#registerLink(link, target?.id ?? null);
    }
    this.#linksByBlock.set(id, fresh);

    this.#tags.set(id, referencedTags(block.content));

    // @invariant NoSilentTranslation: se preserva el literal, no se traduce.
    this.#unportedByBlock.delete(id);
    const macro = queryMacroText(block.content);
    if (macro !== null) {
      this.#unportedByBlock.set(id, {
        id: this.#nextId('unported'),
        graph: this.id,
        block: id,
        sourceText: macro,
        portedTo: null,
        portedBy: null,
        portedAt: null,
      });
    }
  }

  /** rule ResolveWaitingLinksToNewPage */
  #resolveWaitingLinks(page: PageId): void {
    const held = this.#pages.get(page);
    if (held === undefined) return;
    const waiting = this.#unresolvedByTitleKey.get(titleKey(held.title));
    if (waiting === undefined) return;
    for (const link of [...waiting]) this.#setLinkTarget(link, page);
  }

  // -------------------------------------------------------------------------
  // Mantenimiento de índices
  // -------------------------------------------------------------------------

  /** Los hermanos de un bloque: los hijos de su padre, o las raíces de la página. */
  #siblings(page: PageId | null, crossing: CrossingId | null, parent: BlockId | null): Block[] {
    const group =
      parent === null
        ? (crossing !== null ? this.blocksOfCrossing(crossing) : this.blocksOf(page!))
            .filter((block) => block.parent === null)
        : this.childrenOf(parent);
    return group.sort((a, b) => a.position - b.position);
  }

  /**
   * Sienta un bloque en el índice pedido entre sus hermanos y renumera el grupo.
   *
   * `position` en un cambio es el lugar que se pide, no un número que se copia.
   * Renumerar aquí es lo que permite que insertar en medio sea UNA operación: si
   * el emisor tuviera que correr a los hermanos, pulsar Enter en una página con
   * treinta bloques se registraría como treinta cambios, y el log dejaría de
   * decir qué hizo alguien para decir cómo lo hizo la interfaz.
   */
  #reseat(page: PageId | null, crossing: CrossingId | null, parent: BlockId | null, moved: BlockId, index: number): void {
    const block = this.#blocks.get(moved);
    if (block === undefined) return;

    const order = this.#siblings(page, crossing, parent).filter((sibling) => sibling.stableId !== moved);
    const at = Math.max(0, Math.min(Math.trunc(index), order.length));
    order.splice(at, 0, block);

    for (const [position, sibling] of order.entries()) sibling.position = position;
  }

  /** Cierra el hueco que deja un bloque al salir de su grupo de hermanos. */
  #renumber(page: PageId | null, crossing: CrossingId | null, parent: BlockId | null): void {
    const order = this.#siblings(page, crossing, parent);
    for (const [position, sibling] of order.entries()) sibling.position = position;
  }

  #indexBlock(id: BlockId, page: PageId | null, crossing: CrossingId | null, parent: BlockId | null): void {
    const index: Map<string, Set<BlockId>> = crossing !== null ? this.#blocksByCrossing : this.#blocksByPage;
    const owner = crossing ?? page!;
    let held = index.get(owner);
    if (held === undefined) {
      held = new Set();
      index.set(owner, held);
    }
    held.add(id);
    if (parent !== null) {
      let siblings = this.#childrenByParent.get(parent);
      if (siblings === undefined) {
        siblings = new Set();
        this.#childrenByParent.set(parent, siblings);
      }
      siblings.add(id);
    }
  }

  #deindexBlock(id: BlockId, page: PageId | null, crossing: CrossingId | null, parent: BlockId | null): void {
    if (crossing !== null) this.#blocksByCrossing.get(crossing)?.delete(id);
    else this.#blocksByPage.get(page!)?.delete(id);
    if (parent !== null) this.#childrenByParent.get(parent)?.delete(id);
  }

  /** Registra un enlace nuevo en el índice que le corresponde según resuelva o no. */
  #registerLink(link: PageLink, target: PageId | null): void {
    link.target = target;
    if (target === null) {
      const key = titleKey(link.targetTitle);
      let waiting = this.#unresolvedByTitleKey.get(key);
      if (waiting === undefined) {
        waiting = new Set();
        this.#unresolvedByTitleKey.set(key, waiting);
      }
      waiting.add(link);
    } else {
      let inbound = this.#linksByTarget.get(target);
      if (inbound === undefined) {
        inbound = new Set();
        this.#linksByTarget.set(target, inbound);
      }
      inbound.add(link);
    }
  }

  /** Mueve un enlace entre el índice de resueltos y el de los que esperan. */
  #setLinkTarget(link: PageLink, target: PageId | null): void {
    if (link.target !== null) this.#linksByTarget.get(link.target)?.delete(link);
    else this.#unresolvedByTitleKey.get(titleKey(link.targetTitle))?.delete(link);
    this.#registerLink(link, target);
  }

  #clearLinksOf(block: BlockId): void {
    for (const link of this.#linksByBlock.get(block) ?? []) {
      if (link.target !== null) this.#linksByTarget.get(link.target)?.delete(link);
      else this.#unresolvedByTitleKey.get(titleKey(link.targetTitle))?.delete(link);
    }
    this.#linksByBlock.delete(block);
  }

  /** rule PortLegacyQueryToVeraExpression */
  portLegacyQuery(input: {
    unported: string;
    expression: QueryExpression;
    participant: ParticipantId;
  }): void {
    if (!this.#isActive(input.participant)) {
      throw new Error(`${input.participant} has no active membership in this graph`);
    }
    const held = this.unportedQueries().find((u) => u.id === input.unported);
    if (held === undefined) throw new Error('no such unported query');
    if (held.portedTo !== null) throw new Error('this query has already been ported');
    held.portedTo = input.expression;
    held.portedBy = input.participant;
    held.portedAt = Date.now();
  }

  // -------------------------------------------------------------------------
  // Búsqueda (search-index.allium)
  // -------------------------------------------------------------------------

  #searchCandidates(): SearchCandidateCache {
    if (this.#searchCandidatesCache !== null) return this.#searchCandidatesCache;
    const candidates: SearchCandidate[] = [];
    for (const page of this.pages()) {
      candidates.push({
        page: page.id, block: null, field: 'page_title', text: page.title,
        propertyKey: null, tokens: searchTokens(page.title),
      });
    }
    for (const block of this.allBlocks()) {
      candidates.push({
        page: block.page, block: block.stableId, field: 'block_content', text: block.content,
        propertyKey: null, tokens: searchTokens(block.content),
      });
    }
    for (const property of this.#allProperties()) {
      const page = property.page ?? this.#blocks.get(property.block ?? '')?.page;
      if (page === undefined) continue;
      candidates.push({
        page, block: property.block, field: 'property_value', text: property.value,
        propertyKey: property.key, tokens: searchTokens(property.value),
      });
    }
    for (const gloss of this.glosses()) {
      const page = this.#blocks.get(gloss.block)?.page;
      if (page === undefined) continue;
      candidates.push({
        page, block: gloss.block, field: 'gloss_content', text: gloss.content,
        propertyKey: null, tokens: searchTokens(gloss.content),
      });
    }
    const exact = new Map<string, number[]>();
    const stems = new Map<string, number[]>();
    const prefixes = new Map<string, number[]>();
    const record = (index: Map<string, number[]>, key: string, at: number): void => {
      const held = index.get(key);
      if (held === undefined) index.set(key, [at]);
      else if (held.at(-1) !== at) held.push(at);
    };
    candidates.forEach((candidate, at) => {
      for (const token of candidate.tokens) {
        record(exact, token, at);
        record(stems, searchStem(token), at);
        if (token.length >= 4) record(prefixes, token.slice(0, 4), at);
      }
    });
    this.#searchCandidatesCache = { candidates, exact, stems, prefixes };
    return this.#searchCandidatesCache;
  }

  search(input: {
    text: string;
    participant: ParticipantId;
    canRead?: (page: PageId) => boolean;
    without?: readonly SearchSignalKind[];
  }): SearchOutcome {
    if (!this.#isActive(input.participant)) {
      throw new Error(`${input.participant} has no active membership in this graph`);
    }

    const canRead = input.canRead ?? (() => true);
    const disabled = new Set(input.without ?? []);
    const asked = input.text.trim();
    const askedKey = titleKey(asked);
    const askedTokens = searchTokens(asked);
    const aliasKey = titleKey(this.#names.search_alias);
    const cache = asked === '' || askedTokens.length === 0 ? null : this.#searchCandidates();
    const termCandidates = new Map<string, Set<number>>();
    for (const term of askedTokens) {
      const indexes = new Set<number>([
        ...(cache?.exact.get(term) ?? []),
        ...(cache?.stems.get(searchStem(term)) ?? []),
        ...(term.length >= 4 ? (cache?.prefixes.get(term.slice(0, 4)) ?? []) : []),
      ]);
      if (cache !== null) {
        // La subcadena es el último recurso: no paga un recorrido completo si
        // exactitud, raíz o prefijo ya produjeron candidatos.
        if (indexes.size === 0) {
          cache.candidates.forEach((candidate, at) => {
            if (candidate.tokens.some((token) => searchTokenMatch(term, token) !== null)) indexes.add(at);
          });
        }
      }
      const readable = new Set([...indexes].filter((at) => {
        const candidate = cache?.candidates[at];
        return candidate !== undefined && canRead(candidate.page);
      }));
      termCandidates.set(term, readable);
    }
    const candidateCoverage = new Map<number, number>();
    for (const indexes of termCandidates.values()) {
      for (const at of indexes) candidateCoverage.set(at, (candidateCoverage.get(at) ?? 0) + 1);
    }
    const requiredCoverage = Math.ceil(askedTokens.length * 0.6);
    const candidateIndexes = [...candidateCoverage.entries()]
      .filter(([, coverage]) => coverage >= requiredCoverage)
      .map(([at]) => at);
    const candidates = cache === null ? [] : [...candidateIndexes].map((at) => cache.candidates[at]!);

    const exactAliases = disabled.has('alias_exact') ? [] : candidates.filter((candidate) =>
      candidate.propertyKey !== null && titleKey(candidate.propertyKey) === aliasKey &&
      titleKey(candidate.text) === askedKey);

    let found: Omit<SearchHit, 'rank'>[];
    if (exactAliases.length > 0) {
      /*
       * Una equivalencia exacta escrita en el corpus resuelve identidad antes
       * de recuperar por palabras. No se mezcla con coincidencias casuales de
       * la frase en otras páginas: ésa es precisamente la decisión gobernada.
       */
      found = exactAliases.map((candidate) => ({
        page: candidate.page,
        block: candidate.block,
        field: candidate.field,
        excerpt: `${candidate.propertyKey}: ${candidate.text}`,
        score: 1000,
        signals: [{
          kind: 'alias_exact', contribution: 1000,
          detail: `equivalencia exacta declarada por ${candidate.propertyKey}`,
        }],
      }));
    } else {
      // Una frase gobernada sólo resuelve por igualdad exacta. Sus palabras no
      // engordan la rareza ni se convierten en evidencia léxica por separado.
      const lexicalCandidates = candidates.filter((candidate) =>
        candidate.propertyKey === null || titleKey(candidate.propertyKey) !== aliasKey);
      const lexicalUniverse = new Set<number>();
      const documentFrequency = new Map<string, number>();
      for (const term of askedTokens) {
        const indexes = [...(termCandidates.get(term) ?? [])].filter((at) => {
          const candidate = cache?.candidates[at];
          return candidate !== undefined &&
            (candidate.propertyKey === null || titleKey(candidate.propertyKey) !== aliasKey);
        });
        for (const at of indexes) lexicalUniverse.add(at);
        documentFrequency.set(term, indexes.length);
      }

      found = [];
      for (const candidate of lexicalCandidates) {
        const matched = askedTokens.flatMap((term) => {
          const kinds = candidate.tokens
            .map((token) => ({ token, kind: searchTokenMatch(term, token) }))
            .filter((one): one is { token: string; kind: keyof typeof TOKEN_SCORE } => one.kind !== null)
            .sort((a, b) => TOKEN_SCORE[b.kind] - TOKEN_SCORE[a.kind]);
          const best = kinds[0];
          return best === undefined ? [] : [{ term, ...best }];
        });
        if (matched.length === 0 || matched.length < requiredCoverage) continue;

        const signals: SearchSignal[] = [];
        const add = (kind: SearchSignalKind, contribution: number, detail: string): void => {
          if (!disabled.has(kind) && contribution > 0) signals.push({ kind, contribution, detail });
        };
        if (askedKey !== '' && titleKey(candidate.text).includes(askedKey)) {
          add('exact_phrase', 320, 'la frase completa aparece en la evidencia');
        }
        add('coverage', Math.round(300 * matched.length / askedTokens.length),
          `${matched.length}/${askedTokens.length} términos cubiertos`);
        const rarity = Math.round(matched.reduce((sum, one) => {
          const frequency = documentFrequency.get(one.term) ?? lexicalUniverse.size;
          return sum + (Math.log((lexicalUniverse.size + 1) / (frequency + 1)) + 1) * 20;
        }, 0));
        add('rarity', rarity, `rareza acumulada de ${matched.map((one) => one.term).join(', ')}`);
        for (const kind of Object.keys(TOKEN_SCORE) as Array<keyof typeof TOKEN_SCORE>) {
          const terms = matched.filter((one) => one.kind === kind).map((one) => one.term);
          add(kind, terms.length * TOKEN_SCORE[kind], `${kind}: ${terms.join(', ')}`);
        }
        add('field_class', FIELD_SCORE[candidate.field], `campo ${candidate.field}`);
        if (candidate.propertyKey !== null &&
            titleKey(candidate.propertyKey) === titleKey(this.#names.kind)) {
          add('governed_type', 25, `tipo gobernado: ${candidate.text}`);
        }
        const score = signals.reduce((sum, signal) => sum + signal.contribution, 0);
        if (score === 0) continue;
        found.push({
          page: candidate.page,
          block: candidate.block,
          field: candidate.field,
          excerpt: candidate.field === 'property_value'
            ? `${candidate.propertyKey}: ${candidate.text}`
            : excerpt(candidate.text, asked, 120),
          score,
          signals,
        });
      }
    }

    // Buscar recupera la expresión escrita, no sólo el representante interno.
    // Dos nombres pueden compartir referente y conservar sentido, tipo y uso
    // documental propios; colapsarlos aquí volvería inaccesible uno de ellos.

    // @invariant StableOrdering: desempate determinista, para que dos búsquedas
    // idénticas no cambien de orden entre sí.
    found.sort((a, b) => {
      const byScore = b.score - a.score;
      if (byScore !== 0) return byScore;
      const byField = FIELD_ORDER[a.field] - FIELD_ORDER[b.field];
      if (byField !== 0) return byField;
      if (a.page !== b.page) return a.page < b.page ? -1 : 1;
      return (a.block ?? '') < (b.block ?? '') ? -1 : (a.block ?? '') > (b.block ?? '') ? 1 : 0;
    });

    return {
      graph: this.id,
      text: input.text,
      searchedBy: input.participant,
      hits: found.map((hit, at) => ({ ...hit, rank: at + 1 })),
    };
  }

  // -------------------------------------------------------------------------
  // Consulta (query-language.allium)
  // -------------------------------------------------------------------------

  /** Cuándo se tocó por última vez una página. Sin haberla tocado, cuándo nació. */
  updatedAt(page: PageId): number | null {
    const held = this.#pages.get(page);
    if (held === undefined) return null;
    return this.#updatedAt.get(page) ?? held.createdAt;
  }

  query(input: {
    expression: QueryExpression;
    participant: ParticipantId;
    /** Universo visible para esta lectura; sin él rige el grafo entero. */
    within?: readonly PageId[];
    /** Página que aloja una consulta guardada; permite que `^.` sea estable. */
    contextPage?: PageId;
  }): { graph: GraphId; matchingPages: PageId[]; matchingBlocks: BlockId[] } {
    if (!this.#isActive(input.participant)) {
      throw new Error(`${input.participant} has no active membership in this graph`);
    }
    const scope = input.within === undefined ? null : new Set(input.within);
    const selected = this.#select(input.expression, scope, input.contextPage);
    const canonical = new Set([...selected].map((page) => this.canonicalPage(page)?.id ?? page));
    const pages = this.pages().filter((p) => canonical.has(p.id) && (scope === null || scope.has(p.id)));
    return {
      graph: this.id,
      matchingPages: pages.map((p) => p.id),
      matchingBlocks: this.#evidence(input.expression, pages),
    };
  }

  /*
   * Los bloques que dicen lo que se preguntó.
   *
   * Una consulta selecciona páginas, pero cuando la pregunta era por texto o por
   * etiqueta hay un bloque concreto que la contesta, y devolver sólo la página
   * obliga a quien lee a buscar otra vez a mano lo que aquí ya se encontró.
   *
   * Sólo los términos en positivo: un `!~borrador` no tiene bloque que enseñar
   * —lo que selecciona es la ausencia— y sacar el bloque de una negación diría
   * exactamente lo contrario de lo que la pregunta pedía.
   *
   * Y son evidencia, no prueba: en una pregunta con `*`, una página puede haber
   * entrado por la otra rama y contener además la palabra. Lo que esto afirma es
   * «aquí lo dice», no «por esto entró».
   */
  #evidence(expression: QueryExpression, pages: Page[]): BlockId[] {
    const texts: string[] = [];
    const tags: string[] = [];
    const taskStates: Array<TaskState | null> = [];
    const walk = (node: QueryExpression, negated: boolean): void => {
      switch (node.kind) {
        case 'ContentTerm':
          if (!negated) texts.push(node.text);
          return;
        case 'TagTerm':
          if (!negated) tags.push(node.tag);
          return;
        case 'TaskTerm':
          if (!negated) taskStates.push(node.state);
          return;
        case 'NotTerm':
          walk(node.operand, !negated);
          return;
        case 'AndTerm':
        case 'OrTerm':
          for (const operand of node.operands) walk(operand, negated);
          return;
        default:
          return;
      }
    };
    walk(expression, false);
    if (texts.length === 0 && tags.length === 0 && taskStates.length === 0) return [];

    const found: BlockId[] = [];
    for (const page of pages) {
      for (const block of this.blocksOf(page.id)) {
        const task = readTask(block.content);
        const says =
          texts.some((text) => matches(block.content, text)) ||
          tags.some((tag) => this.tagsOf(block.stableId).includes(tag)) ||
          (task !== null && taskStates.some((state) => state === null || state === task.state));
        if (says) found.push(block.stableId);
      }
    }
    return found;
  }

  #select(
    expression: QueryExpression,
    scope: ReadonlySet<PageId> | null = null,
    contextPage?: PageId,
  ): Set<PageId> {
    switch (expression.kind) {
      case 'TitleTerm':
        return this.#pagesWhere((page) => matches(page.title, expression.text), scope);
      case 'PageTerm': {
        const page = this.canonicalPage(expression.title);
        return page === undefined || (scope !== null && !scope.has(page.id))
          ? new Set<PageId>()
          : new Set([page.id]);
      }
      case 'CurrentPageTerm': {
        const current = contextPage === undefined ? undefined : this.canonicalPage(contextPage);
        return current === undefined || (scope !== null && !scope.has(current.id))
          ? new Set<PageId>()
          : new Set([current.id]);
      }
      case 'TaskTerm':
        return this.#pagesWhere((page) => this.blocksOf(page.id).some((block) => {
          const task = readTask(block.content);
          return task !== null && (expression.state === null || task.state === expression.state);
        }), scope);
      case 'ContentTerm':
        return this.#pagesWhere(
          (page) => this.blocksOf(page.id).some((b) => matches(b.content, expression.text)),
          scope,
        );
      case 'TagTerm':
        return this.#pagesWhere(
          (page) => this.blocksOf(page.id).some((b) => this.tagsOf(b.stableId).includes(expression.tag)),
          scope,
        );
      case 'PropertyTerm': {
        /*
         * Tres claves no están escritas en ninguna propiedad y se contestan
         * igual: cuándo nació la página, cuándo se la tocó y si es pública.
         *
         * Se miran antes que lo escrito porque son las que el pie de la página
         * enseña como propiedades: lo que se ve como propiedad tiene que poder
         * preguntarse como propiedad, y guardarlas además en una tabla daría dos
         * sitios diciendo lo mismo. Ver DERIVED en property-names.ts.
         */
        const derived = derivedRole(expression.key, this.#names);
        if (derived !== null) {
          return this.#pagesWhere((page) => {
            const said = this.#derivedValue(page, derived);
            return expression.value === null
              ? said !== null
              : said !== null && said.toLowerCase() === expression.value.toLowerCase();
          }, scope);
        }
        return this.#pagesWhere(
          (page) => this.propertiesOf(page.id).some(
            (p) =>
              titleKey(p.key) === titleKey(expression.key) &&
              (expression.value === null || propertyValueMatches(p.value, expression.value)),
          ),
          scope,
        );
      }
      /*
       * Los enlaces se comparan por título y con el mismo plegado que el resto
       * del grafo: `[[ciudad abierta]]` y `[[Ciudad Abierta]]` son el mismo
       * enlace, y preguntar por uno tiene que encontrar el otro.
       *
       * Por título y no por identidad a propósito: un enlace guarda lo que se
       * escribió aunque no resuelva, así que esto encuentra también las páginas
       * que apuntan a algo que nadie ha escrito todavía. Un título que ninguna
       * página lleva selecciona vacío, que es la respuesta y no un error.
       */
      case 'LinksToTerm': {
        const target = this.canonicalPage(expression.targetTitle);
        const wanted = titleKey(expression.targetTitle);
        return new Set(
          this.#writtenLinks()
            .filter((link) => {
              const linkTarget = link.target === null ? undefined : this.canonicalPage(link.target);
              const source = this.canonicalPage(link.sourcePage)?.id ?? link.sourcePage;
              return (target === undefined
                ? titleKey(link.targetTitle) === wanted
                : linkTarget?.id === target.id) &&
                (scope === null || scope.has(source));
            })
            .map((link) => this.canonicalPage(link.sourcePage)?.id ?? link.sourcePage),
        );
      }
      case 'LinkedFromTerm': {
        const from = this.canonicalPage(expression.originTitle);
        if (from === undefined || (scope !== null && !scope.has(from.id))) return new Set<PageId>();
        return new Set(
          this.#writtenLinks()
            .filter((link) =>
              (this.canonicalPage(link.sourcePage)?.id ?? link.sourcePage) === from.id &&
              link.target !== null)
            .map((link) => this.canonicalPage(link.target as PageId)?.id ?? link.target as PageId)
            .filter((target) => scope === null || scope.has(target)),
        );
      }
      case 'RelatesToTerm': {
        const target = this.canonicalPage(expression.targetTitle);
        if (target === undefined || (scope !== null && !scope.has(target.id))) return new Set<PageId>();
        const relation = titleKey(expression.relation);
        return new Set(
          this.crossings()
            .filter((crossing) =>
              crossing.toPage !== null &&
              (this.canonicalPage(crossing.toPage)?.id ?? crossing.toPage) === target.id &&
              crossing.term !== null &&
              titleKey(crossing.term) === relation &&
              (scope === null || scope.has(crossing.fromPage)),
            )
            .map((crossing) => this.canonicalPage(crossing.fromPage)?.id ?? crossing.fromPage),
        );
      }
      case 'RelatedFromTerm': {
        const origin = this.canonicalPage(expression.originTitle);
        if (origin === undefined || (scope !== null && !scope.has(origin.id))) return new Set<PageId>();
        const relation = titleKey(expression.relation);
        return new Set(
          this.crossingsOut(origin.id)
            .filter((crossing) =>
              crossing.toPage !== null &&
              crossing.term !== null &&
              titleKey(crossing.term) === relation &&
              (scope === null || scope.has(crossing.toPage)),
            )
            .map((crossing) => this.canonicalPage(crossing.toPage as PageId)?.id ?? crossing.toPage as PageId),
        );
      }
      case 'AndTerm': {
        const sets = expression.operands.map((o) => this.#select(o, scope, contextPage));
        const first = sets[0] ?? new Set<PageId>();
        return new Set([...first].filter((p) => sets.every((s) => s.has(p))));
      }
      case 'OrTerm': {
        const union = new Set<PageId>();
        for (const operand of expression.operands) {
          for (const page of this.#select(operand, scope, contextPage)) union.add(page);
        }
        return union;
      }
      case 'NotTerm': {
        // @invariant NegationIsGraphScoped: el complemento es dentro de este grafo.
        const excluded = this.#select(expression.operand, scope, contextPage);
        return this.#pagesWhere((page) => !excluded.has(page.id), scope);
      }
    }
  }

  /*
   * Lo que una propiedad derivada contesta de una página.
   *
   * Las fechas se dicen como se titula un día —`2026-08-07`— porque es como se
   * escriben en este corpus y porque así preguntar por una fecha y enlazar a su
   * bitácora se escriben igual. Lo público se dice sí o no: es lo que la
   * cabecera enseña y lo que alguien escribiría al preguntarlo.
   */
  #derivedValue(page: Page, role: PropertyRole): string | null {
    if (role === 'created') return calendarDay(page.createdAt);
    if (role === 'updated') {
      const when = this.updatedAt(page.id);
      return when === null ? null : calendarDay(when);
    }
    if (role === 'visible') return page.visibility === 'public' ? 'sí' : 'no';
    return null;
  }

  #pagesWhere(predicate: (page: Page) => boolean, scope: ReadonlySet<PageId> | null = null): Set<PageId> {
    return new Set(this.pages().filter((page) => (scope === null || scope.has(page.id)) && predicate(page)).map((p) => p.id));
  }

  /**
   * Si una página está dentro de un ámbito que declaró que nada suyo se publica.
   *
   * Se sigue sólo la relación de membresía. «Contribuye a» no basta: una obra
   * pública puede contribuir a una experiencia personal sin volverse privada.
   */
  isPublicationProhibited(page: PageId): boolean {
    const seen = new Set<PageId>();
    const pending: PageId[] = [page];
    while (pending.length > 0) {
      const current = pending.shift() as PageId;
      if (seen.has(current)) continue;
      seen.add(current);
      if (this.propertiesOf(current).some(
        (property) =>
          titleKey(property.key) === titleKey(this.#names.publication_barrier) &&
          /^(sí|si|yes|true)$/i.test(property.value.trim()),
      )) return true;
      for (const crossing of this.crossingsOut(current)) {
        if (
          crossing.toPage !== null &&
          crossing.term !== null &&
          titleKey(crossing.term) === titleKey(this.#relationNames.membership)
        ) pending.push(crossing.toPage);
      }
    }
    return false;
  }

  /** La página y todo lo que llega a ella por membresía, transitivamente. */
  #membersOf(scope: PageId): PageId[] {
    const seen = new Set<PageId>();
    const pending: PageId[] = [scope];
    while (pending.length > 0) {
      const current = pending.shift() as PageId;
      if (seen.has(current)) continue;
      seen.add(current);
      for (const crossing of this.crossingsIn(current)) {
        if (
          crossing.term !== null &&
          titleKey(crossing.term) === titleKey(this.#relationNames.membership)
        ) pending.push(crossing.fromPage);
      }
    }
    return [...seen];
  }

  // -------------------------------------------------------------------------
  // Vecindad (graph-navigation.allium)
  // -------------------------------------------------------------------------

  neighbourhood(input: {
    centre: PageId;
    depth: number;
    participant: ParticipantId;
    canRead?: (page: PageId) => boolean;
    allowedRelations?: readonly string[];
    maxDegree?: number | null;
    /** Aristas derivadas por una capa que conoce vocabularios del corpus. */
    additionalEdges?: readonly NeighbourhoodEdge[];
  }): GraphNeighbourhood {
    if (!this.#isActive(input.participant)) {
      throw new Error(`${input.participant} has no active membership in this graph`);
    }
    const centre = this.canonicalPage(input.centre)?.id ?? input.centre;
    if (!this.#pages.has(centre)) throw new Error('no such page');
    if (input.depth < 0) throw new Error('depth cannot be negative');
    const mayRead = input.canRead ?? (() => true);
    const readable = new Map<PageId, boolean>();
    const canRead = (page: PageId): boolean => {
      const held = readable.get(page);
      if (held !== undefined) return held;
      const result = mayRead(page);
      readable.set(page, result);
      return result;
    };
    if (!canRead(centre)) throw new Error('no such page');
    const requestedRelations = input.allowedRelations ?? ['link', 'query_result', 'property_reference'];
    const allowedRelations = new Set(requestedRelations.map(titleKey).filter((one) => one !== ''));
    const maxDegree = input.maxDegree ?? null;
    if (maxDegree !== null && (!Number.isInteger(maxDegree) || maxDegree < 0)) {
      throw new Error('maxDegree must be a non-negative integer or null');
    }

    /*
     * La autorización y la allowlist se aplican antes de construir la
     * adyacencia. Una página oculta no puede consumir el grado de otra ni
     * cambiar el camino elegido entre dos páginas visibles.
     */
    const candidates = new Map<string, NeighbourhoodEdge>();
    const add = (written: NeighbourhoodEdge): void => {
      const edge: NeighbourhoodEdge = {
        ...written,
        source: this.canonicalPage(written.source)?.id ?? written.source,
        target: this.canonicalPage(written.target)?.id ?? written.target,
      };
      if (!allowedRelations.has(titleKey(edge.evidence.relation))) return;
      if (edge.source === edge.target || !canRead(edge.source) || !canRead(edge.target)) return;
      const pair = [edge.source, edge.target].sort().join('||');
      const key = `${pair}||${edge.evidence.kind}||${titleKey(edge.evidence.relation)}`;
      const held = candidates.get(key);
      if (held === undefined || edge.evidence.block < held.evidence.block) candidates.set(key, edge);
    };
    const navigableLinks = allowedRelations.has(titleKey('query_result'))
      ? this.links()
      : this.#writtenLinks();
    for (const link of navigableLinks) {
      if (link.target === null) continue;
      const block = this.#blocks.get(link.sourceBlock);
      if (block === undefined) continue;
      const queryResult = link.id.startsWith('query-link:');
      add({
        source: link.sourcePage,
        target: link.target,
        evidence: {
          kind: queryResult ? 'query_result' : 'link',
          relation: queryResult ? 'query_result' : 'link',
          block: link.sourceBlock,
          phrase: block.content,
          revision: this.#latestRevisionByBlock.get(link.sourceBlock) ?? null,
        },
      });
    }
    const structuralRequested = [...allowedRelations].some((relation) =>
      relation !== titleKey('link') && relation !== titleKey('query_result') &&
      relation !== titleKey('property_reference'));
    if (structuralRequested) {
      for (const crossing of this.crossings()) {
        if (crossing.toPage === null) continue;
        const block = crossing.blocks[0]?.stableId ?? crossing.stableId;
        if (!this.#blocks.has(block)) continue;
        add({
          source: crossing.fromPage,
          target: crossing.toPage,
          evidence: {
            kind: 'explained_relation',
            relation: crossing.term?.trim() || 'relación no declarada',
            block,
            phrase: crossing.said,
            revision: this.#latestRevisionByCrossing.get(crossing.stableId) ??
              this.#latestRevisionByBlock.get(block) ?? null,
          },
        });
      }
    }
    for (const edge of input.additionalEdges ?? []) add(edge);
    const edgesByKey = [...candidates.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const adjacency = new Map<PageId, Array<{ key: string; edge: NeighbourhoodEdge }>>();
    for (const [key, edge] of edgesByKey) {
      const source = adjacency.get(edge.source) ?? [];
      source.push({ key, edge });
      adjacency.set(edge.source, source);
      const target = adjacency.get(edge.target) ?? [];
      target.push({ key, edge });
      adjacency.set(edge.target, target);
    }

    // Expansión por anchura, acotada: termina en cualquier grafo, también cíclico.
    const distance = new Map<PageId, number>([[centre, 0]]);
    const paths = new Map<PageId, NeighbourhoodPathStep[]>([[centre, []]]);
    const arrivalEdges = new Map<PageId, string>();
    const traversedEdges = new Set<string>();
    const omittedEdges = new Set<string>();
    let frontier: PageId[] = [centre];
    for (let step = 0; step < input.depth; step += 1) {
      const next: PageId[] = [];
      for (const page of frontier) {
        const incident = adjacency.get(page) ?? [];
        const arrival = arrivalEdges.get(page);
        const expandable = arrival === undefined ? incident : incident.filter((one) => one.key !== arrival);
        const selected = maxDegree === null ? expandable : expandable.slice(0, maxDegree);
        for (const omitted of expandable.slice(selected.length)) omittedEdges.add(omitted.key);
        for (const { key, edge } of selected) {
          traversedEdges.add(key);
          const neighbour = edge.source === page ? edge.target : edge.source;
          if (distance.has(neighbour) || !this.#pages.has(neighbour)) continue;
          distance.set(neighbour, step + 1);
          arrivalEdges.set(neighbour, key);
          paths.set(neighbour, [
            ...(paths.get(page) ?? []),
            { ...edge, from: page, to: neighbour },
          ]);
          next.push(neighbour);
        }
      }
      if (next.length === 0) break;
      frontier = next;
    }

    const included = new Set(distance.keys());
    const edges = edgesByKey
      .filter(([key, edge]) => included.has(edge.source) && included.has(edge.target) &&
        (maxDegree === null || traversedEdges.has(key)))
      .map(([, edge]) => edge);

    // El grado pertenece a las aristas ya recortadas. Contarlas de nuevo para
    // cada nodo hacía O(nodos × aristas) precisamente en los anillos grandes:
    // 1.251 nodos y 5.279 aristas pagaban más de seis millones de comparaciones
    // después de haber terminado el recorrido. Una sola pasada conserva el
    // mismo contrato y vuelve lineal este cierre.
    const degree = new Map<PageId, number>();
    for (const edge of edges) {
      degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1);
      degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1);
    }
    const nodes: NeighbourhoodNode[] = [...distance.entries()].map(([page, at]) => ({
      page,
      distance: at,
      degree: degree.get(page) ?? 0,
      blockCount: this.blocksOf(page).length,
      path: paths.get(page) ?? [],
    }));

    return {
      graph: this.id,
      centre,
      depth: input.depth,
      allowedRelations: [...requestedRelations],
      maxDegree,
      omittedByDegree: omittedEdges.size,
      nodes,
      edges,
    };
  }

  // -------------------------------------------------------------------------
  // Publicación (core.allium)
  //
  // Publicar es un acto, no un atributo. Que una página sea pública la hace
  // elegible; lo que la pone en un sitio es que alguien la publique ahí, y eso
  // queda escrito con sitio, frontera inicial, dirección, fecha y mano.
  // @guarantee HumanPublicationAuthority
  // -------------------------------------------------------------------------

  /** rule CreatePersonalSite — un destino de publicación con dueño y dominio. */
  createSite(input: {
    owner: ParticipantId;
    title: string;
    canonicalDomain: string;
    transparentBlockTraceability?: boolean;
    id?: PersonalSiteId;
  }): PersonalSite {
    const owner = this.#participants.get(input.owner);
    if (owner === undefined || owner.kind !== 'human') {
      throw new Error('a personal site belongs to a human participant');
    }
    if (this.#memberships.get(input.owner) !== 'active') {
      throw new Error('the site owner is not an active member of this graph');
    }
    if (input.id !== undefined) this.#observeId(input.id);
    const title = input.title.trim();
    if (title === '') throw new Error('a personal site needs a title');
    const canonicalDomain = normaliseCanonicalDomain(input.canonicalDomain);
    if (this.sites().some((candidate) => candidate.canonicalDomain === canonicalDomain)) {
      throw new Error(`a site already uses ${canonicalDomain}`);
    }
    const site: PersonalSite = {
      id: input.id ?? this.#nextId('site'),
      graph: this.id,
      owner: input.owner,
      title,
      canonicalDomain,
      entryPoint: null,
      transparentBlockTraceability: input.transparentBlockTraceability ?? false,
    };
    this.#sites.set(site.id, site);
    return site;
  }

  sites(): PersonalSite[] {
    return [...this.#sites.values()];
  }

  site(id: PersonalSiteId): PersonalSite | undefined {
    return this.#sites.get(id);
  }

  /** El sitio nombrado por su dominio canónico, que es como lo nombra quien publica. */
  siteByDomain(domain: string): PersonalSite | undefined {
    let wanted: string;
    try {
      wanted = normaliseCanonicalDomain(domain);
    } catch {
      return undefined;
    }
    return this.sites().find((site) => site.canonicalDomain === wanted);
  }

  /** El dueño corrige la identidad pública del sitio sin reemplazarlo. */
  configureSite(input: {
    site: PersonalSiteId;
    participant: ParticipantId;
    title: string;
    canonicalDomain: string;
    transparentBlockTraceability?: boolean;
  }): PersonalSite {
    const site = this.#sites.get(input.site);
    if (site === undefined) throw new Error(`no such site ${input.site}`);
    if (site.owner !== input.participant) throw new Error('only the site owner configures it');
    const title = input.title.trim();
    if (title === '') throw new Error('a personal site needs a title');
    const canonicalDomain = normaliseCanonicalDomain(input.canonicalDomain);
    if (
      this.sites().some(
        (candidate) => candidate.id !== site.id && candidate.canonicalDomain === canonicalDomain,
      )
    ) {
      throw new Error(`a site already uses ${canonicalDomain}`);
    }
    site.title = title;
    site.canonicalDomain = canonicalDomain;
    site.transparentBlockTraceability = input.transparentBlockTraceability ??
      site.transparentBlockTraceability;
    return site;
  }

  /** La portada siempre es una página que este mismo sitio ya publica. */
  setSiteEntryPoint(input: {
    site: PersonalSiteId;
    page: PageId | null;
    participant: ParticipantId;
  }): PersonalSite {
    const site = this.#sites.get(input.site);
    if (site === undefined) throw new Error(`no such site ${input.site}`);
    if (site.owner !== input.participant) {
      throw new Error('only the site owner chooses its entry point');
    }
    if (
      input.page !== null &&
      !this.#publications.some(
        (publication) => publication.site === site.id && publication.page === input.page,
      )
    ) {
      throw new Error('the entry point must already be published on this site');
    }
    site.entryPoint = input.page;
    return site;
  }

  /**
   * rule PublishVisiblePage.
   *
   * `firstRevision` sólo se recibe al rehidratar una publicación persistida. Al
   * publicar normalmente, la revisión vigente abre la frontera pública.
   */
  publish(input: {
    site: PersonalSiteId;
    page: PageId;
    path: string;
    participant: ParticipantId;
    firstRevision?: OperationId;
    id?: PublicationId;
    at?: number;
  }): Publication {
    const participant = this.#participants.get(input.participant);
    if (participant === undefined || participant.kind !== 'human') {
      throw new Error('only a human participant may publish');
    }
    if (this.#memberships.get(input.participant) !== 'active') {
      throw new Error('a suspended member does not publish');
    }
    const site = this.#sites.get(input.site);
    if (site === undefined) throw new Error(`no such site ${input.site}`);
    if (site.owner !== input.participant) {
      throw new Error('only the site owner may publish');
    }
    const page = this.#pages.get(input.page);
    if (page === undefined) throw new Error('no such page');
    // @invariant PublicationBelongsToSiteGraph
    if (page.graph !== site.graph) {
      throw new Error('the page belongs to another graph than the site');
    }
    // @invariant PrivatePagesAreNeverPublished
    if (page.visibility !== 'public') {
      throw new Error('a private page is never published; set its visibility first');
    }
    if (this.isPublicationProhibited(page.id)) {
      throw new Error('esta página pertenece a un ámbito cuya publicación está prohibida');
    }

    const path = normalisePublicPath(input.path);
    if (path === '') throw new Error('a publication needs a path');
    // @invariant PublicationPathIsUniqueWithinSite: dos publicaciones en la misma
    // dirección no son dos, son una que perdió a la otra.
    const occupied = this.#publications.find((p) => p.site === site.id && p.path === path);
    if (occupied !== undefined && occupied.page !== page.id) {
      throw new Error(`the path /${path}/ already publishes another page on this site`);
    }
    // Una página ya publicada en esa dirección sigue siendo la misma vida
    // pública. Volver a pulsar publicar no puede borrar su comienzo.
    if (occupied !== undefined) return occupied;

    // @invariant PublicationBeginsAtARevisionOfItsPage
    const firstRevision = input.firstRevision ?? this.#lastRevisionOf(page.id);
    if (firstRevision === null) {
      throw new Error('the page has no revision to publish');
    }
    if (input.firstRevision !== undefined) {
      const named = this.#revisions.find((r) => r.operation === input.firstRevision);
      if (named === undefined) throw new Error(`no such revision ${input.firstRevision}`);
      if (named.page !== page.id) throw new Error('that revision belongs to another page');
    }

    if (input.id !== undefined) this.#observeId(input.id);
    const publication: Publication = {
      id: input.id ?? this.#nextId('publication'),
      site: site.id,
      page: page.id,
      firstRevision,
      path,
      publishedAt: input.at ?? Date.now(),
      publishedBy: input.participant,
    };
    this.#publications.push(publication);
    return publication;
  }

  /** Lo que un build de este sitio recibe: sus publicaciones y nada más. */
  publicationsOf(site: PersonalSiteId): Publication[] {
    return this.#publications.filter((publication) => publication.site === site);
  }

  /** Retira una publicación. La página sigue existiendo; deja de estar en el sitio. */
  unpublish(input: { site: PersonalSiteId; path: string; participant: ParticipantId }): boolean {
    const site = this.#sites.get(input.site);
    if (site === undefined) throw new Error(`no such site ${input.site}`);
    if (site.owner !== input.participant) {
      throw new Error('only the site owner may withdraw a publication');
    }
    const path = normalisePublicPath(input.path);
    const before = this.#publications.length;
    this.#publications = this.#publications.filter(
      (p) => !(p.site === input.site && p.path === path),
    );
    if (
      this.#publications.length < before &&
      site.entryPoint !== null &&
      !this.#publications.some(
        (publication) => publication.site === site.id && publication.page === site.entryPoint,
      )
    ) {
      site.entryPoint = null;
    }
    return this.#publications.length < before;
  }

  #lastRevisionOf(page: PageId): OperationId | null {
    let latest: Revision | null = null;
    for (const revision of this.#revisions) {
      if (revision.page !== page) continue;
      if (latest === null || revision.recordedAt >= latest.recordedAt) latest = revision;
    }
    return latest?.operation ?? null;
  }

  // -------------------------------------------------------------------------
  // Reproducción del log (@invariant ReplayReconstructsState)
  // -------------------------------------------------------------------------

  replayFromLog(untilSequence: number = Number.POSITIVE_INFINITY): VeraGraph {
    const replayed = new VeraGraph(this.id, this.name);
    for (const participant of this.#participants.values()) {
      replayed.addParticipant(participant);
    }
    for (const [id, status] of this.#memberships) {
      replayed.#memberships.set(id, status);
    }
    replayed.#owner = this.#owner;

    // Publicar no es un cambio del corpus y por eso no está en el registro de
    // operaciones: el log dice qué se escribió, y una publicación dice qué de lo
    // escrito se puso en un sitio. Se conserva como las membresías —copiada, no
    // reproducida—, porque reproducir el log no puede inventar lo que el log no
    // contiene.
    for (const [id, site] of this.#sites) replayed.#sites.set(id, site);
    replayed.#publications = [...this.#publications];

    // Las operaciones ya fueron validadas al admitirse: reproducir es aplicar,
    // reutilizando el sujeto que quedó registrado.
    for (const operation of [...this.#operations]
      .filter((one) => one.sequence <= untilSequence)
      .sort((a, b) => a.sequence - b.sequence)) {
      replayed.#apply(operation.submission.change, operation.subjectId, operation.appliedAt);
      // La autoría es materialización del registro, no un hecho aparte: se
      // reconstruye reproduciendo, o @invariant ReplayReconstructsState dejaría
      // de cubrirla y el grafo reproducido no sabría de quién son las palabras.
      replayed.#recordAuthorship(
        operation.submission.change,
        operation.subjectId,
        operation.submission.submittedBy,
        operation.submission.channel,
        operation.appliedAt,
      );
      replayed.#recordRevision(
        operation.submission,
        operation.subjectId,
        operation.appliedAt,
        operation.id,
      );
      replayed.#lastSequence = operation.sequence;
      replayed.#operations.push(operation);
      replayed.#origins.set(operation.originId, operation);
    }
    replayed.#counter = this.#counter;
    return replayed;
  }

  // -------------------------------------------------------------------------
  // Sólo para pruebas del verificador de invariantes
  // -------------------------------------------------------------------------

  /** Corrompe el estado a propósito, saltándose la vía de escritura. */
  unsafeSetBlockStableId(block: BlockId, stableId: BlockId): void {
    const held = this.#blocks.get(block);
    if (held === undefined) throw new Error('no such block');
    (held as { stableId: BlockId }).stableId = stableId;
  }

  #nextId(prefix: string): string {
    this.#counter += 1;
    return `${prefix}:${this.#counter}`;
  }

  /**
   * Mantiene el contador por delante de un identificador que vino dado.
   *
   * Al reproducir el registro los identificadores salen de él y no del contador,
   * así que el contador no avanza solo. Sin esto, lo primero que se creara
   * después de arrancar tomaría un número ya usado y pisaría algo.
   */
  #observeId(id: string): void {
    const n = Number(id.slice(id.indexOf(':') + 1));
    if (Number.isFinite(n) && n > this.#counter) this.#counter = n;
  }
}

function propertyValueMatches(actual: string, wanted: string): boolean {
  const technical = (value: string): boolean => /^[a-z][a-z0-9_-]*:/i.test(value.trim());
  /*
   * Una propiedad múltiple sigue siendo una colección aunque su proyección
   * portable viva en una sola cadena. `concepto:: contactos, PUCV, EAD` tiene
   * que contestar `concepto=EAD`; comparar sólo la cadena completa volvía
   * invisibles casi todos los conceptos heredados. `answersIn` es la regla
   * compartida que ya usa el vocabulario para reconocer esas respuestas.
   *
   * Conservamos además la cadena completa como candidata: una frase con comas
   * que la heurística no parte, o una consulta explícita por el valor íntegro,
   * mantiene el comportamiento anterior.
   */
  const candidates = new Set([actual, ...answersIn(actual)]);
  return [...candidates].some((candidate) =>
    technical(candidate) || technical(wanted)
      ? candidate === wanted
      : titleKey(candidate) === titleKey(wanted));
}
