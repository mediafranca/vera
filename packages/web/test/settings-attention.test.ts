import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const settings = readFileSync(new URL('../src/settings.ts', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const api = readFileSync(new URL('../src/api.ts', import.meta.url), 'utf8');

describe('centro de atención', () => {
  it('deriva decisiones vivas sin convertirlas en actividad', () => {
    assert.match(api, /attention: \(\) => json<AttentionView>\('\/attention'\)/);
    assert.match(settings, /function attentionCenter\(handlers: SettingsHandlers\)/);
    assert.match(settings, /head\.append\(attentionCenter\(handlers\)\)/);
    assert.match(settings, /Nada requiere una decisión/);
  });

  it('lleva cada solicitud OAuth a la ceremonia existente y no aprueba desde un atajo', () => {
    assert.match(settings, /attend\.href = request\.consentPath/);
    assert.match(settings, /ChatGPT|quiere entrar por OAuth/);
    assert.doesNotMatch(settings, /approveOAuth|decideOAuth/);
  });

  it('reúne cambios compartidos y divergencias federadas sin inundar la bandeja', () => {
    assert.match(settings, /attention\.shared\.recent/);
    assert.match(settings, /attention\.shared\.total > attention\.shared\.recent\.length/);
    assert.match(settings, /attention\.federation/);
    assert.match(styles, /\.settings-attention-panel/);
  });
});
