const DATA_IMAGE = /data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\r\n]+/gi;
const MARKDOWN_DATA_IMAGE = /!\[[^\]]*\]\(\s*data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\r\n]+\s*\)/gi;

const unique = (values: readonly string[]): string[] => [...new Set(values.map((value) => {
  const comma = value.indexOf(',');
  return comma < 0 ? value : `${value.slice(0, comma + 1)}${value.slice(comma + 1).replace(/\s+/g, '')}`;
}))];

/**
 * Algunas aplicaciones no ponen la imagen en `clipboardData.files`: entregan
 * Markdown o HTML con un `data:image/...;base64`. Ese texto es transporte, no
 * contenido de la biblioteca. Sólo lo tratamos como pegado de medios cuando el
 * portapapeles contiene exclusivamente imágenes, para no perder prosa vecina.
 */
export function clipboardDataImages(text: string, html: string): string[] {
  const textSources = text.match(DATA_IMAGE) ?? [];
  const htmlSources = html.match(DATA_IMAGE) ?? [];
  const sources = unique([...textSources, ...htmlSources]);
  if (sources.length === 0) return [];

  const remainingText = text.replace(MARKDOWN_DATA_IMAGE, '').replace(DATA_IMAGE, '').trim();
  const remainingHtml = html
    .replace(/<img\b[^>]*\bsrc=["']data:image\/[a-z0-9.+-]+;base64,[^"']+["'][^>]*>/gi, '')
    .replace(/<\/?(?:html|body|div|p|span|br)\b[^>]*>/gi, '')
    .replace(/&nbsp;/gi, ' ')
    .trim();
  if (remainingText !== '' || remainingHtml !== '') return [];
  return sources;
}

const extensionFor = (mediaType: string): string => (({
  'image/jpeg': 'jpg',
  'image/svg+xml': 'svg',
  'image/webp': 'webp',
}[mediaType] ?? mediaType.slice('image/'.length).replace(/[^a-z0-9]+/gi, '')) || 'img');

export async function filesFromClipboardDataImages(sources: readonly string[]): Promise<File[]> {
  const files: File[] = [];
  for (const [index, source] of sources.entries()) {
    try {
      const response = await fetch(source);
      const blob = await response.blob();
      if (!blob.type.startsWith('image/') || blob.size === 0) continue;
      files.push(new File([blob], `imagen-pegada-${index + 1}.${extensionFor(blob.type)}`, { type: blob.type }));
    } catch {
      // El llamador informa el fallo y conserva el editor intacto.
    }
  }
  return files;
}
