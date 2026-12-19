import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { openStore } from '@vera/store';
import {
  parseDuckDuckGoResults,
  retrieveExternalSource,
} from '../src/external-research.ts';
import { initializeStarterMemory } from '../src/starter-memory.ts';

describe('investigación externa gobernada', () => {
  it('normaliza resultados DuckDuckGo sin creer el HTML de la fuente', () => {
    const html = `
      <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Funo"><b>Uno</b> &amp; dos</a>
      <a class="result__snippet">Descripción <b>coincidente</b>.</a>
      <a class="result__a" href="javascript:alert(1)">Inyectado</a>
      <a class="result__snippet">No debe entrar.</a>`;
    assert.deepEqual(parseDuckDuckGoResults(html, 5), [{
      title: 'Uno & dos',
      url: 'https://example.com/uno',
      snippet: 'Descripción coincidente.',
      siteName: 'example.com',
    }]);
  });

  it('bloquea destinos internos y deja un recibo recuperable', async () => {
    const databasePath = join(mkdtempSync(join(tmpdir(), 'vera-external-research-')), 'vera.sqlite');
    initializeStarterMemory({
      databasePath,
      owner: { id: 'participant:owner', name: 'Dueña' },
      ownerLibrarianName: 'Lucienne',
    });
    const store = openStore({ path: databasePath, graphName: 'mind' });
    const graph = (store.db.prepare('SELECT id FROM graphs LIMIT 1').get() as { id: string }).id;
    const librarian = (store.db.prepare(`SELECT agent_id FROM owner_librarians WHERE status='active'`).get() as {
      agent_id: string;
    }).agent_id;
    store.db.prepare(`INSERT INTO agent_conversations
      (id,graph_id,human_id,agent_id,title,scope_kind,status,created_at)
      VALUES ('conversation:test',?,?,?,'Prueba','library','active',?)`)
      .run(graph, 'participant:owner', librarian, Date.now());
    store.db.prepare(`INSERT INTO agent_requests
      (id,conversation_id,graph_id,asked_by,modality,text,context_snapshot,status,dispatch_status,created_at)
      VALUES ('request:test','conversation:test',?,'participant:owner','page','lee la fuente','{}','working','delivered',?)`)
      .run(graph, Date.now());

    const outcome = await retrieveExternalSource(store, {
      request: 'request:test',
      librarian: librarian as `participant:${string}`,
      requestedBy: 'participant:owner',
      purpose: 'comprobar la política de red',
    }, 'http://127.0.0.1:4173/health');
    assert.equal(outcome.status, 'blocked');
    assert.match(outcome.diagnostic ?? '', /privada|local|bloque/i);
    assert.deepEqual({ ...(store.db.prepare(`SELECT status,requested_url,final_url
      FROM external_retrievals`).get() as Record<string, unknown>) }, {
      status: 'blocked', requested_url: 'http://127.0.0.1:4173/health', final_url: null,
    });
    assert.equal((store.db.prepare('SELECT status FROM external_research_assignments').get() as {
      status: string;
    }).status, 'open');
    store.close();
  });
});
