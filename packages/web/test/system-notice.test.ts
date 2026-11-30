import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

describe('avisos y trabajo sin interrumpir la lectura', () => {
  it('lleva los avisos del espacio y del outliner al mismo componente', () => {
    assert.match(outliner, /systemNotice as toast/);
    assert.match(main, /function notice\(message: string\)[\s\S]*?systemNotice\(message\)/);
  });

  it('sondea al bibliotecario sin recomponer la página cada tres segundos', () => {
    const polling = outliner.match(/if \(active\.length > 0\)[\s\S]*?\n  }, 3_000\);/)?.[0] ?? '';
    assert.match(polling, /showLibrarianTurns\(container, page, callbacks\)/);
    assert.doesNotMatch(polling, /callbacks\.onReload/);
  });

  it('pide dentro de Vera y comunica el trabajo en el botón estable de conversación', () => {
    const asking = outliner.slice(outliner.indexOf('async function askLibrarian('), outliner.indexOf('function librarianDialogHeader('));
    assert.doesNotMatch(asking, /window\.prompt/);
    assert.match(outliner, /dialog\.className = 'librarian-dialog librarian-request-dialog'/);
    assert.match(outliner, /querySelector<HTMLButtonElement>\('#librarian'\)/);
    assert.match(outliner, /api\.librarianActivity\(\)/);
    assert.match(outliner, /activity\.classList\.add\('librarian-active'\)/);
    assert.match(outliner, /activity\.classList\.remove\('librarian-active'\)/);
    assert.match(outliner, /Number\(b\.status === 'working'\) - Number\(a\.status === 'working'\)/);
    assert.match(outliner, /abrir conversación/);
    assert.doesNotMatch(outliner, /librarianOverlayCorners|Reubicar/);
    assert.doesNotMatch(outliner, /className = 'librarian-activity'/);
    assert.match(styles, /#librarian\.librarian-active \.icon[\s\S]*?animation: librarian-mark-pulse/);
    assert.match(styles, /#librarian\.librarian-active \{[\s\S]*?box-shadow:/);
    assert.match(styles, /@keyframes librarian-mark-pulse/);
    assert.match(styles, /prefers-reduced-motion[\s\S]*?#librarian\.librarian-active \.icon \{ animation: none; \}/);
    assert.match(main, /if \(!librarianButton\.classList\.contains\('librarian-active'\)\)/);
  });

  it('presenta la conversación durable como un hilo acumulado y copiable', () => {
    assert.match(outliner, /export async function openLibrarianConversation/);
    assert.match(outliner, /api\.librarianConversation\(undefined, initialScope\)/);
    assert.match(outliner, /className = 'librarian-conversation-stream'/);
    assert.match(outliner, /const openContextReceipts = new Set<string>\(\)/);
    assert.match(outliner, /activity\.textContent = isWorking \? 'Trabajando' : ''/);
    assert.match(outliner, /stop\.textContent|Detener/);
    assert.match(outliner, /if \(surface\.isConnected\) void refresh\(\)/);
    assert.match(outliner, /stream\.scrollTop = stream\.scrollHeight/);
    assert.match(outliner, /copyText\(text, toast\)/);
    assert.match(outliner, /event\.key === 'Enter' && !event\.shiftKey/);
    assert.match(outliner, /api\.librarianConversations\(\)/);
    assert.match(outliner, /api\.askLibrarian/);
    assert.match(outliner, /startRecording\(\)/);
    assert.match(outliner, /voice\.transcript\(captured\.id\)/);
    assert.match(outliner, /request\.events/);
    assert.match(outliner, /said\.innerHTML = renderMarkdown\(text, markdownOptions\)/);
    assert.match(outliner, /wireReadingButton\([\s\S]*?speechText\(text, markdownOptions\)/);
    assert.match(outliner, /composerShell\.append\(composer, audioMeter, microphone\)/);
    assert.match(outliner, /audioMeterTick = window\.setInterval\(\(\) =>/);
    assert.match(outliner, /Math\.sqrt\(started\.level\(\)\)/);
    assert.match(outliner, /audioMeter\.setAttribute\('aria-valuenow', String\(level\)\)/);
    assert.match(styles, /\.librarian-conversation-composer/);
    assert.match(styles, /\.librarian-conversation-composer-shell \.librarian-conversation-microphone/);
    assert.match(styles, /\.librarian-conversation-audio-meter\.recording \{ display: block; \}/);
    assert.match(outliner, /Resolver directamente esta vez/);
    assert.match(outliner, /dialecticBypass: true/);
    assert.match(outliner, /request\.dialectic\?\.status === 'open'/);
  });

  it('deja las respuestas terminadas como bloques editables y no monta una copia auxiliar', () => {
    assert.doesNotMatch(outliner, /function librarianTurn\(/);
    assert.doesNotMatch(outliner, /className = 'librarian-reply'/);
    assert.doesNotMatch(styles, /\.librarian-turn\b|\.librarian-reply\b/);
    assert.match(outliner, /Las respuestas terminadas son contenido del grafo/);
  });

  it('hace respirar el perímetro completo de los renders pendientes', () => {
    const pending = styles.match(/\.block:is\(\.rich-pending, \.rich-native-pending\)[\s\S]*?@media \(prefers-reduced-motion/)?.[0] ?? '';
    assert.match(pending, /border: 2px solid var\(--warm\)/);
    assert.match(pending, /border-color:/);
    assert.doesNotMatch(pending, /border-inline-start/);
  });
});
