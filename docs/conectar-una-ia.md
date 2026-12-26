# Conectar una IA a Vera

La página [VERA: Conexiones](https://vera.mediafranca.net/vera-conexiones/) presenta esta
capacidad desde Vera. Aquí permanecen la filosofía, un recorrido completo y los
pasos operativos para conectar clientes concretos.

Cómo dar runtime a la bibliotecaria de una instalación —o conectar otro agente—
mediante Anthropic, OpenAI, Google, Microsoft, DeepSeek, Mistral o el servicio
que aparezca el mes que viene.

La bibliotecaria, el modelo y la conexión son objetos distintos. La primera es
una participante agente con una persona responsable; el modelo es
intercambiable; la conexión prueba una identidad y sólo puede reducir sus
alcances. Cambiar de proveedor no crea otra biblioteca ni borra la historia de
la bibliotecaria.

> **MCP y OAuth cumplen oficios distintos.** MCP dice qué puede pedir una IA y
> cómo se representan las respuestas. OAuth permite que una persona decida qué
> identidad entra y con cuáles alcances. Vera conserva el corpus, compone el
> contexto, aplica las reglas de escritura y registra qué salió y qué cambió.

---

## Dos maneras de darle runtime

1. **Runtime embebido:** en **Centro de Vera → Bibliotecario**, constituye la
   bibliotecaria si la memoria es anterior, elige un modelo local o un endpoint
   compatible con OpenAI, revisa permisos y activa. Vera Desktop cifra la clave
   en el almacén seguro del sistema; el corpus conserva sólo su referencia.
2. **Runtime externo:** conecta Claude, Codex, Gemini, LM Studio u otro cliente
   por MCP con una credencial propia. Es la vía para otros agentes y permanece
   como puente reemplazable para la bibliotecaria.

Ambos pueden estar instalados durante una transición. Cada solicitud tiene una
reclamación atómica: responde quien la reclama primero, nunca los dos.

## El plugin instalable

La fuente canónica vive en `packages/agent-plugin`. El paquete reúne dos piezas
que no se sustituyen entre sí:

- `skills/vera/SKILL.md` lleva al agente el método bibliotecario: investigar,
  distinguir autoría, escribir por bloques, usar revisiones y comprobar el
  resultado;
- `mcp.json` declara la puerta universal
  `https://conecta.mediafranca.net/mcp`; esa puerta anuncia OAuth y solicita
  alcances iniciales de lectura y escritura mediante el descubrimiento estándar.

El recorrido buscado es de un clic: la persona encuentra VERA en el catálogo,
instala, el cliente abre la autorización de VERA, la persona elige su instancia
y acepta los alcances. El cliente recibe su token sin que nadie copie un bearer
ni edite JSON. Instalar el skill no concede acceso por sí solo y autorizar la
conexión no convierte al agente en la bibliotecaria residente.

El paquete y VERA Conecta ya implementan ese contrato: endpoint universal,
discovery OAuth 2.1, PKCE, consentimiento dentro de Vera Desktop y tokens
renovables. Todavía faltan el despliegue productivo y las pruebas físicas
separadas en ChatGPT y Claude. La ruta `/v/<instalación>/mcp` con bearer manual
permanece como fallback de migración deprecado, no como recorrido principal.

## Tres capas, una sola conexión

Una conexión remota parece un solo botón, pero reúne tres acuerdos:

| Capa | Pregunta que responde | Qué conserva Vera |
| --- | --- | --- |
| **MCP** | ¿Qué herramientas existen y qué datos reciben o devuelven? | Nombres, esquemas, resultados estructurados, cursores y errores. |
| **OAuth 2.1** | ¿Quién autoriza a este cliente y hasta dónde puede actuar? | Participante agente, cliente, alcances, vigencia, concesión y revocación. |
| **Vera** | ¿Qué parte del corpus puede leer o modificar esa identidad? | Territorio, procedencia, autoría, revisiones, operaciones y exposición. |

El proveedor de IA no recibe la contraseña de Vera ni una copia general de la
biblioteca. Recibe un token revocable y lo presenta en cada petición MCP. El
token resuelve a un participante agente; el nombre que el cliente escribe sobre
sí mismo sirve para reconocerlo, pero no fabrica identidad ni autoridad.

La especificación abierta de [MCP](https://modelcontextprotocol.io/specification/2026-07-28)
define el protocolo; su capítulo de
[autorización](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
define el recorrido OAuth para transportes HTTP, y el capítulo de
[herramientas](https://modelcontextprotocol.io/specification/2026-07-28/server/tools)
explica cómo el modelo descubre e invoca actos estructurados. Vera implementa
esa frontera sin convertir MCP en una segunda memoria.

## Escenario real — conectar una IA alojada mediante OAuth

Imagina que quieres trabajar con Vera desde ChatGPT, Claude o Gemini. Los
nombres de menú cambian; la ceremonia es la misma.

1. **Preparas la identidad en Vera.** En **VERA: Conexiones** creas o eliges un
   participante agente dedicado —por ejemplo, «Claude de Herbert»—. No usas la
   identidad humana ni la de la bibliotecaria residente.
2. **Agregas una conexión MCP en el servicio de IA.** La llamas «Vera» y pegas
   la URL `https://vera.mediafranca.net/mcp`. Eliges OAuth cuando el formulario
   lo pregunta; no copias un bearer.
3. **El cliente descubre el contrato.** Lee los documentos públicos de recurso
   y autorización, identifica los endpoints y registra su cliente mediante
   CIMD o DCR. Este paso no concede acceso al corpus.
4. **Aparece una decisión en Vera.** En **Configuración → Atención** se muestra
   «el cliente quiere entrar por OAuth», con los alcances solicitados y su
   vencimiento. **Atender** abre la ceremonia canónica de consentimiento.
5. **Decides tú.** Vera exige una sesión humana. Eliges el participante agente,
   reduces los alcances a lo necesario —habitualmente `read + write`— y apruebas
   o deniegas. `discard` queda fuera salvo una necesidad destructiva explícita.
6. **OAuth termina sin entregar el secreto a la persona.** Vera devuelve un
   código de un solo uso protegido con PKCE; el cliente lo cambia por tokens
   breves y renovables. Vera guarda la concesión revocable, no la contraseña del
   proveedor.
7. **Compruebas la conexión antes de confiar en ella.** En una conversación
   nueva pides usar Vera y ejecutar `vera_quien_soy`. La respuesta debe nombrar
   el participante y los alcances recién concedidos.
8. **Pruebas una lectura y una escritura pequeñas.** Primero buscas o lees una
   página. Luego llamas a `vera_preparar_escritura` y haces una inscripción
   reversible. Vera registra por separado el contexto entregado y la operación
   aplicada.

```mermaid
sequenceDiagram
    participant H as Persona
    participant C as Cliente de IA
    participant O as OAuth de Vera
    participant M as Puerta MCP
    participant V as Corpus de Vera
    H->>C: agrega la URL /mcp
    C->>M: descubre recurso y autorización
    C->>O: solicita read/write con PKCE
    O-->>H: aparece en Configuración → Atención
    H->>O: elige agente, reduce alcances y decide
    O-->>C: código; luego tokens revocables
    C->>M: vera_quien_soy + access token
    M->>V: resuelve identidad y permisos
    V-->>C: participante y alcances efectivos
```

La notificación no aprueba nada: sólo vuelve encontrable una solicitud viva y
la conduce a la ceremonia existente. Al decidirse o vencer, desaparece porque
se deriva del estado efectivo y no acumula otra bitácora burocrática.

## La idea de la puerta externa, en una frase

**Vera no tiene una integración por proveedor.** Tiene una sola puerta —un
servidor [MCP](https://modelcontextprotocol.io/)—. Los clientes alojados reciben
una URL y completan OAuth; los clientes locales reciben cinco valores que Vera
calcula. Cambia la ceremonia del cliente, no el contrato del corpus.

Lo demás de este documento explica cómo llama cada cliente a esas piezas, cómo
se compone el contexto y qué hacer cuando no funciona.

## Inicio rápido desde Vera Desktop

1. Instala la [última versión de Vera Desktop](https://github.com/mediafranca/vera/releases/latest)
   y constituye la biblioteca. Para Lucienne, abre **Centro de Vera → Bibliotecario**;
   para otro agente o un runtime externo, abre **MCP**.
2. Si la IA corre en el mismo equipo, crea allí una credencial y usa la
   configuración local que Vera calcula.
3. Si la IA vive en Internet y acepta una URL MCP con bearer, activa **Vera
   Conecta**, espera el estado conectado y crea un acceso exclusivo para ese
   cliente.
4. Copia la URL y la credencial una sola vez al formulario del cliente. No
   guardes la credencial en notas, chats ni capturas.
5. Pide al cliente ejecutar `vera_quien_soy` y comprueba identidad y alcances
   antes de leer o escribir.

Conocer `conecta.mediafranca.net` o la URL pública de una instalación **no**
permite abrirla: el identificador enruta y la credencial autoriza. El corpus
permanece en el equipo y Vera Desktop debe estar conectado para responder.

---

## Paso 0 — ¿este servicio puede conectarse?

Lo que decide no es la marca. Es **dónde corre el cliente**.

| Dónde corre | ¿Se conecta hoy? | Cómo |
| --- | --- | --- |
| **En este equipo** — una app de escritorio o una CLI | Sí | [Caso A](#caso-a--el-cliente-corre-en-este-equipo) |
| **En otro equipo tuyo** de la tailnet | Sí | [Caso B](#caso-b--el-cliente-corre-en-otro-equipo) |
| **Cliente configurable desde cualquier red** | Sí | [Caso C](#caso-c--url-https-pública) |
| **En la nube del proveedor** — una pestaña del navegador | Sí, cuando admite conexiones MCP remotas con OAuth | [Clientes alojados](#clientes-alojados-mediante-oauth) |

Vera ofrece dos transportes para el mismo contrato: **stdio** dentro de casa y
**Streamable HTTP** en `https://vera.mediafranca.net/mcp`. La segunda dirección
es públicamente alcanzable, pero no anónima: exige una credencial bearer válida
antes de inicializar el protocolo.

La pregunta correcta ante un servicio nuevo es si acepta MCP por stdio, una URL
Streamable HTTP con bearer o el flujo OAuth 2.1 publicado por Vera.

Al día de hoy, aplicado a los servicios más habituales:

| Proveedor | Cliente que entra | Cliente que no |
| --- | --- | --- |
| Anthropic | Claude Code; conectores personalizados de Claude, Cowork y Desktop mediante OAuth | superficies sin conectores personalizados |
| OpenAI | Codex por HTTPS con bearer; ChatGPT y Dot mediante plugin personal y OAuth | superficies que no admitan plugins ni MCP |
| LM Studio | la app 0.3.17 o posterior, con un modelo capaz de usar herramientas | — |
| Google | Gemini CLI; aplicaciones personalizadas de Gemini mediante OAuth/DCR donde estén disponibles | cuentas o regiones sin esa función |
| Microsoft | VS Code / Copilot (`mcp.json`) | Copilot en el navegador |
| Mistral AI | Mistral AI Work mediante un conector MCP personalizado, si el plan lo habilita | superficies sin conectores personalizados |
| DeepSeek y otros modelos | cualquier **cliente** que los ejecute y admita MCP | el modelo o chat web, por sí solos |

Esta tabla envejece: los proveedores añaden y quitan clientes. La regla de
arriba —**dónde corre**— no envejece, y es la que conviene aplicar.

---

## Los cinco valores

Todo formulario local de «agregar servidor MCP por stdio» pide estos cinco, con
distintos nombres. Un archivo JSON los llama `type`, `command`, `args`, `env` y
`cwd`. Son lo mismo. ChatGPT no pertenece a este caso: necesita una URL HTTPS
de Streamable HTTP que sus servidores puedan alcanzar.

| Lo que te pide el formulario | Qué es | Valor |
| --- | --- | --- |
| **Tipo** · Transport · Type | Cómo se habla con el servidor | `stdio` (siempre, hoy) |
| **Comando** · Command · Comando para iniciar | El binario de Node, con ruta absoluta | `connect.command` |
| **Argumentos** · Args | Tres, en este orden | `connect.args` |
| **Directorio de trabajo** · cwd · Working directory | La raíz del repositorio | `connect.cwd` |
| **Variables de entorno** · env · Environment | Qué tiene que saber el proceso | [ver abajo](#las-variables-de-entorno) |

Dos avisos sobre las variantes:

- Algunos formularios piden **una sola línea de comando** en vez de comando y
  argumentos por separado. Entonces se pegan juntos, separados por espacios.
- Otros ofrecen «paso de variables de entorno»: heredar las del sistema. No hace
  falta. Vera necesita las suyas, declaradas explícitamente.

### Por qué la ruta de Node y no la palabra `node`

Porque el `PATH` del cliente no es el tuyo. Una app de escritorio lanzada desde
el menú no hereda lo que tu shell configuró, y `node` a secas falla con un
«command not found» que el cliente reporta como «el servidor MCP se cayó al
arrancar». La ruta absoluta no depende de nada.

Lo mismo con `cwd` y con la ruta de la puerta: absolutas siempre.

---

## De dónde se sacan los valores

**De la página «VERA: la puerta MCP»**, dentro de la aplicación, en la sección
«Cómo se enchufa una IA a esta Vera». Escribes ahí cómo se va a llamar la
conexión, eliges si el cliente corre aquí o en otro equipo, y la página dicta lo
que hay que pegar.

Esos valores **no están escritos: se calculan** de este despliegue —dónde está
el binario de Node, dónde está el repositorio, en qué puerto escucha Vera—. Una
prosa con la ruta y el puerto dentro mentiría con toda confianza el día de la
primera mudanza.

Si prefieres la terminal, salen del mismo sitio:

```sh
curl -s http://127.0.0.1:4173/mcp | jq .connect
```

```json
{
  "transport": "stdio",
  "command": "/usr/bin/node",
  "args": ["--experimental-strip-types", "--no-warnings",
           "/ruta/a/vera/packages/mcp/src/main.ts"],
  "cwd": "/ruta/a/vera",
  "url": "http://127.0.0.1:4173",
  "reachableAt": "https://vera.tu-tailnet.ts.net",
  "login": "usuario@equipo",
  "node": "v24.18.0",
  "present": true
}
```

`present: false` significa que la puerta no está donde se dice que está —el
repositorio se movió—. Los valores se calculan igual, pero no van a funcionar.

---

## Las variables de entorno

| Variable | Para qué | Por omisión |
| --- | --- | --- |
| `VERA_URL` | Dónde está la API | `http://127.0.0.1:4173` |
| `VERA_CLIENT` | Cómo se declara este cliente en el registro | `vera-mcp` |
| `VERA_TOKEN_FILE` | Archivo con el secreto de la credencial | — |
| `VERA_TOKEN` | El secreto, si el cliente no sabe pasar archivos | — |

- **`VERA_CLIENT` es la única decisión de las cinco.** Los demás valores son
  hechos del despliegue; éste es cómo va a aparecer esa IA en la tabla de
  conexiones y en el registro de exposición. Sin él, todas caen juntas en «sin
  declarar» y no hay forma de saber cuál leyó qué.
- **El secreto nunca va en los argumentos.** Los argumentos de un proceso los lee
  cualquiera con un `ps`. `VERA_TOKEN_FILE` antes que `VERA_TOKEN`, porque una
  variable de entorno se hereda a todo lo que el proceso lance y un archivo con
  permisos no.
- **Sin credencial se entra como el dueño.** Esa compatibilidad local todavía
  existe, pero no es una receta aceptable para agentes: atribuye a Herbert lo
  que leyó o escribió otro proceso. Para que una IA tenga identidad propia,
  [emítele una credencial](#emitir-una-credencial) y trata cualquier caída al
  dueño como un fallo de configuración.

---

## Caso A — el cliente corre en este equipo

La forma canónica, que la mayoría de los clientes acepta tal cual:

```json
{
  "mcpServers": {
    "vera": {
      "command": "/usr/bin/node",
      "args": ["--experimental-strip-types", "--no-warnings",
               "/ruta/a/vera/packages/mcp/src/main.ts"],
      "env": {
        "VERA_URL": "http://127.0.0.1:4173",
        "VERA_CLIENT": "como-se-llama-esta-conexion"
      }
    }
  }
}
```

Cambian el nombre del archivo y, en dos casos, el dialecto:

| Cliente | Dónde va | Diferencia |
| --- | --- | --- |
| Claude Code | ya está: el `.mcp.json` de la raíz lo declara | — |
| Claude Desktop | `claude_desktop_config.json` | ninguna |
| Gemini CLI | `~/.gemini/settings.json` | ninguna |
| Codex | `~/.codex/config.toml` | TOML, ver abajo |
| VS Code / Copilot | `.vscode/mcp.json` | la clave es `servers`, y lleva `"type": "stdio"` |

Para tener Vera en Claude Code fuera de este directorio:

```sh
claude mcp add vera --scope user -- \
  /usr/bin/node --experimental-strip-types --no-warnings \
  /ruta/a/vera/packages/mcp/src/main.ts
```

Y el mismo bloque en TOML, para Codex:

```toml
[mcp_servers.vera]
command = "/usr/bin/node"
args = ["--experimental-strip-types", "--no-warnings",
        "/ruta/a/vera/packages/mcp/src/main.ts"]
env = { VERA_URL = "http://127.0.0.1:4173", VERA_CLIENT = "codex" }
```

Ese bloque sólo muestra el dialecto TOML. Para usarlo, añade
`VERA_TOKEN_FILE = "/ruta/privada/vera-codex.token"` al `env`, o copia el bloque
completo que genera «VERA: Conexiones» después de crear la conexión. No dejes
Codex sin credencial.

**Vera tiene que estar corriendo** (`npm run serve`). El proceso de la puerta no
abre la base de datos: le pregunta a la API como cualquiera.

---

## Caso B — el cliente corre en otro equipo

Un portátil de la tailnet, con la IA instalada ahí y Vera aquí. Hay dos maneras,
y la buena no es la obvia.

**Lo que se hace:** que el cliente lance `ssh` y la puerta corra *aquí*, al lado
de Vera.

Para Codex, pega en `~/.codex/config.toml` el bloque TOML que dicta
«VERA: Conexiones». En esta instancia ya sale preparado para `codex-andrei`: la
credencial permanece cifrada en Alexei, se abre al iniciar la puerta y nunca se
copia a Andrei. `required = true` hace visible un fallo de conexión y
`default_tools_approval_mode = "auto"` evita una segunda confirmación por cada
escritura: el límite efectivo sigue siendo la concesión de Vera, que no ofrece
borrado.

Después ejecuta `codex mcp list` y, dentro de Codex, `/mcp`. La primera llamada
debe ser `vera_quien_soy` y responder `participant:codex`; cualquier otra
identidad es un fallo, no una conexión degradada.

```json
{
  "mcpServers": {
    "vera": {
      "command": "/usr/bin/ssh",
      "args": ["-q", "-o", "BatchMode=yes", "usuario@equipo",
               "VERA_CLIENT=mi-portatil /usr/bin/node --experimental-strip-types --no-warnings /ruta/a/vera/packages/mcp/src/main.ts"]
    }
  }
}
```

Nota que la parte remota es **una orden en una línea**, no un arreglo de
argumentos: un shell remoto recibe texto. Y que `VERA_URL` no aparece: el
proceso nace en la misma máquina que Vera, así que el loopback por omisión ya es
el correcto.

El JSON anterior sirve para clientes que lo esperan. Codex no usa ese formato:
su configuración vigente es TOML o `codex mcp add`.

**Lo que también funciona pero cuesta más:** tener el repositorio también en el
otro equipo y apuntar `VERA_URL` a `connect.reachableAt` —la dirección de
`tailscale serve`—. Entonces hay dos copias del código que mantener al día, y el
día que difieran fallará la que menos mires.

La página de la puerta dicta las dos formas, rellenas. `ssh` con `BatchMode=yes`
exige que la clave esté ya autorizada: un `ssh` que pide contraseña se cuelga sin
decir nada, porque nadie está mirando esa terminal.

---

## Caso C — URL HTTPS pública

Para Codex, Claude Code o cualquier cliente que acepte Streamable HTTP y bearer,
la puerta es:

```text
https://vera.mediafranca.net/mcp
```

Codex puede registrarla sin guardar el secreto en `config.toml`:

```sh
export VERA_CODEX_TOKEN='el secreto emitido para Codex'
codex mcp add vera --url https://vera.mediafranca.net/mcp \
  --bearer-token-env-var VERA_CODEX_TOKEN
```

La URL se alcanza desde cualquier red y no requiere Tailscale, SSH ni una copia
del repositorio. La credencial conserva la identidad y los mismos alcances que
en stdio. Una petición sin bearer o con una credencial retirada obtiene `401`
antes de ver el catálogo. Comprueba con `codex mcp list`, `/mcp` y
`vera_quien_soy`.

Claude Code puede guardar la referencia a una variable sin copiar el secreto al
archivo de configuración:

```sh
export VERA_CLAUDE_TOKEN='el secreto emitido para Claude'
claude mcp add-json --scope user vera \
  '{"type":"http","url":"https://vera.mediafranca.net/mcp","headers":{"Authorization":"Bearer ${VERA_CLAUDE_TOKEN}"}}'
```

Comprueba con `claude mcp list`, `claude mcp get vera`, `/mcp` y
`vera_quien_soy`. La respuesta debe ser la identidad propia de Claude, nunca
`participant:herbert`.

LM Studio 0.3.17 o posterior también acepta servidores MCP remotos. En
**Program → Install → Edit mcp.json**, añade una conexión con credencial propia:

```json
{
  "mcpServers": {
    "vera": {
      "url": "https://vera.mediafranca.net/mcp",
      "headers": {
        "Authorization": "Bearer <TOKEN_EXCLUSIVO_DE_LM_STUDIO>"
      }
    }
  }
}
```

LM Studio documenta el bearer literal y no documenta expansión de variables en
`headers`. Por eso esa credencial debe pertenecer sólo a LM Studio, el archivo
debe quedar con permisos restrictivos y no se debe compartir mediante un
deeplink —el secreto quedaría embebido en la URL—. Reinicia la integración,
elige un modelo capaz de llamar herramientas y pídele explícitamente ejecutar
`vera_quien_soy`; debe responder la identidad de LM Studio y sus alcances. Para
escribir, comprueba primero `vera_preparar_escritura` y luego una contribución
pequeña con `vera_escribir`.

En Alexei también puede declararse la puerta local `stdio` con `command`,
`args`, `env.VERA_URL`, `env.VERA_CLIENT` y `env.VERA_TOKEN_FILE`. Es la opción
más rápida y evita guardar el bearer en `mcp.json`; la pública corresponde a un
LM Studio remoto.

### Clientes alojados mediante OAuth

La puerta pública de esta instalación ya publica descubrimiento OAuth 2.1,
registro dinámico de clientes (DCR), PKCE S256 y los alcances `read`, `write` y
`discard` en:

```text
https://vera.mediafranca.net/mcp
```

Para un cliente alojado no se copia un bearer ni se conecta el computador
local. Se registra una conexión que apunta a esa URL y Vera concede una
identidad de agente mediante OAuth:

1. En **VERA: Conexiones**, crea o elige un participante de agente propio para
   ese cliente. No reutilices `participant:herbert` ni la identidad de la
   bibliotecaria residente.
2. En el cliente abre su formulario para agregar un servidor o conector MCP,
   pega la URL anterior y elige el flujo OAuth descubierto por el servidor.
3. En **Configuración → Atención** de Vera abre la solicitud viva. En el
   consentimiento, elige el participante del cliente y concede
   `read + write`. Deja `discard` fuera salvo que exista una necesidad
   destructiva independiente.
4. Termina la instalación en el servicio de IA y habilita Vera para la
   conversación o agente que la usará.
5. En una conversación nueva, pide ejecutar `vera_quien_soy`. Debe devolver la
   identidad del cliente y exactamente `read, write`; otra identidad o la
   presencia de `discard` es un fallo de configuración. Después prueba
   `vera_preparar_escritura` y una inscripción pequeña y reversible.

El cliente vive en la nube y puede usar conexiones instaladas y autorizadas
aunque el computador personal esté apagado. Conectar un computador, un canal de mensajes
y una conexión MCP son permisos separados. La conexión hace del cliente un
**agente externo participante**; no le entrega el oficio, el harness ni las
conversaciones de la bibliotecaria residente.

La revocación también tiene dos lados: retirar la concesión en
**VERA: Conexiones** corta el acceso al corpus; desconectar o desinstalar el
plugin en ChatGPT retira la conexión del producto. La primera conserva la
autoría histórica de lo que el agente ya escribió.

#### Dónde está el formulario en cada servicio

- **OpenAI — ChatGPT y Dot:** **Plugins → + → Add custom MCP server**; pega la
  URL, completa OAuth, crea el plugin y habilítalo en la conversación o Dot.
  Véanse el [servidor MCP personalizado](https://developers.openai.com/api/docs/guides/custom-mcp-server)
  y la [autenticación OAuth](https://developers.openai.com/plugins/build/auth).
- **Anthropic — Claude, Cowork y Desktop:** **Customize → Connectors → Add →
  Custom → Web**; pega la URL y usa la identidad publicada por Claude (CIMD),
  el registro automático (DCR) o un cliente OAuth propio. Véase
  [conectores personalizados](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).
- **Google — Gemini Apps:** **Settings → Connected Apps → Custom apps → Add**;
  pega la URL y elige DCR. Esta función depende de cuenta, región, idioma y
  configuración; Gemini pide confirmación humana para acciones de escritura.
  Véase [conectar aplicaciones personalizadas](https://support.google.com/gemini/answer/17209137).
- **Mistral AI — Work:** agrega un conector MCP personalizado, elige OAuth y
  concede funciones individualmente cuando el plan lo ofrezca. Véase
  [MCP Connectors](https://docs.mistral.ai/vibe/work/web/connectors).
- **DeepSeek y otros:** el nombre del modelo no basta. El recorrido sirve sólo
  cuando la aplicación que aloja el modelo admite servidores MCP remotos y
  OAuth. Si no ofrece ese formulario, se usa otro cliente compatible; Vera no
  inventa una integración por marca.

Los nombres de menú y la disponibilidad cambian antes que el protocolo. Ante
una interfaz distinta, busca siempre las mismas tres capacidades: URL MCP
remota, registro OAuth (CIMD o DCR) y confirmación de herramientas de escritura.

### Qué contexto recibe la IA —y qué puede comprobar la persona

Conectar Vera no vuelca el corpus ni entrega la conversación completa. El
cliente incorpora al contexto del modelo los nombres y esquemas de las
herramientas. Sólo cuando el modelo llama una herramienta cruza una petición
concreta; Vera la autentica, aplica el territorio del participante y devuelve
un resultado estructurado.

Para leer con criterio:

1. `vera_buscar` o `vera_consultar` localiza evidencia sin fingir que ya leyó
   la página completa.
2. `vera_leer_pagina` devuelve tramos con identificadores, sangría, autoría,
   revisión y cursor.
3. `vera_contexto` compone para una pregunta un recibo acotado: declara página
   de origen, bloques incluidos, razón de selección, presupuesto, omisiones y
   continuidad. No es una segunda memoria ni un resumen huérfano.
4. `GET /exposures` permite a la persona revisar qué identidad pidió contexto,
   desde qué superficie y cuánto recibió.

Lo que una persona lee como página, procedencia y revisión es lo mismo que la
máquina recibe como campos estables. Esa doble legibilidad evita dos ficciones:
que el modelo «vio Vera entera» y que un párrafo derivado equivale a su fuente.
La conversación o el prompt permanecen en el servicio de IA, salvo aquello que
el cliente envíe explícitamente como argumento de una herramienta.

Para escribir:

1. llama `vera_preparar_escritura` y lee las reglas vivas y la ontología;
2. relee los bloques que tocarás y conserva su revisión exacta;
3. usa `vera_escribir` o `vera_escribir_lote` para una intervención nueva e
   idempotente;
4. corrige o mueve sólo palabras propias con la revisión leída; para palabras
   ajenas usa `vera_proponer_edicion`, que deja la decisión a una persona;
5. trata `vera_descartar` como una capacidad distinta: exige `write + discard`,
   releer el subárbol y confirmar su cantidad exacta antes de retirar nada.

La especificación viva de estas acciones está en
[`specs/mcp-server.allium`](../specs/mcp-server.allium); la tabla operativa está
en [`packages/mcp/README.md`](../packages/mcp/README.md).

### Elegir transporte por su costo real

La puerta pública compra portabilidad, no velocidad local. Desde Alexei, treinta
llamadas consecutivas a `vera_quien_soy` dieron 12,3 ms de mediana y 14,8 ms de
p95 por `stdio`; por HTTPS pública dieron 293,2 ms y 487,6 ms. El costo está en
la vuelta TLS/Cloudflare. Por eso el bibliotecario y los clientes que viven junto a Vera
conservan el camino local; los clientes remotos usan HTTPS cuando evitar SSH,
Tailscale y una copia del repositorio compensa esa vuelta.

### Pendiente: instalarla y medirla en Andrei

No hace falta emitir otra credencial si se reutiliza la conexión «Codex en
Andrei»: su secreto ya fue emitido y está cifrado en Alexei como
`vera-codex.cred`. Cuando Andrei esté disponible, se descifra **una sola vez en
Alexei** y se transfiere por un canal directo; no se pega en una conversación,
un commit ni `config.toml`.

En Andrei, `VERA_CODEX_TOKEN` debe existir en el entorno desde el que se inicia
Codex. El registro sólo contiene el nombre de la variable:

```sh
codex mcp add vera --url https://vera.mediafranca.net/mcp \
  --bearer-token-env-var VERA_CODEX_TOKEN
```

Al terminar, `codex mcp list` y `/mcp` deben mostrar `vera`; la primera llamada
debe ser `vera_quien_soy` y responder `participant:codex`, con alcances `read` y
`write`. Un `401` significa que la variable no llegó, que el secreto está mal o
que la credencial fue retirada. La configuración SSH anterior se retira sólo
después de medir treinta lecturas y una escritura real, y sólo si identidad,
alcances y latencia resultan aceptables. La URL pública no es por sí sola una
razón para sacrificar el transporte persistente más rápido. Esta instalación
queda deliberadamente pendiente.

---

## Emitir una credencial

En la página «VERA: la puerta MCP», sección **«Conectar una IA»**:

1. **Nombre** — cómo la vas a reconocer: «Claude Desktop», «Mistral en el
   portátil».
2. **Se declara como** — el `VERA_CLIENT`. Se deriva del nombre, y se puede
   corregir.
3. **Qué se le permite** — «Sólo leer», «Escribe en lo suyo», «Todo» o
   «Personalizado», donde `read`, `write` y `discard` se eligen por separado.
4. **Clase que puede crear** — sólo si eliges «escribe en lo suyo»: la clase de
   página dentro de la cual queda cercada.

Vera admite al participante, emite la credencial y escribe la fila de la
conexión, todo junto. **El secreto se muestra una vez.** Guárdalo en un archivo
y apunta `VERA_TOKEN_FILE` ahí:

Los permisos de una credencial vigente pueden ampliarse o reducirse después en
**Accesos vigentes**, sin cambiar su secreto ni su participante. «Todo» es la
suma visible de leer, escribir y descartar; `discard` exige `write`. Revocar
sigue siendo el gesto para retirar la llave completa.

```sh
install -m 600 /dev/null ~/.config/vera/claude-desktop.token
# pegar el secreto dentro
```

Para una credencial nueva de Codex, abre [[VERA: Conexiones]], crea «Codex en
Andrei», elige los alcances `read` y `write`, y copia el secreto que Vera muestra
al terminar. El token no se calcula en Andrei ni se obtiene de la URL: Vera lo
genera aleatoriamente, guarda sólo su digest y nunca puede volver a mostrarlo.
Si se pierde, se revoca esa credencial y se emite otra.

```json
"env": {
  "VERA_CLIENT": "claude-desktop",
  "VERA_TOKEN_FILE": "/home/usuario/.config/vera/claude-desktop.token"
}
```

**La identidad sale de la credencial**, no del nombre del cliente. `VERA_CLIENT`
es algo que el cliente dice de sí mismo y Vera lo anota como tal; quién es de
verdad lo decide el secreto.

Sobre «escribe en lo suyo» —el cerco—: esa credencial sólo puede crear páginas de
la clase concedida y escribir dentro de las que ella misma creó, y **no puede
borrar nada**; para pedir que algo se vaya le escribe la propiedad `por borrar`
con el motivo, y una persona decide. El cerco se comprueba en `POST /operations`,
que es la única puerta de escritura, y no en la herramienta MCP: un límite que
sólo comprueba la herramienta es una sugerencia dirigida a quien ya decidió
obedecerla. Ver [`confined-writing.allium`](../specs/confined-writing.allium).

---

## Comprobar que quedó

1. **Desde la IA**, pídele que llame a `vera_quien_soy`. Contesta con qué
   identidad entró y con qué alcances. Si dice el nombre del dueño y esperabas el
   de la IA, la credencial no está llegando.
2. **Desde Vera**, la página de la puerta muestra la conexión con su última
   lectura y cuánta memoria se llevó. Lo que sale en «Sin declarar» es alguien
   que entró sin `VERA_CLIENT`.
3. **El registro compacto** está en `GET /exposures`: muestra quién leyó, desde
   qué cliente y superficie, cuántos elementos de contexto recibió y cuánto
   pesó la respuesta. Se filtra por participante y período; no duplica cada
   bloque leído.

---

## Cuando no funciona

| Síntoma | Causa habitual |
| --- | --- |
| «El servidor se cerró al arrancar» | `node` sin ruta absoluta: el `PATH` del cliente no es el de tu shell |
| «no hay nadie escuchando en http://127.0.0.1:4173» | Vera no está corriendo, o escucha en otro puerto |
| Arranca y no ofrece herramientas | Faltan `--experimental-strip-types` y `--no-warnings`; sin el segundo, el aviso de Node en la salida de error se lee como un fallo |
| Rutas relativas que a veces van | El cliente lanza el proceso desde su propio directorio. Todo absoluto |
| Todas las lecturas salen a nombre del dueño | No hay credencial, o `VERA_TOKEN_FILE` apunta a un archivo que el proceso no puede leer |
| Todo cae en «sin declarar» | Falta `VERA_CLIENT` |
| Por ssh se cuelga sin decir nada | La clave no está autorizada y `BatchMode=yes` está esperando una contraseña que nadie va a escribir |

---

## Límites y condiciones

Dicho aparte para no confundir la puerta construida con capacidades que dependen
del cliente o de la forma de despliegue.

- **OAuth corresponde al transporte HTTP.** Los clientes `stdio` usan una
  credencial entregada por archivo o entorno; no deben abrir un navegador ni
  intentar OAuth dentro del proceso local.
- **La disponibilidad del formulario pertenece al proveedor.** OpenAI,
  Anthropic, Google y Mistral AI lo exponen en productos y planes distintos. Un
  modelo compatible no garantiza que su chat web permita agregar servidores
  MCP. Las restricciones vigentes se comprueban en su documentación oficial.
- **La IA no recibe autoridad humana ni el corpus completo.** Cada token resuelve
  a un participante agente y cada lectura queda limitada por su territorio. Una
  conexión no hereda las conversaciones, el oficio ni los secretos de la
  bibliotecaria residente.
- **Publicar toda Vera con Tailscale Funnel.** Sigue siendo un error: M5 expone
  únicamente `/mcp` mediante el frente HTTPS existente. La aplicación privada,
  `POST /operations` y el resto de la API no forman parte de esa puerta.
- **Una puerta pública sin montar un túnel a mano.** El caso C de este documento
  asume un frente HTTPS ya configurado, como el de esta instancia. El producto
  complementario [Vera Conecta](https://vera.mediafranca.net/vera-conecta/)
  construye ese mismo camino sin abrir puertos, sin IP pública y sin instalar
  Tailscale. Será la opción predeterminada para quien no quiere operar su propio
  túnel. El relay comunitario opera en
  [`https://conecta.mediafranca.net`](https://conecta.mediafranca.net) y el
  recorrido Desktop → relay → MCP local está probado extremo a extremo. Cada
  cliente recibe una credencial propia y revocable; conocer la URL pública de
  una instalación no concede acceso.

---

## Ver también

- [`specs/mcp-server.allium`](../specs/mcp-server.allium) — la spec que gobierna
  la puerta. Manda ella si algo de aquí la contradice.
- [`specs/confined-writing.allium`](../specs/confined-writing.allium) — el cerco.
- [`packages/mcp/README.md`](../packages/mcp/README.md) — las herramientas, una
  por una.
- [`docs/exponer-vera.md`](exponer-vera.md) — la misma pregunta para Vera entera:
  privado, público de lectura, público de acceso, y qué exige cada uno.
- [`docs/portabilidad.md`](portabilidad.md) — levantar una instancia propia y
  exponerla con Tailscale.
- [Vera Conecta](https://vera.mediafranca.net/vera-conecta/) — explicación,
  filosofía y guía del puente compartido para clientes MCP sin túnel propio.
- [Repositorio Vera Conecta](https://github.com/mediafranca/vera-conecta) —
  código, especificaciones y operación del relay. En desarrollo.
