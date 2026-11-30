import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

describe('custodia Desktop del secreto de la bibliotecaria', () => {
  it('cifra el valor y sólo expone estado y reemplazo al cliente', () => {
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    const preload = readFileSync(new URL('../src/preload.ts', import.meta.url), 'utf8');
    assert.match(main, /safeStorage\.encryptString\(JSON\.stringify\(state\)\)/);
    assert.match(main, /VERA_LIBRARIAN_API_KEY/);
    assert.match(preload, /veraLibrarianSecret/);
    assert.doesNotMatch(preload, /readLibrarianSecret|apiKey:\s*\(\)/);
    assert.match(main, /const librarianSecretPath = join\(deviceRoot/);
    assert.match(main, /legacyLibrarianSecretPath/);
  });

  it('usa un relying party local válido y deja diagnóstico legible en Windows', () => {
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    assert.match(main, /LOCAL_VERA_URL = `http:\/\/localhost:/);
    assert.match(main, /diagnosticLogPath/);
    assert.match(main, /Mostrar diagnóstico…/);
    assert.match(main, /renderer-load-error/);
    assert.match(main, /renderer-gone/);
  });

  it('puede recibir la clave durante la constitución sin entregarla al corpus', () => {
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    assert.match(main, /writeLibrarianSecret\(\{ apiKey, endpoint, model \}\)/);
    assert.match(main, /installation: \{ inference, voice, inferenceEndpoint, inferenceModel \}/);
    assert.doesNotMatch(main, /installation:\s*\{[^}]*apiKey/);
  });

  it('entrega al servidor Desktop una configuración de voz persistente y diagnosticable', () => {
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    assert.match(main, /voiceConfiguration: desktopVoiceConfiguration\(\)/);
    assert.match(main, /path: voiceConfigurationPath/);
    assert.match(main, /voiceConfigurationPath = join\(deviceRoot, 'voice', 'voice\.json'\)/);
    assert.match(main, /copyFileSync\(legacyVoiceConfigurationPath, voiceConfigurationPath\)/);
    assert.match(main, /diagnoseSpeechToText/);
    assert.match(main, /diagnoseTextToSpeech/);
    assert.match(main, /transcriberDiagnosis\(\{ model: 'small' \}\)/);
    assert.match(main, /preparedVoice = \{ speechToText: true, textToSpeech: false \}/);
  });

  it('abre una biblioteca nueva en su recibo inaugural', () => {
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    assert.match(main, /startVera\('\/p\/page:starter-installation-day'\)/);
  });
});
