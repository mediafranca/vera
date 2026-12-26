import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const guide = readFileSync(new URL('../../../docs/conectar-una-ia.md', import.meta.url), 'utf8');

test('la guía describe el recorrido OAuth gobernado y el contexto acotado', () => {
  assert.match(guide, /Configuración → Atención/);
  assert.match(guide, /vera_quien_soy/);
  assert.match(guide, /vera_contexto/);
  assert.match(guide, /modelcontextprotocol\.io\/specification\/2026-07-28\/basic\/authorization/);
  assert.doesNotMatch(guide, /OAuth todavía necesitan M6|OAuth\.\*Es M6|Esto bloquea ChatGPT/);
});
