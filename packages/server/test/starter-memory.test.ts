import { mkdtempSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { readObjectDeclarations, readPropertyDeclarations, readRelationDeclarations } from '@vera/core';
import { loadGraph, openStore, recordOperation, saveParticipant } from '@vera/store';
import {
  DISTRIBUTION_PARTICIPANT,
  initializeStarterMemory,
  STARTER_CHANGES,
  STARTER_MEMORY_VERSION,
} from '../src/starter-memory.ts';
import {
  STARTER_OBJECT_DEFINITIONS,
  STARTER_PROPERTY_DEFINITIONS,
  STARTER_RELATION_DEFINITIONS,
} from '../src/starter-governance.ts';
import {
  CANONICAL_DISTRIBUTION_PAGES,
  CANONICAL_DISTRIBUTION_SHA256,
} from '../src/canonical-distribution.ts';

describe('memoria inicial distribuida', () => {
  it('conserva íntegro el snapshot generado desde las páginas canónicas', () => {
    assert.equal(
      createHash('sha256').update(JSON.stringify(CANONICAL_DISTRIBUTION_PAGES)).digest('hex'),
      CANONICAL_DISTRIBUTION_SHA256,
    );
  });

  it('crea una memoria útil, atribuida e idempotente', () => {
    const databasePath = join(mkdtempSync(join(tmpdir(), 'vera-starter-')), 'vera.sqlite');
    const owner = { id: 'participant:nueva', name: 'Persona Nueva' };

    const first = initializeStarterMemory({
      databasePath,
      owner,
      libraryName: 'Biblioteca de prueba',
      ownerLibrarianName: 'Aurelia',
      installation: {
        inference: 'configured',
        voice: 'failed',
        inferenceEndpoint: 'https://models.example/v1',
        inferenceModel: 'test-model',
        installedAt: new Date(2026, 10, 5, 12, 0, 0).getTime(),
      },
    });
    assert.equal(first.version, STARTER_MEMORY_VERSION);
    assert.ok(first.applied > STARTER_CHANGES.length,
      'la distribución incluye las páginas canónicas completas además de la semilla mínima');
    assert.equal(first.duplicates, 0);
    assert.equal(first.pages, 21);
    assert.ok(first.blocks > 590);

    const store = openStore({ path: databasePath, graphName: 'mind' });
    const graph = loadGraph(store, 'mind');
    assert.equal(graph.owner, owner.id);
    const instance = store.db.prepare('SELECT owner_id,library_name,profile FROM instances').get() as any;
    assert.deepEqual({ ...instance }, {
      owner_id: owner.id,
      library_name: 'Biblioteca de prueba',
      profile: 'personal',
    });
    const librarian = store.db.prepare(`SELECT l.owner_id,l.agent_id,p.name,h.version
      FROM owner_librarians l
      JOIN participants p ON p.id=l.agent_id
      JOIN librarian_harnesses h ON h.librarian_id=l.id
      WHERE l.status='active' AND h.status='active'`).get() as any;
    assert.equal(librarian.owner_id, owner.id);
    assert.equal(librarian.name, 'Aurelia');
    assert.equal(librarian.version, 'vera-librarian-harness:5');
    const runtime = store.db.prepare(`SELECT enabled,model_id,endpoint,secret_reference
      FROM librarian_runtime_configs`).get() as any;
    assert.deepEqual({ ...runtime }, {
      enabled: 1,
      model_id: 'openai:test-model',
      endpoint: 'https://models.example/v1',
      secret_reference: 'VERA_LIBRARIAN_API_KEY',
    });
    assert.equal(Number((store.db.prepare("SELECT COUNT(*) AS n FROM agent_manifests WHERE status='active'")
      .get() as any).n), 1);
    assert.deepEqual(
      { ...(store.db.prepare("SELECT human_id,status FROM agent_principals WHERE agent_id=?")
        .get(librarian.agent_id) as any) },
      { human_id: owner.id, status: 'active' },
    );
    assert.equal(Number((store.db.prepare('SELECT COUNT(*) AS n FROM shared_spaces').get() as any).n), 0);
    assert.deepEqual(
      graph.pages().map((one) => one.title).sort(),
      [
        'Agente de biblioteca',
        'Agente de biblioteca — Escritura nativa en Vera',
        'Formateo de página',
        '2026-11-05',
        'Vera',
        'VERA — Acceder desde tus otros dispositivos',
        'VERA — Argumentos',
        'VERA — Conectar una inteligencia artificial',
        'VERA — Manual',
        'VERA — Página de ejemplo',
        'VERA — Primeros pasos',
        'VERA — Principios',
        'VERA — Queries',
        'VERA — Teclado y atajos',
        'VERA: Conexiones',
        'VERA: Diagnóstico',
        'VERA: Gobierno',
        'VERA: Incrustaciones',
        'VERA: Objetos',
        'VERA: Propiedades',
        'VERA: Relaciones',
      ].sort(),
    );
    const installation = graph.pageTitled('2026-11-05');
    assert.ok(installation);
    assert.ok(graph.propertiesOf(installation.id).some((property) =>
      property.key === 'tipo' && property.value === 'bitácora'
    ));
    const installationText = graph.blocksOf(installation.id).map((block) => block.content).join('\n');
    assert.match(installationText, /Biblioteca de prueba/);
    assert.match(installationText, /Inferencia: quedó configurada/);
    assert.match(installationText, /Voz local: se intentó preparar y falló/);
    assert.match(installationText, /Ninguna clave se escribió en el corpus/);
    const installationOperations = graph.operations().filter((operation) =>
      operation.originId.startsWith('starter-memory:installation:')
    );
    assert.equal(installationOperations.length, 6);
    assert.ok(installationOperations.every((operation) =>
      operation.submission.submittedBy === DISTRIBUTION_PARTICIPANT &&
      operation.submission.channel === 'agent_generation'
    ));
    const writing = graph.pageTitled('Agente de biblioteca — Escritura nativa en Vera');
    assert.ok(writing);
    assert.match(graph.blocksOf(writing.id).map((block) => block.content).join('\n'), /jerarquía se expresa mediante padre y orden/);
    const constitutive = store.db.prepare(`SELECT role FROM agent_constitution_pages
      WHERE agent_id=? AND page_id=? AND status='active'`).get(librarian.agent_id, writing.id) as any;
    assert.equal(constitutive.role, 'practice');
    for (const snapshot of CANONICAL_DISTRIBUTION_PAGES) {
      const canonical = graph.pageTitled(snapshot.title);
      assert.ok(canonical, `falta la página canónica ${snapshot.title}`);
      assert.equal(graph.blocksOf(canonical.id).length, snapshot.blocks.length,
        `${snapshot.title} debe llegar completa, no como resumen del instalador`);
      assert.ok(graph.propertiesOf(canonical.id).some((property) =>
        property.key === 'distribución' && property.value === 'canónica'),
      `${snapshot.title} debe quedar marcada como página canónica de la distribución`);
    }
    const manual = graph.pageTitled('VERA — Manual');
    assert.ok(manual);
    assert.ok(graph.blocksOf(manual.id).length >= 200, 'el manual distribuido conserva su desarrollo completo');
    const embeddings = graph.pageTitled('VERA: Incrustaciones');
    assert.ok(embeddings);
    const embedHosts = graph.blocksOf(embeddings.id).flatMap((block) =>
      graph.propertiesOf(block.stableId)
        .filter((property) => property.key === 'servidor')
        .map((property) => property.value));
    assert.ok(embedHosts.includes('youtube-nocookie.com'));
    assert.ok(embedHosts.includes('player.vimeo.com'));
    assert.ok(embedHosts.includes('www.tiktok.com'));
    assert.ok(embedHosts.includes('www.instagram.com'));
    assert.ok(!embedHosts.includes('herbertspencer.net'),
      'una instalación nueva no hereda autorizaciones personales de la biblioteca fuente');
    const connections = graph.pages().find((page) => page.title === 'VERA: Conexiones');
    assert.ok(connections);
    assert.ok(graph.propertiesOf(connections.id).some((property) =>
      property.key === 'special-kind' && property.value === 'connections'
    ));
    assert.ok(graph.blocksOf(connections.id).some((block) =>
      /^## Conexiones/.test(block.content)
    ));
    const governance = graph.pages().find((page) => page.title === 'VERA: Gobierno');
    assert.ok(governance);
    assert.ok(graph.propertiesOf(governance.id).some((property) =>
      property.key === 'special-kind' && property.value === 'governance'
    ));
    const declared = (title: string) => {
      const page = graph.pages().find((candidate) => candidate.title === title);
      assert.ok(page);
      return graph.blocksOf(page.id).map((block) => ({
        block: block.stableId,
        content: block.content,
        properties: graph.propertiesOf(block.stableId),
      })).filter((block) => block.properties.length > 0);
    };
    assert.equal(readPropertyDeclarations(declared('VERA: Propiedades')).length, STARTER_PROPERTY_DEFINITIONS.length);
    assert.equal(
      readPropertyDeclarations(declared('VERA: Propiedades'))
        .find((property) => property.name === 'identidad participante')?.field,
      'participante',
    );
    assert.deepEqual(
      readPropertyDeclarations(declared('VERA: Propiedades')).find((one) => one.name === 'autor')?.range,
      ['Persona'],
    );
    const properties = readPropertyDeclarations(declared('VERA: Propiedades'));
    assert.equal(properties.find((one) => one.name === 'resumen')?.input, 'textarea');
    const objects = readObjectDeclarations(declared('VERA: Objetos'));
    assert.ok(properties.every((property) => property.labels.es !== undefined));
    assert.ok(properties.every((property) => property.labels.en !== undefined));
    assert.deepEqual(properties.find((one) => one.name === 'es lo mismo que')?.labels, {
      es: 'es lo mismo que',
      en: 'same as',
    });
    assert.deepEqual(properties.find((one) => one.name === 'tema')?.range, []);
    const language = properties.find((one) => one.name === 'idioma');
    assert.equal(language?.field, 'una de');
    assert.equal(language?.input, 'selector');
    assert.equal(language?.many, true);
    assert.deepEqual(language?.values, ['es', 'en', 'es-CL', 'es-419', 'en-NZ']);
    assert.equal(objects.length, STARTER_OBJECT_DEFINITIONS.length);
    assert.equal(objects.some((one) => one.name === 'Hoja de estilo'), false,
      'la configuración editable no pertenece a la ontología bibliotecaria');
    assert.equal(readRelationDeclarations(declared('VERA: Relaciones')).length, STARTER_RELATION_DEFINITIONS.length);
    assert.equal(
      readObjectDeclarations(declared('VERA: Objetos')).find((one) => one.name === 'Bitácora')?.role,
      'day',
    );
    assert.equal(
      readRelationDeclarations(declared('VERA: Relaciones')).find((one) => one.name === 'forma parte de')?.role,
      'membership',
    );
    const authored = graph.operations().filter((operation) =>
      operation.originId.startsWith('starter-memory:v')
    );
    assert.ok(authored.length > STARTER_CHANGES.length,
      'las páginas canónicas conservan operaciones de distribución propias');
    assert.ok(authored.every((operation) => operation.submission.submittedBy === DISTRIBUTION_PARTICIPANT));
    assert.ok(authored.every((operation) => operation.submission.channel === 'agent_generation'));
    const personality = graph.pageTitled('Agente de biblioteca');
    assert.ok(personality);
    assert.ok(graph.blocksOf(personality.id).some((block) =>
      /Servicio primero y mayéutica del agente de biblioteca/.test(block.content) &&
      /oferta formativa, no una condición de acceso/.test(block.content)
    ));
    const personalityOperations = graph.operations().filter((operation) =>
      operation.originId.startsWith('starter-memory:librarian-personality:')
    );
    assert.equal(personalityOperations.length, 5);
    assert.ok(personalityOperations.every((operation) =>
      operation.submission.submittedBy === DISTRIBUTION_PARTICIPANT &&
      operation.submission.channel === 'agent_generation'
    ));
    store.close();

    const second = initializeStarterMemory({ databasePath, owner });
    assert.equal(second.applied, 0);
    assert.equal(second.duplicates, STARTER_CHANGES.length);
    assert.equal(second.pages, first.pages);
    assert.equal(second.blocks, first.blocks);

    const reopenedByDesktop = initializeStarterMemory({ databasePath });
    assert.equal(reopenedByDesktop.applied, 0);
    assert.equal(reopenedByDesktop.duplicates, STARTER_CHANGES.length);
    assert.equal(reopenedByDesktop.pages, first.pages);
  });

  it('no inventa una persona propietaria al abrir una base nueva', () => {
    const databasePath = join(mkdtempSync(join(tmpdir(), 'vera-starter-ownerless-')), 'vera.sqlite');
    assert.throws(() => initializeStarterMemory({ databasePath }), /necesita una persona propietaria/);
  });

  it('no cambia la persona propietaria de una memoria existente', () => {
    const databasePath = join(mkdtempSync(join(tmpdir(), 'vera-starter-owner-')), 'vera.sqlite');
    initializeStarterMemory({
      databasePath,
      owner: { id: 'participant:primera', name: 'Primera' },
    });
    assert.throws(
      () => initializeStarterMemory({
        databasePath,
        owner: { id: 'participant:segunda', name: 'Segunda' },
      }),
      /ya pertenece a participant:primera/,
    );
  });

  it('conserva un manual intervenido por su dueña al actualizar la distribución', () => {
    const databasePath = join(mkdtempSync(join(tmpdir(), 'vera-starter-manual-edit-')), 'vera.sqlite');
    const owner = { id: 'participant:editora', name: 'Editora' };
    initializeStarterMemory({ databasePath, owner });
    const store = openStore({ path: databasePath, graphName: 'mind' });
    const graph = loadGraph(store, 'mind');
    const manual = graph.pageTitled('VERA — Manual');
    assert.ok(manual);
    const firstBlock = graph.blocksOf(manual.id).find((block) => block.parent === null);
    assert.ok(firstBlock);
    const edited = graph.submitOperation({
      originId: 'human:manual-edit', participant: owner.id, channel: 'typed_text',
      change: { kind: 'edit_block', block: firstBlock.stableId, content: '# Mi manual de Vera' },
    });
    assert.equal(edited.status, 'applied');
    if (edited.status === 'applied') recordOperation(store, graph, edited.operation);
    store.close();

    initializeStarterMemory({ databasePath });
    const reopened = openStore({ path: databasePath, graphName: 'mind' });
    const upgraded = loadGraph(reopened, 'mind');
    const preserved = upgraded.pageTitled('VERA — Manual');
    assert.ok(preserved);
    assert.ok(upgraded.blocksOf(preserved.id).some((block) => block.content === '# Mi manual de Vera'));
    assert.ok(upgraded.propertiesOf(preserved.id).some((property) =>
      property.key === 'distribución' && property.value === 'canónica'),
    'la procedencia canónica se marca sin reemplazar el contenido intervenido');
    reopened.close();
  });

  it('actualiza una biblioteca histórica sin volver a sembrar su portada', () => {
    const databasePath = join(mkdtempSync(join(tmpdir(), 'vera-starter-historic-')), 'vera.sqlite');
    const owner = { id: 'participant:histórica', name: 'Persona Histórica', kind: 'human' as const };
    const store = openStore({ path: databasePath, graphName: 'mind' });
    const graph = loadGraph(store, 'mind');
    saveParticipant(store, owner);
    graph.addParticipant(owner);
    graph.admit(owner.id);
    const historicHome = graph.submitOperation({
      originId: 'import:historic-home',
      participant: owner.id,
      channel: 'import',
      change: {
        kind: 'create_page',
        stableId: 'page:historic-home',
        title: 'Vera',
        visibility: 'private',
      },
    });
    assert.equal(historicHome.status, 'applied');
    if (historicHome.status === 'applied') recordOperation(store, graph, historicHome.operation);
    const historicProperties = graph.submitOperation({
      originId: 'import:historic-properties',
      participant: owner.id,
      channel: 'import',
      change: {
        kind: 'create_page',
        stableId: 'page:historic-properties',
        title: 'VERA: Propiedades',
        visibility: 'private',
      },
    });
    assert.equal(historicProperties.status, 'applied');
    if (historicProperties.status === 'applied') recordOperation(store, graph, historicProperties.operation);
    const historicAuthor = graph.submitOperation({
      originId: 'import:historic-author-property', participant: owner.id, channel: 'import',
      change: {
        kind: 'create_block', stableId: 'block:historic-author-property',
        page: 'page:historic-properties', parent: null, position: 0, content: 'autor',
      },
    });
    assert.equal(historicAuthor.status, 'applied');
    if (historicAuthor.status === 'applied') recordOperation(store, graph, historicAuthor.operation);
    const historicAuthorLabel = graph.submitOperation({
      originId: 'import:historic-author-label', participant: owner.id, channel: 'import',
      change: {
        kind: 'set_property', block: 'block:historic-author-property',
        propertyKey: 'label en', propertyValue: 'writer',
      },
    });
    assert.equal(historicAuthorLabel.status, 'applied');
    if (historicAuthorLabel.status === 'applied') recordOperation(store, graph, historicAuthorLabel.operation);
    store.close();

    const report = initializeStarterMemory({ databasePath, owner });
    assert.ok(report.applied > 0);
    const reopened = openStore({ path: databasePath, graphName: 'mind' });
    const upgraded = loadGraph(reopened, 'mind');
    assert.equal(upgraded.pageTitled('Vera')?.id, 'page:historic-home');
    assert.equal(upgraded.pageTitled('VERA: Propiedades')?.id, 'page:historic-properties');
    const historicPropertyPage = upgraded.pageTitled('VERA: Propiedades');
    assert.ok(historicPropertyPage);
    const historicDeclarations = readPropertyDeclarations(upgraded.blocksOf(historicPropertyPage.id).map((block) => ({
      block: block.stableId,
      content: block.content,
      properties: upgraded.propertiesOf(block.stableId),
    })).filter((block) => block.properties.length > 0));
    assert.equal(historicDeclarations.find((one) => one.name === 'por borrar')?.role, 'discard_request');
    assert.equal(historicDeclarations.find((one) => one.name === 'es lo mismo que')?.field, 'enlace');
    assert.equal(historicDeclarations.find((one) => one.name === 'es lo mismo que')?.role, 'same_as_page');
    assert.equal(historicDeclarations.find((one) => one.name === 'es lo mismo que')?.many, true);
    assert.deepEqual(historicDeclarations.find((one) => one.name === 'es lo mismo que')?.labels, {
      es: 'es lo mismo que',
      en: 'same as',
    });
    assert.deepEqual(historicDeclarations.find((one) => one.name === 'autor')?.labels, {
      en: 'writer',
      es: 'autor',
    });
    assert.ok(upgraded.pageTitled('Formateo de página'));
    assert.ok(upgraded.pageTitled('VERA: Diagnóstico'));
    assert.equal(upgraded.pageTitled('VERA — Primeros pasos'), undefined);
    reopened.close();
  });

  it('una memoria colectiva se presenta como colectiva desde el primer bloque', () => {
    const databasePath = join(mkdtempSync(join(tmpdir(), 'vera-starter-collective-')), 'vera.sqlite');
    initializeStarterMemory({
      databasePath,
      owner: { id: 'participant:custodia', name: 'Custodia' },
      profile: 'collective',
      libraryName: 'Postgrado de Diseño',
      ownerLibrarianName: 'Lucienne',
      initialCollectiveSurfaceName: 'Taller doctoral',
    });
    const store = openStore({ path: databasePath, graphName: 'mind' });
    const graph = loadGraph(store, 'mind');
    const firstSteps = graph.pages().find((page) => page.title === 'VERA — Primeros pasos');
    const principles = graph.pages().find((page) => page.title === 'VERA — Principios');
    assert.ok(firstSteps && principles);
    assert.ok(graph.blocksOf(firstSteps.id).some((block) => /cada persona entra con su propia passkey/.test(block.content)));
    assert.ok(graph.blocksOf(principles.id).some((block) => /pertenece a su comunidad gobernada/.test(block.content)));
    assert.ok(!graph.blocksOf(firstSteps.id).some((block) => /única persona propietaria/.test(block.content)));
    assert.deepEqual(
      { ...(store.db.prepare('SELECT name,slug,owner_id,audience,status FROM shared_spaces').get() as any) },
      {
        name: 'Taller doctoral',
        slug: 'taller-doctoral',
        owner_id: 'participant:custodia',
        audience: 'restricted',
        status: 'active',
      },
    );
    const collectiveLibrarian = store.db.prepare(`SELECT p.name,l.owner_id,ap.human_id
      FROM owner_librarians l JOIN participants p ON p.id=l.agent_id
      JOIN agent_principals ap ON ap.agent_id=l.agent_id WHERE l.status='active'`).get() as any;
    assert.deepEqual({ ...collectiveLibrarian }, {
      name: 'Lucienne',
      owner_id: 'participant:custodia',
      human_id: 'participant:custodia',
    });
    assert.deepEqual({ ...(store.db.prepare('SELECT enabled,model_id FROM librarian_runtime_configs').get() as any) }, {
      enabled: 0,
      model_id: null,
    });
    store.close();
  });
});
