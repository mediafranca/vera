import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PageOpeningGate, pendingPageCreation } from '../src/pages.ts';
import type { Pending } from '../src/outbox.ts';

const creation = (
  title: string,
  status: Pending['status'] = 'local',
  stableId: string | null = 'page:new',
): Pending => ({
  originId: `origin:${title}`,
  channel: 'typed_text',
  at: 1,
  status,
  change: {
    kind: 'create_page', title, visibility: 'private',
    ...(stableId === null ? {} : { stableId }),
  },
});

describe('abrir una página nombrada que todavía es local', () => {
  it('reconoce la creación pendiente sin volver a crearla', () => {
    assert.deepEqual(
      pendingPageCreation([creation('  James Smith  ')], 'james smith'),
      { id: 'page:new', title: 'James Smith' },
    );
    assert.equal(pendingPageCreation([creation('James Smith', 'rejected')], 'James Smith'), null);
    assert.equal(pendingPageCreation([creation('James Smith', 'local', null)], 'James Smith'), null);
  });

  it('dos aperturas simultáneas comparten un solo gesto', async () => {
    const gate = new PageOpeningGate();
    let release: (() => void) | undefined;
    let calls = 0;
    const action = (): Promise<void> => {
      calls += 1;
      return new Promise<void>((resolve) => { release = resolve; });
    };

    const first = gate.run('James Smith', action);
    const second = gate.run(' james smith ', action);
    await Promise.resolve();
    assert.equal(calls, 1);
    assert.equal(first, second);
    release?.();
    await first;

    await gate.run('James Smith', async () => { calls += 1; });
    assert.equal(calls, 2, 'al terminar, una visita posterior vuelve a navegar');
  });
});
