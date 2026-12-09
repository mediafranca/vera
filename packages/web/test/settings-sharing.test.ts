import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { federatedDestination } from '../src/federated-navigation.ts';

const settings = readFileSync(new URL('../src/settings.ts', import.meta.url), 'utf8');
const i18n = readFileSync(new URL('../src/i18n.ts', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const federatedPage = readFileSync(new URL('../src/federated-page.ts', import.meta.url), 'utf8');
const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');
const publicationPage = readFileSync(new URL('../src/publication-page.ts', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

describe('administración de invitaciones', () => {
  it('abre el espacio en su página canónica del corpus y reserva el origen público para invitar', () => {
    assert.match(settings, /Abrir superficie en el corpus/);
    assert.match(settings, /`\/p\/\$\{encodeURIComponent\(entryView\.title \|\| entryView\.id\)\}`/);
    assert.doesNotMatch(settings, /visit\.href = new URL\(`\/s\//);
    assert.match(settings,
      /spaceAdministration\(host, space, pages, publicSite\.canonicalDomain\)/);
  });

  it('permite eliminar definitivamente invitaciones de cualquier estado con confirmación', () => {
    assert.match(settings, /administrationIconButton\('trash-2', 'Eliminar invitación'/);
    assert.match(settings, /¿Eliminar definitivamente esta invitación\?/);
    assert.match(settings, /también se revocará el acceso/);
    assert.match(settings, /invitations\/\$\{encodeURIComponent\(invitation\.id\)\}\/permanent/);
  });

  it('no deja que un enlace anterior se confunda con el recién creado', () => {
    assert.match(settings, /Invitación nueva · \$\{String\(made\.id\)\}/);
    assert.match(settings, /result\.replaceChildren\(issued\)/);
    assert.match(settings, /No se pudo copiar; el enlace quedó seleccionado/);
  });

  it('conserva visibles los enlaces pendientes y no colapsa al eliminar', () => {
    assert.match(settings, /localStorage\.setItem\(invitationUrlKey\(id\), url\)/);
    assert.match(settings, /rememberedInvitationUrl\(invitation\.id\)/);
    assert.match(settings, /row\.remove\(\)/);
  });

  it('permite retirar una superficie sin borrar sus páginas', () => {
    assert.match(settings, /Eliminar superficie compartida/);
    assert.match(settings, /No elimina ninguna página de VERA/);
    assert.match(settings, /sharingRequest\(`\/shared-spaces\/\$\{encodeURIComponent\(space\.slug\)\}`, 'DELETE'\)/);
  });

  it('oculta por defecto los accesos revocados pero conserva su historial', () => {
    assert.match(settings, /space\.participants\.filter\(\(person\) => person\.status === 'active'\)/);
    assert.match(settings, /space\.participants\.filter\(\(one\) => one\.status === 'active'\)/);
    assert.match(settings, /Accesos revocados · \$\{revoked\.length\}/);
    assert.match(settings, /sharing-revoked-history/);
  });

  it('crea desde la página un enlace privado dirigido a una identidad con passkey', () => {
    assert.match(settings, /Enviar enlace privado/);
    assert.match(settings, /private-invitations/);
    assert.match(settings, /persona elegida debe confirmar su propia passkey/);
    assert.match(settings, /Reenviar el enlace no concede acceso/);
  });
});

describe('suscripción entre VERAs', () => {
  it('mantiene identidades, superficies y suscripciones colapsadas al entrar', () => {
    assert.doesNotMatch(settings, /querySelectorAll<HTMLDetailsElement>\('\.sharing-space'\)[^;]*open = true/);
    assert.doesNotMatch(settings, /federation-subscriptions'; card\.open = true/);
    assert.doesNotMatch(settings, /sharing-people';\s*details\.open = true/);
  });

  it('emite y acepta un sobre portable sin confundirlo con una invitación humana', () => {
    assert.match(settings, /schema: 'vera\.follow-invitation', version: 1/);
    assert.match(settings, /sourceOrigin: new URL\(publicOrigin\)\.origin/);
    assert.match(settings, /federationInvitationAdministration\(host, space, publicOrigin\)/);
    assert.doesNotMatch(settings,
      /schema: 'vera\.follow-invitation',[\s\S]{0,120}sourceOrigin: location\.origin/);
    assert.match(settings, /t\('federation\.shareWithVera'\)/);
    assert.match(settings, /t\('federation\.follow'\)/);
    assert.match(settings, /parsed\['schema'\] !== 'vera\.follow-invitation'/);
  });

  it('confirma el vínculo humano pareado y conserva la procedencia remota', () => {
    assert.match(settings, /t\('federation\.invitedIdentity'\)/);
    assert.match(settings, /sharingRequest\('\/federation\/identity-links'\)/);
    assert.match(settings, /pairwiseLink: identity\.value \|\| null/);
    assert.match(settings, /identity: made\.invitation\.identity/);
    assert.match(settings, /t\('federation\.confirmIdentity'/);
    assert.match(i18n, /VERA will verify the link before following/);
    assert.match(settings, /firmada en \$\{proposal\.federatedOrigin\.instance\}/);
  });

  it('hace visible origen, cursor, frescura y estado de la réplica', () => {
    assert.match(settings, /t\('federation\.sourceFacts'/);
    assert.match(settings, /t\('federation\.autoReconcile'/);
    assert.match(i18n, /conciliación automática cada \{seconds\} s/);
    assert.match(settings, /t\('federation\.reconcile'\)/);
    assert.match(settings, /subscription\.convergence\.strategy/);
    assert.match(settings, /operationCount/);
    assert.match(settings, /t\('federation\.stop'\)/);
    assert.match(settings, /read\.textContent = t\('federation\.readReplica'\)/);
    assert.match(settings, /\/replicas\/\$\{encodeURIComponent\(subscription\.id\)\}\/pages\//);
    assert.match(main, /onNavigate: \(title\) => void openFederatedTitle\(view, title\)/);
    assert.match(federatedPage, /key: 'función'/);
    assert.match(federatedPage, /contribution \? 'contribución revisada' : 'sólo lectura'/);
    assert.match(federatedPage, /key: 'revisión de origen'/);
    assert.match(federatedPage, /key: 'sincronización'/);
    assert.doesNotMatch(settings, /replicaOutline\(page\)/);
    assert.match(settings, /t\('federation\.annotate'\)/);
    assert.match(settings, /Origen federado::/);
    assert.match(settings, /t\('federation\.retirements'/);
    assert.match(settings, /t\('federation\.withdrawnEmpty'\)/);
    assert.match(settings, /t\('federation\.replicaOf'/);
    assert.match(settings, /t\('federation\.localSameTitle'/);
    assert.match(settings, /t\('federation\.remoteCopy'/);
    assert.match(settings, /Retirar de otras VERAs/);
    assert.match(settings, /shared-spaces\/\$\{encodeURIComponent\(space\.slug\)\}\/withdraw/);
  });

  it('permite reparar una dirección obsoleta sólo después de comprobar la misma fuente', () => {
    assert.match(settings, /t\('federation\.sourceAddress'\)/);
    assert.match(settings, /t\('federation\.verifySource'\)/);
    assert.match(settings, /subscriptions\/\$\{encodeURIComponent\(subscription\.id\)\}\/source/);
    assert.match(settings, /sourceOrigin: source\.input\.value\.trim\(\)/);
    assert.match(i18n, /Probar y guardar origen/);
  });

  it('distingue lectura de contribución revisada y permite proponer desde un bloque', () => {
    assert.match(settings, /t\('federation\.allowContributions'\)/);
    assert.match(settings, /permissions: made\.invitation\.permissions/);
    assert.match(settings, /t\('federation\.readAndContribute'\)/);
    assert.match(main, /enableFederatedPageEditing\(host, view, sourcePage\)/);
    assert.match(main, /api\.proposeFederatedEdit/);
    assert.doesNotMatch(main, /Proponer cambio/);
    assert.doesNotMatch(main, /Enviar a revisión/);
    assert.match(styles, /\.federated-page-editable \.body-text/);
    assert.match(main, /host\.addEventListener\('click'/);
  });

  it('muestra la procedencia en la página y el cambio recibido como diferencia decidible', () => {
    assert.match(main, /federatedPageProperties\(view, sourcePage\)/);
    assert.match(main, /Cambios recibidos/);
    assert.match(main, /no necesita una justificación aparte/);
    assert.match(main, /api\.decideSharedProposal/);
    assert.match(settings, /shared-proposal-diff/);
    assert.match(settings, /Cambio recibido/);
    assert.match(styles, /\.shared-proposal-review/);
  });

  it('resume arriba hasta cinco cambios pendientes sin ocultar el total ni el detalle', () => {
    assert.match(settings, /next\.append\(pendingSharedChangesOverview\(spaces, pages\)\)/);
    assert.match(settings, /Cambios recibidos · \$\{summary\.total\}/);
    assert.match(settings, /Los \$\{summary\.recent\.length\} más recientes/);
    assert.match(settings, /demás siguen disponibles dentro de cada superficie/);
    assert.match(settings, /`\/p\/\$\{encodeURIComponent\(pageTitle\)\}`/);
    assert.match(styles, /\.shared-change-overview/);
  });

  it('integra las réplicas en el grafo y reserva Configuración para gobernarlas', () => {
    assert.match(settings, /t\('federation\.governanceExplanation'\)/);
    assert.match(i18n, /Its pages live in the regular graph and search/);
    assert.match(main, /refreshFederatedPageIndex/);
    assert.match(main, /searchablePages\(\)/);
    assert.match(main, /drawFederatedReplicaGraph\(view, sourcePage\)/);
    assert.doesNotMatch(main, /federated-page-custody/);
    assert.match(federatedPage, /Administrar superficie/);
    assert.match(federatedPage, /\/compartir\?subscription=/);
    assert.match(settings, /dataset\['subscriptionId'\] = subscription\.id/);
    assert.match(settings, /requestedSubscription === subscription\.id/);
    assert.match(main, /procedencia: view\.subscription\.sourceName/);
  });

  it('honra 2D, 3D y D4 también dentro de una réplica federada', () => {
    const drawing = main.slice(
      main.indexOf('async function drawFederatedReplicaGraph('),
      main.indexOf('let federatedEditing'),
    );
    assert.match(drawing, /setMapBusy\(true\)/);
    assert.match(drawing, /await new Promise<void>\(\(resolve\) => window\.requestAnimationFrame/);
    assert.match(drawing, /workspace\.graphView === 'graph_3d'[\s\S]*renderGraph3D/);
    assert.match(drawing, /workspace\.graphView === 'graph_d4'[\s\S]*renderGraphD4/);
    assert.match(drawing, /else \{[\s\S]*renderGraph\(container/);
    assert.match(drawing, /setMapBusy\(false\)/);
    assert.match(drawing, /const target = byIdentity\.get\(id\)/);
    assert.doesNotMatch(drawing, /byTitle\.get\(title\.toLocaleLowerCase/);
  });

  it('resuelve los enlaces dentro de la misma superficie y no por el índice global', () => {
    const surface = [
      { id: 'remote:project', title: 'Proyecto' },
      { id: 'remote:log', title: 'Bitácora' },
    ];
    assert.deepEqual(federatedDestination(surface, 'bitacora'), surface[1]);
    assert.equal(federatedDestination(surface, 'Página local homónima'), null);
    assert.match(main, /federatedDestination\(view\.pages, title\)/);
    assert.match(main, /no forma parte de esta superficie federada/);
    assert.doesNotMatch(main, /openFederatedTitle[\s\S]{0,500}searchablePages\(\)/);
  });

  it('muestra la divergencia en dos vistas y deja la base común como referencia secundaria', () => {
    assert.match(main, /federated-conflict-split/);
    assert.match(main, /Estado canónico de la fuente/);
    assert.match(main, /Tu copia local/);
    assert.match(main, /Ver base común/);
    assert.match(styles, /\.federated-conflict-split \{[\s\S]*grid-template-columns: repeat\(2/);
    assert.doesNotMatch(main, /federated-conflict-versions/);
    assert.match(main, /Adoptar versión de la fuente/);
    assert.match(main, /Conservar y reenviar versión local/);
    assert.match(main, /federated-conflict-editor/);
    assert.match(main, /Conservar como página independiente/);
    assert.match(main, /planFederatedPageFork/);
    assert.match(main, /api\.resolveFederatedConflict/);
    assert.match(styles, /\.federated-conflict-editor/);
  });
});

describe('destinos de una página', () => {
  it('reemplaza el interruptor binario por fichas y un signo más', () => {
    assert.match(outliner, /destinationsKey\.textContent = 'compartida en'/);
    assert.match(outliner, /add\.textContent = '\+'/);
    assert.match(outliner, /drawPageDestinationBadges\(badges, page\.id\)/);
    assert.doesNotMatch(outliner, /badge\.className = `visibility/);
    assert.match(styles, /\.page-destination-add::before,[\s\S]*top: 50%;[\s\S]*left: 50%/);
  });

  it('abre los destinos en un modal compacto sin desplazar la página', () => {
    assert.match(publicationPage, /document\.createElement\('dialog'\)/);
    assert.match(publicationPage, /dialog\.showModal\(\)/);
    assert.doesNotMatch(outliner, /renderPageSharing\(page\.id, page\.title[^;]*\.then/);
    assert.match(styles, /\.page-sharing \{[\s\S]*width: min\(32rem,[\s\S]*max-height:/);
  });

  it('ofrece varios espacios y reserva la ruta para el destino público', () => {
    assert.match(settings, /for \(const space of spaces\)/);
    assert.match(settings, /path\.placeholder = 'ruta-pública'/);
    assert.match(settings, /publish\.disabled = !site\.publicReady/);
  });

  it('presenta las acciones como iconos compactos con nombre accesible', () => {
    assert.match(settings, /pageSharingAction\(manual \? 'minus' : admitted === undefined \? 'plus' : 'check'/);
    assert.match(settings, /pageSharingAction\('world', 'Publicar en el sitio'\)/);
    assert.match(settings, /pageSharingAction\('link', 'Crear enlace privado para esta identidad'\)/);
    assert.match(settings, /setAttribute\('aria-label', label\)/);
    assert.match(styles, /\.page-sharing-action \{[\s\S]*width: var\(--form-control-height\);[\s\S]*height: var\(--form-control-height\);/);
    assert.match(styles, /\.page-sharing-controls,[\s\S]*grid-template-columns: minmax\(0, 1fr\) auto;/);
  });

  it('normaliza select, input y acción con una sola altura y paleta', () => {
    assert.match(styles, /:root \{[\s\S]*--form-control-height: 2\.75rem;/);
    assert.match(styles, /\.sharing-publish input \{[\s\S]*height: var\(--form-control-height\);/);
    assert.match(styles, /\.sharing-field select,[\s\S]*\.sharing-publish select \{[\s\S]*appearance: none;/);
    assert.match(styles, /background-image:[\s\S]*linear-gradient\(45deg, transparent 50%, currentColor 50%\)/);
  });

  it('crea capacidades privadas, muestra el secreto una vez y permite revocarlas', () => {
    assert.match(settings, /El secreto se muestra una sola vez/);
    assert.match(settings, /`\/pages\/\$\{encodeURIComponent\(page\)\}\/shares`/);
    assert.match(settings, /`\/page-shares\/\$\{encodeURIComponent\(share\.id\)\}`/);
    assert.doesNotMatch(settings, /vera-page-share-url/);
  });
});
