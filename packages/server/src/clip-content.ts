import type { Change, VeraGraph } from '@vera/core';
import { parseMarkdownDocument } from '@vera/importer/document';

/** Each gesture appends a dated subtree; source identity belongs to its page. */
export function clipContentChanges(
  graph: VeraGraph,
  input: { page: string; root: string; origin: string; content: string; kind: 'selection' | 'article'; capturedAt: string; url: string; sourceTitle: string },
): { changes: Array<{ originId: string; change: Change }> } | { error: string; status: number } {
  // A synthetic document title keeps the source's first H1 in the captured body.
  const pieces = parseMarkdownDocument(`# Captura\n\n${input.content}`).pieces;
  if (pieces.length > 500) return { status: 413, error: 'la captura supera 500 bloques; captura una sección más pequeña' };
  if (pieces.length === 0) return { status: 422, error: 'la captura no contiene bloques con texto' };
  const changes: Array<{ originId: string; change: Change }> = [];
  const add = (change: Change): void => { changes.push({ originId: `${input.origin}:content:${changes.length}`, change }); };
  const label = input.kind === 'article' ? 'Artículo completo' : 'Selección';
  const capture = input.root.replace(/:(?:body|fragment)$/, '');
  add({ kind: 'create_block', stableId: input.root, page: input.page, parent: null,
    position: graph.blocksOf(input.page).filter((block) => block.parent === null).length,
    content: `${label} · ${input.capturedAt}` });
  add({ kind: 'create_block', stableId: `${capture}:source`,
    page: input.page, parent: input.root, position: 0,
    content: `Fuente: ${input.url} · captura de ${input.kind === 'selection' ? 'selección' : 'artículo'} · ${input.capturedAt}` });
  add({ kind: 'create_block', stableId: `${capture}:source-title`,
    page: input.page, parent: input.root, position: 1,
    content: `Título original: ${input.sourceTitle}` });
  const parents: string[] = [];
  const positions = new Map<string, number>([[input.root, 2]]);
  for (const [index, piece] of pieces.entries()) {
    parents.length = Math.min(piece.depth, parents.length);
    const parent = parents.at(-1) ?? input.root;
    const position = positions.get(parent) ?? 0;
    positions.set(parent, position + 1);
    const id = `${input.root}:${index}`;
    add({ kind: 'create_block', stableId: id, page: input.page, parent, position, content: piece.content });
    parents.push(id);
  }
  return { changes };
}
