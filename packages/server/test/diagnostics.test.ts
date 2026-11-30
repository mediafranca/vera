import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { appendDiagnostic, clearDiagnostics, readDiagnostics } from '../src/diagnostics.ts';

describe('registro de diagnóstico', () => {
  it('acota, ordena y oculta secretos sin mezclar el corpus', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'vera-diagnostics-')), 'diagnostics.log');
    appendDiagnostic(path, {
      at: 10,
      level: 'error',
      component: 'Servidor\nlocal',
      message: 'falló token=supersecreto\nsegunda línea',
    });
    appendDiagnostic(path, { at: 20, level: 'info', component: 'Desktop', message: 'abrió' });
    const entries = readDiagnostics(path);
    assert.equal(entries.length, 2);
    assert.equal(entries[0]?.at, 20);
    assert.equal(entries[1]?.component, 'Servidor local');
    assert.equal(entries[1]?.message, 'falló token=[oculto] segunda línea');
    assert.doesNotMatch(readFileSync(path, 'utf8'), /supersecreto/);
  });

  it('lee el registro TSV anterior y lo puede limpiar', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'vera-diagnostics-')), 'diagnostics.log');
    writeFileSync(path, '2026-11-30T12:00:00.000Z\tserver-error\tfaltó whisper.cpp\n');
    assert.deepEqual(readDiagnostics(path).map(({ level, component, message }) => ({ level, component, message })), [
      { level: 'error', component: 'server-error', message: 'faltó whisper.cpp' },
    ]);
    clearDiagnostics(path);
    assert.deepEqual(readDiagnostics(path), []);
  });
});
