import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  appendSeparatedDraft,
  normalizeSeparated,
  replaceSeparated,
  separatedQuery,
} from '../src/fields.ts';

describe('autocompletado de respuestas separadas', () => {
  it('busca sólo el concepto situado junto al cursor', () => {
    assert.equal(separatedQuery('diseño, mem, soberanía', 11, ','), 'mem');
  });

  it('sustituye un concepto sin borrar los demás', () => {
    assert.deepEqual(replaceSeparated('diseño, mem, soberanía', 11, 'memoria', ','), {
      value: 'diseño, memoria, soberanía',
      cursor: 15,
    });
  });

  it('completa el concepto nuevo escrito después de una coma', () => {
    assert.deepEqual(replaceSeparated('diseño, hyp', 11, 'Hypomnemata', ','), {
      value: 'diseño, Hypomnemata',
      cursor: 19,
    });
  });

  it('abre al final un hueco nuevo y no concatena el título con el valor anterior', () => {
    assert.equal(
      appendSeparatedDraft('Pontificia Universidad Católica de Valparaíso', ','),
      'Pontificia Universidad Católica de Valparaíso, ',
    );
  });

  it('cerrar sin llenar el hueco conserva exactamente el valor anterior', () => {
    assert.equal(
      normalizeSeparated('Pontificia Universidad Católica de Valparaíso, ', ','),
      'Pontificia Universidad Católica de Valparaíso',
    );
  });
});

describe('selección de identidades cerradas', () => {
  it('usa un select y conserva como sólo lectura una identidad histórica ausente', () => {
    const source = readFileSync(new URL('../src/fields.ts', import.meta.url), 'utf8');
    assert.match(source, /export function selectInPlace/);
    assert.match(source, /document\.createElement\('select'\)/);
    assert.match(source, /identidad no disponible/);
  });
});

describe('jerarquía visual del autocompletado', () => {
  it('reserva ancho de lectura para el título aunque el campo sea estrecho', () => {
    const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
    assert.match(styles, /\.complete\.narrow\s*\{[^}]*min-width:\s*min\(30rem, calc\(100vw - 2rem\)\)/s);
    assert.match(styles, /\.complete-item > span:first-child\s*\{[^}]*flex:\s*1 1 auto[^}]*min-width:\s*0/s);
    assert.match(styles, /\.complete\.narrow \.complete-hint\s*\{[^}]*display:\s*none/s);
  });
});
