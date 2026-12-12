#!/usr/bin/env node

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createMCPHandler } from '../packages/mcp/src/http.ts';

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') reject(new Error('el fixture no obtuvo puerto'));
      else resolve(address.port);
    });
  });
}

function close(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => error === undefined ? resolve() : reject(error));
  });
}

function run(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code, signal) => signal === null
      ? resolve(code ?? 2)
      : reject(new Error(`${command} terminó por ${signal}`)));
  });
}

const backend = createServer((request, response) => {
  if (request.url === '/agents/whoami' && request.headers.authorization === 'Bearer mcpprobe-fixture') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ participant: 'participant:mcpprobe-fixture', scopes: ['read', 'write', 'discard'] }));
    return;
  }
  response.writeHead(401, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ error: 'credencial inválida' }));
});

const backendPort = await listen(backend);
const handler = createMCPHandler(`http://127.0.0.1:${backendPort}`);
let doorOrigin = '';
const door = createServer((request, response) => {
  if (request.url === '/.well-known/oauth-protected-resource/mcp') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ resource: `${doorOrigin}/mcp`, authorization_servers: [doorOrigin] }));
    return;
  }
  if (request.url === '/.well-known/oauth-authorization-server') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({
      issuer: doorOrigin,
      authorization_endpoint: `${doorOrigin}/authorize`,
      token_endpoint: `${doorOrigin}/token`,
      code_challenge_methods_supported: ['S256'],
    }));
    return;
  }
  void handler(request, response);
});

const doorPort = await listen(door);
doorOrigin = `http://127.0.0.1:${doorPort}`;
process.env.VERA_MCP_RESOURCE_METADATA = `${doorOrigin}/.well-known/oauth-protected-resource/mcp`;

const output = await mkdtemp(join(tmpdir(), 'vera-mcpprobe-'));
const report = join(output, 'report.json');
const sarif = join(output, 'report.sarif');

try {
  const code = await run('mcpprobe', [
    `${doorOrigin}/mcp`,
    '--header', 'Authorization: Bearer mcpprobe-fixture',
    '--json', report,
    '--sarif', sarif,
    '--fail-on', 'medium',
    '--quiet',
  ], { ...process.env, MCPPROBE_NO_HINT: '1' });
  assert.equal(code, 0, `mcpprobe terminó con ${code}; informe: ${report}`);
  const result = JSON.parse(await readFile(report, 'utf8'));
  assert.equal(result.target_kind, 'mcp');
  assert.equal(result.inventory_summary?.tools, 22);
  assert.equal(result.findings.some((one) => ['critical', 'high', 'medium'].includes(one.severity)), false);
  assert.equal((await readFile(report, 'utf8')).includes('mcpprobe-fixture'), false,
    'la credencial no debe persistir literalmente en el informe');
  process.stdout.write(`mcpprobe: 22 herramientas, sin hallazgos medios/altos; SARIF ${sarif}\n`);
} finally {
  await Promise.all([close(door), close(backend)]);
}
