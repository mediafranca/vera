import { createHash } from 'node:crypto';

import type { VeraGraph } from '@vera/core';
import { mediaReferences, type Store } from '@vera/store';

import { pageBelongsToSharedSpace, type SharedSpace } from './shared-spaces.ts';

export const SURFACE_MANIFEST_FORMAT = 'vera.surface-manifest';
export const SURFACE_MANIFEST_VERSION = 1;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
const lexical = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;

export interface SurfaceManifest {
  format: typeof SURFACE_MANIFEST_FORMAT;
  version: typeof SURFACE_MANIFEST_VERSION;
  source: { instance: string; graph: string; library: string };
  surface: {
    id: string; slug: string; name: string; status: 'active' | 'withdrawn'; entryPoint: string | null;
    selection: { combination: 'any' | 'all'; criteria: { key: string; value: string }[]; manualPages: string[] };
    redistribution: 'not_granted';
    withdrawal: 'source_may_withdraw';
  };
  revision: { cursor: number; operation: string | null };
  pages: {
    id: string; title: string; visibility: 'private' | 'public'; revision: string | null;
    blocks: { id: string; parent: string | null; position: number; revision: string | null; authoredBy: string | null }[];
  }[];
  authors: { id: string; name: string; kind: 'human' | 'agent' }[];
  media: { path: string; hash: string; mediaType: string; byteSize: number }[];
  operations: {
    id: string; sequence: number; subject: string; kind: string; authoredBy: string; appliedAt: number;
  }[];
  digest: { algorithm: 'sha-256'; value: string };
}

/** JSON canónico mínimo: claves ordenadas, arrays conservados y ningún dato volátil. */
export function canonicalJson(value: Json): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value).sort(([left], [right]) => lexical(left, right));
  return `{${entries.map(([key, held]) => `${JSON.stringify(key)}:${canonicalJson(held)}`).join(',')}}`;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Proyecta sólo el inventario verificable de una superficie. El contenido viaja
 * recién en F2; F1 fija pertenencia, revisiones, autoría y activos sin permitir
 * que una operación arrastre identificadores de fuera mediante su payload.
 */
export function surfaceManifest(input: {
  store: Store; graph: VeraGraph; space: SharedSpace; readablePages: ReadonlySet<string>;
}): SurfaceManifest {
  const { store, graph, space, readablePages } = input;
  const instance = store.db.prepare(
    'SELECT federation_id,library_name FROM instances WHERE graph_id=?',
  ).get(store.graphId) as { federation_id: string; library_name: string } | undefined;
  if (instance === undefined) throw new Error('la VERA fuente no tiene identidad de instancia');

  const selected = graph.pages()
    .filter((page) => readablePages.has(page.id) && pageBelongsToSharedSpace(graph, space, page.id))
    .sort((left, right) => lexical(left.id, right.id));
  const pageIds = new Set(selected.map((page) => page.id));
  const blocks = selected.flatMap((page) => graph.blocksOf(page.id));
  const blockIds = new Set(blocks.map((block) => block.stableId));
  const revisions = new Map<string, string>();
  for (const revision of graph.revisions()) {
    if (revision.page !== null && pageIds.has(revision.page)) revisions.set(revision.page, revision.operation);
    if (revision.block !== null && blockIds.has(revision.block)) revisions.set(revision.block, revision.operation);
  }

  const operations = graph.operations()
    .filter((operation) => pageIds.has(operation.subjectId) || blockIds.has(operation.subjectId))
    .sort((left, right) => left.sequence - right.sequence)
    .map((operation) => ({
      id: operation.id,
      sequence: operation.sequence,
      subject: operation.subjectId,
      kind: operation.submission.change.kind,
      authoredBy: operation.submission.submittedBy,
      appliedAt: operation.appliedAt,
    }));

  const authorship = new Map<string, string>();
  for (const row of store.db.prepare(
    'SELECT block_id,participant_id FROM block_authorship',
  ).all() as { block_id: string; participant_id: string }[]) {
    if (blockIds.has(row.block_id)) authorship.set(row.block_id, row.participant_id);
  }
  const authorIds = new Set<string>();
  for (const author of authorship.values()) authorIds.add(author);
  for (const operation of operations) authorIds.add(operation.authoredBy);
  const authors = [...authorIds].sort().flatMap((id) => {
    const participant = graph.participant(id);
    return participant === undefined ? [] : [{ id, name: participant.name, kind: participant.kind }];
  });

  const referenced = mediaReferences(store).filter((asset) =>
    blocks.some((block) => block.content.includes(asset.path)));
  const media = referenced.map((asset) => {
    const record = store.db.prepare('SELECT byte_size FROM media WHERE hash=?').get(asset.hash) as
      { byte_size: number } | undefined;
    if (record === undefined) throw new Error(`el medio ${asset.hash} no tiene registro`);
    return { path: asset.path, hash: asset.hash, mediaType: asset.mediaType, byteSize: record.byte_size };
  }).sort((left, right) => lexical(left.path, right.path));

  const latest = operations.at(-1) ?? null;
  const payload: Omit<SurfaceManifest, 'digest'> = {
    format: SURFACE_MANIFEST_FORMAT,
    version: SURFACE_MANIFEST_VERSION,
    source: { instance: instance.federation_id, graph: store.graphId, library: instance.library_name },
    surface: {
      id: space.id,
      slug: space.slug,
      name: space.name,
      status: space.status,
      entryPoint: space.entryPoint !== null && pageIds.has(space.entryPoint) ? space.entryPoint : null,
      selection: {
        combination: space.criterionCombination,
        criteria: space.criteria.map(({ key, value }) => ({ key, value }))
          .sort((left, right) => lexical(left.key, right.key) || lexical(left.value, right.value)),
        manualPages: space.manualPages.filter((page) => pageIds.has(page)).sort(),
      },
      redistribution: 'not_granted' as const,
      withdrawal: 'source_may_withdraw' as const,
    },
    revision: { cursor: latest?.sequence ?? 0, operation: latest?.id ?? null },
    pages: selected.map((page) => ({
      id: page.id,
      title: page.title,
      visibility: page.visibility,
      revision: revisions.get(page.id) ?? null,
      blocks: graph.blocksOf(page.id).map((block) => ({
        id: block.stableId,
        parent: block.parent,
        position: block.position,
        revision: revisions.get(block.stableId) ?? null,
        authoredBy: authorship.get(block.stableId) ?? null,
      })).sort((left, right) => lexical(left.id, right.id)),
    })),
    authors,
    media,
    operations,
  };
  const digest = sha256(canonicalJson(payload as unknown as Json));
  return { ...payload, digest: { algorithm: 'sha-256', value: digest } };
}

export function verifySurfaceManifest(manifest: SurfaceManifest): boolean {
  const { digest, ...payload } = manifest;
  return digest.algorithm === 'sha-256' && sha256(canonicalJson(payload as unknown as Json)) === digest.value;
}
