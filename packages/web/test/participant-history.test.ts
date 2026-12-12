import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

describe('procedencia navegable en el historial de un bloque', () => {
  it('enlaza el nombre con el registro del participante estable', () => {
    assert.match(outliner, /author\.href = participantProfilePath\(state\.participant\)/);
    assert.match(outliner, /author\.textContent = state\.by/);
  });

  it('separa linaje, canal, vía de ingreso, fuente y detalle auditable', () => {
    assert.match(outliner, /Origen: \$\{said\.origin\.route\}/);
    assert.match(outliner, /source\.href = said\.origin\.source/);
    assert.match(outliner, /provenance\.append\('Procedencia: '\)/);
    assert.match(outliner, /a partir de/);
    assert.match(outliner, / por /);
    assert.match(outliner, / con /);
    assert.match(outliner, /Fuente: \$\{historySourceLabel/);
    assert.match(outliner, /Canal: \$\{historyChannelLabel\(state\.channel\)\}/);
    assert.match(outliner, /Vía: \$\{state\.route\}/);
    assert.match(outliner, /Autorización: «\$\{state\.authorization\.credentialLabel\}»/);
    assert.match(outliner, /concedida por/);
    assert.match(outliner, /alcances \$\{state\.authorization\.scopes\.join/);
    assert.match(outliner, /OAuth: \$\{state\.authorization\.oauthClientName\}/);
    assert.match(outliner, /auditOrigin\.textContent = `\$\{state\.operationId\} · \$\{state\.originId\}`/);
    assert.match(styles, /\.history-provenance \{/);
    assert.match(styles, /\.history-authorization \{/);
    assert.match(styles, /\.history-audit \{/);
    assert.match(styles, /\.history-revision \{/);
    assert.match(outliner, /said\.revisions/);
    assert.match(outliner, /state\.operationId/);
  });

  it('abre un único inspector modeless fuera del flujo y devuelve el foco al cerrar', () => {
    assert.match(outliner, /label: 'Ver historial del bloque'/);
    assert.match(outliner, /icon: 'clock'/);
    assert.match(outliner, /run: \(\) => showHistory\(node\.block\.stableId, bullet, toast\)/);
    assert.match(outliner, /panel\.setAttribute\('role', 'dialog'\)/);
    assert.match(outliner, /panel\.setAttribute\('aria-modal', 'false'\)/);
    assert.match(outliner, /document\.body\.append\(panel\)/);
    assert.match(outliner, /closeHistoryInspector\(\)/);
    assert.match(outliner, /\.block\[data-id=.*?\.bullet.*?\?\.focus\(\)/s);
    assert.match(outliner, /historyPage !== null && historyPage !== page\.id/);
    assert.match(styles, /\.history-inspector \{[\s\S]*?position: fixed;[\s\S]*?resize: both;/);
  });

  it('permite arrastrar el inspector y lo vuelve hoja inferior en una pantalla estrecha', () => {
    assert.match(outliner, /dragHistoryInspector\(panel, head\)/);
    assert.match(outliner, /handle\.setPointerCapture\(event\.pointerId\)/);
    assert.match(outliner, /event\.key !== 'Escape'/);
    assert.match(styles, /@media \(max-width: 640px\) \{[\s\S]*?\.history-inspector \{[\s\S]*?inset: auto 0 0 0 !important;[\s\S]*?resize: none;/);
  });

  it('permite copiar el bloque público aun cuando la superficie oculte su historial', () => {
    assert.match(outliner, /if \(target\.closest\('\.bullet'\) !== null\) return/);
    assert.match(outliner, /label: 'Copiar',[\s\S]*?icon: 'copy',[\s\S]*?copyText\(node\.block\.content, toast\)/);
    assert.match(outliner, /\.\.\.\(transparentBlockTraceability \? \[\{/);
  });
});

describe('guías de jerarquía del outliner', () => {
  it('dibuja aristas padre-hijo con codos y sólo prolonga ramas que continúan', () => {
    assert.match(outliner, /row\.className = depth === 0 \? 'block' : 'block nested'/);
    assert.match(outliner, /'--block-indent-step'/);
    assert.match(outliner, /continuingAncestors\.forEach\(\(continues, level\)/);
    assert.match(outliner, /elbow\.className = hasNextSibling \? 'thread-elbow continues' : 'thread-elbow'/);
    assert.match(outliner, /if \(parent && !shut\) \{[\s\S]*?stem\.className = 'thread-stem'/);
    assert.match(styles, /\.thread-elbow \{[\s\S]*?border-left: 1px solid currentColor;[\s\S]*?border-bottom: 1px solid currentColor;[\s\S]*?border-bottom-left-radius/);
    assert.match(styles, /\.thread-elbow\.continues::after/);
    assert.match(styles, /\.thread-stem \{[\s\S]*?top: var\(--thread-y\);[\s\S]*?border-left: 1px solid currentColor/);
    assert.doesNotMatch(styles, /\.block\.nested::before/);
  });
});
