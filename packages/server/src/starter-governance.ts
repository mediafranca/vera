/**
 * El vocabulario universal con que una Vera nueva puede empezar a gobernarse.
 *
 * No es una copia del corpus de Herbert. Reúne las declaraciones generales que
 * el propio programa ya sabe leer y que son útiles antes de que exista un
 * corpus situado. Cada instalación puede editarlas y ampliarlas en sus páginas
 * rectoras; la distribución sólo proporciona un piso habitable.
 */

export interface StarterPropertyDefinition {
  readonly id: string;
  /**
   * Rótulos visibles por idioma. `id` y el bloque rector conservan la
   * identidad; traducir o renombrar nunca crea otra propiedad.
   */
  readonly labels: Readonly<Record<'es' | 'en', string>>;
  readonly name: string;
  readonly subject?: 'página' | 'bloque';
  readonly field?: 'texto' | 'número' | 'fecha' | 'enlace' | 'participante' | 'url' | 'sí/no' | 'una de' | 'posición geográfica';
  readonly input?: 'selector' | 'texto autocomplete' | 'textarea' | 'número' | 'fecha' | 'color' | 'lugar';
  readonly many?: boolean;
  readonly range?: readonly string[];
  readonly role?: string;
  readonly values?: readonly string[];
  readonly says: string;
}

export interface StarterObjectDefinition {
  readonly id: string;
  readonly name: string;
  readonly properties?: readonly string[];
  readonly role?: string;
  readonly says: string;
}

export interface StarterRelationDefinition {
  readonly id: string;
  readonly name: string;
  readonly inverse: string;
  readonly domain?: readonly string[];
  readonly range?: readonly string[];
  readonly symmetric?: boolean;
  readonly transitive?: boolean;
  readonly role?: string;
  readonly says?: string;
}

export const STARTER_PROPERTY_DEFINITIONS: readonly StarterPropertyDefinition[] = [
  { id: 'kind', name: 'tipo', labels: { es: 'tipo', en: 'type' }, field: 'una de', role: 'kind', says: 'qué clase de cosa es esta página' },
  { id: 'topic', name: 'concepto', labels: { es: 'concepto', en: 'topic' }, field: 'enlace', many: true, role: 'topic', says: 'de qué trata' },
  { id: 'explains', name: 'explica', labels: { es: 'explica', en: 'explains' }, subject: 'bloque', field: 'enlace', role: 'explains', says: 'a qué página apunta una relación explicada' },
  { id: 'term', name: 'término', labels: { es: 'término', en: 'term' }, subject: 'bloque', field: 'una de', role: 'term', says: 'con qué palabra se lee esa relación' },
  { id: 'sense', name: 'sentido', labels: { es: 'sentido', en: 'sense' }, subject: 'bloque', field: 'una de', role: 'sense', values: ['directo', 'mutua'], says: 'si vale en un sentido o en los dos' },
  { id: 'discard-request', name: 'por borrar', labels: { es: 'por borrar', en: 'discard request' }, field: 'texto', role: 'discard_request', says: 'por qué una página se propone para descarte; marcar no borra' },
  { id: 'created', name: 'creación', labels: { es: 'creación', en: 'created' }, field: 'fecha', role: 'created', says: 'cuándo nació la página; se deriva del registro' },
  { id: 'updated', name: 'actualización', labels: { es: 'actualización', en: 'updated' }, field: 'fecha', role: 'updated', says: 'cuándo cambió por última vez; se deriva del registro' },
  { id: 'visible', name: 'público', labels: { es: 'público', en: 'public' }, field: 'sí/no', role: 'visible', says: 'si la página está publicada; se deriva de su estado de publicación' },
  { id: 'publication-barrier', name: 'publicación prohibida', labels: { es: 'publicación prohibida', en: 'publication prohibited' }, field: 'sí/no', role: 'publication_barrier', says: 'impide publicar una página y aquello que pertenece a su ámbito' },
  { id: 'status', name: 'estado', labels: { es: 'estado', en: 'status' }, field: 'una de', says: 'en qué punto está lo que la página nombra' },
  { id: 'language', name: 'idioma', labels: { es: 'idioma', en: 'language' }, field: 'una de', input: 'selector', many: true,
    values: ['es', 'en', 'es-CL', 'es-419', 'en-NZ'],
    says: 'en qué lenguas está escrita; usa uno o más códigos BCP 47' },
  { id: 'date', name: 'fecha', labels: { es: 'fecha', en: 'date' }, field: 'fecha', says: 'la fecha de la cosa, cuando tiene una propia' },
  { id: 'url', name: 'url', labels: { es: 'url', en: 'url' }, field: 'url', says: 'dónde vive eso fuera de Vera' },
  { id: 'geographic-position', name: 'Posición', labels: { es: 'Posición', en: 'position' }, field: 'posición geográfica', says: 'en qué punto del mundo está' },
  { id: 'participant-identity', name: 'identidad participante', labels: { es: 'identidad participante', en: 'participant identity' }, field: 'participante', says: 'qué identidad operativa estable corresponde explícitamente a esta Persona' },
  { id: 'same-as-page', name: 'es lo mismo que', labels: { es: 'es lo mismo que', en: 'same as' }, field: 'enlace', role: 'same_as_page', many: true, says: 'qué páginas existentes comparten referente sin borrar el sentido, tipo ni historia de ninguna expresión' },
  { id: 'alias', name: 'alias', labels: { es: 'alias', en: 'alias' }, field: 'texto', many: true, says: 'otros nombres de la misma cosa' },
  { id: 'search-alias', name: 'frase alternativa', labels: { es: 'frase alternativa', en: 'alternate phrase' }, subject: 'bloque', field: 'texto', many: true, role: 'search_alias', says: 'otra frase o lengua que recupera este pasaje sin cambiar lo que afirma' },
  { id: 'organization', name: 'org', labels: { es: 'org', en: 'organization' }, field: 'enlace', many: true, range: ['Organización'], says: 'a qué organización pertenece' },
  { id: 'position', name: 'cargo', labels: { es: 'cargo', en: 'position' }, field: 'texto', says: 'qué hace allí una persona' },
  { id: 'degree', name: 'grado', labels: { es: 'grado', en: 'degree' }, field: 'texto', says: 'qué estudió una persona' },
  { id: 'email', name: 'email', labels: { es: 'email', en: 'email' }, field: 'texto', says: 'dirección de correo' },
  { id: 'role', name: 'rol', labels: { es: 'rol', en: 'role' }, field: 'texto', says: 'qué papel cumple en lo que se está contando' },
  { id: 'source', name: 'fuente', labels: { es: 'fuente', en: 'source' }, field: 'una de', says: 'de qué servicio o procedencia llegó la página' },
  { id: 'clip', name: 'clip', labels: { es: 'clip', en: 'clip' }, field: 'texto', says: 'identidad estable de una referencia incorporada desde la web' },
  { id: 'zotero', name: 'zotero', labels: { es: 'zotero', en: 'zotero' }, field: 'texto', says: 'clave estable del ítem en Zotero' },
  { id: 'zotero-version', name: 'zotero-versión', labels: { es: 'zotero-versión', en: 'zotero version' }, field: 'número', says: 'versión del ítem traído desde Zotero' },
  { id: 'zotero-library', name: 'zotero-biblioteca', labels: { es: 'zotero-biblioteca', en: 'zotero library' }, field: 'texto', says: 'biblioteca de Zotero de la que vino' },
  { id: 'class', name: 'clase', labels: { es: 'clase', en: 'class' }, field: 'una de', says: 'clase bibliográfica: libro, artículo, tesis u otra' },
  { id: 'author', name: 'autor', labels: { es: 'autor', en: 'author' }, field: 'enlace', many: true, range: ['Persona'], says: 'quién lo escribió' },
  { id: 'publication', name: 'publicación', labels: { es: 'publicación', en: 'publication' }, field: 'texto', says: 'revista, libro o actas donde apareció' },
  { id: 'publisher', name: 'editorial', labels: { es: 'editorial', en: 'publisher' }, field: 'texto', says: 'quién lo publicó' },
  { id: 'doi', name: 'doi', labels: { es: 'doi', en: 'doi' }, field: 'texto', says: 'identificador de objeto digital' },
  { id: 'isbn', name: 'isbn', labels: { es: 'isbn', en: 'isbn' }, field: 'texto', says: 'identificador ISBN' },
  { id: 'accessed', name: 'consultado', labels: { es: 'consultado', en: 'accessed' }, field: 'texto', says: 'instante ISO 8601 en que se consultó la fuente web' },
  { id: 'keyword', name: 'palabra clave', labels: { es: 'palabra clave', en: 'keyword' }, field: 'texto', many: true, says: 'término descriptivo declarado por la fuente' },
  { id: 'summary', name: 'resumen', labels: { es: 'resumen', en: 'summary' }, field: 'texto', input: 'textarea', says: 'síntesis bibliográfica declarada por la fuente' },
  { id: 'distribution', name: 'distribución', labels: { es: 'distribución', en: 'distribution' }, field: 'una de', values: ['canónica'], says: 'si la página pertenece al conjunto canónico que Vera distribuye completo' },
  { id: 'presence', name: 'presencia', labels: { es: 'presencia', en: 'presence' }, field: 'una de', values: ['en Zotero', 'huérfana'], says: 'si el ítem continúa presente en el servicio de origen' },
  { id: 'service', name: 'servicio', labels: { es: 'servicio', en: 'service' }, field: 'una de', says: 'con qué servicio externo habla una página de servicio' },
  { id: 'library', name: 'biblioteca', labels: { es: 'biblioteca', en: 'library' }, field: 'texto', says: 'con qué biblioteca o cuenta de ese servicio' },
  { id: 'collections', name: 'colecciones', labels: { es: 'colecciones', en: 'collections' }, field: 'texto', many: true, says: 'qué colecciones del servicio se sincronizan' },
  { id: 'theme', name: 'tema', labels: { es: 'tema', en: 'theme' }, field: 'enlace', says: 'página especial de configuración que aplica una presentación' },
  { id: 'epistemic-role', name: 'rol epistémico', labels: { es: 'rol epistémico', en: 'epistemic role' }, field: 'una de', values: ['fuente', 'testimonio', 'análisis', 'síntesis', 'pregunta', 'afirmación'], says: 'función principal que cumple una página en el conocimiento' },
  { id: 'argument-maturity', name: 'madurez argumental', labels: { es: 'madurez argumental', en: 'argument maturity' }, field: 'una de', values: ['contexto', 'estructura', 'composición', 'validación', 'argumento'], says: 'hasta dónde ha madurado un argumento; el último valor lo declara publicable' },
];

export const STARTER_OBJECT_DEFINITIONS: readonly StarterObjectDefinition[] = [
  { id: 'person', name: 'Persona', properties: ['identidad participante', 'org', 'cargo', 'grado', 'email', 'url', 'alias'], says: 'alguien' },
  { id: 'organization', name: 'Organización', properties: ['url', 'alias'], says: 'una institución, empresa o colectivo' },
  { id: 'place', name: 'Lugar', properties: ['Posición', 'url', 'alias'], says: 'un sitio del mundo' },
  { id: 'idea', name: 'Idea', properties: ['concepto', 'estado'], says: 'algo que se está pensando' },
  { id: 'question', name: 'Pregunta', properties: ['concepto', 'estado'], says: 'algo que se quiere saber' },
  { id: 'claim', name: 'Afirmación', properties: ['concepto'], says: 'algo que se sostiene' },
  { id: 'note', name: 'Nota', properties: ['concepto'], says: 'lo que todavía no es ninguna otra cosa' },
  { id: 'project', name: 'Proyecto', properties: ['estado', 'fecha', 'concepto', 'url'], says: 'algo que se está haciendo' },
  { id: 'task', name: 'Tarea', properties: ['estado', 'fecha'], says: 'algo que hay que hacer' },
  { id: 'procedure', name: 'Trámite', properties: ['estado', 'fecha', 'org'], says: 'algo que hay que hacer con alguien más' },
  { id: 'reference', name: 'Referencia', properties: ['autor', 'fecha', 'publicación', 'editorial', 'doi', 'isbn', 'url', 'clase', 'fuente', 'zotero', 'clip', 'consultado', 'palabra clave', 'idioma', 'resumen'], says: 'algo que alguien escribió y que aquí se cita' },
  { id: 'daily-log', name: 'Bitácora', properties: ['fecha'], role: 'day', says: 'un día; su título es su identidad' },
  { id: 'special-page', name: 'Página especial', says: 'una página que Vera lee para gobernarse' },
  { id: 'service', name: 'Servicio', properties: ['servicio', 'biblioteca', 'colecciones'], says: 'una conexión con algo de fuera' },
  { id: 'work', name: 'Obra', properties: ['estado', 'concepto', 'url'], says: 'un horizonte duradero que reúne proyectos y otras piezas relacionadas' },
  { id: 'argument', name: 'Argumento', properties: ['tema', 'madurez argumental', 'estado'], says: 'una posición construida mediante paradas y conectivas, legible como texto y como recorrido sobre el mapa' },
];

export const STARTER_RELATION_DEFINITIONS: readonly StarterRelationDefinition[] = [
  { id: 'deepens', name: 'profundiza', inverse: 'es profundizada por' },
  { id: 'contradicts', name: 'contradice', inverse: 'es contradicha por' },
  { id: 'supports', name: 'respalda', inverse: 'es respaldada por' },
  { id: 'exemplifies', name: 'ejemplifica', inverse: 'es ejemplificada por' },
  { id: 'generalizes', name: 'generaliza', inverse: 'es un caso de' },
  { id: 'precedes', name: 'precede a', inverse: 'sigue a' },
  { id: 'born-from', name: 'nace de', inverse: 'da lugar a' },
  { id: 'opposes', name: 'se opone a', inverse: 'se opone a', symmetric: true },
  { id: 'dialogues', name: 'dialoga con', inverse: 'dialoga con', symmetric: true },
  { id: 'same-as', name: 'es lo mismo que', inverse: 'es lo mismo que', symmetric: true },
  {
    id: 'membership', name: 'forma parte de', inverse: 'comprende', role: 'membership',
    domain: ['Persona', 'Organización', 'Lugar', 'Idea', 'Pregunta', 'Afirmación', 'Nota', 'Proyecto', 'Tarea', 'Trámite', 'Referencia', 'Bitácora', 'Obra'],
    range: ['Obra', 'Organización'],
    says: 'pertenencia estructural; puede transmitir políticas del ámbito',
  },
  {
    id: 'contributes', name: 'contribuye a', inverse: 'recibe contribución de',
    domain: ['Persona', 'Organización', 'Lugar', 'Idea', 'Pregunta', 'Afirmación', 'Nota', 'Proyecto', 'Tarea', 'Trámite', 'Referencia', 'Bitácora', 'Obra'],
    range: ['Proyecto', 'Obra'],
  },
  { id: 'custodied', name: 'es custodiado por', inverse: 'custodia', domain: ['Proyecto'], range: ['Obra', 'Organización'] },
];
