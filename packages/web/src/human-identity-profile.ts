import { api, type ContactPurpose, type HumanIdentityProfileView } from './api.ts';
import { participantProfilePath } from './activity-page.ts';
import { administrationIconButton } from './administration-controls.ts';
import { openDeviceEnrollment } from './settings.ts';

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
    fact('Acceso actual', `${view.devices.length} dispositivos · ${view.activeSessions} sesiones`),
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

  const devices = section('Mis dispositivos', 'Vera permanece abierta en cada dispositivo registrado. El teléfono o el sistema operativo protege el acceso cotidiano con su bloqueo; Vera no recibe el PIN, la huella ni el rostro.');
  const deviceList = document.createElement('ul'); deviceList.className = 'registered-device-list';
  for (const device of view.devices) {
    const item = document.createElement('li'); item.className = 'registered-device-card';
    const heading = document.createElement('strong'); heading.textContent = device.label;
    const state = document.createElement('p'); state.className = 'human-identity-note';
    const lastSeen = device.lastSeenAt === null ? 'sin actividad vinculada'
      : `última actividad ${new Date(device.lastSeenAt).toLocaleString()}`;
    state.textContent = `${device.current ? 'Este dispositivo · ' : ''}registrado ${new Date(device.registeredAt).toLocaleDateString()} · ${lastSeen} · ${device.activeSessions} sesiones${device.backedUp ? ' · acceso sincronizado por el sistema' : ''}`;
    const actions = document.createElement('div'); actions.className = 'registered-device-actions';
    const rename = administrationIconButton('edit-2', 'Cambiar nombre');
    rename.onclick = () => void (async () => {
      const label = prompt('Nombre de este dispositivo', device.label);
      if (label === null || label.trim() === device.label) return;
      rename.disabled = true;
      try {
        await api.renameRegisteredDevice(device.id, label);
        root.replaceWith(await renderHumanIdentityProfile(onOpenAgents));
      } catch (error) {
        alert(error instanceof Error ? error.message : 'No se pudo cambiar el nombre.'); rename.disabled = false;
      }
    })();
    const revoke = administrationIconButton('trash-2', 'Quitar dispositivo', { danger: true });
    revoke.disabled = view.devices.length <= 1;
    revoke.title = revoke.disabled
      ? 'Quitar dispositivo · registra otro dispositivo antes de quitar el último'
      : 'Quitar dispositivo';
    revoke.onclick = () => void (async () => {
      if (!confirm(`¿Quitar “${device.label}” y cerrar sus sesiones?`)) return;
      revoke.disabled = true;
      try {
        await api.revokeRegisteredDevice(device.id);
        if (device.current) { location.assign('/login'); return; }
        root.replaceWith(await renderHumanIdentityProfile(onOpenAgents));
      } catch (error) {
        alert(error instanceof Error ? error.message : 'No se pudo quitar el dispositivo.'); revoke.disabled = false;
      }
    })();
    actions.append(rename, revoke); item.append(heading, state, actions); deviceList.append(item);
  }
  devices.append(deviceList);
  const addDevice = document.createElement('button'); addDevice.type = 'button'; addDevice.className = 'settings-action';
  addDevice.textContent = 'Agregar dispositivo';
  addDevice.onclick = () => void openDeviceEnrollment({
    participant: view.participant.id, name: view.participant.name,
    authenticators: view.authenticators.active, activeSessions: view.activeSessions,
  });
  devices.append(addDevice); root.append(devices);

  const recovery = section('Recuperación offline', 'El paquete offline permite volver a registrar un dispositivo desde la máquina que custodia el corpus. Vera conserva su huella y estado, nunca el secreto que contiene.');
  const activePackage = view.recoveryPackages.find((one) => one.status === 'active');
  if (activePackage === undefined) {
    const absent = document.createElement('p');
    absent.textContent = 'Todavía no existe un paquete de recuperación. Se crea localmente en la máquina de Vera y debe guardarse fuera de ella.';
    recovery.append(absent);
  } else {
    const state = document.createElement('strong'); state.textContent = 'Paquete activo';
    const detail = document.createElement('p'); detail.className = 'human-identity-note';
    detail.textContent = `Huella ${activePackage.fingerprint} · creado ${new Date(activePackage.createdAt).toLocaleString()}. Guárdalo fuera de este equipo; crear otro revoca éste.`;
    recovery.append(state, detail);
  }
  root.append(recovery);

  const continuity = section('Continuidad', 'Tu persona, autoría y agentes permanecen aunque agregues o quites dispositivos y medios de contacto.');
  const continuityState = document.createElement('strong'); continuityState.textContent = 'Identidad existente preservada';
  continuity.append(continuityState); root.append(continuity);

  const contacts = section('Contacto y recuperación', 'Los correos son medios privados del perfil. Mientras estén pendientes no pueden usarse para enviar avisos ni recuperar acceso.');
  const list = document.createElement('ul'); list.className = 'participant-profile-links human-contact-list';
  for (const contact of view.contacts) {
    const item = document.createElement('li');
    const identity = document.createElement('span'); identity.className = 'human-contact-identity';
    const address = document.createElement('span'); address.textContent = contact.value;
    const state = document.createElement('small');
    state.textContent = ` ${contact.status === 'verified' ? 'verificado' : 'pendiente'} · ${contact.purposes.map((one) => purposeLabels[one]).join(', ')}`;
    identity.append(address, state);
    const remove = administrationIconButton('trash-2', `Quitar ${contact.value}`, { danger: true });
    remove.onclick = () => void (async () => {
      remove.disabled = true;
      try { await api.revokeHumanContact(contact.id); root.replaceWith(await renderHumanIdentityProfile(onOpenAgents)); }
      catch (error) { alert(error instanceof Error ? error.message : 'No se pudo quitar el contacto.'); remove.disabled = false; }
    })();
    item.append(identity, remove); list.append(item);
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
      link.href = participantProfilePath(agent.id); link.textContent = agent.name;
      const scopes = document.createElement('small'); scopes.className = 'agent-scope-summary';
      scopes.textContent = agent.scopes.length === 0
        ? 'Sin credenciales activas'
        : `Permisos · ${agent.scopes.map((scope) => ({
          read: 'leer', write: 'escribir', discard: 'descartar', capture: 'capturar',
        })[scope]).join(', ')}`;
      item.append(link, scopes); agentList.append(item);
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
