// Activación deliberada de contenido remoto.
//
// El renderizador sólo entrega metadatos inertes. Este módulo crea el iframe
// después de «Mostrar», o cuando esta persona ya recordó al servidor en este
// aparato. La autorización del corpus y la preferencia del lector son estados
// distintos y ninguno amplía al otro.

const MEMORY_KEY = 'vera.embed.remembered-hosts.v1';

export interface EmbedPreferenceStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function store(): EmbedPreferenceStore | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export function rememberedEmbedHosts(storage: EmbedPreferenceStore | null = store()): Set<string> {
  if (storage === null) return new Set();
  try {
    const value: unknown = JSON.parse(storage.getItem(MEMORY_KEY) ?? '[]');
    if (!Array.isArray(value)) return new Set();
    return new Set(value.filter((one): one is string =>
      typeof one === 'string' && /^[a-z0-9.-]+(?::\d+)?$/i.test(one)
    ).map((one) => one.toLowerCase()));
  } catch {
    return new Set();
  }
}

function writeRemembered(hosts: Set<string>, storage: EmbedPreferenceStore | null = store()): void {
  if (storage === null) return;
  try {
    storage.setItem(MEMORY_KEY, JSON.stringify([...hosts].sort()));
  } catch {
    // La lectura sigue funcionando aunque el aparato no permita preferencias.
  }
}

export function rememberEmbedHost(host: string, storage: EmbedPreferenceStore | null = store()): void {
  const hosts = rememberedEmbedHosts(storage);
  hosts.add(host.toLowerCase());
  writeRemembered(hosts, storage);
}

export function forgetEmbedHost(host: string, storage: EmbedPreferenceStore | null = store()): void {
  const hosts = rememberedEmbedHosts(storage);
  hosts.delete(host.toLowerCase());
  writeRemembered(hosts, storage);
}

function forgetControl(figure: HTMLElement, host: string): void {
  const caption = figure.querySelector('figcaption');
  if (caption === null || caption.querySelector('.embed-forget') !== null) return;
  const forget = document.createElement('button');
  forget.type = 'button';
  forget.className = 'embed-forget';
  forget.textContent = 'Pedir permiso la próxima vez';
  forget.addEventListener('click', () => {
    forgetEmbedHost(host);
    forget.remove();
  });
  caption.append(forget);
}

/** Convierte exactamente una puerta inerte en su iframe confinado. */
export function activateRemoteEmbed(gate: HTMLElement, remember = false): HTMLIFrameElement | null {
  const src = gate.dataset['embedSrc'];
  const host = gate.dataset['embedHost'];
  const title = gate.dataset['embedTitle'];
  const sandbox = gate.dataset['embedSandbox'];
  const referrerPolicy = gate.dataset['embedReferrerpolicy'];
  const height = Number(gate.dataset['embedHeight']);
  if (src === undefined || host === undefined || title === undefined || sandbox === undefined ||
      referrerPolicy === undefined || !Number.isInteger(height) || height < 120 || height > 2000) return null;

  if (remember) rememberEmbedHost(host);
  const frame = document.createElement('iframe');
  frame.src = src;
  frame.height = String(height);
  frame.loading = 'lazy';
  frame.title = title;
  frame.referrerPolicy = referrerPolicy as ReferrerPolicy;
  frame.setAttribute('sandbox', sandbox);
  const allow = gate.dataset['embedAllow'];
  if (allow !== undefined && allow !== '') frame.setAttribute('allow', allow);
  if (allow?.split(';').map((one) => one.trim()).includes('fullscreen') === true) frame.allowFullscreen = true;
  const figure = gate.closest<HTMLElement>('figure.embed');
  gate.replaceWith(frame);
  if (remember && figure !== null) forgetControl(figure, host);
  frame.focus({ preventScroll: true });
  return frame;
}

/** Conecta puertas nuevas sin duplicar oyentes al redibujar un bloque. */
export function wireRemoteEmbeds(root: ParentNode): void {
  const remembered = rememberedEmbedHosts();
  for (const gate of root.querySelectorAll<HTMLElement>('.embed-gate[data-embed-host]')) {
    const host = gate.dataset['embedHost'];
    if (host === undefined) continue;
    if (remembered.has(host.toLowerCase())) {
      const frame = activateRemoteEmbed(gate);
      const figure = frame?.closest<HTMLElement>('figure.embed') ?? null;
      if (figure !== null) forgetControl(figure, host);
      continue;
    }
    if (gate.dataset['embedWired'] === 'true') continue;
    gate.dataset['embedWired'] = 'true';
    const show = gate.querySelector<HTMLButtonElement>('.embed-load');
    const remember = gate.querySelector<HTMLInputElement>('.embed-remember');
    show?.addEventListener('click', () => activateRemoteEmbed(gate, remember?.checked === true));
  }
}

