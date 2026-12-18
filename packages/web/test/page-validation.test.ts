import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PageView } from '../src/api.ts';
import { sameReadablePage } from '../src/page-validation.ts';
import { readFileSync } from 'node:fs';

const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');

const page = (content: string, lastEditedAt = 10): PageView => ({
  id: 'page:hypomnemata',
  title: 'Hypomnemata',
  visibility: 'private',
  createdAt: 1,
  originCreatedAt: null,
  lastEditedAt,
  properties: [],
  blockProperties: {},
  domains: {},
  blocks: [{ stableId: 'block:1', parent: null, position: 0, content }],
  backlinks: [],
  references: [],
  crossingsOut: [],
  crossingsIn: [],
  assets: [],
  blockRefs: [],
  folded: [],
  spokenOrigins: [],
  authorship: {},
});

describe('retained page validation', () => {
  it('recognises an unchanged readable page', () => {
    assert.equal(sameReadablePage(page('cuaderno'), page('cuaderno')), true);
  });

  it('detects changed prose even when the block count stayed equal', () => {
    assert.equal(sameReadablePage(page(''), page('cuaderno')), false);
  });

  it('detects a changed canonical revision even when prose looks equal', () => {
    assert.equal(sameReadablePage(page('cuaderno'), page('cuaderno', 11)), false);
  });

  it('renueva dominios canónicos aunque el texto retenido siga igual', () => {
    const unchanged = main.slice(
      main.indexOf('if (!force && sameReadablePage(retained as PageView, canonical))'),
      main.indexOf('// Se descarta la llave vieja'),
    );
    assert.match(unchanged, /openView\.domains = canonical\.domains/);
    assert.match(unchanged, /held\.keepPage\(openView\)/);
    assert.match(unchanged, /hasLiveWritingSurface\(\)/);
    assert.match(unchanged, /renderOutliner\(text, openView/);
  });

  it('conserva una copia incompleta hasta recuperar la canónica y permite reintentar', () => {
    assert.doesNotMatch(main, /summary\.blockCount !== kept\.blocks\.length[\s\S]{0,120}forgetPage/);
    assert.match(main, /Recuperar desde el corpus/);
    assert.match(main, /canonicalPage\(page\)\.then\(\(canonical\) => acceptCanonical\(canonical, true\)\)/);
    assert.match(main, /event\.stopPropagation\(\)/);
  });

  it('resuelve por título cuando la identidad de la copia no existe en el corpus', () => {
    assert.match(main, /readablePage\(kept\.id, signal\)/);
    assert.match(main, /no such page/);
    assert.match(main, /readablePage\(kept\.title, signal\)/);
    assert.match(main, /localBirth = pendingPageCreation\(outbox\?\.pending\(\) \?\? \[\], delivered\.page\.title\)/);
    assert.match(main, /const canReadCanonical = navigator\.onLine && localBirth\?\.id !== delivered\.page\.id/);
    assert.match(main, /validation = canReadCanonical \? delivered\.validation : null/);
    assert.match(main, /workspace\.activePage !== page\.id/);
    assert.match(main, /forgetPage\(page\.id\)/);
  });

  it('sale de una ruta borrada sin dejar atrapados el texto, el mapa ni el historial', () => {
    assert.match(main, /async function recoverDeletedRoute\(requested: string, error: unknown\)/);
    assert.match(main, /living = byWeight\(await api\.pages\(\)\)/);
    assert.match(main, /recoveryAfterPageDeletion\(/);
    assert.match(main, /await held\.forgetPage\(deleted\)/);
    assert.match(main, /if \(await recoverDeletedRoute\(id, error\)\) return/);
    assert.match(main, /validation\.then\(acceptCanonical\)\.catch\(\(error\)/);
    assert.match(main, /recoverDeletedRoute\(page\.id, error\)/);
    assert.match(main, /La página «\$\{deletedTitle\}» fue borrada/);
  });

  it('vuelve a comprobar la página visible al reanudar una PWA móvil', () => {
    assert.match(main, /async function resumeVisiblePage\(\)/);
    assert.match(main, /await catchUpWithCorpus\(\);[\s\S]*hasLiveWritingSurface\(\)[\s\S]*await api\.drain\(\)/);
    assert.match(main, /document\.visibilityState === 'visible'\) void resumeVisiblePage\(\)/);
    assert.match(main, /function hasLiveWritingSurface\(\)/);
    assert.match(main, /\.body\.editing textarea\.editor/);
    assert.match(main, /\.block-gloss\.editing textarea\.gloss-editor/);
    assert.match(main, /if \(\(waiting\?\.here \?\? 0\) > 0\) return/);
    assert.match(main, /if \(showingKept\) await openPage\(page, null, \{ fromUrl: true, replaceRoute: true \}\)/);
    assert.match(main, /if \(page === null\) \{[\s\S]*await revalidateUnstartedDay\(\)/);
    assert.match(main, /const arrived = dayPage\(route\.page\)/);
    assert.match(main, /openPage\(arrived\.id, null, \{ fromUrl: true, replaceRoute: true \}\)/);
    assert.match(main, /announce\(\);[\s\S]*await revalidateUnstartedDay\(\)/);
    assert.match(main, /async function revalidateUnstartedDay\(\)[\s\S]*hasLiveWritingSurface\(\)/);
    assert.doesNotMatch(
      main.slice(main.indexOf('function catchUp(): void'), main.indexOf('function callbacksFor(')),
      /document\.activeElement/,
    );
  });

  it('una actualización de la PWA espera a que termine la escritura viva', () => {
    assert.match(main, /registration\.waiting/);
    assert.match(main, /if \(hasLiveWritingSurface\(\)\) \{[\s\S]*actualización lista/);
    assert.match(main, /waiting\.postMessage\(\{ type: 'VERA_ACTIVATE_UPDATE' \}\)/);
    const controllerChange = main.match(/addEventListener\('controllerchange',[\s\S]*?window\.location\.reload\(\);/)?.[0] ?? '';
    assert.match(controllerChange, /hasLiveWritingSurface\(\)/);
  });

  it('no confunde con un día vacío uno que falta en el índice local atrasado', () => {
    assert.match(main, /const unknownDay = route\.page !== null/);
    assert.match(main, /if \(unknownDay\) \{[\s\S]*const fresh = await api\.pages\(\)/);
    assert.match(main, /pages = byWeight\(fresh\);[\s\S]*held\.keepIndex\(fresh\)/);
  });

  it('retira una página borrada al sincronizar sin desmontar un editor abierto', () => {
    assert.match(main, /waiting\.deletedPages\.includes\(workspace\.activePage\)/);
    assert.match(main, /canConvergeDeletion[\s\S]*!hasLiveWritingSurface\(\)/);
    assert.match(main, /taking\.deletedPages\.includes\(openBeforeTaking\)[\s\S]*hasLocalWorkForDeletedOpenPage\(\)/);
    assert.match(main, /deletedElsewhere[\s\S]*pages = pages\.filter[\s\S]*held\.keepIndex\(pages\)/);
    assert.match(main, /await recoverDeletedRoute\(open, error\)/);
  });

  it('ofrece resolver una edición local sin revivir la identidad borrada', () => {
    assert.match(main, /página borrada · resolver/);
    assert.match(main, /askDeletedPageDecision\(source\.title\)/);
    assert.match(main, /planRestoredPage\(local, drafts\.blocks, drafts\.glosses\)/);
    assert.match(main, /await discardLocalWorkFor\(source\)/);
    assert.match(main, /await recoverDeletedRoute\(source\.id, new Error\('no such page'\)\)/);
  });

  it('abre el taller con el estado retenido sin esperar la salud canónica', () => {
    const start = main.slice(main.indexOf('async function start()'), main.indexOf('/**\n * Arrancar puede fallar'));
    assert.match(start, /const canonicalHealth = api\.health\(\)/);
    assert.match(start, /const rememberedCorpus = await held\.corpus\(\)/);
    assert.match(start, /useCorpus\(rememberedCorpus\)/);
    assert.match(start, /void canonicalHealth\.then/);
    assert.match(start, /await loadPages\(\);[\s\S]*await applyRoute\(\)/);
    assert.ok(
      start.indexOf('useCorpus(rememberedCorpus)') < start.indexOf('await loadPages()'),
      'el estado local debe gobernar antes de abrir la lista y la ruta',
    );
  });

  it('retiene el texto base antes de esperar relaciones y procedencia', () => {
    const opening = main.slice(main.indexOf('async function openPage('), main.indexOf('/** Abrir por título'));
    const keep = opening.indexOf('held.keepPage(openView)');
    const enrich = opening.indexOf('api.pageEnrichment(page.id');
    assert.ok(keep >= 0, 'la entrega legible debe quedar retenida');
    assert.ok(enrich >= 0, 'la información derivada debe seguir completándose');
    assert.ok(keep < enrich, 'retener el texto no puede depender del enriquecimiento');
  });

  it('hace competir la copia local y el corpus sin borrar lo que ya se lee', () => {
    const opening = main.slice(main.indexOf('async function openPage('), main.indexOf('/** Abrir por título'));
    assert.match(opening, /const retainedLookup = held\.page\(id\)/);
    assert.match(opening, /const canonicalLookup = api\.readablePage\(id, delivery\.signal, true\)/);
    assert.match(opening, /firstReadable\(retainedLookup, canonicalLookup\)/);

    const waiting = main.slice(main.indexOf('function awaiting('), main.indexOf('/**\n * Decir de dónde'));
    assert.match(waiting, /querySelector\('\.page-header, \.blocks, \.day-slice'\)/);
    assert.match(waiting, /if \(!reading\) text\.innerHTML = ''/);
    assert.match(waiting, /if \(reading\) text\.prepend\(holder\)/);
  });
});
