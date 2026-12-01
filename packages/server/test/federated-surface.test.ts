import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { listen } from '../src/server.ts';
import { verifySurfaceManifest, type SurfaceManifest } from '../src/federated-surface.ts';

const roots = [
  mkdtempSync(join(tmpdir(), 'vera-federation-source-')),
  mkdtempSync(join(tmpdir(), 'vera-federation-subscriber-')),
];
const servers: ReturnType<typeof listen>[] = [];

async function call(base: string, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, json: await response.json() as any };
}

async function constitute(base: string, label: string): Promise<SurfaceManifest> {
  const page = await call(base, '/operations', 'POST', {
    originId: `${label}:page`,
    change: { kind: 'create_page', title: `Superficie ${label}`, visibility: 'private' },
  });
  assert.equal(page.status, 201, JSON.stringify(page.json));
  const pageId = page.json.subjectId as string;
  assert.equal((await call(base, '/operations', 'POST', {
    originId: `${label}:property`,
    change: { kind: 'set_property', page: pageId, propertyKey: 'espacio', propertyValue: 'piloto' },
  })).status, 201);
  assert.equal((await call(base, '/shared-spaces', 'POST', {
    name: 'Piloto', slug: 'piloto', selectorKey: 'espacio', selectorValue: 'piloto',
  })).status, 201);
  const manifest = await call(base, '/shared-spaces/piloto/manifest');
  assert.equal(manifest.status, 200, JSON.stringify(manifest.json));
  assert.equal(verifySurfaceManifest(manifest.json as SurfaceManifest), true);
  return manifest.json as SurfaceManifest;
}

before(() => {
  servers.push(
    listen({ port: 4391, databasePath: join(roots[0]!, 'vera.sqlite'), objectsRoot: join(roots[0]!, 'objects'),
      owner: { id: 'participant:source-owner', name: 'Fuente' } }),
    listen({ port: 4392, databasePath: join(roots[1]!, 'vera.sqlite'), objectsRoot: join(roots[1]!, 'objects'),
      owner: { id: 'participant:subscriber-owner', name: 'Suscriptora' } }),
  );
});

after(async () => {
  await Promise.all(servers.map((server) => server.close()));
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe('banco reproducible de dos VERAs para F1', () => {
  it('mantiene identidades de fuente distintas en bases, almacenes y puertos separados', async () => {
    const source = await constitute('http://127.0.0.1:4391', 'fuente');
    const subscriber = await constitute('http://127.0.0.1:4392', 'suscriptora');
    assert.match(source.source.instance, /^vera:[0-9a-f-]{36}$/);
    assert.match(subscriber.source.instance, /^vera:[0-9a-f-]{36}$/);
    assert.notEqual(source.source.instance, subscriber.source.instance);
    assert.notEqual(source.digest.value, subscriber.digest.value);
    assert.equal(source.pages.length, 1);
    assert.equal(subscriber.pages.length, 1);
  });
});
