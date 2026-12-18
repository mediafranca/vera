// Propagated from specs/graph-navigation.allium.
//
// The priority here is @invariant EdgesAreDerivedFromContent: no link outlives
// the text that produced it.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';

import {
  OWNER,
  applied,
  inhabitedGraph,
  intents,
  makeBlock,
  makePage,
  runIntents,
  submit,
} from './helpers.ts';

const linksFrom = (graph: ReturnType<typeof inhabitedGraph>, block: string) =>
  graph.links().filter((l) => l.sourceBlock === block);

describe('links derived from block content', () => {
  it('creates a resolved link when a block references an existing page', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Origen');
    const target = makePage(graph, 'Destino');
    const block = makeBlock(graph, source, 'ver [[Destino]] para el detalle');

    const links = linksFrom(graph, block);
    assert.equal(links.length, 1);
    assert.equal(links[0]?.targetTitle, 'Destino');
    assert.equal(links[0]?.target, target);
  });

  it('preserves a reference to a page that does not exist as an unresolved link', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Origen');
    const block = makeBlock(graph, source, 'pendiente: [[Nunca escrita]]');

    const links = linksFrom(graph, block);
    assert.equal(links.length, 1, '@guarantee IntentToLinkSurvivesTheMissingPage');
    assert.equal(links[0]?.targetTitle, 'Nunca escrita');
    assert.equal(links[0]?.target, null);
  });

  it('does not silently create the page a dangling reference names', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Origen');
    makeBlock(graph, source, '[[Nunca escrita]]');

    assert.equal(
      graph.pages().find((p) => p.title === 'Nunca escrita'),
      undefined,
    );
  });

  it('discards a link when the sentence that produced it is rewritten', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Origen');
    makePage(graph, 'Destino');
    const block = makeBlock(graph, source, 'ver [[Destino]]');
    assert.equal(linksFrom(graph, block).length, 1);

    applied(submit(graph, { kind: 'edit_block', block, content: 'ya no dice nada' }));

    assert.equal(linksFrom(graph, block).length, 0);
  });

  it('discards a link when the block that produced it is removed', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Origen');
    makePage(graph, 'Destino');
    const block = makeBlock(graph, source, 'ver [[Destino]]');

    applied(submit(graph, { kind: 'remove_block', block }));

    assert.equal(linksFrom(graph, block).length, 0);
  });

  it('resolves waiting links when the page they named is finally written', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Origen');
    const block = makeBlock(graph, source, 'algun dia [[Tardia]]');
    assert.equal(linksFrom(graph, block)[0]?.target, null);

    const target = makePage(graph, 'Tardia');

    assert.equal(linksFrom(graph, block)[0]?.target, target);
  });

  it('orphans links back to unresolved when their target page is removed', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Origen');
    const target = makePage(graph, 'Efimera');
    const block = makeBlock(graph, source, 'ver [[Efimera]]');
    assert.equal(linksFrom(graph, block)[0]?.target, target);

    applied(submit(graph, { kind: 'remove_page', page: target }));

    const link = linksFrom(graph, block)[0];
    assert.equal(link?.target, null);
    assert.equal(link?.targetTitle, 'Efimera', 'the sentence keeps naming what it named');
  });

  it('never holds a link whose source block has gone', () => {
    fc.assert(
      fc.property(intents, (list) => {
        const graph = runIntents(list);
        for (const link of graph.links()) {
          assert.notEqual(graph.block(link.sourceBlock), undefined);
        }
      }),
    );
  });

  it('never holds a resolved link pointing at a page that has gone', () => {
    fc.assert(
      fc.property(intents, (list) => {
        const graph = runIntents(list);
        for (const link of graph.links()) {
          if (link.target !== null) assert.notEqual(graph.page(link.target), undefined);
        }
      }),
    );
  });

  it('agrees with the current content of every block', () => {
    fc.assert(
      fc.property(intents, (list) => {
        const graph = runIntents(list);
        for (const block of graph.allBlocks()) {
          const titles = [...block.content.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1]);
          const linked = linksFrom(graph, block.stableId).map((l) => l.targetTitle);
          assert.deepEqual([...linked].sort(), [...new Set(titles)].sort());
        }
      }),
    );
  });
});

describe('backlinks', () => {
  it('reports the blocks that reference a page', () => {
    const graph = inhabitedGraph();
    const a = makePage(graph, 'A');
    const b = makePage(graph, 'B');
    const target = makePage(graph, 'Centro');
    const fromA = makeBlock(graph, a, 'cita [[Centro]]');
    const fromB = makeBlock(graph, b, 'tambien [[Centro]]');

    const backlinks = graph.backlinks(target);

    assert.deepEqual(
      backlinks.map((l) => l.sourceBlock).sort(),
      [fromA, fromB].sort(),
    );
  });

  it('excludes references to a page that does not exist', () => {
    const graph = inhabitedGraph();
    const a = makePage(graph, 'A');
    makeBlock(graph, a, '[[Fantasma]]');

    assert.deepEqual(graph.backlinks('page:missing'), []);
  });
});

describe('page equivalence classes', () => {
  it('allows the empty editing step and applies assertions from either equivalent page', () => {
    const graph = inhabitedGraph();
    const bridge = makePage(graph, 'PUCV');
    const canonical = makePage(graph, 'Pontificia Universidad Católica de Valparaíso');

    applied(submit(graph, {
      kind: 'set_property', page: bridge, propertyKey: 'tipo', propertyValue: 'concepto',
    }));
    applied(submit(graph, {
      kind: 'set_property', page: canonical, propertyKey: 'tipo', propertyValue: 'organización',
    }));
    applied(submit(graph, {
      kind: 'set_property', page: bridge, propertyKey: 'es lo mismo que', propertyValue: '',
    }));

    assert.equal(graph.pageResolution(bridge)?.status, 'canonical');
    assert.equal(graph.propertiesOf(bridge).find((one) => one.key === 'es lo mismo que')?.value, '');

    applied(submit(graph, {
      kind: 'set_property', page: bridge, propertyKey: 'es lo mismo que',
      propertyValue: 'Pontificia Universidad Católica de Valparaíso',
    }));

    for (const value of ['concepto', 'organización']) {
      assert.deepEqual(graph.query({
        expression: { kind: 'PropertyTerm', key: 'tipo', value }, participant: OWNER,
      }).matchingPages, [canonical]);
    }
  });

  it('forms one symmetric transitive class from several equivalent expressions', () => {
    const graph = inhabitedGraph();
    const acronym = makePage(graph, 'PUCV');
    const full = makePage(graph, 'Pontificia Universidad Católica de Valparaíso');
    const historical = makePage(graph, 'Universidad Católica de Valparaíso');
    applied(submit(graph, {
      kind: 'set_property', page: acronym, propertyKey: 'es lo mismo que',
      propertyValue: 'Pontificia Universidad Católica de Valparaíso, Universidad Católica de Valparaíso',
    }));

    for (const member of [acronym, full, historical]) {
      assert.deepEqual(
        new Set(graph.equivalentPages(member).map((page) => page.id)),
        new Set([acronym, full, historical]),
      );
    }

    applied(submit(graph, {
      kind: 'set_property', page: historical, propertyKey: 'es lo mismo que', propertyValue: 'PUCV',
    }));
    assert.equal(graph.pageResolution(historical)?.status === 'cycle', false);
    assert.equal(graph.search({ text: 'PUCV', participant: OWNER }).hits[0]?.page, acronym);

    applied(submit(graph, {
      kind: 'rename_page', page: historical, title: 'Universidad Católica de Valparaíso histórica',
    }));
    assert.match(
      graph.propertiesOf(acronym).find((one) => one.key === 'es lo mismo que')?.value ?? '',
      /Universidad Católica de Valparaíso histórica/,
    );
  });

  it('keeps the historical page but resolves a redirect chain to one identity', () => {
    const graph = inhabitedGraph();
    const old = makePage(graph, 'Nombre antiguo');
    const middle = makePage(graph, 'Nombre intermedio');
    const canonical = makePage(graph, 'Nombre canónico');
    applied(submit(graph, {
      kind: 'set_property', page: old, propertyKey: 'es lo mismo que', propertyValue: 'Nombre intermedio',
    }));
    applied(submit(graph, {
      kind: 'set_property', page: middle, propertyKey: 'es lo mismo que', propertyValue: 'Nombre canónico',
    }));

    assert.equal(graph.page(old)?.title, 'Nombre antiguo');
    assert.deepEqual(graph.pageResolution(old), {
      requested: graph.page(old), canonical: graph.page(canonical),
      chain: [old, middle, canonical], status: 'redirected',
    });
    assert.equal(graph.canonicalPage('Nombre antiguo')?.id, canonical);
  });

  it('accepts plural cyclic equivalence but rejects absent, self and mixed-visibility members', () => {
    const graph = inhabitedGraph();
    const a = makePage(graph, 'A');
    const b = makePage(graph, 'B');
    const publicPage = makePage(graph, 'Pública', 'public');
    const privatePage = makePage(graph, 'Privada');
    const publicAlias = makePage(graph, 'Pública antigua', 'public');
    const publicTarget = makePage(graph, 'Pública canónica', 'public');

    assert.equal(submit(graph, {
      kind: 'set_property', page: a, propertyKey: 'es lo mismo que', propertyValue: 'Ausente',
    }).status, 'rejected');
    assert.equal(submit(graph, {
      kind: 'set_property', page: a, propertyKey: 'es lo mismo que', propertyValue: 'A',
    }).status, 'rejected');
    assert.equal(submit(graph, {
      kind: 'set_property', page: a, propertyKey: 'es lo mismo que', propertyValue: 'B, Pública',
    }).status, 'rejected');
    // La lista anterior no se aplicó: mezclar visibilidades rechaza todo el gesto.
    assert.deepEqual(graph.equivalentPages(a).map((page) => page.id), [a]);
    applied(submit(graph, {
      kind: 'set_property', page: a, propertyKey: 'es lo mismo que', propertyValue: 'B',
    }));
    applied(submit(graph, {
      kind: 'set_property', page: b, propertyKey: 'es lo mismo que', propertyValue: 'A',
    }));
    assert.deepEqual(new Set(graph.equivalentPages(a).map((page) => page.id)), new Set([a, b]));
    assert.equal(submit(graph, {
      kind: 'set_property', page: publicPage, propertyKey: 'es lo mismo que', propertyValue: 'Privada',
    }).status, 'rejected');
    assert.equal(graph.page(privatePage)?.visibility, 'private');
    applied(submit(graph, {
      kind: 'set_property', page: publicAlias,
      propertyKey: 'es lo mismo que', propertyValue: 'Pública canónica',
    }));
    assert.equal(submit(graph, {
      kind: 'set_page_visibility', page: publicTarget, visibility: 'private',
    }).status, 'rejected');
    assert.equal(submit(graph, { kind: 'remove_page', page: publicTarget }).status, 'rejected');
  });

  it('projects incoming links at distance one and never adds the bridge as a step', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Origen');
    const bridge = makePage(graph, 'Sigla');
    const canonical = makePage(graph, 'Nombre completo');
    const block = makeBlock(graph, source, 'consulta [[Sigla]]');
    applied(submit(graph, {
      kind: 'set_property', page: bridge, propertyKey: 'es lo mismo que', propertyValue: 'Nombre completo',
    }));

    const hood = graph.neighbourhood({ centre: source, depth: 1, participant: OWNER });
    assert.deepEqual(hood.nodes.map((node) => [node.page, node.distance]).sort(), [
      [canonical, 1], [source, 0],
    ].sort());
    assert.deepEqual(hood.edges.map((edge) => [edge.source, edge.target]), [[source, canonical]]);
    assert.equal(graph.backlinks(canonical)[0]?.sourceBlock, block);
  });

  it('canonicalises page and link queries and retitles the governed target', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Origen');
    const bridge = makePage(graph, 'Alias');
    const canonical = makePage(graph, 'Canónica');
    makeBlock(graph, source, 'ver [[Alias]]');
    applied(submit(graph, {
      kind: 'set_property', page: bridge, propertyKey: 'es lo mismo que', propertyValue: 'Canónica',
    }));

    assert.deepEqual(graph.query({
      expression: { kind: 'PageTerm', title: 'Alias' }, participant: OWNER,
    }).matchingPages, [canonical]);
    assert.deepEqual(graph.query({
      expression: { kind: 'LinksToTerm', targetTitle: 'Canónica' }, participant: OWNER,
    }).matchingPages, [source]);
    assert.equal(graph.search({ text: 'Alias', participant: OWNER }).hits[0]?.page, bridge);

    applied(submit(graph, { kind: 'rename_page', page: canonical, title: 'Canónica nueva' }));
    assert.equal(graph.propertiesOf(bridge).find((one) => one.key === 'es lo mismo que')?.value,
      'Canónica nueva');
    assert.equal(graph.canonicalPage(bridge)?.id, canonical);
  });
});

describe('neighbourhood traversal', () => {
  it('places the centre alone at distance zero', () => {
    const graph = inhabitedGraph();
    const centre = makePage(graph, 'Centro');
    const near = makePage(graph, 'Cerca');
    makeBlock(graph, centre, 'ver [[Cerca]]');

    const hood = graph.neighbourhood({ centre, depth: 1, participant: OWNER });

    const zero = hood.nodes.filter((n) => n.distance === 0);
    assert.equal(zero.length, 1);
    assert.equal(zero[0]?.page, centre);
    assert.ok(hood.nodes.some((n) => n.page === near && n.distance === 1));
  });

  it('follows links in both directions', () => {
    const graph = inhabitedGraph();
    const centre = makePage(graph, 'Centro');
    const inbound = makePage(graph, 'Entrante');
    makeBlock(graph, inbound, 'apunta a [[Centro]]');

    const hood = graph.neighbourhood({ centre, depth: 1, participant: OWNER });

    assert.ok(
      hood.nodes.some((n) => n.page === inbound),
      '@invariant TraversalIsUndirected',
    );
  });

  it('incorpora aristas referenciales derivadas sin persistirlas como enlaces de bloque', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'METHOD');
    const target = makePage(graph, 'Ivana');
    const hood = graph.neighbourhood({
      centre: source,
      depth: 1,
      participant: OWNER,
      additionalEdges: [{
        source,
        target,
        evidence: {
          kind: 'property_reference', relation: 'property_reference',
          block: 'property-reference:method:autor', phrase: 'autor:: Ivana', revision: null,
        },
      }],
    });

    assert.equal(graph.links().length, 0);
    assert.ok(hood.nodes.some((node) => node.page === target && node.distance === 1));
    assert.equal(hood.edges[0]?.evidence.kind, 'property_reference');
  });

  it('returns only the centre at depth zero', () => {
    const graph = inhabitedGraph();
    const centre = makePage(graph, 'Centro');
    makePage(graph, 'Cerca');
    makeBlock(graph, centre, 'ver [[Cerca]]');

    const hood = graph.neighbourhood({ centre, depth: 0, participant: OWNER });

    assert.equal(hood.nodes.length, 1);
    assert.equal(hood.edges.length, 0);
  });

  it('excludes unresolved references from the nodes it returns', () => {
    const graph = inhabitedGraph();
    const centre = makePage(graph, 'Centro');
    makeBlock(graph, centre, 'ver [[Inexistente]]');

    const hood = graph.neighbourhood({ centre, depth: 2, participant: OWNER });

    assert.equal(hood.nodes.length, 1, '@invariant UnresolvedLinksAreNotNodes');
    assert.equal(hood.edges.length, 0);
  });

  it('terminates on a cyclic graph and respects the depth bound', () => {
    const graph = inhabitedGraph();
    const a = makePage(graph, 'A');
    const b = makePage(graph, 'B');
    makeBlock(graph, a, 'ver [[B]]');
    makeBlock(graph, b, 'ver [[A]]');

    const hood = graph.neighbourhood({ centre: a, depth: 5, participant: OWNER });

    assert.equal(hood.nodes.length, 2, '@invariant DepthBoundsTheResult');
    for (const node of hood.nodes) assert.ok(node.distance <= 5);
  });

  it('lists each page once and each edge once regardless of direction', () => {
    const graph = inhabitedGraph();
    const a = makePage(graph, 'A');
    const b = makePage(graph, 'B');
    makeBlock(graph, a, 'ver [[B]] y otra vez [[B]]');
    makeBlock(graph, b, 'de vuelta [[A]]');

    const hood = graph.neighbourhood({ centre: a, depth: 2, participant: OWNER });

    assert.equal(new Set(hood.nodes.map((n) => n.page)).size, hood.nodes.length);
    assert.equal(hood.edges.length, 1, '@invariant EdgeAppearsOnceRegardlessOfDirection');
  });

  it('draws no self edge for a page that links to itself', () => {
    const graph = inhabitedGraph();
    const solo = makePage(graph, 'Solo');
    makeBlock(graph, solo, 'ver [[Solo]]');

    const hood = graph.neighbourhood({ centre: solo, depth: 2, participant: OWNER });

    assert.equal(hood.edges.length, 0, '@invariant NeighbourhoodHasNoSelfEdge');
  });

  it('counts degree as the edges incident within the neighbourhood', () => {
    const graph = inhabitedGraph();
    const centre = makePage(graph, 'Centro');
    const one = makePage(graph, 'Uno');
    const two = makePage(graph, 'Dos');
    makeBlock(graph, centre, 'ver [[Uno]] y [[Dos]]');
    makeBlock(graph, one, 'ver [[Dos]]');

    const hood = graph.neighbourhood({ centre, depth: 1, participant: OWNER });

    for (const node of hood.nodes) {
      const incident = hood.edges.filter(
        (e) => e.source === node.page || e.target === node.page,
      ).length;
      assert.equal(node.degree, incident);
    }
  });

  it('keeps both endpoints of every edge among its own nodes', () => {
    fc.assert(
      fc.property(intents, (list) => {
        const graph = runIntents(list);
        const centre = graph.pages()[0];
        if (!centre) return;
        const hood = graph.neighbourhood({ centre: centre.id, depth: 2, participant: OWNER });
        const pages = new Set(hood.nodes.map((n) => n.page));
        for (const edge of hood.edges) {
          assert.ok(pages.has(edge.source));
          assert.ok(pages.has(edge.target));
        }
      }),
    );
  });

  it('traverses two allowed relation hops and carries the authored path', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Fuente');
    const middle = makePage(graph, 'Puente');
    const target = makePage(graph, 'Destino');
    const excluded = makePage(graph, 'Descartada');
    applied(submit(graph, {
      kind: 'create_crossing', stableId: 'crossing:source-middle',
      fromPage: source, toPage: middle, term: 'respalda', content: 'La fuente respalda el puente.',
    }));
    applied(submit(graph, {
      kind: 'create_crossing', stableId: 'crossing:middle-target',
      fromPage: middle, toPage: target, term: 'respalda', content: 'El puente respalda el destino.',
    }));
    applied(submit(graph, {
      kind: 'create_crossing', stableId: 'crossing:source-excluded',
      fromPage: source, toPage: excluded, term: 'contradice', content: 'Esta rama contradice la fuente.',
    }));

    const hood = graph.neighbourhood({
      centre: source, depth: 2, participant: OWNER,
      allowedRelations: ['respalda'], maxDegree: 4,
    });

    assert.deepEqual(hood.nodes.map((node) => [node.page, node.distance]), [
      [source, 0], [middle, 1], [target, 2],
    ]);
    assert.equal(hood.nodes.find((node) => node.page === target)?.path.length, 2);
    for (const step of hood.nodes.find((node) => node.page === target)?.path ?? []) {
      assert.equal(step.evidence.kind, 'explained_relation');
      assert.equal(step.evidence.relation, 'respalda');
      assert.notEqual(step.evidence.block, '');
      assert.notEqual(step.evidence.phrase, '');
      assert.notEqual(step.evidence.revision, null);
    }
    assert.equal(hood.nodes.some((node) => node.page === excluded), false);
  });

  it('applies authorization before degree limiting and path selection', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Fuente');
    const hidden = makePage(graph, 'Oculta');
    const visible = makePage(graph, 'Visible');
    makeBlock(graph, source, '[[Oculta]] y [[Visible]]');

    const hood = graph.neighbourhood({
      centre: source, depth: 1, participant: OWNER,
      allowedRelations: ['link'], maxDegree: 1,
      canRead: (page) => page !== hidden,
    });

    assert.deepEqual(hood.nodes.map((node) => node.page), [source, visible]);
    assert.equal(hood.edges.length, 1);
    assert.equal(hood.omittedByDegree, 0,
      'la arista oculta no consume el grado de la página visible');
    assert.ok(hood.nodes.every((node) => node.path.every((step) =>
      step.source !== hidden && step.target !== hidden)));
  });

  it('memoizes territorial authorization for repeated edge endpoints', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Fuente');
    const target = makePage(graph, 'Destino');
    makeBlock(graph, source, '[[Destino]] y otra vez [[Destino]]');
    makeBlock(graph, target, 'de vuelta [[Fuente]]');
    const checks = new Map<string, number>();

    graph.neighbourhood({
      centre: source, depth: 1, participant: OWNER,
      allowedRelations: ['link'],
      canRead: (page) => {
        checks.set(page, (checks.get(page) ?? 0) + 1);
        return true;
      },
    });

    assert.deepEqual([...checks.entries()].sort(), [[source, 1], [target, 1]].sort());
  });

  it('does not evaluate dynamic query links when only authored links are allowed', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Fuente');
    const target = makePage(graph, 'Destino');
    makeBlock(graph, source, 'ver [[Destino]]');
    const original = graph.links.bind(graph);
    graph.links = (() => {
      throw new Error('query links should not be evaluated');
    }) as typeof graph.links;

    try {
      const hood = graph.neighbourhood({
        centre: source, depth: 1, participant: OWNER,
        allowedRelations: ['link'],
      });
      assert.deepEqual(hood.nodes.map((node) => node.page), [source, target]);
    } finally {
      graph.links = original;
    }
  });

  it('caps each expansion frontier and reports omitted authorised edges', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Fuente');
    makePage(graph, 'Uno'); makePage(graph, 'Dos'); makePage(graph, 'Tres');
    makeBlock(graph, source, '[[Uno]], [[Dos]] y [[Tres]]');

    const hood = graph.neighbourhood({
      centre: source, depth: 1, participant: OWNER,
      allowedRelations: ['link'], maxDegree: 1,
    });

    assert.equal(hood.nodes.length, 2);
    assert.equal(hood.edges.length, 1);
    assert.equal(hood.omittedByDegree, 2);
  });
});

describe('renaming a page carries its links along', () => {
  it('rewrites the links that named it, and they stay connected', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Origen');
    const target = makePage(graph, 'Destino');
    const block = makeBlock(graph, source, 'ver [[Destino]] para el detalle');

    applied(submit(graph, { kind: 'rename_page', page: target, title: 'Llegada' }));

    assert.equal(graph.block(block)?.content, 'ver [[Llegada]] para el detalle');
    const links = linksFrom(graph, block);
    assert.equal(links.length, 1);
    assert.equal(links[0]?.targetTitle, 'Llegada');
    assert.equal(links[0]?.target, target, 'el enlace sigue apuntando a la misma página');
  });

  it('matches the link however it was capitalised', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Origen');
    const target = makePage(graph, 'Destino');
    const block = makeBlock(graph, source, 'ver [[destino]] y [[DESTINO]]');

    applied(submit(graph, { kind: 'rename_page', page: target, title: 'Llegada' }));

    assert.equal(graph.block(block)?.content, 'ver [[Llegada]] y [[Llegada]]');
    assert.equal(linksFrom(graph, block)[0]?.target, target);
  });

  it('leaves the same name alone when it is prose and not a link', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Origen');
    const target = makePage(graph, 'Destino');
    // El nombre suelto es algo que alguien dijo; sólo el corchete es un enlace.
    const block = makeBlock(graph, source, 'Destino es un buen nombre, ver [[Destino]]');

    applied(submit(graph, { kind: 'rename_page', page: target, title: 'Llegada' }));

    assert.equal(graph.block(block)?.content, 'Destino es un buen nombre, ver [[Llegada]]');
  });

  it('still connects a link that had been waiting for the new title', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Origen');
    const target = makePage(graph, 'Destino');
    const waiting = makeBlock(graph, source, 'algún día [[Llegada]]');
    assert.equal(linksFrom(graph, waiting)[0]?.target, null);

    applied(submit(graph, { kind: 'rename_page', page: target, title: 'Llegada' }));

    assert.equal(linksFrom(graph, waiting)[0]?.target, target);
  });

  it('reconstructs the same graph when the log is replayed', () => {
    const graph = inhabitedGraph();
    const source = makePage(graph, 'Origen');
    const target = makePage(graph, 'Destino');
    const block = makeBlock(graph, source, 'ver [[Destino]]');
    applied(submit(graph, { kind: 'rename_page', page: target, title: 'Llegada' }));

    // @invariant ReplayReconstructsState: la reescritura es consecuencia del
    // renombrado, así que reproducir el registro la vuelve a producir.
    const again = graph.replayFromLog();
    assert.equal(again.block(block)?.content, 'ver [[Llegada]]');
    assert.equal(again.links().filter((l) => l.sourceBlock === block)[0]?.target, target);
  });
});
