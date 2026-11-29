import { api, type ContactPurpose, type HumanIdentityProfileView } from './api.ts';
import { participantProfilePath } from './activity-page.ts';

const purposeLabels: Record<ContactPurpose, string> = {
  contact: 'contacto', notification: 'avisos', recovery: 'recuperación',
};

function fact(label: string, value: string): HTMLDivElement {
  const row = document.createElement('div');
  const term = document.createElement('dt'); term.textContent = label;
  const description = document.createElement('dd'); description.textContent = value;
  row.append(term, description);
  return row;
}

function section(title: string, explanation: string): HTMLElement {
  const part = document.createElement('section');
  const heading = document.createElement('h2'); heading.textContent = title;
  const note = document.createElement('p'); note.className = 'human-identity-note'; note.textContent = explanation;
  part.append(heading, note);
  return part;
}

export async function renderHumanIdentityProfile(onOpenAgents: () => void): Promise<HTMLElement> {
  const view = await api.humanIdentity();
  const root = document.createElement('article'); root.className = 'participant-profile human-identity-profile';
  const header = document.createElement('header'); header.className = 'participant-profile-header';
  const eyebrow = document.createElement('p'); eyebrow.className = 'participant-profile-eyebrow'; eyebrow.textContent = 'Identidad personal';
  const title = document.createElement('h1'); title.textContent = 'Mi perfil';
  const explanation = document.createElement('p'); explanation.className = 'participant-profile-explanation';
  explanation.textContent = 'Tu identidad estable reúne medios de acceso, contacto y agentes sin confundirlos entre sí.';
  header.append(eyebrow, title, explanation);

  const facts = document.createElement('dl'); facts.className = 'participant-profile-facts';
  facts.append(
    fact('Persona', view.participant.name),
    fact('Identidad estable', view.participant.id),
    fact('Acceso actual', `${view.authenticators.active} autenticadores · ${view.activeSessions} sesiones`),
  );
  root.append(header, facts);

  const semantic = section('Persona en la biblioteca', 'Una ficha semántica puede describir a alguien sin darle cuenta. El vínculo con tu participante es explícito y no publica tus medios privados de acceso o recuperación.');
  if (view.semanticPeople.length === 0) {
    const absent = document.createElement('p'); absent.textContent = 'Tu participante todavía no está vinculado a una ficha de tipo Persona.';
    semantic.append(absent);
  } else {
    const semanticList = document.createElement('ul'); semanticList.className = 'participant-profile-links';
    for (const person of view.semanticPeople) {
      const item = document.createElement('li'); const link = document.createElement('a');
      link.href = `/p/${encodeURIComponent(person.id)}`; link.textContent = person.title;
      item.append(link); semanticList.append(item);
    }
    semantic.append(semanticList);
  }
  root.append(semantic);

  const continuity = section('Continuidad', 'Esta transición conserva tu participante, autoría, acceso y agentes actuales. Añadir un correo no reemplaza ninguna llave activa.');
  const continuityState = document.createElement('strong'); continuityState.textContent = 'Identidad existente preservada';
  continuity.append(continuityState); root.append(continuity);

  const contacts = section('Contacto y recuperación', 'Los correos son medios privados del perfil. Mientras estén pendientes no pueden usarse para enviar avisos ni recuperar acceso.');
  const list = document.createElement('ul'); list.className = 'participant-profile-links human-contact-list';
  for (const contact of view.contacts) {
    const item = document.createElement('li');
    const address = document.createElement('span'); address.textContent = contact.value;
    const state = document.createElement('small');
    state.textContent = ` ${contact.status === 'verified' ? 'verificado' : 'pendiente'} · ${contact.purposes.map((one) => purposeLabels[one]).join(', ')}`;
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'settings-reset'; remove.textContent = 'Quitar';
    remove.onclick = () => void (async () => {
      remove.disabled = true;
      try { await api.revokeHumanContact(contact.id); root.replaceWith(await renderHumanIdentityProfile(onOpenAgents)); }
      catch (error) { alert(error instanceof Error ? error.message : 'No se pudo quitar el contacto.'); remove.disabled = false; }
    })();
    item.append(address, state, remove); list.append(item);
  }
  if (view.contacts.length > 0) contacts.append(list);

  const form = document.createElement('form'); form.className = 'human-contact-form';
  const email = document.createElement('input'); email.type = 'email'; email.required = true; email.className = 'configuration-control';
  email.autocomplete = 'email'; email.placeholder = 'correo@ejemplo.cl'; email.setAttribute('aria-label', 'Correo de contacto');
  const choices = document.createElement('fieldset');
  const legend = document.createElement('legend'); legend.textContent = 'Usos previstos'; choices.append(legend);
  const checks = (['contact', 'notification', 'recovery'] as ContactPurpose[]).map((purpose) => {
    const label = document.createElement('label'); const check = document.createElement('input');
    check.type = 'checkbox'; check.value = purpose; check.checked = purpose === 'contact';
    label.append(check, ` ${purposeLabels[purpose]}`); choices.append(label); return check;
  });
  const add = document.createElement('button'); add.type = 'submit'; add.className = 'settings-action'; add.textContent = 'Añadir correo';
  form.append(email, choices, add);
  form.onsubmit = (event) => void (async () => {
    event.preventDefault(); add.disabled = true;
    const purposes = checks.filter((one) => one.checked).map((one) => one.value as ContactPurpose);
    try {
      await api.addHumanContact(email.value, purposes);
      root.replaceWith(await renderHumanIdentityProfile(onOpenAgents));
    } catch (error) {
      alert(error instanceof Error ? error.message : 'No se pudo añadir el contacto.'); add.disabled = false;
    }
  })();
  contacts.append(form); root.append(contacts);

  const agents = section('Mis agentes', 'Cada agente nace bajo una persona y conserva ese principal aunque roten sus credenciales, modelos o conexiones.');
  if (view.agents.length === 0) {
    const empty = document.createElement('p'); empty.textContent = 'Todavía no tienes agentes declarados.'; agents.append(empty);
  } else {
    const agentList = document.createElement('ul'); agentList.className = 'participant-profile-links';
    for (const agent of view.agents) {
      const item = document.createElement('li'); const link = document.createElement('a');
      link.href = participantProfilePath(agent.id); link.textContent = agent.name; item.append(link); agentList.append(item);
    }
    agents.append(agentList);
  }
  const manage = document.createElement('button'); manage.type = 'button'; manage.className = 'settings-action'; manage.textContent = 'Administrar mis agentes';
  manage.onclick = onOpenAgents; agents.append(manage); root.append(agents);

  const federation = section('Cuentas y Veras vinculadas', 'Google, Microsoft, GitHub y otras Veras se vincularán como pruebas revocables. Un nombre o correo coincidente nunca fusionará identidades.');
  const pending = document.createElement('p'); pending.textContent = 'Todavía no hay proveedores federados vinculados.';
  federation.append(pending); root.append(federation);
  return root;
}
