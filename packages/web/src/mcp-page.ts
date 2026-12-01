// La página rectora de conexiones, leída como panel humano.
//
// Una fila por conexión, y dos mitades en cada fila: a la izquierda lo que se
// decidió —cómo se llama, cómo se declara el cliente, con qué identidad debería
// entrar, qué se le concede—, a la derecha lo que pasó —con qué identidad entró
// de verdad, cuándo leyó por última vez, cuánto se llevó—.
//
// Las de la izquierda se corrigen pulsándolas y escriben en el bloque del que
// salieron. Las de la derecha no se tocan: salen del registro de exposición y no
// son decisiones, son hechos. Que estén en la misma fila es el motivo de que la
// página exista: hoy tres conexiones declaran un cliente y leen como el dueño,
// y eso sólo se ve poniendo las dos columnas juntas.
//
// Ver packages/server/src/mcp-page.ts y specs/mcp-server.allium.

import {
  api,
  type Change,
  type CredentialView,
  type DiscardDecision,
  type DiscardRequest,
  type MCPConnect,
  type MCPConnection,
  type OperationReviewProposal,
  type SeenClient,
} from './api.ts';
import { veraConfirm } from './confirm-dialog.ts';
import { cellIn, editableCell, observedCell, rowIn, section } from './table.ts';
import { when } from './dates.ts';

/** ¿Esta página gobierna las conexiones externas? */
export function isConnectionsPage(properties: readonly { key: string; value: string }[]): boolean {
  return properties.some(
    (one) => one.key === 'special-kind' && one.value.trim().toLowerCase() === 'connections',
  );
}

export type Write = (change: Change) => Promise<boolean>;

export type MCPClientKind = 'codex' | 'chatgpt' | 'claude' | 'generic';

export interface CodexVisualRecipe {
  name: 'vera';
  transport: 'HTTP secuenciable';
  url: string;
  bearerTokenEnvironmentVariable: '';
  headers: readonly { name: string; value: string }[];
  environmentHeaders: readonly [];
}

export interface MCPClientRecipe {
  recipe: string;
  tokenSeparate: boolean;
  /** Salida adicional y portable; nunca reemplaza la receta específica. */
  genericRecipe: string;
  visual?: CodexVisualRecipe;
}

/**
 * La receta que realmente acepta cada cliente remoto.
 *
 * Codex no debe llevar el secreto literal en config.toml: puede leerlo desde
 * una variable de entorno. ChatGPT no acepta este bearer fijo y por eso recibe
 * una negativa explícita, no una receta que parece válida. El JSON genérico
 * sigue siendo útil para Claude y otros clientes compatibles con mcpServers.
 */
export function clientRecipe(
  kind: MCPClientKind,
  url: string,
  client: string,
  token: string,
): MCPClientRecipe {
  if (kind === 'codex') {
    return {
      recipe: [
        '[mcp_servers.vera]',
        `url = ${JSON.stringify(url)}`,
        'bearer_token_env_var = "VERA_MCP_TOKEN"',
        `http_headers = { "X-Vera-Client" = ${JSON.stringify(client)} }`,
      ].join('\n'),
      tokenSeparate: true,
      genericRecipe: genericPublicLaunch(url, client, token),
      visual: {
        name: 'vera',
        transport: 'HTTP secuenciable',
        url,
        bearerTokenEnvironmentVariable: '',
        headers: [
          { name: 'Authorization', value: `Bearer ${token}` },
          { name: 'X-Vera-Client', value: client },
        ],
        environmentHeaders: [],
      },
    };
  }
  if (kind === 'chatgpt') {
    return {
      recipe: [
        'ChatGPT no puede presentar esta credencial Bearer fija.',
        `El endpoint de Vera es ${url}, pero necesita OAuth 2.1 o Secure MCP Tunnel.`,
        'No pegues el token: ChatGPT no lo enviará.',
      ].join('\n'),
      tokenSeparate: false,
      genericRecipe: genericPublicLaunch(url, client, token),
    };
  }
  return {
    recipe: publicLaunch(url, client, token),
    tokenSeparate: false,
    genericRecipe: genericPublicLaunch(url, client, token),
  };
}

/** Un estado que no confunde autorización con presencia en línea. */
export function credentialState(
  credential: Pick<CredentialView, 'status' | 'lastUsedAt'>,
): { label: string; tone: 'good' | 'quiet' | 'off' } {
  if (credential.status === 'revoked') return { label: 'revocada', tone: 'off' };
  if (credential.lastUsedAt === null) return { label: 'activa · nunca usada', tone: 'quiet' };
  return { label: `activa · usada ${when(credential.lastUsedAt)}`, tone: 'good' };
}

/** La pantalla cotidiana enseña puertas que todavía pueden abrirse, no el archivo de seguridad. */
export function visibleCredentials(credentials: readonly CredentialView[]): CredentialView[] {
  return credentials.filter((credential) => credential.status === 'active');
}

interface DesktopConectaClient {
  principalId: string;
  label: string;
  status: string;
  scopes: string[];
  expiresAt: string | null;
}

interface DesktopConectaInvitation {
  principalId: string;
  label: string;
  mcpUrl: string;
  token: string;
  scopes: string[];
  expiresAt: string;
}

interface DesktopConectaBridge {
  status(): Promise<{ status: string; installationId: string | null; secureStorage: boolean; error?: string }>;
  pair(url: string): Promise<{ installationId: string }>;
  forget(): Promise<void>;
  clients(): Promise<DesktopConectaClient[]>;
  authorizeClient(label: string, scopes: string[]): Promise<DesktopConectaInvitation>;
  revokeClient(principalId: string): Promise<void>;
}

async function conectaClientsSection(
  host: HTMLElement,
  bridge: DesktopConectaBridge,
  notify: (message: string) => void,
): Promise<void> {
  const heading = document.createElement('h3');
  heading.className = 'governing-title';
  heading.textContent = 'Autorizar una IA remota';
  const note = document.createElement('p');
  note.className = 'governing-note';
  note.textContent =
    'Esta invitación funciona con clientes que admiten una cabecera Bearer, como Claude. ' +
    'El secreto se muestra una sola vez y puede revocarse aquí sin desconectar las demás IAs.';
  const form = document.createElement('div');
  form.className = 'connect-new';
  const label = document.createElement('label');
  label.className = 'connect-field';
  const labelCaption = document.createElement('span');
  labelCaption.textContent = 'Nombre reconocible';
  const name = document.createElement('input');
  name.type = 'text';
  name.placeholder = 'Claude en mi cuenta';
  label.append(labelCaption, name);
  const scopes = ['read', 'write', 'delete'].map((scope) => {
    const choice = document.createElement('label');
    choice.className = 'conecta-scope';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = scope;
    input.checked = scope === 'read';
    choice.append(input, scope === 'read' ? 'leer' : scope === 'write' ? 'escribir' : 'borrar lo propio');
    return { scope, choice, input };
  });
  const authorize = document.createElement('button');
  authorize.type = 'button';
  authorize.className = 'connect-copy connect-primary';
  authorize.textContent = 'autorizar';
  form.append(label, ...scopes.map((one) => one.choice), authorize);
  const born = document.createElement('div');
  born.className = 'connect-born';
  const listing = document.createElement('div');
  listing.className = 'conecta-clients';
  host.append(heading, note, form, born, listing);

  const renderList = async (): Promise<void> => {
    const clients = (await bridge.clients()).filter(
      (client) => !['revocado', 'revoked'].includes(client.status.toLowerCase()),
    );
    listing.replaceChildren();
    const title = document.createElement('h4');
    title.textContent = 'Accesos remotos';
    listing.append(title);
    if (clients.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'governing-note';
      empty.textContent = 'Todavía no hay IAs autorizadas por Conecta.';
      listing.append(empty);
      return;
    }
    for (const client of clients) {
      const row = document.createElement('div');
      row.className = 'conecta-client-row';
      const identity = document.createElement('span');
      identity.textContent = `${client.label} · ${client.scopes.join(', ')} · ${client.status}`;
      const revoke = document.createElement('button');
      revoke.type = 'button';
      revoke.className = 'connect-copy';
      revoke.textContent = 'revocar';
      revoke.disabled = !['pendiente', 'autorizado', 'credencial_vencida'].includes(client.status);
      revoke.addEventListener('click', () => {
        revoke.disabled = true;
        void bridge.revokeClient(client.principalId).then(
          () => renderList(),
          (error: Error) => { revoke.disabled = false; notify(error.message); },
        );
      });
      row.append(identity, revoke);
      listing.append(row);
    }
  };

  authorize.addEventListener('click', () => {
    const granted = scopes.filter((one) => one.input.checked).map((one) => one.scope);
    authorize.disabled = true;
    void bridge.authorizeClient(name.value, granted).then(
      (invitation) => {
        born.replaceChildren();
        const warning = document.createElement('p');
        warning.className = 'governing-note';
        warning.textContent = `Copia ahora la conexión de «${invitation.label}». El bearer no volverá a mostrarse.`;
        const value = document.createElement('pre');
        value.className = 'connect-json';
        const code = document.createElement('code');
        code.textContent = `${invitation.mcpUrl}\nAuthorization: Bearer ${invitation.token}`;
        value.append(code);
        const copy = document.createElement('button');
        copy.type = 'button';
        copy.className = 'connect-copy';
        copy.textContent = 'copiar';
        copy.addEventListener('click', () => {
          void navigator.clipboard?.writeText(code.textContent ?? '').then(() => (copy.textContent = 'copiado'));
        });
        born.append(warning, value, copy);
        authorize.disabled = false;
        void renderList();
      },
      (error: Error) => { authorize.disabled = false; notify(error.message); },
    );
  });

  await renderList();
}

/** Cuánta memoria se llevó, en unidades que una persona puede pesar. */
function weigh(characters: number): string {
  if (characters <= 0) return '—';
  if (characters < 10_000) return `${characters} caracteres`;
  const pages = characters / 2_000;
  return pages < 10
    ? `≈${pages.toFixed(1)} páginas de texto`
    : `≈${Math.round(pages)} páginas de texto`;
}

/**
 * Cómo se dice un cliente en una celda.
 *
 * Un `user-agent` entero son ciento veinte caracteres de los que sirven cuatro.
 * Se reduce a qué programa es y dónde corre, que es lo que uno necesita para
 * reconocer si esa lectura fue suya. Lo que no se reconozca viaja tal cual y
 * recortado: preferible una cadena fea que una conexión escondida detrás de un
 * «otro».
 */
export function shortClient(said: string | null): string {
  if (said === null || said.trim() === '') return 'no dijo nada';
  if (!said.startsWith('Mozilla/')) return said.length > 28 ? `${said.slice(0, 27)}…` : said;
  const where = /Macintosh/.test(said)
    ? 'Mac'
    : /Windows/.test(said)
      ? 'Windows'
      : /Android/.test(said)
        ? 'Android'
        : /iPhone|iPad/.test(said)
          ? 'iOS'
          : /Linux/.test(said)
            ? 'Linux'
            : '';
  const what = /Firefox/.test(said)
    ? 'Firefox'
    : /Edg\//.test(said)
      ? 'Edge'
      : /Chrome/.test(said)
        ? 'Chrome'
        : /Safari/.test(said)
          ? 'Safari'
          : 'navegador';
  return where === '' ? what : `${what} en ${where}`;
}

/** Cuántas veces ha leído y cuándo fue la última, en una celda. */
function reading(seen: SeenClient | null): string {
  if (seen === null) return '';
  const times = seen.deliveries === 1 ? '1 vez' : `${seen.deliveries} veces`;
  return `${times} · ${when(seen.lastAt)}`;
}

/**
 * La configuración de un cliente que corre en otro equipo, dictada entera.
 *
 * El cliente lanza `ssh` y la puerta corre aquí, al lado de VERA: no hay una
 * segunda copia del repositorio que mantener al día en cada equipo desde el que
 * se lea, y `VERA_URL` no aparece porque el loopback por omisión ya es el
 * correcto cuando el proceso nace en esta máquina.
 *
 * La línea remota es la misma que se lanzaría aquí, con el nombre del cliente
 * delante: un shell remoto recibe una orden y no un arreglo de argumentos. Se
 * arma de `command` y `args` en vez de volver a escribir las banderas, para que
 * cambiar cómo arranca la puerta cambie las dos formas a la vez.
 *
 * `/usr/bin/ssh` es lo único de aquí que no es un hecho de este despliegue: es
 * la ruta en el otro equipo, y es la misma en macOS y en Linux.
 */
export function remoteLaunch(connect: MCPConnect, client: string): string {
  const credential = connect.remoteCredential?.client === client ? connect.remoteCredential : null;
  const shellWord = (word: string): string => `'${word.replaceAll("'", `'"'"'`)}'`;
  const remote = [
    `VERA_CLIENT=${shellWord(client)}`,
    ...(credential === null
      ? []
      : [
          `VERA_SYSTEMD_CREDENTIAL_FILE=${shellWord(credential.file)}`,
          `VERA_SYSTEMD_CREDENTIAL_NAME=${shellWord(credential.name)}`,
        ]),
    shellWord(connect.command),
    ...connect.args.map(shellWord),
  ].join(' ');
  const args = ['-q', '-o', 'BatchMode=yes', connect.login, remote];

  if (client.toLowerCase().includes('codex')) {
    return [
      '[mcp_servers.vera]',
      'command = "/usr/bin/ssh"',
      `args = [${args.map((part) => JSON.stringify(part)).join(', ')}]`,
      'startup_timeout_sec = 20',
      'tool_timeout_sec = 60',
      'required = true',
      'default_tools_approval_mode = "auto"',
    ].join('\n');
  }

  return JSON.stringify({ mcpServers: { vera: { command: '/usr/bin/ssh', args } } }, null, 2);
}

/** Configuración JSON para un cliente MCP que entra por HTTPS. */
export function publicLaunch(url: string, client: string, token: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        vera: {
          url,
          headers: {
            Authorization: `Bearer ${token}`,
            'X-Vera-Client': client,
          },
        },
      },
    },
    null,
    2,
  );
}

/** JSON interoperable adicional para clientes que aceptan `mcpServers`. */
export function genericPublicLaunch(url: string, client: string, token: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        vera: {
          serverUrl: url,
          headers: {
            Authorization: `Bearer ${token}`,
            'X-Vera-Client': client,
          },
          timeoutSeconds: 60,
        },
      },
    },
    null,
    2,
  );
}

/**
 * Los datos con que se enchufa una IA, listos para pegar en su formulario.
 *
 * Todos los «agregar servidor MCP» piden lo mismo con nombres distintos: tipo,
 * comando, argumentos, variables de entorno y directorio de trabajo. Hasta ahora
 * eso vivía en `packages/mcp/README.md`, o sea fuera de VERA: había que salirse
 * de la aplicación y abrir un archivo del repositorio para saber qué pegar.
 *
 * No se escriben: se calculan de este despliegue. Una prosa con la ruta y el
 * puerto dentro mentiría con toda confianza el día que se mueva cualquiera de
 * los dos.
 */
function connectPanel(
  connect: MCPConnect,
  host: HTMLElement,
  openGuide?: (title: string) => void,
): void {
  const heading = document.createElement('h3');
  heading.className = 'governing-title';
  heading.textContent = 'Cómo se enchufa una IA a esta Vera';
  host.append(heading);

  const note = document.createElement('p');
  note.className = 'governing-note';
  note.textContent = connect.present
    ? 'Esto es lo que pide cualquier formulario de «agregar servidor MCP», con los ' +
      'valores de este equipo. El tipo es stdio: no hay una dirección que pegar, el ' +
      'cliente lanza un proceso y le habla. Por eso sólo sirve para una IA que corra ' +
      'en un equipo tuyo.'
    : 'No se encontró la puerta donde debería estar. Estos valores están calculados ' +
      'igual, pero antes de pegarlos hay que comprobar que el repositorio está donde ' +
      'dice.';
  host.append(note);

  /*
   * La configuración concreta y la explicación larga son dos escalas distintas.
   * Las guías viven como páginas ordinarias —se enlazan, se buscan y se editan—,
   * pero tienen que estar a la vista justo aquí, donde alguien está intentando
   * conectar un cliente, no varios metros más abajo entre los bloques fuente.
   */
  const guides = document.createElement('nav');
  guides.className = 'connect-guides';
  guides.setAttribute('aria-label', 'guías para conectar inteligencias artificiales');
  const guideHeading = document.createElement('strong');
  guideHeading.textContent = 'Instrucciones por proveedor';
  const guideList = document.createElement('ul');
  for (const [title, label] of [
    ['VERA — conectar OpenAI por MCP', 'OpenAI · Codex y ChatGPT'],
    ['VERA — conectar Claude por MCP', 'Anthropic · Claude Code por HTTPS o stdio'],
    ['VERA — conectar LM Studio por MCP', 'LM Studio · modelos locales por HTTPS o stdio'],
    ['VERA — conectar Gemini por MCP', 'Google · Gemini CLI'],
  ] as const) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = `/p/${encodeURIComponent(title)}`;
    link.textContent = label;
    if (openGuide !== undefined) {
      link.addEventListener('click', (event) => {
        event.preventDefault();
        openGuide(title);
      });
    }
    item.append(link);
    guideList.append(item);
  }
  guides.append(guideHeading, guideList);
  host.append(guides);

  /*
   * El nombre del cliente, una sola vez y arriba del todo.
   *
   * De todo lo que hay en este panel es lo único que es una decisión: los demás
   * valores son hechos de este despliegue. Y es la decisión que gobierna las dos
   * formas de conectarse, así que estaba mal dentro de la lista de una de ellas.
   * Es cómo va a aparecer esa IA en la tabla de abajo y en el registro de
   * exposición; sin él caen todas juntas en «sin declarar».
   */
  const decided = document.createElement('p');
  decided.className = 'connect-decision';
  const label = document.createElement('label');
  label.textContent = 'Cómo se declara este cliente';
  const field = document.createElement('input');
  field.type = 'text';
  field.className = 'connect-client';
  field.value = connect.remoteCredential?.client ?? 'claude-desktop';
  field.setAttribute('aria-label', 'cómo se va a llamar esta conexión');
  field.placeholder = 'nombre de la conexión';
  label.append(field);
  decided.append(label);
  host.append(decided);

  /*
   * Dónde corre el cliente, que decide qué hay que pegar.
   *
   * Los dos casos no se diferencian en un valor sino en la forma entera: en este
   * equipo se dicta un comando con sus argumentos, y en otro equipo se dicta una
   * orden que abre una tubería hasta aquí. Ofrecer sólo el primero y explicar el
   * segundo en prosa —que es lo que había— deja a quien está en el portátil
   * traduciendo a mano una configuración que nadie comprobó.
   */
  const chooser = document.createElement('fieldset');
  chooser.className = 'connect-where';
  const legend = document.createElement('legend');
  legend.textContent = 'Dónde corre el cliente';
  chooser.append(legend);

  const here = document.createElement('div');
  const there = document.createElement('div');

  const option = (value: string, text: string, first: boolean): HTMLInputElement => {
    const wrap = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'connect-where';
    radio.value = value;
    radio.checked = first;
    const said = document.createElement('span');
    said.textContent = text;
    wrap.append(radio, said);
    chooser.append(wrap);
    return radio;
  };

  const onHere = option('here', 'este equipo', true);
  option('there', 'otro equipo', false);
  const settleWhere = (): void => {
    here.hidden = !onHere.checked;
    there.hidden = onHere.checked;
  };
  chooser.addEventListener('change', settleWhere);
  host.append(chooser, here, there);

  const list = document.createElement('dl');
  list.className = 'connect';
  here.append(list);

  /*
   * Un renglón por campo del formulario, con su valor copiable.
   *
   * Copiar y no seleccionar a mano: una ruta absoluta con banderas dentro se
   * copia mal a ojo, y un argumento perdido se manifiesta como «el servidor no
   * arrancó», que no dice nada sobre qué falta.
   */
  const row = (label: string, value: string, says?: string): HTMLElement => {
    const key = document.createElement('dt');
    key.textContent = label;
    const held = document.createElement('dd');

    const text = document.createElement('code');
    text.className = 'connect-value';
    text.textContent = value;
    held.append(text);

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'connect-copy';
    copy.textContent = 'copiar';
    copy.setAttribute('aria-label', `copiar ${label}`);
    copy.addEventListener('click', () => {
      void navigator.clipboard?.writeText(value).then(
        () => {
          copy.textContent = 'copiado';
          window.setTimeout(() => (copy.textContent = 'copiar'), 1500);
        },
        () => (copy.textContent = 'no se pudo'),
      );
    });
    held.append(copy);

    if (says !== undefined) {
      const aside = document.createElement('span');
      aside.className = 'connect-says';
      aside.textContent = says;
      held.append(aside);
    }

    list.append(key, held);
    return held;
  };

  row('Tipo', connect.transport, 'no es una URL: es un proceso que el cliente lanza');
  row('Comando', connect.command, `node ${connect.node}, por su ruta entera para no depender del PATH`);
  row('Argumentos', connect.args.join(' '));
  row('Directorio de trabajo', connect.cwd);

  const named = document.createElement('dt');
  named.textContent = 'Variables de entorno';
  const values = document.createElement('dd');

  const env = document.createElement('code');
  env.className = 'connect-value';

  const copyEnv = document.createElement('button');
  copyEnv.type = 'button';
  copyEnv.className = 'connect-copy';
  copyEnv.textContent = 'copiar';

  copyEnv.addEventListener('click', () => {
    void navigator.clipboard?.writeText(env.textContent ?? '').then(() => {
      copyEnv.textContent = 'copiado';
      window.setTimeout(() => (copyEnv.textContent = 'copiar'), 1500);
    });
  });

  values.append(env, copyEnv);
  list.append(named, values);

  /*
   * Y para el otro equipo, la configuración entera y no un valor que cambiar.
   *
   * Antes esto era un párrafo que decía «cambia VERA_URL por tal cosa», y era
   * cierto y no alcanzaba: en el otro equipo el comando, los argumentos y el
   * directorio de trabajo también son otros, porque nombran rutas de aquí. Quien
   * lo leía se llevaba una configuración que sólo estaba corregida en un tercio.
   *
   * Lo que se dicta es el arranque por tubería: el cliente lanza `ssh` y la
   * puerta corre aquí, al lado de Vera. Así no hay una segunda copia del
   * repositorio que mantener al día en cada equipo desde el que se lea, y
   * `VERA_URL` no aparece porque el loopback por omisión ya es el correcto.
   *
   * La otra manera —el repositorio también allí, apuntando a la dirección
   * alcanzable— sigue existiendo y se dice debajo, sin dictarla: sus rutas son
   * del otro equipo y este proceso no las conoce. Dictar lo que no se sabe es
   * exactamente lo que esta página existe para no hacer.
   */
  const remote = document.createElement('pre');
  remote.className = 'connect-json';
  const remoteCode = document.createElement('code');
  remote.append(remoteCode);

  const copyRemote = document.createElement('button');
  copyRemote.type = 'button';
  copyRemote.className = 'connect-copy';
  copyRemote.textContent = 'copiar';
  copyRemote.addEventListener('click', () => {
    void navigator.clipboard?.writeText(remoteCode.textContent ?? '').then(() => {
      copyRemote.textContent = 'copiado';
      window.setTimeout(() => (copyRemote.textContent = 'copiar'), 1500);
    });
  });

  /** Los dos bloques copiables se rehacen con el nombre del cliente. */
  const settle = (): void => {
    const client = field.value.trim() === '' ? 'vera-mcp' : field.value.trim();
    env.textContent = `VERA_URL=${connect.url}\nVERA_CLIENT=${client}`;
    remoteCode.textContent = remoteLaunch(connect, client);
  };
  settle();
  field.addEventListener('input', settle);

  const remoteSays = document.createElement('p');
  remoteSays.className = 'governing-note';
  remoteSays.textContent =
    `El cliente abre una tubería hasta ${connect.login} y la puerta corre aquí, así que ` +
    'no hay nada que instalar ni que mantener al día en el otro equipo. Para que funcione ' +
    'tiene que poder entrar por ssh sin escribir una contraseña: `BatchMode=yes` hace que ' +
    'falle en vez de quedarse esperando delante de una app que no tiene dónde preguntarla. ' +
    'Eso es lo único de aquí que este equipo no puede comprobar, porque se comprueba desde ' +
    'el otro. Si el nombre contiene «codex», el bloque sale en TOML nativo y la conexión ' +
    'queda requerida durante la sesión y sin confirmaciones redundantes.';
  there.append(remote, copyRemote, remoteSays);

  const sshPath = document.createElement('p');
  sshPath.className = 'governing-note';
  sshPath.textContent =
    'La ruta de ssh es la del otro equipo y no la de éste, así que es el único valor de ' +
    'este panel que no es un hecho de este despliegue. `/usr/bin/ssh` es donde vive en ' +
    'macOS y en Linux; en Windows hay que cambiarla.';
  there.append(sshPath);

  const other = document.createElement('p');
  other.className = 'governing-note';
  other.textContent =
    connect.reachableAt === null
      ? 'La otra manera es tener el repositorio y node también en ese equipo y apuntar ' +
        'VERA_URL a la dirección por la que se alcanza éste. Este despliegue no la tiene ' +
        'declarada (VERA_REACHABLE_AT en .env), así que no se puede dictar.'
      : `La otra manera es tener el repositorio y node también en ese equipo, con las rutas ` +
        `de allí, y VERA_URL=${connect.reachableAt}, que es por donde se alcanza esta Vera ` +
        'desde la tailnet. Se mantienen dos copias del código a cambio de no depender de ssh.';
  there.append(other);

  const http = document.createElement('p');
  http.className = 'governing-note';
  http.textContent = connect.publicMcp === null
    ? 'Esta Vera todavía no tiene una puerta HTTPS pública.'
    : `La puerta HTTPS de este despliegue es ${connect.publicMcp}. Al crear una conexión abajo, ` +
      'Vera genera el JSON completo con esa dirección, la identidad del cliente y su credencial. ' +
      'Cuando VERA Conecta reemplace la dirección directa, este mismo generador entregará la nueva ' +
      'URL: no habrá una segunda receta que actualizar.';
  host.append(http);

  settleWhere();
}

export async function renderConnections(
  write: Write,
  notify: (message: string) => void,
  openGuide?: (title: string) => void,
): Promise<{ element: HTMLElement; declaring: Set<string> } | null> {
  const door = await api.mcp().catch(() => null);
  if (door === null || door.id === null) return null;

  const element = document.createElement('div');
  element.className = 'governing-tables';

  const heading = document.createElement('h2');
  heading.textContent = 'Conectar aplicaciones a Vera';
  element.append(heading);

  const intro = document.createElement('p');
  intro.className = 'governing-note';
  intro.textContent =
    'Autoriza sólo lo que necesitas. Cada aplicación recibe su propia llave y puedes retirarla sin afectar las demás.';
  const origin = document.createElement('p');
  origin.className = 'connection-origin';
  origin.append('Esta instancia: ');
  const originCode = document.createElement('code');
  originCode.textContent = window.location.origin;
  origin.append(originCode);
  element.append(intro, origin);

  const captures = document.createElement('h3');
  captures.className = 'governing-title';
  captures.textContent = 'Capturar desde el navegador';
  const capturesNote = document.createElement('p');
  capturesNote.className = 'governing-note';
  capturesNote.textContent =
    'Vera Clip sólo puede depositar capturas. La autorización usa automáticamente la dirección de esta instancia.';
  element.append(captures, capturesNote);
  captureConnectForm(element, notify);

  const conversational = document.createElement('h3');
  conversational.className = 'governing-title';
  conversational.textContent = 'Conectar una IA o cliente MCP';
  element.append(conversational);

  connectForm(element, door.connect ?? null, notify);
  await credentialsSection(element, notify);

  const review = document.createElement('section');
  review.className = 'connection-proposals';
  element.append(review);
  const renderProposals = (proposals: readonly OperationReviewProposal[]): void => {
    review.replaceChildren();
    const heading = document.createElement('h3'); heading.className = 'governing-title';
    const pending = proposals.filter((proposal) => proposal.status === 'awaiting_review');
    const accepted = proposals.filter((proposal) => proposal.status === 'accepted').slice(0, 12);
    heading.textContent = `Propuestas por revisar · ${pending.length}`;
    const note = document.createElement('p'); note.className = 'governing-note';
    note.textContent = 'Nada de esta lista cambia el corpus hasta que lo aceptes. Aceptar vuelve a comprobar la revisión que leyó el agente; una aceptación puede revertirse mientras nadie haya vuelto a editar el bloque.';
    review.append(heading, note);
    if (pending.length === 0) {
      const empty = document.createElement('p'); empty.className = 'governing-note';
      empty.textContent = 'No hay propuestas pendientes.'; review.append(empty);
    }
    for (const proposal of pending) {
      const card = document.createElement('article'); card.className = 'connection-proposal';
      const title = document.createElement('h4');
      title.textContent = `${proposal.proposedByName} propone corregir un bloque`;
      const purpose = document.createElement('p'); purpose.textContent = proposal.purpose;
      const meta = document.createElement('small');
      meta.textContent = `${proposal.pageTitle} · ${proposal.block} · ${new Date(proposal.proposedAt).toLocaleString()}`;
      const before = document.createElement('pre'); before.className = 'connection-proposal-before';
      before.textContent = proposal.originalContent;
      const after = document.createElement('pre'); after.className = 'connection-proposal-after';
      after.textContent = typeof proposal.change.content === 'string' ? proposal.change.content : '';
      const labels = document.createElement('div'); labels.className = 'connection-proposal-diff';
      const old = document.createElement('div'); const oldLabel = document.createElement('strong');
      oldLabel.textContent = 'Texto leído'; old.append(oldLabel, before);
      const next = document.createElement('div'); const nextLabel = document.createElement('strong');
      nextLabel.textContent = 'Texto propuesto'; next.append(nextLabel, after);
      labels.append(old, next);
      const actions = document.createElement('div'); actions.className = 'connection-proposal-actions';
      const accept = document.createElement('button'); accept.type = 'button'; accept.textContent = 'Aceptar';
      const reject = document.createElement('button'); reject.type = 'button'; reject.textContent = 'Rechazar';
      const decide = (decision: 'accept' | 'reject') => {
        accept.disabled = true; reject.disabled = true;
        void api.decideOperationProposal(proposal.id, decision).then(
          () => api.operationProposals().then(renderProposals),
          (error: Error) => {
            notify(error.message);
            void api.operationProposals().then(renderProposals, () => {
              accept.disabled = false; reject.disabled = false;
            });
          },
        );
      };
      accept.onclick = () => decide('accept'); reject.onclick = () => decide('reject');
      actions.append(accept, reject); card.append(title, purpose, meta, labels, actions); review.append(card);
    }
    if (accepted.length > 0) {
      const acceptedHeading = document.createElement('h4');
      acceptedHeading.className = 'governing-title';
      acceptedHeading.textContent = 'Aceptadas recientemente';
      review.append(acceptedHeading);
      for (const proposal of accepted) {
        const card = document.createElement('article'); card.className = 'connection-proposal';
        const title = document.createElement('strong');
        title.textContent = `${proposal.pageTitle} · ${proposal.block}`;
        const purpose = document.createElement('p'); purpose.textContent = proposal.purpose;
        const revert = document.createElement('button'); revert.type = 'button'; revert.textContent = 'Revertir aceptación';
        revert.addEventListener('click', () => {
          revert.disabled = true;
          void api.decideOperationProposal(proposal.id, 'revert').then(
            () => api.operationProposals().then(renderProposals),
            (error: Error) => { notify(error.message); revert.disabled = false; },
          );
        });
        card.append(title, purpose, revert);
        review.append(card);
      }
    }
  };
  renderProposals(await api.operationProposals().catch(() => []));

  const routes = document.createElement('h3');
  routes.className = 'governing-title';
  routes.textContent = 'Cómo llega a Vera';
  const routeNote = document.createElement('p');
  routeNote.className = 'governing-note';
  routeNote.textContent = door.connect?.publicMcp === null || door.connect?.publicMcp === undefined
    ? 'Esta Vera no publica todavía un endpoint HTTPS. Usa la conexión local o Vera Conecta desde Desktop.'
    : `La puerta MCP de esta instancia es ${door.connect.publicMcp}. ChatGPT no puede autenticarse ` +
      'ahí hasta que Vera ofrezca OAuth 2.1 o Secure MCP Tunnel de OpenAI. ' +
      'No uses conecta.mediafranca.net a secas: ' +
      'Vera Conecta entrega una dirección distinta, ligada a una instalación de Vera Desktop.';
  element.append(routes, routeNote);

  const advanced = document.createElement('details');
  advanced.className = 'connection-diagnostics';
  const advancedSummary = document.createElement('summary');
  advancedSummary.textContent = 'Conexión local, SSH y guías por proveedor';
  const advancedBody = document.createElement('div');
  advanced.append(advancedSummary, advancedBody);
  element.append(advanced);
  if (door.connect !== undefined) connectPanel(door.connect, advancedBody, openGuide);

  const diagnostics = document.createElement('details');
  diagnostics.className = 'connection-diagnostics';
  const diagnosticsSummary = document.createElement('summary');
  diagnosticsSummary.textContent = 'Historial y diagnóstico';
  const diagnosticBody = document.createElement('div');
  diagnostics.append(diagnosticsSummary, diagnosticBody);
  element.append(diagnostics);

  /** Escribir una propiedad del bloque que declara, o quitarla si queda vacía. */
  const put = (block: string, key: string) => async (next: string): Promise<boolean> =>
    write(
      next.trim() === ''
        ? { kind: 'remove_property', block, propertyKey: key }
        : { kind: 'set_property', block, propertyKey: key, propertyValue: next.trim() },
    );

  const declaring = new Set<string>();

  if (door.connections.length > 0) {
    const table = section(diagnosticBody, {
      note:
        'Lo de la izquierda se decide aquí y se corrige pulsándolo. Lo de la derecha ' +
        'sale del registro de exposición: es lo que pasó, y no se edita.',
      headers: ['Conexión', 'Se declara', 'Permiso', 'Debería ser', 'Entra como', 'Ha leído'],
    });

    for (const one of door.connections) {
      declaring.add(one.block);
      const row = rowIn(table, one.block);
      let at = 0;

      editableCell(
        cellIn(row, at++),
        { shows: one.name, label: 'el nombre de la conexión', placeholder: 'sin nombre' },
        (next) => write({ kind: 'edit_block', block: one.block, content: next.trim() }),
      );

      editableCell(
        cellIn(row, at++),
        { shows: one.client, label: 'cómo se declara el cliente', placeholder: 'sin declarar' },
        put(one.block, 'cliente'),
      );

      editableCell(
        cellIn(row, at++),
        { shows: one.permission ?? '', label: 'qué se le concede', placeholder: 'sin decir' },
        put(one.block, 'permiso'),
        [
          { value: 'leer', hint: 'lo que la puerta hace hoy' },
          { value: 'leer y proponer', hint: 'cuando exista el camino de propuestas' },
          { value: 'todo', hint: 'la excepción de la casa' },
        ],
      );

      /*
       * Se enseña el nombre y se corrige el identificador.
       *
       * «Herbert» es lo que se lee y `participant:herbert` es lo que se declara:
       * poner el identificador en la celda la haría ilegible, y poner el nombre
       * en la propiedad rompería la comparación con lo que el registro anota.
       */
      editableCell(
        cellIn(row, at++),
        {
          shows: one.participantName ?? '',
          edits: one.participant ?? '',
          label: 'con qué identidad debería entrar',
          placeholder: 'sin decir',
        },
        put(one.block, 'participante'),
      );

      // Lo observado. La marca de aviso aparece cuando la identidad con que
      // entra no es la que la fila declara: es el agujero, dicho en su sitio.
      const wrong =
        one.seen !== null && one.participant !== null && one.seen.participant !== one.participant;
      const asks = cellIn(row, at++);
      observedCell(
        asks,
        one.seen === null ? '' : wrong ? `${one.seen.name} ⚠` : one.seen.name,
        one.seen === null
          ? 'todavía no ha leído nada'
          : wrong
            ? `declarada como ${one.participant} y entra como ${one.seen.participant}: lo que lea queda anotado con ese nombre`
            : 'entra con la identidad declarada',
      );
      asks.classList.toggle('governing-warn', wrong);

      observedCell(
        cellIn(row, at++),
        reading(one.seen),
        one.seen === null
          ? 'todavía no ha leído nada'
          : `${weigh(one.seen.volume)} en total · ${one.seen.deliveredCount} elementos de contexto`,
      );
    }
  }

  /*
   * Y quien entró sin tener fila.
   *
   * Va aparte y debajo, no mezclado: son cosas de distinta clase —una es lo que
   * se decidió y la otra lo que apareció— y juntarlas haría que un cliente
   * cualquiera se leyera como una conexión aprobada. Aquí está para que se le
   * dé fila o se le cierre la puerta, que es la decisión que toca.
   */
  if (door.undeclared.length > 0) {
    const table = section(diagnosticBody, {
      title: 'Sin declarar',
      note:
        'Leyó sin tener fila arriba. El navegador con que estás leyendo esto sale aquí, ' +
        'y eso está bien: lo que hay que mirar es lo que no reconozcas.',
      headers: ['Se declaró como', 'Entró como', 'Ha leído', 'Se llevó'],
    });
    for (const one of [...door.undeclared].sort((a, b) => b.lastAt - a.lastAt)) {
      const row = rowIn(table);
      // El `user-agent` entero va en el título: recortado en la celda para poder
      // recorrer la tabla, entero al posarse encima para poder identificarlo.
      observedCell(cellIn(row, 0), shortClient(one.client), one.client ?? undefined);
      observedCell(cellIn(row, 1), one.name);
      observedCell(cellIn(row, 2), reading(one));
      observedCell(
        cellIn(row, 3),
        weigh(one.volume),
        `${one.deliveredCount} elementos de contexto`,
      );
    }
  }

  markedSection(element, door, notify);

  const relay = document.createElement('h2');
  relay.textContent = 'Vera Conecta · ruta opcional';
  const relayNote = document.createElement('p');
  relayNote.className = 'governing-note';
  const desktopConecta = (window as unknown as { veraConecta?: DesktopConectaBridge }).veraConecta;
  if (desktopConecta === undefined) {
    relayNote.textContent =
      'Esta página está abierta fuera de Vera Desktop. Conecta se activa y administra allí; ' +
      'su dirección útil tiene la forma conecta.mediafranca.net/v/<instalación>/mcp. ' +
      'El dominio sin esa ruta no se puede pegar como servidor MCP.';
  } else {
    const state = await desktopConecta.status();
    relayNote.textContent = state.secureStorage
      ? `Estado: ${state.status}${state.installationId === null ? '' : ` · instalación ${state.installationId}`}`
      : 'Bloqueada: este sistema no ofrece un almacén seguro real para custodiar el secreto.';
    if (state.secureStorage && state.installationId === null) {
      const activate = document.createElement('button');
      activate.type = 'button';
      activate.className = 'connect-copy connect-primary';
      activate.textContent = 'activar Vera Conecta';
      activate.addEventListener('click', () => {
        activate.disabled = true;
        void desktopConecta.pair('https://conecta.mediafranca.net').then(
          ({ installationId }) => {
            relayNote.textContent = `Estado: conectando · instalación ${installationId}`;
            activate.remove();
          },
          (error: Error) => {
            activate.disabled = false;
            notify(error.message);
          },
        );
      });
      relayNote.append(document.createElement('br'), activate);
    }
  }

  const remoteClients = document.createElement('div');
  remoteClients.className = 'conecta-remote-clients';
  if (desktopConecta !== undefined) {
    const state = await desktopConecta.status();
    if (state.installationId !== null) {
      await conectaClientsSection(remoteClients, desktopConecta, notify).catch((error: Error) => {
        const failed = document.createElement('p');
        failed.className = 'governing-note';
        failed.textContent = error.message;
        remoteClients.append(failed);
      });
    }
  }

  element.append(relay, relayNote, remoteClients);

  return { element, declaring };
}

/**
 * Entregarle a Vera Clip una capacidad estrecha, local y revocable.
 *
 * El navegador no recibe una credencial general de Herbert: recibe una llave
 * que sólo abre `/captures`. Por eso una extensión comprometida no puede leer
 * el grafo ni escribir operaciones arbitrarias, y retirarla no afecta a las IA
 * conectadas por la puerta MCP.
 */
function captureConnectForm(
  host: HTMLElement,
  notify: (message: string) => void,
): void {
  const form = document.createElement('div');
  form.className = 'connect-new capture-connect';

  const explanation = document.createElement('p');
  explanation.className = 'connect-says';
  explanation.textContent =
    'Autoriza esta instalación de Vera Clip para depositar directamente en esta Vera. ' +
    'La autorización usa la misma dirección con la que abriste Vera; Conecta queda como respaldo opcional.';

  const authorize = document.createElement('button');
  authorize.type = 'button';
  authorize.className = 'connect-copy connect-primary';
  authorize.textContent = 'autorizar Vera Clip';

  const born = document.createElement('div');
  born.className = 'connect-born';
  form.append(explanation, authorize, born);
  host.append(form);

  authorize.addEventListener('click', () => {
    authorize.disabled = true;
    void api.connect({ name: 'Vera Clip', client: 'vera-clip', deal: 'capturar' }).then(
      (made) => {
        born.innerHTML = '';
        const warning = document.createElement('p');
        warning.className = 'governing-note';
        warning.textContent =
          'Copia esta autorización en las opciones de Vera Clip. El secreto se muestra una sola vez.';
        const value = document.createElement('pre');
        value.className = 'connect-json';
        const code = document.createElement('code');
        code.textContent = captureAuthorization(window.location.origin, made.client, made.secret);
        value.append(code);
        const copy = document.createElement('button');
        copy.type = 'button';
        copy.className = 'connect-copy';
        copy.textContent = 'copiar autorización';
        copy.addEventListener('click', () => {
          void navigator.clipboard?.writeText(code.textContent ?? '').then(() => {
            copy.textContent = 'copiada';
          });
        });
        born.append(warning, value, copy);
        notify('Vera Clip autorizada para capturar');
      },
      (error: Error) => {
        authorize.disabled = false;
        notify(error.message);
      },
    );
  });
}

export function captureAuthorization(origin: string, client: string, credential: string): string {
  return JSON.stringify({
    url: new URL(origin).origin,
    client,
    credential,
  }, null, 2);
}

/**
 * Las credenciales y su cerco.
 *
 * @guarantee AFenceIsReadWhereTheCredentialIsRead: el cerco se ve donde se ve la
 * credencial que lo lleva. Un permiso que hay que ir a buscar a otra pantalla es
 * un permiso que se olvida de revisar.
 *
 * Y aquí, en la página de la puerta, porque es donde está la pregunta que esto
 * contesta: qué IA entra, con qué identidad y qué se le permite. La tabla de
 * arriba dice con qué identidad *debería* entrar cada conexión; esto es lo que
 * hace que esa columna deje de ser una intención.
 */
/**
 * Conectar una IA nueva, desde la página que gobierna la puerta.
 *
 * Conectar un servicio es un solo gesto y no cuatro: pedirlos por separado
 * —admitir el participante, emitir la credencial, cercarla, escribir su fila—
 * deja a alguien a medias sin manera de saber por dónde iba. El servidor los
 * hace juntos; esto pregunta lo único que hay que decidir.
 *
 * Y lo que devuelve es lo que se pega: la configuración HTTPS completa, con el
 * secreto visible una sola vez. La URL viene del despliegue y no de una receta
 * duplicada, de modo que VERA Conecta podrá sustituirla en un solo lugar.
 */
function connectForm(
  host: HTMLElement,
  connect: MCPConnect | null,
  notify: (message: string) => void,
): void {
  const heading = document.createElement('h3');
  heading.className = 'governing-title';
  heading.textContent = 'Autorizar un cliente';
  host.append(heading);

  const note = document.createElement('p');
  note.className = 'governing-note';
  note.textContent =
    'Elige la aplicación y nómbrala por el equipo donde corre. Vera crea una identidad y una ' +
    'credencial revocable, y después entrega exactamente lo que hay que copiar. El secreto se ' +
    'enseña una sola vez.';
  host.append(note);

  const form = document.createElement('div');
  form.className = 'connect-new';
  host.append(form);

  const clientKind = document.createElement('select');
  const kindWrap = document.createElement('label');
  kindWrap.className = 'connect-field';
  const kindSaid = document.createElement('span');
  kindSaid.textContent = 'Aplicación';
  for (const [value, label] of [
    ['codex', 'Codex'],
    ['chatgpt', 'ChatGPT'],
    ['claude', 'Claude'],
    ['generic', 'Otro cliente MCP'],
  ] as const) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    clientKind.append(option);
  }
  kindWrap.append(kindSaid, clientKind);
  form.append(kindWrap);

  const field = (label: string, placeholder: string, value = ''): HTMLInputElement => {
    const wrap = document.createElement('label');
    wrap.className = 'connect-field';
    const said = document.createElement('span');
    said.textContent = label;
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = placeholder;
    input.value = value;
    wrap.append(said, input);
    form.append(wrap);
    return input;
  };

  const name = field('Nombre reconocible', 'Codex en este equipo', 'Codex en este equipo');
  const client = field('Identificador técnico', 'codex-este-equipo', 'codex-este-equipo');
  // El nombre se escribe primero y casi siempre dice ya cómo se declara. Se
  // rellena solo mientras nadie lo haya tocado: adivinar está bien; insistir en
  // la adivinanza después de que alguien la corrigió, no.
  let touched = false;
  client.addEventListener('input', () => (touched = true));
  name.addEventListener('input', () => {
    if (!touched) client.value = name.value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  });
  clientKind.addEventListener('change', () => {
    const chosen = clientKind.value as MCPClientKind;
    const display = chosen === 'generic'
      ? 'Cliente MCP en este equipo'
      : `${chosen === 'chatgpt' ? 'ChatGPT' : chosen === 'claude' ? 'Claude' : 'Codex'} en este equipo`;
    name.value = display;
    client.value = display.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9-]+/g, '-');
    touched = false;
  });

  /* Los tratos rápidos siguen, y Personalizado deja ver cada alcance. */
  const deals: { value: 'leer' | 'propio' | 'todo' | 'personalizado'; label: string; says: string }[] = [
    { value: 'leer', label: 'Sólo leer', says: 'lo que la puerta hace hoy' },
    {
      value: 'propio',
      label: 'Escribe en lo suyo',
      says: 'crea páginas de una clase, escribe dentro de ellas, y no borra: marca',
    },
    { value: 'todo', label: 'Todo', says: 'la excepción de la casa; escribe y borra donde sea' },
    { value: 'personalizado', label: 'Personalizado', says: 'elige leer, escribir y descartar por separado' },
  ];
  const chooser = document.createElement('label');
  chooser.className = 'connect-field';
  const dealSaid = document.createElement('span');
  dealSaid.textContent = 'Qué se le permite';
  const select = document.createElement('select');
  for (const one of deals) {
    const option = document.createElement('option');
    option.value = one.value;
    option.textContent = one.label;
    select.append(option);
  }
  chooser.append(dealSaid, select);
  form.append(chooser);

  const scopeWrap = document.createElement('div');
  scopeWrap.className = 'connect-scopes';
  const scopes = (['read', 'write', 'discard'] as const).map((scope) => {
    const choice = document.createElement('label');
    choice.className = 'conecta-scope';
    const input = document.createElement('input');
    input.type = 'checkbox'; input.value = scope; input.checked = scope === 'read';
    choice.append(input, scope === 'read' ? 'leer' : scope === 'write' ? 'escribir' : 'descartar');
    scopeWrap.append(choice);
    return { scope, input };
  });
  const writeScope = scopes.find((one) => one.scope === 'write')!.input;
  const discardScope = scopes.find((one) => one.scope === 'discard')!.input;
  discardScope.addEventListener('change', () => { if (discardScope.checked) writeScope.checked = true; });
  writeScope.addEventListener('change', () => { if (!writeScope.checked) discardScope.checked = false; });
  form.append(scopeWrap);

  const kind = field('Clase que puede crear', 'Nota de máquina');
  const explains = document.createElement('p');
  explains.className = 'connect-says';
  form.append(explains);

  const settle = (): void => {
    const chosen = deals.find((one) => one.value === select.value);
    explains.textContent = chosen?.says ?? '';
    scopeWrap.hidden = select.value !== 'personalizado';
    // La clase sólo se pregunta cuando hay cerco que ponerle.
    (kind.parentElement as HTMLElement).hidden = select.value !== 'propio';
  };
  settle();
  select.addEventListener('change', settle);

  const go = document.createElement('button');
  go.type = 'button';
  go.className = 'connect-copy connect-primary';
  go.textContent = 'crear acceso';
  form.append(go);

  const born = document.createElement('div');
  born.className = 'connect-born';
  host.append(born);

  go.addEventListener('click', () => {
    if (clientKind.value === 'chatgpt') {
      born.replaceChildren();
      const warning = document.createElement('p');
      warning.className = 'governing-note';
      warning.textContent =
        'ChatGPT no admite la credencial Bearer fija que usa hoy Vera. No se creó una llave inútil. ' +
        'Para conectarlo hay que añadir OAuth 2.1 a Vera o enlazarla mediante Secure MCP Tunnel de OpenAI.';
      const steps = document.createElement('ol');
      steps.className = 'connect-next';
      steps.innerHTML =
        '<li>No elijas “sin autenticación”: expondría tu grafo.</li>' +
        '<li>La dirección directa de Vera está sana, pero ChatGPT no puede autenticarse todavía.</li>' +
        '<li>Usa Codex mientras se implementa OAuth o el túnel de OpenAI.</li>';
      born.append(warning, steps);
      return;
    }
    const customScopes = scopes.filter((one) => one.input.checked).map((one) => one.scope);
    const said = {
      name: name.value.trim(),
      client: client.value.trim(),
      ...(select.value === 'personalizado'
        ? { scopes: customScopes }
        : { deal: select.value as 'leer' | 'propio' | 'todo' }),
      ...(select.value === 'propio' ? { kind: kind.value.trim() } : {}),
    };
    if (said.name === '' || said.client === '') {
      notify('una conexión necesita nombre y con qué palabra se declara');
      return;
    }
    if (select.value === 'personalizado' && customScopes.length === 0) {
      notify('elige al menos un permiso');
      return;
    }
    go.disabled = true;
    void api
      .connect(said)
      .then((made) => {
        /*
         * El secreto, una vez y en su sitio.
         *
         * No se enseña suelto: se enseña dentro del bloque que hay que pegar en
         * el formulario de esa IA, porque suelto obliga a saber en qué variable
         * va. Y con el aviso, que es parte de entregarlo — quien no lo copie
         * ahora tendrá que emitir otra.
         */
        born.innerHTML = '';
        const warn = document.createElement('p');
        warn.className = 'governing-note';
        warn.textContent =
          `«${made.label}» conectada, y escribe como ${made.participant}. Copia esto ahora: ` +
          'el secreto no se puede volver a leer.';
        const recipe = connect?.publicMcp === null || connect?.publicMcp === undefined
          ? null
          : clientRecipe(
              clientKind.value as MCPClientKind,
              connect.publicMcp,
              made.client,
              made.secret,
            );
        born.append(warn);
        if (recipe?.visual !== undefined) {
          const visualTitle = document.createElement('h4');
          visualTitle.textContent = 'Formulario de Codex — recomendado';
          const visualNote = document.createElement('p');
          visualNote.className = 'connect-says';
          visualNote.textContent =
            'Escribe estos valores como campos. No copies nombres de config.toml dentro del formulario.';
          const visual = document.createElement('dl');
          visual.className = 'connect-fields';
          const addValue = (label: string, shown: string, copied = shown): void => {
            const term = document.createElement('dt');
            term.textContent = label;
            const value = document.createElement('dd');
            const code = document.createElement('code');
            code.textContent = shown;
            value.append(code);
            if (copied !== '') {
              const copy = document.createElement('button');
              copy.type = 'button';
              copy.className = 'connect-copy';
              copy.textContent = 'copiar';
              copy.addEventListener('click', () => {
                void navigator.clipboard?.writeText(copied).then(() => (copy.textContent = 'copiado'));
              });
              value.append(copy);
            }
            visual.append(term, value);
          };
          addValue('Nombre', recipe.visual.name);
          addValue('Tipo', recipe.visual.transport);
          addValue('URL', recipe.visual.url);
          addValue('Variable de entorno del token portador', '(dejar vacío)', '');
          for (const header of recipe.visual.headers) {
            addValue(`Encabezado · ${header.name}`, header.value);
          }
          addValue('Encabezados desde variables de entorno', '(dejar vacío)', '');
          const visualSteps = document.createElement('ol');
          visualSteps.className = 'connect-next';
          visualSteps.innerHTML =
            '<li>Elimina cualquier fila cuyo nombre sea <code>http_headers</code> o <code>VERA_MCP_TOKEN</code>.</li>' +
            '<li>Agrega los dos encabezados anteriores, guarda y reinicia Codex.</li>' +
            '<li>Abre una conversación nueva y pide <code>vera_quien_soy</code>.</li>';
          born.append(visualTitle, visualNote, visual, visualSteps);

          const alternative = document.createElement('details');
          const summary = document.createElement('summary');
          summary.textContent = 'Alternativa avanzada: config.toml con variable de entorno';
          const value = document.createElement('pre');
          value.className = 'connect-json';
          const code = document.createElement('code');
          code.textContent = recipe.recipe;
          value.append(code);
          const copy = document.createElement('button');
          copy.type = 'button';
          copy.className = 'connect-copy';
          copy.textContent = 'copiar config.toml';
          copy.addEventListener('click', () => {
            void navigator.clipboard?.writeText(code.textContent ?? '').then(() => (copy.textContent = 'copiado'));
          });
          const tokenNote = document.createElement('p');
          tokenNote.className = 'connect-says';
          tokenNote.textContent =
            'Esta alternativa sólo funciona si VERA_MCP_TOKEN ya existe en el entorno que inicia Codex. ' +
            'La casilla “Encabezados desde variables de entorno” no crea esa variable.';
          const copyToken = document.createElement('button');
          copyToken.type = 'button';
          copyToken.className = 'connect-copy';
          copyToken.textContent = 'copiar token';
          copyToken.addEventListener('click', () => {
            void navigator.clipboard?.writeText(made.secret).then(() => (copyToken.textContent = 'copiado'));
          });
          alternative.append(summary, value, copy, tokenNote, copyToken);
          born.append(alternative);
        } else {
          const value = document.createElement('pre');
          value.className = 'connect-json';
          const code = document.createElement('code');
          code.textContent = recipe === null
            ? `VERA_URL=${connect?.url ?? 'http://127.0.0.1:4173'}\n` +
              `VERA_CLIENT=${made.client}\n` +
              `VERA_TOKEN=${made.secret}`
            : recipe.recipe;
          value.append(code);
          const copy = document.createElement('button');
          copy.type = 'button';
          copy.className = 'connect-copy';
          copy.textContent = 'copiar configuración';
          copy.addEventListener('click', () => {
            void navigator.clipboard?.writeText(code.textContent ?? '').then(() => (copy.textContent = 'copiado'));
          });
          const next = document.createElement('ol');
          next.className = 'connect-next';
          next.innerHTML =
            '<li>Abre “Añadir servidor MCP” en el cliente.</li>' +
            '<li>Pega la configuración y reinicia o vuelve a analizar las herramientas.</li>' +
            '<li>Haz una lectura breve y vuelve aquí para comprobar “último uso”.</li>';
          born.append(value, copy, next);
        }
        if (recipe !== null) {
          const generic = document.createElement('details');
          generic.className = 'connection-generic-json';
          const summary = document.createElement('summary');
          summary.textContent = 'JSON genérico adicional para otro cliente MCP';
          const note = document.createElement('p');
          note.className = 'connect-says';
          note.textContent =
            'Esta salida no reemplaza la receta anterior. Úsala cuando el cliente pida un objeto mcpServers.';
          const value = document.createElement('pre');
          value.className = 'connect-json';
          const code = document.createElement('code');
          code.textContent = recipe.genericRecipe;
          value.append(code);
          const copy = document.createElement('button');
          copy.type = 'button';
          copy.className = 'connect-copy';
          copy.textContent = 'copiar JSON genérico';
          copy.addEventListener('click', () => {
            void navigator.clipboard?.writeText(code.textContent ?? '').then(() => (copy.textContent = 'copiado'));
          });
          generic.append(summary, note, value, copy);
          born.append(generic);
        }
        notify(`${made.label} conectada`);
      })
      .catch((error: Error) => {
        go.disabled = false;
        notify(error.message);
      });
  });
}

async function credentialsSection(
  host: HTMLElement,
  notify: (message: string) => void,
): Promise<void> {
  const heading = document.createElement('h3');
  heading.className = 'governing-title';
  heading.textContent = 'Accesos vigentes';
  const note = document.createElement('p');
  note.className = 'governing-note';
  note.textContent =
    'Aquí aparecen sólo las llaves que todavía sirven. Revocar corta ese acceso al instante; ' +
    'su historial permanece en la auditoría, fuera de esta lista.';
  const body = document.createElement('div');
  host.append(heading, note, body);

  const render = async (): Promise<void> => {
    const held = await api.credentials().catch(() => null);
    if (held === null) return;
    body.replaceChildren();
    const visible = visibleCredentials(held);
    const list = document.createElement('div');
    list.className = 'access-list';
    body.append(list);
    const external = visible.filter((one) => !isTechnicalCredential(one));
    const technical = visible.filter(isTechnicalCredential);
    if (external.length > 0) {
      renderCredentialGroups(list, external, notify, () => void render());
    } else if (technical.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'governing-note';
      empty.textContent = 'No hay accesos vigentes.';
      list.append(empty);
    }

    if (technical.length > 0) {
      const details = document.createElement('details');
      details.className = 'connection-diagnostics';
      const summary = document.createElement('summary');
      summary.textContent = `Accesos internos y técnicos (${technical.length})`;
      const inner = document.createElement('div');
      inner.className = 'access-list';
      details.append(summary, inner);
      renderCredentialGroups(inner, technical, notify, () => void render());
      body.append(details);
    }
  };
  await render();
}

function isTechnicalCredential(one: CredentialView): boolean {
  const said = `${one.label} ${one.participant}`.toLowerCase();
  return /cotito|bibliotecari|vera clip|capture|hook|automat/.test(said);
}

function renderCredentialGroups(
  host: HTMLElement,
  credentials: readonly CredentialView[],
  notify: (message: string) => void,
  refresh: () => void,
): void {
  const grouped = new Map<string, CredentialView[]>();
  for (const credential of credentials) {
    const group = grouped.get(credential.participant) ?? [];
    group.push(credential);
    grouped.set(credential.participant, group);
  }
  if (grouped.size === 0) {
    const empty = document.createElement('p');
    empty.className = 'governing-note';
    empty.textContent = 'No hay accesos en esta sección.';
    host.append(empty);
    return;
  }
  const ordered = [...grouped.values()].sort((a, b) => {
    const last = (values: CredentialView[]): number => Math.max(...values.map((one) => one.lastUsedAt ?? one.issuedAt));
    return last(b) - last(a);
  });
  for (const group of ordered) {
    group.sort((a, b) => (b.lastUsedAt ?? b.issuedAt) - (a.lastUsedAt ?? a.issuedAt));
    const active = group.filter((one) => one.status === 'active');
    const latest = active[0] ?? group[0]!;
    const state = credentialState(latest);
    const card = document.createElement('article');
    card.className = `access-card access-${state.tone}`;
    const title = document.createElement('strong');
    title.textContent = latest.label;
    const status = document.createElement('span');
    status.className = 'access-status';
    status.textContent = state.label;
    const identity = document.createElement('p');
    identity.textContent = `${latest.participant} · ${latest.scopes.join(', ')}`;
    card.append(title, status, identity);

    const duplicates = document.createElement('details');
    const duplicateSummary = document.createElement('summary');
    duplicateSummary.textContent = group.length === 1
      ? 'Ver credencial'
      : `${group.length} credenciales para esta identidad`;
    duplicates.append(duplicateSummary);
    for (const one of group) {
      const row = document.createElement('div');
      row.className = 'access-credential';
      const description = document.createElement('span');
      const oneState = credentialState(one);
      description.textContent = oneState.label;
      const alias = document.createElement('input');
      alias.type = 'text';
      alias.className = 'access-alias';
      alias.value = one.label;
      alias.setAttribute('aria-label', `alias de ${one.label}`);
      const saveAlias = document.createElement('button');
      saveAlias.type = 'button';
      saveAlias.className = 'connect-copy';
      saveAlias.textContent = 'guardar alias';
      saveAlias.addEventListener('click', () => {
        const next = alias.value.trim();
        if (next === '' || next === one.label) return;
        saveAlias.disabled = true;
        void api.renameCredential(one.id, next).then(
          (renamed) => {
            one.label = renamed.label;
            alias.value = renamed.label;
            alias.setAttribute('aria-label', `alias de ${renamed.label}`);
            if (one.id === latest.id) title.textContent = renamed.label;
            saveAlias.textContent = 'guardado';
            window.setTimeout(() => {
              saveAlias.textContent = 'guardar alias';
              saveAlias.disabled = false;
            }, 1500);
            notify(`Alias cambiado a ${renamed.label}`);
          },
          (error: Error) => { saveAlias.disabled = false; notify(error.message); },
        );
      });
      row.append(alias, saveAlias, description);
      if (one.status === 'active' && !one.scopes.includes('capture')) {
        const permissions = document.createElement('span');
        permissions.className = 'access-scopes';
        const scopeInputs = (['read', 'write', 'discard'] as const).map((scope) => {
          const choice = document.createElement('label');
          choice.className = 'conecta-scope';
          const input = document.createElement('input');
          input.type = 'checkbox'; input.value = scope; input.checked = one.scopes.includes(scope);
          choice.append(input, scope === 'read' ? 'leer' : scope === 'write' ? 'escribir' : 'descartar');
          permissions.append(choice);
          return { scope, input };
        });
        const writeScope = scopeInputs.find((item) => item.scope === 'write')!.input;
        const discardScope = scopeInputs.find((item) => item.scope === 'discard')!.input;
        discardScope.addEventListener('change', () => { if (discardScope.checked) writeScope.checked = true; });
        writeScope.addEventListener('change', () => { if (!writeScope.checked) discardScope.checked = false; });
        const all = document.createElement('button');
        all.type = 'button'; all.className = 'connect-copy'; all.textContent = 'todo';
        all.addEventListener('click', () => scopeInputs.forEach((item) => (item.input.checked = true)));
        const saveScopes = document.createElement('button');
        saveScopes.type = 'button'; saveScopes.className = 'connect-copy'; saveScopes.textContent = 'guardar permisos';
        saveScopes.addEventListener('click', () => {
          const next = scopeInputs.filter((item) => item.input.checked).map((item) => item.scope);
          if (next.length === 0) { notify('una credencial debe conservar al menos un permiso'); return; }
          saveScopes.disabled = true;
          void api.rescopeCredential(one.id, next).then(
            (changed) => {
              one.scopes = changed.scopes;
              saveScopes.textContent = 'guardados';
              window.setTimeout(() => refresh(), 700);
            },
            (error: Error) => { saveScopes.disabled = false; notify(error.message); },
          );
        });
        permissions.append(all, saveScopes);
        row.append(permissions);
        const revoke = document.createElement('button');
        revoke.type = 'button';
        revoke.className = 'connect-copy';
        revoke.textContent = 'revocar';
        revoke.title = 'Deja de valer al instante. Lo que ya escribió se queda.';
        revoke.addEventListener('click', async () => {
          if (!await veraConfirm(`¿Revocar «${one.label}»? Dejará de entrar inmediatamente.`, true)) return;
          revoke.disabled = true;
          void api.revokeCredential(one.id).then(
            () => {
              notify(`${one.label} revocada`);
              refresh();
            },
            (error: Error) => { revoke.disabled = false; notify(error.message); },
          );
        });
        row.append(revoke);
      }
      duplicates.append(row);
    }
    card.append(duplicates);
    host.append(card);
  }
}

/**
 * Lo que las máquinas pidieron que se fuera.
 *
 * @guarantee WhatWasMarkedIsFoundWithoutLookingForIt. Y @guarantee
 * BorrarSigueSiendoUnActoDeliberado: cada fila recibe una decisión explícita.
 * Aplicarlas juntas evita quince viajes y no convierte la lista en «borrar
 * todo»: lo que no se marcó no se toca.
 */
function markedSection(
  host: HTMLElement,
  door: { marked?: DiscardRequest[] },
  notify: (message: string) => void,
): void {
  const marked = door.marked ?? [];
  if (marked.length === 0) return;

  const wrapper = document.createElement('section');
  host.append(wrapper);
  const table = section(wrapper, {
    title: 'Pedidas para borrar',
    note:
      'Una credencial cercada no borra: marca, y dice por qué. Aquí decides tú. ' +
      'Marca «borrar» o «se queda» en cada fila y aplica las decisiones juntas. ' +
      'Lo que no marques no se toca.',
    headers: ['Página', 'Por qué', 'Quién lo pidió', 'Cuándo', ''],
    // El motivo es lo que se lee para decidir, así que se lleva la mitad.
    widths: [22, 40, 14, 10, 14],
  });

  const chosen = new Map<string, DiscardDecision['decision']>();
  const rows = new Map<string, HTMLTableRowElement>();
  const buttons: HTMLButtonElement[] = [];

  const actions = document.createElement('p');
  actions.className = 'discard-actions';
  const apply = document.createElement('button');
  apply.type = 'button';
  apply.className = 'connect-copy';
  apply.textContent = 'aplicar';
  apply.disabled = true;
  actions.append(apply);
  wrapper.append(actions);

  const updateApply = (): void => {
    apply.disabled = chosen.size === 0;
    apply.textContent = chosen.size === 0 ? 'aplicar' : `aplicar (${chosen.size})`;
  };

  for (const one of marked) {
    const row = rowIn(table);
    rows.set(one.page, row);
    let at = 0;

    // El título lleva a la página: decidir sobre algo que no se ha leído no es
    // decidir, y desde aquí tiene que costar un clic llegar a leerlo.
    const named = cellIn(row, at++);
    const open = document.createElement('a');
    open.href = `/p/${encodeURIComponent(one.title)}`;
    open.textContent = one.title;
    open.className = 'property-word';
    named.append(open);

    observedCell(cellIn(row, at++), one.reason);
    observedCell(cellIn(row, at++), one.byName ?? one.by ?? '—');
    observedCell(cellIn(row, at++), when(one.at));

    const acts = cellIn(row, at++);

    const keep = document.createElement('button');
    keep.type = 'button';
    keep.className = 'connect-copy';
    keep.textContent = 'se queda';
    keep.title = 'Quita la marca. La página no se toca.';

    const drop = document.createElement('button');
    drop.type = 'button';
    drop.className = 'connect-copy';
    drop.textContent = 'borrar';
    drop.title = 'Deja una ausencia. Es lo único que el registro no puede enseñarte después.';

    const choose = (decision: DiscardDecision['decision']): void => {
      chosen.set(one.page, decision);
      keep.setAttribute('aria-pressed', String(decision === 'keep'));
      drop.setAttribute('aria-pressed', String(decision === 'delete'));
      updateApply();
    };
    keep.setAttribute('aria-pressed', 'false');
    drop.setAttribute('aria-pressed', 'false');
    keep.addEventListener('click', () => choose('keep'));
    drop.addEventListener('click', () => choose('delete'));

    acts.append(keep, drop);
    buttons.push(keep, drop);
  }

  apply.addEventListener('click', async () => {
    const decisions = [...chosen].map(([page, decision]) => ({ page, decision }));
    const deleting = decisions.filter((one) => one.decision === 'delete').length;
    if (
      deleting > 0 &&
      !await veraConfirm(
        `¿Aplicar ${decisions.length} ${decisions.length === 1 ? 'decisión' : 'decisiones'}? ` +
          `Se ${deleting === 1 ? 'borrará una página' : `borrarán ${deleting} páginas`} y no se puede deshacer leyendo.`,
        true,
      )
    ) {
      return;
    }

    apply.disabled = true;
    for (const button of buttons) button.disabled = true;
    void api
      .applyDiscards(decisions)
      .then((result) => {
        for (const one of result.applied) {
          rows.get(one.page)?.remove();
          chosen.delete(one.page);
        }
        if (table.body.rows.length === 0) wrapper.remove();
        else {
          for (const button of buttons) button.disabled = false;
          updateApply();
        }
        notify(`${result.applied.length} ${result.applied.length === 1 ? 'decisión aplicada' : 'decisiones aplicadas'}`);
      })
      .catch((error: unknown) => {
        for (const button of buttons) button.disabled = false;
        updateApply();
        notify(error instanceof Error ? error.message : 'no se pudieron aplicar las decisiones');
      });
  });
}

export type { MCPConnection };
