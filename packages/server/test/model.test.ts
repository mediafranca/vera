// Extraer la respuesta del modelo de lo que la rodea.
//
// No se prueba el modelo —eso sería probar a Qwen, no a Vera— sino lo que Vera
// hace con lo que devuelva: un modelo desobediente es el caso normal, no la
// excepción.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  lastObjectIn,
  hierarchyFrom,
  mergeReadings,
  readingFrom,
  readingPrompt,
  readLocalModelOutput,
  isLocalOllamaEndpoint,
  READING_PROMPT_CHARS,
  ask,
  compatibleModelError,
  processingModels,
  readCodexOutput,
} from '../src/model.ts';

describe('salida del runtime local', () => {
  it('rechaza como fallo el error de ventana que llama-cli imprime por stdout', () => {
    assert.deepEqual(
      readLocalModelOutput(
        'Error: request (5692 tokens) exceeds the available context size (4096 tokens), try increasing it',
        'prompt breve',
      ),
      {
        error: 'el modelo local rechazó el contexto: request (5692 tokens) exceeds the available context size (4096 tokens), try increasing it',
        fatal: true,
      },
    );
  });

  it('conserva una respuesta ordinaria después de retirar el eco del prompt', () => {
    assert.deepEqual(readLocalModelOutput('prompt breve\nRespuesta útil.\nExiting...', 'prompt breve'), {
      text: 'Respuesta útil.',
    });
  });
});

describe('proveedor Codex residente', () => {
  it('ofrece Codex como proveedor intercambiable y conserva las herramientas en Vera', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'vera-codex-test-'));
    const binary = join(directory, 'codex');
    await writeFile(binary, `#!/bin/sh
cat >/dev/null
printf '%s\\n' '{"type":"thread.started"}' '{"type":"item.completed","item":{"type":"agent_message","text":"Respuesta de Codex."}}' '{"type":"turn.completed"}'
`);
    await chmod(binary, 0o700);
    const previousBinary = process.env['VERA_CODEX'];
    const previousModels = process.env['VERA_CODEX_MODELS'];
    process.env['VERA_CODEX'] = binary;
    process.env['VERA_CODEX_MODELS'] = 'codex-prueba';
    try {
      assert.ok((await processingModels()).some((model) =>
        model.id === 'codex:codex-prueba' && model.provider === 'codex' && model.location === 'this_device'));
      assert.deepEqual(await ask('Lee la biblioteca', { model: 'codex:codex-prueba' }), {
        text: 'Respuesta de Codex.',
      });
    } finally {
      if (previousBinary === undefined) delete process.env['VERA_CODEX']; else process.env['VERA_CODEX'] = previousBinary;
      if (previousModels === undefined) delete process.env['VERA_CODEX_MODELS']; else process.env['VERA_CODEX_MODELS'] = previousModels;
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('rechaza una ejecución que intenta usar herramientas propias de Codex', () => {
    assert.deepEqual(readCodexOutput([
      '{"type":"item.completed","item":{"type":"command_execution","command":"cat /etc/passwd"}}',
      '{"type":"item.completed","item":{"type":"agent_message","text":"texto"}}',
    ].join('\n')), {
      error: 'Codex intentó actuar fuera del runtime de Vera (command_execution)', fatal: true,
    });
  });
});

describe('adaptador Gemini residente', () => {
  it('usa Interactions sin estado y conserva la respuesta para el harness', async () => {
    const received: { headers: Record<string, string | string[] | undefined>; body: Record<string, unknown> }[] = [];
    const server = createServer(async (request, response) => {
      let raw = '';
      for await (const chunk of request) raw += chunk.toString();
      received.push({ headers: request.headers, body: JSON.parse(raw) as Record<string, unknown> });
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ output_text: 'Respuesta de Apolonia.' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address !== null && typeof address === 'object');
    try {
      const result = await ask('Ordena esta página', {
        model: 'gemini:gemini-3.8-flash',
        apiKey: 'clave-de-prueba',
        endpoint: `http://127.0.0.1:${address.port}`,
        maxTokens: 321,
      });
      assert.deepEqual(result, { text: 'Respuesta de Apolonia.' });
      assert.equal(received[0]?.headers['x-goog-api-key'], 'clave-de-prueba');
      assert.deepEqual(received[0]?.body, {
        model: 'gemini-3.8-flash',
        input: 'Ordena esta página',
        store: false,
        generation_config: { max_output_tokens: 321, temperature: 0 },
      });
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error === undefined ? resolve() : reject(error)));
    }
  });
});

describe('adaptador compatible con OpenAI', () => {
  it('explica el error de ventana de contexto de LM Studio sin confundirlo con el presupuesto de Vera', () => {
    assert.match(
      compatibleModelError('The prompt is longer than the context length currently available to the model.'),
      /Aumenta la ventana de contexto en LM Studio u Ollama.*reduce el presupuesto de contexto de Vera.*no cambia la ventana del modelo/,
    );
  });

  it('reconoce únicamente el servidor local canónico de Ollama', () => {
    assert.equal(isLocalOllamaEndpoint('http://127.0.0.1:11434/v1'), true);
    assert.equal(isLocalOllamaEndpoint('http://localhost:11434/v1'), true);
    assert.equal(isLocalOllamaEndpoint('https://api.openai.com/v1'), false);
    assert.equal(isLocalOllamaEndpoint('http://127.0.0.1:9000/v1'), false);
  });

  it('intenta Chat Completions si Responses devuelve HTTP 200 sin texto', async () => {
    const paths: string[] = [];
    const server = createServer(async (request, response) => {
      paths.push(request.url ?? '');
      for await (const _chunk of request) { /* consume la petición */ }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(request.url === '/v1/responses'
        ? JSON.stringify({ output: [] })
        : JSON.stringify({ choices: [{ message: { content: 'Respuesta recuperada.' } }] }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address(); assert.ok(address !== null && typeof address === 'object');
    try {
      assert.deepEqual(await ask('Lee el contexto', {
        model: 'openai:qwen3.5:9b', apiKey: 'ollama', endpoint: `http://127.0.0.1:${address.port}/v1`,
      }), { text: 'Respuesta recuperada.' });
      assert.deepEqual(paths, ['/v1/responses', '/v1/chat/completions']);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error === undefined ? resolve() : reject(error)));
    }
  });

  it('pide un cierre sin razonamiento cuando LM Studio devuelve vacío después de leer herramientas', async () => {
    const requests: Array<Record<string, unknown>> = [];
    const server = createServer(async (request, response) => {
      let raw = ''; for await (const chunk of request) raw += chunk.toString();
      const body = JSON.parse(raw) as Record<string, unknown>;
      requests.push(body);
      response.writeHead(200, { 'content-type': 'application/json' });
      if (request.url === '/v1/responses') response.end(JSON.stringify({ output: [] }));
      else response.end(JSON.stringify({ choices: [{ message: {
        content: requests.length < 3 ? '' : 'Respuesta final después de leer la página.',
      } }] }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address(); assert.ok(address !== null && typeof address === 'object');
    try {
      assert.deepEqual(await ask('Observación de read_page: contenido suficiente', {
        model: 'openai:qwen3.5:9b', apiKey: 'lm-studio', endpoint: `http://127.0.0.1:${address.port}/v1`,
      }), { text: 'Respuesta final después de leer la página.' });
      assert.equal(requests.length, 3);
      assert.equal(requests[1]!['reasoning_effort'], undefined);
      assert.equal(requests[2]!['reasoning_effort'], 'none');
      assert.deepEqual(requests[2]!['chat_template_kwargs'], { enable_thinking: false });
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error === undefined ? resolve() : reject(error)));
    }
  });

  it('usa chat completions cuando Ollama todavía no ofrece Responses', async () => {
    const paths: string[] = [];
    const server = createServer(async (request, response) => {
      paths.push(request.url ?? '');
      let raw = ''; for await (const chunk of request) raw += chunk.toString();
      if (request.url === '/v1/responses') {
        response.writeHead(404, { 'content-type': 'text/plain' }); response.end('404 page not found'); return;
      }
      const body = JSON.parse(raw) as { messages?: Array<{ content?: string }> };
      assert.equal(body.messages?.[0]?.content, 'Resume esta página');
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message: { content: 'Respuesta local.' } }] }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address(); assert.ok(address !== null && typeof address === 'object');
    try {
      assert.deepEqual(await ask('Resume esta página', {
        model: 'openai:qwen3.5:9b', apiKey: 'ollama', endpoint: `http://127.0.0.1:${address.port}/v1`,
      }), { text: 'Respuesta local.' });
      assert.deepEqual(paths, ['/v1/responses', '/v1/chat/completions']);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error === undefined ? resolve() : reject(error)));
    }
  });
});

const flat = [
  { stableId: 'block:1', page: 'page:1', parent: null, position: 0, content: 'Problema' },
  { stableId: 'block:2', page: 'page:1', parent: null, position: 1, content: 'Primer detalle' },
  { stableId: 'block:3', page: 'page:1', parent: null, position: 2, content: 'Segundo detalle' },
];

describe('propuesta de jerarquía', () => {
  it('convierte parentescos válidos en movimientos sin reescribir ni reordenar', () => {
    const proposal = hierarchyFrom({
      parents: [
        { block: 'block:2', parent: 'block:1' },
        { block: 'block:3', parent: 'block:1' },
      ],
      explanation: 'Los detalles desarrollan el problema.',
    }, flat);
    assert.deepEqual(proposal.changes, [
      { kind: 'move_block', block: 'block:2', page: 'page:1', parent: 'block:1', position: 0 },
      { kind: 'move_block', block: 'block:3', page: 'page:1', parent: 'block:1', position: 1 },
    ]);
  });

  it('rechaza identidades inventadas, padres posteriores y cambios sobre jerarquía existente', () => {
    const nested = flat.map((block) =>
      block.stableId === 'block:3' ? { ...block, parent: 'block:1' } : block,
    );
    const proposal = hierarchyFrom({ parents: [
      { block: 'block:1', parent: 'block:2' },
      { block: 'block:3', parent: 'block:2' },
      { block: 'block:404', parent: 'block:1' },
    ] }, nested);
    assert.deepEqual(proposal.changes, []);
  });
});

describe('el objeto que el modelo devolvió', () => {
  it('lo encuentra cuando viene solo', () => {
    assert.deepEqual(lastObjectIn('{"types": ["Nota"], "concepts": ["a"]}'), {
      types: ['Nota'],
      concepts: ['a'],
    });
  });

  it('lo encuentra dentro de una valla de código', () => {
    const said = 'Aquí tienes:\n```json\n{"types": ["Idea"], "concepts": []}\n```\n¡Espero que sirva!';
    assert.deepEqual(lastObjectIn(said), { types: ['Idea'], concepts: [] });
  });

  it('ignora el ejemplo del prompt y toma la respuesta', () => {
    // El caso que falló de verdad: el prompt lleva un `{…}` de muestra, y una
    // expresión codiciosa abarcaba desde esa llave hasta la última del texto.
    const said = [
      'Responde con esta forma: {"types": ["…"], "concepts": ["…"]}',
      '{"types": ["Persona"], "concepts": ["diseño"]}',
    ].join('\n');
    assert.deepEqual(lastObjectIn(said), { types: ['Persona'], concepts: ['diseño'] });
  });

  it('no se queda con un objeto que no es el pedido', () => {
    assert.equal(lastObjectIn('{"otra": "cosa"}'), null);
  });

  it('sobrevive a un JSON roto y sigue buscando', () => {
    const said = '{"types": [roto}\n{"types": ["Nota"], "concepts": ["b"]}';
    assert.deepEqual(lastObjectIn(said), { types: ['Nota'], concepts: ['b'] });
  });

  it('dice que no hay nada cuando no lo hay', () => {
    assert.equal(lastObjectIn('No puedo clasificar esta página.'), null);
  });
});

describe('atar la lectura al vocabulario de Vera', () => {
  const context = {
    objects: [],
    properties: [],
    candidates: [
      { id: 'page:aac', title: 'Accesibilidad cognitiva', uses: 3, backlinks: 2, linked: false, excerpt: null },
    ],
  };

  it('convierte en existente un título que Qwen devolvió como nuevo', () => {
    const reading = readingFrom(
      { types: ['proyecto'], newConcepts: ['accesibilidad cognitiva', 'codiseño'] },
      ['Proyecto'],
      context,
    );
    assert.deepEqual(reading, {
      types: ['Proyecto'],
      existingConcepts: ['page:aac'],
      newConcepts: ['codiseño'],
    });
  });

  it('rechaza identidades inventadas y no hace coincidencias difusas', () => {
    const reading = readingFrom(
      { existingConcepts: ['page:inventada'], newConcepts: ['Accesibilidad'] },
      [],
      context,
    );
    assert.deepEqual(reading.existingConcepts, []);
    assert.deepEqual(reading.newConcepts, ['Accesibilidad']);
  });
});

describe('presupuesto del contexto local', () => {
  it('hace caber ontología, candidatos y texto en la ventana completa', () => {
    const candidates = Array.from({ length: 24 }, (_, at) => ({
      id: `page:${at}`,
      title: `Concepto pertinente ${at}`,
      uses: 10,
      backlinks: 20,
      linked: false,
      excerpt: 'Una glosa deliberadamente larga para ocupar el presupuesto del contexto.'.repeat(3),
    }));
    const prompt = readingPrompt('Página larga', 'á'.repeat(20_000), ['Nota'], {
      objects: [],
      properties: [],
      candidates,
    });
    assert.ok(prompt.length <= READING_PROMPT_CHARS);
    assert.match(prompt, /page:0 \| Concepto pertinente 0/);
    assert.doesNotMatch(prompt, /page:23 \| Concepto pertinente 23/);
    assert.match(prompt, /Texto: á+/);
  });
});

/*
 * Juntar lo que dijo cada parte de una página larga.
 *
 * Ver `rule SemanticReadingFollowsTheSections` en specs/page-processing.allium:
 * una página que no cabe de una vez se lee en varias, y lo que sale de cada
 * lectura tiene que volver a ser una sola lectura de la página.
 */
describe('mergeReadings', () => {
  it('lo que dicen varias partes manda sobre lo que dice una sola', () => {
    const merged = mergeReadings([
      { types: ['Nota'], existingConcepts: ['page:diseño'], newConcepts: [] },
      { types: ['Bitácora'], existingConcepts: ['page:diseño'], newConcepts: [] },
      { types: ['Bitácora'], existingConcepts: [], newConcepts: ['almuerzo'] },
    ]);
    assert.deepEqual(merged.types, ['Bitácora', 'Nota']);
    assert.equal(merged.existingConcepts[0], 'page:diseño');
  });

  it('a igualdad de menciones manda el orden de aparición', () => {
    const merged = mergeReadings([
      { types: ['Idea'], existingConcepts: [], newConcepts: [] },
      { types: ['Nota'], existingConcepts: [], newConcepts: [] },
    ]);
    assert.deepEqual(merged.types, ['Idea', 'Nota']);
  });

  it('no inventa nada que ninguna parte dijera', () => {
    const merged = mergeReadings([{ types: [], existingConcepts: [], newConcepts: [] }]);
    assert.deepEqual(merged, { types: [], existingConcepts: [], newConcepts: [] });
  });

  it('leer la página entera da una lectura mejor, no una lista más larga', () => {
    const many = Array.from({ length: 8 }, (_, at) => ({
      types: [`T${at}`],
      existingConcepts: [`page:c${at}`],
      newConcepts: [`d${at}`],
    }));
    const merged = mergeReadings(many);
    assert.equal(merged.types.length, 2);
    assert.equal(merged.existingConcepts.length + merged.newConcepts.length, 5);
  });

  it('la misma palabra escrita de dos formas es una sola', () => {
    const merged = mergeReadings([
      { types: ['Nota'], existingConcepts: [], newConcepts: ['Diseño'] },
      { types: ['nota'], existingConcepts: [], newConcepts: [' diseño '] },
    ]);
    assert.deepEqual(merged.types, ['Nota']);
    assert.deepEqual(merged.newConcepts, ['Diseño']);
  });
});
