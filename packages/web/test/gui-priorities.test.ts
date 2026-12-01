import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { compactDisconnectedComponents } from '../src/graph/render.ts';

const graph = readFileSync(new URL('../src/graph/render.ts', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../src/settings.ts', import.meta.url), 'utf8');
const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

describe('prioridades de interfaz posteriores al móvil', () => {
  it('encuadra las cajas completas de los nombres del mapa', () => {
    assert.match(graph, /const bounds = data\.nodes\.map/);
    assert.match(graph, /dims\.get\(item\.id\)/);
    assert.match(graph, /if \(!allPlaced && heldTransform === null\)/);
  });

  it('acerca componentes desconectados sin inventar aristas', () => {
    const nodes = [
      { id: '1', name: '1', central: false, degree: 1, x: 0, y: 0 },
      { id: '2', name: '2', central: false, degree: 1, x: 120, y: 0 },
      { id: '0', name: '0', central: true, degree: 0, x: 1800, y: 1400 },
    ];
    const links = [{ source: '1', target: '2' }];
    const count = compactDisconnectedComponents(
      nodes,
      links,
      new Map(nodes.map((node) => [node.id, { w: 60, h: 20 }])),
    );

    assert.equal(count, 2);
    assert.equal(links.length, 1);
    const verticalSpan = Math.max(...nodes.map((node) => node.y!))
      - Math.min(...nodes.map((node) => node.y!));
    assert.ok(verticalSpan < 100);
  });

  it('expone pertenencia efectiva, personas y espacios inicialmente vacíos', () => {
    assert.match(settings, /Pertenencia efectiva/);
    assert.match(settings, /participantDirectory\(host, participants\)/);
    assert.match(settings, /Declarar persona/);
    assert.match(settings, /Propiedad inicial \(opcional\)/);
    assert.match(settings, /drawPageSharing/);
  });

  it('separa ajustes comunes y avanzados y distingue controles repetidos', () => {
    assert.match(settings, /Lectura e interfaz/);
    assert.match(settings, /Colores del tema/);
    assert.match(settings, /kind === 'color' \? advancedList : list/);
    assert.match(graph, /Visualización del grafo de conocimiento/);
    assert.match(outliner, /acciones del bloque: \$\{blockSummary\}/);
  });

  it('separa medidas generales de los temas cromáticos y ofrece muestras vivas', () => {
    assert.match(settings, /textContent = 'Temas de color'/);
    assert.match(settings, /readingLabel\.textContent = 'Texto'/);
    assert.match(settings, /mapLabel\.textContent = 'Mapa'/);
    assert.match(settings, /onDesignSelected/);
    assert.match(settings, /onDesignCreated\(false\)/);
    assert.match(settings, /onDesignCreated\(true\)/);
    assert.match(settings, /onDesignRenamed/);
    assert.match(settings, /onDesignRemoved/);
  });

  it('integra el selector de tema al lenguaje común de controles', () => {
    assert.match(styles, /:root \{[\s\S]*--form-control-height: 2\.75rem;/);
    assert.match(styles, /\.settings-field select,[\s\S]*\.settings-field input \{[\s\S]*height: var\(--form-control-height\);/);
    assert.match(styles, /\.settings-field select,[\s\S]*-webkit-appearance: none;[\s\S]*appearance: none;/);
    assert.match(styles, /\.appearance-design-actions button \{[\s\S]*min-height: var\(--form-control-height\);/);
  });

  it('sitúa una muestra compacta antes de los colores y representa el mapa con texto', () => {
    const list = settings.indexOf('host.append(list, designs, chooser, intro, appearancePreview(), advanced)');
    assert.ok(list >= 0, 'la muestra debe quedar inmediatamente antes de los colores avanzados');
    assert.match(settings, /TOKEN_LABELS/);
    assert.match(settings, /<text class="central"/);
    assert.doesNotMatch(settings, /<circle class="central"/);
    assert.doesNotMatch(graph, /renderCircularNodes|nodeStyle/);
    assert.match(styles, /\.appearance-preview-map text\s*\{[^}]*fill:\s*var\(--node-text\)/s);
    assert.match(styles, /\.appearance-preview-map line\s*\{[^}]*stroke:\s*var\(--link-stroke\)/s);
    assert.match(styles, /\.appearance-preview > article\s*\{[^}]*min-height:\s*6rem/s);
    assert.match(styles, /\.appearance-preview-map svg\s*\{[^}]*height:\s*4rem/s);
    assert.doesNotMatch(styles, /\.appearance-preview\s*\{\s*grid-template-columns:\s*1fr/);
  });

  it('devuelve un bloque de proceso a la fuente común dentro del mismo bloque', () => {
    assert.match(outliner, /function openDerivedSourceEditor\(node: Node, body: HTMLElement\)/);
    assert.doesNotMatch(outliner, /process-source-dialog/);
    assert.doesNotMatch(outliner, /label: 'Editar código'/);
    assert.match(outliner, /derivedSourceFoot\('source'/);
    assert.match(outliner, /presentationOf\(invocation\)/);
  });

  it('aplica la trazabilidad pública al cambiar el switch, sin un segundo gesto oculto', () => {
    assert.match(settings, /traceabilityInput\.addEventListener\('change', \(\) => void persistSite\(true\)\)/);
    assert.match(settings, /Aplicando y reconstruyendo el sitio/);
    assert.match(settings, /traceabilityInput\.checked = site\.transparentBlockTraceability/);
  });

  it('deja inequívoco en la cabecera cuándo terminó de procesar una página', () => {
    assert.match(outliner, /Procesamiento terminado · «\$\{page\.title\}»/);
    assert.match(outliner, /Procesamiento finalizado con pendientes · «\$\{page\.title\}»/);
    assert.match(outliner, /Procesamiento interrumpido · «\$\{page\.title\}»/);
  });

  it('separa editar de quitar una propiedad y confirma antes de eliminarla', () => {
    assert.match(outliner, /actions\.append\(edit\)/);
    assert.match(outliner, /actions\.append\(drop\)/);
    assert.match(outliner, /if \(!await veraConfirm\(/);
    assert.match(outliner, /'¿Quitarla\?', true,/);
    assert.doesNotMatch(outliner, /window\.confirm\(/);
    assert.match(styles, /\.property-actions\s*\{[^}]*display:\s*inline-flex[^}]*gap:\s*0\.3rem/s);
    assert.match(styles, /\.property-drop\s*\{[^}]*min-width:\s*1\.5rem[^}]*height:\s*1\.5rem/s);
  });

  it('reserva espacio para el chevrón sin montarlo sobre el valor', () => {
    assert.match(styles, /\.property-value:has\(\.property-actions \.property-choose\)\s*\{[^}]*padding-right:\s*5\.2rem/s);
    assert.match(styles, /\.property-actions > button\s*\{[^}]*box-sizing:\s*border-box[^}]*flex:\s*0 0 auto/s);
  });
});
