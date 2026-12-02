import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { TOOLS } from '../../mcp/src/tools.ts';

const skillUrl = new URL('../skills/vera/SKILL.md', import.meta.url);
const skill = readFileSync(skillUrl, 'utf8');
const plugin = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8')) as Record<string, any>;
const mcp = JSON.parse(readFileSync(new URL('../mcp.json', import.meta.url), 'utf8')) as Record<string, any>;
const declaredTools = [...new Set(skill.match(/\bvera_[a-z_]+\b/g) ?? [])].sort();
const availableTools = new Set(TOOLS.map((tool) => tool.name));

describe('skill portable de VERA', () => {
  it('sólo instruye herramientas que la puerta MCP ofrece', () => {
    assert.ok(declaredTools.length > 0);
    assert.deepEqual(
      declaredTools.filter((tool) => !availableTools.has(tool)),
      [],
    );
  });

  it('incluye lectura, escritura atribuida y el ciclo residente sin confundirlos', () => {
    for (const tool of [
      'vera_quien_soy',
      'vera_mi_constitucion',
      'vera_preparar_escritura',
      'vera_escribir',
      'vera_editar_bloque_propio',
      'vera_proponer_edicion',
      'vera_descartar',
      'vera_solicitud_bibliotecaria',
      'vera_responder_solicitud_bibliotecaria',
    ]) {
      assert.ok(declaredTools.includes(tool), `falta ${tool}`);
    }
  });

  it('declara la puerta remota portable, lectura y escritura sin secretos', () => {
    const server = mcp.mcpServers.vera;
    assert.equal(server.url, 'https://conecta.mediafranca.net/mcp');
    assert.equal(server.type, 'streamable-http');
    assert.deepEqual(Object.keys(server).sort(), ['type', 'url']);
    assert.doesNotMatch(JSON.stringify(mcp), /clientSecret|bearer|token|headers/i);
    assert.deepEqual(plugin.extensions['com.openai'].interface.capabilities, ['Read', 'Write']);
    assert.equal(plugin.extensions['com.openai'].onboardingSkill, './skills/vera/SKILL.md');
  });
});
