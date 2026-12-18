// El modelo local que lee una página.
//
// Corre en esta máquina, como el que transcribe la voz. @invariant
// TheModelIsLocalOrThereIsNone, de controlled-ontology.allium: un corpus no sale
// de casa para ser entendido, y donde no haya modelo se hace la parte que no lo
// necesita y se dice cuál no se pudo.
//
// llama.cpp y no otro: es el hermano del whisper.cpp que Vera ya usa, se instala
// igual y en el mismo sitio. El contrato es un binario y un archivo GGUF, así que
// cambiar de modelo es cambiar una ruta, y cambiar de motor —a Ollama, a lo que
// venga— es escribir otro módulo con esta misma forma.

import { execFile, spawn } from 'node:child_process';
import { access, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { findTool } from './transcribe.ts';
import { titleKey, type Change } from '@vera/core';
import {
  describeCandidates,
  describeOntology,
  type OntologyContext,
} from './ontology-context.ts';

const home = homedir();
const LOCAL_MODEL_TIMEOUT_MS = 120_000;
const LOCAL_MODEL_KILL_GRACE_MS = 5_000;
const CODEX_KILL_GRACE_MS = 5_000;
const LOCAL_MODEL_RESERVE_BYTES = 1280 * 1024 * 1024;
let localModelBusy = false;

const DEFAULT_MODEL = join(home, '.local', 'share', 'llama', 'qwen2.5-3b-instruct-q4_k_m.gguf');
const NAMES = ['llama-cli'];
const CODEX_NAMES = ['codex'];
const CODEX_DEFAULT_MODEL = 'gpt-6.3-astra';

export interface ProcessingModel {
  id: string;
  name: string;
  provider: 'local' | 'openai' | 'gemini' | 'codex';
  location: 'this_device' | 'external';
  /** Endpoint ya conectado por esta instalación; nunca contiene credenciales. */
  endpoint: string | null;
}

const codexModels = (): ProcessingModel[] => {
  if (findTool(CODEX_NAMES, process.env['VERA_CODEX']) === null) return [];
  const configured = process.env['VERA_CODEX_MODELS'] ?? process.env['VERA_CODEX_MODEL'] ?? CODEX_DEFAULT_MODEL;
  return configured.split(',').map((one) => one.trim()).filter((one) => one !== '').map((model) => ({
    id: `codex:${model}`,
    name: `Codex · ${model}`,
    provider: 'codex' as const,
    location: 'this_device' as const,
    endpoint: null,
  }));
};

async function ollamaModels(): Promise<ProcessingModel[]> {
  const configured = process.env['VERA_OLLAMA_ENDPOINT']?.trim();
  if (configured === undefined || configured === '') return [];
  const endpoint = configured.replace(/\/$/, '').replace(/\/v1$/, '');
  if (!isLocalOllamaEndpoint(`${endpoint}/v1`)) return [];
  try {
    const response = await fetch(`${endpoint}/api/tags`, { signal: AbortSignal.timeout(500) });
    if (!response.ok) return [];
    const body = await response.json() as { models?: Array<{ name?: string }> };
    return (body.models ?? []).flatMap((entry) => {
      const name = entry.name?.trim();
      return name === undefined || name === '' ? [] : [{
        id: `openai:${name}`,
        name,
        provider: 'openai' as const,
        location: 'this_device' as const,
        endpoint: `${endpoint}/v1`,
      }];
    });
  } catch {
    return [];
  }
}

const localDirectories = (): string[] => {
  const configured = process.env['VERA_LLAMA_MODELS_DIR'];
  return configured === undefined
    ? [join(home, '.local', 'share', 'llama')]
    : configured.split(':').map((one) => one.trim()).filter((one) => one !== '');
};

const openAIModels = (): string[] => {
  if ((process.env['OPENAI_API_KEY'] ?? process.env['VERA_LIBRARIAN_API_KEY'] ?? '').trim() === '') return [];
  const configured = process.env['VERA_OPENAI_MODELS'] ?? process.env['VERA_OPENAI_MODEL'] ?? 'gpt-5.6-luna';
  return configured.split(',').map((one) => one.trim()).filter((one) => one !== '');
};

const geminiModels = (): string[] => {
  const available = (process.env['GEMINI_API_KEY'] ?? process.env['VERA_LIBRARIAN_API_KEY'] ?? '').trim();
  if (available === '') return [];
  const configured = process.env['VERA_GEMINI_MODELS'] ?? process.env['VERA_GEMINI_MODEL'] ?? 'gemini-3.8-flash';
  return configured.split(',').map((one) => one.trim()).filter((one) => one !== '');
};

/** Modelos utilizables ahora, sin revelar rutas ni credenciales al navegador. */
export async function processingModels(): Promise<ProcessingModel[]> {
  const binary = findTool(NAMES, process.env['VERA_LLAMA']);
  const paths = new Set<string>();
  const explicit = process.env['VERA_LLAMA_MODEL'] ?? DEFAULT_MODEL;
  try {
    await access(explicit);
    paths.add(explicit);
  } catch { /* no está instalado */ }
  for (const directory of localDirectories()) {
    try {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.toLowerCase().endsWith('.gguf')) paths.add(join(directory, entry.name));
      }
    } catch { /* un directorio configurado puede no existir */ }
  }
  const local = binary === null ? [] : [...paths].sort().map((path) => ({
    id: `local:${Buffer.from(path).toString('base64url')}`,
    name: path.split('/').at(-1)?.replace(/\.gguf$/i, '') ?? 'modelo local',
    provider: 'local' as const,
    location: 'this_device' as const,
    endpoint: null,
  }));
  const ollama = await ollamaModels();
  const remote = openAIModels().map((model) => ({
    id: `openai:${model}`,
    name: model,
    provider: 'openai' as const,
    location: 'external' as const,
    endpoint: null,
  }));
  const gemini = geminiModels().map((model) => ({
    id: `gemini:${model}`,
    name: model,
    provider: 'gemini' as const,
    location: 'external' as const,
    endpoint: null,
  }));
  return [...codexModels(), ...local, ...ollama, ...remote, ...gemini];
}

async function selectedModel(id?: string, remoteKey?: string): Promise<{ descriptor: ProcessingModel; path?: string } | null> {
  const catalog = await processingModels();
  const descriptor = id === undefined ? catalog[0] : catalog.find((one) => one.id === id) ?? (
    (remoteKey ?? '').trim() === '' ? undefined
      : id.startsWith('openai:')
        ? { id, name: id.slice('openai:'.length), provider: 'openai' as const, location: 'external' as const, endpoint: null }
        : id.startsWith('gemini:')
          ? { id, name: id.slice('gemini:'.length), provider: 'gemini' as const, location: 'external' as const, endpoint: null }
          : undefined
  );
  if (descriptor === undefined) return null;
  if (descriptor.provider === 'local') {
    const path = Buffer.from(descriptor.id.slice('local:'.length), 'base64url').toString('utf8');
    return { descriptor, path };
  }
  return { descriptor };
}

export interface ModelPresence {
  ready: boolean;
  binary: string | null;
  model: string | null;
}

/** ¿Hay con qué leer? Se pregunta antes de prometer nada. */
export async function modelPresence(id?: string): Promise<ModelPresence> {
  if (id !== undefined) {
    const selected = await selectedModel(id);
    if (selected === null) return { ready: false, binary: null, model: null };
    if (selected.descriptor.provider !== 'local') {
      return { ready: true, binary: selected.descriptor.provider, model: selected.descriptor.name };
    }
    return { ready: true, binary: findTool(NAMES, process.env['VERA_LLAMA']), model: selected.path ?? null };
  }
  const binary = findTool(NAMES, process.env['VERA_LLAMA']);
  const model = process.env['VERA_LLAMA_MODEL'] ?? DEFAULT_MODEL;
  let present = true;
  try {
    await access(model);
  } catch {
    present = false;
  }
  return { ready: binary !== null && present, binary, model: present ? model : null };
}

export interface AskOptions {
  /** Tope de espera. Una página larga no puede colgar una petición para siempre. */
  timeoutMs?: number;
  /** Cuántos tokens como mucho. Lo que se pide aquí son respuestas cortas. */
  maxTokens?: number;
  /** Ventana del runtime local; se ignora en proveedores remotos. */
  contextTokens?: number;
  /** Identidad opaca devuelta por processingModels. */
  model?: string;
  /** Creatividad explícita. Omitida conserva la lectura reproducible a temperatura cero. */
  temperature?: number;
  /** Semilla de muestreo para procesos que necesitan una nueva posibilidad. */
  seed?: number;
  /** Endpoint compatible con OpenAI Responses, gobernado por la instalación. */
  endpoint?: string;
  /** Secreto resuelto en el runtime; nunca se persiste en Vera. */
  apiKey?: string;
}

export interface ModelFailure {
  error: string;
  /** Reintentar otra parte no puede cambiar este fallo durante esta ejecución. */
  fatal?: boolean;
}

/** El preset Desktop usa la dirección canónica del servidor local de Ollama. */
export function isLocalOllamaEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return (url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '::1') &&
      url.port === '11434';
  } catch {
    return false;
  }
}

export function compatibleModelError(message: string): string {
  if (/prompt is longer than the context length|exceeds the (?:available )?context size|context length.*exceed/i.test(message)) {
    return 'el modelo local rechazó el contexto porque su ventana es demasiado pequeña. Aumenta la ventana de contexto en LM Studio u Ollama, o reduce el presupuesto de contexto de Vera; ese presupuesto limita lo que Vera envía, pero no cambia la ventana del modelo';
  }
  return message;
}

const CODEX_FORBIDDEN_ITEMS = new Set([
  'command_execution', 'file_change', 'mcp_tool_call', 'web_search', 'computer_use', 'collaboration_tool_call',
]);

/** Codex aporta inferencia; las herramientas y la autoridad siguen en Vera. */
export function readCodexOutput(stdout: string): { text: string } | ModelFailure {
  let final = '';
  const attempted = new Set<string>();
  for (const line of stdout.split('\n')) {
    if (line.trim() === '') continue;
    let event: { type?: string; item?: { type?: string; text?: string } };
    try { event = JSON.parse(line) as typeof event; }
    catch { continue; }
    const itemType = event.item?.type;
    if (itemType !== undefined && CODEX_FORBIDDEN_ITEMS.has(itemType)) attempted.add(itemType);
    const itemText = event.item?.text?.trim();
    if (event.type === 'item.completed' && itemType === 'agent_message' && itemText !== undefined && itemText !== '') {
      final = itemText;
    }
  }
  if (attempted.size > 0) {
    return { error: `Codex intentó actuar fuera del runtime de Vera (${[...attempted].join(', ')})`, fatal: true };
  }
  return final === '' ? { error: 'Codex no devolvió una respuesta final' } : { text: final };
}

async function runCodexModel(binary: string, model: string, prompt: string, timeoutMs: number): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'vera-codex-'));
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(binary, [
        'exec', '--ignore-user-config', '--ignore-rules', '--ephemeral', '--skip-git-repo-check',
        '--sandbox', 'read-only', '-c', 'web_search="disabled"', '-m', model, '-C', cwd, '--json', '-',
      ], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (error?: Error): void => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        if (error !== undefined) reject(error); else resolve(stdout);
      };
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        stdout += chunk;
        if (stdout.length > 8 * 1024 * 1024) {
          child.kill('SIGKILL'); finish(new Error('Codex excedió el límite de salida'));
        }
      });
      child.stderr.on('data', (chunk: string) => { stderr = `${stderr}${chunk}`.slice(-2_000); });
      child.on('error', (error) => finish(error));
      child.on('close', (code) => code === 0
        ? finish()
        : finish(new Error(stderr.trim() || `Codex terminó con código ${String(code)}`)));
      child.stdin.end([
        'Eres el motor de inferencia dentro del runtime residente de Vera.',
        'No uses herramientas de Codex, no inspecciones archivos y no ejecutes acciones.',
        'Las herramientas descritas en la solicitud pertenecen a Vera: si necesitas una, devuelve exactamente la llamada textual solicitada.',
        'Devuelve sólo la respuesta pedida por la solicitud siguiente.',
        '', prompt,
      ].join('\n'));
      timer = setTimeout(() => {
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), CODEX_KILL_GRACE_MS).unref();
        finish(new Error(`Codex agotó el límite de ${Math.ceil(timeoutMs / 1_000)} s`));
      }, timeoutMs);
      timer.unref();
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

export function readLocalModelOutput(stdout: string, prompt: string): { text: string } | ModelFailure {
  let text = stdout;
  const echoed = text.lastIndexOf(prompt);
  const cut = text.lastIndexOf('(truncated)');
  const tail = prompt
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .at(-1);
  const near = tail === undefined ? -1 : text.lastIndexOf(tail);
  if (echoed !== -1) text = text.slice(echoed + prompt.length);
  else if (cut !== -1) text = text.slice(cut + '(truncated)'.length);
  else if (near !== -1 && tail !== undefined) text = text.slice(near + tail.length);
  text = text.split(/\n\[ Prompt:/)[0] ?? '';
  text = text.replace(/\n?Exiting\.\.\.\s*$/, '').trim();
  if (/^Error:\s*request \(\d+ tokens\) exceeds the available context size/i.test(text)) {
    return { error: `el modelo local rechazó el contexto: ${text.slice('Error: '.length)}`, fatal: true };
  }
  return text === '' ? { error: 'el modelo no respondió nada' } : { text };
}

/** Memoria que el kernel todavía considera utilizable sin ahogar la máquina. */
async function availableMemory(): Promise<number | null> {
  try {
    const info = await readFile('/proc/meminfo', 'utf8');
    const found = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(info);
    return found?.[1] === undefined ? null : Number(found[1]) * 1024;
  } catch {
    // Otros sistemas no tienen procfs. La ausencia del dato no vuelve el modelo
    // inutilizable; el límite duro de tiempo sigue protegiendo la ejecución.
    return null;
  }
}

/**
 * Ejecuta llama.cpp con dos frenos que execFile por sí solo no da.
 *
 * `timeout` sólo envía SIGTERM. llama-cli puede atraparlo y, bajo presión de
 * memoria, no llegar nunca a salir. Cinco segundos después se escala a SIGKILL.
 */
function runLocalModel(binary: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let hard: ReturnType<typeof setTimeout> | null = null;
    let timedOut = false;
    const child = execFile(binary, args, { maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      clearTimeout(soft);
      if (hard !== null) clearTimeout(hard);
      if (error !== null) {
        const detail = timedOut
          ? `agotó el límite de ${Math.ceil(timeoutMs / 1_000)} s`
          : (stderr.trim().slice(-2_000) || `terminó con código ${String(error.code ?? 'desconocido')}`);
        reject(new Error(detail));
      }
      else resolve(stdout);
    });
    const soft = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      hard = setTimeout(() => child.kill('SIGKILL'), LOCAL_MODEL_KILL_GRACE_MS);
      hard.unref();
    }, timeoutMs);
    soft.unref();
  });
}

/**
 * Le hace una pregunta al modelo y devuelve lo que respondió, en crudo.
 *
 * Temperatura cero: se le pide que clasifique, no que invente. La misma página
 * preguntada dos veces debe dar la misma respuesta, o revisar una sugerencia no
 * significaría nada.
 */
export async function ask(
  prompt: string,
  options: AskOptions = {},
): Promise<{ text: string } | ModelFailure> {
  const selected = await selectedModel(options.model, options.apiKey);
  if (selected?.descriptor.provider === 'codex') {
    const binary = findTool(CODEX_NAMES, process.env['VERA_CODEX']);
    if (binary === null) return { error: 'Codex no está instalado en este dispositivo', fatal: true };
    try {
      return readCodexOutput(await runCodexModel(
        binary,
        selected.descriptor.id.slice('codex:'.length),
        prompt,
        options.timeoutMs ?? 300_000,
      ));
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'Codex no pudo responder', fatal: true };
    }
  }
  if (selected?.descriptor.provider === 'gemini') {
    const base = options.endpoint ?? 'https://generativelanguage.googleapis.com/v1beta';
    const endpoint = base.endsWith('/interactions') ? base : `${base.replace(/\/$/, '')}/interactions`;
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'x-goog-api-key': options.apiKey ?? process.env['GEMINI_API_KEY'] ?? '',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: selected.descriptor.name,
          input: prompt,
          store: false,
          generation_config: {
            max_output_tokens: options.maxTokens ?? 200,
            temperature: options.temperature ?? 0,
          },
        }),
        signal: AbortSignal.timeout(options.timeoutMs ?? 120_000),
      });
      const body = await response.json() as {
        error?: { message?: string };
        output_text?: string;
        steps?: { type?: string; content?: { type?: string; text?: string }[] }[];
      };
      if (!response.ok) return { error: body.error?.message ?? `Gemini respondió ${response.status}` };
      const text = body.output_text ?? body.steps
        ?.filter((step) => step.type === 'model_output')
        .flatMap((step) => step.content ?? [])
        .filter((item) => item.type === 'text' || item.type === 'output_text')
        .map((item) => item.text ?? '')
        .join('') ?? '';
      return text.trim() === '' ? { error: 'Gemini no respondió nada' } : { text: text.trim() };
    } catch (error) {
      const why = error instanceof Error ? error.message : 'error desconocido';
      return { error: `Gemini no pudo leer la página: ${why}` };
    }
  }
  if (selected?.descriptor.provider === 'openai') {
    const base = options.endpoint ?? process.env['OPENAI_BASE_URL'] ?? 'https://api.openai.com/v1';
    const apiBase = base.replace(/\/$/, '').replace(/\/responses$/, '');
    const localOllama = isLocalOllamaEndpoint(apiBase);
    const headers = {
      authorization: `Bearer ${options.apiKey ?? process.env['OPENAI_API_KEY'] ?? ''}`,
      'content-type': 'application/json',
    };
    const parse = async (response: Response): Promise<Record<string, unknown> | null> => {
      const raw = await response.text();
      try { return JSON.parse(raw) as Record<string, unknown>; }
      catch { return null; }
    };
    try {
      if (!localOllama) {
        const response = await fetch(`${apiBase}/responses`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: selected.descriptor.name,
            input: prompt,
            max_output_tokens: options.maxTokens ?? 200,
            store: false,
          }),
          signal: AbortSignal.timeout(options.timeoutMs ?? 120_000),
        });
        const body = await parse(response) as null | {
          error?: { message?: string }; output_text?: string;
          output?: { content?: { type?: string; text?: string }[] }[];
        };
        if (response.ok && body !== null) {
          const text = body.output_text ?? body.output
            ?.flatMap((item) => item.content ?? [])
            .filter((item) => item.type === 'output_text')
            .map((item) => item.text ?? '')
            .join('') ?? '';
          if (text.trim() !== '') return { text: text.trim() };
          // Un compatible puede aceptar Responses pero devolver sólo
          // razonamiento u otra forma. Chat Completions sigue siendo una salida
          // válida; un HTTP 200 vacío no debe cerrar el turno sin respuesta.
        } else if (response.status !== 404 && body !== null) {
          return { error: compatibleModelError(body.error?.message ?? `OpenAI respondió ${response.status}`) };
        }
      }
      const chatCompletion = async (finishWithoutThinking = false): Promise<{
        response: Response;
        body: null | { error?: { message?: string }; choices?: Array<{ message?: { content?: string } }> };
      }> => {
        const response = await fetch(`${apiBase}/chat/completions`, {
          method: 'POST', headers,
          body: JSON.stringify({
            model: selected.descriptor.name,
            messages: [{ role: 'user', content: prompt }],
            max_tokens: options.maxTokens ?? 200,
            temperature: options.temperature ?? 0,
            ...(localOllama ? { think: false } : {}),
            ...(finishWithoutThinking ? {
              reasoning_effort: 'none',
              chat_template_kwargs: { enable_thinking: false },
            } : {}),
          }),
          signal: AbortSignal.timeout(options.timeoutMs ?? 120_000),
        });
        return { response, body: await parse(response) as null | {
          error?: { message?: string };
          choices?: Array<{ message?: { content?: string } }>;
        } };
      };
      let fallback = await chatCompletion();
      if (!fallback.response.ok) {
        return { error: compatibleModelError(fallback.body?.error?.message ?? `el endpoint compatible respondió ${fallback.response.status}`) };
      }
      if (fallback.body === null) return { error: 'el endpoint compatible no devolvió JSON' };
      let text = fallback.body.choices?.[0]?.message?.content ?? '';
      if (text.trim() === '' && !localOllama) {
        // LM Studio y otros runtimes de modelos razonadores pueden gastar toda
        // la salida en razonamiento después de leer herramientas y dejar vacío
        // `message.content`. Repetimos el cierre sobre el mismo transcript, sin
        // razonamiento oculto; no volvemos a ejecutar ninguna herramienta.
        fallback = await chatCompletion(true);
        if (!fallback.response.ok) {
          return { error: compatibleModelError(fallback.body?.error?.message ??
            `el endpoint compatible respondió ${fallback.response.status} al pedir la respuesta final`) };
        }
        if (fallback.body === null) return { error: 'el endpoint compatible no devolvió JSON al pedir la respuesta final' };
        text = fallback.body.choices?.[0]?.message?.content ?? '';
      }
      return text.trim() === '' ? { error: 'el modelo compatible no respondió nada' } : { text: text.trim() };
    } catch (error) {
      const why = error instanceof Error ? error.message : 'error desconocido';
      return { error: `el endpoint compatible con OpenAI no pudo leer la página: ${why}` };
    }
  }

  const presence = await modelPresence(options.model);
  if (!presence.ready || presence.binary === null || presence.model === null) {
    return { error: 'no hay un modelo local instalado', fatal: true };
  }

  if (localModelBusy) {
    return {
      error: 'ya hay otro modelo local procesando; espera a que termine antes de iniciar otro',
      fatal: true,
    };
  }

  const [memory, weights] = await Promise.all([availableMemory(), stat(presence.model)]);
  if (memory !== null && memory < weights.size + LOCAL_MODEL_RESERVE_BYTES) {
    return {
      error: 'no hay memoria disponible suficiente para cargar este modelo sin degradar Alexei',
      fatal: true,
    };
  }

  localModelBusy = true;
  try {
    // El orden importa: con `-p` antes de `-no-cnv`, llama-cli entra igual en
    // modo conversación y devuelve su banner, el menú de comandos y el prompt
    // repetido antes de la respuesta. Las banderas van primero y el texto al
    // final, que es como funciona.
    const stdout = await runLocalModel(
      presence.binary,
      [
        '-m', presence.model,
        '-no-cnv', '-st', '--no-warmup',
        // Cuatro núcleos físicos: usar los ocho hilos dejaba SSH compitiendo con
        // la inferencia y no mejoraba proporcionalmente el tiempo de respuesta.
        '-t', '4',
        // La evaluación del dossier es el tramo dominante. Los ocho hilos
        // lógicos se usan sólo para el batch del prompt; la generación sigue
        // limitada a cuatro para no volver torpe al resto de Alexei.
        '-tb', '8',
        '-c', String(Math.max(4_096, Math.min(32_768, Math.trunc(options.contextTokens ?? 4_096)))),
        '-n', String(options.maxTokens ?? 200),
        '--temp', String(options.temperature ?? 0),
        ...(options.seed === undefined ? [] : ['--seed', String(options.seed)]),
        '-p', prompt,
      ],
      options.timeoutMs ?? LOCAL_MODEL_TIMEOUT_MS,
    );

    /*
     * Y aun así se limpia lo que el programa pone alrededor.
     *
     * Delante viene su rótulo —el logo, la versión, el menú de comandos— y el
     * prompt repetido; detrás, la línea de estadísticas. Nada de eso es del
     * modelo. Confiar en una bandera para que la salida sea sólo la respuesta es
     * confiar en algo que ya falló: `-no-cnv` no evita el rótulo en las
     * versiones nuevas, y `--log-disable` tampoco.
     *
     * Y el eco no siempre se puede buscar entero, porque llama-cli lo corta él
     * mismo por la mitad y escribe «... (truncated)» donde cortó. De ahí los
     * tres intentos, del más exacto al más tolerante: el prompt entero, la marca
     * de truncado, y la última línea del prompt. Lo que no se sepa recortar se
     * devuelve tal cual y lo rechazará quien lo lea, que es mejor que devolver
     * medio rótulo creyendo que es una respuesta.
     */
    return readLocalModelOutput(stdout, prompt);
  } catch (error) {
    const why = error instanceof Error ? error.message : 'error desconocido';
    if (/request \(\d+ tokens\) exceeds the available context size/i.test(why)) {
      return { error: `el modelo local rechazó el contexto: ${why}`, fatal: true };
    }
    return { error: `el modelo no pudo leer la página: ${why}` };
  } finally {
    localModelBusy = false;
  }
}

/**
 * El vocabulario con el que se clasifica.
 *
 * Vive aquí como valor por defecto y no como verdad: la página especial de
 * ontología lo pisa cuando existe. @invariant DefaultsLiveInTheCode.
 */
export const STARTER_TYPES = [
  'Persona',
  'Organización',
  'Lugar',
  'Idea',
  'Pregunta',
  'Afirmación',
  'Nota',
  'Proyecto',
  'Tarea',
  'Trámite',
  'Entrada diaria',
  'Bitácora',
  'Evento',
  'Publicación',
  'Borrador de publicación',
  'Fuente',
];

export interface Reading {
  types: string[];
  /** IDs de páginas que Vera ofreció y el modelo eligió. */
  existingConcepts: string[];
  /** Nombres que no corresponden a ninguno de los candidatos ofrecidos. */
  newConcepts: string[];
}

export interface StructureBlock {
  stableId: string;
  page: string;
  parent: string | null;
  position: number;
  content: string;
}

/**
 * Lee una estructura latente sin reescribir ni reordenar el contenido.
 *
 * Sólo se permiten movimientos que aumentan la profundidad: el modelo puede
 * decir que un bloque desarrolla a otro, pero nunca aplanar lo que ya estaba
 * anidado ni inventar texto. La salida sigue siendo una propuesta que la
 * persona revisa en el panel de procesamiento.
 */
export async function proposeHierarchy(
  title: string,
  blocks: StructureBlock[],
  model?: string,
): Promise<{ changes: Change[]; explanation: string } | ModelFailure> {
  const candidates = blocks
    .slice(0, 40)
    .map((block) => ({
      id: block.stableId,
      parent: block.parent,
      text: block.content.replace(/\s+/g, ' ').slice(0, 180),
    }));
  if (candidates.length < 2) return { changes: [], explanation: 'no hay suficientes bloques' };

  const answer = await ask(`Eres un editor que reconstruye la jerarquía de bloques de una memoria personal.

La página se llama «${title}». Cada renglón trae un ID estable, su padre actual y su texto:
${JSON.stringify(candidates)}

Responde SÓLO con JSON de esta forma:
{"parents":[{"block":"block:…","parent":"block:…"}],"explanation":"…"}

- Propón sólo relaciones claras: un bloque desarrolla, enumera, ejemplifica o depende del padre.
- No reescribas texto y no cambies el orden de lectura.
- No propongas parent null: esta tarea anida, nunca aplana.
- No muevas un bloque que ya tiene padre.
- No formes ciclos. Si dudas, omite el bloque.
- explanation es una frase breve en castellano.`, {
    maxTokens: 500,
    ...(model === undefined ? {} : { model }),
  });
  if ('error' in answer) return answer;
  const parsed = lastObjectIn(answer.text);
  if (parsed === null || !Array.isArray(parsed.parents)) {
    return { error: 'el modelo no respondió con una propuesta de estructura legible' };
  }
  return hierarchyFrom(parsed, blocks);
}

/** Ata la propuesta probabilística al árbol y a identidades que sí existen. */
export function hierarchyFrom(
  parsed: { parents?: unknown; explanation?: unknown },
  blocks: StructureBlock[],
): { changes: Change[]; explanation: string } {
  const byId = new Map(blocks.map((block) => [block.stableId, block]));
  const order = new Map(blocks.map((block, at) => [block.stableId, at]));
  const parentOf = new Map(blocks.map((block) => [block.stableId, block.parent]));
  const proposed = new Map<string, string>();
  for (const raw of Array.isArray(parsed.parents) ? parsed.parents : []) {
    if (typeof raw !== 'object' || raw === null) continue;
    const block = (raw as { block?: unknown }).block;
    const parent = (raw as { parent?: unknown }).parent;
    if (typeof block !== 'string' || typeof parent !== 'string') continue;
    if (block === parent || !byId.has(block) || !byId.has(parent)) continue;
    // Un padre se lee antes que lo que desarrolla. Aceptar el caso inverso
    // cambiaría el orden de lectura aunque la salida sólo dijera «parent».
    if ((order.get(parent) ?? Number.MAX_SAFE_INTEGER) >= (order.get(block) ?? -1)) continue;
    // Estructurar aumenta información: nunca aplana ni cambia una relación que
    // alguien ya declaró manualmente.
    if (parentOf.get(block) !== null) continue;
    proposed.set(block, parent);
  }

  const finalParent = new Map(parentOf);
  for (const [block, parent] of proposed) finalParent.set(block, parent);
  const cyclic = (start: string): boolean => {
    const seen = new Set<string>();
    let at: string | null = start;
    while (at !== null) {
      if (seen.has(at)) return true;
      seen.add(at);
      at = finalParent.get(at) ?? null;
    }
    return false;
  };
  const inCycles = new Set([...proposed.keys()].filter(cyclic));
  for (const block of inCycles) proposed.delete(block);

  const positions = new Map<string, number>();
  const changes: Change[] = [];
  for (const block of blocks) {
    const parent = proposed.get(block.stableId);
    if (parent === undefined) continue;
    const position = positions.get(parent) ?? (blocks.filter((one) => one.parent === parent).length);
    positions.set(parent, position + 1);
    changes.push({ kind: 'move_block', block: block.stableId, page: blockPage(blocks), parent, position });
  }
  return {
    changes,
    explanation:
      typeof parsed.explanation === 'string' && parsed.explanation.trim() !== ''
        ? parsed.explanation.trim()
        : `${changes.length} relaciones jerárquicas propuestas`,
  };
}

function blockPage(blocks: StructureBlock[]): string {
  return blocks[0]?.page ?? '';
}

/**
 * Cuánto texto se le da al modelo de una vez.
 *
 * Es el límite del modelo y no el de la página: con `-c 4096` de contexto, tres
 * mil caracteres y el prompt caben, y el doble no. Lo que no cabe de una vez se
 * lee en varias —ver `readingPasses` en structure.ts—, que es lo que separa un
 * límite de contexto de un recorte.
 */
export const READABLE_CHARS = 3000;

/**
 * Cuántas veces como mucho se le pregunta al modelo por una misma página.
 *
 * Cada pase es un proceso de llama.cpp que tarda segundos en esta máquina, así
 * que una transcripción de dos horas leída entera dejaría a alguien mirando la
 * pantalla un cuarto de hora. Se leen ocho —unos veinticuatro mil caracteres, ya
 * ocho veces más que antes— y lo que quede fuera se dice.
 */
export const MOST_PASSES = 8;

/**
 * Presupuesto conservador para una ventana de 4.096 tokens.
 *
 * Los caracteres no son tokens, pero en castellano 8.500 deja holgura para la
 * respuesta, el template interno de Qwen y palabras que se parten en varias
 * piezas. Antes se presupuestaba sólo el texto de la página: ontología y 24
 * candidatos podían empujar el prompt completo fuera de la ventana.
 */
export const READING_PROMPT_CHARS = 8_500;

/** Arma el prompt completo y hace caber contexto, evidencia y texto juntos. */
export function readingPrompt(
  title: string,
  text: string,
  vocabulary: readonly string[],
  context: OntologyContext,
): string {
  let extract = text.replace(/\s+/g, ' ').slice(0, READABLE_CHARS);
  let candidates = [...context.candidates];
  const compose = (): string => `Eres un bibliotecario que clasifica páginas de una memoria personal.

${describeOntology(context)}

Vocabulario de tipos permitido: ${vocabulary.join(', ')}.

CONCEPTOS EXISTENTES RECUPERADOS POR VERA:
${describeCandidates(candidates)}

Responde SÓLO con JSON, sin explicar nada, con esta forma exacta:
{"types": ["…"], "existingConcepts": ["page:…"], "newConcepts": ["…"]}

- "types": normalmente un tipo. Devuelve dos sólo si la PÁGINA misma es
  intrínsecamente ambas cosas, no porque su texto mencione personas, lugares o eventos.
- "existingConcepts": IDs copiados EXACTAMENTE de la lista recuperada. Elige sólo
  conceptos de los que la página trata realmente; una mera mención no basta.
- "newConcepts": temas necesarios que no equivalen a ningún candidato recuperado.
  Son asuntos durables que ayudarían a recuperar otras páginas relacionadas, no
  tipos, fechas, cantidades, audiencias, cargos ni nombres propios incidentales.
  En minúsculas.
- Entre existentes y nuevos devuelve como máximo cinco. Si dudas, devuelve menos.

Página: «${title}»
Texto: ${extract}`;

  // Primero se quita el candidato menos pertinente: `relevantConcepts` ya los
  // entregó ordenados. El texto del pase se recorta sólo si la ontología y los
  // candidatos verdaderamente pertinentes todavía no caben.
  while (candidates.length > 0 && compose().length > READING_PROMPT_CHARS) candidates.pop();
  const overflow = compose().length - READING_PROMPT_CHARS;
  if (overflow > 0) extract = extract.slice(0, Math.max(0, extract.length - overflow));
  return compose();
}

/**
 * Lee una página y propone qué es y de qué trata.
 *
 * Dos preguntas y no una, porque son dos: qué clase de cosa es algo y sobre qué
 * habla se responden por separado o no se responden bien. @guarantee
 * TypeAndTopicAreNeverTheSameQuestion.
 *
 * Lee de una vez lo que le quepa de una vez: quien llama le entrega un pase, no
 * la página entera. Leerla entera es repartirla antes y juntar después —ver
 * `readingPasses` y `mergeReadings`—, porque darle diez mil palabras a un modelo
 * de 3B no es leer más, es leer peor.
 */
export async function readPage(
  title: string,
  text: string,
  vocabulary: string[] = STARTER_TYPES,
  context: OntologyContext = { objects: [], properties: [], candidates: [] },
  model?: string,
): Promise<Reading | ModelFailure> {
  const answer = await ask(
    readingPrompt(title, text, vocabulary, context),
    { maxTokens: 300, ...(model === undefined ? {} : { model }) },
  );

  if ('error' in answer) return answer;

  const parsed = lastObjectIn(answer.text);
  if (parsed === null) return { error: 'el modelo no respondió en el formato pedido' };

  return readingFrom(parsed, vocabulary, context);
}

const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((one): one is string => typeof one === 'string' && one.trim() !== '')
    : [];

/**
 * Ata la salida probabilística a identidades verificables.
 *
 * Qwen 3B a veces comprende un candidato y, aun así, copia su título en
 * `newConcepts` en vez de su ID. Una coincidencia exacta normalizada no es una
 * inferencia: es la misma identidad escrita de otra forma, y Vera puede
 * reconciliarla sin pedirle otra llamada al modelo. No se hace fuzzy matching;
 * dos conceptos parecidos siguen siendo dos hasta que una persona los una.
 */
export function readingFrom(
  parsed: {
    types?: unknown;
    concepts?: unknown;
    existingConcepts?: unknown;
    newConcepts?: unknown;
  },
  vocabulary: readonly string[],
  context: OntologyContext,
): Reading {
  const byId = new Map(context.candidates.map((candidate) => [candidate.id, candidate]));
  const byTitle = new Map(context.candidates.map((candidate) => [titleKey(candidate.title), candidate]));
  const existing: string[] = [];
  const fresh: string[] = [];
  const hold = (id: string): void => {
    if (!existing.includes(id)) existing.push(id);
  };

  for (const said of strings(parsed.existingConcepts)) {
    const candidate = byId.get(said.trim()) ?? byTitle.get(titleKey(said));
    if (candidate !== undefined) hold(candidate.id);
  }
  for (const said of strings(parsed.newConcepts ?? parsed.concepts)) {
    const candidate = byTitle.get(titleKey(said));
    if (candidate !== undefined) hold(candidate.id);
    else if (!fresh.some((one) => titleKey(one) === titleKey(said))) fresh.push(said.trim());
  }

  const types = strings(parsed.types)
    .flatMap((said) => {
      const canonical = vocabulary.find((word) => titleKey(word) === titleKey(said));
      return canonical === undefined ? [] : [canonical];
    })
    .filter((type, index, all) => all.indexOf(type) === index)
    .slice(0, 2);
  const concepts = [
    ...existing.map((id) => ({ existing: id })),
    ...fresh.map((name) => ({ fresh: name })),
  ].slice(0, 5);
  return {
    types,
    existingConcepts: concepts.flatMap((one) => 'existing' in one ? [one.existing] : []),
    newConcepts: concepts.flatMap((one) => 'fresh' in one ? [one.fresh] : []),
  };
}

/**
 * Junta lo que dijo cada pase en una sola lectura de la página.
 *
 * Se cuenta: lo que varias partes de una página dicen que es, es más
 * probablemente lo que la página es, y lo que dijo una sola parte suele ser de
 * esa parte y no del documento. A igualdad de menciones manda el orden de
 * aparición, porque una página empieza diciendo de qué va.
 *
 * No se inventa nada que ningún pase dijera, y los topes son los mismos que los
 * de una lectura sola —dos tipos, cinco conceptos—: leer la página entera da una
 * lectura mejor, no una lista más larga.
 */
export function mergeReadings(readings: Reading[]): Reading {
  const vote = (lists: string[][], most: number): string[] => {
    const seen = new Map<string, { label: string; count: number; first: number }>();
    let at = 0;
    for (const list of lists) {
      for (const word of list) {
        at += 1;
        const key = word.trim().toLowerCase();
        if (key === '') continue;
        const already = seen.get(key);
        if (already === undefined) seen.set(key, { label: word.trim(), count: 1, first: at });
        else already.count += 1;
      }
    }
    return [...seen.values()]
      .sort((a, b) => b.count - a.count || a.first - b.first)
      .slice(0, most)
      .map((one) => one.label);
  };

  const concepts = vote(
    readings.map((reading) => [
      ...reading.existingConcepts.map((id) => `existing:${id.trim()}`),
      ...reading.newConcepts.map((name) => `new:${name.trim()}`),
    ]),
    5,
  );
  return {
    types: vote(
      readings.map((reading) => reading.types),
      2,
    ),
    existingConcepts: concepts
      .filter((concept) => concept.startsWith('existing:'))
      .map((concept) => concept.slice('existing:'.length)),
    newConcepts: concepts
      .filter((concept) => concept.startsWith('new:'))
      .map((concept) => concept.slice('new:'.length)),
  };
}

/**
 * El último objeto JSON que hay en un texto.
 *
 * El modelo suele envolver su respuesta en explicaciones o en vallas de código
 * aunque se le pida que no, así que se busca el objeto en vez de exigir
 * obediencia. Del final hacia atrás y contando llaves, no con una expresión
 * codiciosa: el propio prompt lleva un `{…}` de ejemplo, y `\{[\s\S]*\}` abarcaba
 * desde esa llave hasta la última del texto y no parseaba nunca.
 */
export function lastObjectIn(text: string): {
  types?: unknown;
  concepts?: unknown;
  existingConcepts?: unknown;
  newConcepts?: unknown;
  parents?: unknown;
  explanation?: unknown;
} | null {
  let start = text.lastIndexOf('{');
  while (start !== -1) {
    let depth = 0;
    for (let at = start; at < text.length; at += 1) {
      const character = text[at];
      if (character === '{') depth += 1;
      else if (character === '}') {
        depth -= 1;
        if (depth === 0) {
          try {
            const parsed = JSON.parse(text.slice(start, at + 1)) as Record<string, unknown>;
            // Un objeto cualquiera no sirve: tiene que ser el que se pidió.
            if (
              'types' in parsed ||
              'concepts' in parsed ||
              'existingConcepts' in parsed ||
              'newConcepts' in parsed ||
              'parents' in parsed
            ) return parsed;
          } catch {
            // No era JSON válido; se sigue buscando hacia atrás.
          }
          break;
        }
      }
    }
    // `lastIndexOf` con un índice negativo busca desde 0, así que en la primera
    // llave del texto devolvería 0 para siempre. Se corta aquí.
    if (start === 0) break;
    start = text.lastIndexOf('{', start - 1);
  }
  return null;
}
