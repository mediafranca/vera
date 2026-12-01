// Que /zotero registre la página nueva en el índice local y muestre fallos de red.
//
// pickBibliography y el outliner son componentes DOM pesados; estas pruebas
// verifican las propiedades estructurales del source: que el callback notifica
// la página, que el catch está y que la implementación del callback actualiza
// el índice.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';

const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');
const servicePage = readFileSync(new URL('../src/service-page.ts', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');

describe('/zotero incorpora la página al índice local', () => {
  it('OutlinerCallbacks declara onPageKnown', () => {
    assert.match(outliner, /onPageKnown\?\(page:\s*\{\s*id:\s*string;\s*title:\s*string\s*\}\):\s*void/);
  });

  it('el onPick de zotero llama a onPageKnown cuando created es true', () => {
    // El callback debe notificar la nueva página antes de insertar el [[enlace]],
    // para que el índice esté al día cuando la vista lo consulte.
    const pickBlock = outliner.slice(
      outliner.indexOf("if (acts === 'zotero')"),
      outliner.indexOf("if (acts === 'zotero')") + 500,
    );
    assert.match(pickBlock, /picked\.created\)\s*callbacks\.onPageKnown/);
  });

  it('callbacksFor implementa onPageKnown actualizando el índice de páginas', () => {
    // El callback debe agregar la página al array `pages` y persistirla.
    const callbackBlock = main.slice(
      main.indexOf('onPageKnown:'),
      main.indexOf('onPageKnown:') + 300,
    );
    assert.match(callbackBlock, /pages\.some\(\(one\) => one\.id === id\)/);
    assert.match(callbackBlock, /held\.keepIndex\(pages\)/);
  });
});

describe('/zotero muestra el fallo de red', () => {
  it('bringItem tiene un .catch que muestra el error en el estado', () => {
    const takeBlock = servicePage.slice(
      servicePage.indexOf('const take ='),
      servicePage.indexOf('const take =') + 800,
    );
    assert.match(takeBlock, /\.catch\(\(\)/);
    assert.match(takeBlock, /sin conexión con el servidor/);
  });

  it('el .catch no deja la promesa rechazada sin manejar', () => {
    // Antes del fix, bringItem no tenía .catch y un error de red dejaba
    // el picker colgado en "trayendo…" sin salida.
    const before = servicePage.indexOf('api.bringItem');
    const after = servicePage.indexOf('};', before);
    const segment = servicePage.slice(before, after);
    assert.match(segment, /\.catch\(/);
  });
});
