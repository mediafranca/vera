import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { separateRelationCards, separateRelationCardsFromNodes } from '../src/graph/renderD4.ts';
import type { GraphLink, GraphNode } from '../src/graph/types.ts';

const renderer = readFileSync(new URL('../src/graph/renderD4.ts', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');

describe('interacción de D4', () => {
  it('acusa el cambio de foco antes de esperar el nuevo vecindario', () => {
    assert.match(renderer, /const focusNow = \(\): void =>/);
    assert.match(renderer, /focusNow\(\);\s*onClickPage\(node\.id\)/);
  });

  it('no transforma el SVG que contiene foreignObject', () => {
    const rule = styles.match(/\.d4-map\s*\{[^}]*\}/s)?.[0] ?? '';
    assert.doesNotMatch(rule, /animation\s*:/);
    assert.doesNotMatch(styles, /@keyframes\s+d4-arrive/);
  });

  it('usa una sola cámara viewBox en iOS y conserva la matriz SVG de escritorio', () => {
    assert.match(renderer, /world\.selectAll<SVGGraphicsElement, unknown>\('\.d4-branch, \.d4-branch-hit, \.d4-thread, \.d4-thread-stop'\)[\s\S]*?\.attr\('transform', viewport\.toString\(\)\)/);
    assert.doesNotMatch(renderer, /world\.attr\('transform'/);
    assert.match(renderer, /const iosWebKit = \/iP/);
    assert.match(renderer, /if \(iosWebKit\) \{[\s\S]*?svg\.attr\([\s\S]*?'viewBox'/);
    assert.match(renderer, /-viewport\.x \/ viewport\.k/);
    assert.match(renderer, /width \/ viewport\.k/);
    assert.match(renderer, /if \(iosWebKit\) return;[\s\S]*?entry\.foreign\.attr\('transform', viewport\.toString\(\)\)/);
    assert.doesNotMatch(renderer, /entry\.card\.style\('transform'/);
    assert.match(renderer, /style\('height', `\$\{dim\.h\}px`\)/);
    assert.match(renderer, /svg\.append\('foreignObject'\)[\s\S]*?\.attr\('class', 'd4-card'\)/);
    assert.doesNotMatch(renderer, /world\.append\('foreignObject'\)/);
    assert.doesNotMatch(renderer, /\.attr\('transform', viewport\.toString\(\)\)[\s;]*\n\s*foreign/);
    assert.match(renderer, /selectAll<SVGForeignObjectElement, unknown>\('\.d4-relation-draft-card'\)[\s\S]*?viewport\.toString\(\)/);
  });

  it('preserva el ojo y el rastro en los redibujos internos de D4', () => {
    assert.doesNotMatch(renderer, /container\.innerHTML\s*=\s*''/);
    assert.match(renderer, /child\.id !== 'map-controls' && child\.id !== 'map-trail'/);
    assert.match(main, /finally \{\s*container\.append\(controls, trail\)/);
  });

  it('deja un solo scroll vertical en el editor de una relación', () => {
    assert.match(renderer, /const maximum = height \* 0\.8/);
    assert.match(renderer, /field\.style\.height = `\$\{field\.scrollHeight\}px`/);
    assert.match(styles, /\.d4-relation-block textarea\s*\{[\s\S]*?max-height:\s*none;[\s\S]*?overflow:\s*hidden;/);
    assert.match(styles, /\.d4-relation\.expanded\s*\{[\s\S]*?overflow:\s*auto;/);
  });

  it('elige el hover por la franja colapsada e ignora la proyección desplegada', () => {
    assert.match(renderer, /foldedLines[\s\S]*?getBoundingClientRect\(\)/);
    assert.match(renderer, /classList\.add\('hovered'\)/);
    assert.doesNotMatch(styles, /\.d4-line:hover[\s,{]/);
    assert.match(styles, /@media \(hover: hover\) and \(pointer: fine\)[\s\S]*?\.d4-line-content \{ pointer-events: none; \}/);
  });

  it('eleva la tarjeta completa al leer un bloque', () => {
    assert.match(renderer, /const raiseReadingCards =/);
    assert.match(renderer, /for \(const foreign of reading\) d3\.select\(foreign\)\.raise\(\)/);
    assert.match(renderer, /raiseReadingCards\(foreign\.node\(\)\)/);
    assert.match(renderer, /for \(const sibling of foldedLines\)/);
  });

  it('hace seleccionable una conectiva con un blanco táctil amplio', () => {
    assert.match(renderer, /attr\('class', 'd4-branch-hit'\)/);
    assert.match(styles, /\.d4-branch-hit\s*\{[\s\S]*?stroke-width:\s*30/);
    assert.match(renderer, /openRelations\.add\(crossing\)/);
  });

  it('enfoca una relación como lugar de trabajo y rectifica su cable', () => {
    assert.match(renderer, /let focusedRelation: string \| null = null/);
    assert.match(renderer, /held\.set\(source, \{ x: centreX - editorHalfWidth/);
    assert.match(renderer, /held\.set\(target, \{ x: centreX \+ editorHalfWidth/);
    assert.match(renderer, /isFocused\s*\? `M\$\{x1\},\$\{height \/ 2\} L\$\{x2\},\$\{height \/ 2\}`/);
    assert.match(renderer, /focusedRelation = crossing/);
    assert.match(renderer, /if \(focusedRelation === crossing\) focusedRelation = null/);
    assert.match(styles, /\.d4-map\.relation-focused \.d4-branch\.context\s*\{[^}]*opacity:\s*0\.1/);
    assert.match(styles, /\.d4-page\.relation-context\s*\{[^}]*opacity:\s*0\.16/);
  });

  it('separa páginas y puertos según la geometría interactiva, no la altura del viewport', () => {
    assert.match(renderer, /const branchHitWidth = 30/);
    assert.match(renderer, /const nodeGap = 14/);
    assert.match(renderer, /y \+= dim\.h \+ nodeGap/);
    assert.match(renderer, /const targetY = \(node: GraphNode, link: GraphLink\): number =>/);
    assert.match(renderer, /const y2 = targetY\(target, link\)/);
    assert.doesNotMatch(renderer, /const y2 = b\.y/);
  });

  it('encuadra redes grandes sin relegar el foco al borde superior', () => {
    assert.match(renderer, /let y = \(height - total\) \/ 2/);
    assert.match(renderer, /\.scaleExtent\(\[0\.025, 2\.5\]\)/);
    assert.match(renderer, /const scale = Math\.min\(1, width \/ \(right - left/);
    assert.match(renderer, /svg\.call\(zoom\.transform, framed\)/);
  });

  it('explicita que cualquier enlace puede convertirse en relación editable', () => {
    assert.match(renderer, /hit\.on\('pointerenter',[\s\S]*?editable-hover/);
    assert.match(styles, /\.d4-branch\.editable-hover/);
  });

  it('relaja las columnas como anclas blandas y evita colisiones entre tarjetas', () => {
    assert.match(renderer, /const anchors = new Map/);
    assert.match(renderer, /for \(let pass = 0; pass < 144; pass \+= 1\)/);
    assert.match(renderer, /const spring = link\.kind === 'crossing' \? 0\.018 : 0\.009/);
    assert.match(renderer, /const desiredX =/);
    assert.match(renderer, /const overlapX =/);
    assert.match(renderer, /const overlapY =/);
    assert.match(renderer, /position\.x \+= \(anchor\.x - position\.x\) \* 0\.048/);
    assert.match(renderer, /for \(const nodes of columns\.values\(\)\)/);
    assert.match(renderer, /held\.set\(node\.id, \{ x: anchor\.x, y: y \+ dim\.h \/ 2 \}\)/);
  });

  it('reutiliza la conectiva de una pareja al pulsar su enlace gris', () => {
    assert.match(renderer, /function crossingBetween/);
    assert.match(renderer, /\(from === source && to === target\) \|\| \(from === target && to === source\)/);
    assert.match(renderer, /let crossing = link\.crossing \?\? crossingBetween\(data, source\.id, target\.id\)/);
  });

  it('trata los rótulos de relaciones como objetos del layout y evita que colisionen', () => {
    assert.match(renderer, /export function separateRelationCards/);
    assert.match(renderer, /const overlapX = cardWidth \+ gap/);
    assert.match(renderer, /const overlapY = cardHeight \+ gap/);
    assert.match(renderer, /if \(focusedLink === undefined\) \{[\s\S]*?separateRelationCards\(relationCards\)/);
    const source = { id: 'a', name: 'A' } as GraphNode;
    const cards = ['r1', 'r2', 'r3'].map((crossing) => ({
      link: { source: 'a', target: 'b', crossing } as GraphLink,
      source,
      x: 500,
      y: 300,
    }));
    separateRelationCards(cards);
    for (let left = 0; left < cards.length; left += 1) {
      for (let right = left + 1; right < cards.length; right += 1) {
        const a = cards[left]!;
        const b = cards[right]!;
        assert.ok(Math.abs(a.x - b.x) >= 200 || Math.abs(a.y - b.y) >= 46);
      }
    }
  });

  it('aparta los rótulos de relaciones de las páginas', () => {
    const source = { id: 'a', name: 'A' } as GraphNode;
    const cards = [{
      link: { source: 'a', target: 'b', crossing: 'r1' } as GraphLink,
      source,
      x: 500,
      y: 300,
    }];
    const nodes = [{ left: 430, right: 570, top: 260, bottom: 340 }];
    separateRelationCardsFromNodes(cards, nodes);
    const card = cards[0]!;
    assert.ok(card.y + 18 + 10 <= 260 || card.y - 18 - 10 >= 340);
    assert.match(renderer, /separateRelationCardsFromNodes\(relationCards/);
  });

  it('declara la dirección y permite abrir incluso una relación vacía desde el cable', () => {
    assert.match(renderer, /attr\('id', 'd4-relation-arrow'\)/);
    assert.match(renderer, /path\.attr\('marker-end', 'url\(#d4-relation-arrow\)'\)/);
    assert.match(renderer, /if \(link\.kind === 'crossing' && link\.crossing !== undefined\) \{/);
    assert.match(renderer, /attr\('class', 'd4-branch-hit'\)/);
    assert.match(renderer, /options\.relations!\.createRelation!\(source\.id, target\.id, content, term\)/);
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
    assert.match(renderer, /attr\('class', 'd4-relation-draft-card'\)/);
    assert.match(renderer, /createRelation!\(source\.id, target\.id, content, term\)/);
    assert.match(renderer, /if \(saving \|\| content === ''\) return/);
    assert.doesNotMatch(renderer, /createRelation\(source\.id, target\.id\) \?\?/);
  });

  it('participa en la entrega progresiva común sin esperar el alcance completo', () => {
    assert.match(main, /const targetDepth = workspace\.depth/);
    assert.match(main, /const requestedDepth = Math\.min\(targetDepth, Math\.max\(1, reach\)\)/);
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
