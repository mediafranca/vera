import { FIELD_KINDS } from '@vera/core';
import { api, type Change, type OntologyView } from './api.ts';
import { renderOntologyRelationAxioms } from './ontology-relation-axioms.ts';

export type AxiomTokenStatus = 'existing' | 'novel' | 'conflicting' | 'incomplete';

export interface PropertyAxiomInput {
  objectName: string;
  many: boolean;
  propertyName: string;
  target: { kind: 'field' | 'object'; value: string } | null;
}

export interface AxiomPages {
  objects: string;
  properties: string;
}

export interface AxiomIds {
  object: string;
  property: string;
}

export interface PropertyAxiomPlan {
  state: AxiomTokenStatus;
  tokenStates: AxiomTokenStatus[];
  preview: string[];
  changes: Change[];
  cases: AxiomConsequenceCase[];
  reason: string | null;
}

export interface AxiomConsequenceCase {
  outcome: 'admitted' | 'rejected' | 'undetermined';
  value: string;
  says: string;
  repair: string | null;
}

export interface AxiomComprehensionAnswers {
  admittedValue: string | null;
  effect: 'existing' | 'novel' | null;
  evidence: 'hypothetical' | 'corpus' | null;
}

export interface AxiomComprehensionResult {
  score: number;
  total: 3;
  checks: {
    admitted: boolean;
    effect: boolean;
    evidence: boolean;
  };
}

export interface DerivedPropertyAxiom {
  key: string;
  says: string;
  input: PropertyAxiomInput;
}

export interface UnsupportedPropertyAxiom {
  objectName: string;
  propertyName: string;
  reason: string;
}

export interface PropertyAxiomRoundTrip {
  axioms: DerivedPropertyAxiom[];
  unsupported: UnsupportedPropertyAxiom[];
}

const same = (left: string, right: string): boolean =>
  left.trim().localeCompare(right.trim(), 'es', { sensitivity: 'base' }) === 0;

const propertyNamed = (ontology: OntologyView, name: string): OntologyView['properties'][number] | undefined =>
  ontology.properties.find((one) => same(one.name, name) || Object.values(one.labels).some((label) => same(label, name)));

export function derivePropertyAxioms(ontology: OntologyView): PropertyAxiomRoundTrip {
  const axioms: DerivedPropertyAxiom[] = [];
  const unsupported: UnsupportedPropertyAxiom[] = [];
  const seen = new Set<string>();
  for (const object of ontology.objects) {
    for (const propertyName of object.properties) {
      const property = propertyNamed(ontology, propertyName);
      const reject = (reason: string): void => {
        unsupported.push({ objectName: object.name, propertyName, reason });
      };
      if (property === undefined) {
        reject('la propiedad todavía no tiene declaración canónica');
        continue;
      }
      if (property.field === null) {
        reject('la propiedad todavía no declara su tipo de dato');
        continue;
      }
      let target: PropertyAxiomInput['target'];
      if (property.field === 'enlace') {
        if (property.range.length === 0) {
          reject('el enlace todavía no declara un rango');
          continue;
        }
        if (property.range.length > 1) {
          reject('el enlace declara varios rangos y este patrón admite uno');
          continue;
        }
        const range = property.range[0]!;
        if (!ontology.objects.some((one) => same(one.name, range))) {
          reject(`el rango «${range}» todavía no es un objeto declarado`);
          continue;
        }
        target = { kind: 'object', value: range };
      } else {
        target = { kind: 'field', value: property.field };
      }
      const key = `${object.block}\u0000${property.block}\u0000${target.kind}\u0000${target.value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const input: PropertyAxiomInput = {
        objectName: object.name,
        propertyName: property.name,
        many: property.many,
        target,
      };
      axioms.push({
        key,
        input,
        says: `${object.name} tiene la propiedad ${property.name} con ${property.many ? 'varios valores' : 'un valor'} de tipo ${target.value}`,
      });
    }
  }
  return { axioms, unsupported };
}

const fieldExample = (field: string): string => ({
  texto: '«un ejemplo»',
  número: '42',
  fecha: '2026-12-05',
  url: 'https://ejemplo.org',
  'sí/no': 'sí',
  'una de': '«una opción permitida»',
  'posición geográfica': '-33.0, -71.6',
  participante: 'participant:ejemplo',
}[field] ?? `un valor de tipo ${field}`);

const fieldRejection = (field: string): { value: string; says: string; repair: string } | null => ({
  número: { value: '«cuarenta y dos»', says: 'No es un número canónico.', repair: 'Usa un número como 42.' },
  fecha: {
    value: '«mañana por la tarde»',
    says: 'No es una fecha canónica. Una fecha válida sí puede enlazar a la bitácora de ese día.',
    repair: 'Usa una fecha AAAA, AAAA-MM o AAAA-MM-DD, como 2026-12-05.',
  },
  url: { value: '«ejemplo.org»', says: 'No es una URL http o https.', repair: 'Usa una URL como https://ejemplo.org.' },
  'sí/no': { value: '«quizás»', says: 'No es una respuesta sí o no.', repair: 'Usa «sí» o «no».' },
  'posición geográfica': { value: '«Valparaíso»', says: 'No expresa latitud y longitud.', repair: 'Usa coordenadas como geo:-33,-71.6.' },
  participante: { value: '«Herbert»', says: 'No es una identidad de participante.', repair: 'Usa una identidad participant:…' },
}[field] ?? null);

export function consequenceCases(input: PropertyAxiomInput): AxiomConsequenceCase[] {
  const objectName = input.objectName.trim();
  const propertyName = input.propertyName.trim();
  const target = input.target?.value.trim() ?? '';
  if (objectName === '' || propertyName === '' || input.target === null || target === '') return [];
  const list = (value: string): string => input.many ? `[${value}, ${value}]` : value;
  if (input.target.kind === 'object') {
    return [
      {
        outcome: 'admitted',
        value: `${objectName} · ${propertyName} = ${list(target)}`,
        says: `El valor referencia ${input.many ? 'páginas' : 'una página'} de tipo «${target}».`,
        repair: null,
      },
      {
        outcome: 'rejected',
        value: `${objectName} · ${propertyName} = «texto libre»`,
        says: `La propiedad espera ${input.many ? 'páginas' : 'una página'} de tipo «${target}», no texto.`,
        repair: `Reemplaza el valor por ${input.many ? 'páginas declaradas' : 'una página declarada'} como «${target}».`,
      },
    ];
  }
  const rejection = fieldRejection(target);
  return [
    {
      outcome: 'admitted',
      value: `${objectName} · ${propertyName} = ${list(fieldExample(target))}`,
      says: `El valor tiene el tipo «${target}» y la cardinalidad esperada.`,
      repair: null,
    },
    rejection === null
      ? {
          outcome: 'undetermined',
          value: `${objectName} · ${propertyName}: falta otra restricción`,
          says: `El tipo abierto «${target}» no basta por sí solo para derivar un valor rechazado.`,
          repair: null,
        }
      : {
          outcome: 'rejected',
          value: `${objectName} · ${propertyName} = ${list(rejection.value)}`,
          says: rejection.says,
          repair: rejection.repair,
        },
  ];
}

export function evaluateAxiomComprehension(
  plan: PropertyAxiomPlan,
  answers: AxiomComprehensionAnswers,
): AxiomComprehensionResult {
  const admitted = plan.cases.find((one) => one.outcome === 'admitted');
  const checks = {
    admitted: admitted !== undefined && answers.admittedValue === admitted.value,
    effect: answers.effect === plan.state,
    evidence: answers.evidence === 'hypothetical',
  };
  return {
    score: Object.values(checks).filter(Boolean).length,
    total: 3,
    checks,
  };
}

export function compatibleAxiomTargets(
  ontology: OntologyView,
  propertyName: string,
): { fields: string[]; objects: string[] } {
  const declared = propertyNamed(ontology, propertyName);
  const fields = declared?.field !== null && declared?.field !== undefined
    ? (declared.field === 'enlace' ? [] : [declared.field])
    : FIELD_KINDS.filter((field) => field !== 'enlace');
  const objects = declared?.field !== null && declared?.field !== undefined && declared.field !== 'enlace'
    ? []
    : declared?.field === 'enlace' && declared.range.length > 0
      ? ontology.objects
        .filter((object) => declared.range.some((range) => same(range, object.name)))
        .map((object) => object.name)
      : ontology.objects.map((object) => object.name);
  return { fields: [...fields], objects };
}

export function planPropertyAxiom(
  ontology: OntologyView,
  input: PropertyAxiomInput,
  pages: AxiomPages | null,
  ids: AxiomIds,
): PropertyAxiomPlan {
  const objectName = input.objectName.trim();
  const propertyName = input.propertyName.trim();
  const target = input.target?.value.trim() ?? '';
  if (objectName === '' || propertyName === '' || input.target === null || target === '') {
    return {
      state: 'incomplete', tokenStates: ['incomplete', 'existing', 'incomplete', 'existing', 'existing', 'existing', 'incomplete'],
      preview: [], changes: [], cases: [], reason: 'Completa el objeto, la propiedad y su tipo.',
    };
  }
  if (pages === null) {
    return {
      state: 'conflicting', tokenStates: ['conflicting', 'existing', 'conflicting', 'existing', 'conflicting', 'existing', 'conflicting'],
      preview: [], changes: [], cases: [], reason: 'VERA no encontró las páginas rectoras de Objetos y Propiedades.',
    };
  }

  const object = ontology.objects.find((one) => same(one.name, objectName));
  const property = propertyNamed(ontology, propertyName);
  const expectedField = input.target.kind === 'object' ? 'enlace' : target;
  if (input.target.kind === 'object' && !ontology.objects.some((one) => same(one.name, target))) {
    return {
      state: 'conflicting', tokenStates: [object === undefined ? 'novel' : 'existing', 'existing', 'conflicting', 'existing', 'conflicting', 'existing', 'conflicting'],
      preview: [], changes: [], cases: [], reason: `El rango «${target}» todavía no es un objeto declarado.`,
    };
  }
  if (property !== undefined) {
    if (property.field !== null && property.field !== expectedField) {
      return {
        state: 'conflicting', tokenStates: [object === undefined ? 'novel' : 'existing', 'existing', 'conflicting', 'existing', 'conflicting', 'existing', 'conflicting'],
        preview: [], changes: [], cases: [],
        reason: `«${property.name}» ya es ${property.field}; esta frase la usaría como ${expectedField}.`,
      };
    }
    if (property.many !== input.many) {
      return {
        state: 'conflicting', tokenStates: [object === undefined ? 'novel' : 'existing', 'existing', 'conflicting', 'existing', 'conflicting', 'existing', 'conflicting'],
        preview: [], changes: [], cases: [],
        reason: `«${property.name}» ya tiene cardinalidad ${property.many ? 'varias' : 'una'}.`,
      };
    }
    if (input.target.kind === 'object' && property.range.length > 0 && !property.range.some((one) => same(one, target))) {
      return {
        state: 'conflicting', tokenStates: [object === undefined ? 'novel' : 'existing', 'existing', 'conflicting', 'existing', 'conflicting', 'existing', 'conflicting'],
        preview: [], changes: [], cases: [], reason: `«${property.name}» ya referencia ${property.range.join(', ')}.`,
      };
    }
  }

  const objectBlock = object?.block ?? ids.object;
  const propertyBlock = property?.block ?? ids.property;
  const changes: Change[] = [];
  const preview: string[] = [];
  if (object === undefined) {
    changes.push({ kind: 'create_block', stableId: objectBlock, page: pages.objects, parent: null, position: ontology.objects.length + 10_000, content: objectName });
    preview.push(`Crear objeto «${objectName}».`);
  }
  if (property === undefined) {
    changes.push({ kind: 'create_block', stableId: propertyBlock, page: pages.properties, parent: null, position: ontology.properties.length + 10_000, content: propertyName });
    preview.push(`Crear propiedad «${propertyName}».`);
  }
  if (property === undefined || property.field === null) {
    changes.push({ kind: 'set_property', block: propertyBlock, propertyKey: 'campo', propertyValue: expectedField });
    preview.push(`Definir «${propertyName}» como ${expectedField}.`);
  }
  if (property === undefined && input.many) {
    changes.push({ kind: 'set_property', block: propertyBlock, propertyKey: 'varios', propertyValue: 'sí' });
    preview.push(`Permitir varios valores en «${propertyName}».`);
  }
  if (input.target.kind === 'object' && (property === undefined || property.range.length === 0)) {
    changes.push({ kind: 'set_property', block: propertyBlock, propertyKey: 'rango', propertyValue: target });
    preview.push(`Restringir «${propertyName}» a «${target}».`);
  }
  const objectProperties = object?.properties ?? [];
  if (!objectProperties.some((one) => same(one, propertyName))) {
    changes.push({
      kind: 'set_property', block: objectBlock, propertyKey: 'propiedades',
      propertyValue: [...objectProperties, propertyName].join(', '),
    });
    preview.push(`Añadir «${propertyName}» a «${objectName}».`);
  }

  const state: AxiomTokenStatus = changes.length === 0 ? 'existing' : 'novel';
  return {
    state,
    tokenStates: [object === undefined ? 'novel' : 'existing', 'existing', property === undefined ? 'novel' : 'existing', 'existing', 'existing', 'existing', state],
    preview,
    changes,
    cases: consequenceCases(input),
    reason: changes.length === 0 ? 'Este axioma ya pertenece a la ontología.' : null,
  };
}

const pill = (className: string): HTMLSpanElement => {
  const element = document.createElement('span');
  element.className = `ontology-axiom-pill ${className}`;
  return element;
};

export async function renderOntologyAxioms(ontology: OntologyView): Promise<HTMLElement> {
  const panel = document.createElement('section');
  panel.className = 'ontology-axiom-action-pane';
  const heading = document.createElement('header');
  heading.className = 'ontology-axiom-heading';
  heading.innerHTML = '<p class="ontology-axiom-kicker">Vista operativa</p><h2>Gobierno axiomático</h2>' +
    '<p>Compone reglas desde las páginas rectoras de Objetos, Propiedades y Relaciones. ' +
    '<a href="/p/VERA%20%E2%80%94%20Gobierno%20Axiom%C3%A1tico">Lee sus principios y alcance</a>.</p>';
  const structureHeading = document.createElement('div');
  structureHeading.className = 'ontology-axiom-structure-heading';
  structureHeading.innerHTML = '<h3>Define un objeto y una propiedad</h3>' +
    '<p>Completa los huecos de la estructura. La regla parte vacía; los ejemplos y las reglas vigentes aparecen después.</p>';
  const roundTrip = derivePropertyAxioms(ontology);
  const existing = document.createElement('details');
  existing.className = 'ontology-axiom-existing';
  const existingSummary = document.createElement('summary');
  existingSummary.textContent = 'Reglas vigentes y ejemplos';
  const existingLabel = document.createElement('label');
  existingLabel.textContent = 'Cargar una frase vigente';
  const existingSelect = document.createElement('select');
  existingSelect.setAttribute('aria-label', 'frase axiomática vigente');
  existingSelect.append(new Option('Elige una frase…', ''));
  roundTrip.axioms.forEach((one, index) => existingSelect.append(new Option(one.says, String(index))));
  existingSelect.disabled = roundTrip.axioms.length === 0;
  existingLabel.append(existingSelect);
  const existingNote = document.createElement('p');
  existingNote.textContent = `${roundTrip.axioms.length} ${roundTrip.axioms.length === 1 ? 'frase vigente puede' : 'frases vigentes pueden'} volver al compositor sin escribir.`;
  existing.append(existingSummary, existingLabel, existingNote);
  if (roundTrip.unsupported.length > 0) {
    const limits = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = `${roundTrip.unsupported.length} ${roundTrip.unsupported.length === 1 ? 'expectativa no cabe' : 'expectativas no caben'} en este primer patrón`;
    const list = document.createElement('ul');
    list.append(...roundTrip.unsupported.map((one) => {
      const item = document.createElement('li');
      item.textContent = `${one.objectName} · ${one.propertyName}: ${one.reason}.`;
      return item;
    }));
    limits.append(summary, list);
    existing.append(limits);
  }
  const sentence = document.createElement('div');
  sentence.className = 'ontology-axiom-sentence';
  sentence.setAttribute('aria-label', 'constructor de axioma');

  const objectPill = pill('subject');
  const objectInput = document.createElement('input');
  objectInput.placeholder = 'Objeto';
  objectInput.setAttribute('list', 'ontology-axiom-objects');
  objectInput.setAttribute('aria-label', 'objeto del axioma');
  objectPill.append(objectInput);

  const has = pill('connector');
  has.textContent = 'tiene la propiedad';

  const propertyPill = pill('predicate');
  const propertyInput = document.createElement('input');
  propertyInput.placeholder = 'nombre de la propiedad';
  propertyInput.setAttribute('list', 'ontology-axiom-properties');
  propertyInput.setAttribute('aria-label', 'nombre de la propiedad del axioma');
  propertyPill.append(propertyInput);

  const withValues = pill('connector');
  withValues.textContent = 'con';
  const quantityPill = pill('quantity');
  const quantity = document.createElement('select');
  quantity.setAttribute('aria-label', 'cardinalidad');
  quantity.append(new Option('un valor', 'one'), new Option('varios valores', 'many'));
  quantityPill.append(quantity);

  const typePill = pill('connector');
  typePill.textContent = 'de tipo';
  const targetPill = pill('target');
  const target = document.createElement('select');
  target.setAttribute('aria-label', 'tipo o rango de la propiedad');
  targetPill.append(target);

  const fillTargets = (): void => {
    const selected = target.value;
    const admitted = compatibleAxiomTargets(ontology, propertyInput.value);
    target.replaceChildren(new Option('elige una continuación…', ''));
    const scalar = document.createElement('optgroup');
    scalar.label = 'un valor como';
    for (const field of admitted.fields) scalar.append(new Option(field, `field:${field}`));
    if (scalar.childElementCount > 0) target.append(scalar);

    const referenced = document.createElement('optgroup');
    referenced.label = 'una página de tipo';
    for (const object of admitted.objects) referenced.append(new Option(object, `object:${object}`));
    if (referenced.childElementCount > 0) target.append(referenced);
    if ([...target.options].some((option) => option.value === selected)) target.value = selected;
  };
  fillTargets();

  const objectList = document.createElement('datalist');
  objectList.id = 'ontology-axiom-objects';
  for (const object of ontology.objects) objectList.append(new Option(object.name));
  const propertyList = document.createElement('datalist');
  propertyList.id = 'ontology-axiom-properties';
  for (const property of ontology.properties) propertyList.append(new Option(property.name));
  sentence.append(objectPill, has, propertyPill, withValues, quantityPill, typePill, targetPill, objectList, propertyList);

  const feedback = document.createElement('div');
  feedback.className = 'ontology-axiom-feedback';
  feedback.setAttribute('aria-live', 'polite');
  const preview = document.createElement('ul');
  const cases = document.createElement('section');
  cases.className = 'ontology-axiom-cases';
  cases.hidden = true;
  const casesHeading = document.createElement('h3');
  casesHeading.textContent = 'Casos hipotéticos';
  const casesNote = document.createElement('p');
  casesNote.textContent = 'Sirven para anticipar la regla; todavía no son un análisis de páginas reales del corpus.';
  const casesList = document.createElement('div');
  cases.append(casesHeading, casesNote, casesList);
  const impactStart = document.createElement('button');
  impactStart.type = 'button';
  impactStart.className = 'ontology-axiom-impact-start';
  impactStart.textContent = 'Contrastar con páginas reales';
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
  const impactPages = document.createElement('ul');
  impactPages.className = 'ontology-axiom-impact-pages';
  impact.append(impactHeading, impactNote, impactSummary, impactPages);
  const trialStart = document.createElement('button');
  trialStart.type = 'button';
  trialStart.className = 'ontology-axiom-trial-start';
  trialStart.textContent = 'Probar comprensión antes de publicar';
  trialStart.hidden = true;
  const trial = document.createElement('form');
  trial.className = 'ontology-axiom-trial';
  trial.hidden = true;
  const trialHeading = document.createElement('h3');
  trialHeading.textContent = 'Prueba local de comprensión';
  const trialNote = document.createElement('p');
  trialNote.textContent = 'No guarda respuestas ni modifica VERA. Para una prueba válida, inicia aquí antes de leer los casos.';
  const admittedQuestion = document.createElement('fieldset');
  const admittedLegend = document.createElement('legend');
  admittedLegend.textContent = '¿Cuál de estos valores cumpliría el axioma?';
  admittedQuestion.append(admittedLegend);
  const effectQuestion = document.createElement('fieldset');
  effectQuestion.innerHTML = '<legend>¿La frase ya existe o ampliaría la ontología?</legend>';
  const evidenceQuestion = document.createElement('fieldset');
  evidenceQuestion.innerHTML = '<legend>¿Los casos describen páginas reales del corpus?</legend>';
  const option = (name: string, value: string, label: string): HTMLLabelElement => {
    const wrapper = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = name;
    radio.value = value;
    wrapper.append(radio, document.createTextNode(label));
    return wrapper;
  };
  effectQuestion.append(
    option('axiom-trial-effect', 'existing', 'Ya pertenece a la ontología'),
    option('axiom-trial-effect', 'novel', 'Ampliaría la ontología'),
  );
  evidenceQuestion.append(
    option('axiom-trial-evidence', 'hypothetical', 'No; son casos hipotéticos'),
    option('axiom-trial-evidence', 'corpus', 'Sí; provienen de páginas reales'),
  );
  const trialCheck = document.createElement('button');
  trialCheck.type = 'submit';
  trialCheck.textContent = 'Comprobar';
  const trialResult = document.createElement('div');
  trialResult.className = 'ontology-axiom-trial-result';
  trialResult.setAttribute('aria-live', 'polite');
  trial.append(trialHeading, trialNote, admittedQuestion, effectQuestion, evidenceQuestion, trialCheck, trialResult);
  const publication = document.createElement('form');
  publication.className = 'ontology-axiom-publication';
  const apply = document.createElement('button');
  apply.type = 'submit';
  apply.className = 'ontology-axiom-apply';
  apply.textContent = 'Agregar a la ontología';
  apply.disabled = true;
  const publicationProgress = document.createElement('progress');
  publicationProgress.className = 'ontology-axiom-publication-progress';
  publicationProgress.setAttribute('aria-label', 'Publicando el axioma');
  publicationProgress.hidden = true;
  publication.append(apply, publicationProgress);

  const special = await api.specialPages().catch(() => [] as { id: string; kind: string }[]);
  const objectPage = special.find((page) => page.kind === 'objects')?.id;
  const propertyPage = special.find((page) => page.kind === 'properties')?.id;
  const pages = objectPage !== undefined && propertyPage !== undefined
    ? { objects: objectPage, properties: propertyPage }
    : null;
  let current: PropertyAxiomPlan | null = null;
  let trialPlan: PropertyAxiomPlan | null = null;
  let publishing = false;
  let impactVersion = 0;
  let ids: AxiomIds = {
    object: `block:ontology-object:${crypto.randomUUID()}`,
    property: `block:ontology-property:${crypto.randomUUID()}`,
  };
  const controls = [objectPill, has, propertyPill, withValues, quantityPill, typePill, targetPill];
  const redraw = (): void => {
    const encoded = target.value;
    const colon = encoded.indexOf(':');
    const parsedTarget = colon < 0 ? null : {
      kind: encoded.slice(0, colon) as 'field' | 'object',
      value: encoded.slice(colon + 1),
    };
    current = planPropertyAxiom(ontology, {
      objectName: objectInput.value,
      many: quantity.value === 'many',
      propertyName: propertyInput.value,
      target: parsedTarget,
    }, pages, ids);
    controls.forEach((control, index) => {
      control.dataset['status'] = current?.tokenStates[index] ?? 'incomplete';
    });
    preview.replaceChildren(...current.preview.map((line) => {
      const item = document.createElement('li');
      item.textContent = line;
      return item;
    }));
    casesList.replaceChildren(...current.cases.map((one) => {
      const article = document.createElement('article');
      article.dataset['outcome'] = one.outcome;
      const title = document.createElement('strong');
      title.textContent = one.outcome === 'admitted'
        ? 'Admitiría'
        : one.outcome === 'rejected'
          ? 'Rechazaría'
          : 'No basta para decidir';
      const value = document.createElement('code');
      value.textContent = one.value;
      const explanation = document.createElement('p');
      explanation.textContent = one.says;
      article.append(title, value, explanation);
      if (one.repair !== null) {
        const repair = document.createElement('p');
        repair.className = 'ontology-axiom-repair';
        repair.textContent = `Cómo repararlo: ${one.repair}`;
        article.append(repair);
      }
      return article;
    }));
    cases.hidden = current.cases.length === 0;
    trialStart.hidden = current.cases.length === 0;
    impactStart.hidden = current.cases.length === 0;
    impactStart.disabled = false;
    impact.hidden = true;
    impactNote.textContent = '';
    impactSummary.replaceChildren();
    impactPages.replaceChildren();
    impactVersion += 1;
    if (!trial.hidden && trialPlan !== current) {
      trial.hidden = true;
      trialPlan = null;
      trialResult.replaceChildren();
    }
    feedback.textContent = current.reason ?? (current.state === 'novel' ? 'Este axioma ampliará la ontología:' : '');
    apply.disabled = publishing || current.state !== 'novel';
  };
  for (const control of [objectInput, quantity, target]) control.addEventListener('input', () => {
    existingSelect.value = '';
    redraw();
  });
  propertyInput.addEventListener('input', () => {
    existingSelect.value = '';
    fillTargets();
    redraw();
  });
  existingSelect.addEventListener('change', () => {
    if (existingSelect.value === '') return;
    const selected = roundTrip.axioms[Number(existingSelect.value)];
    if (selected === undefined || selected.input.target === null) return;
    objectInput.value = selected.input.objectName;
    propertyInput.value = selected.input.propertyName;
    quantity.value = selected.input.many ? 'many' : 'one';
    fillTargets();
    target.value = `${selected.input.target.kind}:${selected.input.target.value}`;
    redraw();
    objectInput.focus({ preventScroll: true });
  });
  trialStart.addEventListener('click', () => {
    if (current === null || current.cases.length === 0) return;
    trialPlan = current;
    trial.hidden = false;
    cases.hidden = true;
    impact.hidden = true;
    trialResult.replaceChildren();
    admittedQuestion.replaceChildren(admittedLegend);
    const shuffled = [...current.cases].sort((left, right) => left.value.localeCompare(right.value, 'es'));
    for (const one of shuffled) admittedQuestion.append(option('axiom-trial-admitted', one.value, one.value));
    for (const radio of trial.querySelectorAll<HTMLInputElement>('input[type="radio"]')) radio.checked = false;
    trial.querySelector<HTMLInputElement>('input')?.focus();
  });
  trial.addEventListener('submit', (event) => {
    event.preventDefault();
    if (trialPlan === null) return;
    const selected = (name: string): string | null =>
      trial.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value ?? null;
    const result = evaluateAxiomComprehension(trialPlan, {
      admittedValue: selected('axiom-trial-admitted'),
      effect: selected('axiom-trial-effect') as AxiomComprehensionAnswers['effect'],
      evidence: selected('axiom-trial-evidence') as AxiomComprehensionAnswers['evidence'],
    });
    const summary = document.createElement('strong');
    summary.textContent = `${result.score} de ${result.total} respuestas correctas.`;
    const detail = document.createElement('p');
    detail.textContent = result.score === result.total
      ? 'La lectura anticipa correctamente el efecto de este axioma.'
      : 'Revisa el caso admitido, el estado de la frase y la diferencia entre ejemplo e impacto real.';
    const findings = document.createElement('ul');
    const finding = (correct: boolean, text: string): HTMLLIElement => {
      const item = document.createElement('li');
      item.dataset['correct'] = String(correct);
      item.textContent = `${correct ? 'Correcto' : 'Revisar'}: ${text}`;
      return item;
    };
    findings.append(
      finding(result.checks.admitted, 'cuál valor cumple el tipo, rango y cardinalidad.'),
      finding(result.checks.effect, trialPlan.state === 'novel'
        ? 'la frase ampliaría la ontología.'
        : 'la frase ya pertenece a la ontología.'),
      finding(result.checks.evidence, 'los casos son hipotéticos; todavía no describen páginas reales.'),
    );
    trialResult.replaceChildren(summary, detail, findings);
    cases.hidden = false;
  });
  impactStart.addEventListener('click', () => {
    if (current === null || current.cases.length === 0) return;
    const encoded = target.value;
    const colon = encoded.indexOf(':');
    if (colon < 0) return;
    const requestVersion = impactVersion;
    impactStart.disabled = true;
    impact.hidden = false;
    impactNote.textContent = 'Analizando las páginas reales sin modificar el corpus…';
    impactSummary.replaceChildren();
    impactPages.replaceChildren();
    void api.propertyAxiomImpact({
      object: objectInput.value,
      property: propertyInput.value,
      many: quantity.value === 'many',
      targetKind: encoded.slice(0, colon) as 'field' | 'object',
      target: encoded.slice(colon + 1),
    }).then((result) => {
      if (requestVersion !== impactVersion) return;
      impactStart.disabled = false;
      impactNote.textContent = result.total === 0
        ? `No hay páginas reales de tipo «${objectInput.value.trim()}» en la secuencia ${result.observedSequence}.`
        : `Lectura de ${result.total} ${result.total === 1 ? 'página real' : 'páginas reales'} en la secuencia ${result.observedSequence}; no produce escrituras.`;
      const count = (label: string, value: number, state: string): HTMLElement => {
        const card = document.createElement('article');
        card.dataset['state'] = state;
        const number = document.createElement('strong');
        number.textContent = String(value);
        const says = document.createElement('span');
        says.textContent = label;
        card.append(number, says);
        return card;
      };
      impactSummary.replaceChildren(
        count('cumplen', result.counts.conforming, 'conforming'),
        count('sin la propiedad', result.counts.missing, 'missing'),
        count('incompatibles', result.counts.incompatible, 'incompatible'),
      );
      impactPages.replaceChildren(...result.pages.map((one) => {
        const item = document.createElement('li');
        item.dataset['state'] = one.state;
        const link = document.createElement('a');
        link.href = `/p/${encodeURIComponent(one.title)}`;
        link.textContent = one.title;
        const says = document.createElement('span');
        says.textContent = one.says;
        item.append(link, says);
        return item;
      }));
      if (result.truncated) {
        const omitted = document.createElement('li');
        omitted.textContent = 'La lista muestra hasta 10 páginas de cada estado; los conteos incluyen todas.';
        impactPages.append(omitted);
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
    publicationProgress.hidden = !busy;
    apply.textContent = busy ? 'Agregando a la ontología…' : 'Agregar a la ontología';
    for (const control of [objectInput, propertyInput, quantity, target]) control.disabled = busy;
    trialStart.disabled = busy;
    impactStart.disabled = busy;
    trialCheck.disabled = busy;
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
      feedback.textContent = 'Axioma agregado. Actualizando el gobierno…';
      ids = {
        object: `block:ontology-object:${crypto.randomUUID()}`,
        property: `block:ontology-property:${crypto.randomUUID()}`,
      };
      window.setTimeout(() => window.location.reload(), 450);
    }).catch(() => {
      feedback.textContent = 'No se pudo agregar el axioma.';
      setPublishing(false);
    });
  });
  redraw();
  panel.append(structureHeading, sentence, feedback, preview, trialStart, trial, cases, impactStart, impact, publication, existing);

  const relationPanel = await renderOntologyRelationAxioms(ontology);
  const actionsHeading = document.createElement('div');
  actionsHeading.className = 'ontology-axiom-form-heading';
  actionsHeading.innerHTML = '<h3>Formas axiomáticas</h3><p>Elige qué clase de regla quieres establecer. Cada forma abre una estructura vacía y explica sus consecuencias.</p>';
  const actions = document.createElement('nav');
  actions.className = 'ontology-axiom-actions';
  actions.setAttribute('aria-label', 'formas axiomáticas');
  const describeAction = (button: HTMLButtonElement, title: string, description: string): void => {
    const strong = document.createElement('strong');
    strong.textContent = title;
    const span = document.createElement('span');
    span.textContent = description;
    button.append(strong, span);
  };
  const propertyAction = document.createElement('button');
  propertyAction.type = 'button';
  describeAction(propertyAction, 'Constituir un objeto con una propiedad', 'Nombra la propiedad y fija cardinalidad y tipo o rango.');
  propertyAction.className = 'selected';
  propertyAction.setAttribute('aria-pressed', 'true');
  const relationAction = document.createElement('button');
  relationAction.type = 'button';
  describeAction(relationAction, 'Definir una relación', 'Fija dominio, rango, nombre y lectura inversa.');
  relationAction.setAttribute('aria-pressed', 'false');
  const subtypeAction = document.createElement('button');
  subtypeAction.type = 'button';
  describeAction(subtypeAction, 'Declarar tipo o subtipo', 'Expresa que una clase especializa a otra.');
  subtypeAction.disabled = true;
  subtypeAction.title = 'Requiere un patrón canónico propio antes de aceptar datos.';
  const conditionAction = document.createElement('button');
  conditionAction.type = 'button';
  describeAction(conditionAction, 'Condicionar una propiedad', 'Restringe cardinalidad, valores o una dependencia contextual.');
  conditionAction.disabled = true;
  conditionAction.title = 'Requiere un patrón canónico propio antes de aceptar datos.';
  const show = (which: 'property' | 'relation'): void => {
    const propertySelected = which === 'property';
    panel.hidden = !propertySelected;
    relationPanel.hidden = propertySelected;
    propertyAction.classList.toggle('selected', propertySelected);
    relationAction.classList.toggle('selected', !propertySelected);
    propertyAction.setAttribute('aria-pressed', String(propertySelected));
    relationAction.setAttribute('aria-pressed', String(!propertySelected));
    (propertySelected ? panel : relationPanel).querySelector<HTMLElement>('input, select')?.focus({ preventScroll: true });
  };
  propertyAction.addEventListener('click', () => show('property'));
  relationAction.addEventListener('click', () => show('relation'));
  actions.append(propertyAction, relationAction, subtypeAction, conditionAction);

  const workbench = document.createElement('section');
  workbench.className = 'ontology-axioms';
  workbench.append(heading, actionsHeading, actions, panel, relationPanel);
  return workbench;
}
