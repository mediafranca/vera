import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';

import {
  inspectLibrary, migrateLibrary, readLibrarySelection, uniqueLibraries, writeLibrarySelection,
} from '../src/library-location.ts';

const roots: string[] = [];
const temporary = (): string => { const root = mkdtempSync(join(tmpdir(), 'vera-library-location-')); roots.push(root); return root; };
const library = (root: string, content: string): void => {
  mkdirSync(join(root, 'data'), { recursive: true }); mkdirSync(join(root, 'objects'), { recursive: true });
  writeFileSync(join(root, 'data', 'vera.sqlite'), content); writeFileSync(join(root, 'objects', 'one'), `objeto:${content}`);
};

afterEach(() => { while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true }); });

describe('ubicación explícita de la biblioteca Desktop', () => {
  it('recuerda sólo una raíz que realmente contiene Vera', async () => {
    const root = temporary(); const valid = join(root, 'VeraData'); const selection = join(root, 'choice.json');
    library(valid, 'nueva'); await writeLibrarySelection(selection, valid);
    assert.equal(readLibrarySelection(selection), valid);
    writeFileSync(selection, JSON.stringify({ root: join(root, 'ausente') }));
    assert.equal(readLibrarySelection(selection), null);
  });

  it('enumera bibliotecas distintas por actividad sin elegir por la persona', () => {
    const root = temporary(); const first = join(root, 'Vera'); const second = join(root, 'VeraData');
    library(first, 'antigua'); library(second, 'reciente');
    const found = uniqueLibraries([first, second, first]);
    assert.equal(found.length, 2); assert.ok(found.every((one) => inspectLibrary(one.root) !== null));
  });

  it('traslada la biblioteca completa, respalda el destino y conserva el origen', async () => {
    const root = temporary(); const source = join(root, 'Downloads', 'VeraData'); const target = join(root, 'Local', 'Vera');
    library(source, 'reciente'); library(target, 'antigua');
    const result = await migrateLibrary(source, target, Date.UTC(2026, 10, 30));
    assert.ok(result.backup !== null);
    assert.equal(readFileSync(join(target, 'data', 'vera.sqlite'), 'utf8'), 'reciente');
    assert.equal(readFileSync(join(target, 'objects', 'one'), 'utf8'), 'objeto:reciente');
    assert.equal(readFileSync(join(result.backup!, 'data', 'vera.sqlite'), 'utf8'), 'antigua');
    assert.equal(readFileSync(join(source, 'data', 'vera.sqlite'), 'utf8'), 'reciente');
    assert.equal(result.files, 2);
  });
});
