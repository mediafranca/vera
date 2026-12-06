import { api } from './api.ts';
import type {
  Change,
  LibrarianRequestView,
  ObjectDeclared,
  OntologyView,
  PageView,
  PropertyDeclared,
} from './api.ts';

export interface InspectedProperty {
  definition: PropertyDeclared;
  written: { key: string; value: string }[];
  expectedBy: 'global' | 'template';
}

export interface TemplateInspection {
  template: ObjectDeclared | null;
  kind: string | null;
  properties: InspectedProperty[];
  extra: { key: string; value: string }[];
}

const normalized = (text: string): string => text.trim().toLocaleLowerCase();

/** La misma propiedad puede escribirse con cualquiera de sus rótulos lingüísticos. */
export function definitionForKey(
  definitions: readonly PropertyDeclared[],
  key: string,
): PropertyDeclared | undefined {
  const wanted = normalized(key);
  return definitions.find((one) =>
    normalized(one.name) === wanted ||
    Object.values(one.labels).some((label) => normalized(label) === wanted),
  );
}

const objectForName = (objects: readonly ObjectDeclared[], name: string): ObjectDeclared | null => {
  const wanted = normalized(name);
  return objects.find((one) =>
    normalized(one.name) === wanted ||
    Object.values(one.labels).some((label) => normalized(label) === wanted),
  ) ?? null;
};

/**
 * Confronta una instancia con la plantilla sin convertir la plantilla en una
 * puerta. Lo ausente se enseña; lo adicional permanece y se nombra como tal.
 */
export function inspectTemplate(
  page: Pick<PageView, 'properties'>,
  ontology: OntologyView,
  kindKey: string,
): TemplateInspection {
  const kindDefinition = definitionForKey(ontology.properties, kindKey);
  const kind = page.properties.find((one) => {
    const definition = definitionForKey(ontology.properties, one.key);
    return kindDefinition === undefined
      ? normalized(one.key) === normalized(kindKey)
      : definition?.block === kindDefinition.block;
  })?.value.trim() ?? null;
  const template = kind === null ? null : objectForName(ontology.objects, kind);
  const expected = new Map<string, InspectedProperty>();

  for (const definition of ontology.properties.filter((one) => one.subject === 'página' && one.global)) {
    expected.set(definition.block, { definition, written: [], expectedBy: 'global' });
  }
  for (const name of template?.properties ?? []) {
    const definition = definitionForKey(ontology.properties, name);
    if (definition !== undefined && !expected.has(definition.block)) {
      expected.set(definition.block, { definition, written: [], expectedBy: 'template' });
    }
  }

  const extra: { key: string; value: string }[] = [];
  for (const assignment of page.properties) {
    const definition = definitionForKey(ontology.properties, assignment.key);
    const inspected = definition === undefined ? undefined : expected.get(definition.block);
    if (inspected === undefined) extra.push(assignment);
    else inspected.written.push(assignment);
  }

  return { template, kind, properties: [...expected.values()], extra };
}

export type WriteTemplateChange = (change: Change) => Promise<boolean>;

export interface DerivedPropertySuggestion {
  value: string;
  reason: string;
}

/** Una derivación es una regla nominada y estrecha, nunca una semejanza silenciosa. */
export function derivedPropertySuggestion(
  page: Pick<PageView, 'title'>,
  kind: string | null,
  property: PropertyDeclared,
  dayKind = 'bitácora',
): DerivedPropertySuggestion | null {
  const isDate = property.field === 'fecha' && [property.name, ...Object.values(property.labels)]
    .some((name) => normalized(name) === 'fecha');
  if (!isDate || kind === null || normalized(kind) !== normalized(dayKind)) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(page.title)) return null;
  return { value: page.title, reason: 'derivada del título canónico de esta bitácora' };
}

export interface TemplateInspectorActions {
  canAskLibrarian?: boolean;
  dayKind?: string;
  onReload?: () => void;
}

function renderLibrarianProposal(
  request: LibrarianRequestView,
  page: Pick<PageView, 'id' | 'properties'>,
  onReload?: () => void,
): HTMLElement | null {
  const proposal = request.reply?.proposal;
  if (proposal === null || proposal === undefined || proposal.status !== 'proposed') return null;
  const offered = proposal.changes.filter((change): change is Extract<Change, { kind: 'set_property' }> =>
    change.kind === 'set_property' && change.page === page.id && change.block === undefined);
  if (offered.length === 0) return null;

  const card = document.createElement('section');
  card.className = 'field-proposal librarian-field-proposal';
  const title = document.createElement('strong');
  title.textContent = 'Propuesta del bibliotecario';
  const reason = document.createElement('p');
  reason.textContent = request.text;
  const rows = document.createElement('div');
  rows.className = 'field-proposal-rows';
  const controls: Array<{ include: HTMLInputElement; value: HTMLInputElement; change: typeof offered[number]; base: string | null }> = [];
  for (const change of offered) {
    const row = document.createElement('label');
    row.className = 'field-proposal-row';
    const include = document.createElement('input');
    include.type = 'checkbox';
    include.checked = true;
    const name = document.createElement('span');
    name.textContent = change.propertyKey;
    const value = document.createElement('input');
    value.type = 'text';
    value.value = change.propertyValue;
    value.setAttribute('aria-label', `valor propuesto para ${change.propertyKey}`);
    const base = page.properties.find((property) =>
      normalized(property.key) === normalized(change.propertyKey))?.value ?? null;
    row.append(include, name, value);
    rows.append(row);
    controls.push({ include, value, change, base });
  }
  const actions = document.createElement('div');
  actions.className = 'field-proposal-actions';
  const reject = document.createElement('button');
  reject.type = 'button';
  reject.textContent = 'Rechazar';
  const accept = document.createElement('button');
  accept.type = 'button';
  accept.className = 'field-proposal-accept';
  accept.textContent = 'Aceptar selección';
  const decide = (decision: 'accept' | 'reject'): void => {
    const chosen = controls.filter((one) => one.include.checked).map((one) => ({
      ...one.change,
      propertyValue: one.value.value,
    }));
    if (decision === 'accept' && chosen.length === 0) return;
    accept.disabled = true;
    reject.disabled = true;
    void api.decideLibrarianProposal(
      proposal.id,
      decision,
      decision === 'reject' ? undefined : {
        changes: chosen,
        bases: controls.filter((one) => one.include.checked).map((one) => ({
          page: one.change.page!, propertyKey: one.change.propertyKey, propertyValue: one.base,
        })),
      },
    ).then(() => {
      card.remove();
      onReload?.();
    }).catch(() => {
      accept.disabled = false;
      reject.disabled = false;
    });
  };
  reject.addEventListener('click', () => decide('reject'));
  accept.addEventListener('click', () => decide('accept'));
  actions.append(reject, accept);
  card.append(title, reason, rows, actions);
  return card;
}

/** Dibuja una ficha de plantilla pequeña dentro del front matter de la página. */
export function renderTemplateInspector(
  page: Pick<PageView, 'id' | 'title' | 'properties'>,
  ontology: OntologyView,
  kindKey: string,
  write: WriteTemplateChange,
  actions: TemplateInspectorActions = {},
): HTMLElement {
  const inspected = inspectTemplate(page, ontology, kindKey);
  const section = document.createElement('section');
  section.className = 'template-inspector';

  const head = document.createElement('div');
  head.className = 'template-inspector-head';
  const title = document.createElement('strong');
  title.textContent = inspected.template === null
    ? inspected.kind ?? 'Nota'
    : inspected.template.labels['es'] ?? inspected.template.name;
  const missing = inspected.properties.filter((one) => one.written.length === 0);
  const summary = document.createElement('span');
  summary.textContent = missing.length === 0
    ? 'ficha completa'
    : `${missing.length} ${missing.length === 1 ? 'propiedad pendiente' : 'propiedades pendientes'}`;
  head.append(title, summary);
  section.append(head);

  if (missing.length > 0) {
    const chips = document.createElement('div');
    chips.className = 'template-inspector-fields';
    for (const property of missing) {
      const suggested = derivedPropertySuggestion(
        page,
        inspected.kind,
        property.definition,
        actions.dayKind,
      );
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'template-property-add';
      add.textContent = property.definition.labels['es'] ?? property.definition.name;
      add.setAttribute('aria-label', `Añadir ${property.definition.name}`);
      add.title = suggested === null
        ? `Añadir ${add.textContent}`
        : `${suggested.reason}: ${suggested.value}`;
      add.addEventListener('click', () => {
        add.disabled = true;
        void write({
          kind: 'set_property',
          page: page.id,
          propertyKey: property.definition.name,
          propertyValue: suggested?.value ?? '',
        }).then((applied) => { if (!applied) add.disabled = false; });
      });
      chips.append(add);
    }
    section.append(chips);
  }
  if (inspected.template === null && inspected.kind !== null) {
    const warning = document.createElement('p');
    warning.className = 'template-inspector-note';
    warning.textContent = 'Este tipo todavía no tiene una plantilla declarada en Gobierno.';
    section.append(warning);
  }

  /*
   * Una sola ficha, no una lista que repite la tabla superior ni un editor de
   * Gobierno escondido dentro de una página.
   *
   * Las propiedades presentes viven en el `dl` canónico del front matter. Las
   * ausentes son botones en el pie tipado y aparecen como filas sólo después de
   * añadirlas. Cambiar qué propiedades constituyen la plantilla pertenece a
   * Gobierno. Las relaciones viven en su registro único: una relación no es
   * una propiedad ni una pregunta de la ficha.
   */
  if (actions.canAskLibrarian === true) {
    const proposals = document.createElement('div');
    proposals.className = 'field-proposals';
    section.append(proposals);
    void api.librarianRequests(page.id).then((requests) => {
      if (!proposals.isConnected) return;
      for (const request of requests) {
        const card = renderLibrarianProposal(request, page, actions.onReload);
        if (card !== null) proposals.append(card);
      }
      if (proposals.children.length === 0) proposals.remove();
    }).catch(() => proposals.remove());
  }

  return section;
}
