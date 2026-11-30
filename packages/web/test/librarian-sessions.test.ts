import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const source = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');

describe('selector de conversaciones bibliotecarias', () => {
  it('usa pestañas cerrables sin duplicarlas con un selector', () => {
    assert.match(source, /sessionTabs\.replaceChildren[\s\S]*librarian-conversation-tab-close/);
    assert.match(source, /remove\.addEventListener\('click', \(\) => closeConversation/);
    assert.doesNotMatch(source, /const sessionSelect = document\.createElement\('select'\)/);
  });

  it('inicia la conversación con el primer texto y la X cierra la pestaña', () => {
    assert.doesNotMatch(source, /newSession\.textContent = 'Nueva'/);
    assert.match(source, /view\.conversation === null \? \{\} : \{ conversationId: view\.conversation\.id \}/);
    assert.match(source, /api\.closeLibrarianConversation\(id\)/);
  });

  it('nombra y conserva separado el alcance elegido', () => {
    assert.match(source, /const closed = conversations\.filter\(\(conversation\) => conversation\.status === 'closed'\)/);
    assert.match(source, /historyList\.replaceChildren/);
    assert.match(source, /selected\?\.scopeKind === 'page'/);
    assert.match(source, /selected\?\.scopeKind === 'block'/);
    assert.match(source, /return \{ kind: 'library', pageId: page\.id \}/);
  });

  it('mueve el envío al hilo antes de esperar la respuesta', () => {
    assert.match(source, /optimistic\.push\(pending\)/);
    assert.match(source, /composer\.value = ''[\s\S]*renderTurns\(view, true\)[\s\S]*api\.askLibrarian/);
    assert.match(source, /working\.classList\.add\('pending'\)/);
  });

  it('ofrece formatear sólo páginas tipadas y antes de la solicitud libre', () => {
    assert.match(source, /const declaredKind = page\.properties\.find/);
    const menu = source.slice(source.indexOf("label: 'Compartir esta página'"));
    assert.ok(menu.indexOf("label: 'Formatear esta página'") < menu.indexOf('requestLabel'));
    assert.match(menu, /declaredKind === '' \? \[\] : \[/);
    assert.match(source, /\[\[Formateo de página\]\]/);
  });
});
