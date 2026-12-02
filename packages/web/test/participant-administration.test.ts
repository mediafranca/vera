import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const surface = readFileSync(new URL('../src/participant-administration.ts', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

describe('gobierno de participantes', () => {
  it('tiene una superficie de sistema y una dirección propia', () => {
    assert.match(main, /pathname === '\/participantes'/);
    assert.match(main, /renderParticipantAdministration/);
    assert.match(surface, /Las personas gobiernan su presencia y su trabajo/);
    assert.match(surface, /\['human', 'Personas'\], \['agent', 'Agentes'\]/);
    assert.match(surface, /Principal humano ·/);
  });

  it('distingue fusionar, suspender y eliminar una identidad vacía', () => {
    assert.match(surface, /Fusionar…/);
    assert.match(surface, /Suspender accesos/);
    assert.match(surface, /Eliminar identidad vacía/);
    assert.match(surface, /Eliminar definitivamente/);
    assert.match(surface, /canErase/);
  });

  it('expone resumen, roles, perfiles y causas que impiden borrar', () => {
    assert.match(surface, /one\.roles/);
    assert.match(surface, /participantProfilePath/);
    assert.match(surface, /said\(one\.activity, 'operación', 'operaciones'\)/);
    assert.match(surface, /retainedBy/);
  });

  it('administra cada inteligencia desde su identidad participante', () => {
    assert.match(surface, /one\.kind === 'agent'/);
    assert.match(surface, /Constitución y territorio/);
    assert.match(surface, /\/agentes\?participante=/);
    assert.match(surface, /action\(one\.id, 'rename', 'Renombrar'/);
    assert.doesNotMatch(surface, /iconAction\(one\.id, 'rename'/);
    assert.match(surface, /'semantic', 'Identidad semántica'/);
    assert.match(surface, /#identidad-semantica/);
  });

  it('proyecta cada gesto localmente y concilia en segundo plano sin reconstruir la página', () => {
    assert.match(surface, /apply\(\); redraw\(focusParticipant, focusAction\);[\s\S]*void request\(\)\.then/);
    assert.match(surface, /focus\(\{ preventScroll: true \}\)/);
    assert.match(surface, /window\.scrollTo\(\{ top: scroll \}\)/);
    assert.doesNotMatch(surface, /await renderParticipantAdministration\(host\)/);
  });

  it('explica la continuidad humana y reserva el QR para la sesión de esa persona', () => {
    assert.match(surface, /su sesión puede abrir el QR para añadir otro dispositivo/);
    assert.match(surface, /el QR aparece dentro de su propia sesión humana/);
  });

  it('renueva las credenciales perdidas sin retirar los accesos de la persona', () => {
    assert.match(surface, /'replace-access', 'Renovar acceso', 'refresh-cw'/);
    assert.match(surface, /Revocar y generar enlace/);
    assert.match(surface, /api\.replaceParticipantAccess/);
    assert.match(surface, /Sus superficies, permisos, roles, identidad e historia permanecen intactos/);
    assert.match(surface, /los accesos a superficies se conservaron/);
  });

  it('en una colectiva deja a cada persona constituir y gobernar sólo sus agentes', () => {
    assert.match(surface, /cada persona constituye y gobierna únicamente sus propios agentes/);
    assert.match(surface, /la persona dueña constituye y gobierna todos los agentes/);
    assert.match(surface, /activeKind: ParticipantKind = canAdministerPeople \? 'human' : 'agent'/);
    assert.match(surface, /one\.kind === 'agent' && one\.canManage/);
    assert.match(surface, /declare\.hidden = activeKind === 'human' \? !canAdministerPeople : !canDeclareAgents/);
  });

  it('integra los enlaces del directorio en la tipografía del sistema', () => {
    const directoryLinks = styles.match(/\.participant-administration-related a,[\s\S]*?\n\}/)?.[0] ?? '';
    assert.match(directoryLinks, /color: inherit/);
    assert.doesNotMatch(directoryLinks, /var\(--accent\)/);
    assert.match(styles, /\.participant-directory-card h2 a \{ text-decoration-line: underline; \}/);
  });
});
