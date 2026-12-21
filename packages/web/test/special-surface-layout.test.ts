import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../src/settings.ts', import.meta.url), 'utf8');
const configuration = readFileSync(new URL('../src/configuration-surface.ts', import.meta.url), 'utf8');
const participants = readFileSync(new URL('../src/participant-administration.ts', import.meta.url), 'utf8');
const agents = readFileSync(new URL('../src/agent-administration.ts', import.meta.url), 'utf8');
const mcp = readFileSync(new URL('../src/mcp-page.ts', import.meta.url), 'utf8');
const governing = readFileSync(new URL('../src/governing-table.ts', import.meta.url), 'utf8');
const governance = readFileSync(new URL('../src/governance-page.ts', import.meta.url), 'utf8');
const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');
const graph2d = readFileSync(new URL('../src/graph/render.ts', import.meta.url), 'utf8');
const graph3d = readFileSync(new URL('../src/graph/render3d.ts', import.meta.url), 'utf8');
const graphD4 = readFileSync(new URL('../src/graph/renderD4.ts', import.meta.url), 'utf8');
const embeddedMap = readFileSync(new URL('../src/map-frame.ts', import.meta.url), 'utf8');
const executableFrames = readFileSync(new URL('../src/executable-frames.ts', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const memorySurface = main.slice(main.indexOf('function drawMemory'), main.indexOf('function applyLayout'));

describe('superficies especiales', () => {
  it('reservan el lienzo para una administración sin página focal ni mapa sin ancla', () => {
    const rule = styles.match(/#vera-root\.special-surface\s*\{([^}]+)\}/)?.[1] ?? '';
    assert.match(rule, /grid-template-columns:\s*1fr/);
    assert.match(rule, /grid-template-areas:\s*'bar'\s*'text'/);
    assert.doesNotMatch(styles, /#vera-root\.special-surface #view-switch \{ display: none; \}/);
    assert.match(main, /button\.disabled = special && layout !== 'text_only'/);
    assert.match(main, /setSpecialSurface\(true\)/);
    assert.match(configuration, /Ruta de administración/);
    assert.match(configuration, /Centro de Vera/);
    assert.match(configuration, /Las páginas del corpus conservan su mapa, procedencia e historia/);
    assert.match(styles, /#vera-root\.special-surface[\s\S]*?--administration-width: 80rem/);
    assert.match(styles, /\.configuration-surface[\s\S]*?width: min\(var\(--administration-width\), calc\(100% - 2rem\)\)/);
  });

  it('comparte el mismo marco sin repetir sellos de estado en cada campo', () => {
    assert.match(participants, /createConfigurationSurface/);
    assert.match(agents, /createConfigurationSurface/);
    assert.match(settings, /createConfigurationSurface/);
    assert.doesNotMatch(configuration, /'effective' \| 'derived' \| 'pending'/);
    assert.doesNotMatch(configuration, /configuration-field-state/);
    assert.doesNotMatch(styles, /\.configuration-field-state/);
    assert.doesNotMatch(settings, /configurationField\([^\n]+, 'effective'\)/);
    assert.doesNotMatch(agents, /configurationField\([^\n]+, 'effective'\)/);
    assert.match(configuration, /surface-title-line/);
    assert.match(configuration, /surface-back configuration-surface-back/);
    assert.doesNotMatch(configuration, /back\.textContent = '← Volver'/);
    assert.match(outliner, /surface-back librarian-conversation-back/);
  });

  it('usa el ancho para información operativa y convierte los listados en fichas', () => {
    assert.match(styles, /\.participant-directory \{[\s\S]*?grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
    assert.match(styles, /\.participant-directory-card[\s\S]*?border: 1px solid var\(--rule\)[\s\S]*?border-radius: \.65rem/);
    assert.match(styles, /\.sharing-list \{[\s\S]*?display: grid[\s\S]*?gap: \.45rem/);
    assert.match(styles, /\.sharing-list li \{[\s\S]*?border: 1px solid var\(--rule\)[\s\S]*?border-radius: \.5rem/);
    assert.match(styles, /\.media-table \{[^}]*min-width: 78rem/);
    assert.match(settings, /Buscar por archivo, descripción o página enlazada/);
    assert.match(settings, /\.\.\.file\.usages\.map\(\(usage\) => usage\.pageTitle\)/);
    assert.match(settings, /Huérfanos primero/);
    assert.match(settings, /Fecha de creación/);
    assert.match(settings, /createdAscending/);
    assert.match(styles, /\.media-table td:nth-child\(3\)[^}]*min-width: 22rem/);
    assert.match(styles, /\.media-card-actions \.administration-icon-action[^}]*width: 2\.1rem/);
  });

  it('administra los espacios compartidos en una ruta completa desde configuración', () => {
    assert.match(main, /pathname === '\/compartir'/);
    assert.match(settings, /onOpenSharing/);
    assert.match(settings, /renderSharingAdministration/);
    assert.doesNotMatch(settings, /id: 'compartir', label: 'Compartir'/);
  });

  it('vincula desde la propia puerta las cuatro guías de conexión por proveedor', () => {
    assert.match(mcp, /VERA — conectar OpenAI por MCP/);
    assert.match(mcp, /VERA — conectar Claude por MCP/);
    assert.match(mcp, /VERA — conectar LM Studio por MCP/);
    assert.match(mcp, /VERA — conectar Gemini por MCP/);
    assert.match(mcp, /aria-label', 'guías para conectar inteligencias artificiales'/);
  });

  it('mantiene reversibles las propuestas aceptadas desde la misma cola humana', () => {
    assert.match(mcp, /Aceptadas recientemente/);
    assert.match(mcp, /Revertir aceptación/);
    assert.match(mcp, /decideOperationProposal\(proposal\.id, 'revert'\)/);
  });

  it('mantiene visible la primera autorización aunque la puerta todavía esté vacía', () => {
    assert.doesNotMatch(mcp, /declaring\.size === 0[^\n]+return null/);
    assert.match(mcp, /Conectar una IA o cliente MCP/);
    assert.match(outliner, /block:starter-connections-list/);
    assert.match(outliner, /anchor === null[\s\S]*list\.append\(made\.element\)/);
  });

  it('distingue gobierno efectivo, superficies, proyecciones y documentación', () => {
    assert.match(settings, /\{ id: 'gobierno', label: 'settings\.section\.governance' \}/);
    assert.match(settings, /function drawGovernment[\s\S]*handlers\.drawMemory/);
    assert.match(settings, /Objetos-plantilla, propiedades, relaciones y composiciones/);
    assert.match(main, /kind\.mode !== 'documentación'/);
    assert.match(main, /effectiveKinds = new Set\(\['embeddings'\]\)/);
    assert.match(main, /declared !== undefined && effectiveKinds\.has\(kind\.key\)/);
    assert.match(main, /openPage\(declared\.id/);
    assert.match(main, /item\.disabled = true/);
    assert.doesNotMatch(main, /state\.textContent = '(?:Efectivo|Pendiente)'/);
    assert.doesNotMatch(memorySurface, /openPage\(page\.id/);
    assert.match(governing, /'rectora' \| 'superficie' \| 'derivada' \| 'documentación'/);
    assert.match(governing, /key: 'activity'.*mode: 'derivada'/);
    assert.match(governing, /key: 'governance'.*mode: 'derivada'/);
    assert.match(governing, /key: 'presentation'.*mode: 'documentación'/);
    assert.match(governing, /key: 'instructions'.*mode: 'documentación'/);
    assert.doesNotMatch(governing, /key: 'ontology'.*mode:/);
  });

  it('deriva el índice de gobierno desde todas las páginas especiales', () => {
    assert.match(governance, /api\.specialPages\(\)/);
    assert.match(governance, /kindSays\(page\.kind\)/);
    assert.match(governance, /open\(page\.title\)/);
    assert.match(governance, /special\.length/);
  });

  it('cuenta la espera de una búsqueda comprometida y la cierra en éxito o fallo', () => {
    assert.match(main, /countInto\(status, `Buscando “\$\{query\}”…`, 'search:corpus'\)/);
    assert.match(main, /counting\.close\('failed'\)/);
    assert.match(main, /counting\.close\(\)/);
  });

  it('hace visible el trabajo global sin tapar la interfaz y respeta movimiento reducido', () => {
    assert.match(styles, /html\[data-working='true'\]::after/);
    assert.match(styles, /pointer-events:\s*none/);
    assert.match(styles, /html\[data-working-slow='true'\]::after/);
    assert.match(styles, /prefers-reduced-motion:\s*reduce/);
  });

  it('mantiene legibles los nombres del mapa 3D sin dejar que cubran el vecindario', () => {
    assert.match(graph3d, /const SCREEN_FONT_MIN = 11;/);
    assert.match(graph3d, /const SCREEN_FONT_MAX = 31;/);
  });

  it('reproyecta el mapa 3D cuando cambia su panel aunque la ventana conserve su tamaño', () => {
    assert.match(graph3d, /new ResizeObserver\(onResize\)/);
    assert.match(graph3d, /resizeObserver\?\.observe\(container\)/);
    assert.match(graph3d, /const onResize[\s\S]*?fit\(\);[\s\S]*?paint\(\);[\s\S]*?sortByDepth\(\)/);
    assert.match(graph3d, /resizeObserver\?\.disconnect\(\)/);
    assert.match(graph3d, /if \(resizeFrame !== null\) cancelAnimationFrame\(resizeFrame\)/);
  });

  it('ofrece rotación automática sólo en 3D y gobierna la cámara sin recargar el grafo', () => {
    assert.match(html, /id="map-auto-rotate-field"[^>]+hidden/);
    assert.match(html, /id="map-auto-rotate" type="checkbox"/);
    assert.match(html, /id="map-copy-embed"/);
    assert.match(main, /map-auto-rotate-field'\)\.hidden = workspace\.graphView !== 'graph_3d'/);
    assert.match(main, /prefers-reduced-motion: reduce/);
    assert.match(main, /setGraph3DAutoRotate\(workspace\.graphAutoRotate\)/);
    const toggle = main.match(/autoRotateSwitch\.addEventListener\('change',[\s\S]*?\n  \}\);/)?.[0] ?? '';
    assert.doesNotMatch(toggle, /applyLayout|drawGraph/);
    assert.match(graph3d, /governAutoRotation\?\.\(enabled\)/);
    assert.match(graph3d, /setAutoRotation\(false\)/);
  });

  it('devuelve todo el mapa al encuadre desde el menú del ojo en las tres vistas', () => {
    assert.match(html, /id="map-zoom-extents"/);
    assert.match(main, /zoomExtents\.innerHTML = icon\('maximize'\)/);
    assert.match(main, /zoomExtents\.addEventListener\('click'[\s\S]*?constel:center/);
    assert.match(graph3d, /addEventListener\("constel:center", onCentre\)/);
    assert.match(graphD4, /addEventListener\('constel:center', onCentre\)/);
    assert.match(graphD4, /const frameAll = \(\): void =>/);
  });

  it('usa una geometría conceptual común en 2D y 3D y reorganiza sólo por petición', () => {
    assert.doesNotMatch(html, /id="map-lens"|id="map-lens-value"/);
    assert.match(html, /id="map-reorganize"/);
    assert.doesNotMatch(main, /map-lens|graphBalance: workspace\.graphBalance|setGraphBalance/);
    assert.match(graph2d, /graphBalance\(VERA_GRAPH_BALANCE\)/);
    assert.match(graph3d, /graphBalance\(VERA_GRAPH_BALANCE\)/);
    assert.doesNotMatch(graph2d, /positionsByLens|positionsFor\(graphLens\)/);
    assert.doesNotMatch(graph3d, /positionsByLens|positionsFor\(graphLens\)/);
    assert.match(main, /forgetPositions\(\)/);
    assert.match(main, /forgetCamera\(\)/);
  });

  it('entrega el mapa por alcances crecientes sin retirar el que ya llegó', () => {
    assert.match(main, /const focusChanged = previousFocus !== null && previousFocus !== graphFocus/);
    assert.match(main, /requestedDepth = held !== null \|\| focusChanged[\s\S]*?Math\.min\(targetDepth, Math\.max\(1, reach\)\)/);
    assert.match(main, /requestedDepth < targetDepth/);
    assert.match(main, /drawGraph\(requestedDepth \+ 1\)/);
    assert.match(main, /preserveDirection: requestedDepth > 1/);
  });

  it('cambia el foco con el alcance completo sin exhibir un layout intermedio', () => {
    assert.match(main, /previousFocus = graphSnapshot\?\.key\.split\('\\n', 1\)\[0\]/);
    assert.match(main, /focusChanged[\s\S]*?\? targetDepth/);
  });

  it('reusa el vecindario completo para cambios visuales y de tamaño', () => {
    assert.match(main, /let graphSnapshot:/);
    assert.match(main, /reuse && graphSnapshot\?\.key === snapshotKey/);
    assert.match(main, /graphSnapshot = \{ key: snapshotKey, depth: requestedDepth, data \}/);
    assert.match(main, /applyLayout\('reuse'\)/);
    assert.match(main, /setTimeout\(\(\) => applyLayout\('reuse'\), 150\)/);
  });

  it('entra a D4 con alcance uno antes de dibujarlo', () => {
    assert.match(main, /reachForGraphViewChange\(workspace\.graphView, view, workspace\.depth\)/);
    assert.match(main, /workspace\.graphView === 'graph_d4' && workspace\.depth !== 1/);
    assert.match(main, /\$\('#map-reach-field'\)\.hidden = workspace\.graphView === 'graph_d4'/);
    assert.match(main, /setGraphReach\(reach, false\)[\s\S]*?applyLayout\(\)/);
    assert.match(main, /\[data-view\][\s\S]*?setGraphView\(button\.dataset\['view'\] as GraphViewMode\)/);
  });

  it('entrega también los mapas incrustados por alcance y deja rotar la primera entrega', () => {
    assert.match(embeddedMap, /fetch\('\/pages'\)/);
    assert.match(embeddedMap, /one\.title\.toLocaleLowerCase\(\) === wanted/);
    assert.match(embeddedMap, /void draw\(1\)/);
    assert.match(embeddedMap, /reach: value\.view === 'd4' \? 1 : value\.reach/);
    assert.match(embeddedMap, /reach < config\.reach/);
    assert.match(embeddedMap, /requestAnimationFrame\(\(\) => void draw\(reach \+ 1\)\)/);
    assert.match(embeddedMap, /autoRotate: config\.view === '3d' && config\.rotate/);
    assert.match(embeddedMap, /preserveDirection: reach > 1/);
  });

  it('superpone un recorrido incrustado al vecindario y conserva la cámara declarada', () => {
    assert.match(embeddedMap, /stage=enrichment/);
    assert.match(embeddedMap, /threadSettings\(page, delivered\.trail \?\? null\)/);
    assert.match(embeddedMap, /present\(data, reach, thread\)/);
    assert.match(
      graph3d,
      /embedded === null[\s\S]*?thread !== null[\s\S]*?thread\.page !== framed[\s\S]*?thread\.page !== claimedFor/,
    );
    assert.match(graph3d, /const box = graphBox\(\);[\s\S]*?frameAround\(/);
    assert.doesNotMatch(graph3d, /const threadBox/);
    assert.match(graph3d, /embedded === null && remembered && heldOrbit !== null/);
  });

  it('no descarta el vecindario cuando la página abierta lleva un hilo', () => {
    assert.doesNotMatch(main, /graphOfThread/);
    assert.doesNotMatch(embeddedMap, /graphOfThread/);
  });

  it('un gesto de cámara cancela el autoencuadre tardío del recorrido', () => {
    assert.match(graph3d, /claimedFor = thread\?\.page \?\? focusId/);
    assert.match(graph3d, /const claimedHere = claimedFor !== null && claimedFor === settings\.thread\?\.page/);
    assert.match(graph3d, /heldFor !== signature && !claimedHere/);
    assert.match(graph3d, /!remembered && !claimedHere/);
    assert.match(graph3d, /thread\.page !== claimedFor/);
    assert.match(graph3d, /const onWheel[\s\S]*?claimCamera\(\)/);
    assert.match(graph3d, /const onCentre[\s\S]*?claimedFor = null[\s\S]*?fit\(\)/);
  });

  it('presta a cada mapa incrustado los tokens efectivos sin volver a pedir el grafo', () => {
    assert.match(executableFrames, /DEFAULT_TOKENS/);
    assert.match(executableFrames, /vera-embedded-map-appearance/);
    assert.match(executableFrames, /sendMapAppearance\(frame\)/);
    assert.match(embeddedMap, /message\?\.type !== APPEARANCE/);
    assert.match(embeddedMap, /document\.documentElement\.style\.setProperty\(name, value\)/);
    assert.match(
      embeddedMap,
      /if \(shown !== null\) present\(shown\.data, shown\.reach, shown\.thread, true\)/,
    );
    const appearanceHandler = embeddedMap.match(/addEventListener\('message',[\s\S]*?\n  \}\);/)?.[0] ?? '';
    assert.doesNotMatch(appearanceHandler, /neighbourhood|fetch/);
  });

  it('lleva Plex como datos a los recintos ejecutables sin abrirles red', () => {
    assert.match(executableFrames, /\/fonts\/plex-sans-variable\.woff2/);
    assert.match(executableFrames, /\/fonts\/plex-mono-400\.woff2/);
    assert.match(executableFrames, /data:font\/woff2;base64/);
    assert.match(executableFrames, /fontFaces/);
    assert.doesNotMatch(executableFrames, /allow-same-origin/);
  });

  it('reserva al menos 640 píxeles cuando un p5 pide windowHeight', () => {
    assert.match(styles, /\.executable-window-height iframe[\s\S]*?height:\s*max\(640px, 100dvh\)/);
    assert.match(executableFrames, /Math\.max\(640, window\.innerHeight\)/);
  });
});
