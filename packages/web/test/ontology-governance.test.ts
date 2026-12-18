import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import type { OntologyView } from '../src/api.ts';
import {
  governanceDiagram,
  governanceNodeSize,
  reflectOntologyChange,
} from '../src/ontology-governance-map.ts';
import {
  compatibleAxiomTargets,
  consequenceCases,
  derivePropertyAxioms,
  evaluateAxiomComprehension,
  planPropertyAxiom,
  suggestAxiomForms,
} from '../src/ontology-axioms.ts';
import {
  deriveRelationAxioms,
  planRelationAxiom,
} from '../src/ontology-relation-axioms.ts';

const ontology: OntologyView = {
  objects: [
    { block: 'person', name: 'Persona', labels: {}, labelKeys: {}, properties: ['nombre'], carrier: 'página', composition: null, stageProperty: null, capability: null, role: null, says: null },
    { block: 'unit', name: 'Unidad', labels: {}, labelKeys: {}, properties: ['nombre'], carrier: 'página', composition: null, stageProperty: null, capability: null, role: null, says: null },
  ],
  properties: [
    {
      block: 'name', name: 'nombre', labels: {}, labelKeys: {}, field: 'texto', input: null, range: [], many: false, role: null, global: false,
      subject: 'página', values: [], says: null, uses: 2,
    },
  ],
  relations: [
    {
      block: 'directs', name: 'dirige', labels: {}, labelKeys: {}, inverse: 'es dirigida por',
      domain: ['Persona'], range: ['Unidad'], symmetric: false, transitive: false,
      status: 'aprobada', function: 'descriptiva', scope: 'directo',
      inheritedThrough: null, verifiedBy: null, says: null, external: [],
    },
  ],
  names: {}, fields: ['texto'], undeclared: [],
};

const governing = readFileSync(new URL('../src/governing-table.ts', import.meta.url), 'utf8');
const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');
const table = readFileSync(new URL('../src/table.ts', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const map = readFileSync(new URL('../src/ontology-governance-map.ts', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const axioms = readFileSync(new URL('../src/ontology-axioms.ts', import.meta.url), 'utf8');
const relationAxioms = readFileSync(new URL('../src/ontology-relation-axioms.ts', import.meta.url), 'utf8');
const api = readFileSync(new URL('../src/api.ts', import.meta.url), 'utf8');

describe('gobierno ontológico facetado', () => {
  it('conserva las tres páginas rectoras como facetas operativas', () => {
    assert.match(governing, /type GoverningKind = 'objects' \| 'properties' \| 'relations'/);
    assert.match(governing, /api\.specialPages\(\)/);
    assert.match(governing, /callbacks\.onOpen|openFacet/);
    assert.match(governing, /`governing-facet facet-\$\{facet\.kind\} selected`/);
    assert.doesNotMatch(governing, /`governing-facet \$\{facet\.kind\}/);
    assert.match(styles, /governing-facet\.selected[\s\S]*?color-mix\(in srgb, var\(--ontology-kind\)/);
    assert.match(readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8'),
      /header\.after\(facets\)/);
  });

  it('añade Axiomas como notación derivada y no como cuarta página rectora', () => {
    assert.match(governing, /axiomTab\.textContent = 'Axiomas'/);
    assert.match(governing, /renderOntologyAxioms\(said\)/);
    assert.doesNotMatch(governing, /key: 'axioms'.*mode: 'rectora'/s);
    assert.match(axioms, /constructor de axioma/);
    assert.match(axioms, /Agregar a la ontología/);
    assert.match(styles, /ontology-axiom-pill\[data-status='novel'\]/);
  });

  it('nombra la vista sin fingir una cuarta página y antepone estructuras vacías', () => {
    assert.match(axioms, /Vista operativa/);
    assert.match(axioms, /<h2>Gobierno axiomático<\/h2>/);
    assert.match(axioms, /VERA%20%E2%80%94%20Gobierno%20Axiom%C3%A1tico/);
    assert.match(axioms, /Completa los huecos de la estructura/);
    assert.match(axioms, /Reglas vigentes y ejemplos/);
    assert.match(axioms, /panel\.append\(structureHeading, sentence,[\s\S]*publication, existing\)/);
    assert.match(axioms, /workbench\.append\(heading, assistant, actionsHeading, actions, panel, relationPanel\)/);
    assert.match(styles, /ontology-axiom-heading[\s\S]*clamp\(1\.35rem/);
  });

  it('separa las estructuras de propiedad y relación sin precargar instancias', () => {
    assert.match(axioms, /Formas axiomáticas/);
    assert.match(axioms, /Constituir un objeto con una propiedad/);
    assert.match(axioms, /Definir una relación/);
    assert.match(axioms, /Declarar tipo o subtipo/);
    assert.match(axioms, /Condicionar una propiedad/);
    assert.match(axioms, /subtypeAction\.disabled = true/);
    assert.match(axioms, /conditionAction\.disabled = true/);
    assert.match(relationAxioms, /Define una relación/);
    assert.match(relationAxioms, /objeto de origen/);
    assert.match(relationAxioms, /objeto de destino/);
    assert.match(relationAxioms, /nombre de la relación/);
    assert.match(relationAxioms, /lectura desde el destino/);
    assert.match(relationAxioms, /Relaciones vigentes y ejemplos/);
    assert.match(styles, /ontology-axiom-action-pane\[hidden\]/);
  });

  it('hace round-trip de relaciones simples y conserva límites explícitos', () => {
    const roundTrip = deriveRelationAxioms(ontology);
    assert.deepEqual(roundTrip.axioms.map((one) => one.says), [
      'Persona se relaciona con Unidad mediante dirige, cuya inversa es es dirigida por',
    ]);
    const existing = planRelationAxiom(ontology, roundTrip.axioms[0]!.input, 'relations-page', 'new-relation');
    assert.equal(existing.state, 'existing');
    assert.deepEqual(existing.changes, []);

    const novel = planRelationAxiom(ontology, {
      domainName: 'Unidad', rangeName: 'Persona',
      relationName: 'tiene integrante', inverseName: 'integra',
    }, 'relations-page', 'new-relation');
    assert.equal(novel.state, 'novel');
    assert.ok(novel.changes.some((one) => one.kind === 'create_block' && one.stableId === 'new-relation'));
    assert.ok(novel.changes.some((one) => one.kind === 'set_property' && one.propertyKey === 'dominio' && one.propertyValue === 'Unidad'));
    assert.ok(novel.changes.some((one) => one.kind === 'set_property' && one.propertyKey === 'rango' && one.propertyValue === 'Persona'));
    assert.ok(novel.changes.some((one) => one.kind === 'set_property' && one.propertyKey === 'inversa' && one.propertyValue === 'integra'));

    const conflict = planRelationAxiom(ontology, {
      domainName: 'Unidad', rangeName: 'Persona',
      relationName: 'dirige', inverseName: 'es dirigida por',
    }, 'relations-page', 'new-relation');
    assert.equal(conflict.state, 'conflicting');
    assert.deepEqual(conflict.changes, []);
  });

  it('propone formas desde texto sin convertir la sugerencia en publicación', () => {
    assert.deepEqual(suggestAxiomForms(ontology,
      'Persona tiene la propiedad nombre con un valor de tipo texto.'), [{
      kind: 'property', says: 'Constituir un objeto con una propiedad',
      why: 'La frase nombra propiedad, cardinalidad y tipo o rango.',
      input: { objectName: 'Persona', propertyName: 'nombre', many: false, target: { kind: 'field', value: 'texto' } },
    }]);
    assert.deepEqual(suggestAxiomForms(ontology,
      'Persona se relaciona con Unidad mediante dirige, cuya inversa es es dirigida por.'), [{
      kind: 'relation', says: 'Definir una relación',
      why: 'La frase nombra dominio, rango, relación e inversa.',
      input: { domainName: 'Persona', rangeName: 'Unidad', relationName: 'dirige', inverseName: 'es dirigida por' },
    }]);
    const ambiguous = suggestAxiomForms({
      ...ontology,
      objects: [...ontology.objects, {
        ...ontology.objects[0]!, block: 'band', name: 'Banda musical', properties: [],
      }],
    }, 'Una banda musical tiene integrantes que son personas');
    assert.deepEqual(ambiguous.map((one) => one.kind), ['property', 'relation']);
    assert.deepEqual(ambiguous[0]?.input, {
      objectName: 'Banda musical', propertyName: 'integrantes', many: true,
      target: { kind: 'object', value: 'Persona' },
    });
    assert.deepEqual(ambiguous[1]?.input, {
      domainName: 'Banda musical', rangeName: 'Persona', relationName: 'tiene integrante', inverseName: '',
    });
    assert.deepEqual(suggestAxiomForms(ontology, 'algo completamente ambiguo'), []);
    assert.match(axioms, /sólo propondrá estructuras para revisar; no compila ni publica/);
    assert.match(axioms, /La intención cabe en más de una forma/);
    assert.match(axioms, /api\.axiomDictation/);
    assert.match(api, /\/ontology\/axiom-dictation/);
  });

  it('publica como acción primaria con espera visible y sin doble envío', () => {
    assert.match(axioms, /publication\.addEventListener\('submit'/);
    assert.match(axioms, /event\.preventDefault\(\)/);
    assert.match(axioms, /if \(publishing \|\| current\?\.state !== 'novel'\) return/);
    assert.match(axioms, /publicationProgress\.hidden = !busy/);
    assert.match(axioms, /Agregando a la ontología…/);
    assert.match(axioms, /panel\.setAttribute\('aria-busy'/);
    assert.match(styles, /ontology-axiom-apply[\s\S]*background: var\(--accent\)/);
    assert.match(styles, /ontology-axiom-publication-progress/);
  });

  it('separa los casos hipotéticos del impacto de sólo lectura sobre páginas reales', () => {
    assert.match(api, /propertyAxiomImpact/);
    assert.match(api, /\/ontology\/axiom-impact/);
    assert.match(axioms, /Contrastar con páginas reales/);
    assert.match(axioms, /Impacto en el corpus/);
    assert.match(axioms, /Analizando las páginas reales sin modificar el corpus/);
    assert.match(axioms, /cumplen/);
    assert.match(axioms, /sin la propiedad/);
    assert.match(axioms, /incompatibles/);
    assert.match(axioms, /result\.observedSequence/);
    assert.match(styles, /ontology-axiom-impact-summary/);
  });

  it('vuelve de declaraciones canónicas al primer patrón sin escribir ni perder límites', () => {
    const roundTrip = derivePropertyAxioms(ontology);
    assert.deepEqual(roundTrip.axioms.map((one) => one.says), [
      'Persona tiene la propiedad nombre con un valor de tipo texto',
      'Unidad tiene la propiedad nombre con un valor de tipo texto',
    ]);
    for (const one of roundTrip.axioms) {
      const plan = planPropertyAxiom(ontology, one.input, {
        objects: 'objects-page', properties: 'properties-page',
      }, { object: 'new-object', property: 'new-property' });
      assert.equal(plan.state, 'existing');
      assert.deepEqual(plan.changes, []);
    }
    const withUnsupported: OntologyView = {
      ...ontology,
      objects: [{ ...ontology.objects[0]!, properties: ['relación abierta'] }],
      properties: [{
        ...ontology.properties[0]!, block: 'open-link', name: 'relación abierta',
        field: 'enlace', range: [],
      }],
    };
    assert.deepEqual(derivePropertyAxioms(withUnsupported).unsupported, [{
      objectName: 'Persona', propertyName: 'relación abierta',
      reason: 'el enlace todavía no declara un rango',
    }]);
    assert.match(axioms, /Cargar una frase vigente/);
    assert.match(axioms, /volver al compositor sin escribir/);
    assert.match(axioms, /expectativas no caben/);
  });

  it('trata un axioma existente como no-op visible', () => {
    const plan = planPropertyAxiom(ontology, {
      objectName: 'Persona', many: false, propertyName: 'nombre',
      target: { kind: 'field', value: 'texto' },
    }, { objects: 'objects-page', properties: 'properties-page' }, {
      object: 'new-object', property: 'new-property',
    });
    assert.equal(plan.state, 'existing');
    assert.equal(plan.changes.length, 0);
    assert.match(plan.reason ?? '', /ya pertenece/);
  });

  it('ofrece continuaciones naturales compatibles con la propiedad elegida', () => {
    assert.deepEqual(compatibleAxiomTargets(ontology, 'nombre'), {
      fields: ['texto'], objects: [],
    });
    const unknown = compatibleAxiomTargets(ontology, 'integrantes');
    assert.ok(unknown.fields.includes('fecha'));
    assert.deepEqual(unknown.objects, ['Persona', 'Unidad']);
    assert.match(axioms, /elige una continuación…/);
    assert.match(axioms, /una página de tipo/);
    assert.match(axioms, /tiene la propiedad/);
    assert.match(axioms, /nombre de la propiedad/);
    assert.match(axioms, /un valor/);
  });

  it('permite nombrar explícitamente una propiedad nueva', () => {
    const plan = planPropertyAxiom(ontology, {
      objectName: 'Persona', many: false, propertyName: 'fecha de término',
      target: { kind: 'field', value: 'fecha' },
    }, { objects: 'objects-page', properties: 'properties-page' }, {
      object: 'new-object', property: 'new-property',
    });
    assert.equal(plan.state, 'novel');
    assert.ok(plan.changes.some((one) => one.kind === 'create_block' &&
      one.stableId === 'new-property' && one.content === 'fecha de término'));
    assert.ok(plan.preview.includes('Crear propiedad «fecha de término».'));
  });

  it('compila un axioma nuevo como lote canónico de objeto y propiedad', () => {
    const plan = planPropertyAxiom(ontology, {
      objectName: 'Banda musical', many: true, propertyName: 'integrantes',
      target: { kind: 'object', value: 'Persona' },
    }, { objects: 'objects-page', properties: 'properties-page' }, {
      object: 'new-object', property: 'new-property',
    });
    assert.equal(plan.state, 'novel');
    assert.ok(plan.changes.some((one) => one.kind === 'create_block' && one.stableId === 'new-object'));
    assert.ok(plan.changes.some((one) => one.kind === 'create_block' && one.stableId === 'new-property'));
    assert.ok(plan.changes.some((one) => one.kind === 'set_property' && one.block === 'new-property' && one.propertyKey === 'rango' && one.propertyValue === 'Persona'));
    assert.ok(plan.changes.some((one) => one.kind === 'set_property' && one.block === 'new-object' && one.propertyKey === 'propiedades'));
    assert.deepEqual(plan.cases.map((one) => one.outcome), ['admitted', 'rejected']);
    assert.match(plan.cases[0]?.value ?? '', /\[Persona, Persona\]/);
    assert.match(plan.cases[1]?.repair ?? '', /declaradas como «Persona»/);
  });

  it('deriva ejemplos y contraejemplos del mismo tipo y cardinalidad del plan', () => {
    const examples = consequenceCases({
      objectName: 'Bitácora', many: false, propertyName: 'fecha',
      target: { kind: 'field', value: 'fecha' },
    });
    assert.equal(examples[0]?.value, 'Bitácora · fecha = 2026-12-05');
    assert.equal(examples[1]?.outcome, 'rejected');
    assert.match(examples[1]?.value ?? '', /mañana por la tarde/);
    assert.match(examples[1]?.says ?? '', /puede enlazar a la bitácora/);
    assert.match(examples[1]?.repair ?? '', /2026-12-05/);
    assert.doesNotMatch(examples[1]?.value ?? '', /página enlazada/);
    assert.match(axioms, /Casos hipotéticos/);
    assert.match(axioms, /todavía no son un análisis de páginas reales/);
    assert.match(axioms, /Cómo repararlo/);
  });

  it('declara cuando un tipo abierto no basta para inventar un rechazo', () => {
    const examples = consequenceCases({
      objectName: 'Persona', many: false, propertyName: 'nombre',
      target: { kind: 'field', value: 'texto' },
    });
    assert.equal(examples[1]?.outcome, 'undetermined');
    assert.match(examples[1]?.says ?? '', /no basta por sí solo/);
    assert.equal(examples[1]?.repair, null);
    assert.match(axioms, /No basta para decidir/);
  });

  it('evalúa comprensión desde el plan sin escribir ni fingir evidencia humana', () => {
    const plan = planPropertyAxiom(ontology, {
      objectName: 'Persona', many: false, propertyName: 'nombre',
      target: { kind: 'field', value: 'texto' },
    }, { objects: 'objects-page', properties: 'properties-page' }, {
      object: 'new-object', property: 'new-property',
    });
    assert.deepEqual(evaluateAxiomComprehension(plan, {
      admittedValue: 'Persona · nombre = «un ejemplo»',
      effect: 'existing', evidence: 'hypothetical',
    }), {
      score: 3, total: 3,
      checks: { admitted: true, effect: true, evidence: true },
    });
    assert.equal(evaluateAxiomComprehension(plan, {
      admittedValue: null, effect: 'novel', evidence: 'corpus',
    }).score, 0);
    assert.match(axioms, /Probar comprensión antes de publicar/);
    assert.match(axioms, /No guarda respuestas ni modifica VERA/);
    assert.match(axioms, /cases\.hidden = true/);
    assert.match(axioms, /los casos son hipotéticos; todavía no describen páginas reales/);
  });

  it('bloquea una frase que contradice la cardinalidad gobernada', () => {
    const plan = planPropertyAxiom(ontology, {
      objectName: 'Persona', many: true, propertyName: 'nombre',
      target: { kind: 'field', value: 'texto' },
    }, { objects: 'objects-page', properties: 'properties-page' }, {
      object: 'new-object', property: 'new-property',
    });
    assert.equal(plan.state, 'conflicting');
    assert.equal(plan.changes.length, 0);
    assert.equal(plan.cases.length, 0);
    assert.match(plan.reason ?? '', /cardinalidad/);
  });

  it('trata renombrar una propiedad como migración previsualizada y atómica', () => {
    assert.match(governing, /api\.propertyRenameImpact\(block, next\.trim\(\), 'es'\)/);
    assert.match(governing, /impact\.assignments\.pages \+ impact\.assignments\.blocks/);
    assert.match(governing, /api\.submitCanonicalBatch\([\s\S]*?impact\.ifRevisions/);
    assert.match(governing, /La prosa y la historia anterior permanecerán intactas/);
  });

  it('edita rótulos multilingües sin cambiar la identidad del bloque', () => {
    assert.match(governing, /function labelsSays/);
    assert.match(governing, /function labelsEdits/);
    assert.match(governing, /function labelsDisplayFromInput/);
    assert.match(governing, /shows: labelsSays\((?:object|property|relation)\.labels\)/);
    assert.match(governing, /edits: labelsEdits\((?:object|property|relation)\.labels\)/);
    assert.match(governing, /reflects: labelsDisplayFromInput/);
    assert.match(governing, /es: nombre; en: name/);
    assert.match(governing, /currentKeys\[language\] \?\? `rótulo \$\{language\}`/);
    assert.match(governing, /api\.submitCanonicalBatch\(changes\.map/);
    assert.match(governing, /\['Objeto', 'Rótulos', 'Propiedades'/);
    assert.match(governing, /'Relación', 'Rótulos', 'Inversa'/);
  });

  it('separa tipo de dato y control de entrada, y ordena sólo la vista', () => {
    assert.match(governing, /'texto autocomplete'.*'textarea'.*'color'.*'selector'/s);
    assert.match(governing, /put\(property\.block, 'entrada'\)/);
    assert.match(governing, /'Tipo de dato', 'Entrada', 'Cardinalidad', 'Rango'/);
    assert.match(governing, /currentField = next\.trim/);
    assert.match(governing, /Elige «enlace» como tipo de dato para declarar un rango/);
    assert.match(table, /sortable\?: boolean/);
    assert.match(table, /one\.localeCompare\(two, 'es'/);
    assert.match(styles, /governing-sort\[data-direction='ascending'\]/);
  });

  it('mantiene visible la cola de vocabulario real y permite adoptarla sin reescribir usos', () => {
    assert.match(governing, /En uso sin declarar/);
    assert.match(governing, /Declarar conserva todos sus usos tal como están/);
    assert.match(governing, /kind: 'create_block'/);
    assert.match(governing, /propertyKey: 'rótulo es'/);
    assert.match(governing, /api\.submitCanonicalBatch/);
    assert.match(governing, /label: 'si se ofrece en toda página'/);
  });

  it('proyecta objetos sin inventar relaciones', () => {
    const diagram = governanceDiagram(ontology, 'objects');
    assert.deepEqual(diagram.nodes.map((one) => one.title), ['Persona', 'Unidad']);
    assert.equal(diagram.edges.length, 0);
  });

  it('explica qué objetos usan cada propiedad', () => {
    const diagram = governanceDiagram(ontology, 'properties');
    assert.equal(diagram.nodes.length, 3);
    assert.deepEqual(
      diagram.edges.map((one) => [one.source, one.target, one.label]),
      [
        ['objects:Persona', 'properties:nombre', 'usa'],
        ['objects:Unidad', 'properties:nombre', 'usa'],
      ],
    );
  });

  it('representa una relación como entidad gobernable entre dominio y rango', () => {
    const diagram = governanceDiagram(ontology, 'relations');
    assert.ok(diagram.nodes.some((one) => one.id === 'relations:dirige' && one.block === 'directs'));
    assert.deepEqual(
      diagram.edges.map((one) => [one.source, one.target, one.label]),
      [
        ['objects:Persona', 'relations:dirige', 'dominio'],
        ['relations:dirige', 'objects:Unidad', 'rango'],
      ],
    );
  });

  it('reserva la tarjeta completa para nombres largos y edición visual', () => {
    const short = governanceNodeSize({
      id: 'short', block: 'short', kind: 'relations', title: 'dialoga con', details: ['aprobada'],
    });
    const long = governanceNodeSize({
      id: 'long', block: 'long', kind: 'relations',
      title: 'es una relación constitutiva extraordinariamente extensa',
      details: ['↔ tiene una formulación inversa también extensa', 'aprobada'],
    }, true);
    const phone = governanceNodeSize({
      id: 'phone', block: 'phone', kind: 'relations', title: 'dialoga con', details: ['aprobada'],
    }, true, 1.4);
    assert.ok(long.width >= short.width);
    assert.ok(long.width <= 248);
    assert.ok(long.height > short.height);
    assert.ok(phone.height > governanceNodeSize({
      id: 'desktop', block: 'desktop', kind: 'relations', title: 'dialoga con', details: ['aprobada'],
    }, true).height);
  });

  it('explica las aristas una vez y distingue el rango por forma de línea', () => {
    assert.match(map, /ontology-government-legend/);
    assert.doesNotMatch(map, /kindNames: Record<GoverningKind, string>/);
    assert.match(map, /heading\.dataset\['facet'\] = facet/);
    assert.match(map, /facet === 'objects' \? 'Objetos'/);
    assert.match(map, /path\.classList\.add\(`edge-\$\{source\.label\}`\)/);
    assert.doesNotMatch(map, /createElementNS\(svg\.namespaceURI, 'text'\)/);
    assert.match(styles, /path\.edge-rango[\s\S]*?stroke-dasharray/);
  });

  it('distingue objetos, propiedades y relaciones con nombre y color', () => {
    for (const kind of ['objects', 'properties', 'relations']) {
      assert.match(styles, new RegExp(`legend-kind\\.${kind},[\\s\\S]*?node\\.${kind}`));
      assert.match(styles, new RegExp(`governing-facet\\.facet-${kind}`));
    }
    assert.match(styles, /border-inline-start: \.28rem solid var\(--ontology-kind\)/);
    assert.match(styles, /color-mix\(in srgb, var\(--ontology-kind\) 7%/);
  });

  it('reemplaza sólo el mapa ordinario mientras las tablas conservan sus operaciones', () => {
    assert.match(main, /governingKind\(openView\?\.properties/);
    assert.match(main, /diagram\.renderOntologyGovernanceMap\([\s\S]*?container,[\s\S]*?ontology,[\s\S]*?governing/);
    assert.match(main, /api\.submit\(change, 'drawn'\)/);
    assert.match(main, /vera:ontology-local-change/);
    assert.match(governing, /vera:ontology-focus/);
    for (const change of ['edit_block', 'set_property', 'remove_property']) {
      assert.match(governing, new RegExp(change));
    }
  });

  it('refleja una edición local en tabla y mapa sin reconstruir la página', () => {
    const local = structuredClone(ontology);
    assert.equal(reflectOntologyChange(local, {
      kind: 'set_property', block: 'person', propertyKey: 'propiedades', propertyValue: 'nombre, equipo',
    }), true);
    assert.deepEqual(local.objects[0]?.properties, ['nombre', 'equipo']);
    assert.equal(reflectOntologyChange(local, {
      kind: 'set_property', block: 'person', propertyKey: 'forma', propertyValue: 'composición',
    }), true);
    assert.deepEqual(local.objects[0]?.composition, { ordered: false, members: [] });
    assert.match(table, /cell\.focus\(\{ preventScroll: true \}\)/);
    assert.match(table, /current = \[\.\.\.next\][\s\S]*?draw\(\)[\s\S]*?focusCurrent/);
    assert.doesNotMatch(
      outliner.slice(outliner.indexOf('void renderGoverning('), outliner.indexOf('const renderProcess')),
      /callbacks\.onReload/,
    );
  });

  it('pone el mapa a la izquierda y mantiene completa la ruta no visual', () => {
    assert.match(styles, /ontology-government-open\[data-layout='split'\][\s\S]*?'graph divider text'/);
    assert.match(map, /card\.tabIndex = 0/);
    assert.match(map, /event\.key !== 'Enter' && event\.key !== ' '/);
    assert.match(map, /setAttribute\('aria-label'/);
    assert.match(styles, /prefers-reduced-motion: reduce/);
    assert.match(styles, /ontology-government-node[\s\S]*?box-sizing: border-box/);
    assert.match(styles, /ontology-government-node[\s\S]*?grid-template-columns: minmax\(0, 1fr\)/);
    assert.match(styles, /ontology-government-node strong,[\s\S]*?white-space: normal/);
    assert.match(map, /'elk\.direction': 'DOWN'/);
    assert.match(map, /'elk\.aspectRatio': '0\.68'/);
    assert.match(styles, /ontology-government-node[\s\S]*?padding: \.4rem \.5rem/);
  });

  it('traslada a la tabla el foco de una relación recién declarada', () => {
    assert.match(outliner, /made\.declaring\.has\(focus\.block\)/);
    assert.match(outliner, /td\.governing-col-2\[tabindex="0"\]/);
    assert.match(outliner, /governing-row-revealed/);
  });

  it('deja quebrar los rótulos en tipografía de interfaz', () => {
    assert.match(styles, /governing-properties td\.governing-labels[\s\S]*?font-family: var\(--font-ui\)/);
    assert.match(styles, /governing-properties td\.governing-labels[\s\S]*?white-space: normal/);
    assert.doesNotMatch(styles, /governing-cols-4 td\.governing-col-1/);
  });

  it('conserva el espejo en móvil como alternancia explícita y reversible', () => {
    assert.match(governing, /Declaración/);
    assert.match(governing, /detail: \{ layout: 'graph_only' \}/);
    assert.match(map, /detail: \{ layout: 'text_only' \}/);
    assert.match(main, /vera:ontology-layout/);
    assert.match(main, /setLayout\(layout\)/);
    assert.match(styles, /\.ontology-mobile-switch[\s\S]*?grid-template-columns: 1fr 1fr/);
  });
});
