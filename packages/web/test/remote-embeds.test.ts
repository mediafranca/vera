import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  forgetEmbedHost,
  rememberEmbedHost,
  rememberedEmbedHosts,
  type EmbedPreferenceStore,
} from '../src/remote-embeds.ts';

function memory(): EmbedPreferenceStore {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
}

describe('preferencia local de incrustaciones', () => {
  it('recuerda y olvida por servidor sin escribir en el corpus', () => {
    const storage = memory();
    rememberEmbedHost('Video.Ejemplo.cl', storage);
    rememberEmbedHost('mapas.ejemplo.cl', storage);
    assert.deepEqual([...rememberedEmbedHosts(storage)].sort(), ['mapas.ejemplo.cl', 'video.ejemplo.cl']);
    forgetEmbedHost('VIDEO.ejemplo.cl', storage);
    assert.deepEqual([...rememberedEmbedHosts(storage)], ['mapas.ejemplo.cl']);
  });

  it('descarta una preferencia ilegible en vez de concederla', () => {
    const storage: EmbedPreferenceStore = {
      getItem: () => '{roto',
      setItem: () => undefined,
    };
    assert.deepEqual([...rememberedEmbedHosts(storage)], []);
  });

  it('crea el src sólo dentro del gesto de activación', () => {
    const source = readFileSync(new URL('../src/remote-embeds.ts', import.meta.url), 'utf8');
    const activation = source.slice(source.indexOf('export function activateRemoteEmbed'), source.indexOf('/** Conecta puertas'));
    assert.match(activation, /frame\.src = src/);
    assert.match(source, /show\?\.addEventListener\('click'/);
    assert.match(source, /remembered\.has\(host\.toLowerCase\(\)\)/);
  });
});

