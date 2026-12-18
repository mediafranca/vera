import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  DEFAULT_LOCALE,
  formatNumber,
  locale,
  messages,
  setLocale,
  t,
} from '../src/i18n.ts';

afterEach(() => setLocale(DEFAULT_LOCALE));

describe('internacionalización español–inglés', () => {
  it('cada clave conserva paridad y textos no vacíos', () => {
    for (const [key, message] of Object.entries(messages)) {
      assert.ok(message['es-CL'].trim(), `${key} carece de castellano`);
      assert.ok(message.en.trim(), `${key} carece de inglés`);
    }
  });

  it('cambia el idioma efectivo y sustituye variables sin tocar los datos', () => {
    setLocale('en');
    assert.equal(locale(), 'en');
    assert.equal(t('federation.replicaOf', { page: 'Persona', source: 'Paul' }), 'Persona · replica from Paul');
    assert.equal(formatNumber(1234.5), '1,234.5');

    setLocale('es-CL');
    assert.equal(t('federation.replicaOf', { page: 'Persona', source: 'Paul' }), 'Persona · réplica de Paul');
    assert.equal(formatNumber(1234.5), '1.234,5');
  });

  it('no ofrece un tercer idioma accidentalmente', () => {
    setLocale('fr' as never);
    assert.equal(locale(), DEFAULT_LOCALE);
  });

  it('cada traducción declarativa del shell apunta a una clave del catálogo', async () => {
    const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
    const declared = [...html.matchAll(/data-i18n(?:-title|-aria|-placeholder)?="([^"]+)"/g)]
      .map((match) => match[1] ?? '');
    assert.ok(declared.length > 20);
    for (const key of declared) assert.ok(key in messages, `falta la clave ${key}`);
  });
});
