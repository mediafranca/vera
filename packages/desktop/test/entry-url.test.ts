import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { desktopEntryUrl } from '../src/entry-url.ts';

describe('entrada de Vera Desktop', () => {
  it('pide el armazón de la versión instalada sin perder la ruta', () => {
    assert.equal(
      desktopEntryUrl('http://localhost:4173', '/p/page:uno', '0.10.30'),
      'http://localhost:4173/p/page:uno?fresh=0.10.30',
    );
  });

  it('conserva los parámetros propios de la ruta y reemplaza una versión vieja', () => {
    assert.equal(
      desktopEntryUrl('http://localhost:4173', '/diagnostico?panel=red&fresh=vieja', '0.10.30'),
      'http://localhost:4173/diagnostico?panel=red&fresh=0.10.30',
    );
  });
});
