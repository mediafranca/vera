import { FIELD_KINDS } from '@vera/core';
import { api, type Change, type OntologyView } from './api.ts';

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
  outcome: 'admitted' | 'rejected';
  value: string;
  says: string;
  repair: string | null;
}

const same = (left: string, right: string): boolean =>
  left.trim().localeCompare(right.trim(), 'es', { sensitivity: 'base' }) === 0;

const fieldExample = (field: string): string => ({
  texto: '«un ejemplo»',
  número: '42',
  fecha: '2026-12-05',
  url: 'https://ejemplo.org',
  'sí/no': 'sí',
  'una de': '«una opción permitida»',
  'posición geográfica': '-33.0, -71.6',
  participante: 'una persona participante',
}[field] ?? `un valor de tipo ${field}`);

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
        repair: `Reemplaza el valor por ${input.many ? 'páginas' : 'una página'} declarada como «${target}».`,
      },
    ];
  }
  return [
    {
      outcome: 'admitted',
      value: `${objectName} · ${propertyName} = ${list(fieldExample(target))}`,
      says: `El valor tiene el tipo «${target}» y la cardinalidad esperada.`,
      repair: null,
    },
    {
      outcome: 'rejected',
      value: `${objectName} · ${propertyName} = una página enlazada`,
      says: `La propiedad espera ${input.many ? 'valores' : 'un valor'} de tipo «${target}», no una página.`,
      repair: `Usa ${input.many ? 'valores' : 'un valor'} como ${fieldExample(target)}.`,
    },
  ];
}

export function compatibleAxiomTargets(
  ontology: OntologyView,
  propertyName: string,
): { fields: string[]; objects: string[] } {
  const declared = ontology.properties.find((one) => same(one.name, propertyName));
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
      state: 'incomplete', tokenStates: ['incomplete', 'existing', 'incomplete', 'incomplete', 'existing', 'incomplete'],
      preview: [], changes: [], cases: [], reason: 'Completa el objeto, la propiedad y su tipo.',
    };
  }
  if (pages === null) {
    return {
      state: 'conflicting', tokenStates: ['conflicting', 'existing', 'conflicting', 'conflicting', 'existing', 'conflicting'],
      preview: [], changes: [], cases: [], reason: 'VERA no encontró las páginas rectoras de Objetos y Propiedades.',
    };
  }

  const object = ontology.objects.find((one) => same(one.name, objectName));
  const property = ontology.properties.find((one) => same(one.name, propertyName));
  const expectedField = input.target.kind === 'object' ? 'enlace' : target;
  if (input.target.kind === 'object' && !ontology.objects.some((one) => same(one.name, target))) {
    return {
      state: 'conflicting', tokenStates: [object === undefined ? 'novel' : 'existing', 'existing', 'conflicting', 'conflicting', 'existing', 'conflicting'],
      preview: [], changes: [], cases: [], reason: `El rango «${target}» todavía no es un objeto declarado.`,
    };
  }
  if (property !== undefined) {
    if (property.field !== null && property.field !== expectedField) {
      return {
        state: 'conflicting', tokenStates: [object === undefined ? 'novel' : 'existing', 'existing', 'conflicting', 'conflicting', 'existing', 'conflicting'],
        preview: [], changes: [], cases: [],
        reason: `«${property.name}» ya es ${property.field}; esta frase la usaría como ${expectedField}.`,
      };
    }
    if (property.many !== input.many) {
      return {
        state: 'conflicting', tokenStates: [object === undefined ? 'novel' : 'existing', 'existing', 'conflicting', 'conflicting', 'existing', 'conflicting'],
        preview: [], changes: [], cases: [],
        reason: `«${property.name}» ya tiene cardinalidad ${property.many ? 'varias' : 'una'}.`,
      };
    }
    if (input.target.kind === 'object' && property.range.length > 0 && !property.range.some((one) => same(one, target))) {
      return {
        state: 'conflicting', tokenStates: [object === undefined ? 'novel' : 'existing', 'existing', 'conflicting', 'conflicting', 'existing', 'conflicting'],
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
    tokenStates: [object === undefined ? 'novel' : 'existing', 'existing', 'existing', property === undefined ? 'novel' : 'existing', 'existing', state],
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
  panel.className = 'ontology-axioms';
  const heading = document.createElement('header');
  heading.innerHTML = '<h2>Axiomas</h2><p>Construye una afirmación gobernada. Las piezas neutras ya existen; las positivas ampliarían la ontología.</p>';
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
  has.textContent = 'tiene';
  const quantityPill = pill('quantity');
  const quantity = document.createElement('select');
  quantity.setAttribute('aria-label', 'cardinalidad');
  quantity.append(new Option('una', 'one'), new Option('varias', 'many'));
  quantityPill.append(quantity);

  const propertyPill = pill('predicate');
  const propertyInput = document.createElement('input');
  propertyInput.placeholder = 'propiedad';
  propertyInput.setAttribute('list', 'ontology-axiom-properties');
  propertyInput.setAttribute('aria-label', 'propiedad del axioma');
  propertyPill.append(propertyInput);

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
  sentence.append(objectPill, has, quantityPill, propertyPill, typePill, targetPill, objectList, propertyList);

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
  const apply = document.createElement('button');
  apply.type = 'button';
  apply.textContent = 'Agregar a la ontología';
  apply.disabled = true;

  const special = await api.specialPages().catch(() => [] as { id: string; kind: string }[]);
  const objectPage = special.find((page) => page.kind === 'objects')?.id;
  const propertyPage = special.find((page) => page.kind === 'properties')?.id;
  const pages = objectPage !== undefined && propertyPage !== undefined
    ? { objects: objectPage, properties: propertyPage }
    : null;
  let current: PropertyAxiomPlan | null = null;
  let ids: AxiomIds = {
    object: `block:ontology-object:${crypto.randomUUID()}`,
    property: `block:ontology-property:${crypto.randomUUID()}`,
  };
  const controls = [objectPill, has, quantityPill, propertyPill, typePill, targetPill];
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
      title.textContent = one.outcome === 'admitted' ? 'Admitiría' : 'Rechazaría';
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
    feedback.textContent = current.reason ?? (current.state === 'novel' ? 'Este axioma ampliará la ontología:' : '');
    apply.disabled = current.state !== 'novel';
  };
  for (const control of [objectInput, quantity, target]) control.addEventListener('input', redraw);
  propertyInput.addEventListener('input', () => {
    fillTargets();
    redraw();
  });
  apply.addEventListener('click', () => {
    if (current?.state !== 'novel') return;
    apply.disabled = true;
    void api.submitCanonicalBatch(current.changes.map((change) => ({ change }))).then((result) => {
      if (result.status === 'rejected') {
        feedback.textContent = `No se agregó: ${result.reason}`;
        apply.disabled = false;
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
      apply.disabled = false;
    });
  });
  redraw();
  panel.append(heading, sentence, feedback, preview, cases, apply);
  return panel;
}
