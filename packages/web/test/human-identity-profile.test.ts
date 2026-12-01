import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';

const profile = readFileSync(new URL('../src/human-identity-profile.ts', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../src/settings.ts', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');

describe('perfil personal de identidad', () => {
  it('vive en Participantes y reúne contacto, continuidad y agentes propios', () => {
    assert.match(settings, /section: 'personas', label: 'Mi perfil'/);
    assert.doesNotMatch(settings, /section: 'conexiones', label: 'Agentes y clientes MCP'/);
    assert.match(profile, /Identidad existente preservada/);
    assert.match(profile, /Mientras estén pendientes no pueden usarse/);
    assert.match(profile, /Mis agentes/);
    assert.match(profile, /Persona en la biblioteca/);
    assert.match(profile, /Mis dispositivos/);
    assert.match(profile, /Sesiones abiertas/);
    assert.match(profile, /Esta sesión/);
    assert.match(profile, /última actividad/);
    assert.match(profile, /caduca/);
    assert.match(profile, /api\.revokeHumanSession/);
    assert.match(profile, /location\.assign\('\/login'\)/);
    assert.match(profile, /Vera permanece abierta en cada dispositivo registrado/);
    assert.match(profile, /Agregar dispositivo/);
    assert.match(profile, /Protege esta identidad/);
    assert.match(profile, /Dueño local por loopback/);
    assert.match(profile, /api\.beginLocalHumanEnrollment/);
    assert.match(profile, /startRegistration/);
    assert.match(profile, /view\.access\.mode === 'human-session'/);
    assert.match(profile, /Quitar dispositivo/);
    assert.match(profile, /registra otro dispositivo antes de quitar el último/);
    assert.match(profile, /Recuperación offline/);
    assert.match(profile, /Vera conserva su huella y estado, nunca el secreto/);
    assert.match(profile, /crear otro revoca éste/);
    assert.match(profile, /Identidad portable/);
    assert.match(profile, /La prueba privada vive sólo en un paquete offline/);
    assert.match(profile, /Aprobar con este dispositivo/);
    assert.match(profile, /api\.approvePortableIdentityIntent/);
    assert.match(profile, /semanticPeople/);
    assert.match(profile, /semanticCandidates/);
    assert.match(profile, /Cambiar nombre de la persona/);
    assert.match(profile, /api\.renameParticipant/);
    assert.match(profile, /Vincular página existente/);
    assert.match(profile, /api\.submitCanonicalBatch/);
    assert.match(profile, /identidad participante/);
    assert.match(profile, /Ver ficha operativa/);
    assert.match(profile, /human-identity-name-editor/);
    assert.match(profile, /name\.focus\(\); name\.select\(\)/);
    assert.doesNotMatch(profile, /prompt\('Nombre completo de la persona'/);
    assert.match(profile, /className = 'configuration-control'/);
    assert.match(profile, /className = 'settings-action'/);
    assert.match(profile, /participantProfilePath\(agent\.id\)/);
    assert.match(profile, /Permisos efectivos/);
    assert.match(profile, /human-agent-credential-list/);
    assert.match(profile, /No hay concesiones emitidas/);
    assert.match(profile, /administrationIconButton\('edit-2', 'Cambiar nombre'\)/);
    assert.match(profile, /administrationIconButton\('trash-2'/);
    assert.ok(profile.indexOf('root.append(semantic)') < profile.indexOf('root.append(protection)'),
      'la persona vinculada debe explicarse antes de proteger su acceso');
  });

  it('tiene ruta propia y nunca necesita una página del corpus', () => {
    assert.match(main, /window\.location\.pathname === '\/mi-perfil'/);
    assert.match(main, /renderHumanIdentityProfile/);
    assert.match(main, /onOpenIdentity: \(\) => void openHumanIdentityProfile\(true\)/);
    assert.match(main, /window\.location\.pathname === '\/actividad'/);
    assert.match(main, /renderActivityPage\(restore, notice\)/);
  });
});
