# Arquitectura tecnológica

La [arquitectura pública](https://vera.mediafranca.net/vera-arquitectura/)
explica el modelo general. Este documento describe su implementación en el
repositorio y distingue lo construido de lo propuesto.

> **Estado:** mixto, y conviene leerlo así. Las secciones marcadas **construido**
> registran lo que v0 efectivamente usa. Las marcadas **propuesta** siguen siendo
> revisables y no comprometen a nada. Las especificaciones Allium definen el
> comportamiento de Vera; este documento no convierte decisiones técnicas en
> requisitos del producto.

## Criterios

El stack debe favorecer una instancia soberana con un solo grafo, uso offline
desde varios dispositivos, Markdown portable, medios nativos, despliegue en un
Linux personal y una ruta de migración simple. La concurrencia masiva y el
multi-tenant no son objetivos de v0.

## Lo que v0 corrigió de la propuesta inicial

La propuesta original de este documento eligió un stack convencional de
aplicación web. Al construir el primer recorrido, casi todas esas piezas
resultaron innecesarias para un grafo personal de un solo escritor, y cada una
habría costado superficie de dependencia, tiempo de build y una capa más entre
la spec y el comportamiento observable. El resultado es deliberado:

| Se propuso | Se usó | Por qué |
| --- | --- | --- |
| pnpm | npm workspaces | una dependencia menos que instalar antes de instalar |
| React | TypeScript y DOM directo | la interfaz es un outliner y dos lienzos; no hay estado de componente que justifique un framework |
| vite-plugin-pwa / Workbox | `sw.js` escrito a mano | 40 líneas legibles contra un generador cuya política de caché habría que auditar igual |
| TanStack Query | `fetch` directo | el estado remoto es una página a la vez |
| CodeMirror 6 | `<textarea>` | v0 edita el texto de un bloque, no un documento |
| Radix UI | elementos nativos | `<button>`, `<nav>` y `<input type="search">` ya son accesibles |
| Fastify | `node:http` | ocho rutas |
| better-sqlite3 | `node:sqlite` | está en la biblioteca estándar; no compila nada |
| Drizzle | SQL explícito | el esquema es un archivo legible y las queries de grafo son CTE recursivos que el ORM no expresaría mejor |
| Vitest | `node --test` | ejecuta TypeScript directamente, sin build intermedio |
| unified/remark/rehype | renderizador propio | v0 sólo necesita Markdown en línea, y el sanitizado es escapar primero |
| D3 y 3d-force-graph | igual | única propuesta que se conservó tal cual |
| FTS5 | igual | igual |

Las dependencias de ejecución de v0 son tres: `d3`, `3d-force-graph` y el
`three` que este último arrastra. Todas viven en la PWA. `@vera/core`,
`@vera/store`, `@vera/importer` y `@vera/server` no tienen ninguna.

Nada de esto descarta las piezas descartadas para siempre. CodeMirror vuelve a
la mesa cuando haya que editar código y sketches; remark, cuando la proyección
pública necesite el mismo pipeline que el HTML. La regla que se aplicó fue no
adoptarlas antes de tener el problema que resuelven.

## Lenguaje y repositorio — construido

- **TypeScript** en cliente, servidor y herramientas de importación/exportación.
- **Node.js 24** o superior como runtime, por `node:sqlite` y por la ejecución
  directa de TypeScript.
- **npm workspaces** para un monorepo con paquetes compartidos.

Fuera de la PWA no hay paso de compilación: Node ejecuta los `.ts` tal como
están, y `tsc --noEmit` verifica sin emitir. Esto elimina la clase entera de
errores en que lo que corre no es lo que se leyó.

## PWA — construido

- **Vite** para el build y el servidor de desarrollo, que hace proxy de las
  rutas de la API al servidor local.
- TypeScript sobre el DOM, sin framework. `outliner.ts` construye el árbol de
  bloques, `graph/render.ts` la vista 2D y `graph/render3d.ts` la 3D.
- **CSS custom properties** como tokens editables en `tokens.ts`, con esquema
  claro y oscuro. No se adopta un tema visual prefabricado.
- `manifest.webmanifest` y un service worker propio que cachea el armazón de la
  aplicación y nada más.

La decisión explícita del service worker de v0: **no** cachea respuestas de
`/operations` ni lecturas del grafo. Servir grafo viejo sin poder escribir sería
peor que declarar que no hay red.

### Presentar es una proyección de página — construido

El corpus declara **qué es una cosa**; el programa aporta **cómo puede mirarse**.
Presentar no es una clase semántica: cualquier página con bloques puede entrar
al visor desde su menú, sin escribir `tipo`, crear HTML de diapositivas ni
guardar el nombre de una biblioteca visual. `page-presentation.allium` mantiene
la página como fuente canónica; `web/src/presentation.ts` deriva una lámina por
cada bloque raíz y monta el visor.

La ontología no dice “Reveal.js” porque el adaptador espacial no cambia qué es
la página. Esa dependencia puede cambiar sin migrar el corpus.

El estado exacto de cumplimiento está en la
[matriz de trazabilidad](plan-maestro/matriz-trazabilidad.md): la primera
vertical está construida, mientras varias garantías avanzadas de la spec siguen
marcadas como parciales.

## Cliente offline — parte construida

El navegador sostiene una réplica del dominio en memoria, retiene en IndexedDB
las páginas ya leídas y guarda allí las operaciones pendientes antes de darlas
por escritas. Los cambios se aplican localmente, sobreviven al cierre y se envían
en orden cuando vuelve la red. No hay SQLite WASM ni OPFS en el cliente.

La réplica no descarga el corpus completo: conserva hasta 240 páginas según su
última lectura. Falta resolver la reconciliación de dos manos que hayan editado
el mismo bloque y completar la lectura retenida primero ante un servidor lento.

## Servidor — construido

- **`node:http`** para la API HTTP y para servir la PWA construida.
- Rutas: `GET /health`, `/pages`, `/pages/:id`, `/search`, `/graph/:id`, `/ops`,
  `/invariants`, y `POST /operations`.
- Validación explícita en el borde, sin generador de esquemas.

`GET /invariants` expone la verificación de invariantes de `@vera/core` sobre el
grafo cargado. Sobre el corpus real devuelve `[]`.

Quedan pendientes de v0 y sin implementar: el canal de eventos para notificar
cambios, los registros estructurados y OpenAPI. No se necesita GraphQL, Redis,
una cola distribuida ni microservicios.

## Persistencia canónica — construido

- **SQLite** en modo WAL como base canónica del servidor.
- **`node:sqlite`** como adaptador, desde la biblioteca estándar de Node.
- **`schema/schema.sql`**, un único archivo explícito, con la correspondencia
  entre cada tabla y la spec que la gobierna anotada en el encabezado.
- **FTS5** para búsqueda textual sobre títulos y contenido de bloques.
- Tablas relacionales para páginas, bloques, links, tags, propiedades, permisos,
  fuentes y operaciones. Los recorridos usan CTE recursivos.

La regla que gobierna todo lo demás: `operations` es el registro canónico. Las
tablas de estado son su materialización y los índices derivados son
reconstruibles. Nada fuera de `submitOperation()` escribe en ellas.

**Migraciones**, versionadas con `PRAGMA user_version` en
`packages/store/src/migrations.ts`. El reparto es el siguiente y conviene tenerlo
claro antes de tocar el esquema:

- `schema/schema.sql` describe la **forma de destino**. Está escrito con
  `CREATE TABLE IF NOT EXISTS`, así que sobre una base nueva la crea entera y ya
  al día, y sobre una base que ya existe no toca una sola tabla.
- `migrations.ts` describe el **camino**. Cada migración lleva un entero que sólo
  sube; una base nueva se sella en la versión de destino sin ejecutar ninguna.

Un cambio sobre una tabla existente —una columna, un `CHECK`, un índice— se
escribe en los dos sitios o la base de quien ya venía usando Vera se queda atrás
sin que nada lo diga. Es duplicación y es a propósito: derivar el camino leyendo
el destino pide un motor de diffs de esquema, y un motor de diffs se equivoca en
silencio justo el día que toca migrar el registro canónico.

Cambiar un `CHECK` obliga a reconstruir la tabla —crear, copiar, soltar,
renombrar, rehacer índices—, que es lo que hace `rebuildTable()`. Cada migración
corre en su propia transacción con las claves foráneas apagadas, y termina con un
`PRAGMA foreign_key_check`: si una falla, la base queda en la anterior y no a
medio camino de ninguna.

`ADDED_COLUMNS` en `store.ts` es anterior y no crece más. Se queda por las bases
en `user_version = 0` a las que les falta alguna de esas tres columnas.

PostgreSQL queda como ruta de escalamiento si una futura Vera necesita muchos
escritores simultáneos o alojamiento multi-tenant. No es requisito de v0.

## Sincronización y federación — parte construida

El registro monotónico de operaciones existe, no la replicación entre
dispositivos:

1. cada operación lleva una clave idempotente de origen — **construido**;
2. el servidor autoriza y aplica la operación en una transacción — **construido**;
3. el servidor asigna una secuencia canónica — **construido**;
4. cada dispositivo solicita operaciones posteriores a su cursor — `GET /ops`
   sirve el registro, pero ningún cliente mantiene un cursor;
5. dos ediciones offline del mismo bloque se presentan como conflicto para
   resolución humana — **no construido**; hoy no hay segunda escritura posible.

Vera sincroniza el registro, nunca el archivo SQLite. No se incorpora un CRDT en
v0: la colaboración carácter por carácter no es un requisito y añadirla
complicaría identidad, procedencia y borrado. Yjs o Automerge sólo se evaluarían
si ese comportamiento se vuelve necesario.

El primer corte entre instancias ya fija la frontera previa al transporte. Cada
VERA recibe una identidad federada estable y `GET /shared-spaces/:slug/manifest`
proyecta un manifiesto `vera.surface-manifest` v1. La serialización canónica
nombra sólo páginas y bloques que pertenecen a la superficie y al territorio
efectivo de quien lee; incluye revisiones, autoría, medios, operaciones y las
políticas de redistribución y retirada, pero todavía no lleva el contenido. Su
digest SHA-256 comprueba integridad de bytes, no autentica por sí solo a la
fuente. Invitación entre instancias, snapshot, cursor remoto, réplica local y
firma ligada a la identidad criptográfica comienzan en el siguiente corte.

## Grafo y queries — construido

La sintaxis, sus presentaciones y los recorridos para proyectos están en
[Consultas](consultas.md).

- Modelo persistente relacional con nodos y aristas explícitos. Los links se
  derivan del contenido del bloque: existen exactamente mientras el texto los
  diga, y ningún participante los envía como operación propia.
- Lenguaje de queries propio, construido como expresiones componibles en
  `core/query.ts`: términos de título, contenido, tag, propiedad y dirección de
  link, con `and`, `or` y `not`.
- **D3** para la navegación 2D y **3d-force-graph** para la 3D, reutilizando
  conducta probada de con§tel.

Del corpus de `mind`, 30 queries de Logseq no se pudieron portar y quedaron
registradas en `unported_queries` con su texto original, en lugar de
desaparecer en silencio.

Las queries ya pueden escribirse en bloques mediante la sintaxis de superficie.
Mermaid también se renderiza en la aplicación.

## Markdown e hipermedia — parte construida

- `outliner.ts` renderiza Markdown en línea —enlaces wiki, tags, negrita,
  cursiva, código y enlaces externos— escapando el HTML antes que nada.
- `store/projection.ts` proyecta la base a Markdown en una sola dirección, con
  determinismo como requisito duro: proyectar dos veces el mismo estado produce
  bytes idénticos, o el `git diff` deja de significar nada.
- La correspondencia entre `stable_id` y ruta vive en un manifiesto, fuera del
  texto. Los archivos proyectados no llevan UUID técnicos.

El cliente renderiza Markdown completo, Mermaid, PDF, dibujo y contenido
ejecutable. HTML, sketches p5.js e ilustraciones SVG explícitas se presentan en
iframes aislados, reciben sólo los tokens visuales y devuelven únicamente la
altura que necesitan; su fuente permanece editable. La proyección pública
reutiliza el contenido autorizado sin dar acceso al corpus privado.

Una imagen que ocupa una línea propia puede declarar en su título Markdown un
rol editorial portable: columna, flotante izquierda o derecha, ancho amplio o
ancho de página. El pie y el texto alternativo son decisiones independientes.
La página y el PDF interpretan esa misma declaración; en pantallas angostas los
flotantes degradan a columna completa. El lápiz sobre la imagen edita la
aparición documental, mientras la ficha del archivo conserva la administración
global del asset.

## Audio y transcripción — construido

- **MediaRecorder** en el navegador para captura.
- **FFmpeg** en el servidor para inspección, normalización y derivados.
- **whisper.cpp** local como motor inicial de transcripción, detrás de un
  contrato sustituible.
- La transcripción es corregible y conserva el audio como fuente; capturar,
  transcribir y eliminar son operaciones distintas.

## Archivos y respaldo — parte construida

- Audio, imágenes, PDF y otros binarios viven fuera de SQLite en un almacén
  local direccionado por **SHA-256**.
- SQLite conserva identidad, hash, MIME, tamaño, procedencia y relaciones. El
  almacén de objetos se usa para audio, documentos e imágenes.
- Backups consistentes usan la API de backup de SQLite; los binarios se respaldan
  con **restic** hacia un destino independiente de la máquina que sirve Vera.
- Git recibe Markdown y manifiestos deterministas. El archivo SQLite activo y
  sus WAL no se usan como historial Git — ya está en `.gitignore`.

## Identidad y seguridad — parte construida

Una persona conserva un participante estable y puede demostrarlo con varias
passkeys y sesiones revocables. La passkey no es la persona: está acotada al
`RP ID` de la instalación y puede rotarse sin cambiar autoría, permisos ni
agentes. El perfil personal reúne esos medios, contactos privados y agentes
propios, manteniéndolos como objetos distintos.

La raíz portable pertenece a la persona y se vincula con el participante local
de cada Vera. Una Vera puede actuar como coordinadora de recuperación, nunca
como dueña: reemplazarla no cambia el identificador portable. La política mínima
ya está fijada: un paquete offline portable custodia la prueba privada; si queda
un dispositivo activo, éste coaprueba, y si se perdieron todos, el paquete
permite la recuperación local. Vera conserva sólo material público, huella y
estado. El formato interoperable y la ceremonia pareada entre Veras se cierran
con pruebas de privacidad, rotación y resistencia a pérdida.

Una página semántica de tipo `Persona` es otro objeto. Puede describir a alguien
que nunca entra a Vera; a la inversa, un participante puede existir sin ficha y
sin raíz portable. `identidad participante` declara el vínculo local de manera
explícita: nombres y correos coincidentes no lo deducen. La página conserva
conocimiento publicable; passkeys, sesiones, contactos privados, sujetos OIDC y
recuperación permanecen en el perfil de sistema y nunca pasan a su front matter.

Los proveedores externos se vinculan por la pareja estable `(issuer, subject)`;
un correo o nombre coincidente nunca fusiona identidades. OAuth también queda
separado por dirección: una concesión de Vera hacia un servicio externo no es la
autorización con que un cliente de IA entra a Vera mediante Conecta.

### Instancia, biblioteca y bibliotecaria — parte construida

Vera es el programa, no el nombre de la memoria que abre. `instances.library_name`
guarda el nombre humano configurable de cada biblioteca; el identificador del
grafo, el archivo SQLite y una fuente de importación permanecen como detalles
internos. `GET /health` y la puerta MCP presentan el nombre de la biblioteca y
nunca promueven esos identificadores de almacenamiento a identidad del corpus.

La primera ejecución de Desktop pregunta por la persona dueña, el nombre de la
biblioteca y su perfil personal o colectivo. También constituye una participante
agente como bibliotecaria de esa persona —«Lucienne» es sólo el valor sugerido—
y registra por separado el *harness* que Vera le ofrece. En una instalación
colectiva crea además una primera superficie compartida, con nombre editable y
custodia humana inicial.

La separación es deliberada:

- la persona es principal y responsable de su agente;
- la bibliotecaria conserva identidad, procedencia y credenciales propias;
- Vera versiona el *harness* y sus capacidades bibliotecarias;
- el *harness* no amplía por sí solo las superficies que la participante puede
  leer o modificar.

El runtime embebido conserva otra separación. `librarian_runtime_configs`
registra modelo, endpoint, referencia de secreto, permisos, activación y horario
de ronda; el valor del secreto queda fuera de SQLite. En Desktop se cifra con
`safeStorage`. `librarian_runtime_runs` conserva recibos operativos —modelo,
manifiesto, inicio, término, salida o error— sin guardar razonamiento privado.
El runtime nace detenido, la ronda nace apagada y ambos requieren un acto
explícito de la persona dueña. El puente externo puede coexistir durante una
mudanza: la reclamación atómica de la solicitud deja un solo ejecutor ganador.
La ronda operacional es cerrada sobre evidencia: si los invariantes ejecutables
no encuentran una falta devuelve `SIN_NOVEDAD`; nunca pide al modelo que infiera
problemas a partir de simples conteos de páginas o bloques.

La solicitud conserva una instantánea completa de la página para procedencia y
revisión, y el manifiesto activo conserva íntegro su digest. El runtime entrega
al modelo proyecciones acotadas de ambos: prioriza identidad, gobierno, reglas
bibliotecarias, el bloque enfocado, encabezados y pasajes relacionados con la
pregunta, y registra cuántos bloques omitió. Una página o constitución grande no
puede convertir una pregunta breve en un error de contexto; compactar la
inferencia nunca mutila los recibos durables. Los fallos del proceso local
conservan sólo un diagnóstico acotado: nunca persisten la línea de comandos que
contiene el prompt.

El *clearance* territorial es una política persistida por participante. Puede
abarcar la biblioteca general, superficies seleccionadas o todo el corpus; una
exclusión siempre domina una inclusión. La decisión se aplica en el servidor
antes de proyectar listas, búsqueda, consultas, relaciones, medios, historial,
exportaciones, solicitudes del bibliotecario u operaciones, de modo que sitio,
API y MCP comparten la misma puerta. El panel **Bibliotecario → Territorios y
superficies** muestra la política vigente y entrega una explicación con ruta de
corrección cuando se rechaza una acción. La migración da a cada participante
existente una política `all` equivalente a su alcance anterior; participantes
nuevos nacen en `selected` con la biblioteca general, hasta que la persona dueña
delimite sus superficies.

El harness residente distingue capacidades del corpus e investigación externa.
Dentro de Vera puede buscar y levantar un tema, leer páginas, consultar la
estructura, inspeccionar relaciones, ontología y esquemas, comprobar invariantes,
responder, proponer una edición y aplicar una propuesta ya aprobada. La
investigación externa añade dos capacidades explícitas: buscar fuentes públicas
y abrir una fuente o documento identificado. Un proveedor concreto de búsqueda
o recuperación es reemplazable y su ausencia se informa. La bibliotecaria se
ejecuta exclusivamente en el runtime residente de Vera; OpenClaw, Cotito y otros
agentes conectados conservan participantes y autorías propios y nunca reciben
prestada su identidad. Dentro de ese runtime, Codex, un modelo local u otro
servicio de inferencia son proveedores intercambiables gobernados desde el
Centro de Vera: cambiar uno no cambia a la bibliotecaria, su historia ni sus
permisos. Codex se ejecuta como proveedor residente efímero y sin herramientas
propias; sólo Vera lee el corpus y ejecuta su catálogo gobernado.

Buscar o leer fuera no autoriza a actuar en sitios. Cada excursión responde a un
encargo o automatización explícitos, trata el contenido externo como evidencia
no confiable y deja recibos de consultas, resultados y fuentes abiertas. Leer e
incorporar son actos distintos: traer contenido a la biblioteca pasa por la
puerta ordinaria de escritura y conserva fuente, fecha de consulta, huella y la
distinción entre cita, paráfrasis, síntesis y conclusión. Ver
[`external-research.allium`](../specs/external-research.allium).

La primera implementación reutiliza, bajo su licencia MIT, los límites probados
por OpenClaw para `web_search` y `web_fetch`, sin importar su runtime. Vera fija
DNS antes de conectar, bloquea destinos locales y especiales, vuelve a revisar
cada redirección, limita tiempo y tamaño, extrae HTML sin ejecutar JavaScript y
marca toda salida como evidencia externa no confiable. Busca primero mediante
DuckDuckGo y, si éste exige una verificación humana, usa explícitamente el Search
MCP gratuito de Parallel. Los repositorios públicos de GitHub se leen mediante
su API y `raw.githubusercontent.com`, con árbol y fuentes textuales acotadas.
Cada consulta y recuperación deja un recibo ligado a la solicitud; ni el
proveedor ni una fuente externa pueden ampliar el encargo.

Las lecturas y propuestas pueden entrar al bucle del modelo; una propuesta no
edita el corpus, y su aplicación requiere confirmación humana actual. No existe
herramienta destructiva genérica en este harness. El catálogo añade repertorio,
nunca territorio: cada llamada vuelve a evaluar la política vigente.

La personalidad visible funda también una dialéctica bibliotecaria operativa.
El harness sirve primero y abre un umbral sólo cuando la petición sustituiría
un juicio que corresponde formar o conservar en la persona. Buscar, citar,
verificar, transcribir, enlazar, completar metadatos y recuperar una fuente
identificable son trabajo determinado y siguen directos. Una pista, hipótesis,
fuente o criterio ya aportado cuenta como contribución suficiente. En una tarea
mixta, Lucienne completa primero la parte determinada y pregunta sólo por la
decisión personal pendiente. Una insistencia en la ejecución directa cierra la
mayéutica sin exigir una fórmula especial: es una oferta de participación, no
una condición de acceso al trabajo bibliotecario.

Cuando queda una delegación de juicio todavía vacía —seleccionar, interpretar,
comparar, sintetizar o concluir como práctica central—, el runtime devuelve un
único desafío breve, espera una tentativa de la persona y entonces escribe la
respuesta final. El recibo distingue contribución de bypass. El puente externo
sólo se despacha cuando el runtime residente no está listo, de modo que no pueda
competir con Lucienne ni eludir este protocolo.

Ninguna superficie activa puede quedar bajo custodia exclusiva de agentes:
siempre debe conservar al menos una persona con lectura y administración
efectivas. Ver
[`library-surfaces-clearance.allium`](../specs/library-surfaces-clearance.allium),
[`owner-librarian-harness.allium`](../specs/owner-librarian-harness.allium) y
[`librarian-runtime.allium`](../specs/librarian-runtime.allium),
[`desktop-onboarding.allium`](../specs/desktop-onboarding.allium).

**Hecho.** Un agente participa con una credencial: token revocable, con alcance
y digest almacenado en lugar del secreto. La identidad de una operación sale de
la credencial, nunca de lo que el cuerpo afirme, y el canal se deriva de qué es
quien escribe. Ver [`agent-participation.allium`](../specs/agent-participation.allium)
y `packages/server/src/credentials.ts`.

| Ruta | Qué hace |
| --- | --- |
| `POST /agents` | Admite un agente como participante. Sólo el dueño. |
| `POST /agents/credentials` | Emite una credencial. Devuelve el secreto una vez. |
| `GET /agents/credentials` | Lista las credenciales. Nunca sus secretos. |
| `POST /agents/credentials/:id/revoke` | La retira. No toca lo que escribió. |
| `GET /agents/whoami` | Quién es el portador y con qué alcances. |

Los alcances son `read`, `write` y `discard`. `discard` va aparte porque borrar
es el único acto que el grafo no puede enseñarte después.

**Construido.**

- **Passkeys/WebAuthn** para humanos, implementadas con SimpleWebAuthn.
- Cookies de sesión `HttpOnly` y `SameSite=Strict`, con `Secure` bajo HTTPS.
- Alta local del dueño, incorporación de dispositivos, invitaciones,
  revocación y sustitución de acceso sin cambiar la identidad.
- Paquete offline del dueño, de un solo uso y canje exclusivamente local: Vera
  guarda sólo su digest y una huella reconocible; consumirlo rota dispositivos
  y sesiones y abre una matrícula para la misma persona.
- Perfil privado aditivo: adopta la identidad y los agentes existentes sin
  exigir correo ni revocar credenciales activas.

**Pendiente.**

- Verificación y envío efectivo a los contactos declarados.
- Vínculos OIDC con Google, Microsoft y GitHub.
- Quórum humano o institucional y traslado gobernado de la coordinadora de
  recuperación; el paquete offline local ya está construido.
- OAuth de Vera hacia servicios externos que use como modelo o infraestructura.
  El recorrido inverso —cliente MCP externo autorizado a entrar— ya publica
  descubrimiento OAuth 2.1, DCR, PKCE, consentimiento y revocación; Vera Conecta
  puede transportarlo sin convertir el relay en autoridad.
- Publicación: `OnlySiteOwnerPublishes` ya impide que un agente publique.

Una Vera personal conserva la vía local del dueño como raíz de recuperación:
el acceso por loopback adopta al participante propietario ya existente. Esa vía
no se expone como autenticación remota. Una Vera colectiva, en cambio, exige
sesión humana y rol explícito incluso desde la misma máquina.

## Publicación — construida en su recorrido básico

- Una operación separada autoriza o retira cada página publicada.
- El proyector genera HTML estático, portada, URLs canónicas y metadatos desde
  las páginas autorizadas.
- El sitio público no accede a la base privada en tiempo de lectura.
- Faltan búsqueda pública, RSS y completar la proyección de algunos medios.

## Pruebas y calidad — parte construida

- **`node --test`** para unidades e integración; el resultado de `npm test` es
  la autoridad, no un recuento copiado en este documento.
- **fast-check** para propiedades e invariantes derivadas de Allium, sobre
  secuencias de hasta 40 operaciones.
- TypeScript estricto, verificado con `tsc --noEmit` en la raíz y en la PWA.

Pendientes: **Playwright** para recorridos completos, responsive, instalación
PWA y escenarios offline; pruebas de migración automatizadas contra una copia
representativa de `mind`; ESLint, formateo automático y CI. Lo que cubre y lo
que no cubre la suite actual está en [test-obligations.md](test-obligations.md).

## Despliegue inicial — propuesta

- Un contenedor de Vera y volúmenes explícitos para SQLite, objetos y
  proyecciones.
- **Docker Compose** para reproducibilidad local y futura migración a un VPS.
- **Cloudflare Tunnel** como entrada HTTPS sin abrir puertos del hogar.
- **Tailscale** como acceso administrativo privado.
- GitHub Actions para validación y publicación estática, no para operar la base
  privada.

Hoy Vera se ejecuta con `npm run serve` sobre la máquina de trabajo.

## Estructura

La que existe:

```text
packages/
  agent-plugin/ skill bibliotecario y manifiestos portables para catálogos de agentes
  core/         tipos, reglas e invariantes derivados de las specs
  store/        SQLite canónico, registro de operaciones y proyección Markdown
  importer/     ingesta de un grafo Logseq con reporte de pérdida
  mcp/          puerta canónica para agentes locales y remotos
  server/       API HTTP local
  web/          el espacio de trabajo: outliner, grafo 2D y 3D, búsqueda, PWA
schema/         schema.sql, el esquema canónico
specs/          comportamiento Allium
docs/           arquitectura, benchmark y obligaciones de prueba
```

Los paquetes previstos para las fases siguientes —medios, sincronización,
importadores de Jekyll y Zotero, y el sitio público— se agregarán cuando exista
el comportamiento que los justifique, no antes.

## Frontera de licencia

El monorepo y todos los paquetes `@vera/*` forman hoy un solo programa bajo
`AGPL-3.0-only`. La frontera arquitectónica entre núcleo, superficies, puerta
MCP e importadores no es una excepción de licencia: distribuir u operar por red
una versión modificada debe conservar la reciprocidad que corresponda.

Un futuro SDK, protocolo o plantilla de extensiones podría publicarse con una
licencia permisiva para facilitar interoperabilidad, pero sólo mediante una
decisión explícita, un paquete claramente separado y su propio archivo de
licencia. Hasta entonces no existe esa excepción. Los plugins independientes
no pasan a ser AGPL por el solo hecho de hablar un protocolo; su compatibilidad
jurídica dependerá de cómo se vinculen y distribuyan, y debe auditarse antes de
incorporarlos.

Esta frontera no alcanza el corpus: notas, medios y datos de cada instalación
son contenido de su propietario, no parte del programa.

## Decisiones deliberadamente diferidas

- sintaxis de superficie del lenguaje de queries y su parser;
- granularidad exacta de sincronización y presentación de conflictos;
- migraciones de esquema sobre una base con estado propio;
- proveedor alternativo de transcripción;
- migración de SQLite a PostgreSQL;
- empaquetado nativo mediante Capacitor, si la PWA resulta insuficiente.
