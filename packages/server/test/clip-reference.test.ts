import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normaliseWebUrl, propertiesForClip, readClipReference } from '../src/clip-reference.ts';

describe('Vera Clip reference envelope', () => {
  it('normaliza una referencia académica completa', () => {
    const reference = readClipReference({ reference: {
      kind: 'academic-article', title: 'A paper', url: 'https://journal.example/paper?utm_source=x',
      canonicalUrl: 'https://journal.example/paper', authors: ['Ada Lovelace', 'Alan Kay'],
      publication: 'Journal', publisher: 'Press', publishedAt: '2026-10-01',
      doi: 'https://doi.org/10.1234/ABC', abstract: 'Abstract', keywords: ['HCI', 'HCI', 'PKM'],
      language: 'en', accessedAt: '2026-12-12T12:34:56Z',
    } }, { title: 'Fallback', url: 'https://fallback.example', capturedAt: '2026-12-12T12:00:00Z' });
    assert.deepEqual(reference, {
      kind: 'academic-article', title: 'A paper', url: 'https://journal.example/paper',
      canonicalUrl: 'https://journal.example/paper', authors: ['Ada Lovelace', 'Alan Kay'],
      publication: 'Journal', publisher: 'Press', publishedAt: '2026-10-01', doi: '10.1234/ABC',
      abstract: 'Abstract', keywords: ['HCI', 'PKM'], language: 'en',
      accessedAt: '2026-12-12T12:34:56.000Z', identity: 'doi:10.1234/abc',
    });
  });

  it('convierte una envoltura anterior en referencia web sin romper clientes instalados', () => {
    const reference = readClipReference({}, {
      title: 'A page', url: 'https://example.com/story?utm_campaign=x&a=2#fragment',
      capturedAt: '2026-12-12T12:00:00Z',
    });
    assert.equal(reference.kind, 'web-page');
    assert.equal(reference.canonicalUrl, 'https://example.com/story?a=2');
    assert.equal(reference.identity, 'url:https://example.com/story?a=2');
  });

  it('proyecta la referencia a la ontología portable del corpus', () => {
    const reference = readClipReference({ reference: {
      kind: 'web-page', title: 'A page', url: 'https://example.com', authors: ['A. Person'],
      keywords: ['design'], accessedAt: '2026-12-12T12:00:00Z',
    } }, { title: 'Fallback', url: 'https://fallback.example', capturedAt: '2026-12-12T12:00:00Z' });
    const properties = new Map(propertiesForClip(reference, 'tipo').map((one) => [one.key, one.value]));
    assert.equal(properties.get('tipo'), 'Referencia');
    assert.equal(properties.get('clase'), 'página web');
    assert.equal(properties.get('fuente'), 'vera-clip');
    assert.equal(properties.get('autor'), 'A. Person');
    assert.equal(properties.get('palabra clave'), 'design');
    assert.equal(properties.get('consultado'), '2026-12-12T12:00:00.000Z');
  });

  it('permite que la persona clasifique la página sin perder su procedencia web', () => {
    const reference = readClipReference({}, {
      title: 'MediaFranca', url: 'https://mediafranca.net', capturedAt: '2026-12-20T12:00:00Z',
    });
    const properties = new Map(propertiesForClip(reference, 'tipo', 'Organización').map((one) => [one.key, one.value]));
    assert.equal(properties.get('tipo'), 'Organización');
    assert.equal(properties.get('fuente'), 'vera-clip');
    assert.equal(properties.get('clase'), 'página web');
  });

  it('elimina parámetros de seguimiento pero conserva los semánticos', () => {
    assert.equal(
      normaliseWebUrl('https://example.com/a/?b=2&utm_source=x&a=1#part'),
      'https://example.com/a?a=1&b=2',
    );
  });
});

