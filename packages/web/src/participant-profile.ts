// La identidad operativa como una superficie navegable de sistema.
//
// No es una página del corpus: se deriva de participación, credenciales y
// registro. Una página semántica puede enlazarse explícitamente sin adquirir por
// eso permisos ni autoridad sobre la autoría histórica.

import { api, type CredentialView, type ParticipantProfileView } from './api.ts';
import { participantActivityPath, participantProfilePath } from './activity-page.ts';
import { veraAlert, veraConfirm } from './confirm-dialog.ts';
import { administrationBreadcrumb } from './configuration-surface.ts';
import { icon } from './icons.ts';

export { participantProfilePath };

export function participantProfileTitle(name: string): string {
  return `Participante:${name}`;
}

function fact(label: string, value: string): HTMLDivElement {
  const row = document.createElement('div');
  const term = document.createElement('dt');
  term.textContent = label;
  const description = document.createElement('dd');
  description.textContent = value;
  row.append(term, description);
  return row;
}

const scopeNames: Record<string, string> = {
  read: 'leer', write: 'escribir', discard: 'descartar', capture: 'capturar',
};

function revealSecret(host: HTMLElement, secret: string): void {
  const notice = document.createElement('aside'); notice.className = 'participant-credential-secret';
  const heading = document.createElement('strong'); heading.textContent = 'Copia la clave ahora';
  const explanation = document.createElement('p');
  explanation.textContent = 'Vera no puede volver a mostrarla. Guárdala en el cliente que actuará como este agente.';
  const value = document.createElement('textarea'); value.readOnly = true; value.value = secret; value.rows = 3;
  const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = 'Copiar clave';
  copy.onclick = () => void navigator.clipboard.writeText(secret).then(() => { copy.textContent = 'Clave copiada'; });
  notice.append(heading, explanation, value, copy); host.prepend(notice); value.select();
}

function credentialEditor(
  credential: CredentialView,
  refresh: () => void,
): HTMLElement {
  const item = document.createElement('li'); item.className = 'participant-credential';
  const heading = document.createElement('strong'); heading.textContent = credential.label;
  const state = document.createElement('small');
  state.textContent = `${credential.status === 'active' ? 'activa' : 'revocada'} · ${credential.scopes.map((scope) => scopeNames[scope] ?? scope).join(', ')} · emitida ${new Date(credential.issuedAt).toLocaleString()}`;
  const identity = document.createElement('code'); identity.textContent = credential.id;
  item.append(heading, state, identity);
  if (credential.status !== 'active') return item;

  const actions = document.createElement('div'); actions.className = 'participant-credential-actions';
  const permissions = document.createElement('button'); permissions.type = 'button'; permissions.textContent = 'Actualizar permisos';
  permissions.disabled = credential.scopes.includes('capture');
  permissions.title = permissions.disabled ? 'Las credenciales de captura usan una puerta especializada' : 'Cambiar alcances de esta misma clave';
  permissions.onclick = () => {
    const form = document.createElement('form'); form.className = 'participant-credential-scope-editor';
    const checks = new Map<string, HTMLInputElement>();
    for (const scope of ['read', 'write', 'discard']) {
      const label = document.createElement('label'); const box = document.createElement('input'); box.type = 'checkbox';
      box.checked = credential.scopes.includes(scope); checks.set(scope, box); label.append(box, scopeNames[scope] ?? scope); form.append(label);
    }
    const save = document.createElement('button'); save.type = 'submit'; save.textContent = 'Guardar permisos';
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancelar'; cancel.onclick = () => form.remove();
    form.append(save, cancel);
    form.onsubmit = (event) => void (async () => {
      event.preventDefault();
      const scopes = [...checks].filter(([, box]) => box.checked).map(([scope]) => scope);
      if (scopes.length === 0) { await veraAlert('Una credencial necesita al menos un permiso.'); return; }
      save.disabled = true;
      try { await api.rescopeCredential(credential.id, scopes); refresh(); }
      catch (error) { save.disabled = false; await veraAlert(error instanceof Error ? error.message : 'No se pudieron cambiar los permisos.'); }
    })();
    item.append(form); save.focus();
  };
  const rotate = document.createElement('button'); rotate.type = 'button'; rotate.textContent = 'Renovar clave';
  rotate.onclick = () => void (async () => {
    if (!await veraConfirm('Se emitirá una clave nueva con los mismos permisos y la anterior quedará revocada inmediatamente.')) return;
    rotate.disabled = true;
    try {
      const made = await api.rotateCredential(credential.id);
      state.textContent = `revocada · ${credential.scopes.map((scope) => scopeNames[scope] ?? scope).join(', ')} · sustituida por ${made.credential.label}`;
      actions.remove();
      revealSecret(item, made.secret);
    }
    catch (error) { rotate.disabled = false; await veraAlert(error instanceof Error ? error.message : 'No se pudo renovar la clave.'); }
  })();
  const revoke = document.createElement('button'); revoke.type = 'button'; revoke.className = 'danger'; revoke.textContent = 'Revocar';
  revoke.onclick = () => void (async () => {
    if (!await veraConfirm(`La clave «${credential.label}» dejará de funcionar inmediatamente.`)) return;
    revoke.disabled = true;
    try { await api.revokeCredential(credential.id); refresh(); }
    catch (error) { revoke.disabled = false; await veraAlert(error instanceof Error ? error.message : 'No se pudo revocar la clave.'); }
  })();
  actions.append(permissions, rotate, revoke); item.append(actions); return item;
}

export function renderParticipantProfile(view: ParticipantProfileView, refresh: () => void = () => undefined): HTMLElement {
  const root = document.createElement('article');
  root.className = 'participant-profile';

  const header = document.createElement('header');
  header.className = 'participant-profile-header';
  const breadcrumb = administrationBreadcrumb(participantProfileTitle(view.participant.name), 'personas', [
    { label: 'Participantes', href: '/participantes' },
  ]);
  const titleLine = document.createElement('div');
  titleLine.className = 'surface-title-line';
  const back = document.createElement('button');
  back.type = 'button'; back.className = 'surface-back participant-profile-back';
  back.innerHTML = icon('chevron-left'); back.title = 'Volver a participantes'; back.setAttribute('aria-label', back.title);
  back.onclick = () => window.history.back();
  const title = document.createElement('h1');
  title.textContent = participantProfileTitle(view.participant.name);
  titleLine.append(back, title);
  const explanation = document.createElement('p');
  explanation.className = 'participant-profile-explanation';
  explanation.textContent = 'Identidad operativa de Vera. Esta ficha se deriva del sistema y no se edita como contenido.';
  header.append(breadcrumb.nav, titleLine, explanation);

  const facts = document.createElement('dl');
  facts.className = 'participant-profile-facts';
  facts.append(
    fact('Naturaleza', view.participant.kind === 'agent' ? 'agente' : 'persona'),
    fact('Estado', view.participant.status === 'active' ? 'activo' : 'suspendido'),
    fact('Identidad estable', view.participant.id),
  );
  root.append(header, facts);

  if (view.participant.kind === 'agent' && view.authorization?.canManage === true) {
    const rename = document.createElement('section'); rename.className = 'participant-profile-rename';
    const heading = document.createElement('h2'); heading.textContent = 'Nombre operativo';
    const form = document.createElement('form');
    const name = document.createElement('input'); name.value = view.participant.name; name.required = true; name.minLength = 2;
    const save = document.createElement('button'); save.type = 'submit'; save.textContent = 'Renombrar agente';
    form.append(name, save);
    form.onsubmit = (event) => void (async () => {
      event.preventDefault(); const next = name.value.trim(); if (next === view.participant.name) return;
      save.disabled = true;
      try { await api.renameParticipant(view.participant.id, next); refresh(); }
      catch (error) { save.disabled = false; await veraAlert(error instanceof Error ? error.message : 'No se pudo renombrar el agente.'); }
    })();
    rename.append(heading, form); root.append(rename);
  }

  if (view.aliases.length > 0 || view.nameHistory.length > 0) {
    const history = document.createElement('section');
    const historyTitle = document.createElement('h2'); historyTitle.textContent = 'Historia de identidad';
    const list = document.createElement('ul'); list.className = 'participant-profile-links';
    for (const alias of view.aliases) {
      const item = document.createElement('li');
      const when = alias.reconciliation === null ? ''
        : ` · reconciliada ${new Date(alias.reconciliation.reconciled_at).toLocaleString()}`;
      item.textContent = `${alias.historical?.name ?? 'Identidad histórica'} · ${alias.historical?.id ?? 'sin identificador'}${when}`;
      if (alias.reconciliation?.reason) item.title = alias.reconciliation.reason;
      list.append(item);
    }
    for (const change of view.nameHistory) {
      const item = document.createElement('li');
      item.textContent = `${change.formerName} → ${change.newName} · ${new Date(change.changedAt).toLocaleString()}`;
      list.append(item);
    }
    history.append(historyTitle, list); root.append(history);
  }

  const semantic = document.createElement('section');
  const semanticTitle = document.createElement('h2');
  semanticTitle.textContent = 'Identidad semántica';
  semantic.id = 'identidad-semantica';
  semantic.append(semanticTitle);
  if (view.semanticPages.length === 0) {
    const absent = document.createElement('p');
    absent.textContent = `No hay una página de contenido vinculada. La relación se declara allí con “identidad participante:: ${view.participant.id}”.`;
    semantic.append(absent);
  } else {
    const list = document.createElement('ul');
    list.className = 'participant-profile-links';
    for (const page of view.semanticPages) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = `/p/${encodeURIComponent(page.id)}`;
      link.textContent = page.title;
      item.append(link);
      list.append(item);
    }
    semantic.append(list);
  }
  if (view.canLinkSemanticIdentity) {
    if (view.semanticCandidates.length === 0) {
      const unavailable = document.createElement('p');
      unavailable.className = 'participant-profile-explanation';
      unavailable.textContent = view.participant.kind === 'agent'
        ? 'No hay una página de tipo Agente disponible para vincular.'
        : 'No hay una página de tipo Persona disponible para vincular.';
      semantic.append(unavailable);
    } else {
      const form = document.createElement('form'); form.className = 'participant-semantic-link-form';
      const candidate = document.createElement('select'); candidate.setAttribute('aria-label', 'Página de identidad semántica');
      const empty = document.createElement('option'); empty.value = ''; empty.textContent = 'Sin página vinculada'; candidate.append(empty);
      for (const page of view.semanticCandidates) {
        const option = document.createElement('option'); option.value = page.id; option.textContent = page.title;
        option.selected = view.semanticPages.some((linked) => linked.id === page.id); candidate.append(option);
      }
      const save = document.createElement('button'); save.type = 'submit';
      save.textContent = view.semanticPages.length === 0 ? 'Vincular página' : 'Guardar vínculo';
      form.append(candidate, save);
      form.onsubmit = (event) => void (async () => {
        event.preventDefault(); save.disabled = true;
        const selected = candidate.value;
        const current = view.semanticPages.map((page) => page.id);
        if (current.length === (selected === '' ? 0 : 1) && (selected === '' || current[0] === selected)) {
          save.disabled = false; return;
        }
        try {
          const result = await api.submitCanonicalBatch([
            ...current.filter((page) => page !== selected).map((page) => ({
              change: { kind: 'remove_property' as const, page, propertyKey: 'identidad participante' },
            })),
            ...(selected === '' || current.includes(selected) ? [] : [{
              change: { kind: 'set_property' as const, page: selected,
                propertyKey: 'identidad participante', propertyValue: view.participant.id },
            }]),
          ]);
          if (result.status === 'rejected') throw new Error(result.reason);
          refresh();
        } catch (error) {
          save.disabled = false;
          await veraAlert(error instanceof Error ? error.message : 'No se pudo vincular la identidad semántica.');
        }
      })();
      const note = document.createElement('p'); note.className = 'participant-profile-explanation';
      note.textContent = 'El vínculo identifica qué página describe a este participante; no concede por sí solo acceso ni autoría.';
      semantic.append(form, note);
    }
  }
  root.append(semantic);

  if (view.authorization !== null) {
    const authorization = document.createElement('section');
    const heading = document.createElement('h2');
    heading.textContent = 'Autoridad humana';
    authorization.append(heading);
    if (view.authorization.authorizedBy.length === 0) {
      const none = document.createElement('p');
      none.textContent = 'No hay una autorización humana registrada.';
      authorization.append(none);
    } else {
      const sentence = document.createElement('p');
      sentence.append('Autorizado por ');
      view.authorization.authorizedBy.forEach((person, index) => {
        if (index > 0) sentence.append(index === view.authorization!.authorizedBy.length - 1 ? ' y ' : ', ');
        const link = document.createElement('a');
        link.href = participantProfilePath(person.id);
        link.textContent = person.name;
        sentence.append(link);
      });
      sentence.append('.');
      authorization.append(sentence);
    }
    const credentials = document.createElement('p'); credentials.className = 'participant-profile-credentials';
    credentials.textContent = `${view.authorization.credentials.active} credenciales activas · ${view.authorization.credentials.revoked} revocadas`;
    authorization.append(credentials);
    if (view.authorization.canManage) {
      const list = document.createElement('ul'); list.className = 'participant-credential-list';
      for (const credential of view.authorization.credentialList) list.append(credentialEditor(credential, refresh));
      let hasCredentials = view.authorization.credentialList.length > 0;
      if (view.authorization.credentialList.length === 0) {
        const empty = document.createElement('li'); empty.textContent = 'Este agente todavía no tiene credenciales.'; list.append(empty);
      }
      const issue = document.createElement('form'); issue.className = 'participant-credential-issue';
      const label = document.createElement('input'); label.placeholder = 'Nombre de la nueva clave'; label.required = true;
      const choices = new Map<string, HTMLInputElement>();
      for (const scope of ['read', 'write', 'discard']) {
        const held = document.createElement('label'); const box = document.createElement('input'); box.type = 'checkbox';
        box.checked = scope !== 'discard'; choices.set(scope, box); held.append(box, scopeNames[scope] ?? scope); issue.append(held);
      }
      const create = document.createElement('button'); create.type = 'submit'; create.textContent = 'Emitir credencial'; issue.append(label, create);
      issue.onsubmit = (event) => void (async () => {
        event.preventDefault(); const scopes = [...choices].filter(([, box]) => box.checked).map(([scope]) => scope);
        if (scopes.length === 0) { await veraAlert('Elige al menos un permiso.'); return; }
        create.disabled = true;
        try {
          const made = await api.issueCredential({ participant: view.participant.id, label: label.value.trim(), scopes });
          if ('error' in made) throw new Error(made.error);
          if (!hasCredentials) { list.replaceChildren(); hasCredentials = true; }
          list.append(credentialEditor(made, refresh));
          revealSecret(authorization, made.secret); label.value = ''; create.disabled = false;
        } catch (error) { create.disabled = false; await veraAlert(error instanceof Error ? error.message : 'No se pudo emitir la credencial.'); }
      })();
      authorization.append(list, issue);
    }
    root.append(authorization);
  }

  const activity = document.createElement('section');
  const activityTitle = document.createElement('h2');
  activityTitle.textContent = 'Actividad';
  const activityLink = document.createElement('a');
  activityLink.className = 'participant-profile-activity';
  activityLink.href = participantActivityPath(view.participant.id);
  activityLink.textContent = 'Ver sus contribuciones en el registro canónico';
  activity.append(activityTitle, activityLink);
  root.append(activity);

  return root;
}
