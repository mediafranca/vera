import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  canonicalGeographicPosition,
  fieldKindOf,
  geographicPosition,
  missingFor,
  propertyDeclarationForKey,
  readObjectDeclarations,
  readPropertyDeclarations,
  readFieldValue,
  readRelationDeclarations,
} from '../src/ontology.ts';
import { namesFromRoles } from '../src/property-names.ts';
import { namesFromRelationRoles } from '../src/relations.ts';

let at = 0;
const block = (content: string, properties: Record<string, string> = {}) => ({
  block: `block:${(at += 1)}`,
  content,
  properties: Object.entries(properties).map(([key, value]) => ({ key, value })),
});

describe('readRelationDeclarations', () => {
  it('separa el tipo de arista de sus restricciones orientativas', () => {
    const [said] = readRelationDeclarations([
      block('contradice', {
        inversa: 'es contradicha por',
        dominio: 'Afirmación, Publicación',
        rango: 'Afirmación',
        simétrica: 'no',
        transitiva: 'no',
        estado: 'aprobada',
        papel: 'opposition',
        definición: 'presenta razones incompatibles con el destino',
        'equivalente externo': 'http://example.org/contradicts',
      }),
    ]);
    assert.equal(said?.name, 'contradice');
    assert.equal(said?.inverse, 'es contradicha por');
    assert.deepEqual(said?.domain, ['Afirmación', 'Publicación']);
    assert.deepEqual(said?.range, ['Afirmación']);
    assert.equal(said?.symmetric, false);
    assert.equal(said?.transitive, false);
    assert.equal(said?.status, 'aprobada');
    assert.equal(said?.role, 'opposition');
    assert.deepEqual(said?.external, ['http://example.org/contradicts']);
  });

  it('permite declarar un tipo sin fingir restricciones todavía desconocidas', () => {
    const [said] = readRelationDeclarations([block('dialoga con', { simétrica: 'sí' })]);
    assert.equal(said?.inverse, 'dialoga con');
    assert.deepEqual(said?.domain, []);
    assert.deepEqual(said?.range, []);
    assert.equal(said?.symmetric, true);
    assert.equal(said?.transitive, null);
  });

  it('declara una norma heredable sin confundirla con transitividad universal', () => {
    const [said] = readRelationDeclarations([
      block('rige', {
        'rótulo es': 'rige',
        'label en': 'governs',
        función: 'normativa',
        alcance: 'heredado',
        'hereda por': 'forma parte de',
        'verifica con': 'satisface',
      }),
    ]);
    assert.deepEqual(said?.labels, { es: 'rige', en: 'governs' });
    assert.equal(said?.function, 'normativa');
    assert.equal(said?.scope, 'heredado');
    assert.equal(said?.inheritedThrough, 'forma parte de');
    assert.equal(said?.verifiedBy, 'satisface');
    assert.equal(said?.transitive, null);
  });
});

describe('namesFromRelationRoles', () => {
  it('lets the corpus name the membership relation', () => {
    assert.equal(
      namesFromRelationRoles([{ name: 'pertenece a', role: 'membership' }]).membership,
      'pertenece a',
    );
  });
});

describe('readPropertyDeclarations', () => {
  it('lee una propiedad con su clase de campo', () => {
    const [said] = readPropertyDeclarations([
      block('concepto', { campo: 'enlace', entrada: 'texto autocomplete', varios: 'sí', rango: 'Concepto', papel: 'topic', qué: 'de qué trata' }),
    ]);
    assert.equal(said?.name, 'concepto');
    assert.equal(said?.field, 'enlace');
    assert.equal(said?.input, 'texto autocomplete');
    assert.equal(said?.many, true);
    assert.deepEqual(said?.range, ['Concepto']);
    assert.equal(said?.role, 'topic');
    assert.equal(said?.says, 'de qué trata');
  });

  it('admite varios tipos de destino sin inventar una segunda identidad', () => {
    const [said] = readPropertyDeclarations([
      block('autor', { campo: 'enlace', rango: 'Persona, Organización', varios: 'sí' }),
    ]);
    assert.deepEqual(said?.range, ['Persona', 'Organización']);
  });

  it('conserva una identidad y reúne sus rótulos por idioma', () => {
    const [said] = readPropertyDeclarations([
      block('autor', { 'rótulo es': 'autor', 'label en': 'author', campo: 'enlace' }),
    ]);
    assert.equal(said?.block.startsWith('block:'), true);
    assert.deepEqual(said?.labels, { es: 'autor', en: 'author' });
    assert.deepEqual(said?.labelKeys, { es: 'rótulo es', en: 'label en' });
    assert.equal(said?.global, false);
  });

  it('declara una pregunta global para todas las plantillas', () => {
    const [said] = readPropertyDeclarations([
      block('idioma', { global: 'sí', 'rótulo es': 'idioma', 'label en': 'language' }),
    ]);
    assert.equal(said?.global, true);
  });

  it('resuelve un rótulo lingüístico a la misma identidad estable', () => {
    const declarations = readPropertyDeclarations([
      block('autor', { 'rótulo es': 'autor', 'label en': 'author' }),
    ]);
    assert.equal(propertyDeclarationForKey(declarations, 'author')?.name, 'autor');
    assert.equal(propertyDeclarationForKey(declarations, 'AUTOR')?.name, 'autor');
    assert.equal(propertyDeclarationForKey(declarations, 'authors'), undefined);
  });

  it('nadie está obligado a decir de qué clase es', () => {
    const [said] = readPropertyDeclarations([block('encaje', { qué: 'lo que sea' })]);
    assert.equal(said?.field, null);
    assert.equal(said?.many, false);
  });

  it('el marcado no hace otra propiedad', () => {
    // Quien escribe una lista de propiedades tiende a marcarlas, y `**autor**`
    // no es una propiedad distinta de `autor`.
    assert.equal(readPropertyDeclarations([block('**autor**', { campo: 'enlace' })])[0]?.name, 'autor');
    assert.equal(readPropertyDeclarations([block('`doi`', { campo: 'texto' })])[0]?.name, 'doi');
  });

  it('lo que va detrás de un guion largo es explicación, no nombre', () => {
    const [said] = readPropertyDeclarations([block('fecha — la de la cosa', { campo: 'fecha' })]);
    assert.equal(said?.name, 'fecha');
  });

  it('los valores conocidos de una lista corta', () => {
    const [said] = readPropertyDeclarations([
      block('sentido', { campo: 'una de', valores: 'directo, mutua' }),
    ]);
    assert.deepEqual(said?.values, ['directo', 'mutua']);
  });

  it('una clase de campo escrita de otra manera se reconoce igual', () => {
    assert.equal(fieldKindOf('date'), 'fecha');
    assert.equal(fieldKindOf('  Enlace '), 'enlace');
    assert.equal(fieldKindOf('booleano'), 'sí/no');
    assert.equal(fieldKindOf('participant'), 'participante');
    assert.equal(fieldKindOf('color'), null);
  });
});

describe('readFieldValue', () => {
  it('comparte formas canónicas para fecha, número, booleano y URL', () => {
    assert.deepEqual(readFieldValue('fecha', '2026-02-29'), {
      state: 'invalid', canonical: null, reason: 'se esperaba una fecha AAAA, AAAA-MM o AAAA-MM-DD',
    });
    assert.equal(readFieldValue('fecha', '2026-11-15').canonical, '2026-11-15');
    assert.equal(readFieldValue('fecha', '2024').canonical, '2024');
    assert.equal(readFieldValue('fecha', '2024-06').canonical, '2024-06');
    assert.equal(readFieldValue('número', '01.500').canonical, '1.5');
    assert.equal(readFieldValue('sí/no', 'true').canonical, 'sí');
    assert.equal(readFieldValue('url', 'https://example.org/a').canonical, 'https://example.org/a');
  });

  it('distingue una opción nueva de un valor estructuralmente inválido', () => {
    assert.equal(readFieldValue('una de', 'en revisión', ['borrador', 'publicado']).state, 'unlisted');
    assert.equal(readFieldValue('número', 'doce').state, 'invalid');
    assert.equal(readFieldValue('participante', 'participant:herbert').state, 'valid');
    assert.equal(readFieldValue('participante', 'Herbert').state, 'invalid');
  });

  it('lee y escribe una posición portable sin depender del mapa', () => {
    assert.deepEqual(geographicPosition('geo:-33.0472,-71.6127'), {
      latitude: -33.0472,
      longitude: -71.6127,
    });
    assert.equal(canonicalGeographicPosition(-33.04720001, -71.61270001), 'geo:-33.0472,-71.6127');
    assert.equal(readFieldValue('posición geográfica', '91,0').state, 'invalid');
    assert.equal(fieldKindOf('coordenadas'), 'posición geográfica');
  });
});

describe('readObjectDeclarations', () => {
  it('lee una clase de cosa con lo que la constituye', () => {
    const [said] = readObjectDeclarations([
      block('Persona', { propiedades: 'org, cargo, email', qué: 'alguien' }),
    ]);
    assert.equal(said?.name, 'Persona');
    assert.deepEqual(said?.properties, ['org', 'cargo', 'email']);
    assert.equal(said?.carrier, 'página');
    assert.equal(said?.composition, null);
    assert.equal(said?.says, 'alguien');
  });

  it('lee una plantilla compuesta sin convertir su nombre en lógica del programa', () => {
    const [said] = readObjectDeclarations([
      block('Ensayo', {
        soporte: 'página', forma: 'composición', ordenada: 'sí',
        miembros: 'Idea, Evidencia', etapa: 'avance', capacidad: 'evaluar',
      }),
    ]);
    assert.equal(said?.carrier, 'página');
    assert.deepEqual(said?.composition, { ordered: true, members: ['Idea', 'Evidencia'] });
    assert.equal(said?.stageProperty, 'avance');
    assert.equal(said?.capability, 'evaluar');
  });

  it('una clase puede no constituirse de nada', () => {
    // Un día no lleva propiedades declaradas y sigue siendo una clase de cosa.
    const [said] = readObjectDeclarations([block('Bitácora', { qué: 'un día' })]);
    assert.deepEqual(said?.properties, []);
  });

  it('una clase puede cumplir un papel del código', () => {
    // `day` no nombra una propiedad: nombra la clase con que nace un día, que es
    // un valor de `tipo`. Leerlo aquí es lo que evita tener que escribirlo en la
    // página de propiedades como si fuera una clave.
    const [said] = readObjectDeclarations([block('Bitácora', { papel: 'day', qué: 'un día' })]);
    assert.equal(said?.role, 'day');
  });

  it('el papel de una clase nombra el valor, como el de una propiedad nombra la clave', () => {
    const names = namesFromRoles([
      ...readPropertyDeclarations([block('tipo', { papel: 'kind' })]),
      ...readObjectDeclarations([block('Jornada', { papel: 'day' })]),
    ]);
    assert.equal(names.kind, 'tipo');
    assert.equal(names.day, 'Jornada');
  });
});

describe('missingFor', () => {
  const persona = {
    block: 'block:persona',
    name: 'Persona',
    labels: {},
    labelKeys: {},
    properties: ['org', 'cargo', 'email'],
    carrier: 'página' as const,
    composition: null,
    stageProperty: null,
    capability: null,
    role: null,
    says: null,
  };

  it('dice qué falta, sin importar mayúsculas', () => {
    assert.deepEqual(missingFor(persona, ['Org', 'email']), ['cargo']);
  });

  it('lo que sobra no sobra', () => {
    // Casi nada de lo que uno escribe nace completo, y una propiedad de más no
    // es un error: es alguien que sabía algo que la ontología todavía no.
    assert.deepEqual(missingFor(persona, ['org', 'cargo', 'email', 'vibra']), []);
  });

  it('de una clase que nadie declaró no falta nada', () => {
    assert.deepEqual(missingFor(undefined, ['lo que sea']), []);
  });
});

describe('namesFromRoles', () => {
  it('cada propiedad dice su papel pegada a sí misma', () => {
    const names = namesFromRoles([
      { name: 'momo', role: 'kind' },
      { name: 'tema', role: 'topic' },
    ]);
    assert.equal(names.kind, 'momo');
    assert.equal(names.topic, 'tema');
  });

  it('lo que no se declara lo cubre lo que Vera trae', () => {
    // @invariant DefaultsLiveInTheCode.
    const names = namesFromRoles([{ name: 'momo', role: 'kind' }]);
    assert.equal(names.explains, 'explica');
  });

  it('un papel que el código no conoce se ignora en silencio', () => {
    // La página es de quien la escribe y puede tener dentro cosas que Vera
    // todavía no sepa leer.
    const names = namesFromRoles([{ name: 'lo que sea', role: 'vibra' }]);
    assert.equal(names.kind, 'tipo');
  });
});
