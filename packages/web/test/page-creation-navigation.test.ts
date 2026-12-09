import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');

describe('crear y abrir una página es un solo gesto', () => {
  it('la creación explícita registra la página antes de abrirla', () => {
    const creation = outliner.slice(
      outliner.indexOf('async function askForNewPage('),
      outliner.indexOf('/**\n * Vaciar una pagina'),
    );
    const known = creation.indexOf('callbacks.onPageKnown?.');
    const open = creation.indexOf('callbacks.onOpen(');
    assert.ok(known >= 0, 'la página creada debe entrar al índice local');
    assert.ok(open > known, 'la página debe conocerse antes de navegar a ella');
  });

  it('un índice obsoleto relee el corpus y abre la página existente', () => {
    const opening = main.slice(
      main.indexOf('async function openTitle('),
      main.indexOf('/** Una página recién nacida'),
    );
    const rejection = opening.indexOf("if (created.status === 'rejected')");
    const refresh = opening.indexOf('const fresh = await api.pages()', rejection);
    const existing = opening.indexOf('const existing = fresh.find', refresh);
    const open = opening.indexOf('await openPage(existing.id', existing);
    assert.ok(rejection >= 0);
    assert.ok(refresh > rejection, 'el rechazo debe refrescar el índice canónico');
    assert.ok(existing > refresh, 'la recuperación debe buscar el título ya existente');
    assert.ok(open > existing, 'la página canónica encontrada debe abrirse');
    assert.doesNotMatch(opening, /notice\(`no se pudo crear «\$\{title\}»: \$\{created\.reason\}`\)/);
    assert.doesNotMatch(opening, /notice\([^)]*el corpus rechazó el cambio/);
  });

  it('una creación todavía local se abre en vez de someterse otra vez', () => {
    const opening = main.slice(
      main.indexOf('async function openTitleOnce('),
      main.indexOf('/** Una página recién nacida'),
    );
    const pending = opening.indexOf('pendingPageCreation(');
    const create = opening.indexOf('created = await createPage(title)');
    const open = opening.indexOf('await rememberAndOpenNewPage(pending.id', pending);
    assert.ok(pending >= 0);
    assert.ok(open > pending, 'la copia local debe abrirse');
    assert.ok(create > open, 'sólo se crea cuando no hay una creación pendiente');
  });

  it('una página recién nacida no se confunde con una página borrada', () => {
    const start = main.indexOf("if (delivered.source === 'retained')");
    const retained = main.slice(start, main.indexOf("} else {\n        needsEnrichment = true;", start));
    assert.match(retained, /pendingPageCreation\(outbox\?\.pending\(\) \?\? \[\], delivered\.page\.title\)/);
    assert.match(retained, /localBirth\?\.id !== delivered\.page\.id/);
    assert.match(retained, /: null;/, 'la validación canónica debe esperar mientras la creación siga pendiente');
  });
});
