import { api, type Change, type OntologyView, type RelationAxiomImpact } from './api.ts';

export type RelationAxiomStatus = 'existing' | 'novel' | 'conflicting' | 'incomplete';

export interface RelationAxiomInput {
  domainName: string;
  rangeName: string;
  relationName: string;
  inverseName: string;
}

export interface RelationAxiomPlan {
  state: RelationAxiomStatus;
  tokenStates: RelationAxiomStatus[];
  preview: string[];
  changes: Change[];
  cases: Array<{
    outcome: 'admitted' | 'rejected';
    value: string;
    says: string;
    repair: string | null;
  }>;
  reason: string | null;
}

export interface DerivedRelationAxiom {
  key: string;
  says: string;
  input: RelationAxiomInput;
}

export interface RelationAxiomRoundTrip {
  axioms: DerivedRelationAxiom[];
  unsupported: Array<{ relationName: string; reason: string }>;
}

const same = (left: string, right: string): boolean =>
  left.trim().localeCompare(right.trim(), 'es', { sensitivity: 'base' }) === 0;

const namedRelation = (ontology: OntologyView, name: string): OntologyView['relations'][number] | undefined =>
  ontology.relations.find((one) => same(one.name, name) || Object.values(one.labels).some((label) => same(label, name)));

const declaredObject = (ontology: OntologyView, name: string): boolean =>
  ontology.objects.some((one) => same(one.name, name));

export function deriveRelationAxioms(ontology: OntologyView): RelationAxiomRoundTrip {
  const axioms: DerivedRelationAxiom[] = [];
  const unsupported: RelationAxiomRoundTrip['unsupported'] = [];
  for (const relation of ontology.relations) {
    const reject = (reason: string): void => {
      unsupported.push({ relationName: relation.name, reason });
    };
    if (relation.domain.length !== 1) {
      reject(`declara ${relation.domain.length} dominios y este patrón admite uno`);
      continue;
    }
    if (relation.range.length !== 1) {
      reject(`declara ${relation.range.length} rangos y este patrón admite uno`);
      continue;
    }
    if (relation.inverse.trim() === '') {
      reject('todavía no declara una lectura inversa');
      continue;
    }
    const domainName = relation.domain[0]!;
    const rangeName = relation.range[0]!;
    if (!declaredObject(ontology, domainName) || !declaredObject(ontology, rangeName)) {
      reject('su dominio o rango todavía no es un objeto declarado');
      continue;
    }
    const input = { domainName, rangeName, relationName: relation.name, inverseName: relation.inverse };
    axioms.push({
      key: relation.block,
      input,
      says: `${domainName} se relaciona con ${rangeName} mediante ${relation.name}, cuya inversa es ${relation.inverse}`,
    });
  }
  return { axioms, unsupported };
}

export function planRelationAxiom(
  ontology: OntologyView,
  input: RelationAxiomInput,
  relationsPage: string | null,
  relationId: string,
): RelationAxiomPlan {
  const domainName = input.domainName.trim();
  const rangeName = input.rangeName.trim();
  const relationName = input.relationName.trim();
  const inverseName = input.inverseName.trim();
  const incomplete: RelationAxiomPlan = {
    state: 'incomplete',
    tokenStates: ['incomplete', 'existing', 'incomplete', 'existing', 'incomplete', 'existing', 'incomplete'],
    preview: [], changes: [], cases: [],
    reason: 'Completa el dominio, el rango, la relación y su lectura inversa.',
  };
  if ([domainName, rangeName, relationName, inverseName].some((one) => one === '')) return incomplete;
  if (relationsPage === null) {
    return { ...incomplete, state: 'conflicting', tokenStates: Array(7).fill('conflicting'), reason: 'VERA no encontró la página rectora de Relaciones.' };
  }
  if (!declaredObject(ontology, domainName) || !declaredObject(ontology, rangeName)) {
    return {
      ...incomplete,
      state: 'conflicting', tokenStates: Array(7).fill('conflicting'),
      reason: 'El dominio y el rango deben ser objetos ya declarados.',
    };
  }
  const relation = namedRelation(ontology, relationName);
  if (relation !== undefined) {
    const domainFits = relation.domain.length === 0 || (relation.domain.length === 1 && same(relation.domain[0]!, domainName));
    const rangeFits = relation.range.length === 0 || (relation.range.length === 1 && same(relation.range[0]!, rangeName));
    const inverseFits = relation.inverse.trim() === '' || same(relation.inverse, inverseName);
    if (!domainFits || !rangeFits || !inverseFits) {
      return {
        ...incomplete,
        state: 'conflicting', tokenStates: Array(7).fill('conflicting'),
        reason: `«${relation.name}» ya declara otra combinación de dominio, rango o inversa.`,
      };
    }
  }
  const block = relation?.block ?? relationId;
  const changes: Change[] = [];
  const preview: string[] = [];
  if (relation === undefined) {
    changes.push({
      kind: 'create_block', stableId: block, page: relationsPage, parent: null,
      position: ontology.relations.length + 10_000, content: relationName,
    });
    preview.push(`Crear relación «${relationName}».`);
  }
  if (relation === undefined || relation.domain.length === 0) {
    changes.push({ kind: 'set_property', block, propertyKey: 'dominio', propertyValue: domainName });
    preview.push(`Definir «${domainName}» como dominio.`);
  }
  if (relation === undefined || relation.range.length === 0) {
    changes.push({ kind: 'set_property', block, propertyKey: 'rango', propertyValue: rangeName });
    preview.push(`Definir «${rangeName}» como rango.`);
  }
  if (relation === undefined || relation.inverse.trim() === '') {
    changes.push({ kind: 'set_property', block, propertyKey: 'inversa', propertyValue: inverseName });
    preview.push(`Leer la inversa como «${inverseName}».`);
  }
  const state: RelationAxiomStatus = changes.length === 0 ? 'existing' : 'novel';
  return {
    state,
    tokenStates: [
      'existing', 'existing', 'existing', 'existing',
      relation === undefined ? 'novel' : 'existing', 'existing',
      relation === undefined || relation.inverse.trim() === '' ? 'novel' : 'existing',
    ],
    preview,
    changes,
    cases: [
      {
        outcome: 'admitted',
        value: `${domainName} · ${relationName} → ${rangeName}`,
        says: `Una página «${domainName}» enlaza a una página «${rangeName}».`,
        repair: null,
      },
      {
        outcome: 'rejected',
        value: `${domainName} · ${relationName} → «texto libre»`,
        says: `El destino debe resolver a una página de tipo «${rangeName}».`,
        repair: `Enlaza una página declarada como «${rangeName}».`,
      },
    ],
    reason: changes.length === 0 ? 'Esta relación ya pertenece a la ontología.' : null,
  };
}

const pill = (className: string): HTMLSpanElement => {
  const element = document.createElement('span');
  element.className = `ontology-axiom-pill ${className}`;
  return element;
};

const impactCard = (label: string, value: number, state: string): HTMLElement => {
  const card = document.createElement('article');
  card.dataset['state'] = state;
  const number = document.createElement('strong');
  number.textContent = String(value);
  const says = document.createElement('span');
  says.textContent = label;
  card.append(number, says);
  return card;
};

export async function renderOntologyRelationAxioms(ontology: OntologyView): Promise<HTMLElement> {
  const panel = document.createElement('section');
  panel.className = 'ontology-axiom-action-pane';
  panel.hidden = true;
  const heading = document.createElement('div');
  heading.className = 'ontology-axiom-structure-heading';
  heading.innerHTML = '<h3>Define una relación</h3><p>Completa una estructura de dominio, rango y lectura inversa. Parte vacía; no presupone objetos concretos.</p>';

  const sentence = document.createElement('div');
  sentence.className = 'ontology-axiom-sentence';
  sentence.setAttribute('aria-label', 'estructura para definir una relación');
  const domainPill = pill('subject');
  const domain = document.createElement('input');
  domain.placeholder = 'objeto de origen';
  domain.setAttribute('list', 'ontology-relation-objects');
  domain.setAttribute('aria-label', 'dominio de la relación');
  domainPill.append(domain);
  const connector = pill('connector');
  connector.textContent = 'se relaciona con';
  const rangePill = pill('target');
  const range = document.createElement('input');
  range.placeholder = 'objeto de destino';
  range.setAttribute('list', 'ontology-relation-objects');
  range.setAttribute('aria-label', 'rango de la relación');
  rangePill.append(range);
  const through = pill('connector');
  through.textContent = 'mediante';
  const relationPill = pill('predicate');
  const relation = document.createElement('input');
  relation.placeholder = 'nombre de la relación';
  relation.setAttribute('list', 'ontology-relations');
  relation.setAttribute('aria-label', 'nombre de la relación');
  relationPill.append(relation);
  const whoseInverse = pill('connector');
  whoseInverse.textContent = 'cuya inversa es';
  const inversePill = pill('predicate');
  const inverse = document.createElement('input');
  inverse.placeholder = 'lectura desde el destino';
  inverse.setAttribute('aria-label', 'lectura inversa de la relación');
  inversePill.append(inverse);
  const objects = document.createElement('datalist');
  objects.id = 'ontology-relation-objects';
  ontology.objects.forEach((one) => objects.append(new Option(one.name)));
  const relations = document.createElement('datalist');
  relations.id = 'ontology-relations';
  ontology.relations.forEach((one) => relations.append(new Option(one.name)));
  sentence.append(domainPill, connector, rangePill, through, relationPill, whoseInverse, inversePill, objects, relations);

  const feedback = document.createElement('div');
  feedback.className = 'ontology-axiom-feedback';
  feedback.setAttribute('aria-live', 'polite');
  const preview = document.createElement('ul');
  const cases = document.createElement('section');
  cases.className = 'ontology-axiom-cases';
  cases.hidden = true;
  cases.innerHTML = '<h3>Casos hipotéticos</h3><p>Anticipan la estructura; no describen todavía usos reales del corpus.</p>';
  const casesList = document.createElement('div');
  cases.append(casesList);

  const impactStart = document.createElement('button');
  impactStart.type = 'button';
  impactStart.className = 'ontology-axiom-impact-start';
  impactStart.textContent = 'Contrastar usos reales';
  impactStart.hidden = true;
  const impact = document.createElement('section');
  impact.className = 'ontology-axiom-impact';
  impact.hidden = true;
  const impactHeading = document.createElement('h3');
  impactHeading.textContent = 'Impacto en el corpus';
  const impactNote = document.createElement('p');
  impactNote.setAttribute('aria-live', 'polite');
  const impactSummary = document.createElement('div');
  impactSummary.className = 'ontology-axiom-impact-summary';
  const impactUses = document.createElement('ul');
  impactUses.className = 'ontology-axiom-impact-pages';
  impact.append(impactHeading, impactNote, impactSummary, impactUses);

  const publication = document.createElement('form');
  publication.className = 'ontology-axiom-publication';
  const apply = document.createElement('button');
  apply.type = 'submit';
  apply.className = 'ontology-axiom-apply';
  apply.textContent = 'Agregar relación a la ontología';
  apply.disabled = true;
  const progress = document.createElement('progress');
  progress.className = 'ontology-axiom-publication-progress';
  progress.setAttribute('aria-label', 'Publicando la relación');
  progress.hidden = true;
  publication.append(apply, progress);

  const roundTrip = deriveRelationAxioms(ontology);
  const library = document.createElement('details');
  library.className = 'ontology-axiom-existing';
  const librarySummary = document.createElement('summary');
  librarySummary.textContent = 'Relaciones vigentes y ejemplos';
  const libraryLabel = document.createElement('label');
  libraryLabel.textContent = 'Cargar una relación vigente';
  const librarySelect = document.createElement('select');
  librarySelect.setAttribute('aria-label', 'relación axiomática vigente');
  librarySelect.append(new Option('Elige una relación…', ''));
  roundTrip.axioms.forEach((one, index) => librarySelect.append(new Option(one.says, String(index))));
  librarySelect.disabled = roundTrip.axioms.length === 0;
  libraryLabel.append(librarySelect);
  const libraryNote = document.createElement('p');
  libraryNote.textContent = `${roundTrip.axioms.length} ${roundTrip.axioms.length === 1 ? 'relación puede' : 'relaciones pueden'} volver a la estructura sin escribir.`;
  library.append(librarySummary, libraryLabel, libraryNote);
  if (roundTrip.unsupported.length > 0) {
    const limits = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = `${roundTrip.unsupported.length} ${roundTrip.unsupported.length === 1 ? 'relación no cabe' : 'relaciones no caben'} en esta estructura`;
    const list = document.createElement('ul');
    roundTrip.unsupported.forEach((one) => {
      const item = document.createElement('li');
      item.textContent = `${one.relationName}: ${one.reason}.`;
      list.append(item);
    });
    limits.append(summary, list);
    library.append(limits);
  }

  const special = await api.specialPages().catch(() => [] as { id: string; kind: string }[]);
  const relationsPage = special.find((one) => one.kind === 'relations')?.id ?? null;
  let relationId = `block:ontology-relation:${crypto.randomUUID()}`;
  let current: RelationAxiomPlan | null = null;
  let publishing = false;
  let impactVersion = 0;
  const tokens = [domainPill, connector, rangePill, through, relationPill, whoseInverse, inversePill];

  const redraw = (): void => {
    current = planRelationAxiom(ontology, {
      domainName: domain.value,
      rangeName: range.value,
      relationName: relation.value,
      inverseName: inverse.value,
    }, relationsPage, relationId);
    tokens.forEach((token, index) => token.dataset['status'] = current?.tokenStates[index] ?? 'incomplete');
    feedback.textContent = current.reason ?? (current.state === 'novel' ? 'Esta relación ampliará la ontología:' : '');
    preview.replaceChildren(...current.preview.map((line) => {
      const item = document.createElement('li');
      item.textContent = line;
      return item;
    }));
    casesList.replaceChildren(...current.cases.map((one) => {
      const article = document.createElement('article');
      article.dataset['outcome'] = one.outcome;
      const title = document.createElement('strong');
      title.textContent = one.outcome === 'admitted' ? 'Admitiría' : 'Rechazaría';
      const value = document.createElement('code');
      value.textContent = one.value;
      const says = document.createElement('p');
      says.textContent = one.says;
      article.append(title, value, says);
      if (one.repair !== null) {
        const repair = document.createElement('p');
        repair.className = 'ontology-axiom-repair';
        repair.textContent = `Cómo repararlo: ${one.repair}`;
        article.append(repair);
      }
      return article;
    }));
    cases.hidden = current.cases.length === 0;
    impactStart.hidden = current.cases.length === 0;
    impactStart.disabled = false;
    impact.hidden = true;
    impactVersion += 1;
    apply.disabled = publishing || current.state !== 'novel';
  };
  for (const control of [domain, range, relation, inverse]) {
    control.addEventListener('input', () => {
      librarySelect.value = '';
      redraw();
    });
  }
  librarySelect.addEventListener('change', () => {
    const selected = roundTrip.axioms[Number(librarySelect.value)];
    if (librarySelect.value === '' || selected === undefined) return;
    domain.value = selected.input.domainName;
    range.value = selected.input.rangeName;
    relation.value = selected.input.relationName;
    inverse.value = selected.input.inverseName;
    redraw();
    domain.focus({ preventScroll: true });
  });
  panel.addEventListener('vera:axiom-proposal', (event) => {
    const proposal = (event as CustomEvent<RelationAxiomInput>).detail;
    domain.value = proposal.domainName;
    range.value = proposal.rangeName;
    relation.value = proposal.relationName;
    inverse.value = proposal.inverseName;
    librarySelect.value = '';
    redraw();
    domain.focus({ preventScroll: true });
  });
  impactStart.addEventListener('click', () => {
    if (current === null || current.cases.length === 0) return;
    const requestVersion = impactVersion;
    impactStart.disabled = true;
    impact.hidden = false;
    impactNote.textContent = 'Analizando relaciones reales sin modificar el corpus…';
    impactSummary.replaceChildren();
    impactUses.replaceChildren();
    void api.relationAxiomImpact({
      name: relation.value,
      inverse: inverse.value,
      domain: domain.value,
      range: range.value,
    }).then((result: RelationAxiomImpact) => {
      if (requestVersion !== impactVersion) return;
      impactStart.disabled = false;
      impactNote.textContent = result.total === 0
        ? `No hay usos reales de esta relación en la secuencia ${result.observedSequence}.`
        : `Lectura de ${result.total} ${result.total === 1 ? 'uso real' : 'usos reales'} en la secuencia ${result.observedSequence}; no produce escrituras.`;
      impactSummary.replaceChildren(
        impactCard('conformes', result.counts.conforming, 'conforming'),
        impactCard('incompatibles', result.counts.incompatible, 'incompatible'),
        impactCard('sin destino resuelto', result.counts.unresolved, 'missing'),
      );
      impactUses.replaceChildren(...result.uses.map((one) => {
        const item = document.createElement('li');
        item.dataset['state'] = one.state;
        const link = document.createElement('a');
        link.href = `/p/${encodeURIComponent(one.fromTitle)}`;
        link.textContent = `${one.fromTitle} → ${one.toTitle}`;
        const says = document.createElement('span');
        says.textContent = one.says;
        item.append(link, says);
        return item;
      }));
      if (result.truncated) {
        const omitted = document.createElement('li');
        omitted.textContent = 'La lista muestra hasta 10 usos de cada estado; los conteos incluyen todos.';
        impactUses.append(omitted);
      }
    }).catch(() => {
      if (requestVersion !== impactVersion) return;
      impactStart.disabled = false;
      impactNote.textContent = 'No se pudo calcular el impacto real.';
    });
  });
  const setPublishing = (busy: boolean): void => {
    publishing = busy;
    panel.setAttribute('aria-busy', String(busy));
    progress.hidden = !busy;
    apply.textContent = busy ? 'Agregando relación…' : 'Agregar relación a la ontología';
    for (const control of [domain, range, relation, inverse, librarySelect]) control.disabled = busy;
    impactStart.disabled = busy;
    apply.disabled = busy || current?.state !== 'novel';
  };
  publication.addEventListener('submit', (event) => {
    event.preventDefault();
    if (publishing || current?.state !== 'novel') return;
    const plan = current;
    setPublishing(true);
    feedback.textContent = 'Publicando el lote atómico…';
    void api.submitCanonicalBatch(plan.changes.map((change) => ({ change }))).then((result) => {
      if (result.status === 'rejected') {
        feedback.textContent = `No se agregó: ${result.reason}`;
        setPublishing(false);
        return;
      }
      feedback.textContent = 'Relación agregada. Actualizando el gobierno…';
      relationId = `block:ontology-relation:${crypto.randomUUID()}`;
      window.setTimeout(() => window.location.reload(), 450);
    }).catch(() => {
      feedback.textContent = 'No se pudo agregar la relación.';
      setPublishing(false);
    });
  });

  redraw();
  panel.append(heading, sentence, feedback, preview, cases, impactStart, impact, publication, library);
  return panel;
}
