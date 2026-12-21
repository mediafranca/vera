import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  denseD4RelationIds,
  d4RelationPairKey,
  d4RelationRootBlocks,
  layoutD4Autograph,
  layoutD4Rectangles,
  orderD4Columns,
  rankD4IncomingSources,
  routeD4Edge,
  routeD4EdgeVia,
  seedD4RadialPages,
  wrapD4Text,
  type D4LayoutRect,
} from '../src/graph/renderD4.ts';

const renderer = readFileSync(new URL('../src/graph/renderD4.ts', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');

describe('interacción de D4', () => {
  it('envuelve títulos y lecturas de forma finita sin perder palabras', () => {
    assert.deepEqual(wrapD4Text('uno dos tres cuatro', 9), ['uno dos', 'tres', 'cuatro']);
    assert.deepEqual(wrapD4Text('  uno   dos  ', 20), ['uno dos']);
    assert.deepEqual(wrapD4Text('', 20), ['']);
  });

  it('acusa el cambio de foco antes de esperar el nuevo vecindario', () => {
    assert.match(renderer, /const focusNow = \(\): void =>/);
    assert.match(renderer, /focusNow\(\);\s*onClickPage\(node\.id\)/);
  });

  it('mantiene estable la única superficie SVG', () => {
    const rule = styles.match(/\.d4-map\s*\{[^}]*\}/s)?.[0] ?? '';
    assert.doesNotMatch(rule, /animation\s*:/);
    assert.doesNotMatch(styles, /@keyframes\s+d4-arrive/);
  });

  it('conserva en D4 la señal tipográfica de los argumentos', () => {
    assert.match(renderer, /node\.trail === true \? ' trail-node' : ''/);
    assert.match(styles, /\.d4-page\.trail-node \.d4-page-title\s*\{[^}]*font-style:\s*italic/s);
  });

  it('usa una sola capa de mundo estable también durante gestos táctiles', () => {
    assert.match(renderer, /world\.attr\('transform', viewport\.toString\(\)\)/);
    assert.doesNotMatch(renderer, /const iosWebKit/);
    assert.doesNotMatch(renderer, /-viewport\.x \/ viewport\.k/);
    assert.doesNotMatch(renderer, /svg\.attr\([\s\S]*?'viewBox'[\s\S]*?viewport/);
    assert.doesNotMatch(renderer, /append(?:<[^>]+>)?\('foreignObject'\)/);
    assert.match(renderer, /world\.append\('g'\)[\s\S]*?\.attr\('class', 'd4-card'\)/);
    assert.match(renderer, /world\.append\('g'\)[\s\S]*?\.attr\('class', `d4-relation-card/);
    assert.match(renderer, /d3\.select\(container\)\.append<HTMLElement>\('section'\)/);
    const pageTitleRule = styles.match(/\.d4-page-title\s*\{[^}]*\}/s)?.[0] ?? '';
    const mapRule = styles.match(/\.d4-map\s*\{[^}]*\}/s)?.[0] ?? '';
    assert.match(pageTitleRule, /font:/);
    assert.match(mapRule, /touch-action:\s*none;/);
    assert.match(mapRule, /overscroll-behavior:\s*contain;/);
  });

  it('preserva el ojo y el rastro en los redibujos internos de D4', () => {
    assert.doesNotMatch(renderer, /container\.innerHTML\s*=\s*''/);
    assert.match(renderer, /child\.id !== 'map-controls' && child\.id !== 'map-trail'/);
    assert.match(main, /finally \{\s*container\.append\(controls, trail\)/);
  });

  it('deja un solo scroll vertical en el inspector plano de una relación', () => {
    assert.match(renderer, /field\.style\.height = `\$\{field\.scrollHeight\}px`/);
    assert.match(styles, /\.d4-relation-block textarea\s*\{[\s\S]*?max-height:\s*none;[\s\S]*?overflow:\s*hidden;/);
    assert.match(styles, /\.d4-relation-inspector\s*\{[\s\S]*?overflow-y:\s*auto;/);
    assert.match(styles, /\.d4-relation-inspector\s*\{[\s\S]*?border-radius:\s*4px;/);
    assert.doesNotMatch(styles, /\.d4-relation-block\s*\{[^}]*border-radius:/s);
  });

  it('abre la lectura dentro del mismo mundo SVG', () => {
    const reading = renderer.slice(renderer.indexOf('const showReadingPreview'), renderer.indexOf('const lineY'));
    assert.match(renderer, /const showReadingPreview =/);
    assert.match(renderer, /world\.append\('g'\)[\s\S]*?\.attr\('class', `d4-line-preview/);
    assert.match(renderer, /leaf\.on\('pointerenter', show\)[\s\S]*?\.on\('focus', show\)/);
    assert.doesNotMatch(reading, /getBoundingClientRect\(\)/);
  });

  it('eleva la previsualización SVG completa al leer un bloque', () => {
    assert.match(renderer, /readingPreview\?\.remove\(\)/);
    assert.match(renderer, /const preview = world\.append\('g'\)/);
    assert.match(renderer, /preview\.append\('rect'\)/);
    assert.match(renderer, /preview\.append\('text'\)/);
    assert.match(renderer, /readingPreview = preview/);
  });

  it('hace seleccionable una conectiva con un blanco táctil amplio', () => {
    assert.match(renderer, /attr\('class', 'd4-branch-hit'\)/);
    assert.match(styles, /\.d4-branch-hit\s*\{[\s\S]*?stroke-width:\s*44/);
    assert.match(renderer, /openRelations\.add\(crossing\)/);
  });

  it('enfoca una relación como lugar de trabajo y rectifica su cable', () => {
    assert.match(renderer, /let focusedRelation: string \| null = null/);
    assert.match(renderer, /held\.set\(source, \{ x: centreX - editorHalfWidth/);
    assert.match(renderer, /held\.set\(target, \{ x: centreX \+ editorHalfWidth/);
    assert.match(renderer, /isFocused\s*\? routeD4Edge\(x1, height \/ 2, x2, height \/ 2, 0, true\)/);
    assert.match(renderer, /focusedRelation = crossing/);
    assert.match(renderer, /if \(focusedRelation === crossing\) focusedRelation = null/);
    assert.match(styles, /\.d4-map\.relation-focused \.d4-branch\.context\s*\{[^}]*opacity:\s*0\.1/);
    assert.match(styles, /\.d4-page\.relation-context\s*\{[^}]*opacity:\s*0\.16/);
  });

  it('separa páginas y puertos según la geometría interactiva, no la altura del viewport', () => {
    assert.match(renderer, /const branchHitWidth = 44/);
    assert.match(renderer, /const nodeGap = 14/);
    assert.match(renderer, /const overlapX = \(a\.width \+ b\.width\) \/ 2 \+ gap/);
    assert.match(renderer, /Math\.max\(192, ordered\.length \* ordered\.length \* 6\)/);
    assert.match(renderer, /const targetY = \(node: GraphNode, link: GraphLink\): number =>/);
    assert.match(renderer, /const y2 = targetY\(target, link\)/);
    assert.doesNotMatch(renderer, /const y2 = b\.y/);
  });

  it('encuadra redes grandes sin relegar el foco al borde superior', () => {
    assert.match(renderer, /centreY: height \/ 2/);
    assert.match(renderer, /fixed: node\.id === focus/);
    assert.match(renderer, /\.scaleExtent\(\[0\.025, 2\.5\]\)/);
    assert.match(renderer, /const scale = Math\.min\(1, width \/ \(right - left/);
    assert.match(renderer, /svg\.call\(zoom\.transform, framed\)/);
  });

  it('explicita que cualquier enlace puede convertirse en relación editable', () => {
    assert.match(renderer, /hit\.on\('pointerenter',[\s\S]*?editable-hover/);
    assert.match(styles, /\.d4-branch\.editable-hover/);
  });

  it('usa las capas sólo para sembrar abanicos radiales, no columnas finales', () => {
    assert.match(renderer, /const orderedColumns = orderD4Columns/);
    assert.match(renderer, /const radialPositions = seedD4RadialPages/);
    assert.match(renderer, /layoutD4Autograph\(/);
    const sparse = seedD4RadialPages(new Map([[1, [
      { id: 'a', width: 320, height: 80 },
      { id: 'b', width: 320, height: 80 },
    ]]]), { centreX: 500, centreY: 320, radius: 680 });
    assert.equal(new Set([...sparse.values()].map((one) => one.y)).size, 2);

    const dense = seedD4RadialPages(new Map([[1, Array.from({ length: 24 }, (_, index) => ({
      id: `page:${index.toString().padStart(2, '0')}`, width: 360, height: 72,
    }))]]), { centreX: 500, centreY: 320, radius: 680 });
    assert.ok(new Set([...dense.values()].map((one) => one.x)).size > 8);
    assert.ok(new Set([...dense.values()].map((one) => one.y)).size > 8);
  });

  it('hace monótono el anillo inmediato según los puertos del foco', () => {
    const columns = new Map<number, string[]>([
      [-1, ['in-b', 'in-a']],
      [0, ['focus']],
      [1, ['out-c', 'out-a', 'out-b']],
    ]);
    const ordered = orderD4Columns(columns, [
      { source: 'in-a', target: 'focus' },
      { source: 'in-b', target: 'focus' },
      { source: 'focus', target: 'out-a' },
      { source: 'focus', target: 'out-b' },
      { source: 'focus', target: 'out-c' },
    ], new Map([
      ['in-a', 30], ['in-b', 10],
      ['out-a', 40], ['out-b', 20], ['out-c', 20],
    ]));
    assert.deepEqual(ordered.get(-1), ['in-b', 'in-a']);
    assert.deepEqual(ordered.get(1), ['out-b', 'out-c', 'out-a']);
  });

  it('siembra las proveniencias con una conexión estable y no con un y provisional', () => {
    const links = [
      { source: 'origen-z', target: 'foco', block: 'block:20', kind: 'reference' as const },
      { source: 'origen-a', target: 'foco', crossing: 'crossing:30', kind: 'crossing' as const },
      { source: 'origen-m', target: 'foco', block: 'block:10', kind: 'reference' as const },
    ];
    const first = rankD4IncomingSources(links, 'foco');
    const second = rankD4IncomingSources([...links].reverse(), 'foco');
    assert.deepEqual([...first], [...second]);
    assert.deepEqual([...first], [
      ['origen-m', 0],
      ['origen-z', 1],
      ['origen-a', 2],
    ]);
    assert.doesNotMatch(renderer.slice(
      renderer.indexOf('const incomingRanks'),
      renderer.indexOf('const orderedColumns'),
    ), /targetOffset\(/);
  });

  it('asigna los puertos entrantes sólo después del orden y el autolayout final', () => {
    const ordering = renderer.indexOf('const orderedColumns = orderD4Columns');
    const packing = renderer.indexOf('layoutD4Autograph(', ordering);
    const targetOffset = renderer.indexOf('const targetOffset =', packing);
    assert.ok(ordering >= 0 && packing > ordering && targetOffset > packing);
    assert.match(renderer.slice(targetOffset, renderer.indexOf('const relationCards', targetOffset)),
      /held\.get\(endpoint\(a\.source\)\)\?\.y/);
  });

  it('mantiene el anillo ego-céntrico sin aristas laterales entre vecinos', () => {
    assert.match(renderer, /const egoCentred = thread === null && data\.nodes\.every/);
    assert.match(renderer, /data\.links\.filter\(\(link\) => endpoint\(link\.source\) === focus \|\| endpoint\(link\.target\) === focus\)/);
    assert.match(renderer, /const visibleData: GraphData = \{ \.\.\.data, links: visibleLinks \}/);
  });

  it('aplica barridos deterministas en capas hondas sin depender del orden de entrada', () => {
    const edges = [
      { source: 'focus', target: 'a' }, { source: 'focus', target: 'b' },
      { source: 'a', target: 'z' }, { source: 'b', target: 'y' },
    ];
    const first = orderD4Columns(new Map([
      [0, ['focus']], [1, ['b', 'a']], [2, ['y', 'z']],
    ]), edges, new Map([['a', 10], ['b', 30]]));
    const second = orderD4Columns(new Map([
      [2, ['z', 'y']], [1, ['a', 'b']], [0, ['focus']],
    ]), [...edges].reverse(), new Map([['b', 30], ['a', 10]]));
    assert.deepEqual([...first], [...second]);
    assert.deepEqual(first.get(1), ['a', 'b']);
    assert.deepEqual(first.get(2), ['z', 'y']);
  });

  it('ancla la tarjeta en el punto medio de la ruta realmente dibujada', () => {
    const curved = routeD4Edge(10, 20, 210, 100, 90);
    assert.equal(curved.path, 'M10,20 C100,20 120,100 210,100');
    assert.deepEqual(curved.midpoint, { x: 110, y: 60 });
    const straight = routeD4Edge(20, 70, 220, 70, 0, true);
    assert.deepEqual(straight.midpoint, { x: 120, y: 70 });
    assert.match(renderer, /anchorX: cableX,[\s\S]*?anchorY: cableY/);
    assert.match(renderer, /const cableX = routed\.midpoint\.x/);
    assert.match(renderer, /const cableY = routed\.midpoint\.y/);
  });

  it('resuelve conjuntamente páginas y rótulos hasta dejar cero colisiones', () => {
    const seeds = seedD4RadialPages(new Map([
      [0, [{ id: 'focus', width: 380, height: 180 }]],
      [-1, Array.from({ length: 24 }, (_, index) => ({
        id: `in:${index}`, width: 380, height: 64 + index % 4 * 11,
      }))],
      [1, Array.from({ length: 24 }, (_, index) => ({
        id: `out:${index}`, width: 380, height: 64 + index % 3 * 11,
      }))],
    ]), { centreX: 800, centreY: 450, radius: 720 });
    const make = (): { bodies: D4LayoutRect[]; springs: { source: string; target: string; length: number }[] } => {
      const pages: D4LayoutRect[] = [...seeds].map(([id, position]) => ({
        id: `page:${id}`,
        ...position,
        anchorX: position.x,
        anchorY: position.y,
        homeX: position.x,
        homeY: position.y,
        width: id === 'focus' ? 380 : 380,
        height: id === 'focus' ? 180 : 64 + Number(id.split(':')[1] ?? 0) % 4 * 11,
        fixed: id === 'focus',
      }));
      const labels: D4LayoutRect[] = Array.from({ length: 5 }, (_, index) => {
        const target = seeds.get(`out:${index}`)!;
        return {
          id: `relation:${index}`,
          x: (800 + target.x) / 2,
          y: (450 + target.y) / 2,
          anchorX: (800 + target.x) / 2,
          anchorY: (450 + target.y) / 2,
          width: 190,
          height: 36,
          fixed: false,
        };
      });
      const springs = [...Array.from({ length: 24 }, (_, index) => ({
        source: 'page:focus', target: `page:in:${index}`, length: 680,
      })), ...Array.from({ length: 24 }, (_, index) => ({
        source: 'page:focus', target: `page:out:${index}`, length: 680,
      })), ...Array.from({ length: 5 }, (_, index) => ({
        source: 'page:focus', target: `relation:${index}`, length: 320,
      })), ...Array.from({ length: 5 }, (_, index) => ({
        source: `relation:${index}`, target: `page:out:${index}`, length: 320,
      }))];
      return { bodies: [...pages, ...labels], springs };
    };
    const first = make();
    const second = make();
    layoutD4Autograph(first.bodies, first.springs);
    layoutD4Autograph(second.bodies.reverse(), [...second.springs].reverse());
    const ordered = (bodies: D4LayoutRect[]) => [...bodies]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(({ id, x, y }) => ({ id, x, y }));
    assert.deepEqual(ordered(first.bodies), ordered(second.bodies));
    assert.deepEqual(ordered(first.bodies).find((body) => body.id === 'page:focus'), {
      id: 'page:focus', x: 800, y: 450,
    });
    for (let left = 0; left < first.bodies.length; left += 1) {
      for (let right = left + 1; right < first.bodies.length; right += 1) {
        const a = first.bodies[left]!;
        const b = first.bodies[right]!;
        const overlapX = (a.width + b.width) / 2 + 44 - Math.abs(a.x - b.x);
        const overlapY = (a.height + b.height) / 2 + 44 - Math.abs(a.y - b.y);
        assert.ok(overlapX <= 0 || overlapY <= 0, `${a.id} y ${b.id} colisionan`);
      }
    }
    assert.match(renderer, /\[\.\.\.pageLayoutRects, \.\.\.relationLayoutRects\.values\(\)\]/);
    const via = routeD4EdgeVia(0, 0, 100, 80, 240, 20);
    assert.deepEqual(via.midpoint, { x: 100, y: 80 });
    assert.equal((via.path.match(/M/g) ?? []).length, 2);
  });

  it('repliega sólo los abanicos con más de cinco relaciones nombradas', () => {
    const relations = Array.from({ length: 6 }, (_, index) => ({
      id: `dense-${index}`,
      channel: '0:1',
      label: `relación ${index}` as string | null,
    }));
    relations.push({ id: 'anonymous', channel: '0:1', label: null });
    relations.push({ id: 'sparse', channel: '-1:0', label: 'aislada' });
    assert.deepEqual([...denseD4RelationIds(relations)].sort(),
      ['dense-0', 'dense-1', 'dense-2', 'dense-3', 'dense-4', 'dense-5']);
    assert.equal(denseD4RelationIds(relations.slice(0, 5)).size, 0);
    assert.match(styles, /\.d4-relation-card circle/);
    assert.match(renderer, /marker\.append\('circle'\)\.attr\('r', 6\)/);
    assert.match(renderer, /dense \? branchHitWidth : 190/);
  });

  it('muestra como raíz editable una descripción cuyo padre vive fuera de la relación', () => {
    const external = { stableId: 'block:relation', parent: 'block:page-outline', content: 'describe', position: 0 };
    const child = { stableId: 'block:child', parent: external.stableId, content: 'amplía', position: 0 };
    assert.deepEqual(d4RelationRootBlocks([external, child]), [external]);
    assert.match(renderer, /const roots = d4RelationRootBlocks\(blocks\)/);
    assert.match(renderer, /const parent = rootIds\.has\(block\.stableId\) \? null : block\.parent/);
  });

  it('reutiliza la conectiva de una pareja al pulsar su enlace gris', () => {
    assert.match(renderer, /function crossingBetween/);
    assert.match(renderer, /\(from === source && to === target\) \|\| \(from === target && to === source\)/);
    assert.match(renderer, /let crossing = link\.crossing \?\? crossingBetween\(visibleData, source\.id, target\.id\)/);
  });

  it('compone páginas y relaciones con rectángulos reales y deterministas', () => {
    const make = (): D4LayoutRect[] => [
      { id: 'page:focus', x: 500, y: 300, anchorX: 500, anchorY: 300,
        width: 320, height: 180, fixed: true },
      { id: 'relation:b', x: 500, y: 300, anchorX: 500, anchorY: 300,
        width: 190, height: 36, fixed: false },
      { id: 'relation:a', x: 500, y: 300, anchorX: 500, anchorY: 300,
        width: 360, height: 160, fixed: false },
    ];
    const first = make();
    const second = make().reverse();
    layoutD4Rectangles(first);
    layoutD4Rectangles(second);
    const ordered = (rects: D4LayoutRect[]) => [...rects].sort((a, b) => a.id.localeCompare(b.id))
      .map(({ id, x, y }) => ({ id, x, y }));
    assert.deepEqual(ordered(first), ordered(second));
    const focus = first.find((rectangle) => rectangle.id === 'page:focus')!;
    assert.deepEqual({ x: focus.x, y: focus.y }, { x: 500, y: 300 });
    for (let left = 0; left < first.length; left += 1) {
      for (let right = left + 1; right < first.length; right += 1) {
        const a = first[left]!;
        const b = first[right]!;
        const overlapX = (a.width + b.width) / 2 + 44 - Math.abs(a.x - b.x);
        const overlapY = (a.height + b.height) / 2 + 44 - Math.abs(a.y - b.y);
        assert.ok(overlapX <= 0 || overlapY <= 0, `${a.id} y ${b.id} se traslapan`);
      }
    }
    assert.match(renderer, /layoutD4Rectangles\(\[\.\.\.pageRectangles, \.\.\.relationCards\]/);
    assert.match(renderer, /La edición es interfaz, no geometría del diagrama/);
  });

  it('convierte el inspector en una ficha móvil, redimensionable y unida al cable', () => {
    assert.match(renderer, /append<SVGSVGElement>\('svg'\)[\s\S]*?\.attr\('class', 'd4-inspector-tether'\)/);
    assert.match(renderer, /new DOMPoint\(anchor\.x, anchor\.y\)\.matrixTransform\(matrix\)/);
    assert.match(renderer, /head\.classed\('d4-inspector-drag-handle', true\)/);
    assert.match(renderer, /setPointerCapture\(event\.pointerId\)/);
    assert.match(renderer, /activeInspectorObserver = new ResizeObserver/);
    assert.match(renderer, /attr\('class', 'd4-inspector-resize'\)[\s\S]*?attr\('aria-label', 'Redimensionar relación'\)/);
    assert.match(styles, /\.d4-relation-inspector\s*\{[^}]*height:\s*min\(24rem,[^}]*resize:\s*both;/s);
    assert.match(styles, /\.d4-inspector-tether\s*\{[^}]*pointer-events:\s*none;/s);
    assert.match(styles, /\.d4-inspector-resize\s*\{[^}]*width:\s*2\.75rem;[^}]*height:\s*2\.75rem;/s);
  });

  it('permite apartar los rótulos relacionales sin soltar la cámara', () => {
    assert.match(renderer, /const worldPoint = \(event: PointerEvent\)/);
    assert.match(renderer, /return viewport\.invert\(point\)/);
    assert.match(renderer, /const makeCardDraggable =/);
    assert.match(renderer, /setPointerCapture\(event\.pointerId\)/);
    assert.match(renderer, /rectangle\.homeX = rectangle\.x/);
    assert.match(renderer, /makeCardDraggable\(marker, relation/);
    assert.match(renderer, /relationOffsets\.set\(crossing/);
    assert.match(styles, /\.d4-relation-card\.d4-drag-handle\s*\{[^}]*cursor:\s*grab/s);
    assert.doesNotMatch(renderer, /makeCardDraggable\([^,]*inspector/);
  });

  it('declara la dirección y permite abrir incluso una relación vacía desde el cable', () => {
    assert.match(renderer, /attr\('id', 'd4-relation-arrow'\)/);
    assert.match(renderer, /path\.attr\('marker-end', 'url\(#d4-relation-arrow\)'\)/);
    assert.match(renderer, /if \(link\.kind === 'crossing' && link\.crossing !== undefined &&/);
    assert.match(renderer, /attr\('class', 'd4-branch-hit'\)/);
    assert.match(renderer, /options\.relations\.createRelation\(source\.id, target\.id, content, term\)/);
    assert.match(renderer, /attr\('aria-label', 'Tipo de relación'\)/);
    assert.match(renderer, /attr\('aria-label', link\.crossing === undefined/);
  });

  it('proyecta el árbol canónico de bloques sin aplanarlo en una etiqueta', () => {
    assert.match(renderer, /const byParent = new Map<string \| null, typeof blocks>/);
    assert.match(renderer, /drawBlocks\(block\.stableId, depth \+ 1\)/);
    assert.match(renderer, /options\.relations\.editBlock\(block\.stableId, content\)/);
    assert.match(renderer, /options\.relations!\.createBlock!\(crossing, source\.id, null, roots\.length\)/);
  });

  it('escribe relaciones fuera de la réplica parcial de la página abierta', () => {
    const actions = main.slice(main.indexOf('...(canAuthorRelations ? { relations: {'), main.indexOf('refresh: drawGraph'));
    assert.equal((actions.match(/api\.submitCanonical\(/g) ?? []).length, 4);
    assert.doesNotMatch(actions, /api\.submit\(/);
    assert.match(actions, /kind: 'edit_block'/);
    assert.match(actions, /kind: 'create_block'/);
    assert.match(actions, /kind: 'create_crossing'/);
    assert.match(actions, /kind: 'edit_crossing'/);
    assert.doesNotMatch(actions, /content: ''/);
  });

  it('retira las herramientas relacionales del mapa público de sólo lectura', () => {
    assert.match(main, /const canAuthorRelations = !isReadOnly\(\)/);
    assert.match(main, /workspace\.graphView === 'graph_d4' && canAuthorRelations/);
    assert.match(main, /\.\.\.\(canAuthorRelations \? \{ relations: \{/);
  });

  it('no intenta crear una conectiva hasta que su primer bloque tiene contenido', () => {
    assert.match(renderer, /openDraftRelationInspector\(source, target, routed\.midpoint, \{ content: '' \}/);
    assert.match(renderer, /createRelation\(source\.id, target\.id, content, term\)/);
    assert.match(renderer, /if \(saving \|\| content === ''\) return/);
    assert.match(renderer, /saveButton\.on\('click'/);
    assert.doesNotMatch(renderer, /createRelation\(source\.id, target\.id\) \?\?/);
  });

  it('cierra el borrador al enviar y hace inequívoco el cable pendiente', () => {
    assert.equal(d4RelationPairKey('page:b', 'page:a'), d4RelationPairKey('page:a', 'page:b'));
    assert.match(renderer, /pendingRelations\.add\(pair\)/);
    assert.match(renderer, /inspector\.remove\(\);\s*showPending\?\.\(\)/);
    assert.match(renderer, /path\.classed\('relation-pending', true\)/);
    assert.match(renderer, /attr\('aria-disabled', 'true'\)/);
    assert.match(renderer, /if \(pendingRelations\.has\(d4RelationPairKey\(source\.id, target\.id\)\)\) return/);
    assert.match(styles, /\.d4-branch\.relation-pending\s*\{[^}]*animation:\s*d4-relation-pending-pulse/s);
    assert.match(styles, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.d4-branch\.relation-pending/);
  });

  it('confirma la relación sin reabrir el inspector ni recentrar el mapa', () => {
    const success = renderer.match(/if \(crossing === null\) \{[\s\S]*?return;\s*\}([\s\S]*?)await options\.relations\.refresh\?\.\(\);/)?.[1] ?? '';
    assert.doesNotMatch(success, /focusedRelation\s*=\s*crossing/);
    assert.doesNotMatch(success, /openRelations\.add\(crossing\)/);
    assert.match(renderer, /const keepViewport = container\.dataset\['d4Focus'\] === focus/);
    assert.match(renderer, /keepViewport \? shownViewport : null/);
  });

  it('hace que las flechas pertenezcan al zoom del mundo y no al trazo de pantalla', () => {
    assert.match(renderer, /\.attr\('markerUnits', 'userSpaceOnUse'\)/);
    assert.match(styles, /\.d4-branch\s*\{[^}]*vector-effect:\s*non-scaling-stroke/s);
  });

  it('restaura el borrador intacto si crear la relación falla', () => {
    assert.match(renderer, /finally \{\s*pendingRelations\.delete\(pair\)/);
    assert.match(renderer, /if \(crossing === null\) \{[\s\S]*?await options\.relations\.refresh\?\.\(\)/);
    assert.match(renderer, /openDraftRelationInspector\(source, target, anchor, \{ content, term \}\)/);
    assert.match(renderer, /\.property\('value', initial\.content\)/);
    assert.match(renderer, /type\.property\('value', initial\.term \?\? ''\)/);
  });

  it('participa en la entrega progresiva común sin esperar el alcance completo', () => {
    assert.match(main, /const targetDepth = workspace\.depth/);
    assert.match(main, /const requestedDepth = held !== null \|\| focusChanged[\s\S]*?Math\.min\(targetDepth, Math\.max\(1, reach\)\)/);
    assert.match(main, /api\.graph\([\s\S]*requestedDepth/);
    assert.match(main, /requestAnimationFrame\(\(\) => \{[\s\S]*drawGraph\(requestedDepth \+ 1\)/);
    assert.match(main, /if \(turn === graphTurn\)/);
  });

  it('abre un editor enfocado incluso cuando la conectiva todavía no tiene texto', () => {
    assert.match(renderer, /if \(blocks\.length === 0 && options\.relations\?\.createBlock !== undefined\)/);
    assert.match(renderer, /attr\('class', 'd4-relation-empty'\)/);
    assert.match(renderer, /createBlock!\(crossing, source\.id, null, 0, content\)/);
    assert.match(renderer, /window\.setTimeout\(\(\) => empty\.node\(\)\?\.focus\(\), 0\)/);
    assert.match(styles, /\.d4-relation-empty\s*\{/);
  });

  it('dibuja el recorrido completo como hilo ordenado y no como aristas nuevas', () => {
    assert.match(renderer, /const thread = options\.thread \?\? null/);
    assert.match(renderer, /thread\.kinds\.forEach\(\(kind, index\) =>/);
    assert.match(renderer, /thread\.stops\[index \+ 1\]/);
    assert.match(renderer, /attr\('class', `d4-thread \$\{kind === 'by_path' \? 'by-path' : 'open-ground'\}`\)/);
    assert.match(renderer, /attr\('class', 'd4-thread-stop'\)/);
    assert.match(renderer, /\.text\(ordinals\.join\(' · '\)\)/);
    assert.doesNotMatch(renderer, /thread !== null && node\.id === thread\.page/);
    assert.doesNotMatch(renderer, /data\.links\.push\([^)]*thread/s);
  });

  it('pone las paradas del recorrido en una sola fila según su ordinal', () => {
    assert.match(renderer, /const ordered = \[\.\.\.data\.nodes\]\.sort/);
    assert.match(renderer, /held\.set\(node\.id, \{ x: x \+ dim\.w \/ 2, y: height \/ 2 \}\)/);
  });
});
