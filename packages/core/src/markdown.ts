// Renderizado de Markdown para la presentación de un bloque.
//
// Vive en el dominio y no en el cliente porque ya no es del cliente: la misma
// función dibuja un bloque en pantalla y lo compone en el papel del que sale un
// PDF. Duplicarla era garantizar que un día dijeran cosas distintas del mismo
// texto.
//
// @invariant RenderedPresentationIsFaithful: encabezados, listas, citas, código,
// tablas, imágenes, líneas horizontales y referencias a notas al pie se leen como
// lo que son y no como sus marcas.
//
// @invariant EmbeddedMarkupIsInert: el HTML escrito dentro de un bloque se
// presenta como texto. Este módulo no produce marcado activo, y el corpus trae
// 108 bloques con HTML crudo que dependen de eso.
//
// @invariant EditingRevealsTheSource: nada de aquí vuelve al grafo. Renderizar es
// una vista sobre la fuente; la fuente se guarda tal como se escribió y ninguna
// edición pasa de ida y vuelta por este archivo.
//
// La estructura de bloque se reconoce sobre el texto crudo y el escapado ocurre
// después, sobre el contenido de cada pieza. Al revés no funciona: escapar
// primero convierte el `>` de una cita en `&gt;` y la cita deja de existir.

/*
 * Un bloque que es, entero, una incrustación.
 *
 * La regla de la casa es que el marcado escrito dentro de un bloque se presenta
 * como texto —@invariant EmbeddedMarkupIsInert—, y con razón: si bastara con que
 * apareciera en cualquier parte, pegar una nota copiada de una página web
 * convertiría media bitácora en marcado ajeno sin que nadie lo hubiera decidido.
 * Ciento ocho bloques de este corpus dependen de eso.
 *
 * La excepción es estrecha: el bloque entero es una sola incrustación, o una
 * parte queda señalada deliberadamente con una valla `iframe`. El marcado
 * suelto entre prosa sigue inerte. Ver
 * specs/executable-content-sandbox.allium.
 */
import { drawingSvg, readDrawing } from './drawing.ts';
import { renderMediaWiki } from './mediawiki.ts';
import { wikiReference } from './text.ts';
import { markdownTableCells } from './markdown-table.ts';
import katex from 'katex';

const EMBED = /^\s*<iframe\b([^>]*)>\s*<\/iframe>\s*$/i;
const ATTRIBUTE = /(\w[\w-]*)\s*=\s*"([^"]*)"/g;

/** Cuánto ocupa una incrustación que no dice cuánto ocupa. */
const EMBED_HEIGHT = 460;

type LinkedResourceKind = 'pdf' | 'image' | 'audio' | 'video' | 'tiktok' | 'instagram' | 'page';

interface MarkdownLink {
  label: string;
  href: string;
  title: string | null;
  end: number;
}

/**
 * Lee un destino Markdown sin confundir un paréntesis de la dirección con el
 * que cierra el enlace. Las expresiones regulares anteriores se detenían en el
 * primero y dejaban fuera, por ejemplo, el último `)` de una página MediaWiki.
 */
function markdownLinkAt(source: string, start: number, image = false): MarkdownLink | null {
  const opening = image ? '![' : '[';
  if (!source.startsWith(opening, start)) return null;

  const labelStart = start + opening.length;
  const labelEnd = source.indexOf('](', labelStart);
  if (labelEnd < 0 || source.slice(labelStart, labelEnd).includes('\n')) return null;

  let depth = 1;
  let quoted = false;
  let escaped = false;
  let cursor = labelEnd + 2;
  for (; cursor < source.length; cursor += 1) {
    const character = source[cursor] ?? '';
    if (character === '\n') return null;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (character === '\\') {
      escaped = true;
      continue;
    }
    if (character === '"') {
      quoted = !quoted;
      continue;
    }
    if (quoted) continue;
    if (character === '(') depth += 1;
    if (character === ')') depth -= 1;
    if (depth === 0) break;
  }
  if (depth !== 0) return null;

  const inside = source.slice(labelEnd + 2, cursor);
  const titled = /^(.*?)\s+"((?:[^"\\]|\\.)*)"$/.exec(inside);
  const href = titled?.[1] ?? inside;
  if (href === '') return null;
  const title = titled?.[2]?.replace(/\\(["\\])/g, '$1') ?? null;
  return { label: source.slice(labelStart, labelEnd), href, title, end: cursor + 1 };
}

function replaceMarkdownLinks(
  source: string,
  image: boolean,
  render: (whole: string, label: string, href: string, title: string | null) => string,
): string {
  const opening = image ? '![' : '[';
  let result = '';
  let copied = 0;
  let cursor = 0;
  while ((cursor = source.indexOf(opening, cursor)) >= 0) {
    if (!image && cursor > 0 && source[cursor - 1] === '!') {
      cursor += opening.length;
      continue;
    }
    const found = markdownLinkAt(source, cursor, image);
    if (found === null) {
      cursor += opening.length;
      continue;
    }
    result += source.slice(copied, cursor);
    result += render(source.slice(cursor, found.end), found.label, found.href, found.title);
    copied = found.end;
    cursor = found.end;
  }
  return result + source.slice(copied);
}

/**
 * Una dirección de Google Maps pegada como bloque entero es un mapa, no sólo
 * una página enlazada.
 *
 * La dirección corta sigue siendo la fuente —editar la vuelve a mostrar tal
 * cual— y el servidor local hace la única resolución necesaria. El iframe no
 * recibe la página de Vera ni el nombre de la nota: pide una ruta neutra del
 * mismo origen que redirige al visor de Google sólo después de «Mostrar».
 */
export function googleMapIn(source: string, hosts: readonly string[] = []): string | null {
  const clean = source.trim();
  if (!/^https:\/\/[^\s<>]+$/.test(clean)) return null;

  let url: URL;
  try {
    url = new URL(clean);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const direct = (host === 'google.com' || host.endsWith('.google.com')) && url.pathname.startsWith('/maps');
  const shortened = host === 'maps.app.goo.gl' || (host === 'goo.gl' && url.pathname.startsWith('/maps'));
  if (!direct && !shortened) return null;

  // El programa que terminará corriendo viene de google.com. La abreviatura
  // no puede concederse permiso a sí misma sólo por aparecer en un bloque.
  const allowed = hosts.some((one) => {
    const named = one.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    return named !== '' && ('google.com' === named || 'google.com'.endsWith(`.${named}`));
  });
  if (!allowed) return null;

  const escaped = quoteAttribute(escapeHtml(clean));
  const resolver = `/embeds/google-map?url=${encodeURIComponent(clean)}`;
  const gate = remoteEmbedGate({
    src: resolver,
    host: 'google.com',
    height: 460,
    title: 'Mapa de Google Maps',
    referrerPolicy: 'no-referrer',
    capabilities: [],
  });
  return (
    `<figure class="embed google-map">` +
    gate +
    `<figcaption><span>mapa · Google Maps</span>` +
    `<a href="${escaped}" rel="noreferrer" target="_blank">abrir en Google Maps</a></figcaption>` +
    `</figure>`
  );
}

/**
 * Una dirección que ocupa el bloque entero se presenta como objeto enlazado.
 * No se pide todavía: cargar un medio directo requiere el gesto «Mostrar».
 * Los proveedores con adaptador de incrustación se reconocen por separado en
 * `embedIn`. Así reconocer una dirección no informa al sitio de que se leyó la
 * página que la contiene.
 */
export function linkedResourceIn(source: string): string | null {
  const clean = source.trim();
  const candidate = markdownLinkAt(clean, 0);
  const markdown = candidate?.end === clean.length && /^https:\/\/[^\s]+$/.test(candidate.href)
    ? candidate
    : null;
  const raw = /^https:\/\/[^\s<>]+$/.test(clean) ? clean : null;
  const href = markdown?.href ?? raw;
  if (href === null || href === undefined) return null;

  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const path = url.pathname.toLowerCase();
  const kind: LinkedResourceKind =
    host === 'tiktok.com' || host.endsWith('.tiktok.com') ? 'tiktok' :
      host === 'instagram.com' || host.endsWith('.instagram.com') ? 'instagram' :
        /\.pdf$/.test(path) ? 'pdf' :
          /\.(?:avif|gif|jpe?g|png|svg|webp)$/.test(path) ? 'image' :
            /\.(?:aac|flac|m4a|mp3|oga|ogg|opus|wav)$/.test(path) ? 'audio' :
              /\.(?:mp4|m4v|mov|ogv|webm)$/.test(path) ? 'video' : 'page';
  const label = markdown?.label.trim() || href;
  const named = kind === 'page' ? 'enlace' : kind;
  const canShow = ['pdf', 'image', 'audio', 'video'].includes(kind);
  const escapedHref = quoteAttribute(escapeHtml(href));

  return (
    `<figure class="linked-resource" data-resource-kind="${kind}">` +
    `<figcaption><span>${escapeHtml(named)} · ${escapeHtml(host)}</span>` +
    `<a href="${escapedHref}" rel="noreferrer" target="_blank">${escapeHtml(label)}</a>` +
    (canShow
      ? `<button type="button" class="linked-resource-show" data-resource-kind="${kind}" ` +
        `data-resource-url="${escapedHref}">Mostrar</button>`
      : '') +
    `</figcaption></figure>`
  );
}

interface EmbedPresentation {
  className?: string;
  caption?: string;
  title?: string;
  youtubeSource?: string;
  source?: { label: string; text: string };
  capabilities?: readonly EmbedCapability[];
}

export type EmbedCapability = 'fullscreen' | 'clipboard' | 'camera' | 'microphone';

const EMBED_CAPABILITY_NAMES: Readonly<Record<string, EmbedCapability>> = {
  fullscreen: 'fullscreen',
  'pantalla completa': 'fullscreen',
  clipboard: 'clipboard',
  portapapeles: 'clipboard',
  camera: 'camera',
  camara: 'camera',
  microphone: 'microphone',
  microfono: 'microphone',
};

/** Una autorización de dominio madre comprende sus subdominios, pero no sus vecinos. */
export function embedHostAllowed(host: string, hosts: readonly string[]): boolean {
  const candidate = host.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  return candidate !== '' && hosts.some((one) => {
    const clean = one.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    return clean !== '' && (candidate === clean || candidate.endsWith(`.${clean}`));
  });
}

function embedCapabilities(source: string | undefined): EmbedCapability[] | null {
  if (source === undefined || source.trim() === '' || source.trim().toLowerCase() === 'ninguno') return [];
  const capabilities: EmbedCapability[] = [];
  for (const raw of source.split(',')) {
    const key = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
    const capability = EMBED_CAPABILITY_NAMES[key];
    if (capability === undefined) return null;
    if (!capabilities.includes(capability)) capabilities.push(capability);
  }
  return capabilities;
}

function embedAllow(capabilities: readonly EmbedCapability[]): string {
  return capabilities.flatMap((capability) => capability === 'clipboard'
    ? ['clipboard-read', 'clipboard-write']
    : [capability]).join('; ');
}

function embedCapabilityLabel(capability: EmbedCapability): string {
  if (capability === 'fullscreen') return 'pantalla completa';
  if (capability === 'clipboard') return 'portapapeles';
  if (capability === 'camera') return 'cámara';
  return 'micrófono';
}

function remoteEmbedGate(input: {
  src: string;
  host: string;
  height: number;
  title: string;
  referrerPolicy: string;
  capabilities: readonly EmbedCapability[];
}): string {
  const capabilities = input.capabilities.map(embedCapabilityLabel);
  const allow = embedAllow(input.capabilities);
  return `<div class="embed-gate" role="group" aria-label="${quoteAttribute(escapeHtml(input.title))}" ` +
    `data-embed-src="${quoteAttribute(escapeHtml(input.src))}" data-embed-host="${quoteAttribute(escapeHtml(input.host))}" ` +
    `data-embed-height="${input.height}" data-embed-title="${quoteAttribute(escapeHtml(input.title))}" ` +
    `data-embed-referrerpolicy="${input.referrerPolicy}" data-embed-sandbox="allow-scripts allow-forms allow-popups allow-same-origin"` +
    `${allow === '' ? '' : ` data-embed-allow="${allow}"`}>` +
    `<strong>${escapeHtml(input.title)}</strong><span>servido por ${escapeHtml(input.host)}</span>` +
    (capabilities.length === 0 ? '' : `<span>permite ${escapeHtml(capabilities.join(', '))}</span>`) +
    `<div class="embed-gate-actions"><button type="button" class="embed-load">Mostrar</button>` +
    `<label><input type="checkbox" class="embed-remember"> Recordar para este servidor</label></div></div>`;
}

/** Fuente declarativa de `/incrustar`; un valor inválido permanece como código. */
function declarativeEmbed(source: string, hosts: readonly string[]): string | null {
  const values = namedLines(source);
  const address = (values.get('url') ?? '').trim();
  const title = (values.get('titulo') ?? '').trim();
  const height = Number(values.get('alto') ?? EMBED_HEIGHT);
  const capabilities = embedCapabilities(values.get('permisos'));
  let url: URL;
  try { url = new URL(address); } catch { return null; }
  if (url.protocol !== 'https:' || title === '' || title.length > 180 ||
      !Number.isInteger(height) || height < 120 || height > 2000 || capabilities === null) return null;
  const frame = `<iframe src="${url.href}" height="${height}"></iframe>`;
  return embedIn(frame, hosts, {
    title,
    capabilities,
    source: { label: 'fuente incrustación', text: source },
  });
}

export function embedIn(
  source: string,
  hosts: readonly string[] = [],
  presentation: EmbedPresentation = {},
): string | null {
  const provider = providerEmbed(source.trim());
  const found = EMBED.exec(provider ?? source);
  if (found === null) return null;

  const said = new Map<string, string>();
  for (const attribute of (found[1] ?? '').matchAll(ATTRIBUTE)) {
    said.set((attribute[1] ?? '').toLowerCase(), attribute[2] ?? '');
  }

  /*
   * Sólo lo que viaja cifrado —@invariant OnlyOverACarriedConnection—. Una
   * incrustación sin cifrar deja a quien mire la red saber qué se está leyendo,
   * y además el navegador la rechazaría en una Vera servida por HTTPS: valdría
   * un hueco donde debería haber algo.
   */
  const src = said.get('src') ?? '';
  if (!/^https:\/\//i.test(src)) return null;

  let host = '';
  let origin = '';
  /*
   * La dirección dicha corta: origen y ruta, sin consulta ni fragmento.
   *
   * Es la que se imprime cuando el marco no puede correr, y la larga no sirve
   * para eso: una herramienta que recibe su documento en el fragmento trae ahí
   * media hoja de base64, y lo que saldría en el papel serían veinte líneas de
   * ruido donde debería leerse de dónde venía.
   */
  let address = '';
  try {
    const parsed = new URL(src);
    host = parsed.host;
    origin = parsed.origin;
    address = `${parsed.origin}${parsed.pathname}`;
  } catch {
    return null;
  }

  /*
   * Nunca lo que viene del mismo sitio que Vera.
   *
   * Es la única combinación que rompe el encierro: contenido servido desde el
   * origen de Vera y con permiso de conservar ese origen puede alcanzar la
   * página que lo contiene y quitarse el sandbox a sí mismo. De fuera no puede
   * —el navegador no le deja cruzar a otro origen— y por eso lo de fuera sí
   * corre con el suyo. @invariant NothingReachesBack.
   */
  const here = (globalThis as { location?: { origin?: string } }).location?.origin;
  if (here !== undefined && origin === here) return null;

  /*
   * Y sólo de un servidor registrado.
   *
   * Que algo corra dentro de una página propia no puede decidirlo quien escribió
   * el bloque —una dirección se copia y se pega sin mirar—, así que lo decide el
   * corpus: la lista vive en la página de ontología y aquí no hay ninguna por
   * omisión. Lo que no está en ella se lee como el texto que es, que es lo que
   * Vera hace con todo el marcado desde siempre.
   *
   * Se admite el servidor y sus subdominios: registrar `github.io` deja entrar a
   * `eadpucv.github.io`, y quien quiera sólo uno registra el nombre entero.
   */
  const allowed = embedHostAllowed(host, hosts);
  if (!allowed) return null;

  const height = /^\d{2,4}$/.test(said.get('height') ?? '')
    ? Number(said.get('height'))
    : EMBED_HEIGHT;

  /*
   * Lo que se le permite y lo que no.
   *
   * `sandbox` con su propio origen y nada más. Lo incrustado corre siendo quien
   * es —puede guardar lo suyo, pedir a su servidor y usar sus propias APIs, que
   * es lo que hace falta para que una herramienta funcione— y no alcanza nada de
   * VERA: el navegador no le deja cruzar a otro origen, y de ahí que la única
   * combinación prohibida sea incrustar algo servido desde el origen de Vera,
   * que se comprueba más arriba. @invariant NothingReachesBack.
   *
   * `allow-scripts` porque lo que se incrusta suele ser una herramienta y sin
   * ejecutar no es nada; `allow-forms` porque escribir en ella es usarla. Lo que
   * no lleva: navegar la ventana de arriba, ni pantalla completa sin pedirla, ni
   * descargas.
   *
   * `referrerpolicy` para que la petición no diga desde qué nota se hizo: quien
   * aloja esto tiene que poder servirlo y no tiene por qué saber cómo se llama la
   * página desde la que alguien lo mira. YouTube es la excepción observable:
   * rechaza el reproductor con el error 153 si no recibe siquiera el origen que
   * lo contiene. En ese caso viaja sólo el origen, nunca la ruta de la nota.
   *
   * La dirección remota vive como dato inerte hasta que la persona pulsa
   * «Mostrar»; `loading="lazy"` queda como defensa adicional después de activar.
   */
  const referrerPolicy = host === 'www.youtube-nocookie.com'
    ? 'strict-origin-when-cross-origin'
    : 'no-referrer';

  const capabilities = presentation.capabilities ?? [];
  const title = presentation.title ?? providerTitle(source.trim()) ?? `Contenido de ${host}`;
  const gate = remoteEmbedGate({ src, host, height, title, referrerPolicy, capabilities });

  return (
    // La dirección viaja en el marcado aunque en pantalla se lea sólo quién
    // aloja: impresa, una incrustación es un rectángulo en blanco, y lo único
    // que puede salvarla es decir dónde estaba.
    `<figure class="embed${presentation.className === undefined ? '' : ` ${presentation.className}`}" data-source="${quoteAttribute(escapeHtml(address))}">` +
    gate +
    // Debajo, de dónde viene: un rectángulo que corre programa ajeno sin decir de
    // quién es se parece demasiado a una parte de Vera, y no lo es.
    `<figcaption>${presentation.caption === undefined ? '' : `${escapeHtml(presentation.caption)} · `}incrustado desde ${escapeHtml(host)}` +
    `<a class="wiki embed-policy" data-page="VERA: Incrustaciones" href="#">orígenes autorizados</a>` +
    (host === 'www.youtube-nocookie.com'
      ? `<button type="button" class="youtube-transcript" data-youtube-source="${quoteAttribute(escapeHtml(presentation.youtubeSource ?? source))}">Traer transcripción</button>`
      : '') +
    `</figcaption>` +
    (presentation.source === undefined
      ? ''
      : `<details><summary>${escapeHtml(presentation.source.label)}</summary><pre><code>${escapeHtml(presentation.source.text)}</code></pre></details>`) +
    `</figure>`
  );
}

/** @invariant AnOfficialYouTubeAddressMayBecomeAVideo */
function youtubeVideo(source: string): { id: string; source: string } | null {
  if (!/^https:\/\//i.test(source)) return null;
  try {
    const url = new URL(source);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    let id = '';
    if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0] ?? '';
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (url.pathname === '/watch') id = url.searchParams.get('v') ?? '';
      else id = /^\/(?:shorts|embed|live)\/([^/?]+)/.exec(url.pathname)?.[1] ?? '';
    }
    return /^[\w-]{6,20}$/.test(id) ? { id, source } : null;
  } catch {
    return null;
  }
}

/** Una URL de YouTube pegada sola se vuelve su reproductor sin cookies. */
function youtubeEmbed(source: string): string | null {
  const video = youtubeVideo(source);
  return video === null ? null : `<iframe src="https://www.youtube-nocookie.com/embed/${video.id}" height="460"></iframe>`;
}

/** Una URL reconocida se proyecta al reproductor oficial de su proveedor. */
function providerEmbed(source: string): string | null {
  return youtubeEmbed(source) ?? vimeoEmbed(source) ?? soundCloudEmbed(source) ?? xPostEmbed(source) ??
    tiktokPostEmbed(source) ?? instagramPostEmbed(source);
}

function providerTitle(source: string): string | undefined {
  if (youtubeVideo(source) !== null) return 'Video de YouTube';
  if (vimeoEmbed(source) !== null) return 'Video de Vimeo';
  if (soundCloudEmbed(source) !== null) return 'Audio de SoundCloud';
  if (xPostEmbed(source) !== null) return 'Publicación de X';
  if (tiktokPostEmbed(source) !== null) return 'Publicación de TikTok';
  if (instagramPostEmbed(source) !== null) return 'Publicación de Instagram';
  return undefined;
}

function vimeoEmbed(source: string): string | null {
  if (!/^https:\/\//i.test(source)) return null;
  try {
    const url = new URL(source);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'player.vimeo.com') return null; // ya es una dirección de reproductor
    if (host !== 'vimeo.com') return null;
    const found = /^\/(?:video\/)?(\d+)(?:\/([a-z0-9]+))?\/?$/i.exec(url.pathname);
    const id = found?.[1];
    if (id === undefined) return null;
    const hash = found?.[2];
    const query = hash === undefined ? '' : `?h=${encodeURIComponent(hash)}`;
    return `<iframe src="https://player.vimeo.com/video/${id}${query}" height="460"></iframe>`;
  } catch {
    return null;
  }
}

function soundCloudEmbed(source: string): string | null {
  if (!/^https:\/\//i.test(source)) return null;
  try {
    const url = new URL(source);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 'soundcloud.com' && host !== 'on.soundcloud.com') return null;
    if (url.pathname === '/' || url.pathname === '') return null;
    return `<iframe src="https://w.soundcloud.com/player/?url=${encodeURIComponent(source)}" height="166"></iframe>`;
  } catch {
    return null;
  }
}

function xPostEmbed(source: string): string | null {
  if (!/^https:\/\//i.test(source)) return null;
  try {
    const url = new URL(source);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 'x.com' && host !== 'twitter.com' && host !== 'mobile.twitter.com') return null;
    const id = /^\/[^/]+\/status\/(\d+)/.exec(url.pathname)?.[1];
    if (id === undefined) return null;
    return `<iframe src="https://platform.twitter.com/embed/Tweet.html?id=${id}" height="520"></iframe>`;
  } catch {
    return null;
  }
}

/** TikTok ofrece un reproductor oficial por identidad de publicación, sin script huésped. */
function tiktokPostEmbed(source: string): string | null {
  if (!/^https:\/\//i.test(source)) return null;
  try {
    const url = new URL(source);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 'tiktok.com') return null;
    const id = /^\/@[^/]+\/video\/(\d+)/.exec(url.pathname)?.[1];
    if (id === undefined) return null;
    return `<iframe src="https://www.tiktok.com/player/v1/${id}" height="740"></iframe>`;
  } catch {
    return null;
  }
}

/** Instagram conserva post, reel y vídeo como marcos oficiales sin cargar su script. */
function instagramPostEmbed(source: string): string | null {
  if (!/^https:\/\//i.test(source)) return null;
  try {
    const url = new URL(source);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 'instagram.com') return null;
    const found = /^\/(p|reel|tv)\/([A-Za-z0-9_-]+)\/?$/.exec(url.pathname);
    if (found === null) return null;
    return `<iframe src="https://www.instagram.com/${found[1]}/${found[2]}/embed/" height="720"></iframe>`;
  } catch {
    return null;
  }
}

/** Esquemas que pueden viajar en un href o un src. `javascript:` no está. */
const SAFE_URL = /^(https?:\/\/|mailto:|\/|\.\.?\/|#)/i;

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Vuelve seguro un valor que va dentro de comillas dobles. Se aplica sobre texto
 * que ya pasó por `escapeHtml`, así que sólo faltan las comillas: escapar de
 * nuevo convertiría el `&` de una URL en `&amp;amp;`.
 */
function quoteAttribute(escaped: string): string {
  return escaped.replace(/"/g, '&quot;');
}

const MATH_DIAGNOSTIC_LIMIT = 240;

function mathematicalDiagnostic(problem: unknown): string {
  const said = problem instanceof Error ? problem.message : String(problem);
  const compact = said.replace(/\s+/g, ' ').trim();
  return compact.length <= MATH_DIAGNOSTIC_LIMIT
    ? compact
    : `${compact.slice(0, MATH_DIAGNOSTIC_LIMIT - 1)}…`;
}

/** Compone LaTeX localmente como forma visual y MathML accesible. */
function mathematicalNotation(source: string, displayMode: boolean): string {
  const element = displayMode ? 'div' : 'span';
  const mode = displayMode ? ' mathematical-display' : ' mathematical-inline';
  try {
    const rendered = katex.renderToString(source, {
      displayMode,
      output: 'htmlAndMathml',
      throwOnError: true,
      trust: false,
      strict: 'warn',
    });
    return `<${element} class="mathematical-rendered${mode}" data-latex="${quoteAttribute(escapeHtml(source))}">${rendered}</${element}>`;
  } catch (problem) {
    const diagnostic = escapeHtml(mathematicalDiagnostic(problem));
    const visibleSource = escapeHtml(displayMode ? source : `\\(${source}\\)`);
    return `<${element} class="mathematical-error${mode}" data-latex="${quoteAttribute(escapeHtml(source))}">` +
      `<code>${visibleSource}</code><span class="mathematical-diagnostic">LaTeX: ${diagnostic}</span>` +
      `</${element}>`;
  }
}

/** Una URL que no declara un esquema conocido no se emite como enlace. */
function safeUrl(raw: string): string | null {
  const url = raw.trim();
  return SAFE_URL.test(url) ? quoteAttribute(url) : null;
}

/**
 * El nombre con el que un encabezado se deja enlazar desde el índice.
 *
 * Las reglas son las de GitHub, y no por deferencia: los documentos que traen
 * índices con anclas se escribieron para ese lector, así que cualquier otra
 * convención rompería justamente los enlaces que ya venían escritos. Minúsculas,
 * fuera todo lo que no sea letra, número, guion o blanco, y los blancos a
 * guiones. Los acentos y la eñe se quedan: son letras.
 *
 * Ver specs/workspace-interface.allium, @invariant AnchorsReachTheirHeading.
 */
export function headingAnchor(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} \t_-]/gu, '')
    .replace(/[ \t]+/g, '-');
}

/**
 * Y los de una página entera, donde dos encabezados pueden decir lo mismo.
 *
 * El segundo «Notas» de un documento no puede llevar al primero, así que se
 * numera: `notas`, `notas-1`, `notas-2`. Es lo que hace GitHub y es lo que los
 * índices ya escritos esperan.
 */
export function uniqueAnchors(headings: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return headings.map((heading) => {
    const base = headingAnchor(heading);
    const times = seen.get(base) ?? 0;
    seen.set(base, times + 1);
    return times === 0 ? base : `${base}-${times}`;
  });
}

export interface MarkdownHeading {
  /** Nivel escrito en Markdown: `#` es 1 y `######` es 6. */
  level: number;
  /** Las palabras que se leen, sin las marcas de formato en línea. */
  text: string;
}

/**
 * Las palabras de una línea Markdown tal como quedan al leerla.
 *
 * El índice necesita nombrar y enlazar exactamente el mismo encabezado que
 * dibuja el lector. Derivar el ancla desde la fuente cruda rompería títulos
 * como `## **Una casa**`: el DOM dice «Una casa», no «**Una casa**».
 *
 * Se parte del renderizador común y se retiran sólo sus elementos. Como el
 * renderizador escapa la fuente antes de emitir HTML, no hay marcado ajeno que
 * pueda entrar por esta función.
 */
export function markdownInlineText(source: string, options: RenderOptions = {}): string {
  const entities: Record<string, string> = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
  };
  // Sin esto, quitar las etiquetas de KaTeX concatenaría MathML y HTML y
  // duplicaría la fórmula en los índices y anclas de encabezado.
  const namedMath = source.replace(/\\\(([\s\S]*?)\\\)/g, '$1');
  return inlineMarkdown(namedMath, options)
    .replace(/<img\b[^>]*\balt="([^"]*)"[^>]*>/gi, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39);/g, (entity) => entities[entity] ?? entity);
}

/**
 * Encabezados escritos de verdad en un bloque.
 *
 * Una almohadilla dentro de una valla es código, no estructura documental. La
 * lectura sigue aquí la misma frontera que `renderMarkdown`, de modo que un
 * `/indice` nunca promete una sección que la página no presenta como tal.
 */
export function markdownHeadings(
  source: string,
  options: RenderOptions = {},
): MarkdownHeading[] {
  const headings: MarkdownHeading[] = [];
  const lines = source.split('\n');
  let at = 0;
  while (at < lines.length) {
    const line = lines[at] ?? '';
    const fence = FENCE.exec(line);
    if (fence !== null) {
      const marker = fence[1] ?? '```';
      at += 1;
      while (at < lines.length) {
        const closing = FENCE.exec(lines[at] ?? '');
        at += 1;
        if (closing !== null && (closing[1] ?? '').startsWith(marker[0] ?? '`')) break;
      }
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      headings.push({
        level: (heading[1] ?? '#').length,
        text: markdownInlineText(heading[2] ?? '', options),
      });
    }
    at += 1;
  }
  return headings;
}

/**
 * Marcas que no emiten atributos y por lo tanto pueden correr sobre cualquier
 * texto ya escapado sin poder romper nada.
 */
function decorate(html: string): string {
  return html
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/(?<!~)~([^~\n]+)~(?!~)/g, '<sub>$1</sub>')
    .replace(/\^([^\^\n]+)\^/g, '<sup>$1</sup>')
    .replace(/\+\+([^+\n]+)\+\+/g, '<u>$1</u>')
    .replace(/==([^=]+)==/g, '<mark>$1</mark>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em>$1</em>');
}

const SLOT = '\u0000';

/**
 * Cómo se resuelve una ruta del corpus a algo que el navegador pueda pedir.
 *
 * El bloque conserva su `../assets/foo.png` y aquí se traduce al objeto que
 * Vera guarda. Sin resolvedor, la ruta se emite tal cual y la presentación
 * degrada sola: es lo que ocurre mientras los binarios no se hayan ingerido.
 */
export interface RenderOptions {
  /**
   * De qué servidores se acepta una incrustación.
   *
   * Vacía o ausente, ninguno: una incrustación es contenido de fuera que corre
   * dentro de una página propia, y quién puede hacer eso lo dice el corpus y no
   * quien escribió el bloque. Ver specs/executable-content-sandbox.allium y la
   * página rectora `VERA: Incrustaciones`.
   */
  embedHosts?: readonly string[];
  resolveAsset?: (path: string) => { url: string; mediaType: string } | null;
  /**
   * Qué bloque nombra una referencia `((stable_id))`.
   *
   * @invariant ReferenceResolvesToItsBlock: una referencia que no se puede
   * seguir no es una referencia. Sin resolvedor se emite el identificador tal
   * cual, que es la forma honesta de decir que aún no se sabe a qué apunta.
   */
  resolveBlock?: (stableId: string) => { page: string; excerpt: string } | null;
  /**
   * ¿Existe ya la página que este enlace nombra?
   *
   * Sin resolvedor se asume que sí, que es lo que hacía antes: un enlace sin
   * marca de pendiente no promete nada falso, sólo dice menos.
   */
  pageExists?: (title: string) => boolean;
}

/**
 * Intención editorial de una imagen. No es una medida CSS: pantalla, móvil y
 * papel traducen el mismo papel a la geometría que cada soporte permite.
 */
export type ImageLayout = 'column' | 'left' | 'right' | 'wide' | 'bleed' | 'small';

export interface EditorialImage {
  alt: string;
  src: string;
  layout: ImageLayout;
  caption: string;
  start: number;
  end: number;
  markdown: string;
}

const IMAGE_LAYOUT_TITLE = /^vera-layout:(column|left|right|wide|bleed|small)(?:\|([\s\S]*))?$/;

function editorialImageAt(source: string, start: number, includeInline = false): EditorialImage | null {
  const found = markdownLinkAt(source, start, true);
  if (found === null) return null;
  const before = source.lastIndexOf('\n', start - 1) + 1;
  const afterLine = source.indexOf('\n', found.end);
  const lineEnd = afterLine < 0 ? source.length : afterLine;
  if (!includeInline && (source.slice(before, start).trim() !== '' || source.slice(found.end, lineEnd).trim() !== '')) return null;
  const declared = found.title === null ? null : IMAGE_LAYOUT_TITLE.exec(found.title);
  return {
    alt: found.label,
    src: found.href,
    layout: (declared?.[1] as ImageLayout | undefined) ?? 'column',
    // Un título Markdown ordinario se conserva como pie al adoptar la imagen.
    caption: declared === null ? found.title ?? '' : declared[2] ?? '',
    start,
    end: found.end,
    markdown: source.slice(start, found.end),
  };
}

/** Imágenes editoriales; includeInline incluye las insertadas dentro de un párrafo. */
export function editorialImages(source: string, includeInline = false): EditorialImage[] {
  const images: EditorialImage[] = [];
  let offset = 0;
  let fence: string | null = null;
  for (const line of source.split('\n')) {
    const marker = FENCE.exec(line)?.[1] ?? null;
    if (marker !== null) {
      if (fence === null) fence = marker[0] ?? '`';
      else if (marker.startsWith(fence)) fence = null;
      offset += line.length + 1;
      continue;
    }
    if (fence === null) {
      let withinLine = line.indexOf('![');
      while (withinLine >= 0) {
        const code = [...line.matchAll(/(`+)[\s\S]*?\1/g)].some(match => withinLine >= match.index && withinLine < match.index + match[0].length);
        let slashes = 0;
        for (let i = withinLine - 1; i >= 0 && line[i] === '\\'; i--) slashes++;
        if (code || slashes % 2 === 1) { withinLine = line.indexOf('![', withinLine + 2); continue; }
        const image = editorialImageAt(source, offset + withinLine, includeInline);
        if (image !== null) images.push(image);
        withinLine = line.indexOf('![', image === null ? withinLine + 2 : image.end - offset);
      }
    }
    offset += line.length + 1;
  }
  return images;
}

/** Escribe una imagen portable: el rol viaja en el título Markdown estándar. */
export function writeEditorialImage(image: Pick<EditorialImage, 'alt' | 'src' | 'layout' | 'caption'>): string {
  // El título Markdown ocupa una línea: el editor puede recibir Enter desde un
  // textarea, pero una aparición editorial sigue siendo un solo enunciado.
  const alt = image.alt.replace(/\s*\n+\s*/g, ' ').replace(/\]/g, '\\]');
  const src = image.src.trim();
  const caption = image.caption.replace(/\s*\n+\s*/g, ' ').trim();
  const title = `vera-layout:${image.layout}${caption === '' ? '' : `|${caption}`}`
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
  return `![${alt}](${src} "${title}")`;
}

function imageElement(url: string, alt: string, title: string | null): string {
  const declared = title === null ? null : IMAGE_LAYOUT_TITLE.exec(title);
  if (declared === null) {
    const named = title === null ? '' : ` title="${quoteAttribute(escapeHtml(title))}"`;
    return `<img src="${quoteAttribute(url)}" alt="${quoteAttribute(alt)}"${named} loading="lazy">`;
  }
  const layout = declared[1];
  const caption = declared[2] ?? '';
  const visual = `<img src="${quoteAttribute(url)}" alt="${quoteAttribute(alt)}" loading="lazy">`;
  return `<span class="editorial-image image-in-paragraph image-layout-${layout}">${visual}${caption === '' ? '' : `<span class="image-caption">${caption}</span>`}</span>`;
}

/** Un medio que no es imagen se ofrece como archivo, no se finge presentado. */
function mediaElement(
  resolved: { url: string; mediaType: string },
  alt: string,
  fallbackLabel: string,
  title: string | null = null,
): string {
  if (resolved.mediaType.startsWith('image/')) {
    return imageElement(resolved.url, alt, title);
  }
  if (resolved.mediaType.startsWith('audio/')) {
    return `<audio class="media-audio" src="${quoteAttribute(resolved.url)}" controls preload="metadata"></audio>`;
  }
  return (
    `<a class="media-file" href="${quoteAttribute(resolved.url)}" ` +
    `data-media-type="${quoteAttribute(resolved.mediaType)}">${alt === '' ? fallbackLabel : alt}</a>`
  );
}

function editorialImageElement(image: EditorialImage, options: RenderOptions): string {
  const resolved = options.resolveAsset?.(image.src) ?? null;
  let visual: string;
  if (resolved !== null) {
    visual = resolved.mediaType.startsWith('image/')
      ? `<img src="${quoteAttribute(escapeHtml(resolved.url))}" alt="${quoteAttribute(escapeHtml(image.alt))}" loading="lazy">`
      : mediaElement(resolved, image.alt, image.src);
  } else {
    const url = safeUrl(escapeHtml(image.src));
    visual = url === null
      ? escapeHtml(image.alt || image.src)
      : `<img src="${url}" alt="${quoteAttribute(escapeHtml(image.alt))}" loading="lazy">`;
  }
  const caption = image.caption === ''
    ? ''
    : `<figcaption>${inlineMarkdown(image.caption, options)}</figcaption>`;
  return (
    `<figure class="editorial-image image-layout-${image.layout}" ` +
    `data-image-layout="${image.layout}" data-image-source="${quoteAttribute(escapeHtml(image.src))}">` +
    `${visual}${caption}</figure>`
  );
}

/**
 * Marcas que viven dentro de una línea. Recibe texto crudo y devuelve HTML
 * seguro: escapa antes de cualquier otra cosa.
 *
 * Todo elemento que lleve atributos se emite y se guarda de inmediato,
 * dejando en su lugar una marca que ninguna regla posterior reconoce. Sin eso,
 * una regla que corre después reescribe lo que hay dentro de un atributo ya
 * emitido: `![a #x](u)` terminaba con un `<span class="tag">` metido dentro del
 * `alt`, y ese `class="tag"` cerraba el atributo y abría otros. El corpus lo
 * produjo solo, con un `*Begriffsschrift*` dentro de un texto alternativo.
 *
 * El orden entre marcas también importa. Las imágenes van antes que los
 * enlaces, porque `![alt](src)` contiene un `[alt](src)` que el enlace se
 * llevaría; y la nota al pie va antes por la misma razón, porque `[^3]` es un
 * corchete.
 */
export function inlineMarkdown(source: string, options: RenderOptions = {}): string {
  // El separador tiene que ser un carácter que el contenido no pueda traer.
  let html = escapeHtml(source.replace(/\u0000/g, ''));

  const held: string[] = [];
  const hold = (fragment: string): string => `${SLOT}${held.push(fragment) - 1}${SLOT}`;

  // Imagen. Una ruta que no pasa el filtro de esquema se degrada a su texto
  // alternativo en vez de desaparecer sin dejar rastro. El `alt` es texto
  // plano por definición de HTML, así que no recibe marcas.
  html = replaceMarkdownLinks(
    html,
    true,
    (whole, alt: string, src: string, title: string | null) => {
      // Si Vera tiene el objeto, la ruta del corpus se traduce a él. Si no, se
      // emite tal cual y la presentación degrada sola.
      const resolved = options.resolveAsset?.(src) ?? null;
      if (resolved !== null) return hold(mediaElement(resolved, alt, src, title));

      const url = safeUrl(src);
      if (url === null) return alt === '' ? whole : alt;
      return hold(imageElement(url, alt, title));
    },
  );

  // Referencia a nota al pie. La identidad única de cada aparición se asigna
  // cuando la página completa está dibujada: inlineMarkdown sólo conoce este
  // fragmento y no puede saber cuántas veces se citó la misma nota fuera de él.
  html = html.replace(/\[\^([^\]\s]+)\]/g, (_whole, id: string) =>
    hold(
      `<sup class="fnref"><a class="fnref-link" data-footnote="${quoteAttribute(id)}" ` +
        `href="#fn-${encodeURIComponent(id)}">${id}</a></sup>`,
    ),
  );

  // Referencia a bloque. El identificador no lleva espacios ni paréntesis, de
  // modo que un texto con paréntesis anidados no se confunde con una.
  html = html.replace(/\(\(([^()\s]+)\)\)/g, (whole, id: string) => {
    const target = options.resolveBlock?.(id) ?? null;
    /*
     * El rótulo se escapa, y hasta ahora no.
     *
     * Todo el texto de un bloque pasa por `escapeHtml` al empezar; esto entra
     * después, así que un bloque citado cuyo texto llevara un `<` salía crudo al
     * HTML. Se notaba poco mientras el rótulo era un extracto corto de la propia
     * memoria de uno; con el bloque entero —que es lo que el papel necesita, ver
     * @invariant AQuotedBlockTravelsAsItsWords— deja de notarse poco.
     */
    const label = escapeHtml(target === null ? id : target.excerpt);
    return hold(
      `<a class="block-ref" data-block="${quoteAttribute(id)}" href="#"` +
        `${target === null ? ' data-dangling="true"' : ''}>${label}</a>`,
    );
  });

  /*
   * Una etiqueta es el nombre de una página, y por eso se enlaza.
   *
   * `#casiopea` y `[[Casiopea]]` nombran lo mismo; que uno llevara a su página y
   * el otro fuera texto de adorno hacía que media clasificación del corpus no
   * se pudiera seguir. Se dibujan distinto —la almohadilla sigue a la vista—
   * pero son el mismo enlace y van por el mismo camino.
   *
   * `#[[con espacios]]` va antes que `[[…]]` a secas: si no, el corchete se
   * llevaría el título y dejaría la almohadilla suelta delante del enlace.
   */
  const wikiLink = (title: string, extra = '', label = title): string =>
    `<a class="wiki${extra}${options.pageExists?.(title) === false ? ' pending' : ''}" ` +
    `data-page="${quoteAttribute(title)}" href="#">${decorate(label)}</a>`;

  // La almohadilla se queda dentro del enlace: es lo que distingue a simple
  // vista una clasificación de una mención, y perderla al volverla enlace sería
  // ganar el destino y perder el sentido.
  const tagLink = (title: string): string => wikiLink(title, ' tag', `#${title}`);

  html = html.replace(/#\[\[([^\]]+)\]\]/g, (_whole, title: string) => hold(tagLink(title)));

  html = html.replace(/\[\[([^\]]+)\]\]/g, (whole, inner: string) => {
    const reference = wikiReference(inner);
    return reference === null ? whole : hold(wikiLink(reference.title, '', reference.label));
  });

  html = replaceMarkdownLinks(
    html,
    false,
    (whole, label: string, href: string) => {
      // El corpus también enlaza assets sin la marca de imagen —PDF, sobre
      // todo—, y esos apuntan al mismo objeto.
      const resolved = options.resolveAsset?.(href) ?? null;
      if (resolved !== null) {
        return hold(
          `<a class="media-file" href="${quoteAttribute(resolved.url)}" ` +
            `data-media-type="${quoteAttribute(resolved.mediaType)}">${decorate(label)}</a>`,
        );
      }

      /*
       * Un ancla no es una dirección: es un sitio de esta misma página.
       *
       * Y en Vera el fragmento de la dirección ya significa otra cosa —un
       * bloque, ver router.ts—, así que emitirlo tal cual no sólo no llevaba a
       * ninguna parte: el enrutador leía el fragmento como una llegada, volvía a
       * pedir la página al servidor y dejaba un paso en el rastro. Un índice de
       * treinta entradas dejaba treinta veces la misma página.
       *
       * Viaja como los otros enlaces internos de VERA —una referencia a página,
       * una cita de bloque—: sin dirección, con el destino en un atributo, y lo
       * resuelve quien conoce la página entera. @invariant AnchorsReachTheirHeading.
       */
      if (href.startsWith('#') && href.length > 1) {
        return hold(
          `<a class="anchor" data-anchor="${quoteAttribute(escapeHtml(href.slice(1)))}" ` +
            `href="#">${decorate(label)}</a>`,
        );
      }

      const url = safeUrl(href);
      if (url === null) return whole;
      const external = /^https?:/i.test(url);
      const attributes = external ? ' rel="noreferrer" target="_blank"' : '';
      return hold(`<a href="${url}"${attributes}>${decorate(label)}</a>`);
    },
  );

  /*
   * Una URL cruda ya es una dirección completa: no necesita que quien escribe
   * vuelva a envolverla en Markdown para que se pueda seguir. Corre después de
   * las marcas explícitas, que ya quedaron apartadas en SLOT, y por eso nunca
   * enlaza otra vez un href ni una imagen.
   */
  html = html.replace(/https?:\/\/[^\s<>]+/g, (found) => {
    let href = found;
    let tail = '';
    while (/[.,;:!?»”'\]]$/.test(href)) {
      tail = href.slice(-1) + tail;
      href = href.slice(0, -1);
    }
    if (href === '') return found;
    const safe = safeUrl(href);
    return safe === null
      ? found
      : `${hold(`<a href="${safe}" rel="noreferrer" target="_blank">${href}</a>`)}${tail}`;
  });

  // El código gana sobre la matemática: `\(x\)` explica su sintaxis y no la
  // compone. Se aparta antes de reconocer las fórmulas.
  html = html.replace(/`([^`\n]+)`/g, (_whole, code: string) => hold(`<code>${code}</code>`));

  // La fuente ya está escapada. Se deshacen sólo las entidades introducidas
  // por escapeHtml para entregar a KaTeX exactamente lo que se escribió.
  html = html.replace(/\\\(([\s\S]*?)\\\)/g, (_whole, escaped: string) => {
    const source = escaped
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
    return hold(mathematicalNotation(source, false));
  });

  html = decorate(html).replace(
    /(^|\s)#([\p{L}\p{N}_-]+)/gu,
    (_whole, before: string, tag: string) => `${before}${tagLink(tag)}`,
  );

  // Un elemento guardado puede contener la marca de otro —una imagen dentro de
  // un enlace—, así que se restituye hasta que no quede ninguna.
  for (let pass = 0; pass < 5 && html.includes(SLOT); pass += 1) {
    html = html.replace(new RegExp(`${SLOT}(\\d+)${SLOT}`, 'g'), (_w, at: string) => held[Number(at)] ?? '');
  }

  return html.replace(/\n/g, '<br>');
}

// --------------------------------------------------------------------------
// Estructura de bloque
// --------------------------------------------------------------------------

const FENCE = /^\s*(`{3,}|~{3,})\s*([\w+-]*)\s*$/;

function namedLines(source: string): Map<string, string> {
  const lines = new Map<string, string>();
  for (const raw of source.split(/\r?\n/)) {
    const found = /^\s*([^:]+):\s*(.*?)\s*$/.exec(raw);
    if (found === null) continue;
    lines.set((found[1] ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), found[2] ?? '');
  }
  return lines;
}

function clipTime(value: string | undefined): number | null {
  if (value === undefined || !/^\d+(?::[0-5]?\d){0,2}$/.test(value.trim())) return null;
  const parts = value.trim().split(':').map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return null;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

function youtubeClip(source: string, hosts: readonly string[]): string | null {
  const first = source.split(/\r?\n/).map((line) => line.trim()).find((line) => /^https:\/\//i.test(line));
  if (first === undefined) return null;
  const video = youtubeVideo(first);
  const values = namedLines(source);
  const start = clipTime(values.get('desde'));
  const end = clipTime(values.get('hasta'));
  if (video === null || start === null || end === null || end <= start) return null;
  const iframe = `<iframe src="https://www.youtube-nocookie.com/embed/${video.id}?start=${start}&end=${end}" height="460"></iframe>`;
  return embedIn(iframe, hosts, {
    className: 'embed-clip',
    caption: `clip ${values.get('desde')}–${values.get('hasta')}`,
    title: 'Clip de YouTube',
    youtubeSource: first,
    source: { label: 'fuente clip', text: source },
  });
}

export type EmbeddedMapPlanarCamera = {
  kind: '2d' | 'd4';
  x: number;
  y: number;
  k: number;
};

export type EmbeddedMap3DCamera = {
  kind: '3d';
  centre: { x: number; y: number; z: number };
  distance: number;
  azimuth: number;
  elevation: number;
};

export type EmbeddedMapCamera = EmbeddedMapPlanarCamera | EmbeddedMap3DCamera;

export interface EmbeddedMapConfig {
  page: string;
  view: '2d' | '3d' | 'd4';
  reach: 1 | 2 | 3;
  rotate: boolean;
  height: number;
  camera?: EmbeddedMapCamera;
}

/** La altura declarada manda en la página ordinaria; Presentación crece por CSS. */
export function embeddedMapHeight(value: number): number | null {
  if (!Number.isInteger(value) || value <= 0 || value > 2400) return null;
  return value;
}

const finiteWithin = (value: unknown, limit = 10_000_000): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;

/** Valida una cámara escrita: es contenido editable, no estado confiable del cliente. */
export function embeddedMapCamera(value: unknown, view: EmbeddedMapConfig['view']): EmbeddedMapCamera | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object') return null;
  const said = value as Record<string, unknown>;
  if ((view === '2d' || view === 'd4') && said['kind'] === view) {
    const { x, y, k } = said;
    if (!finiteWithin(x) || !finiteWithin(y) || !finiteWithin(k, 100) || k <= 0.001) return null;
    return { kind: view, x, y, k };
  }
  if (view !== '3d' || said['kind'] !== '3d' || typeof said['centre'] !== 'object' || said['centre'] === null) {
    return null;
  }
  const centre = said['centre'] as Record<string, unknown>;
  const { distance, azimuth, elevation } = said;
  if (!finiteWithin(centre['x']) || !finiteWithin(centre['y']) || !finiteWithin(centre['z']) ||
      !finiteWithin(distance) || distance <= 0 || !finiteWithin(azimuth) || !finiteWithin(elevation)) return null;
  return {
    kind: '3d',
    centre: { x: centre['x'], y: centre['y'], z: centre['z'] },
    distance,
    azimuth,
    elevation,
  };
}

export function embeddedMapConfig(source: string): EmbeddedMapConfig | null {
  const values = namedLines(source);
  const page = (values.get('pagina') ?? '').replace(/^\[\[|\]\]$/g, '').trim();
  const view = (values.get('vista') ?? '').trim().toLowerCase();
  const reach = Number(values.get('alcance'));
  const rotation = (values.get('rotacion') ?? 'no').trim().toLowerCase();
  const saidHeight = values.get('alto');
  const saidCamera = values.get('camara');
  const height = embeddedMapHeight(
    saidHeight === undefined || saidHeight.trim() === '' ? 640 : Number(saidHeight),
  );
  if (page === '' || !['2d', '3d', 'd4'].includes(view)) return null;
  if (!Number.isInteger(reach) || reach < 1 || reach > 3) return null;
  if (height === null) return null;
  if (!['si', 'sí', 'no'].includes(rotation)) return null;
  if (view !== '3d' && rotation !== 'no') return null;
  let camera: EmbeddedMapCamera | null = null;
  if (saidCamera !== undefined && saidCamera.trim() !== '') {
    try {
      camera = embeddedMapCamera(JSON.parse(saidCamera), view as EmbeddedMapConfig['view']);
    } catch {
      return null;
    }
    if (camera === null) return null;
  }
  return {
    page,
    view: view as EmbeddedMapConfig['view'],
    reach: reach as EmbeddedMapConfig['reach'],
    rotate: view === '3d' && rotation !== 'no',
    height,
    ...(camera === null ? {} : { camera }),
  };
}

function embeddedMap(source: string): string | null {
  const config = embeddedMapConfig(source);
  if (config === null) return null;
  const encoded = encodeURIComponent(JSON.stringify(config));
  const rotation = config.view === '3d' ? ` · rotación ${config.rotate ? 'sí' : 'no'}` : '';
  return `<figure class="embedded-map" style="--embedded-height:${config.height}px">` +
    `<iframe src="/map-frame.html#${encoded}" height="${config.height}" loading="lazy" ` +
    `sandbox="allow-scripts allow-same-origin" referrerpolicy="no-referrer" ` +
    `title="mapa de ${quoteAttribute(escapeHtml(config.page))}, vista ${config.view.toUpperCase()}"></iframe>` +
    `<figcaption>mapa · ${escapeHtml(config.page)} · ${config.view.toUpperCase()} · alcance ${config.reach}${rotation}</figcaption>` +
    `<details><summary>fuente mapa</summary><pre><code>${escapeHtml(source)}</code></pre></details></figure>`;
}

function executableBlock(language: string, source: string, options: RenderOptions): string | null {
  const kind = language.trim().toLowerCase();
  if (kind === 'latex') {
    return `<figure class="mathematical-formula">${mathematicalNotation(source, true)}</figure>`;
  }
  if (kind === 'iframe') return embedIn(source, options.embedHosts ?? []);
  if (kind === 'incrustar' || kind === 'embed') return declarativeEmbed(source, options.embedHosts ?? []);
  if (kind === 'clip') return youtubeClip(source, options.embedHosts ?? []);
  if (kind === 'mapa' || kind === 'map') return embeddedMap(source);
  if (kind === 'mediawiki') {
    return `<figure class="mediawiki-figure"><div class="mediawiki-body">${renderMediaWiki(source)}</div><details><summary>fuente MediaWiki</summary><pre><code>${escapeHtml(source)}</code></pre></details></figure>`;
  }
  if (kind !== 'html-live' && kind !== 'p5js' && kind !== 'svg') return null;

  const title = kind === 'p5js' ? 'sketch p5.js' : kind === 'svg' ? 'ilustración SVG' : 'HTML';
  const bridge = `<script nonce="vera-frame">\n${executableFrameBridge()}\n<\/script>`;
  // En SVG sólo corre el puente exacto de Vera. El hash impide que un <script>
  // o un manejador `onload` pegado dentro de la ilustración gane ejecución.
  const scriptPolicy = kind === 'svg'
    ? `'sha256-${SVG_EXECUTABLE_BRIDGE_SHA256}'`
    : "'unsafe-inline'";
  const svgViewBox = kind === 'svg'
    ? /<svg\b[^>]*\bviewBox\s*=\s*["']\s*[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?[\s,]+[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?[\s,]+(\d*\.?\d+(?:[eE][-+]?\d+)?)[\s,]+(\d*\.?\d+(?:[eE][-+]?\d+)?)\s*["']/i.exec(source)
    : null;
  const svgWidth = Number(svgViewBox?.[1]);
  const svgHeight = Number(svgViewBox?.[2]);
  const intrinsicSize = Number.isFinite(svgWidth) && svgWidth > 0 && Number.isFinite(svgHeight) && svgHeight > 0
    ? ` style="aspect-ratio:${svgWidth} / ${svgHeight};height:auto"`
    : '';
  const frameScrolling = kind === 'svg' ? ' scrolling="no"' : '';
  const svgOverflow = kind === 'svg' ? 'html,body{overflow:hidden}body>svg{width:100%}' : '';
  const frame = kind === 'p5js'
    ? `<iframe data-executable-frame sandbox="allow-scripts" referrerpolicy="no-referrer" loading="lazy" title="${title}" src="/p5-frame.html#${encodeURIComponent(source)}"></iframe>`
    : `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" loading="lazy"${frameScrolling}${intrinsicSize} title="${title}" srcdoc="${quoteAttribute(escapeHtml([
        '<!doctype html><meta charset="utf-8">',
        `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${scriptPolicy}; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'">`,
        `<style>:root{color-scheme:light dark;--bg:transparent;--text:currentColor;--rule:currentColor;--accent:currentColor;--font-body:system-ui,sans-serif;--font-ui:system-ui,sans-serif;--font-mono:ui-monospace,monospace}html,body{margin:0;background:var(--bg);color:var(--text);font:var(--text-size,16px)/var(--line-height,1.55) var(--font-body)}*{box-sizing:border-box}svg{display:block;max-width:100%;height:auto}${svgOverflow}html[data-presentation="true"],html[data-presentation="true"] body{width:100%;height:100%;overflow:hidden}html[data-presentation="true"] body>svg{width:100%;height:auto;max-width:none;max-height:100%;object-fit:contain}</style>`,
        source,
        bridge,
      ].join('\n')))}"></iframe>`;

  const marked = kind === 'p5js' ? frame : frame.replace('<iframe ', '<iframe data-executable-frame ');
  const heightClass = kind === 'p5js' && /\bwindowHeight\b/.test(source) ? ' executable-window-height' : '';

  // La fuente queda siempre al alcance: es la salida segura si el recinto no
  // puede ejecutarla y el camino para inspeccionar exactamente qué se escribió.
  return `<figure class="executable executable-${kind}${heightClass}">${marked}<details><summary>fuente ${title}</summary><pre><code>${escapeHtml(source)}</code></pre></details></figure>`;
}

/**
 * Hash CSP del puente exacto que se inserta entre saltos de línea.
 *
 * La prueba calcula este valor desde `executableFrameBridge()`: si el puente
 * cambia, la CSP no puede quedar silenciosamente apuntando al programa viejo.
 */
export const SVG_EXECUTABLE_BRIDGE_SHA256 = 'LbJon7tuuQgMlo/ZeY8K8IZk0eSvY2fjnPqCUY60GUg=';

/** Puente mínimo del recinto: recibe apariencia y sólo devuelve su talla. */
export function executableFrameBridge(): string {
  return `
const veraFrame = ${JSON.stringify('vera-executable-frame')};
let reportedHeight = -1;
const report = () => {
  const height = Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0);
  if (height === reportedHeight) return;
  reportedHeight = height;
  parent.postMessage({ type: veraFrame, height }, '*');
};
addEventListener('message', event => {
  if (event.source !== parent || event.data?.type !== veraFrame) return;
  const appearance = event.data.appearance;
  if (appearance === null || typeof appearance !== 'object') return;
  for (const [name, value] of Object.entries(appearance.tokens ?? {})) {
    if (/^--[a-z0-9-]+$/.test(name) && typeof value === 'string') document.documentElement.style.setProperty(name, value);
  }
  if (typeof appearance.fontFaces === 'string') {
    let fonts = document.getElementById('vera-frame-fonts');
    if (fonts === null) {
      fonts = document.createElement('style');
      fonts.id = 'vera-frame-fonts';
      document.head.append(fonts);
    }
    if (fonts.textContent !== appearance.fontFaces) fonts.textContent = appearance.fontFaces;
  }
  document.documentElement.dataset.scheme = appearance.scheme === 'dark' ? 'dark' : 'light';
  document.documentElement.style.colorScheme = appearance.scheme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.presentation = event.data.presentation === true ? 'true' : 'false';
  report();
});
new ResizeObserver(report).observe(document.documentElement);
addEventListener('load', report);
document.fonts?.ready.then(report);
report();`;
}
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}> ?(.*)$/;
const BULLET = /^(\s*)[-*+]\s+(.*)$/;
const ORDERED = /^(\s*)(\d+)[.)]\s+(.*)$/;
const FOOTNOTE = /^ {0,3}\[\^([^\]\s]+)\]:\s*(.*)$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_DIVIDER = /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/;

interface ListItem {
  indent: number;
  ordered: boolean;
  ordinal?: number;
  text: string;
}

/** Anida por sangría. Una lista dentro de un bloque rara vez pasa de dos niveles. */
function renderList(items: ListItem[], options: RenderOptions): string {
  let html = '';
  // Cada nivel abierto recuerda con qué etiqueta se abrió: una lista ordenada
  // dentro de una con viñetas tiene que cerrar con </ol>, no con </ul>.
  const open: { indent: number; tag: 'ul' | 'ol' }[] = [];
  const top = (): { indent: number; tag: 'ul' | 'ol' } | undefined => open[open.length - 1];

  for (const item of items) {
    while (open.length > 0 && item.indent < (top()?.indent ?? 0)) {
      html += `</li></${open.pop()?.tag}>`;
    }

    const current = top();
    if (current === undefined || item.indent > current.indent) {
      const tag = item.ordered ? 'ol' : 'ul';
      const start = tag === 'ol' && item.ordinal !== undefined && item.ordinal !== 1
        ? ` start="${item.ordinal}"`
        : '';
      html += `<${tag}${start}>`;
      open.push({ indent: item.indent, tag });
    } else if (current.tag !== (item.ordered ? 'ol' : 'ul')) {
      // Cambiar de viñetas a numeración al mismo nivel abre una lista nueva.
      html += `</li></${open.pop()?.tag}>`;
      const tag = item.ordered ? 'ol' : 'ul';
      const start = tag === 'ol' && item.ordinal !== undefined && item.ordinal !== 1
        ? ` start="${item.ordinal}"`
        : '';
      html += `<${tag}${start}>`;
      open.push({ indent: item.indent, tag });
    } else {
      html += '</li>';
    }

    html += `<li>${inlineMarkdown(item.text, options)}`;
  }

  while (open.length > 0) html += `</li></${open.pop()?.tag}>`;
  return html;
}

/**
 * Renderiza el Markdown de un bloque completo.
 *
 * Devuelve HTML seguro: todo el texto pasa por `escapeHtml` antes de recibir
 * marcado, y ninguna rama emite atributos provenientes del contenido sin
 * escaparlos.
 */
export function renderMarkdown(source: string, options: RenderOptions = {}): string {
  /*
   * Un poema no es HTML arbitrario: es una marca editorial estrecha y segura.
   *
   * Sólo se reconoce cuando envuelve el bloque entero y no lleva atributos.
   * El interior vuelve a pasar por este mismo renderizador, por lo que conserva
   * Markdown y las mismas fronteras de seguridad del resto del corpus. Cualquier
   * variante como `<poem class=...>` sigue viéndose como fuente, en vez de abrir
   * una puerta lateral al HTML activo.
   */
  const poem = /^\s*<poem>([\s\S]*?)<\/poem>\s*$/i.exec(source);
  if (poem !== null) {
    // Como en `<pre>`, el primer salto que sólo separa la etiqueta del texto no
    // forma parte de éste. Todo lo demás —espacios, blancos y sangrías— sí.
    const text = (poem[1] ?? '').replace(/^\r?\n/, '').replace(/\r?\n$/, '');
    return `<div class="poem">${inlineMarkdown(text, options)}</div>`;
  }

  // Un bloque que es una incrustación entera se presenta como tal y no como su
  // marcado. Ver `embedIn` y specs/executable-content-sandbox.allium.
  const embed = embedIn(source, options.embedHosts ?? []);
  if (embed !== null) return embed;

  const googleMap = googleMapIn(source, options.embedHosts ?? []);
  if (googleMap !== null) return googleMap;

  const resource = linkedResourceIn(source);
  if (resource !== null) return resource;

  const lines = source.split('\n');
  let html = '';
  let at = 0;

  const flushParagraph = (buffer: string[]): void => {
    if (buffer.length === 0) return;
    html += `<p>${inlineMarkdown(buffer.join('\n'), options)}</p>`;
    buffer.length = 0;
  };

  const paragraph: string[] = [];

  while (at < lines.length) {
    const line = lines[at] ?? '';

    // Una imagen en línea propia es una pieza editorial. Conserva Markdown
    // estándar como fuente, pero pantalla y papel pueden interpretar su papel,
    // su pie y su relación con la columna sin una segunda representación.
    const imageStart = line.indexOf('![');
    const standaloneImage = imageStart < 0 ? null : editorialImageAt(line, imageStart);
    if (standaloneImage !== null) {
      flushParagraph(paragraph);
      html += editorialImageElement(standaloneImage, options);
      at += 1;
      continue;
    }

    // Código cercado. Su contenido se escapa y no recibe marcado en línea: un
    // ejemplo de código tiene que verse tal como se escribió.
    const fence = FENCE.exec(line);
    if (fence !== null) {
      flushParagraph(paragraph);
      const marker = fence[1] ?? '```';
      const language = fence[2] ?? '';
      const body: string[] = [];
      at += 1;
      while (at < lines.length) {
        const current = lines[at] ?? '';
        const closing = FENCE.exec(current);
        if (closing !== null && (closing[1] ?? '').startsWith(marker[0] ?? '`')) {
          at += 1;
          break;
        }
        body.push(current);
        at += 1;
      }
      /*
       * Una valla que dice `dibujo` no es código: es lo dibujado a mano.
       *
       * Sus trazos son el texto del bloque —ver drawing.ts y
       * specs/hand-drawing.allium— y aquí se vuelven la figura. Sin color:
       * `currentColor` toma la tinta del texto de la página y no hay fondo, así
       * que un dibujo hecho de día se lee de noche.
       *
       * Lo que no se pueda leer como dibujo cae al caso de abajo y se presenta
       * como el bloque de código que es. @invariant
       * WhatCannotBeReadAsADrawingIsReadAsText: un dibujo roto no se arregla
       * solo ni se vacía; se ve lo que hay.
       */
      if (/^dibujo$/i.test(language.trim())) {
        const drawn = drawingSvg(readDrawing(['```dibujo', ...body, '```'].join('\n')));
        if (drawn !== null) {
          html += `<figure class="drawn">${drawn.svg}</figure>`;
          continue;
        }
      }

      const executable = executableBlock(language, body.join('\n'), options);
      if (executable !== null) {
        html += executable;
        continue;
      }

      // El lenguaje viene de la línea cruda, así que aquí sí hay que escapar
      // todo: `quoteAttribute` sólo completa lo que `escapeHtml` ya hizo.
      const attribute =
        language === '' ? '' : ` class="language-${quoteAttribute(escapeHtml(language))}"`;
      html += `<pre><code${attribute}>${escapeHtml(body.join('\n'))}</code></pre>`;
      continue;
    }

    if (line.trim() === '') {
      flushParagraph(paragraph);
      at += 1;
      continue;
    }

    if (RULE.test(line)) {
      flushParagraph(paragraph);
      html += '<hr>';
      at += 1;
      continue;
    }

    // El título de la página ya es el h1 del documento, así que un `#` de bloque
    // entra un nivel más abajo y el esquema de encabezados no queda con dos h1.
    const heading = HEADING.exec(line);
    if (heading !== null) {
      flushParagraph(paragraph);
      const level = Math.min(6, (heading[1] ?? '#').length + 1);
      html += `<h${level}>${inlineMarkdown(heading[2] ?? '', options)}</h${level}>`;
      at += 1;
      continue;
    }

    const footnote = FOOTNOTE.exec(line);
    if (footnote !== null) {
      flushParagraph(paragraph);
      const id = footnote[1] ?? '';
      html +=
        `<div class="footnote" id="fn-${encodeURIComponent(id)}" data-footnote="${quoteAttribute(id)}">` +
        `<span class="footnote-id">${escapeHtml(id)}</span>` +
        `<span class="footnote-body">${inlineMarkdown(footnote[2] ?? '', options)}` +
        `<a class="footnote-back" data-footnote-back="${quoteAttribute(id)}" ` +
        `href="#fnref-${encodeURIComponent(id)}" aria-label="volver a la referencia ${quoteAttribute(id)}">↩</a>` +
        `</span></div>`;
      at += 1;
      continue;
    }

    if (QUOTE.test(line)) {
      flushParagraph(paragraph);
      const body: string[] = [];
      while (at < lines.length) {
        const quoted = QUOTE.exec(lines[at] ?? '');
        if (quoted === null) break;
        body.push(quoted[1] ?? '');
        at += 1;
      }
      html += `<blockquote>${inlineMarkdown(body.join('\n'), options)}</blockquote>`;
      continue;
    }

    // Tabla: exige la fila separadora, para no confundir con un texto que
    // simplemente contiene barras verticales.
    if (TABLE_ROW.test(line) && TABLE_DIVIDER.test(lines[at + 1] ?? '')) {
      flushParagraph(paragraph);
      const head = markdownTableCells(line) ?? [];
      const divider = markdownTableCells(lines[at + 1] ?? '') ?? [];
      at += 2;
      const body: string[][] = [];
      while (at < lines.length && TABLE_ROW.test(lines[at] ?? '')) {
        body.push(markdownTableCells(lines[at] ?? '') ?? []);
        at += 1;
      }
      const alignment = (index: number): 'left' | 'center' | 'right' => {
        const cell = (divider[index] ?? '').replace(/\s/g, '');
        if (cell.startsWith(':') && cell.endsWith(':')) return 'center';
        if (cell.endsWith(':')) return 'right';
        return 'left';
      };
      const alignmentAttribute = (index: number): string => {
        const value = alignment(index);
        return value === 'left' ? '' : ` data-align="${value}"`;
      };
      const rowHeaders = head.every((cell) => cell.trim() === '');
      const headRow = rowHeaders ? '' : `<thead><tr>${head.map((cell, index) =>
        `<th scope="col"${alignmentAttribute(index)}>${inlineMarkdown(cell, options)}</th>`,
      ).join('')}</tr></thead>`;
      const rows = body
        .map((row) => `<tr>${row.map((cell, index) =>
          rowHeaders && index === 0
            ? `<th scope="row"${alignmentAttribute(index)}>${inlineMarkdown(cell, options)}</th>`
            : `<td${alignmentAttribute(index)}>${inlineMarkdown(cell, options)}</td>`,
        ).join('')}</tr>`)
        .join('');
      html += `<div class="table-scroll"><table>${headRow}<tbody>${rows}</tbody></table></div>`;
      continue;
    }

    if (BULLET.test(line) || ORDERED.test(line)) {
      flushParagraph(paragraph);
      const items: ListItem[] = [];
      while (at < lines.length) {
        const current = lines[at] ?? '';
        if (current.trim() === '') {
          let next = at + 1;
          while (next < lines.length && (lines[next] ?? '').trim() === '') next += 1;
          if (!BULLET.test(lines[next] ?? '') && !ORDERED.test(lines[next] ?? '')) break;
          // Una línea vacía afloja la lista; no la termina si después continúa
          // otra marca. Vera no envuelve aún cada ítem suelto en <p>, pero sí
          // conserva la continuidad y, con ella, la numeración del <ol>.
          at = next;
          continue;
        }
        const bullet = BULLET.exec(current);
        const ordered = ORDERED.exec(current);
        if (bullet === null && ordered === null) break;
        items.push({
          indent: ((ordered ?? bullet)?.[1] ?? '').length,
          ordered: ordered !== null,
          ...(ordered === null ? {} : { ordinal: Number(ordered[2] ?? '1') }),
          text: ordered === null ? (bullet?.[2] ?? '') : (ordered[3] ?? ''),
        });
        at += 1;
      }
      html += renderList(items, options);
      continue;
    }

    paragraph.push(line);
    at += 1;
  }

  flushParagraph(paragraph);
  return html;
}
