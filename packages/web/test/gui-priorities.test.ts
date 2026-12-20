import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { compactDisconnectedComponents } from '../src/graph/render.ts';

const graph = readFileSync(new URL('../src/graph/render.ts', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../src/settings.ts', import.meta.url), 'utf8');
const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const configurationSurface = readFileSync(new URL('../src/configuration-surface.ts', import.meta.url), 'utf8');
const participantProfile = readFileSync(new URL('../src/participant-profile.ts', import.meta.url), 'utf8');
const humanIdentity = readFileSync(new URL('../src/human-identity-profile.ts', import.meta.url), 'utf8');
const diagnostics = readFileSync(new URL('../src/diagnostics-page.ts', import.meta.url), 'utf8');
const activity = readFileSync(new URL('../src/activity-page.ts', import.meta.url), 'utf8');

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
    assert.match(settings, /scheme === 'dark' \? 'Colores oscuros' : 'Colores claros'/);
    assert.match(settings, /kind === 'color'[\s\S]*?\? advancedList[\s\S]*?: list/);
    assert.match(graph, /Visualización del grafo de conocimiento/);
    assert.match(outliner, /acciones del bloque: \$\{blockSummary\}/);
  });

  it('separa medidas generales de los temas cromáticos y ofrece muestras vivas', () => {
    assert.match(settings, /textContent = 'Temas de diseño'/);
    assert.match(settings, /readingLabel\.textContent = 'Texto'/);
    assert.match(settings, /mapLabel\.textContent = 'Mapa'/);
    assert.match(settings, /onDesignSelected/);
    assert.match(settings, /onDesignCreated\(false\)/);
    assert.match(settings, /onDesignCreated\(true\)/);
    assert.match(settings, /onDesignRenamed/);
    assert.match(settings, /onDesignRemoved/);
  });

  it('pliega Apariencia por niveles y saca el idioma de la cabecera', () => {
    const header = settings.match(/export function renderSettings[\s\S]*?const tabs/)?.[0] ?? '';
    const appearance = settings.match(/function drawAppearance[\s\S]*?function appearancePreview/)?.[0] ?? '';
    assert.doesNotMatch(header, /settings-language/);
    assert.match(appearance, /settings-language appearance-language/);
    assert.match(appearance, /common\.className = 'appearance-group appearance-common'/);
    assert.match(appearance, /designs\.className = 'appearance-group appearance-designs'/);
    assert.match(appearance, /appearance-group appearance-surface appearance-presentations/);
    assert.match(appearance, /appearance-group appearance-surface appearance-map/);
    assert.match(appearance, /Abrir CSS gobernada/);
    assert.match(appearance, /Restituir presentación/);
    assert.match(appearance, /Restituir mapa/);
    assert.doesNotMatch(appearance, /common\.open\s*=/);
    assert.doesNotMatch(appearance, /designs\.open\s*=/);
    assert.match(appearance, /themeSummaryState\.textContent = `\$\{active\.name\} ·/);
    assert.match(styles, /\.appearance-designs\[open\] \{ padding-bottom: 1rem; \}/);
    assert.doesNotMatch(styles, /\.appearance-designs \{ padding-bottom:/);
  });

  it('compacta acciones, esquema, colores y muestra dentro del tema', () => {
    assert.match(settings, /administrationIconButton\('plus', 'Nuevo tema'/);
    assert.match(settings, /administrationIconButton\('copy', 'Duplicar tema'/);
    assert.match(settings, /administrationIconButton\('trash-2', `Eliminar \$\{active\.name\}`/);
    assert.match(settings, /themeToolbar\.append\(themeControls, actions, chooser\)/);
    assert.match(settings, /colours\.append\(coloursHeading, coloursNote, appearancePreview\(\), advancedList\)/);
    assert.match(settings, /designs\.append\(designsSummary, designsNote, themeToolbar, intro, colours\)/);
    assert.doesNotMatch(settings, /advancedSummary\.textContent = 'Colores del tema'/);
    assert.match(styles, /\.appearance-color-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,/s);
    assert.match(styles, /@media \(max-width: 640px\)[\s\S]*\.appearance-color-grid\s*\{[^}]*grid-template-columns:\s*1fr/s);
  });

  it('integra los controles a una grilla de media rem sin botones inflados', () => {
    assert.match(styles, /:root \{[\s\S]*--form-control-height: 2\.5rem;/);
    assert.match(styles, /\.settings-field select,[\s\S]*\.settings-field input \{[\s\S]*height: var\(--form-control-height\);/);
    assert.match(styles, /\.settings-field select,[\s\S]*-webkit-appearance: none;[\s\S]*appearance: none;/);
    assert.match(styles, /\.appearance-design-actions \.administration-icon-action \{[\s\S]*min-height: var\(--form-control-height\);/);
    assert.match(styles, /\.settings-action \{[^}]*line-height: 1rem;/s);
    assert.match(styles, /\.token-portability-actions \{[^}]*gap: \.5rem;/s);
    assert.match(styles, /\.appearance-designs > \.settings-reset \{[^}]*margin-top: \.5rem;/s);
    assert.match(styles, /\.appearance-surface > \.settings-note \{ margin-block: \.75rem; \}/);
    assert.match(styles, /\.appearance-surface-actions \{[^}]*margin-block: \.75rem 1rem;/s);
  });

  it('reemplaza los rótulos administrativos por breadcrumbs navegables', () => {
    assert.match(configurationSurface, /aria-label', 'Ruta de administración'/);
    assert.match(configurationSurface, /centre\.textContent = 'Centro de Vera'/);
    assert.match(configurationSurface, /aria-current', 'page'/);
    assert.doesNotMatch(configurationSurface, /Administración operativa/);
    assert.match(participantProfile, /label: 'Participantes', href: '\/participantes'/);
    assert.match(humanIdentity, /administrationBreadcrumb\('Mi perfil', 'personas'\)/);
    assert.match(diagnostics, /administrationBreadcrumb\('Registro de diagnóstico', 'biblioteca'\)/);
    assert.match(activity, /administrationBreadcrumb\('Registro de actividad', 'biblioteca'\)/);
    assert.match(styles, /\.administration-breadcrumb \[aria-current='page'\]/);
  });

  it('sitúa una muestra compacta antes de los colores y no superpone título y nodo', () => {
    assert.match(settings, /colours\.append\(coloursHeading, coloursNote, appearancePreview\(\), advancedList\)/);
    assert.match(settings, /TOKEN_LABELS/);
    assert.match(settings, /<text class="central"/);
    assert.doesNotMatch(settings, /<circle class="central"/);
    assert.match(graph, /if \(representation === 'node'\) \{[\s\S]*?renderCircularNodes[\s\S]*?\} else \{[\s\S]*?renderTitleNodes/);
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
