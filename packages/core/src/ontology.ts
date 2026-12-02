// Las dos páginas que dicen de qué está hecho este corpus.
//
// Hasta ahora había una sola, «Ontología», con todo dentro: los tipos, algunas
// propiedades sueltas, el vocabulario de relaciones y las reglas de gobierno. Se
// parte en dos porque son dos preguntas distintas y se responden en momentos
// distintos:
//
//   - Las propiedades: cuáles hay y qué clase de campo es cada una. Un `fecha`
//     no se rellena como un `doi`, y un `concepto` que nombra otra página no se
//     lee como un texto suelto. Sin decirlo en alguna parte, cada propiedad es
//     una caja de texto y quien escribe tiene que acordarse de todo.
//
//   - Los objetos: qué clases de cosa reconoce el corpus y qué propiedades
//     constituyen a cada una. Es lo que permite que una página nueva diga qué le
//     falta en vez de esperar a que alguien se acuerde.
//
// Las dos se escriben con las herramientas de siempre: un bloque por cosa, con
// sus propiedades colgando. Que la ontología de las propiedades esté escrita con
// propiedades no es un juego: es lo que hace que se edite, se busque, se enlace y
// se versione como todo lo demás, en vez de ser un formato aparte que sólo
// entiende el programa.
//
//     # Propiedades
//     - concepto
//       campo:: enlace
//       varios:: sí
//       papel:: topic
//
//     # Objetos
//     - Referencia
//       propiedades:: autor, fecha, publicación, editorial, doi, isbn, url
//
// @invariant DefaultsLiveInTheCode: lo que digan estas páginas es lo que rige, y
// lo que no digan lo cubre lo que Vera trae.
//
// Ver specs/controlled-ontology.allium.

/**
 * Las clases de campo que Vera sabe nombrar.
 *
 * Cortas a propósito. Una lista larga de tipos —«correo», «teléfono», «color»—
 * es una lista de validaciones que alguien va a tener que escribir y mantener, y
 * lo que hace falta aquí es distinguir lo que se comporta distinto: un enlace
 * lleva a alguna parte, una fecha ordena y tiene su día, y lo demás es texto.
 */
export const FIELD_KINDS = [
  'texto',
  'número',
  'fecha',
  'enlace',
  'participante',
  'url',
  'sí/no',
  'una de',
  'posición geográfica',
] as const;

export type FieldKind = (typeof FIELD_KINDS)[number];

/** Cómo se escribe una clase de campo, con las variantes que alguien usaría. */
const FIELD_ALIASES: Record<string, FieldKind> = {
  texto: 'texto',
  text: 'texto',
  número: 'número',
  numero: 'número',
  number: 'número',
  fecha: 'fecha',
  date: 'fecha',
  día: 'fecha',
  enlace: 'enlace',
  link: 'enlace',
  página: 'enlace',
  participante: 'participante',
  participant: 'participante',
  'identidad participante': 'participante',
  url: 'url',
  enlace_externo: 'url',
  'enlace externo': 'url',
  'sí/no': 'sí/no',
  'si/no': 'sí/no',
  booleano: 'sí/no',
  boolean: 'sí/no',
  'una de': 'una de',
  'uno de': 'una de',
  enum: 'una de',
  'posición geográfica': 'posición geográfica',
  'posicion geografica': 'posición geográfica',
  coordenadas: 'posición geográfica',
  geoposición: 'posición geográfica',
  geoposicion: 'posición geográfica',
  geolocation: 'posición geográfica',
  geopoint: 'posición geográfica',
};

export function fieldKindOf(said: string): FieldKind | null {
  return FIELD_ALIASES[said.trim().toLowerCase()] ?? null;
}

export type FieldValueState = 'empty' | 'valid' | 'invalid' | 'unlisted';

export interface FieldValueReading {
  state: FieldValueState;
  /** Forma portable recomendada. Nunca se escribe por el mero hecho de leer. */
  canonical: string | null;
  reason: string | null;
  coordinates?: { latitude: number; longitude: number };
}

const folded = (said: string): string =>
  said.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

const canonicalNumber = (said: string): string | null => {
  const trimmed = said.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? String(value) : null;
};

const canonicalDate = (said: string): string | null => {
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(said.trim());
  if (match === null) return null;
  const yearSaid = match[1] ?? '';
  if (match[2] === undefined) return yearSaid;
  const year = Number(yearSaid);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  if (match[3] === undefined) return `${yearSaid}-${match[2]}`;
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? `${yearSaid}-${match[2]}-${match[3]}`
    : null;
};

const canonicalUrl = (said: string): string | null => {
  try {
    const url = new URL(said.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
};

export function geographicPosition(said: string): { latitude: number; longitude: number } | null {
  const match = /^(?:geo:)?\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*,\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))$/i.exec(said.trim());
  if (match === null) return null;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

export function canonicalGeographicPosition(latitude: number, longitude: number): string | null {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  const concise = (value: number): string => String(Number(value.toFixed(7)));
  return `geo:${concise(latitude)},${concise(longitude)}`;
}

/**
 * Una sola lectura de los valores gobernados, compartida por servidor y cliente.
 * Leer propone una forma canónica y un diagnóstico; nunca migra lo ya escrito.
 */
export function readFieldValue(
  field: FieldKind | null,
  said: string,
  options: readonly string[] = [],
): FieldValueReading {
  const trimmed = said.trim();
  if (trimmed === '') return { state: 'empty', canonical: '', reason: null };
  if (field === null || field === 'texto' || field === 'enlace') {
    return { state: 'valid', canonical: trimmed, reason: null };
  }
  if (field === 'participante') {
    return /^participant:[^\s,]+$/.test(trimmed)
      ? { state: 'valid', canonical: trimmed, reason: null }
      : { state: 'invalid', canonical: null, reason: 'se esperaba una identidad participant:…' };
  }
  if (field === 'número') {
    const canonical = canonicalNumber(trimmed);
    return canonical === null
      ? { state: 'invalid', canonical: null, reason: 'se esperaba un número' }
      : { state: 'valid', canonical, reason: null };
  }
  if (field === 'fecha') {
    const canonical = canonicalDate(trimmed);
    return canonical === null
      ? { state: 'invalid', canonical: null, reason: 'se esperaba una fecha AAAA, AAAA-MM o AAAA-MM-DD' }
      : { state: 'valid', canonical, reason: null };
  }
  if (field === 'url') {
    const canonical = canonicalUrl(trimmed);
    return canonical === null
      ? { state: 'invalid', canonical: null, reason: 'se esperaba una URL http o https' }
      : { state: 'valid', canonical, reason: null };
  }
  if (field === 'sí/no') {
    const key = folded(trimmed);
    const canonical = ['si', 'yes', 'true', '1'].includes(key)
      ? 'sí'
      : ['no', 'false', '0'].includes(key)
        ? 'no'
        : null;
    return canonical === null
      ? { state: 'invalid', canonical: null, reason: 'se esperaba sí o no' }
      : { state: 'valid', canonical, reason: null };
  }
  if (field === 'una de') {
    const known = options.find((one) => folded(one) === folded(trimmed));
    return known === undefined && options.length > 0
      ? { state: 'unlisted', canonical: trimmed, reason: 'el valor todavía no está entre las opciones declaradas' }
      : { state: 'valid', canonical: known ?? trimmed, reason: null };
  }
  const coordinates = geographicPosition(trimmed);
  const canonical = coordinates === null
    ? null
    : canonicalGeographicPosition(coordinates.latitude, coordinates.longitude);
  return canonical === null || coordinates === null
    ? { state: 'invalid', canonical: null, reason: 'se esperaba geo:latitud,longitud' }
    : { state: 'valid', canonical, reason: null, coordinates };
}

/**
 * De qué cuelga una propiedad.
 *
 * En el almacén una asignación nombra una página o un bloque, nunca las dos —lo
 * dice la restricción de la tabla—, así que esto no es una convención sino la
 * forma que el dato ya tiene. Que no estuviera dicho en ninguna parte es lo que
 * hacía ilegible la página de propiedades: `término` y `cargo` se leían como
 * cosas del mismo orden, y una cuelga de un bloque para explicar una relación
 * entre dos páginas mientras la otra dice qué hace una persona en su trabajo.
 *
 * Lo declara el corpus con `sujeto::`. Cuando no lo dice, se deduce del papel
 * —las tres de la relación explicada cuelgan de un bloque, y las demás de una
 * página— y en último término se supone página, que es donde vive casi todo lo
 * que alguien escribe. @invariant DefaultsLiveInTheCode.
 */
export type PropertySubject = 'bloque' | 'página';

/**
 * De qué cuelga cada papel que el código conoce.
 *
 * `explains`, `term` y `sense` son las tres claves de la relación explicada, y
 * una relación se afirma desde un bloque: es el bloque el que dice por qué esta
 * página y aquélla se tocan. Ver relations.ts. Los demás papeles hablan de la
 * página entera —qué clase de cosa es, de qué trata, cuándo nació— y por eso
 * cuelgan de ella.
 */
const SUBJECT_BY_ROLE: Record<string, PropertySubject> = {
  explains: 'bloque',
  term: 'bloque',
  sense: 'bloque',
};

/** Qué escribe alguien cuando quiere decir de qué cuelga. */
const SUBJECT_ALIASES: Record<string, PropertySubject> = {
  bloque: 'bloque',
  bloques: 'bloque',
  block: 'bloque',
  'página': 'página',
  pagina: 'página',
  'páginas': 'página',
  paginas: 'página',
  page: 'página',
};

/** Un bloque de una página especial, con lo que cuelga de él. */
export interface DeclaredBlock {
  /**
   * El bloque del que salió, por su identidad estable.
   *
   * Sin esto una declaración es un dato suelto que no se puede corregir: se lee
   * «Persona lleva org, cargo, grado» y no hay forma de volver al sitio donde
   * eso está escrito. Se localiza por identidad y nunca por su texto, porque dos
   * bloques pueden decir lo mismo y el texto se edita mientras se mira.
   */
  block: string;
  content: string;
  properties: readonly { key: string; value: string }[];
}

export interface PropertyDeclaration {
  /** El bloque que la declara. Ver `DeclaredBlock.block`. */
  block: string;
  /** Cómo se llama la propiedad en este corpus. */
  name: string;
  /** Rótulos alternativos por idioma; la identidad sigue siendo `block`. */
  labels: Record<string, string>;
  /** Claves exactas que los guardan, para editarlas sin adivinar su grafía. */
  labelKeys: Record<string, string>;
  /** Qué clase de campo es. Nulo cuando no se dijo: nadie está obligado a decirlo. */
  field: FieldKind | null;
  /** Qué control propone la interfaz para responder; el dato sigue gobernado por `field`. */
  input: string | null;
  /** Si admite varias respuestas separadas por coma. */
  many: boolean;
  /** Plantillas admitidas para una referencia a página. Vacío deja el rango abierto. */
  range: string[];
  /**
   * Qué papel de los que el código conoce cumple, si cumple alguno.
   *
   * Es lo que antes se declaraba como `kind · tipo` en una lista aparte. Aquí va
   * pegado a la propiedad de la que habla, que es donde alguien lo va a buscar.
   */
  role: string | null;
  /** De qué cuelga. Ver `PropertySubject`. */
  subject: PropertySubject;
  /** Los valores conocidos, cuando es «una de». */
  values: string[];
  /** Si la pregunta se ofrece en toda página, cualquiera sea su plantilla. */
  global: boolean;
  /** Lo que quien la declaró quiso explicar. */
  says: string | null;
}

const valueOf = (block: DeclaredBlock, key: string): string | null => {
  const found = block.properties.find((one) => one.key.trim().toLowerCase() === key);
  const said = found?.value.trim() ?? '';
  return said === '' ? null : said;
};

const listOf = (said: string | null): string[] =>
  (said ?? '')
    .split(',')
    .map((one) => one.trim())
    .filter((one) => one !== '');

const yes = (said: string | null): boolean =>
  said !== null && /^(sí|si|yes|true|varios|varias)$/i.test(said.trim());

/**
 * Rótulos lingüísticos escritos como `rótulo es:: autor`, `label en:: author`.
 *
 * La clave del mapa usa la etiqueta BCP 47 tal como fue escrita, normalizada a
 * minúsculas. No inventamos traducciones ni tratamos dos idiomas como aliases.
 */
function labelsIn(block: DeclaredBlock): {
  labels: Record<string, string>;
  labelKeys: Record<string, string>;
} {
  const labels: Record<string, string> = {};
  const labelKeys: Record<string, string> = {};
  for (const property of block.properties) {
    const matched = /^(?:rótulo|rotulo|label)\s+(.+)$/iu.exec(property.key.trim());
    if (matched === null) continue;
    const language = matched[1]!.trim().toLowerCase();
    const text = property.value.trim();
    if (language !== '' && text !== '') {
      labels[language] = text;
      labelKeys[language] = property.key;
    }
  }
  return { labels, labelKeys };
}

/**
 * El nombre de una propiedad, tomado del texto del bloque.
 *
 * Se le quita el marcado —negrita, código— porque quien escribe una lista de
 * propiedades tiende a marcarlas, y `**autor**` no es una propiedad distinta de
 * `autor`.
 */
function nameIn(content: string): string {
  return content
    .split('\n')[0]!
    .replace(/^[-*·]\s*/, '')
    .replace(/[`*_]/g, '')
    // Lo que venga detrás de un guion largo o dos puntos es explicación, no nombre.
    .split(/\s+[—–:]\s+/)[0]!
    .trim();
}

/** Lee la página de propiedades: un bloque por propiedad, con lo que cuelgue. */
export function readPropertyDeclarations(blocks: readonly DeclaredBlock[]): PropertyDeclaration[] {
  const said: PropertyDeclaration[] = [];
  for (const block of blocks) {
    const name = nameIn(block.content);
    if (name === '') continue;
    const role = valueOf(block, 'papel');
    const localized = labelsIn(block);
    said.push({
      block: block.block,
      name,
      ...localized,
      subject:
        SUBJECT_ALIASES[(valueOf(block, 'sujeto') ?? '').toLowerCase()] ??
        (role === null ? 'página' : (SUBJECT_BY_ROLE[role.trim().toLowerCase()] ?? 'página')),
      field: fieldKindOf(valueOf(block, 'campo') ?? ''),
      input: valueOf(block, 'entrada') ?? valueOf(block, 'input type') ?? valueOf(block, 'input'),
      many: yes(valueOf(block, 'varios')),
      range: listOf(valueOf(block, 'rango') ?? valueOf(block, 'range')),
      role,
      values: listOf(valueOf(block, 'valores')),
      global: yes(valueOf(block, 'global') ?? valueOf(block, 'aplica a todas')),
      says: valueOf(block, 'qué') ?? valueOf(block, 'nota'),
    });
  }
  return said;
}

/**
 * Resuelve una clave escrita a la identidad estable que la gobierna.
 *
 * El nombre canónico y sus rótulos lingüísticos son puertas de entrada a la
 * misma declaración. `autor` y `author` no son dos propiedades; ambas llegan
 * al bloque rector de `autor`. Un rótulo no reescribe el corpus ni convierte
 * una coincidencia aproximada en identidad: la igualdad es exacta después de
 * la misma normalización que usa el resto de la ontología.
 */
export function propertyDeclarationForKey(
  declarations: readonly PropertyDeclaration[],
  key: string,
): PropertyDeclaration | undefined {
  const wanted = key.trim().toLocaleLowerCase();
  return declarations.find((one) =>
    one.name.trim().toLocaleLowerCase() === wanted ||
    Object.values(one.labels).some((label) => label.trim().toLocaleLowerCase() === wanted),
  );
}

export interface ObjectDeclaration {
  /** El bloque que la declara. Ver `DeclaredBlock.block`. */
  block: string;
  /** La clase de cosa: «Persona», «Referencia», «Proyecto». */
  name: string;
  /** Rótulos alternativos por idioma; la identidad sigue siendo `block`. */
  labels: Record<string, string>;
  labelKeys: Record<string, string>;
  /** Qué propiedades la constituyen, en el orden en que se declararon. */
  properties: string[];
  /** El soporte canónico de sus instancias; describe la biblioteca, no el núcleo. */
  carrier: 'página' | 'bloque';
  /** La composición es una capacidad genérica declarada, nunca un nombre mágico. */
  composition: null | {
    ordered: boolean;
    members: string[];
  };
  /** Propiedad opcional cuyas opciones se presentan como etapas de la composición. */
  stageProperty: string | null;
  /** Capacidad cerrada del núcleo asociada explícitamente a un objeto activo. */
  capability: string | null;
  /**
   * Qué papel del código cumple esta clase, si cumple alguno.
   *
   * Los papeles no son sólo de las claves. `day` no nombra una propiedad: nombra
   * la clase con que nace un día, que es un valor de `tipo` y por tanto una de
   * estas clases. Hasta que `papel::` se leyó también aquí, la única forma de
   * atarlo era escribir `bitácora` en la página de propiedades como si fuera una
   * clave, y quedaba declarada dos veces: bien aquí, como clase, y mal allí,
   * como una propiedad que no existe.
   *
   * El papel viaja con la cosa que nombra, y aquí las cosas son clases.
   */
  role: string | null;
  says: string | null;
}

/** Lee la página de objetos: un bloque por clase de cosa. */
export function readObjectDeclarations(blocks: readonly DeclaredBlock[]): ObjectDeclaration[] {
  const said: ObjectDeclaration[] = [];
  for (const block of blocks) {
    const name = nameIn(block.content);
    if (name === '') continue;
    const localized = labelsIn(block);
    said.push({
      block: block.block,
      name,
      ...localized,
      properties: listOf(valueOf(block, 'propiedades')),
      carrier: /^(bloque|block)$/i.test(valueOf(block, 'soporte') ?? '') ? 'bloque' : 'página',
      composition: /^(composición|composicion|composition)$/i.test(valueOf(block, 'forma') ?? '')
        ? {
            ordered: yes(valueOf(block, 'ordenada') ?? valueOf(block, 'ordenado')),
            members: listOf(valueOf(block, 'miembros')),
          }
        : null,
      stageProperty: valueOf(block, 'etapa'),
      capability: valueOf(block, 'capacidad'),
      role: valueOf(block, 'papel'),
      says: valueOf(block, 'qué') ?? valueOf(block, 'nota'),
    });
  }
  return said;
}

/**
 * Un tipo de arista declarado por el corpus.
 *
 * El tipo no es la arista: una relación concreta conserva sus extremos, su
 * identidad y su contenido aunque todavía no tenga tipo. Esta declaración sólo
 * ofrece un vocabulario común para nombrarla y leerla desde ambos extremos.
 */
export interface RelationDeclaration {
  block: string;
  name: string;
  /** Rótulos alternativos por idioma; la identidad sigue siendo `block`. */
  labels: Record<string, string>;
  labelKeys: Record<string, string>;
  inverse: string;
  domain: string[];
  range: string[];
  symmetric: boolean | null;
  transitive: boolean | null;
  status: string | null;
  /** Qué papel del dominio cumple, cuando no es sólo vocabulario editorial. */
  role: string | null;
  /** Si describe, rige o aporta evidencia. */
  function: 'descriptiva' | 'normativa' | 'probatoria';
  /** Si vale sólo sobre el destino o se hereda por pertenencia. */
  scope: 'directo' | 'heredado';
  inheritedThrough: string | null;
  verifiedBy: string | null;
  says: string | null;
  external: string[];
}

const truth = (said: string | null): boolean | null => {
  if (said === null) return null;
  if (/^(sí|si|yes|true)$/i.test(said.trim())) return true;
  if (/^(no|false)$/i.test(said.trim())) return false;
  return null;
};

/** Lee `VERA: Relaciones`: un bloque con propiedades por tipo de arista. */
export function readRelationDeclarations(blocks: readonly DeclaredBlock[]): RelationDeclaration[] {
  const said: RelationDeclaration[] = [];
  for (const block of blocks) {
    const name = nameIn(block.content);
    if (name === '') continue;
    const symmetric = truth(valueOf(block, 'simétrica') ?? valueOf(block, 'simetrica'));
    const declaredInverse = valueOf(block, 'inversa');
    const localized = labelsIn(block);
    said.push({
      block: block.block,
      name,
      ...localized,
      inverse: declaredInverse ?? (symmetric === true ? name : name),
      domain: listOf(valueOf(block, 'dominio')),
      range: listOf(valueOf(block, 'rango')),
      symmetric,
      transitive: truth(valueOf(block, 'transitiva')),
      status: valueOf(block, 'estado'),
      role: valueOf(block, 'papel'),
      function: /^(normativa|normative)$/i.test(valueOf(block, 'función') ?? valueOf(block, 'funcion') ?? '')
        ? 'normativa'
        : /^(probatoria|evidentiary)$/i.test(valueOf(block, 'función') ?? valueOf(block, 'funcion') ?? '')
          ? 'probatoria'
          : 'descriptiva',
      scope: /^(heredado|heredada|inherited)$/i.test(valueOf(block, 'alcance') ?? '')
        ? 'heredado'
        : 'directo',
      inheritedThrough: valueOf(block, 'hereda por'),
      verifiedBy: valueOf(block, 'verifica con'),
      says: valueOf(block, 'definición') ?? valueOf(block, 'definicion') ?? valueOf(block, 'qué') ?? valueOf(block, 'nota'),
      external: listOf(valueOf(block, 'equivalente externo')),
    });
  }
  return said;
}

/**
 * Qué le falta a una página para ser lo que dice ser.
 *
 * Se calcula y se enseña; no se impide nada. Una memoria que rechaza una página
 * incompleta obliga a saber el final antes de empezar, y casi nada de lo que uno
 * escribe nace completo. @guarantee TheShapeIsSaidAndNeverEnforced.
 */
export function missingFor(
  object: ObjectDeclaration | undefined,
  has: readonly string[],
): string[] {
  if (object === undefined) return [];
  const held = new Set(has.map((one) => one.trim().toLowerCase()));
  return object.properties.filter((one) => !held.has(one.toLowerCase()));
}
