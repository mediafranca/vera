import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
const source = readFileSync(new URL('../src/attachment-dialog.ts', import.meta.url), 'utf8');
const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');
describe('adjuntar desde biblioteca o archivo nuevo', () => {
  it('consulta el catálogo y permite buscar y reutilizar sin volver a subir', () => {
    assert.match(source, /api.media\(\)/);
    assert.match(source, /Buscar archivos existentes/);
    assert.match(source, /callbacks.select\(asset\)/);
    assert.match(source, /Subir archivo nuevo/);
    assert.match(source, /picker\.click\(\)/);
  });
  it('conserva el editor durante la elección y comparte la inserción portable', () => {
    assert.match(outliner, /if \(acts === 'adjuntar' \|\| acts === 'imagen'\) \{\s*choosingAttachment = true;\s*openAttachmentDialog/s);
    assert.match(outliner, /select: \(asset\) => insertAttachment/);
    assert.match(outliner, /close: \(\) => \{ choosingAttachment = false; editor.focus\(\)/);
  });
});


it('sustituye el borrador del comando por el resultado antes de confirmar', () => {
  assert.match(outliner, /session.type\(editor.value\);\s*\/\/ El comando consumido[\s\S]*?preserveDraft\(\);\s*closeList\(\)/);
  assert.match(outliner, /editor.setRangeText\(separated[\s\S]*?session.type\(editor.value\);[\s\S]*?preserveDraft\(\);[\s\S]*?await flush\(session.pending\(\)\)/);
});
