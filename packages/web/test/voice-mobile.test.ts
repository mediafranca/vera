import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const voice = readFileSync(new URL('../src/voice.ts', import.meta.url), 'utf8');
const block = readFileSync(new URL('../src/audio-block.ts', import.meta.url), 'utf8');
const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../src/settings.ts', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

describe('grabación móvil', () => {
  it('instala las fronteras de cierre antes de iniciar MediaRecorder', () => {
    assert.ok(voice.indexOf("recorder.addEventListener('stop', finish)") < voice.indexOf('recorder.start(1000)'));
    assert.ok(voice.indexOf("track.addEventListener('ended', requestFinish)") < voice.indexOf('recorder.start(1000)'));
  });

  it('espera el vaciado final cuando el teléfono retira la pista', () => {
    assert.match(voice, /track\.addEventListener\('ended', requestFinish\)/);
    assert.match(voice, /setTimeout\(finish, 2_000\);[\s\S]*recorder\.stop\(\)/);
    assert.doesNotMatch(voice, /track\.addEventListener\('ended', finish\)/);
  });

  it('nunca intenta registrar un blob móvil vacío', () => {
    assert.match(block, /if \(audio\.size === 0\)[\s\S]*handlers\.onSettled\(\)/);
    assert.match(outliner, /if \(audio\.size === 0\) throw new Error/);
  });

  it('el micrófono superior habla en el cursor por el mismo camino que /audio', () => {
    assert.match(outliner, /export function speakAtCursor\(\): boolean/);
    assert.match(outliner, /cursorSpeakers\.get\(editor\)\?\.\(\)/);
    assert.match(main, /insertVoice\.addEventListener\('pointerdown',[\s\S]*event\.preventDefault\(\)/);
    assert.match(main, /if \(!speakAtCursor\(\)\) notice\('Pon el cursor/);
    assert.doesNotMatch(main, /const block = await startDay\(today\(\)\);[\s\S]*speakInto\(block, today\(\)\)/);
  });

  it('oculta el micrófono hasta que la voz esté activada y reacciona a su configuración', () => {
    assert.match(html, /id="insert-voice"[\s\S]*hidden/);
    assert.match(main, /voiceControl\.enabled/);
    assert.match(main, /api\.voiceConfiguration\(\)/);
    assert.match(main, /speechToText: state\.speechToText\.effective/);
    assert.match(main, /vera:voice-configuration/);
    assert.match(main, /t\('shell\.recordAudioToTranscribe'\)/);
    assert.match(main, /t\('shell\.recordAudio'\)/);
    assert.match(settings, /new CustomEvent\('vera:voice-configuration'/);
  });

  it('ofrece parlantes sólo cuando hablar está activado y comprobado', () => {
    assert.match(main, /textToSpeech: state\.textToSpeech\.effective/);
    assert.match(main, /dataset\['textToSpeech'\] = String\(voiceControl\.enabled && voiceControl\.textToSpeech\)/);
    assert.match(settings, /textToSpeech: state\.textToSpeech\.effective/);
    assert.match(styles, /:root:not\(\[data-text-to-speech='true'\]\)[\s\S]*\.read-page,[\s\S]*\.read-block,[\s\S]*\.librarian-conversation-read/);
  });
});
