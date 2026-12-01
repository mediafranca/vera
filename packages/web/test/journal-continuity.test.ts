import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');

describe('edición dentro de la bitácora continua', () => {
  it('un hoy todavía vacío continúa hacia el último día que sí existe', () => {
    const provisional = main.slice(
      main.indexOf('function drawUnstartedDay'),
      main.indexOf('/**\n * Hace nacer el día', main.indexOf('function drawUnstartedDay')),
    );
    assert.match(provisional, /continueJournal\(date, 0\)/);

    const continuation = main.slice(
      main.indexOf('function continueJournal'),
      main.indexOf('/**\n * Un día alcanzado', main.indexOf('function continueJournal')),
    );
    assert.match(continuation, /days\.findIndex\(\(candidate\) => candidate\.title < from\)/);
    assert.doesNotMatch(continuation, /if \(here < 0/);
  });

  it('una carga anterior no puede insertar otra vez el mismo día tras un redibujado', () => {
    const continuation = main.slice(
      main.indexOf('let journalRun'),
      main.indexOf('/**\n * Un día alcanzado', main.indexOf('let journalRun')),
    );
    assert.match(continuation, /journalRun \+= 1/);
    assert.match(continuation, /const run = journalRun/);
    assert.match(continuation, /if \(run !== journalRun\) return;/);
    assert.match(continuation, /const view = await api\.readablePage\(day\.id\);\s*if \(run !== journalRun\) return;/);
  });

  it('corta la lectura continua antes de entrar en cualquier superficie especial', () => {
    for (const opening of [
      'openCollectiveAdministration',
      'openParticipantsAdministration',
      'openAgentAdministration',
      'openSharingAdministration',
      'openFilesAdministration',
      'openParticipantProfile',
      'openSearchResults',
    ]) {
      const start = main.indexOf(`function ${opening}`);
      const next = main.indexOf('\n}', start);
      assert.notEqual(start, -1, `falta ${opening}`);
      assert.match(main.slice(start, next), /stopJournalPull\(\)/, `${opening} hereda el diario anterior`);
    }
  });

  it('los días anteriores se leen del corpus y nunca de la copia retenida', () => {
    const continuation = main.slice(
      main.indexOf('function continueJournal'),
      main.indexOf('/**\n * Un día alcanzado', main.indexOf('function continueJournal')),
    );
    assert.match(continuation, /api\s*\.readablePage\(day\.id\)/);
    assert.doesNotMatch(continuation, /held\.page/);
  });

  it('cada día alcanzado se redibuja por su propia identidad sin navegar al ancla', () => {
    assert.match(main, /renderOutliner\(slice, view, callbacksForJournalSlice\(view, slice\)/);
    const local = main.slice(
      main.indexOf('function callbacksForJournalSlice'),
      main.indexOf('/**\n * Lo que el outliner puede pedirle', main.indexOf('function callbacksForJournalSlice')),
    );
    assert.match(local, /api\.page\(page\.id\)/);
    assert.doesNotMatch(local, /openPage\(workspace\.activePage/);
  });

  it('monta un día anterior antes de iniciar su composición progresiva', () => {
    const continuation = main.slice(
      main.indexOf('function continueJournal'),
      main.indexOf('/**\n * Un día alcanzado', main.indexOf('function continueJournal')),
    );
    const append = continuation.indexOf('text.append(slice)');
    const render = continuation.indexOf('renderOutliner(slice, view');

    assert.notEqual(append, -1);
    assert.notEqual(render, -1);
    assert.ok(append < render, 'el compositor progresivo necesita que su contenedor esté conectado');
  });

  it('ancla el día pedido y prepara días en ambas direcciones sin duplicarlo', () => {
    const continuation = main.slice(
      main.indexOf('function wrapJournalAnchor'),
      main.indexOf('/**\n * Un día alcanzado', main.indexOf('function continueJournal')),
    );
    assert.match(continuation, /anchor\.className = 'day-slice day-slice-anchor'/);
    assert.match(continuation, /let older = here >= 0 \? here \+ 1/);
    assert.match(continuation, /let newer = here > 0 \? here - 1 : -1/);
    assert.match(continuation, /text\.prepend\(slice\)/);
    assert.match(continuation, /text\.append\(slice\)/);
    assert.match(continuation, /preserveJournalAnchor/);
    assert.match(continuation, /pullNewer\(true\)/);
  });

  it('el mapa acompaña el día central sin convertir el scroll en navegación', () => {
    const continuation = main.slice(
      main.indexOf('function syncJournalMapFocus'),
      main.indexOf('function continueJournal'),
    );
    assert.match(continuation, /journalPageAtViewport/);
    assert.match(continuation, /journalMapPage = next/);
    assert.match(continuation, /gesture: 'scrolled_journal'/);
    assert.match(continuation, /saveTrace\(workspace\.trace\)/);
    assert.match(continuation, /void drawGraph\(\)/);
    assert.doesNotMatch(continuation, /workspace\.activePage\s*=/);
    assert.doesNotMatch(continuation, /history\.(?:pushState|replaceState)/);

    const graph = main.slice(
      main.indexOf('async function drawGraph'),
      main.indexOf('/**\n * Por dónde se ha pasado', main.indexOf('async function drawGraph')),
    );
    assert.match(graph, /const graphFocus = journalMapPage \?\? workspace\.activePage/);
    assert.match(graph, /api\.graph\(\s*graphFocus/);
    assert.match(graph, /selectNode\(graphFocus\)/);
    assert.match(graph, /graphFocus === workspace\.activePage \? openTrail : null/);

    const trail = main.slice(
      main.indexOf('function drawTrail'),
      main.indexOf('/** Descarga las paradas', main.indexOf('function drawTrail')),
    );
    assert.match(trail, /const current = journalMapPage \?\? workspace\.activePage/);
    assert.match(trail, /id === current \? 'trail-pill here'/);
  });

  it('vuelve a comprobar el borde superior cuando termina una carga más reciente', () => {
    const continuation = main.slice(
      main.indexOf('const pullNewer'),
      main.indexOf('journalPull =', main.indexOf('const pullNewer')),
    );
    assert.match(continuation, /loadingNewer = false;[\s\S]*else pullNewer\(\);/);
  });
});
