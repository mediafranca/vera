export interface ClipboardOutlineItem {
  content: string;
  depth: number;
}

type ParsedLine = {
  content: string;
  indent: number;
  contentColumn: number;
  explicitBullet: boolean;
};

const indentationColumns = (source: string): number =>
  [...source].reduce((sum, character) => sum + (character === '\t' ? 4 : 1), 0);

const itemFrom = (line: string): ParsedLine | null => {
  const match = /^([ \t]*)([-+*]|\d+[.)]|[•◦▪▫●○‣⁃])([ \t]+)(.*\S.*|\S?)$/.exec(line);
  if (match === null) return null;
  const leading = match[1] ?? '';
  const marker = match[2] ?? '';
  const gap = match[3] ?? '';
  return {
    content: match[4] ?? '',
    indent: indentationColumns(leading),
    contentColumn: indentationColumns(`${leading}${marker}${gap}`),
    explicitBullet: /^[•◦▪▫●○‣⁃]$/.test(marker),
  };
};

/** Quita sólo la sangría estructural; cualquier espacio adicional sigue siendo contenido. */
const continuationFrom = (line: string, item: ParsedLine): string | null => {
  const leading = /^[ \t]*/.exec(line)?.[0] ?? '';
  const columns = indentationColumns(leading);
  if (columns <= item.indent) return null;
  const structural = Math.min(item.contentColumn, Math.max(item.indent + 1, columns));
  let consumed = 0;
  let at = 0;
  for (const character of leading) {
    if (consumed >= structural) break;
    consumed += character === '\t' ? 4 : 1;
    at += 1;
  }
  return line.slice(at);
};

const fenceFrom = (line: string): { character: '`' | '~'; length: number } | null => {
  const match = /^[ \t]*(`{3,}|~{3,})/.exec(line);
  if (match === null) return null;
  const marker = match[1] ?? '';
  return { character: marker[0] as '`' | '~', length: marker.length };
};

const closesFence = (line: string, fence: { character: '`' | '~'; length: number }): boolean => {
  const marker = line.trim();
  return marker.length >= fence.length && [...marker].every((character) => character === fence.character);
};

const isHeading = (line: string): boolean => /^[ \t]{0,3}#{1,6}[ \t]+\S/.test(line);
const isQuote = (line: string): boolean => /^[ \t]{0,3}>/.test(line);

type ParsedList = {
  items: ClipboardOutlineItem[];
  next: number;
  invalid: boolean;
  explicitSingle: boolean;
};

const listFrom = (lines: string[], start: number, depthOffset: number): ParsedList => {
  const first = itemFrom(lines[start] ?? '');
  if (first === null) return { items: [], next: start, invalid: true, explicitSingle: false };
  const baseline = first.indent;
  const levels = [baseline];
  const items: ClipboardOutlineItem[] = [];
  let previousIndent = baseline;
  let current: ParsedLine | null = null;
  let at = start;

  while (at < lines.length) {
    const line = lines[at] ?? '';
    if (line.trim() === '') {
      let next = at;
      while ((lines[next] ?? '').trim() === '') next += 1;
      const after = lines[next];
      if (after === undefined) return { items, next, invalid: false, explicitSingle: first.explicitBullet };
      if (itemFrom(after) !== null) {
        at = next;
        continue;
      }
      const continuation = current === null ? null : continuationFrom(after, current);
      if (continuation !== null) {
        current!.content += `${'\n'.repeat(next - at + 1)}${continuation}`;
        const held = items.at(-1);
        if (held !== undefined) held.content = current!.content;
        at = next + 1;
        continue;
      }
      return { items, next, invalid: false, explicitSingle: first.explicitBullet };
    }

    const item = itemFrom(line);
    if (item !== null) {
      if (item.indent < baseline) return { items, next: at, invalid: true, explicitSingle: first.explicitBullet };
      let depth = levels.indexOf(item.indent);
      if (depth < 0) {
        if (item.indent <= previousIndent) {
          return { items, next: at, invalid: true, explicitSingle: first.explicitBullet };
        }
        levels.push(item.indent);
        depth = levels.length - 1;
      } else {
        levels.length = depth + 1;
      }
      items.push({ content: item.content, depth: depth + depthOffset });
      current = item;
      previousIndent = item.indent;
      at += 1;
      continue;
    }

    const continuation = current === null ? null : continuationFrom(line, current);
    if (continuation === null) {
      // Markdown admite continuaciones perezosas sin sangría dentro del mismo
      // ítem. Sin blanco no ha empezado todavía otro párrafo independiente.
      if (current !== null && fenceFrom(line) === null && !isHeading(line) && !isQuote(line)) {
        current.content += `\n${line.trimEnd()}`;
        const held = items.at(-1);
        if (held !== undefined) held.content = current.content;
        at += 1;
        continue;
      }
      break;
    }
    current!.content += `\n${continuation}`;
    const held = items.at(-1);
    if (held !== undefined) held.content = current!.content;
    at += 1;
  }

  return { items, next: at, invalid: false, explicitSingle: first.explicitBullet };
};

/**
 * Divide el portapapeles por unidades Markdown sin pedirle sentido a una IA.
 *
 * Los blancos separan párrafos; cada ítem de lista conserva su profundidad; un
 * título, una cita o un cercado forman su propio bloque. Una sola unidad sigue
 * por el pegado ordinario para no convertir cada salto de línea visual en una
 * decisión estructural.
 */
export function parseOutlineClipboard(text: string): ClipboardOutlineItem[] | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  while (lines[0]?.trim() === '') lines.shift();
  while (lines.at(-1)?.trim() === '') lines.pop();
  if (lines.length === 0) return null;

  const outline: ClipboardOutlineItem[] = [];
  let at = 0;
  let previousKind: 'paragraph' | 'list' | 'other' | null = null;
  let singleExplicitBullet = false;

  while (at < lines.length) {
    let blankLines = 0;
    while ((lines[at] ?? '').trim() === '') {
      blankLines += 1;
      at += 1;
    }
    if (at >= lines.length) break;

    const line = lines[at] ?? '';
    const list = itemFrom(line);
    if (list !== null) {
      // El Markdown que Vera copia para una raíz y sus hijos no lleva una línea
      // vacía entre ambos. Con blanco, la lista abre otro tramo de nivel raíz.
      const depthOffset = blankLines === 0 && previousKind === 'paragraph'
        ? (outline.at(-1)?.depth ?? 0) + 1
        : 0;
      const parsed = listFrom(lines, at, depthOffset);
      if (parsed.invalid) return null;
      outline.push(...parsed.items);
      singleExplicitBullet ||= parsed.items.length === 1 && parsed.explicitSingle;
      at = parsed.next;
      previousKind = 'list';
      continue;
    }

    const fence = fenceFrom(line);
    if (fence !== null) {
      const start = at;
      at += 1;
      while (at < lines.length && !closesFence(lines[at] ?? '', fence)) at += 1;
      if (at < lines.length) at += 1;
      outline.push({ content: lines.slice(start, at).join('\n').trim(), depth: 0 });
      previousKind = 'other';
      continue;
    }

    if (isHeading(line)) {
      outline.push({ content: line.trim(), depth: 0 });
      at += 1;
      previousKind = 'other';
      continue;
    }

    if (isQuote(line)) {
      const start = at;
      while (at < lines.length && isQuote(lines[at] ?? '')) at += 1;
      outline.push({ content: lines.slice(start, at).join('\n').trim(), depth: 0 });
      previousKind = 'other';
      continue;
    }

    const start = at;
    at += 1;
    while (at < lines.length) {
      const candidate = lines[at] ?? '';
      if (
        candidate.trim() === '' || itemFrom(candidate) !== null ||
        fenceFrom(candidate) !== null || isHeading(candidate) || isQuote(candidate)
      ) break;
      at += 1;
    }
    outline.push({ content: lines.slice(start, at).join('\n').trim(), depth: 0 });
    previousKind = 'paragraph';
  }

  if (outline.length < 2 && !singleExplicitBullet) return null;
  return outline;
}
