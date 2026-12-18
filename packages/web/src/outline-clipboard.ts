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

/**
 * Reconoce un outline Markdown completo, sin convertir texto ambiguo.
 *
 * Una sola viñeta puede ser prosa y una línea sin viñeta puede ser la
 * continuación de un párrafo: en ambos casos se deja actuar al portapapeles
 * ordinario. Sólo una lista inequívoca, o el formato raíz+hijos que Vera misma
 * copia, se vuelve bloques.
 */
export function parseOutlineClipboard(text: string): ClipboardOutlineItem[] | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  while (lines[0]?.trim() === '') lines.shift();
  while (lines.at(-1)?.trim() === '') lines.pop();
  if (lines.length === 0) return null;

  const firstIsHeading = itemFrom(lines[0] ?? '') === null;
  const heading = firstIsHeading ? lines.shift() ?? '' : null;
  const parsed: ParsedLine[] = [];
  let current: ParsedLine | null = null;
  let pendingBlankLines = 0;
  for (const line of lines) {
    if (line.trim() === '') {
      if (current !== null) pendingBlankLines += 1;
      continue;
    }
    const next = itemFrom(line);
    if (next !== null) {
      parsed.push(next);
      current = next;
      pendingBlankLines = 0;
      continue;
    }
    if (current === null) return null;
    const continuation = continuationFrom(line, current);
    if (continuation === null) return null;
    current.content += `${'\n'.repeat(pendingBlankLines + 1)}${continuation}`;
    pendingBlankLines = 0;
  }

  // Dos ítems hacen inequívoca una lista Markdown. Una viñeta tipográfica ya
  // es inequívoca por sí sola; un guion solitario todavía puede ser prosa.
  if (
    parsed.length === 0
    || (heading === null && parsed.length === 1 && parsed[0]?.explicitBullet !== true)
  ) return null;

  const baseline = parsed[0]?.indent ?? 0;
  if (parsed.some((item) => item.indent < baseline)) return null;
  const levels = [baseline];
  const outline: ClipboardOutlineItem[] = firstIsHeading
    ? [{ content: heading ?? '', depth: 0 }]
    : [];
  const depthOffset = firstIsHeading ? 1 : 0;
  let previousIndent = baseline;
  for (const item of parsed) {
    let depth = levels.indexOf(item.indent);
    if (depth < 0) {
      if (item.indent <= previousIndent) return null;
      levels.push(item.indent);
      depth = levels.length - 1;
    } else {
      levels.length = depth + 1;
    }
    outline.push({ content: item.content, depth: depth + depthOffset });
    previousIndent = item.indent;
  }
  return outline;
}
