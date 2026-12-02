import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const settings = readFileSync(new URL('../src/settings.ts', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const outliner = readFileSync(new URL('../src/outliner.ts', import.meta.url), 'utf8');
const publicationPage = readFileSync(new URL('../src/publication-page.ts', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

describe('administración de invitaciones', () => {
  it('abre los espacios en el origen público y conserva el slug', () => {
    assert.match(settings,
      /new URL\(`\/s\/\$\{encodeURIComponent\(space\.slug\)\}`,[\s\S]*publicOrigin\)\.toString\(\)/);
    assert.match(settings,
      /spaceAdministration\(host, space, pages, publicSite\.canonicalDomain\)/);
  });

  it('permite eliminar definitivamente invitaciones de cualquier estado con confirmación', () => {
    assert.match(settings, /remove\.textContent = 'Eliminar'/);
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
    assert.match(settings, /Compartir con otra VERA/);
    assert.match(settings, /Seguir superficie/);
    assert.match(settings, /parsed\['schema'\] !== 'vera\.follow-invitation'/);
  });

  it('confirma el vínculo humano pareado y conserva la procedencia remota', () => {
    assert.match(settings, /Identidad humana invitada/);
    assert.match(settings, /sharingRequest\('\/federation\/identity-links'\)/);
    assert.match(settings, /pairwiseLink: identity\.value \|\| null/);
    assert.match(settings, /identity: made\.invitation\.identity/);
    assert.match(settings, /VERA comprobará el vínculo antes de seguir/);
    assert.match(settings, /firmada en \$\{proposal\.federatedOrigin\.instance\}/);
  });

  it('hace visible origen, cursor, frescura y estado de la réplica', () => {
    assert.match(settings, /Fuente \$\{subscription\.sourceOrigin\} · cursor \$\{subscription\.observedCursor\}/);
    assert.match(settings, /Reconciliar ahora/);
    assert.match(settings, /subscription\.convergence\.strategy/);
    assert.match(settings, /operationCount/);
    assert.match(settings, /Dejar de seguir/);
    assert.match(settings, /read\.textContent = 'Leer réplica'/);
    assert.match(settings, /\/replicas\/\$\{encodeURIComponent\(subscription\.id\)\}\/pages\//);
    assert.match(main, /renderOutliner\(host, page, callbacksFor\(page\), null, null, true, false\)/);
    assert.match(main, /Sólo lectura · réplica de \$\{view\.subscription\.sourceName\}/);
    assert.doesNotMatch(settings, /replicaOutline\(page\)/);
    assert.match(settings, /Anotar localmente/);
    assert.match(settings, /Origen federado::/);
    assert.match(settings, /Retiros comprobados/);
    assert.match(settings, /el contenido de la réplica fue purgado/);
    assert.match(settings, /réplica de \$\{subscription\.sourceName\}/);
    assert.match(settings, /Existe una página local con el mismo título\. Son objetos distintos/);
    assert.match(settings, /Copia federada; no es una página local/);
    assert.match(settings, /Retirar de otras VERAs/);
    assert.match(settings, /shared-spaces\/\$\{encodeURIComponent\(space\.slug\)\}\/withdraw/);
  });

  it('distingue lectura de contribución revisada y permite proponer desde un bloque', () => {
    assert.match(settings, /Permitir contribuciones sujetas a revisión/);
    assert.match(settings, /permissions: made\.invitation\.permissions/);
    assert.match(settings, /lectura \+ contribución revisada/);
    assert.match(main, /decorateFederatedContributions\(host, view, sourcePage\)/);
    assert.match(main, /Proponer cambio/);
    assert.match(main, /api\.proposeFederatedEdit/);
    assert.match(main, /Enviar a revisión/);
    assert.match(styles, /\.federated-edit-panel/);
  });

  it('integra las réplicas en el grafo y reserva Configuración para gobernarlas', () => {
    assert.match(settings, /Sus páginas habitan el grafo y la búsqueda normales/);
    assert.match(main, /refreshFederatedPageIndex/);
    assert.match(main, /searchablePages\(\)/);
    assert.match(main, /drawFederatedReplicaGraph\(view, sourcePage\)/);
    assert.match(main, /Gobernar superficie/);
    assert.match(main, /procedencia: view\.subscription\.sourceName/);
  });

  it('muestra la divergencia en dos vistas y deja la base común como referencia secundaria', () => {
    assert.match(main, /federated-conflict-split/);
    assert.match(main, /Estado actual de la fuente/);
    assert.match(main, /Tu propuesta/);
    assert.match(main, /Ver base común/);
    assert.match(styles, /\.federated-conflict-split \{[\s\S]*grid-template-columns: repeat\(2/);
    assert.doesNotMatch(main, /federated-conflict-versions/);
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
