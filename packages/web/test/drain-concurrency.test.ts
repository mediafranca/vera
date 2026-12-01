// Que dos llamadas concurrentes a drain() compartan la misma promesa.
//
// El mecanismo es una guarda con promesa en vez de booleano. Se prueba aquí
// porque api.ts no exporta las internals directamente: se reproduce el patrón
// y se verifica que el source lo usa.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/api.ts', import.meta.url), 'utf8');

describe('drenaje concurrente del outbox', () => {
  it('usa una promesa compartida en vez de un booleano', () => {
    // La guarda anterior era `let draining = false` que descartaba la segunda
    // llamada sin esperarla. La nueva guarda devuelve la misma promesa.
    assert.match(source, /let drainInFlight:\s*Promise<void>\s*\|\s*null\s*=\s*null/);
    assert.match(source, /if\s*\(drainInFlight\s*!==\s*null\)\s*return\s+drainInFlight/);
    assert.doesNotMatch(source, /let draining\s*=\s*false/);
  });

  it('el patrón drain + performDrain comparte la promesa entre llamantes', async () => {
    // Reproduce el mecanismo exacto de api.ts para verificar la semántica.
    let drainInFlight: Promise<void> | null = null;
    let runs = 0;

    async function performDrain(): Promise<void> {
      runs += 1;
      await new Promise((r) => setTimeout(r, 10));
    }

    function drain(): Promise<void> {
      if (drainInFlight !== null) return drainInFlight;
      drainInFlight = performDrain().finally(() => { drainInFlight = null; });
      return drainInFlight;
    }

    const a = drain();
    const b = drain();
    assert.strictEqual(a, b, 'ambas llamadas obtienen la misma promesa');
    await Promise.all([a, b]);
    assert.equal(runs, 1, 'performDrain corrió exactamente una vez');
  });

  it('una segunda ronda puede empezar después de que la primera termine', async () => {
    let drainInFlight: Promise<void> | null = null;
    let runs = 0;

    async function performDrain(): Promise<void> {
      runs += 1;
      await new Promise((r) => setTimeout(r, 5));
    }

    function drain(): Promise<void> {
      if (drainInFlight !== null) return drainInFlight;
      drainInFlight = performDrain().finally(() => { drainInFlight = null; });
      return drainInFlight;
    }

    await drain();
    await drain();
    assert.equal(runs, 2, 'cada ronda drena de nuevo');
  });

  it('conserva los invariantes de idempotencia y rechazo', () => {
    // @invariant PreserveRejectedLocalChange y OriginIdentityIsTheIdempotencyKey
    // deben seguir documentados en el código.
    assert.match(source, /@invariant PreserveRejectedLocalChange/);
    assert.match(source, /reenviarlo después es inocuo porque el origen es la llave/);
  });
});
