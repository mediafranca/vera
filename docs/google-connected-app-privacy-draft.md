# Borrador — Política de privacidad de Vera Connected App

> **Estado:** borrador para revisión de Herbert Spencer. No publicar ni usar
> como URL de registro hasta su aprobación.

Última actualización propuesta: 11 de diciembre de 2026.

## Responsable

La instancia de Vera disponible en `vera.mediafranca.net` es operada por
Herbert Spencer. Contacto propuesto: `hspencer@ead.cl`.

## Qué datos trata la conexión

Cuando una persona vincula Vera con una aplicación de Google:

- Vera conserva el cliente OAuth, el agente elegido, los alcances concedidos y
  el estado de la concesión;
- Google conserva los tokens necesarios para ejercer esa concesión;
- Google recibe sólo los resultados de las herramientas MCP que invoque dentro
  de esos alcances, incluidos los fragmentos de páginas que sean necesarios
  para responder la solicitud;
- Vera registra la exposición de páginas y bloques: qué contenido salió, hacia
  qué cliente y cuándo. Ese registro permite auditar la conexión.

Vera no vende datos personales ni los usa para publicidad. La conexión no
entrega a Google el archivo SQLite, el almacén de objetos ni una copia completa
del corpus.

## Finalidad y base de la autorización

Los datos se tratan para buscar, leer, relacionar o modificar la memoria de la
persona según su solicitud. Cada conexión requiere consentimiento OAuth y queda
asociada a un agente existente de Vera. La persona puede reducir los alcances
solicitados antes de autorizar.

## Conservación

Vera conserva la concesión mientras siga activa, junto con los registros de
procedencia y exposición necesarios para auditar la historia del corpus. Los
access tokens son breves. La revocación invalida la concesión y sus credenciales
sin borrar la autoría ni la historia previa.

## Revocación y control

La persona puede desconectar Vera desde Google o revocar la concesión desde la
gestión de agentes y conexiones de Vera. También puede limitar una conexión a
lectura. Desconectar detiene accesos futuros; no reescribe las operaciones que
ya fueron aceptadas ni elimina sus registros de procedencia.

## Terceros y transferencias

Google trata los datos que recibe según las condiciones y políticas aplicables
a la cuenta y al producto de Google usado por la persona. Vera no envía esos
resultados a otros terceros por el solo hecho de estar conectada.

## Seguridad

La conexión usa HTTPS, OAuth 2.1, PKCE S256, access tokens breves, refresh
tokens revocables y permisos por alcance. Vera no entrega a Google las claves
estáticas de sus agentes.

## Cambios

Los cambios materiales a esta política deben publicarse en una URL estable con
una nueva fecha de actualización antes de aplicarse a conexiones nuevas.
