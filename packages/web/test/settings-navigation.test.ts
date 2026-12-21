import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { COMMANDS } from '../src/autocomplete.ts';

const settings = readFileSync(new URL('../src/settings.ts', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const shell = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');

describe('arquitectura de configuración', () => {
  it('ordena el Centro de Vera por propósitos humanos', () => {
    for (const label of ['library', 'governance', 'people', 'librarian', 'connections', 'appearance']) {
      assert.match(settings, new RegExp(`label: 'settings\\.section\\.${label}'`));
    }
    assert.match(settings, /\{ id: 'gobierno', label: 'settings\.section\.governance' \}/);
    assert.doesNotMatch(settings, /governmentSummary/);
    assert.doesNotMatch(settings, /settings-library-government/);
    assert.doesNotMatch(settings, /label: 'Sistema'/);
    assert.doesNotMatch(settings, /label: 'Ayuda'/);
    assert.doesNotMatch(settings, /label: 'Inicio'/);
    assert.doesNotMatch(settings, /function drawStart/);
    assert.match(settings, /'settings\.destination\.directory'[\s\S]*h\.onOpenPeople/);
    assert.match(settings, /'settings\.destination\.sharing'[\s\S]*h\.onOpenSharing/);
    assert.match(settings, /'settings\.destination\.files'[\s\S]*h\.onOpenFiles/);
    assert.match(settings, /'settings\.destination\.activity'[\s\S]*h\.onOpenActivity/);
    assert.match(settings, /'Importar documentos',[\s\S]*handlers\.onImportDocuments/);
    const library = settings.match(/function drawLibrary[\s\S]*?function drawPeople/)?.[0] ?? '';
    const librarian = settings.match(/async function drawLibrarian[\s\S]*?async function drawConnections/)?.[0] ?? '';
    assert.match(library, /Registro de actividad/);
    assert.doesNotMatch(librarian, /Registro de actividad/);
    assert.match(settings, /section: 'conexiones', label: 'settings\.destination\.zotero'/);
    assert.match(settings, /service\.access === 'read-write'/);
    assert.match(settings, /service\.title\.replace\(\/\^VERA\\s\*:\\s\*\/i, ''\)/);
  });

  it('mantiene tema, bibliotecario y Centro en la barra cotidiana', () => {
    assert.match(shell, /id="theme"/);
    assert.match(shell, /id="librarian"/);
    assert.match(shell, /id="settings" aria-label="Centro de Vera"/);
    assert.match(main, /openLibrarianConversation\(\$\('#text'\), page, callbacksFor\(page\), \{ kind: 'library' \}\)/);
    assert.match(main, /workspace\.scheme === 'dark' \? 'light' : 'dark'/);
    assert.match(settings, /fetch\('\/human-auth\/me'\)[\s\S]*fetch\('\/human-identity'\)/);
    assert.match(settings, /identityLink\.href = '\/mi-perfil'/);
  });

  it('busca sólo ajustes operables desde un campo transversal', () => {
    assert.match(settings, /placeholder = t\('settings\.search'\)/);
    assert.match(settings, /CENTRE_DESTINATIONS\.filter/);
    assert.match(settings, /entry\.terms/);
    assert.match(settings, /handlers\.onSectionChange\(entry\.section\)/);
    assert.doesNotMatch(settings, /section: 'ayuda'/);
    assert.doesNotMatch(settings, /open: \(h\) => h\.onOpenPage\('VERA —/);
  });

  it('declara el estado real de la migración de una Vera personal', () => {
    assert.match(settings, /el acceso local sigue funcionando sin iniciar sesión/);
    assert.match(settings, /esta versión todavía no ejecuta la migración/);
    assert.match(settings, /No es un interruptor sobre este corpus/);
    assert.match(settings, /comprobar una passkey administrativa antes de trasladar contenido/);
  });

  it('asocia editores por tipo y por dispositivo sin escribir rutas en el grafo', () => {
    assert.match(settings, /Estas asociaciones pertenecen a este dispositivo/);
    assert.match(settings, /Markdown[\s\S]*Mermaid[\s\S]*SVG[\s\S]*p5\.js \/ JavaScript/);
    assert.match(settings, /chooseEditor\(row\.key\)/);
    assert.match(settings, /Usar la del sistema/);
  });

  it('gobierna escuchar y hablar como capacidades locales separadas', () => {
    assert.match(settings, /active === 'bibliotecario'\) void drawLibrarian/);
    assert.match(settings, /function drawConnections[\s\S]*drawExternalEditors/);
    assert.doesNotMatch(settings.match(/function drawConnections[\s\S]*?async function drawVoiceConfiguration/)?.[0] ?? '', /drawVoiceConfiguration\(host\)/);
    assert.match(settings, /'Activar voz'/);
    assert.match(settings, /'Escuchar · speech-to-text'/);
    assert.match(settings, /'Hablar · text-to-speech'/);
    assert.match(settings, /api\.configureVoice/);
    assert.match(settings, /Copiar instalación ·/);
    assert.match(settings, /Configuración guardada/);
    assert.match(settings, /Comprobar y guardar/);
    assert.match(settings, /picker\.choosePath\(key\)[\s\S]*markPathsDirty\(\)/);
    assert.match(settings, /veraVoiceConfiguration/);
    assert.match(settings, /api\.voiceConfiguration\(false\)/);
    assert.match(settings, /Comprobando Whisper y FFmpeg en segundo plano/);
    assert.match(settings, /voice-diagnostic-status/);
    assert.match(settings, /details\.open = open/);
    assert.match(settings, /choose\.textContent = 'Buscando…'/);
    assert.match(settings, /localRevision !== diagnosisRevision/);
  });

  it('reemplaza la explicación abstracta por controles y estados concretos', () => {
    assert.doesNotMatch(settings, /Dentro de su contexto/);
    assert.doesNotMatch(settings, /Fuera de su contexto/);
    assert.match(settings, /Configurar \$\{librarianName\}/);
    assert.match(settings, /Leyendo el agente de biblioteca activo…/);
    assert.match(settings, /Bitácora de hoy/);
    const librarian = settings.match(/async function drawLibrarian[\s\S]*?async function drawConnections/)?.[0] ?? '';
    assert.doesNotMatch(librarian, /pendingDestination\('Dialéctica bibliotecaria'/);
    assert.doesNotMatch(settings, /pendingDestination/);
  });

  it('presenta páginas del sistema sin exponer el espacio de nombres ni la taxonomía técnica', () => {
    assert.match(main, /replace\(\/\^VERA\\s\*:\\s\*\/i, ''\)/);
    assert.match(main, /kind\.mode !== 'documentación'/);
    assert.match(main, /item\.classList\.add\('is-pending'\)/);
    assert.doesNotMatch(main, /api\.specialPages\(\)[\s\S]*kind === 'activity'/);
    assert.match(main, /renderActivityPage\(restore, notice\)/);
  });

  it('da ancho para una fila de secciones y conserva una sola columna en teléfono', () => {
    assert.match(styles, /#tokens\s*\{[\s\S]*?width:\s*48rem/);
    assert.match(styles, /\.settings-destinations\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2/);
    assert.match(styles, /@media \(max-width: 640px\)[\s\S]*?\.settings-destinations\s*\{\s*grid-template-columns:\s*1fr/);
  });

  it('presenta las secciones como nav-pills que conservan sentido al envolver', () => {
    assert.match(settings, /tabs\.className = 'settings-pills'/);
    assert.match(settings, /'settings-pill selected' : 'settings-pill'/);
    assert.match(main, /querySelectorAll\('\.settings-pill'\)/);
    assert.match(styles, /\.settings-pills\s*\{[\s\S]*?flex-wrap:\s*wrap/);
    assert.match(styles, /\.settings-pill\s*\{[\s\S]*?border-radius:\s*999px/);
    assert.match(styles, /\.settings-pill\.selected\s*\{[\s\S]*?background:\s*var\(--accent\)/);
  });

  it('conserva el lugar al reconciliar ajustes locales con su nueva representación', () => {
    assert.match(main, /const heldScroll = panel\.scrollTop/);
    assert.match(main, /panel\.scrollTop = heldScroll/);
    assert.match(main, /focus\(\{ preventScroll: true \}\)/);
  });

  it('actualiza espacios compartidos sin volver arriba ni releer el catálogo completo', () => {
    assert.match(settings, /sharingPageCatalogues = new WeakMap/);
    assert.match(settings, /host\.closest<HTMLElement>\('#text'\)/);
    assert.match(settings, /details\[data-sharing-key\]/);
    assert.match(settings, /host\.replaceChildren\(next\)/);
    assert.match(settings, /state\.scrollContainer\.scrollTop = state\.scrollTop/);
    assert.match(settings, /sharingPageCatalogues\.has\(host\)[\s\S]*Promise\.resolve/);
  });

  it('reúne identidad, materiales y continuidad en Biblioteca', () => {
    assert.match(settings, /async function drawLibrary[\s\S]*drawDesktopUpdates[\s\S]*drawInstanceConfiguration/);
    assert.doesNotMatch(settings, /function drawSystem/);
    assert.doesNotMatch(settings, /Pendiente/);
    assert.match(settings, /api\.instanceProfile/);
    assert.match(settings, /title\.textContent = view\.libraryName/);
    assert.match(settings, /description\.textContent = `Biblioteca \$\{view\.profile/);
    assert.match(settings, /const details = document\.createElement\('details'\)/);
    assert.doesNotMatch(settings, /details\.open = true/);
    assert.match(settings, /summaryTitle\.textContent = 'Configurar biblioteca'/);
    assert.match(settings, /overview\.append\(identity, createPortabilityActions\(\)\)/);
    assert.match(settings, /download\.textContent = 'Descargar respaldo'/);
    assert.match(settings, /choose\.textContent = 'Importar respaldo'/);
    assert.match(settings, /api\.renameLibrary/);
    assert.match(settings, /configurationValue\('Perfil'/);
    assert.match(settings, /configurationValue\('Ubicación de datos'/);
    assert.doesNotMatch(settings, /kind\.disabled = true/);
    assert.doesNotMatch(settings, /location\.disabled = true/);
    assert.match(settings, /Biblioteca que abre Vera/);
    assert.match(settings, /Trasladar a la ubicación durable/);
    assert.match(settings, /Vera copiará la biblioteca completa, respaldará la anterior y reiniciará/);
    assert.match(settings, /settings-backup/);
    assert.match(styles, /\.library-overview-header[\s\S]*justify-content:\s*space-between/);
    assert.match(styles, /\.instance-configuration > summary[\s\S]*cursor:\s*pointer/);
    assert.match(styles, /\.configuration-derived-value \.configuration-value[\s\S]*border-bottom:/);
    assert.match(styles, /\.instance-configuration :is\(input, select\)[\s\S]*height:\s*var\(--form-control-height\)/);
    assert.match(styles, /\.configuration-field-heading[\s\S]*grid-template-columns:\s*minmax\(0, 1fr\) auto/);
  });

  it('busca una release nueva desde Vera Desktop sin fingir firma de plataforma', () => {
    assert.match(settings, /check\.textContent = 'Buscar actualizaciones'/);
    assert.match(settings, /download\.textContent = 'Descargar actualización'/);
    assert.match(settings, /check\.className = 'settings-action'/);
    assert.match(settings, /download\.className = 'settings-action'/);
    assert.match(settings, /bridge\.check\(\)/);
    assert.match(settings, /bridge\.openRelease\(result\.releaseUrl\)/);
    assert.match(styles, /\.desktop-updates\s*\{/);
  });

  it('mantiene Gobierno como destino de primer orden y sus tablas no se traslapan', () => {
    assert.match(settings, /active === 'gobierno'\) drawGovernment/);
    assert.match(settings, /function drawGovernment[\s\S]*handlers\.drawMemory/);
    assert.match(styles, /\.governing-tables[\s\S]*overflow-x:\s*auto/);
    assert.match(styles, /\.governing-cols-4\s*\{\s*min-width:\s*48rem/);
    assert.match(styles, /\.governing \{[\s\S]*table-layout:\s*fixed;[\s\S]*width:\s*100%/);
  });

  it('abre la captura web existente y omite canales sin panel operativo', () => {
    const connections = settings.match(/async function drawConnections[\s\S]*?async function drawVoiceConfiguration/)?.[0] ?? '';
    assert.match(connections, /destination\('Captura web'/);
    assert.match(connections, /group\('Hacia adentro'/);
    assert.match(connections, /group\('Hacia afuera'/);
    assert.match(connections, /group\('Editor externo'/);
    assert.match(connections, /createSpecialPage\('VERA: Zotero', 'service'/);
    assert.match(connections, /page\.kind === 'embeddings'/);
    assert.doesNotMatch(connections, /pendingDestination/);
    assert.doesNotMatch(connections, /'Canales'/);
  });

  it('agrupa los agentes entrantes por su principal humano y abre su perfil', () => {
    const connections = settings.match(/async function drawConnections[\s\S]*?async function drawVoiceConfiguration/)?.[0] ?? '';
    assert.match(connections, /api\.participants\(\)/);
    assert.match(connections, /participant\.kind === 'agent'/);
    assert.match(connections, /agent\.principal\?\.id/);
    assert.match(connections, /Sin persona responsable/);
    assert.match(connections, /settings-agent-owner/);
    assert.match(connections, /handlers\.onOpenParticipant\(agent\.id\)/);
    assert.match(main, /onOpenParticipant: \(participant\)[\s\S]*participantProfilePath\(participant\)[\s\S]*openParticipantProfile\(participant\)/);
    assert.match(styles, /\.settings-agent-owner\s*\{[\s\S]*?border: 1px solid var\(--rule\)/);
  });

  it('hace operativa la página rectora de incrustaciones', () => {
    assert.match(outliner, /function renderEmbeddingsGovernance/);
    // Dos listas con el mismo formulario: incrustaciones y fuentes de datos.
    assert.match(outliner, /propertyKey: key, propertyValue: host/);
    assert.match(outliner, /section\('servidor', 'Servidores autorizados'/);
    assert.match(outliner, /'fuente de datos', 'Fuentes de datos'/);
    assert.match(outliner, /Autorizar fuente/);
    assert.match(outliner, /Autorizar servidor/);
    assert.match(outliner, /kind: 'remove_block'/);
    assert.match(outliner, /protocol !== 'https:'/);
  });

  it('pliega y permite buscar la pertenencia efectiva de un espacio', () => {
    const membership = settings.match(/function effectivePages[\s\S]*?function participantDirectory/)?.[0] ?? '';
    assert.match(membership, /document\.createElement\('details'\)/);
    assert.match(membership, /Pertenencia efectiva · \$\{space\.effectivePages\.length\}/);
    assert.match(membership, /type = 'search'/);
    assert.match(membership, /aria-label.*Buscar páginas pertenecientes/);
    assert.match(membership, /addEventListener\('input'/);
  });

  it('normaliza los controles del Centro con la gramática de formularios', () => {
    assert.match(styles, /\.settings-search > input\s*\{[\s\S]*?height:\s*var\(--form-control-height\)/);
    assert.match(styles, /\.settings-pill\s*\{[\s\S]*?min-height:\s*var\(--form-control-height\)/);
    assert.match(styles, /\.settings-action\s*\{[\s\S]*?min-height:\s*var\(--form-control-height\)/);
    assert.match(styles, /\.settings-action\s*\{[\s\S]*?border-radius:\s*var\(--form-control-radius\)/);
  });

  it('mantiene un solo destino ontológico dentro del Gobierno de primer orden', () => {
    assert.match(settings, /section: 'gobierno', label: 'settings\.section\.governance'/);
    assert.match(main, /row\('Ontología', 'Objetos, propiedades y relaciones en un visor facetado'\)/);
    assert.match(main, /ontologyKinds = new Set\(\['objects', 'properties', 'relations'\]\)/);
    assert.match(main, /page\.kind === 'objects'/);
    assert.match(main, /!ontologyKinds\.has\(kind\.key\)/);
    assert.match(main, /const elsewhere = new Set/);
  });

  it('reserva las instrucciones del agente para su oficio singular', () => {
    assert.match(main, /'instructions'/);
    assert.match(settings, /Configurar \$\{librarianName\}/);
  });

  it('conserva la ontología histórica fuera del Gobierno vigente', () => {
    assert.doesNotMatch(settings, /Ontología anterior/);
    assert.match(main, /kind\.mode !== 'documentación'/);
  });

  it('presenta cada comando una sola vez en Teclado', () => {
    const names = COMMANDS.map((command) => command.name);
    assert.equal(new Set(names).size, names.length);
    assert.equal(names.filter((name) => name === 'tarea').length, 1);
  });
});
