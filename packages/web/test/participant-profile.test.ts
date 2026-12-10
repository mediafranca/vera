import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { participantProfilePath } from '../src/activity-page.ts';
import { participantProfileTitle } from '../src/participant-profile.ts';

const source = readFileSync(new URL('../src/participant-profile.ts', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

describe('perfil de participante', () => {
  it('tiene una dirección estable por identidad y un nombre de sistema legible', () => {
    assert.equal(participantProfilePath('participant:herbert'), '/participantes/participant%3Aherbert');
    assert.equal(participantProfileTitle('Herbert Spencer'), 'Participante:Herbert Spencer');
  });

  it('se abre como superficie derivada y no como página editable', () => {
    assert.match(main, /\/\^\\\/participantes\\\/\(\[\^\/\]\+\)\$\//);
    assert.match(main, /api\.participantProfile\(participant\)/);
    assert.match(source, /Identidad operativa de Vera/);
    assert.match(source, /identidad participante:: \$\{view\.participant\.id\}/);
    assert.match(source, /participantActivityPath\(view\.participant\.id\)/);
    assert.match(source, /surface-back participant-profile-back/);
    assert.match(source, /window\.history\.back\(\)/);
  });

  it('vincula explícitamente una Persona o Agente semántico sin confundir acceso con identidad', () => {
    assert.match(source, /view\.semanticCandidates/);
    assert.match(source, /view\.canLinkSemanticIdentity/);
    assert.match(source, /propertyKey: 'identidad participante'/);
    assert.match(source, /api\.submitCanonicalBatch/);
    assert.match(source, /no concede por sí solo acceso ni autoría/);
    assert.match(styles, /\.surface-back\.surface-back[\s\S]*?width: 2\.25rem[\s\S]*?height: 2\.25rem[\s\S]*?border: 0/);
  });

  it('queda fuera del mapa sin abandonar el lenguaje visual de Vera', () => {
    assert.match(main, /setSpecialSurface\(true\)/);
    assert.doesNotMatch(styles, /#vera-root\.special-surface #view-switch \{ display: none; \}/);
    assert.match(main, /button\.disabled = special && layout !== 'text_only'/);
    assert.match(styles, /\.participant-profile-header[\s\S]*?var\(--rule\)/);
    assert.match(styles, /\.participant-profile[\s\S]*?width: min\(var\(--administration-width, 80rem\), calc\(100% - 2rem\)\)/);
    assert.match(styles, /\.participant-profile-links[\s\S]*?grid-template-columns: repeat\(auto-fit, minmax\(min\(100%, 18rem\), 1fr\)\)/);
    assert.match(styles, /\.participant-profile-explanation,[\s\S]*?var\(--text-dim\)/);
    assert.match(styles, /\.participant-profile a \{[\s\S]*?color: var\(--accent\)/);
    const profileRules = styles.slice(styles.indexOf('.participant-profile {'), styles.indexOf('.settings-head {'));
    assert.doesNotMatch(profileRules, /var\(--(?:line|muted)\)/);
  });

  it('distingue la autorización humana de las credenciales del agente', () => {
    assert.match(source, /Autoridad humana/);
    assert.match(source, /participantProfilePath\(person\.id\)/);
    assert.match(source, /credentials\.active/);
    assert.match(source, /credentials\.revoked/);
    assert.match(source, /Renombrar agente/);
    assert.match(source, /Actualizar permisos/);
    assert.match(source, /Renovar clave/);
    assert.match(source, /Revocar/);
    assert.match(source, /Emitir credencial/);
    assert.match(source, /api\.rotateCredential/);
    assert.match(source, /api\.rescopeCredential/);
  });

  it('presenta secretos y acciones con los tokens activos de Vera', () => {
    assert.match(source, /participant-credential-secret-value/);
    assert.match(source, /value\.spellcheck = false/);
    assert.match(source, /function actionButton/);
    assert.match(source, /participant-action/);
    assert.match(styles, /\.participant-credential-secret-value\s*\{[\s\S]*?color: var\(--text\)[\s\S]*?background: var\(--bg\)[\s\S]*?border: 1px solid var\(--rule\)/);
    assert.match(styles, /\.participant-action\s*\{[\s\S]*?border: 1px solid var\(--accent\)[\s\S]*?cursor: pointer/);
    assert.match(styles, /\.participant-action\.danger\s*\{[\s\S]*?border-color: var\(--warm\)/);
  });
});
