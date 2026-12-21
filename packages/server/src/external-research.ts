/**
 * Lectura pública acotada para el runtime residente de Vera.
 *
 * La forma de los resultados, el proveedor DuckDuckGo y los cercos de red
 * adaptan patrones de OpenClaw v2026.11.13 (MIT):
 * https://github.com/openclaw/openclaw/tree/v2026.11.13
 * Vera conserva aquí un contrato pequeño y propio; no depende del runtime ni
 * de la identidad de OpenClaw.
 */
import { createHash, randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

import type { ParticipantId } from '@vera/core';
import type { Store } from '@vera/store';
import type { Response as UndiciResponse } from 'undici';

const SEARCH_ENDPOINT = 'https://html.duckduckgo.com/html';
const USER_AGENT = 'Vera/0.10 external-research (+https://vera.mediafranca.net)';
const MAX_REDIRECTS = 3;
const MAX_RESPONSE_BYTES = 750_000;
const MAX_EXTRACTED_CHARACTERS = 48_000;
const MAX_SEARCH_RESULTS = 10;
const REQUEST_TIMEOUT_MS = 25_000;

export interface ExternalResearchContext {
  request: string;
  librarian: ParticipantId;
  requestedBy: ParticipantId;
  purpose: string;
}

export interface ExternalSearchResult {
  title: string;
  url: string;
  snippet: string;
  siteName?: string;
}

export interface ExternalSearchOutput {
  provider: 'duckduckgo' | 'parallel-free';
  query: string;
  results: ExternalSearchResult[];
  searchedAt: string;
  receipt: string;
  externalContent: { untrusted: true; source: 'web_search' };
}

export interface ExternalRetrievalOutput {
  requestedUrl: string;
  finalUrl: string | null;
  status: 'retrieved' | 'blocked' | 'unsupported' | 'failed';
  mediaType: string | null;
  title: string | null;
  content: string;
  digest: string | null;
  retrievedAt: string;
  receipt: string;
  diagnostic?: string;
  externalContent: { untrusted: true; source: 'web_fetch' };
}

export function parseDuckDuckGoResults(html: string, count = 8): ExternalSearchResult[] {
  const wanted = Math.max(1, Math.min(MAX_SEARCH_RESULTS, Math.trunc(count)));
  const results: ExternalSearchResult[] = [];
  const resultRegex = /<a\b(?=[^>]*\bclass="[^"]*\bresult__a\b[^"]*")([^>]*)>([\s\S]*?)<\/a>/gi;
  const nextResultRegex = /<a\b(?=[^>]*\bclass="[^"]*\bresult__a\b[^"]*")[^>]*>/i;
  const snippetRegex = /<a\b(?=[^>]*\bclass="[^"]*\bresult__snippet\b[^"]*")[^>]*>([\s\S]*?)<\/a>/i;
  for (const match of html.matchAll(resultRegex)) {
    const rawUrl = /\bhref="([^"]*)"/i.exec(match[1] ?? '')?.[1] ?? '';
    const tail = html.slice((match.index ?? 0) + match[0].length);
    const next = tail.search(nextResultRegex);
    const snippet = snippetRegex.exec(next >= 0 ? tail.slice(0, next) : tail)?.[1] ?? '';
    let href = decodeHtmlEntities(rawUrl);
    try {
      const redirect = new URL(href.startsWith('//') ? `https:${href}` : href);
      href = redirect.searchParams.get('uddg') ?? redirect.toString();
      publicHttpUrl(href);
    } catch { continue; }
    const title = stripHtml(match[2] ?? '');
    if (title === '') continue;
    const siteName = URL.parse(href)?.hostname.replace(/^www\./, '');
    results.push({
      title, url: href, snippet: stripHtml(snippet),
      ...(siteName === undefined ? {} : { siteName }),
    });
    if (results.length >= wanted) break;
  }
  return results;
}

const decodeHtmlEntities = (value: string): string => value.replace(
  /&(?:amp|lt|gt|quot|apos|#39|nbsp|ndash|mdash|hellip|#\d+|#x[0-9a-f]+);/gi,
  (entity) => {
    const named: Record<string, string> = {
      '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&#39;': "'",
      '&nbsp;': ' ', '&ndash;': '–', '&mdash;': '—', '&hellip;': '…',
    };
    const lowered = entity.toLowerCase();
    if (named[lowered] !== undefined) return named[lowered]!;
    const hexadecimal = /^&#x([0-9a-f]+);$/i.exec(entity)?.[1];
    const decimal = /^&#(\d+);$/.exec(entity)?.[1];
    const point = hexadecimal === undefined ? Number(decimal) : Number.parseInt(hexadecimal, 16);
    return Number.isSafeInteger(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity;
  },
);

const stripHtml = (value: string): string => decodeHtmlEntities(
  value.replace(/<\/?b\b[^>]*>/gi, '').replace(/<[^>]+>/g, ' '),
).replace(/\s+/g, ' ').trim();

function publicHttpUrl(value: string): URL {
  let parsed: URL;
  try { parsed = new URL(value); }
  catch { throw new Error('la dirección no es una URL válida'); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('sólo se pueden leer direcciones HTTP o HTTPS públicas');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('la investigación pública no acepta credenciales dentro de una URL');
  }
  return parsed;
}

function privateIpv4(value: string): boolean {
  const parts = value.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b] = parts as [number, number, number, number];
  return a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224;
}

function privateIp(value: string): boolean {
  if (isIP(value) === 4) return privateIpv4(value);
  if (isIP(value) !== 6) return true;
  const folded = value.toLowerCase().split('%')[0] ?? '';
  if (folded === '::' || folded === '::1' || folded.startsWith('fe8') || folded.startsWith('fe9') ||
      folded.startsWith('fea') || folded.startsWith('feb') || folded.startsWith('fc') || folded.startsWith('fd') ||
      folded.startsWith('ff')) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(folded)?.[1];
  return mapped !== undefined && privateIpv4(mapped);
}

const blockedHostname = (hostname: string): boolean => {
  const host = hostname.toLowerCase().replace(/\.+$/, '');
  return host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
    host.endsWith('.internal') || host === 'metadata.google.internal' || host === '169.254.169.254';
};

async function publicAddresses(url: URL): Promise<Array<{ address: string; family: 4 | 6 }>> {
  if (blockedHostname(url.hostname)) throw new Error('la política de red bloqueó un destino local o interno');
  const literal = isIP(url.hostname);
  const addresses = literal === 0
    ? await lookup(url.hostname, { all: true, verbatim: true })
    : [{ address: url.hostname, family: literal }];
  if (addresses.length === 0 || addresses.some((entry) => privateIp(entry.address))) {
    throw new Error('la política de red bloqueó una dirección privada, local o especial');
  }
  return addresses.map((entry) => ({ address: entry.address, family: entry.family as 4 | 6 }));
}

async function boundedBody(response: UndiciResponse): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > MAX_RESPONSE_BYTES) throw new Error('la fuente excede el límite de descarga');
  const reader = response.body?.getReader();
  if (reader === undefined) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    total += next.value.length;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new Error('la fuente excede el límite de descarga');
    }
    chunks.push(next.value);
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.length; }
  return joined;
}

/**
 * Trae el texto de una dirección pública para una fuente de datos de un
 * cuaderno. Quien llama ya comprobó que el corpus autorizó ese servidor; aquí
 * rigen las mismas defensas que para la investigación: sólo direcciones
 * públicas, redirecciones revalidadas, plazo y tope de tamaño.
 */
export async function fetchPublicText(address: string): Promise<{ url: string; status: number; text: string }> {
  if (new URL(address).protocol !== 'https:') throw new Error('una fuente remota debe ser HTTPS');
  const fetched = await guardedFetch(address, { headers: { accept: 'application/json, text/csv, text/plain, */*;q=0.5' } });
  if (new URL(fetched.url).protocol !== 'https:') throw new Error('la fuente redirigió fuera de HTTPS');
  return { url: fetched.url, status: fetched.status, text: new TextDecoder('utf8').decode(fetched.bytes) };
}

async function guardedFetch(input: string, init?: {
  method?: 'GET' | 'POST'; headers?: Record<string, string>; body?: string;
}): Promise<{
  url: string; status: number; headers: Headers; bytes: Uint8Array;
}> {
  let current = publicHttpUrl(input);
  const { Agent, fetch } = await import('undici');
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    const addresses = await publicAddresses(current);
    let cursor = 0;
    const dispatcher = new Agent({ connect: { lookup: (_hostname, options, callback) => {
      if (options.all === true) {
        callback(null, addresses);
        return;
      }
      const selected = addresses[cursor++ % addresses.length]!;
      callback(null, selected.address, selected.family);
    } } });
    try {
      const response = await fetch(current, {
        method: init?.method ?? 'GET', redirect: 'manual', dispatcher,
        headers: {
          'user-agent': USER_AGENT,
          accept: 'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.5',
          'accept-language': 'es,en;q=0.8',
          ...(init?.headers ?? {}),
        },
        ...(init?.body === undefined ? {} : { body: init.body }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (location === null) throw new Error(`la fuente respondió ${response.status} sin destino`);
        if (redirect === MAX_REDIRECTS) throw new Error('la fuente excede el límite de redirecciones');
        current = publicHttpUrl(new URL(location, current).toString());
        continue;
      }
      return {
        url: current.toString(), status: response.status,
        headers: new Headers(response.headers), bytes: await boundedBody(response),
      };
    } finally {
      await dispatcher.close();
    }
  }
  throw new Error('la fuente excede el límite de redirecciones');
}

function ensureAssignment(store: Store, context: ExternalResearchContext): string {
  const existing = store.db.prepare(
    'SELECT id FROM external_research_assignments WHERE request_id=?',
  ).get(context.request) as { id: string } | undefined;
  if (existing !== undefined) return existing.id;
  const id = `external-research:${randomUUID()}`;
  store.db.prepare(`INSERT INTO external_research_assignments
    (id,request_id,librarian_id,requested_by,purpose,scope,completion_criterion,opened_at,status)
    VALUES (?,?,?,?,?,'public_web','responder el encargo con fuentes identificables',?,'open')`)
    .run(id, context.request, context.librarian, context.requestedBy, context.purpose.slice(0, 2_000), Date.now());
  return id;
}

export function closeExternalResearch(store: Store, request: string, status: 'completed' | 'failed' | 'cancelled'): void {
  store.db.prepare(`UPDATE external_research_assignments SET status=?,closed_at=?
    WHERE request_id=? AND status='open'`).run(status, Date.now(), request);
}

function searchReceipt(store: Store, assignment: string, query: string,
  provider: ExternalSearchOutput['provider'], urls: string[]): string {
  const id = `external-search:${randomUUID()}`;
  store.db.prepare(`INSERT INTO external_searches
    (id,assignment_id,query,provider,searched_at,result_urls_json) VALUES (?,?,?,?,?,?)`)
    .run(id, assignment, query, provider, Date.now(), JSON.stringify(urls));
  return id;
}

type JsonRpcEnvelope = { id?: unknown; result?: unknown; error?: unknown };

function selectMcpEnvelope(text: string, requestId: string): JsonRpcEnvelope {
  const candidates: unknown[] = [];
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      candidates.push(...(Array.isArray(parsed) ? parsed : [parsed]));
    } catch { /* se informa como respuesta vacía */ }
  } else {
    for (const event of trimmed.split(/\n\s*\n/)) {
      const payload = event.split('\n').filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart()).join('\n');
      if (payload === '') continue;
      try {
        const parsed = JSON.parse(payload) as unknown;
        candidates.push(...(Array.isArray(parsed) ? parsed : [parsed]));
      } catch { /* un evento ajeno no invalida los siguientes */ }
    }
  }
  const records = candidates.filter((one): one is JsonRpcEnvelope =>
    one !== null && typeof one === 'object' && ('result' in one || 'error' in one));
  return records.find((one) => one.id === requestId) ?? records.at(-1) ?? {};
}

function parallelPayload(envelope: JsonRpcEnvelope): Record<string, unknown> {
  if (envelope.error !== undefined) throw new Error(`Parallel rechazó la búsqueda: ${JSON.stringify(envelope.error).slice(0, 500)}`);
  const result = envelope.result !== null && typeof envelope.result === 'object'
    ? envelope.result as Record<string, unknown> : {};
  if (result['isError'] === true) throw new Error('Parallel devolvió un error de herramienta');
  if (result['structuredContent'] !== null && typeof result['structuredContent'] === 'object') {
    return result['structuredContent'] as Record<string, unknown>;
  }
  const content = Array.isArray(result['content']) ? result['content'] : [];
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue;
    const candidate = block as { type?: unknown; text?: unknown };
    if (candidate.type !== 'text' || typeof candidate.text !== 'string') continue;
    try {
      const parsed = JSON.parse(candidate.text) as unknown;
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch { /* sigue el próximo bloque */ }
  }
  throw new Error('Parallel no devolvió resultados legibles');
}

async function searchParallelFree(query: string, count: number): Promise<ExternalSearchResult[]> {
  const endpoint = 'https://search.parallel.ai/mcp';
  const post = async (body: Record<string, unknown>, sessionId?: string, protocol = '2025-06-18') =>
    guardedFetch(endpoint, {
      method: 'POST', body: JSON.stringify(body), headers: {
        'content-type': 'application/json', accept: 'application/json, text/event-stream',
        ...(sessionId === undefined ? {} : { 'mcp-session-id': sessionId }),
        'mcp-protocol-version': protocol,
      },
    });
  const initId = randomUUID();
  const initialized = await post({
    jsonrpc: '2.0', id: initId, method: 'initialize', params: {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'vera', version: '0.10' },
    },
  });
  if (initialized.status < 200 || initialized.status >= 300) throw new Error(`Parallel respondió ${initialized.status}`);
  const initEnvelope = selectMcpEnvelope(new TextDecoder().decode(initialized.bytes), initId);
  const initResult = initEnvelope.result !== null && typeof initEnvelope.result === 'object'
    ? initEnvelope.result as Record<string, unknown> : {};
  const protocol = typeof initResult['protocolVersion'] === 'string' ? initResult['protocolVersion'] : '2025-06-18';
  const sessionId = initialized.headers.get('mcp-session-id') ?? undefined;
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, sessionId, protocol);
  const callId = randomUUID();
  const called = await post({
    jsonrpc: '2.0', id: callId, method: 'tools/call', params: {
      name: 'web_search', arguments: {
        objective: query, search_queries: [query.slice(0, 200)], session_id: randomUUID(),
      },
    },
  }, sessionId, protocol);
  if (called.status < 200 || called.status >= 300) throw new Error(`Parallel respondió ${called.status}`);
  const payload = parallelPayload(selectMcpEnvelope(new TextDecoder().decode(called.bytes), callId));
  const rows = Array.isArray(payload['results']) ? payload['results'] : [];
  return rows.flatMap((row): ExternalSearchResult[] => {
    if (row === null || typeof row !== 'object') return [];
    const value = row as Record<string, unknown>;
    const href = typeof value['url'] === 'string' ? value['url'] : '';
    try { publicHttpUrl(href); } catch { return []; }
    const title = typeof value['title'] === 'string' && value['title'].trim() !== ''
      ? value['title'].trim() : URL.parse(href)?.hostname ?? href;
    const excerpts = Array.isArray(value['excerpts'])
      ? value['excerpts'].filter((one): one is string => typeof one === 'string').join('\n') : '';
    const snippet = typeof value['description'] === 'string' ? value['description'] : excerpts;
    const siteName = URL.parse(href)?.hostname.replace(/^www\./, '');
    return [{ title, url: href, snippet: snippet.slice(0, 4_000), ...(siteName ? { siteName } : {}) }];
  }).slice(0, count);
}

function retrievalReceipt(store: Store, assignment: string, data: {
  requestedUrl: string; finalUrl: string | null; mediaType: string | null; digest: string | null;
  status: ExternalRetrievalOutput['status']; diagnostic?: string;
}): string {
  const id = `external-retrieval:${randomUUID()}`;
  store.db.prepare(`INSERT INTO external_retrievals
    (id,assignment_id,requested_url,final_url,media_type,content_digest,retrieved_at,status,diagnostic)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(
    id, assignment, data.requestedUrl, data.finalUrl, data.mediaType, data.digest, Date.now(), data.status,
    data.diagnostic?.slice(0, 2_000) ?? null,
  );
  return id;
}

export async function searchExternalSources(store: Store, context: ExternalResearchContext,
  query: string, count = 8): Promise<ExternalSearchOutput> {
  const asked = query.trim();
  if (asked === '') throw new Error('falta una consulta de búsqueda');
  const wanted = Math.max(1, Math.min(MAX_SEARCH_RESULTS, Math.trunc(count)));
  const endpoint = new URL(SEARCH_ENDPOINT);
  endpoint.searchParams.set('q', asked);
  endpoint.searchParams.set('kp', '-1');
  let provider: ExternalSearchOutput['provider'] = 'duckduckgo';
  let results: ExternalSearchResult[] = [];
  let duckDuckGoFailure: string | null = null;
  try {
    const response = await guardedFetch(endpoint.toString());
    if (response.status < 200 || response.status >= 300) throw new Error(`DuckDuckGo respondió ${response.status}`);
    const html = new TextDecoder().decode(response.bytes);
    if (!/\bresult__a\b/i.test(html) && /g-recaptcha|are you a human|challenge-form/i.test(html)) {
      throw new Error('DuckDuckGo pidió una verificación humana');
    }
    results = parseDuckDuckGoResults(html, wanted);
    if (results.length === 0) throw new Error('DuckDuckGo no devolvió resultados legibles');
  } catch (error) {
    duckDuckGoFailure = error instanceof Error ? error.message : 'DuckDuckGo falló';
    provider = 'parallel-free';
    try { results = await searchParallelFree(asked, wanted); }
    catch (fallbackError) {
      throw new Error(`${duckDuckGoFailure}; Parallel también falló: ${fallbackError instanceof Error ? fallbackError.message : 'error desconocido'}`);
    }
  }
  const assignment = ensureAssignment(store, context);
  const receipt = searchReceipt(store, assignment, asked, provider, results.map((result) => result.url));
  return {
    provider, query: asked, results,
    searchedAt: new Date().toISOString(), receipt,
    externalContent: { untrusted: true, source: 'web_search' },
  };
}

const textualRepositoryPath = (path: string): boolean =>
  /(?:^|\/)(?:readme(?:\.[^.]+)?|license(?:\.[^.]+)?|package\.json|pyproject\.toml|cargo\.toml|go\.mod|[^/]+\.(?:md|txt|html?|css|[cm]?[jt]sx?|py|rs|go|java|kt|swift|rb|php|sh|yml|yaml|toml|json))$/i.test(path);

async function readPublicGithubRepository(url: URL): Promise<{ title: string; content: string; mediaType: string }> {
  const parts = url.pathname.split('/').filter(Boolean);
  const [owner, repository] = parts;
  if (owner === undefined || repository === undefined || parts.length > 2) throw new Error('no es la portada de un repositorio de GitHub');
  const repo = await guardedFetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`, {
    headers: { accept: 'application/vnd.github+json' },
  });
  if (repo.status !== 200) throw new Error(`GitHub respondió ${repo.status} al describir el repositorio`);
  const metadata = JSON.parse(new TextDecoder().decode(repo.bytes)) as {
    full_name?: string; description?: string; default_branch?: string; language?: string;
    html_url?: string; homepage?: string; updated_at?: string; license?: { spdx_id?: string };
  };
  const branch = metadata.default_branch ?? 'main';
  const treeResponse = await guardedFetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    { headers: { accept: 'application/vnd.github+json' } },
  );
  if (treeResponse.status !== 200) throw new Error(`GitHub respondió ${treeResponse.status} al leer el árbol`);
  const tree = JSON.parse(new TextDecoder().decode(treeResponse.bytes)) as {
    tree?: Array<{ path?: string; type?: string; size?: number }>;
  };
  const files = (tree.tree ?? []).filter((entry) => entry.type === 'blob' && typeof entry.path === 'string');
  const selected = files.filter((entry) => textualRepositoryPath(entry.path!) && (entry.size ?? 0) <= 120_000)
    .sort((a, b) => {
      const rank = (path: string): number => /^readme/i.test(path) ? 0
        : /(?:package\.json|pyproject\.toml|cargo\.toml|go\.mod)$/i.test(path) ? 1
          : /(?:test|spec)\.[^.]+$/i.test(path) ? 2
            : /(?:^|\/)(?:index|main|visor|model|compilar)\.[^.]+$/i.test(path) ? 3
              : textualRepositoryPath(path) ? 4 : 5;
      return rank(a.path!) - rank(b.path!) || a.path!.localeCompare(b.path!);
    }).slice(0, 18);
  const sections: string[] = [];
  let remaining = 72_000;
  for (const file of selected) {
    if (remaining <= 1_000) break;
    const raw = await guardedFetch(
      `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/${encodeURIComponent(branch)}/${file.path!.split('/').map(encodeURIComponent).join('/')}`,
    );
    if (raw.status !== 200) continue;
    const body = new TextDecoder().decode(raw.bytes).slice(0, Math.min(remaining, 16_000));
    sections.push(`\n## Archivo: ${file.path}\n\n${body}`);
    remaining -= body.length;
  }
  const catalogue = files.slice(0, 500).map((entry) => entry.path).join('\n');
  return {
    title: metadata.full_name ?? `${owner}/${repository}`,
    mediaType: 'application/vnd.github.repository+json',
    content: [
      `Repositorio: ${metadata.full_name ?? `${owner}/${repository}`}`,
      `Descripción: ${metadata.description ?? ''}`,
      `URL: ${metadata.html_url ?? url.toString()}`,
      `Sitio: ${metadata.homepage ?? ''}`,
      `Rama principal: ${branch}`,
      `Lenguaje principal: ${metadata.language ?? ''}`,
      `Licencia: ${metadata.license?.spdx_id ?? 'no declarada'}`,
      `Actualizado: ${metadata.updated_at ?? ''}`,
      '', 'Árbol de archivos:', catalogue,
      ...sections,
    ].join('\n').slice(0, MAX_EXTRACTED_CHARACTERS),
  };
}

async function extractReadable(bytes: Uint8Array, mediaType: string, url: string): Promise<{ title: string | null; content: string }> {
  const raw = new TextDecoder().decode(bytes);
  if (/html|xhtml/i.test(mediaType) || /^\s*<!doctype html|^\s*<html/i.test(raw)) {
    const [{ Readability }, { parseHTML }] = await Promise.all([
      import('@mozilla/readability'), import('linkedom'),
    ]);
    const { document } = parseHTML(raw);
    const article = new Readability(document as unknown as Document, { charThreshold: 80 }).parse();
    const content = (article?.textContent ?? document.body?.textContent ?? '')
      .replace(/\n{3,}/g, '\n\n').replace(/[ \t]+/g, ' ').trim();
    return { title: article?.title?.trim() || document.title?.trim() || null, content };
  }
  if (/json/i.test(mediaType)) {
    try { return { title: null, content: JSON.stringify(JSON.parse(raw), null, 2) }; }
    catch { /* se conserva como texto */ }
  }
  return { title: URL.parse(url)?.pathname.split('/').filter(Boolean).at(-1) ?? null, content: raw.trim() };
}

export async function retrieveExternalSource(store: Store, context: ExternalResearchContext,
  requestedUrl: string): Promise<ExternalRetrievalOutput> {
  const assignment = ensureAssignment(store, context);
  const now = new Date().toISOString();
  try {
    const requested = publicHttpUrl(requestedUrl.trim());
    let finalUrl = requested.toString();
    let mediaType: string;
    let title: string | null;
    let content: string;
    if (requested.hostname.toLowerCase() === 'github.com' && requested.pathname.split('/').filter(Boolean).length === 2) {
      const repository = await readPublicGithubRepository(requested);
      ({ title, content, mediaType } = repository);
    } else {
      const response = await guardedFetch(requested.toString());
      finalUrl = response.url;
      if (response.status < 200 || response.status >= 300) throw new Error(`la fuente respondió ${response.status}`);
      mediaType = response.headers.get('content-type')?.split(';')[0]?.trim() || 'application/octet-stream';
      if (!/^(?:text\/|application\/(?:json|xml|xhtml\+xml|javascript))/i.test(mediaType)) {
        throw new Error(`el tipo ${mediaType} todavía no es legible por esta herramienta`);
      }
      ({ title, content } = await extractReadable(response.bytes, mediaType, finalUrl));
    }
    const bounded = content.slice(0, MAX_EXTRACTED_CHARACTERS);
    const digest = createHash('sha256').update(bounded).digest('hex');
    const receipt = retrievalReceipt(store, assignment, {
      requestedUrl: requested.toString(), finalUrl, mediaType, digest, status: 'retrieved',
    });
    return {
      requestedUrl: requested.toString(), finalUrl, status: 'retrieved', mediaType, title,
      content: bounded, digest, retrievedAt: now, receipt,
      externalContent: { untrusted: true, source: 'web_fetch' },
    };
  } catch (error) {
    const diagnostic = error instanceof Error ? error.message : 'la fuente no pudo leerse';
    const status = /bloque|privad|local|credencial/i.test(diagnostic) ? 'blocked' as const
      : /tipo .* no es legible/i.test(diagnostic) ? 'unsupported' as const : 'failed' as const;
    const receipt = retrievalReceipt(store, assignment, {
      requestedUrl, finalUrl: null, mediaType: null, digest: null, status, diagnostic,
    });
    return {
      requestedUrl, finalUrl: null, status, mediaType: null, title: null, content: '', digest: null,
      retrievedAt: now, receipt, diagnostic,
      externalContent: { untrusted: true, source: 'web_fetch' },
    };
  }
}
