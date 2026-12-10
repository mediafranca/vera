import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { DEFAULT_TOKENS, session } from './tokens.ts';

/**
 * El color y la letra de esta pantalla, antes de que arranque el resto de la
 * aplicación.
 *
 * @guarantee EditableDesignSystem, tokens.ts: el diseño de Vera es uno solo y
 * se ajusta desde dentro de la aplicación, no dos veces. Esta pantalla llega
 * antes de que `main.ts` cargue —quien la abre puede no tener nada en
 * caché— así que no puede depender del arranque para verse como Vera; pero
 * "no depender del arranque" no es lo mismo que "inventar su propia paleta".
 * Usa los mismos `DEFAULT_TOKENS` y respeta la preferencia de esquema ya
 * guardada, igual que `applyTokens` lo haría una vez arrancada.
 */
interface CriticalPalette {
  bg: string;
  bgRaised: string;
  text: string;
  textDim: string;
  rule: string;
  accent: string;
  danger: string;
  fontUi: string;
}

function criticalPalette(): CriticalPalette {
  const scheme = session.scheme();
  const value = (name: string): string =>
    DEFAULT_TOKENS.find((token) => token.name === name)?.[scheme] ?? '';
  return {
    bg: value('--bg'),
    bgRaised: value('--bg-raised'),
    text: value('--text'),
    textDim: value('--text-dim'),
    rule: value('--rule'),
    accent: value('--accent'),
    danger: value('--danger'),
    fontUi: value('--font-ui'),
  };
}

const json = async (path: string, method = 'GET', body?: unknown): Promise<any> => {
  const response = await fetch(path, { method, credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error ?? `HTTP ${response.status}`);
  return value;
};

const shell = (title: string, markText = 'Vera · invitación'): HTMLElement => {
  // La invitación es la puerta de entrada y tiene que seguir siendo legible aun
  // si el armazón quedó en la caché con una hoja compilada que el servidor ya no
  // conserva. El estilo crítico viaja con el mismo módulo que dibuja la página;
  // la hoja general puede enriquecerlo, pero no es una dependencia para entrar.
  if (document.querySelector('#invitation-critical-style') === null) {
    const p = criticalPalette();
    const style = document.createElement('style');
    style.id = 'invitation-critical-style';
    style.textContent = `
      #vera-root[data-layout='invitation']{display:grid;grid-template-columns:1fr;grid-template-areas:none;height:auto;min-height:100dvh;place-items:center;background:${p.bg};color:${p.text};font-family:${p.fontUi}}
      .invitation-access{box-sizing:border-box;width:min(100% - 2rem,36rem);margin:2rem auto;padding:clamp(1.5rem,5vw,3rem);border:1px solid ${p.rule};border-radius:1.25rem;background:${p.bgRaised}}
      .invitation-mark{margin:0;color:${p.textDim};font-size:.78rem;font-weight:650;letter-spacing:.09em;text-transform:uppercase}
      .invitation-access h1{margin:.45rem 0 1rem;color:${p.text};font-family:${p.fontUi};font-size:clamp(1.6rem,6vw,2.4rem);font-weight:600;line-height:1.15}
      .invitation-detail{margin:0 0 1.75rem;color:${p.textDim};line-height:1.55}
      .invitation-field{display:grid;gap:.45rem;margin:0 0 1rem;color:${p.text};font-size:.88rem;font-weight:650}
      .invitation-field input{box-sizing:border-box;width:100%;padding:.8rem .9rem;border:1px solid ${p.rule};border-radius:.55rem;background:${p.bg};color:${p.text};font:inherit;font-weight:400}
      .invitation-field input:focus{outline:3px solid color-mix(in srgb, ${p.accent} 30%, transparent);border-color:${p.accent}}
      .invitation-access button{width:100%;padding:.85rem 1rem;border:0;border-radius:.55rem;background:${p.accent};color:${p.bg};font:inherit;font-weight:650;cursor:pointer}
      .invitation-access button:disabled{cursor:wait;opacity:.58}
      .shared-notice{margin:1rem 0 0;color:${p.textDim};line-height:1.45}
      .shared-notice[data-bad='true']{color:${p.danger}}
    `;
    document.head.append(style);
  }
  document.querySelector('#sin-arranque')?.remove();
  const root = document.querySelector<HTMLElement>('#vera-root')!;
  root.dataset['layout'] = 'invitation';
  root.innerHTML = '';
  const main = document.createElement('main');
  main.className = 'invitation-access';
  const mark = document.createElement('p'); mark.className = 'invitation-mark'; mark.textContent = markText;
  const heading = document.createElement('h1'); heading.textContent = title;
  main.append(mark, heading); root.append(main);
  return main;
};

const notice = (main: HTMLElement, said: string, bad = false): void => {
  let node = main.querySelector<HTMLElement>('.shared-notice');
  if (node === null) { node = document.createElement('p'); node.className = 'shared-notice'; main.append(node); }
  node.dataset['bad'] = String(bad); node.textContent = said;
};

const suggestedDeviceName = (): string => /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)
  ? 'Mi teléfono' : 'Mi computador';

function deviceNameField(): { field: HTMLLabelElement; input: HTMLInputElement } {
  const field = document.createElement('label'); field.className = 'invitation-field';
  field.textContent = 'Nombre de este dispositivo';
  const input = document.createElement('input'); input.required = true; input.maxLength = 80;
  input.autocomplete = 'off'; input.value = suggestedDeviceName();
  field.append(input);
  return { field, input };
}

async function authenticateNamedParticipant(participant: string): Promise<void> {
  const current = await fetch('/human-auth/me', { credentials: 'same-origin' });
  if (current.ok) {
    const me = await current.json() as { participant?: string };
    if (me.participant === participant) return;
  }
  const options = await json('/human-auth/authentication/options', 'POST', { participant });
  const response = await startAuthentication({ optionsJSON: options });
  await json('/human-auth/authentication/verify', 'POST', { participant, response });
}

async function invitation(id: string, secret: string): Promise<void> {
  const main = shell('Invitación');
  try {
    const preview = await json(`/invitations/${encodeURIComponent(id)}?secret=${encodeURIComponent(secret)}`);
    main.querySelector('h1')!.textContent = preview.space;
    const detail = document.createElement('p'); detail.className = 'invitation-detail';
    detail.textContent = preview.proofMode === 'identified'
      ? `Enlace privado para ${preview.participantName}. Debe confirmar su identidad desde un dispositivo registrado; reenviar esta URL no concede acceso. Vence ${new Date(preview.expiresAt).toLocaleString()}.`
      : `Invitación para ${preview.participantName}. Acceso ${preview.permissions.join(', ')}. Vence ${new Date(preview.expiresAt).toLocaleString()}.`;
    const accept = document.createElement('button');
    accept.textContent = preview.proofMode === 'identified' ? 'Confirmar mi identidad' : 'Entrar a Vera';
    accept.onclick = () => void (async () => {
      accept.disabled = true;
      notice(main, preview.proofMode === 'identified' ? 'Comprobando tu identidad…' : 'Activando tu acceso…');
      try {
        if (preview.proofMode === 'identified') await authenticateNamedParticipant(preview.participant);
        const redeemed = await json(`/invitations/${encodeURIComponent(id)}/redeem`, 'POST',
          { secret });
        if (redeemed.enrollment !== null && redeemed.enrollmentSecret !== null) {
          sessionStorage.setItem('vera-passkey-enrollment', JSON.stringify({
            enrollment: redeemed.enrollment, secret: redeemed.enrollmentSecret,
          }));
        }
        localStorage.setItem(`vera-human:${redeemed.spaceSlug}`, redeemed.participant);
        location.assign(`/s/${encodeURIComponent(redeemed.spaceSlug)}`);
      } catch (error) {
        notice(main, error instanceof Error ? error.message : 'No se pudo aceptar la invitación.', true);
        accept.disabled = false;
      }
    })();
    main.append(detail, accept);
  } catch (error) { notice(main, error instanceof Error ? error.message : 'La invitación no está disponible.', true); }
}

async function collectiveInvitation(id: string, secret: string): Promise<void> {
  const main = shell('Invitación a Vera');
  try {
    const preview = await json(`/collective-invitations/${encodeURIComponent(id)}?secret=${encodeURIComponent(secret)}`);
    const detail = document.createElement('p'); detail.className = 'invitation-detail';
    detail.textContent = `Invitación para ${preview.participantName}. Rol: ${preview.role}. Vence ${new Date(preview.expiresAt).toLocaleString()}.`;
    const accept = document.createElement('button'); accept.textContent = 'Entrar a Vera';
    accept.onclick = () => void (async () => {
      accept.disabled = true; notice(main, 'Activando tu autoridad…');
      try {
        const redeemed = await json(`/collective-invitations/${encodeURIComponent(id)}/redeem`, 'POST',
          { secret });
        sessionStorage.setItem('vera-passkey-enrollment', JSON.stringify({
          enrollment: redeemed.enrollment, secret: redeemed.enrollmentSecret,
        }));
        localStorage.setItem('vera-human:instance', redeemed.participant);
        location.assign('/');
      } catch (error) {
        notice(main, error instanceof Error ? error.message : 'No se pudo aceptar la invitación.', true);
        accept.disabled = false;
      }
    })();
    main.append(detail, accept);
  } catch (error) { notice(main, error instanceof Error ? error.message : 'La invitación no está disponible.', true); }
}

async function login(): Promise<void> {
  const main = shell('Entrar a Vera');
  const detail = document.createElement('p'); detail.className = 'invitation-detail';
  detail.textContent = 'Confirma desde uno de tus dispositivos registrados. Vera comprueba tu identidad y luego aplica el rol que esté vigente para ti.';
  const field = document.createElement('label'); field.className = 'invitation-field'; field.textContent = 'Tu identidad';
  const identity = document.createElement('input');
  identity.placeholder = 'Nombre o identificador'; identity.autocomplete = 'username webauthn';
  identity.value = localStorage.getItem('vera-human:instance') ?? '';
  field.append(identity);
  const enter = document.createElement('button'); enter.textContent = 'Entrar';
  enter.onclick = () => void (async () => {
    const participant = identity.value.trim();
    if (participant === '') { identity.focus(); notice(main, 'Escribe tu nombre o identificador.', true); return; }
    enter.disabled = true; notice(main, 'Esperando la confirmación del dispositivo…');
    try {
      const options = await json('/human-auth/authentication/options', 'POST', { participant });
      const response = await startAuthentication({ optionsJSON: options });
      await json('/human-auth/authentication/verify', 'POST', { participant, response });
      localStorage.setItem('vera-human:instance', participant);
      const requested = new URL(location.href).searchParams.get('returnTo') ?? '/';
      const returnTo = /^\/oauth\/consent\?id=oauth-request:[A-Za-z0-9_-]+$/.test(requested) ? requested : '/';
      location.assign(returnTo);
    } catch (error) {
      notice(main, error instanceof Error ? error.message : 'No se pudo iniciar la sesión.', true);
      enter.disabled = false;
    }
  })();
  main.append(detail, field, enter);
}

interface PendingPasskeyEnrollment { enrollment: string; secret: string }

function pendingPasskeyEnrollment(): PendingPasskeyEnrollment | null {
  const raw = sessionStorage.getItem('vera-passkey-enrollment');
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PendingPasskeyEnrollment>;
    return typeof parsed.enrollment === 'string' && typeof parsed.secret === 'string'
      ? { enrollment: parsed.enrollment, secret: parsed.secret } : null;
  } catch { return null; }
}

/** Offers durable access only after the invitation has already opened Vera. */
export function offerPasskeyEnrollment(): void {
  const pending = pendingPasskeyEnrollment();
  if (pending === null) return;

  const dialog = document.createElement('dialog');
  dialog.className = 'passkey-enrollment-dialog';
  const title = document.createElement('h2'); title.textContent = 'Guarda tu acceso en este dispositivo';
  const explanation = document.createElement('p');
  explanation.textContent = 'Tu acceso ya está activo. Pulsa el botón y confirma como te lo pida este dispositivo; no tienes que guardar ni recordar nada.';
  const steps = document.createElement('ol'); steps.className = 'passkey-steps';
  for (const said of [
    'Pulsa “Guardar mi acceso aquí”.',
    'Tu dispositivo abrirá su propia ventana de confirmación.',
    'Confirma como te lo pida el dispositivo: con PIN, huella o rostro. Vera no recibe ese dato.',
  ]) {
    const step = document.createElement('li'); step.textContent = said; steps.append(step);
  }
  const consequence = document.createElement('p');
  consequence.textContent = 'Si eliges “Ahora no”, seguirás dentro con esta sesión. Si la pierdes, necesitarás otra invitación.';
  const named = deviceNameField();
  const actions = document.createElement('div'); actions.className = 'dialog-actions';
  const later = document.createElement('button'); later.textContent = 'Ahora no';
  const create = document.createElement('button'); create.className = 'dialog-primary-action'; create.textContent = 'Guardar mi acceso aquí';
  actions.append(later, create);
  later.onclick = () => {
    sessionStorage.removeItem('vera-passkey-enrollment');
    dialog.close();
  };
  create.onclick = () => void (async () => {
    create.disabled = true; later.disabled = true; create.textContent = 'Abriendo tu dispositivo…';
    try {
      const options = await json('/human-auth/registration/options', 'POST', pending);
      const response = await startRegistration({ optionsJSON: options });
      await json('/human-auth/registration/verify', 'POST', { ...pending, response, label: named.input.value });
      sessionStorage.removeItem('vera-passkey-enrollment');
      title.textContent = 'Acceso guardado';
      explanation.textContent = 'Podrás volver a entrar confirmando con este dispositivo.';
      steps.remove(); consequence.remove(); actions.replaceChildren();
      const done = document.createElement('button'); done.className = 'dialog-primary-action'; done.textContent = 'Continuar';
      done.onclick = () => dialog.close(); actions.append(done);
    } catch (error) {
      create.disabled = false; later.disabled = false; create.textContent = 'Volver a intentar';
      consequence.textContent = error instanceof Error ? error.message : 'No se pudo guardar el acceso. Puedes intentarlo nuevamente o seguir con esta sesión.';
      consequence.dataset['bad'] = 'true';
    }
  })();
  dialog.addEventListener('close', () => dialog.remove());
  dialog.append(title, explanation, steps, named.field, consequence, actions);
  document.body.append(dialog); dialog.showModal();
}

/** Registra otro autenticador sin crear otra persona ni repetir la invitación. */
async function deviceEnrollment(enrollment: string, secret: string, returnTo: string): Promise<void> {
  const main = shell('Añadir este dispositivo', 'Vera · acceso');
  const detail = document.createElement('p'); detail.className = 'invitation-detail';
  detail.textContent = 'Comprobando para quién es este acceso…';
  const named = deviceNameField();
  const add = document.createElement('button'); add.textContent = 'Añadir este dispositivo'; add.hidden = true;
  main.append(detail, named.field, add);
  try {
    const options = await json('/human-auth/registration/options', 'POST', { enrollment, secret });
    const name = String(options?.user?.displayName ?? options?.user?.name ?? 'esta identidad');
    detail.textContent = `Estás añadiendo este dispositivo a la identidad de ${name}. Confirma con su PIN, huella o rostro.`;
    add.hidden = false;
    add.onclick = () => void (async () => {
      add.disabled = true; add.textContent = 'Esperando confirmación…';
      try {
        const response = await startRegistration({ optionsJSON: options });
        await json('/human-auth/registration/verify', 'POST', { enrollment, secret, response, label: named.input.value });
        location.assign(returnTo);
      } catch (error) {
        notice(main, error instanceof Error ? error.message : 'No se pudo añadir este dispositivo.', true);
        add.disabled = false; add.textContent = 'Volver a intentar';
      }
    })();
  } catch (error) {
    detail.textContent = error instanceof Error ? error.message : 'Este código venció o ya fue utilizado.';
  }
}

/**
 * rule OwnerAuthorizesOwnAuthenticatorFromMachine (shared-space-access.allium).
 *
 * A diferencia de `invitation()`, no hay nombre que pedir ni invitación que
 * canjear: la matrícula ya existe, la creó `npm run owner:enroll-passkey`
 * desde la máquina, y esta pantalla sólo lleva a cabo la ceremonia WebAuthn
 * sobre una identidad que ya es dueña del grafo.
 */
async function ownerEnrollment(enrollment: string, secret: string): Promise<void> {
  const main = shell('Registrar este dispositivo');
  const detail = document.createElement('p'); detail.className = 'invitation-detail';
  detail.textContent = 'Esta matrícula la autorizaste desde la máquina que sostiene tu corpus. Registra este dispositivo para entrar como quien eres.';
  const named = deviceNameField();
  const register = document.createElement('button'); register.textContent = 'Registrar este dispositivo';
  register.onclick = () => void (async () => {
    register.disabled = true; notice(main, 'Preparando el dispositivo…');
    try {
      const options = await json('/human-auth/registration/options', 'POST', { enrollment, secret });
      const response = await startRegistration({ optionsJSON: options });
      const registered = await json('/human-auth/registration/verify', 'POST', {
        enrollment, secret, response, label: named.input.value,
      });
      localStorage.setItem('vera-human:instance', registered.participant);
      location.assign('/');
    } catch (error) {
      notice(main, error instanceof Error ? error.message : 'No se pudo registrar el dispositivo.', true);
      register.textContent = 'volver a intentar';
      register.disabled = false;
    }
  })();
  main.append(detail, named.field, register);
}

export function handlesSharedAccess(): boolean {
  if (location.pathname === '/login') {
    void login();
    return true;
  }
  const invite = /^\/invite\/([^/]+)$/.exec(location.pathname);
  if (invite !== null) {
    void invitation(decodeURIComponent(invite[1] ?? ''), new URL(location.href).searchParams.get('secret') ?? '');
    return true;
  }
  const collective = /^\/collective-invite\/([^/]+)$/.exec(location.pathname);
  if (collective !== null) {
    void collectiveInvitation(decodeURIComponent(collective[1] ?? ''),
      new URL(location.href).searchParams.get('secret') ?? '');
    return true;
  }
  const enroll = /^\/enroll-owner\/([^/]+)$/.exec(location.pathname);
  if (enroll !== null) {
    void ownerEnrollment(decodeURIComponent(enroll[1] ?? ''), new URL(location.href).searchParams.get('secret') ?? '');
    return true;
  }
  const device = /^\/enroll-device\/([^/]+)$/.exec(location.pathname);
  if (device !== null) {
    const fragment = new URLSearchParams(location.hash.replace(/^#/, ''));
    const secret = fragment.get('secret') ?? '';
    const requestedReturn = new URL(location.href).searchParams.get('returnTo') ?? '/';
    const returnTo = /^\/s\/[^/]+(?:\/.*)?$/.test(requestedReturn) ? requestedReturn : '/';
    history.replaceState(null, '', `${location.pathname}${location.search}`);
    void deviceEnrollment(decodeURIComponent(device[1] ?? ''), secret, returnTo);
    return true;
  }
  // Un espacio no es una aplicación aparte. No existe un lector alternativo:
  // toda ruta `/s/<slug>` arranca Vera y el servidor sólo cerca su subgrafo y
  // su autoridad. Este módulo interviene exclusivamente en `/invite/<id>` y
  // `/enroll-owner/<id>`.
  return false;
}
