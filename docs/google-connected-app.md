# Vera en Google Connected Apps

Este dossier prepara el alta de Vera en Google Connected Console. No sustituye
la aceptación humana de los términos de Google ni publica por sí solo una
política de privacidad o unas condiciones de uso.

## Estado técnico comprobado

- **Categoría:** Productivity.
- **Tipo de conexión:** MCP server.
- **Endpoint global:** `https://vera.mediafranca.net/mcp`.
- **Transporte:** Streamable HTTP; `POST` concentra `initialize`, `tools/list` y
  `tools/call`; el `GET` opcional responde `405`, admitido por Google.
- **OAuth:** User-delegated (Authorization Code), Dynamic Client Registration,
  PKCE S256, refresh persistente y revocación.
- **Discovery:**
  `https://vera.mediafranca.net/.well-known/oauth-authorization-server` y
  `https://vera.mediafranca.net/.well-known/oauth-protected-resource/mcp`.
- **Verificación del dominio:** al declarar
  `VERA_GOOGLE_CONNECTED_APPS_VERIFICATION_TOKENS`, Vera sirve directamente
  `https://vera.mediafranca.net/.well-known/google-connected-apps` con la forma
  exigida por Google. Los tokens se separan con comas para permitir rotación.
- **Icono:** `packages/web/public/icon-512.png` (PNG RGBA, 512 × 512, menos de
  1 MB).
- **Restricción de red:** Vera no filtra por IP; Cloudflare debe permitir el
  acceso HTTPS de los agentes de Google al endpoint y a los documentos
  `.well-known`.

## Metadatos propuestos

### Nombre

`Vera`

### Descripción

> Busca, relaciona y actualiza una memoria personal soberana, conservando la
> procedencia y la historia de cada página y bloque.

### Capacidades

- Buscar y resumir notas y páginas con evidencia de sus bloques de origen.
- Leer la historia, procedencia y relaciones de una página o bloque.
- Crear páginas y bloques dentro de los permisos concedidos al agente.
- Actualizar propiedades y proponer correcciones sin confundir autorías.

### Ejemplos de solicitud

- `@Vera encuentra mis notas sobre memoria soberana y resume sus tesis principales.`
- `@Vera lee la página del proyecto y enumera las decisiones pendientes con su procedencia.`
- `Crea en Vera una página para esta investigación y separa cada fuente en un bloque.`

### URLs

- **Sitio:** `https://vera.mediafranca.net/`
- **Condiciones de uso:** pendiente de aprobación y publicación humana.
- **Política de privacidad:** pendiente de aprobación y publicación humana.

## Configuración en Connected Console

1. Crear `Vera` como **Connected app → MCP server** y elegir **Productivity**.
2. Completar los metadatos anteriores y subir `icon-512.png`.
3. Introducir `https://vera.mediafranca.net/mcp`.
4. Descargar el desafío de dominio y copiar sus valores
   `verification_tokens` a
   `VERA_GOOGLE_CONNECTED_APPS_VERIFICATION_TOKENS`; desplegar y comprobar un
   `200` directo antes de pulsar **Verify domain**.
5. Seleccionar **User-delegated (Authorization Code)** y **Client ID metadata or
   Dynamic client registration**. Vera anuncia DCR y no requiere client secret.
6. Usar primero **Authenticate via Redirect**: el consentimiento vive en la
   Vera privada por Tailscale y una ventana incrustada puede rechazar ese salto
   por sus límites de navegación. Probar el diálogo después.
7. Google registra dinámicamente sus redirect URI. Vera conserva por cliente
   las URI recibidas y sólo entrega el código a una de ellas. Los patrones
   oficiales son `https://oauth-redirect[-sandbox|-test].googleusercontent.com/{r|a}/*`.
8. Sincronizar herramientas. Marcar **User confirmation required** para toda
   herramienta cuyo `readOnlyHint` sea falso; conservar además la señal
   `destructiveHint` de las operaciones destructivas.
9. No solicitar ubicación ni `user_locale`: las herramientas actuales de Vera
   no los necesitan.
10. Añadir la cuenta personal `@gmail.com` de Herbert a los testers y mantener
    la versión en preview mientras se comprueba Gemini Desktop.

## Trabajo que exige decisión humana

1. Aceptar los términos de Google Connected Apps con la cuenta propietaria.
2. Aprobar y publicar condiciones de uso y política de privacidad en URLs
   estables bajo `vera.mediafranca.net`.
3. Elegir si la app seguirá privada para testers o se enviará a revisión
   pública. La revisión pública exige una cuenta de prueba con datos realistas y
   sin 2FA; nunca debe usarse el corpus privado de Herbert para ese fin.

## Comprobación antes de verificar el dominio

```sh
curl -i https://vera.mediafranca.net/.well-known/google-connected-apps
curl -i https://vera.mediafranca.net/.well-known/oauth-authorization-server
curl -i https://vera.mediafranca.net/.well-known/oauth-protected-resource/mcp
curl -i https://vera.mediafranca.net/mcp
```

Los tres documentos `.well-known` deben responder `200` sin redirección. El
último `GET` debe responder `405`; un `POST` sin bearer debe responder `401` con
`resource_metadata` apuntando a Vera.

## Fuentes

- [Prerequisites for using connected apps](https://developers.google.com/connected-apps/gpc/prerequisites)
- [Register, test, and publish your connected app](https://developers.google.com/connected-apps/gpc/perform-the-steps)
- [OAuth 2.1 implementation guide](https://developers.google.com/connected-apps/mcp/oauth)
- [MCP connected app integration standards](https://developers.google.com/connected-apps/mcp/server-optimization)
