export type ClipReferenceKind = 'web-page' | 'academic-article';

export interface ClipReference {
  kind: ClipReferenceKind;
  title: string;
  url: string;
  canonicalUrl: string;
  authors: string[];
  publication: string | null;
  publisher: string | null;
  publishedAt: string | null;
  doi: string | null;
  abstract: string | null;
  keywords: string[];
  language: string | null;
  accessedAt: string;
  identity: string;
}

const text = (value: unknown, maximum = 4_096): string | null => {
  if (typeof value !== 'string') return null;
  const one = value.replace(/\s+/g, ' ').trim();
  return one === '' || one.length > maximum ? null : one;
};

const list = (value: unknown, maximum = 100): string[] => {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of value.slice(0, maximum)) {
    const one = text(entry, 1_000);
    if (one === null) continue;
    const key = one.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(one);
  }
  return out;
};

export function normaliseDoi(value: unknown): string | null {
  const one = text(value, 1_000);
  if (one === null) return null;
  const doi = one.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '').trim();
  return /^10\.\d{4,9}\/[\S]+$/i.test(doi) ? doi : null;
}

export function normaliseWebUrl(value: string): string {
  const url = new URL(value);
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^(?:utm_.+|fbclid|gclid|mc_cid|mc_eid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString();
}

export function readClipReference(
  body: Record<string, unknown>,
  fallback: { title: string; url: string; capturedAt: string },
): ClipReference {
  const raw = body.reference !== null && typeof body.reference === 'object' && !Array.isArray(body.reference)
    ? body.reference as Record<string, unknown>
    : {};
  const kind: ClipReferenceKind = raw.kind === 'academic-article' ? 'academic-article' : 'web-page';
  const title = text(raw.title) ?? fallback.title;
  const sourceUrl = text(raw.canonicalUrl) ?? text(raw.url) ?? fallback.url;
  const canonicalUrl = normaliseWebUrl(sourceUrl);
  const doi = normaliseDoi(raw.doi);
  const accessed = text(raw.accessedAt) ?? fallback.capturedAt;
  const accessedAt = new Date(accessed).toISOString();
  return {
    kind,
    title,
    url: normaliseWebUrl(text(raw.url) ?? fallback.url),
    canonicalUrl,
    authors: list(raw.authors),
    publication: text(raw.publication),
    publisher: text(raw.publisher),
    publishedAt: text(raw.publishedAt),
    doi,
    abstract: text(raw.abstract, 100_000),
    keywords: list(raw.keywords),
    language: text(raw.language, 100),
    accessedAt,
    identity: doi === null ? `url:${canonicalUrl}` : `doi:${doi.toLocaleLowerCase()}`,
  };
}

export function propertiesForClip(
  reference: ClipReference,
  kindKey: string,
  pageKind = 'Referencia',
): Array<{ key: string; value: string }> {
  const pairs: Array<[string, string | null]> = [
    [kindKey, pageKind],
    ['fuente', 'vera-clip'],
    ['clip', reference.identity],
    ['clase', reference.kind === 'academic-article' ? 'artículo académico' : 'página web'],
    ['autor', reference.authors.length === 0 ? null : reference.authors.join(', ')],
    ['fecha', reference.publishedAt],
    ['publicación', reference.publication],
    ['editorial', reference.publisher],
    ['doi', reference.doi],
    ['url', reference.canonicalUrl],
    ['consultado', reference.accessedAt],
    ['palabra clave', reference.keywords.length === 0 ? null : reference.keywords.join(', ')],
    ['idioma', reference.language],
    ['resumen', reference.abstract],
  ];
  return pairs
    .filter((pair): pair is [string, string] => pair[1] !== null && pair[1] !== '')
    .map(([key, value]) => ({ key, value }));
}

