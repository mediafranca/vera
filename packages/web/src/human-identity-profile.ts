import { api, type ContactPurpose, type HumanIdentityProfileView } from './api.ts';
import { startRegistration } from '@simplewebauthn/browser';
import { participantProfilePath } from './activity-page.ts';
import { administrationIconButton } from './administration-controls.ts';
import { veraAlert, veraConfirm } from './confirm-dialog.ts';
import { openDeviceEnrollment } from './settings.ts';
import { administrationBreadcrumb } from './configuration-surface.ts';

const purposeLabels: Record<ContactPurpose, string> = {
  contact: 'contacto', notification: 'avisos', recovery: 'recuperación',
};

const scopeLabels: Record<string, string> = {
  read: 'leer', write: 'escribir', discard: 'descartar', capture: 'capturar',
  root_custodian: 'custodia raíz', administrator: 'administrar', editor: 'editar',
  contributor: 'contribuir', reader: 'leer', publisher: 'publicar',
};

const grantStateLabels = { active: 'activa', revoked: 'revocada', expired: 'vencida' } as const;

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
  const breadcrumb = administrationBreadcrumb('Mi perfil', 'personas');
  const title = document.createElement('h1'); title.textContent = 'Mi perfil';
  const explanation = document.createElement('p'); explanation.className = 'participant-profile-explanation';
  explanation.textContent = 'Tu identidad estable reúne medios de acceso, contacto y agentes sin confundirlos entre sí.';
  header.append(breadcrumb.nav, title, explanation);

  const facts = document.createElement('dl'); facts.className = 'participant-profile-facts';
  const person = document.createElement('div');
  const personTerm = document.createElement('dt'); personTerm.textContent = 'Persona';
  const personValue = document.createElement('dd'); personValue.className = 'human-identity-person';
  const currentName = view.semanticPeople[0] === undefined
    ? document.createElement('strong')
    : document.createElement('a');
  currentName.textContent = view.participant.name;
  if (currentName instanceof HTMLAnchorElement) {
    currentName.href = `/p/${encodeURIComponent(view.semanticPeople[0]!.id)}`;
    currentName.title = 'Abrir la página Persona vinculada';
  }
  const rename = administrationIconButton('edit-2', 'Cambiar nombre de la persona');
  const display = document.createElement('span'); display.className = 'human-identity-name-display';
  display.append(currentName, rename);
  const editor = document.createElement('form'); editor.className = 'human-identity-name-editor'; editor.hidden = true;
  const name = document.createElement('input'); name.className = 'configuration-control';
  name.value = view.participant.name; name.required = true; name.minLength = 2; name.autocomplete = 'name';
  name.setAttribute('aria-label', 'Nombre completo de la persona');
  const save = document.createElement('button'); save.type = 'submit'; save.className = 'settings-action'; save.textContent = 'Guardar nombre';
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'settings-action'; cancel.textContent = 'Cancelar';
  const closeEditor = (): void => { editor.hidden = true; display.hidden = false; name.value = view.participant.name; };
  rename.onclick = () => { display.hidden = true; editor.hidden = false; name.focus(); name.select(); };
  cancel.onclick = closeEditor;
  editor.onsubmit = (event) => void (async () => {
    event.preventDefault();
    const next = name.value.trim();
    if (next === view.participant.name) { closeEditor(); return; }
    if (next === '') { name.setCustomValidity('El nombre necesita texto.'); name.reportValidity(); return; }
    name.setCustomValidity(''); save.disabled = true; cancel.disabled = true;
    try {
      await api.renameParticipant(view.participant.id, next);
      root.replaceWith(await renderHumanIdentityProfile(onOpenAgents));
    } catch (error) {
      alert(error instanceof Error ? error.message : 'No se pudo cambiar el nombre.');
      save.disabled = false; cancel.disabled = false;
    }
  })();
  editor.append(name, save, cancel);
  personValue.append(display, editor); person.append(personTerm, personValue);
  facts.append(
    person,
    (() => {
      const row = fact('Identidad estable', view.participant.id);
      const value = row.querySelector('dd')!;
      const operational = document.createElement('a'); operational.href = participantProfilePath(view.participant.id);
      operational.textContent = 'Ver ficha operativa'; operational.className = 'human-identity-operational-link';
      value.append(document.createElement('br'), operational); return row;
    })(),
    fact('Acceso actual', view.access.mode === 'human-session'
      ? `Sesión humana activa · ${view.devices.length} dispositivos`
      : 'Dueño local por loopback · sin sesión humana'),
  );
  root.append(header, facts);

  let protection: HTMLElement | null = null;
  if (view.access.mode === 'local-owner') {
    protection = section(
      'Protege esta identidad',
      'Esta instalación te reconoce como dueño porque estás en el mismo computador. El loopback no demuestra por sí solo quién está frente a la pantalla. Registra una passkey para crear una sesión humana y proteger el acceso con el PIN, la huella o el rostro del dispositivo.',
    );
    const deviceName = document.createElement('input');
    deviceName.className = 'configuration-control'; deviceName.value = 'Este computador';
    deviceName.setAttribute('aria-label', 'Nombre de este dispositivo'); deviceName.maxLength = 80;
    const protect = document.createElement('button'); protect.type = 'button'; protect.className = 'settings-action';
    protect.textContent = 'Proteger esta identidad';
    const status = document.createElement('p'); status.className = 'human-identity-note';
    protect.onclick = () => void (async () => {
      protect.disabled = true; deviceName.disabled = true; status.textContent = 'Abriendo la protección del dispositivo…';
      try {
        const made = await api.beginLocalHumanEnrollment();
        const options = await api.humanRegistrationOptions(made.enrollment, made.secret);
        const response = await startRegistration({ optionsJSON: options as Parameters<typeof startRegistration>[0]['optionsJSON'] });
        await api.finishHumanRegistration(made.enrollment, made.secret, response,
          deviceName.value.trim() || 'Este computador');
        root.replaceWith(await renderHumanIdentityProfile(onOpenAgents));
      } catch (error) {
        protect.disabled = false; deviceName.disabled = false;
        status.dataset['bad'] = 'true';
        status.textContent = error instanceof Error ? error.message : 'No se pudo proteger la identidad.';
      }
    })();
    protection.append(deviceName, protect, status);
  }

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
  if (view.semanticCandidates.length > 0) {
    const linkForm = document.createElement('form'); linkForm.className = 'human-semantic-link-form';
    const candidate = document.createElement('select'); candidate.className = 'configuration-control';
    for (const page of view.semanticCandidates) {
      const option = document.createElement('option'); option.value = page.id; option.textContent = page.title;
      option.selected = view.semanticPeople.some((linked) => linked.id === page.id); candidate.append(option);
    }
    const link = document.createElement('button'); link.type = 'submit'; link.className = 'settings-action';
    link.textContent = view.semanticPeople.length === 0 ? 'Vincular página existente' : 'Cambiar página vinculada';
    linkForm.append(candidate, link);
    linkForm.onsubmit = (event) => void (async () => {
      event.preventDefault(); link.disabled = true;
      const selected = candidate.value;
      const current = view.semanticPeople.map((page) => page.id);
      if (current.length === 1 && current[0] === selected) { link.disabled = false; return; }
      try {
        const result = await api.submitCanonicalBatch([
          ...current.filter((page) => page !== selected).map((page) => ({
            change: { kind: 'remove_property' as const, page, propertyKey: 'identidad participante' },
          })),
          ...(current.includes(selected) ? [] : [{
            change: {
              kind: 'set_property' as const, page: selected,
              propertyKey: 'identidad participante', propertyValue: view.participant.id,
            },
          }]),
        ]);
        if (result.status === 'rejected') {
          alert(`No se pudo vincular la página: ${result.reason}`); link.disabled = false; return;
        }
        root.replaceWith(await renderHumanIdentityProfile(onOpenAgents));
      } catch (error) {
        alert(error instanceof Error ? error.message : 'No se pudo vincular la página.');
        link.disabled = false;
      }
    })();
    const linkNote = document.createElement('p'); linkNote.className = 'human-identity-note';
    linkNote.textContent = 'La página conserva su contenido; el vínculo sólo declara qué Persona representa a esta identidad estable.';
    semantic.append(linkForm, linkNote);
  }
  root.append(semantic);
  if (protection !== null) root.append(protection);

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
        void veraAlert(error instanceof Error ? error.message : 'No se pudo cambiar el nombre.'); rename.disabled = false;
      }
    })();
    const revoke = administrationIconButton('trash-2', 'Quitar dispositivo', { danger: true });
    revoke.disabled = view.devices.length <= 1;
    revoke.title = revoke.disabled
      ? 'Quitar dispositivo · registra otro dispositivo antes de quitar el último'
      : 'Quitar dispositivo';
    revoke.onclick = () => void (async () => {
      if (!await veraConfirm(`¿Quitar “${device.label}” y cerrar sus sesiones?`, true)) return;
      revoke.disabled = true;
      try {
        await api.revokeRegisteredDevice(device.id);
        if (device.current) { location.assign('/login'); return; }
        root.replaceWith(await renderHumanIdentityProfile(onOpenAgents));
      } catch (error) {
        void veraAlert(error instanceof Error ? error.message : 'No se pudo quitar el dispositivo.'); revoke.disabled = false;
      }
    })();
    actions.append(rename, revoke); item.append(heading, state, actions); deviceList.append(item);
  }
  devices.append(deviceList);
  if (view.access.mode === 'human-session') {
    const addDevice = document.createElement('button'); addDevice.type = 'button'; addDevice.className = 'settings-action';
    addDevice.textContent = 'Agregar dispositivo';
    addDevice.onclick = () => void openDeviceEnrollment({
      participant: view.participant.id, name: view.participant.name,
      authenticators: view.authenticators.active, activeSessions: view.activeSessions,
    });
    devices.append(addDevice);
  } else {
    const locked = document.createElement('p'); locked.className = 'human-identity-note';
    locked.textContent = 'Protege primero esta identidad para poder añadir otro dispositivo mediante QR.';
    devices.append(locked);
  }
  root.append(devices);

  const sessions = section('Sesiones abiertas', 'Cada ingreso tiene una vigencia propia. Cerrar una sesión no quita el dispositivo ni altera tu persona, autoría o agentes.');
  if (view.sessions.length === 0) {
    const empty = document.createElement('p'); empty.textContent = 'No hay sesiones humanas abiertas.';
    sessions.append(empty);
  } else {
    const sessionList = document.createElement('ul'); sessionList.className = 'registered-device-list human-session-list';
    for (const session of view.sessions) {
      const item = document.createElement('li'); item.className = 'registered-device-card human-session-card';
      const heading = document.createElement('strong');
      heading.textContent = `${session.deviceLabel}${session.current ? ' · Esta sesión' : ''}`;
      const state = document.createElement('p'); state.className = 'human-identity-note';
      state.textContent = `Abierta ${new Date(session.beganAt).toLocaleString()} · última actividad ${new Date(session.lastSeenAt).toLocaleString()} · caduca ${new Date(session.expiresAt).toLocaleString()}`;
      const close = document.createElement('button'); close.type = 'button'; close.className = 'settings-action';
      close.textContent = session.current ? 'Cerrar esta sesión' : 'Cerrar sesión';
      close.disabled = view.access.mode !== 'human-session';
      close.title = close.disabled ? 'Abre una sesión humana protegida para administrar sesiones' : close.textContent;
      close.onclick = () => void (async () => {
        if (session.current && !confirm('¿Cerrar esta sesión? Tendrás que volver a identificarte para continuar.')) return;
        close.disabled = true;
        try {
          const result = await api.revokeHumanSession(session.id);
          if (result.current) { location.assign('/login'); return; }
          root.replaceWith(await renderHumanIdentityProfile(onOpenAgents));
        } catch (error) {
          alert(error instanceof Error ? error.message : 'No se pudo cerrar la sesión.');
          close.disabled = false;
        }
      })();
      item.append(heading, state, close); sessionList.append(item);
    }
    sessions.append(sessionList);
  }
  if (view.access.mode !== 'human-session' && view.sessions.length > 0) {
    const locked = document.createElement('p'); locked.className = 'human-identity-note';
    locked.textContent = 'El dueño local puede ver el estado, pero necesita una sesión humana protegida para cerrar otras sesiones.';
    sessions.append(locked);
  }
  root.append(sessions);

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

  const portable = section(
    'Identidad portable',
    'La prueba privada vive sólo en un paquete offline guardado fuera de Vera. Esta instalación conserva su huella y el vínculo con tu participante local.',
  );
  if (view.portableIdentity.identity !== null) {
    const active = document.createElement('strong'); active.textContent = 'Raíz portable activa';
    const detail = document.createElement('p'); detail.className = 'human-identity-note';
    detail.textContent = `Huella ${view.portableIdentity.identity.fingerprint} · vinculada ${new Date(
      view.portableIdentity.identity.establishedAt,
    ).toLocaleString()}. Vincularla no concede permisos en otra Vera.`;
    portable.append(active, detail);
  } else if (view.portableIdentity.intents.length === 0) {
    const absent = document.createElement('p');
    absent.textContent = 'Aún no hay una raíz portable vinculada. Se crea o importa localmente en la máquina que custodia esta Vera.';
    portable.append(absent);
  } else {
    for (const intent of view.portableIdentity.intents) {
      const pending = document.createElement('article'); pending.className = 'portable-identity-intent';
      const heading = document.createElement('strong'); heading.textContent = 'Vínculo pendiente de aprobación';
      const detail = document.createElement('p'); detail.className = 'human-identity-note';
      detail.textContent = `Huella ${intent.fingerprint} · caduca ${new Date(intent.expiresAt).toLocaleString()}.`;
      const approve = document.createElement('button'); approve.type = 'button'; approve.className = 'settings-action';
      approve.textContent = 'Aprobar con este dispositivo';
      approve.disabled = view.access.mode !== 'human-session';
      approve.title = approve.disabled
        ? 'Abre una sesión humana desde un dispositivo registrado para aprobar'
        : 'Vincular esta raíz portable a tu identidad local';
      approve.onclick = () => void (async () => {
        if (!await veraConfirm('¿Vincular esta raíz portable? El paquete seguirá siendo la prueba privada y este dispositivo coaprobará el vínculo.')) return;
        approve.disabled = true;
        try {
          await api.approvePortableIdentityIntent(intent.id);
          root.replaceWith(await renderHumanIdentityProfile(onOpenAgents));
        } catch (error) {
          await veraAlert(error instanceof Error ? error.message : 'No se pudo aprobar la raíz portable.');
          approve.disabled = false;
        }
      })();
      pending.append(heading, detail, approve); portable.append(pending);
    }
  }
  root.append(portable);

  const pairing = section(
    'Vínculos con otras Veras',
    'Cada relación usa una presentación opaca propia. Demuestra continuidad humana sin copiar corpus, roles, agentes ni permisos entre instalaciones.',
  );
  const activeLinks = view.pairwiseLinks.filter((link) => link.status === 'active');
  const localVera = document.createElement('p'); localVera.className = 'human-identity-note';
  localVera.textContent = view.veraIdentifier === null
    ? 'Esta instalación todavía no tiene un identificador federado.'
    : `Esta Vera: ${view.veraIdentifier}. El otro extremo necesita este identificador y tu participante ${view.participant.id}.`;
  pairing.append(localVera);
  if (activeLinks.length === 0) {
    const empty = document.createElement('p');
    empty.textContent = 'No hay vínculos pareados activos. Se crean con el paquete offline de la raíz y se importan una vez en cada Vera.';
    pairing.append(empty);
  } else {
    const links = document.createElement('ul'); links.className = 'participant-profile-links';
    for (const link of activeLinks) {
      const item = document.createElement('li');
      const remote = document.createElement('strong'); remote.textContent = link.remoteVera;
      const detail = document.createElement('small');
      detail.textContent = `participante remoto ${link.remoteParticipant} · presentación local ${link.localSubject} · vinculada ${new Date(link.linkedAt).toLocaleString()}`;
      item.append(remote, detail); links.append(item);
    }
    pairing.append(links);
  }
  if (view.recoveryCoordinator === null) {
    const coordinator = document.createElement('p'); coordinator.className = 'human-identity-note';
    coordinator.textContent = 'Ninguna Vera está designada como coordinadora de recuperación.';
    pairing.append(coordinator);
  } else {
    const coordinator = document.createElement('p'); coordinator.className = 'human-identity-note';
    coordinator.textContent = `Coordinadora de recuperación: ${view.recoveryCoordinator.vera} · designada ${new Date(view.recoveryCoordinator.appointedAt).toLocaleString()}. Puede reemplazarse sin cambiar la raíz.`;
    pairing.append(coordinator);
  }
  if (view.portableRecoveryEvents.length > 0) {
    const history = document.createElement('ul'); history.className = 'participant-profile-links';
    for (const event of view.portableRecoveryEvents) {
      const item = document.createElement('li');
      const heading = document.createElement('strong'); heading.textContent = 'Recuperación portable completada';
      const detail = document.createElement('small');
      detail.textContent = `${event.vera} · ${new Date(event.decidedAt).toLocaleString()} · revocó ${event.revokedAuthenticators} dispositivos y ${event.revokedSessions} sesiones`;
      item.append(heading, detail); history.append(item);
    }
    pairing.append(history);
  }
  root.append(pairing);

  const continuity = section('Continuidad', 'Tu persona, autoría y agentes permanecen aunque agregues o quites dispositivos y medios de contacto.');
  const continuityState = document.createElement('strong'); continuityState.textContent = 'Identidad existente preservada';
  continuity.append(continuityState); root.append(continuity);

  const contacts = section('Contacto y recuperación', 'Los correos son medios privados y optativos. Una Vera funciona sin servicio de correo; mientras estén pendientes no pueden usarse para avisos ni recuperación.');
  const list = document.createElement('ul'); list.className = 'participant-profile-links human-contact-list';
  for (const contact of view.contacts) {
    const item = document.createElement('li');
    const identity = document.createElement('span'); identity.className = 'human-contact-identity';
    const address = document.createElement('span'); address.textContent = contact.value;
    const state = document.createElement('small');
    state.textContent = ` ${contact.status === 'verified' ? 'verificado' : 'pendiente'} · ${contact.purposes.map((one) => purposeLabels[one]).join(', ')}`;
    identity.append(address, state);
    const actions = document.createElement('span'); actions.className = 'human-contact-actions';
    if (contact.status === 'pending') {
      const verify = document.createElement('button'); verify.type = 'button'; verify.className = 'settings-action';
      verify.textContent = 'Verificar';
      verify.disabled = !view.contactVerification.available || view.access.mode !== 'human-session';
      verify.title = !view.contactVerification.available
        ? 'La verificación por correo es optativa y esta Vera no tiene un adaptador de entrega'
        : view.access.mode !== 'human-session'
          ? 'Abre una sesión humana protegida para verificar el contacto'
          : 'Enviar un código a este correo';
      verify.onclick = () => void (async () => {
        verify.disabled = true;
        try {
          const sent = await api.requestHumanContactVerification(contact.id);
          const form = document.createElement('form'); form.className = 'human-contact-verification-form';
          const code = document.createElement('input'); code.className = 'configuration-control';
          code.inputMode = 'numeric'; code.pattern = '[0-9]{8}'; code.maxLength = 8; code.required = true;
          code.autocomplete = 'one-time-code'; code.placeholder = 'Código de 8 dígitos';
          const confirm = document.createElement('button'); confirm.type = 'submit'; confirm.className = 'settings-action';
          confirm.textContent = 'Confirmar código';
          const expiry = document.createElement('small');
          expiry.textContent = `Caduca ${new Date(sent.expiresAt).toLocaleTimeString()}.`;
          form.append(code, confirm, expiry);
          form.onsubmit = (event) => void (async () => {
            event.preventDefault(); confirm.disabled = true;
            try {
              await api.verifyHumanContact(contact.id, code.value);
              root.replaceWith(await renderHumanIdentityProfile(onOpenAgents));
            } catch (error) {
              void veraAlert(error instanceof Error ? error.message : 'No se pudo verificar el contacto.');
              confirm.disabled = false; code.focus(); code.select();
            }
          })();
          verify.replaceWith(form); code.focus();
        } catch (error) {
          void veraAlert(error instanceof Error ? error.message : 'No se pudo enviar el código.'); verify.disabled = false;
        }
      })();
      actions.append(verify);
    }
    const remove = administrationIconButton('trash-2', `Quitar ${contact.value}`, { danger: true });
    remove.onclick = () => void (async () => {
      remove.disabled = true;
      try { await api.revokeHumanContact(contact.id); root.replaceWith(await renderHumanIdentityProfile(onOpenAgents)); }
      catch (error) { void veraAlert(error instanceof Error ? error.message : 'No se pudo quitar el contacto.'); remove.disabled = false; }
    })();
    actions.append(remove); item.append(identity, actions); list.append(item);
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
      void veraAlert(error instanceof Error ? error.message : 'No se pudo añadir el contacto.'); add.disabled = false;
    }
  })();
  contacts.append(form); root.append(contacts);

  const grants = section(
    'Concesiones',
    'Aquí se ve por separado la autoridad que otras personas te concedieron y la que tú emitiste. Una concesión cambia capacidades; nunca crea ni fusiona identidades.',
  );
  const renderGrants = (
    titleText: string,
    items: HumanIdentityProfileView['grants']['incoming'],
    emptyText: string,
  ): HTMLElement => {
    const group = document.createElement('section'); group.className = 'human-grant-group';
    const heading = document.createElement('h3'); heading.textContent = titleText; group.append(heading);
    if (items.length === 0) {
      const empty = document.createElement('p'); empty.className = 'human-identity-note'; empty.textContent = emptyText;
      group.append(empty); return group;
    }
    const list = document.createElement('ul'); list.className = 'participant-profile-links human-grant-list';
    for (const grant of items) {
      const item = document.createElement('li');
      const name = document.createElement('strong'); name.textContent = grant.title;
      const state = document.createElement('small');
      const permissions = grant.permissions.map((permission) => scopeLabels[permission] ?? permission).join(', ');
      const relation = grant.direction === 'inbound'
        ? `concedida por ${grant.counterpart.name}`
        : `emitida a ${grant.counterpart.name}`;
      const expiry = grant.expiresAt === null ? '' : ` · vence ${new Date(grant.expiresAt).toLocaleString()}`;
      state.textContent = `${grantStateLabels[grant.status]} · ${relation} · ${permissions || 'sin alcances'}${expiry}`;
      item.append(name, state); list.append(item);
    }
    group.append(list); return group;
  };
  grants.append(
    renderGrants('Recibidas', view.grants.incoming, 'No hay concesiones recibidas.'),
    renderGrants('Emitidas', view.grants.outgoing, 'No hay concesiones emitidas.'),
  );
  root.append(grants);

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
        : `Permisos efectivos · ${agent.scopes.map((scope) => scopeLabels[scope]).join(', ')}`;
      const credentials = document.createElement('ul'); credentials.className = 'human-agent-credential-list';
      for (const credential of agent.credentials) {
        const row = document.createElement('li');
        const state = credential.status === 'revoked'
          ? 'revocada'
          : credential.expiresAt !== null && credential.expiresAt <= Date.now()
            ? 'vencida'
            : 'activa';
        const lastUse = credential.lastUsedAt === null
          ? 'sin uso registrado'
          : `último uso ${new Date(credential.lastUsedAt).toLocaleString()}`;
        row.textContent = `${credential.label} · ${state} · ${credential.scopes.map((scope) =>
          scopeLabels[scope]).join(', ')} · ${lastUse}`;
        credentials.append(row);
      }
      if (agent.credentials.length === 0) {
        const empty = document.createElement('li'); empty.textContent = 'No hay credenciales emitidas.';
        credentials.append(empty);
      }
      item.append(link, scopes, credentials); agentList.append(item);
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
