export type LinkStatus = 'desactivado' | 'conectando' | 'conectado' | 'esperando' | 'bloqueado';

export interface ConectaState {
  relayUrl: string;
  installationId: string;
  linkSecret: string;
  credentials: Record<string, { token: string; client: string; scopes: string[] }>;
}

export interface SecureConectaStore {
  available(): boolean;
  read(): ConectaState | null;
  write(state: ConectaState): void;
  clear(): void;
}

export interface ConectaStatus {
  status: LinkStatus;
  installationId: string | null;
  secureStorage: boolean;
  error?: string;
}

export interface ConectaClient {
  principalId: string;
  label: string;
  status: 'pendiente' | 'autorizado' | 'credencial_vencida' | 'revocado' | 'expirado';
  scopes: string[];
  expiresAt: string | null;
}

export interface ConectaInvitation {
  principalId: string;
  label: string;
  mcpUrl: string;
  token: string;
  scopes: string[];
  expiresAt: string;
}

export interface ConectaOAuthRequest {
  requestId: string;
  label: string;
  scopes: string[];
  expiresAt: string;
}

type LiveSocket = WebSocket;

const keyFor = (principal: string, scopes: readonly string[]): string =>
  `${principal}:${[...scopes].sort().join(',')}`;

export class DesktopConecta {
  private readonly store: SecureConectaStore;
  private readonly localUrl: string;
  private readonly notify: (status: ConectaStatus) => void;
  private socket: LiveSocket | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private stopped = true;
  private failures = 0;
  private current: ConectaStatus;

  constructor(
    store: SecureConectaStore,
    localUrl: string,
    notify: (status: ConectaStatus) => void = () => undefined,
  ) {
    this.store = store;
    this.localUrl = localUrl;
    this.notify = notify;
    const saved = store.read();
    this.current = {
      status: store.available() ? 'desactivado' : 'bloqueado',
      installationId: saved?.installationId ?? null,
      secureStorage: store.available(),
    };
  }

  status(): ConectaStatus {
    return this.current;
  }

  private report(status: LinkStatus, error?: string): void {
    this.current = {
      status,
      installationId: this.store.read()?.installationId ?? null,
      secureStorage: this.store.available(),
      ...(error === undefined ? {} : { error }),
    };
    this.notify(this.current);
  }

  async pair(relayUrl: string): Promise<{ installationId: string }> {
    if (!this.store.available()) {
      this.report('bloqueado', 'el sistema operativo no ofrece un almacén seguro');
      throw new Error('Vera Conecta requiere el almacén seguro del sistema operativo');
    }
    const challenge = await fetch(new URL('/pairings', relayUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ version_ofrecida: 1 }),
    });
    if (!challenge.ok) throw new Error(`Vera Conecta rechazó el emparejamiento (${challenge.status})`);
    const { codigo } = (await challenge.json()) as { codigo?: unknown };
    if (typeof codigo !== 'string') throw new Error('Vera Conecta no devolvió un desafío válido');
    const claimed = await fetch(new URL(`/pairings/${encodeURIComponent(codigo)}/claim`, relayUrl), {
      method: 'POST',
    });
    if (!claimed.ok) throw new Error(`el desafío no pudo reclamarse (${claimed.status})`);
    const body = (await claimed.json()) as { id_publico?: unknown; secreto_de_enlace?: unknown };
    if (typeof body.id_publico !== 'string' || typeof body.secreto_de_enlace !== 'string') {
      throw new Error('Vera Conecta devolvió una identidad incompleta');
    }
    this.store.write({
      relayUrl,
      installationId: body.id_publico,
      linkSecret: body.secreto_de_enlace,
      credentials: {},
    });
    this.start();
    return { installationId: body.id_publico };
  }

  start(): void {
    if (!this.store.available()) {
      this.report('bloqueado', 'el sistema operativo no ofrece un almacén seguro');
      return;
    }
    if (this.store.read() === null || !this.stopped) return;
    this.stopped = false;
    this.open();
  }

  stop(): void {
    this.stopped = true;
    if (this.retry !== null) clearTimeout(this.retry);
    this.retry = null;
    if (this.heartbeat !== null) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.socket?.close(1000, 'desktop_stopped');
    this.socket = null;
    this.report('desactivado');
  }

  forget(): void {
    this.stop();
    this.store.clear();
  }

  async clients(): Promise<ConectaClient[]> {
    const saved = this.requireLink();
    const response = await fetch(
      new URL(`/v/${encodeURIComponent(saved.installationId)}/clients`, saved.relayUrl),
      { headers: { authorization: `Bearer ${saved.linkSecret}` } },
    );
    if (!response.ok) throw new Error(`Vera Conecta no pudo listar los accesos (${response.status})`);
    const body = (await response.json()) as { clientes?: unknown };
    if (!Array.isArray(body.clientes)) throw new Error('Vera Conecta devolvió un listado inválido');
    return body.clientes.flatMap((raw): ConectaClient[] => {
      const client = raw as Record<string, unknown>;
      if (
        typeof client.principal_id !== 'string' ||
        typeof client.etiqueta_de_aplicacion !== 'string' ||
        typeof client.estado !== 'string' ||
        !Array.isArray(client.alcances)
      ) return [];
      return [{
        principalId: client.principal_id,
        label: client.etiqueta_de_aplicacion,
        status: client.estado as ConectaClient['status'],
        scopes: client.alcances.filter((scope): scope is string => typeof scope === 'string'),
        expiresAt: typeof client.expira_en === 'string' ? client.expira_en : null,
      }];
    });
  }

  async authorizeClient(label: string, scopes: string[]): Promise<ConectaInvitation> {
    const saved = this.requireLink();
    const cleanLabel = label.trim();
    const cleanScopes = [...new Set(scopes)].filter((scope) => ['read', 'write', 'delete'].includes(scope));
    if (cleanLabel === '' || cleanScopes.length === 0) throw new Error('Nombra la IA y concede al menos un alcance.');
    const base = new URL(`/v/${encodeURIComponent(saved.installationId)}`, saved.relayUrl);
    const authorization = await fetch(new URL(`${base.pathname}/clients`, base), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        prueba_de_secreto: saved.linkSecret,
        etiqueta_de_aplicacion: cleanLabel,
        alcances: cleanScopes,
        evidencia: 'bearer_del_piloto',
      }),
    });
    if (!authorization.ok) throw new Error(`Vera Conecta rechazó la autorización (${authorization.status})`);
    const pending = (await authorization.json()) as { principal_id?: unknown };
    if (typeof pending.principal_id !== 'string') throw new Error('Vera Conecta no devolvió un cliente válido');
    const claim = await fetch(new URL(`${base.pathname}/clients/${encodeURIComponent(pending.principal_id)}/claim`, base), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prueba_de_consentimiento: pending.principal_id }),
    });
    if (!claim.ok) throw new Error(`Vera Conecta no pudo emitir la credencial (${claim.status})`);
    const issued = (await claim.json()) as {
      secreto_de_cliente?: unknown;
      alcances?: unknown;
      expira_en?: unknown;
    };
    if (
      typeof issued.secreto_de_cliente !== 'string' ||
      !Array.isArray(issued.alcances) ||
      typeof issued.expira_en !== 'string'
    ) throw new Error('Vera Conecta devolvió una credencial incompleta');
    return {
      principalId: pending.principal_id,
      label: cleanLabel,
      mcpUrl: new URL(`${base.pathname}/mcp`, base).toString(),
      token: issued.secreto_de_cliente,
      scopes: issued.alcances.filter((scope): scope is string => typeof scope === 'string'),
      expiresAt: issued.expira_en,
    };
  }

  async revokeClient(principalId: string): Promise<void> {
    const saved = this.requireLink();
    const response = await fetch(
      new URL(`/v/${encodeURIComponent(saved.installationId)}/clients/${encodeURIComponent(principalId)}/revoke`, saved.relayUrl),
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prueba_de_secreto: saved.linkSecret }),
      },
    );
    if (!response.ok) throw new Error(`Vera Conecta no pudo revocar el acceso (${response.status})`);
  }

  async oauthRequest(requestId: string): Promise<ConectaOAuthRequest> {
    const saved = this.requireLink();
    const response = await fetch(
      new URL(
        `/v/${encodeURIComponent(saved.installationId)}/oauth/requests/${encodeURIComponent(requestId)}`,
        saved.relayUrl,
      ),
      { headers: { authorization: `Bearer ${saved.linkSecret}` } },
    );
    if (!response.ok) throw new Error(`Vera Conecta no pudo abrir esta solicitud (${response.status})`);
    const body = (await response.json()) as Record<string, unknown>;
    if (
      typeof body.etiqueta_de_aplicacion !== 'string' ||
      !Array.isArray(body.alcances) ||
      typeof body.expira_en !== 'string'
    ) throw new Error('Vera Conecta devolvió una solicitud incompleta');
    return {
      requestId,
      label: body.etiqueta_de_aplicacion,
      scopes: body.alcances.filter((scope): scope is string => typeof scope === 'string'),
      expiresAt: body.expira_en,
    };
  }

  async decideOAuth(requestId: string, decision: 'aprobar' | 'denegar'): Promise<void> {
    const saved = this.requireLink();
    const response = await fetch(
      new URL(
        `/v/${encodeURIComponent(saved.installationId)}/oauth/requests/${encodeURIComponent(requestId)}/decision`,
        saved.relayUrl,
      ),
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prueba_de_secreto: saved.linkSecret, decision }),
      },
    );
    if (!response.ok) throw new Error(`Vera Conecta no pudo registrar la decisión (${response.status})`);
  }

  private requireLink(): ConectaState {
    const saved = this.store.read();
    if (saved === null) throw new Error('Activa Vera Conecta antes de autorizar una IA.');
    return saved;
  }

  private open(): void {
    const saved = this.store.read();
    if (this.stopped || saved === null || this.socket !== null) return;
    this.report('conectando');
    const url = new URL(`/v/${encodeURIComponent(saved.installationId)}/link`, saved.relayUrl);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('prueba_de_secreto', saved.linkSecret);
    url.searchParams.set('version_ofrecida', '1');
    url.searchParams.set('identificador_efimero', crypto.randomUUID());
    const socket = new WebSocket(url);
    this.socket = socket;
    socket.addEventListener('open', () => {
      this.failures = 0;
      this.report('conectado');
      socket.send(JSON.stringify({ tipo: 'latido' }));
      this.heartbeat = setInterval(() => {
        if (this.socket === socket) socket.send(JSON.stringify({ tipo: 'latido' }));
      }, 30_000);
    });
    socket.addEventListener('message', (event) => void this.receive(socket, event.data));
    const lost = (): void => {
      if (this.socket !== socket) return;
      this.socket = null;
      if (this.heartbeat !== null) clearInterval(this.heartbeat);
      this.heartbeat = null;
      if (this.stopped) return;
      this.failures += 1;
      this.report('esperando');
      const ceiling = Math.min(30_000, 1_000 * 2 ** (this.failures - 1));
      this.retry = setTimeout(() => {
        this.retry = null;
        this.open();
      }, Math.round(ceiling * (0.5 + Math.random() * 0.5)));
    };
    socket.addEventListener('close', lost);
    socket.addEventListener('error', lost);
  }

  private async receive(socket: LiveSocket, raw: unknown): Promise<void> {
    if (typeof raw !== 'string') return;
    let envelope: any;
    try { envelope = JSON.parse(raw); } catch { return; }
    if (envelope?.tipo === 'captura' && typeof envelope.request_id === 'string') {
      await this.receiveCapture(socket, envelope);
      return;
    }
    if (envelope?.tipo !== 'sobre' || typeof envelope.request_id !== 'string') return;
    socket.send(JSON.stringify({ tipo: 'sobre_acuse', request_id: envelope.request_id }));
    const scopes = Array.isArray(envelope.alcances) ? envelope.alcances.filter((x: unknown) => typeof x === 'string') : [];
    const credential = await this.credential(String(envelope.principal_id ?? ''), scopes);
    if (credential === null) {
      socket.send(JSON.stringify({ tipo: 'sobre_respuesta', request_id: envelope.request_id,
        payload: { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'acceso local no autorizado' } } }));
      return;
    }
    try {
      const response = await fetch(`${this.localUrl}/mcp`, {
        method: 'POST',
        headers: { authorization: `Bearer ${credential.token}`, 'x-vera-client': credential.client,
          'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: String(envelope.cuerpo ?? ''),
      });
      const payload = await response.json();
      socket.send(JSON.stringify({ tipo: 'sobre_respuesta', request_id: envelope.request_id, payload }));
    } catch {
      socket.send(JSON.stringify({ tipo: 'sobre_respuesta', request_id: envelope.request_id,
        payload: { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Vera local no está disponible' } } }));
    }
  }

  private async receiveCapture(socket: LiveSocket, envelope: any): Promise<void> {
    if (
      typeof envelope.principal_id !== 'string' ||
      typeof envelope.identificador_de_idempotencia !== 'string' ||
      typeof envelope.cuerpo !== 'string'
    ) return;
    const credential = await this.credential(envelope.principal_id, ['capture']);
    if (credential === null) {
      socket.send(JSON.stringify({ tipo: 'captura_rechazada', request_id: envelope.request_id, payload: { codigo: 'acceso_retirado' } }));
      return;
    }
    try {
      const response = await fetch(`${this.localUrl}/captures`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${credential.token}`,
          'x-vera-client': credential.client,
          'content-type': 'application/json',
        },
        body: envelope.cuerpo,
      });
      const payload = await response.json().catch(() => ({ aceptada: response.ok }));
      socket.send(JSON.stringify({
        tipo: response.ok ? 'captura_aceptada' : 'captura_rechazada',
        request_id: envelope.request_id,
        payload,
      }));
    } catch {
      socket.send(JSON.stringify({ tipo: 'captura_rechazada', request_id: envelope.request_id, payload: { codigo: 'vera_no_disponible' } }));
    }
  }

  private async credential(principal: string, scopes: string[]): Promise<{ token: string; client: string } | null> {
    const saved = this.store.read();
    if (saved === null || principal === '') return null;
    const key = keyFor(principal, scopes);
    const existing = saved.credentials[key];
    if (existing !== undefined) return existing;
    const deal = scopes.includes('capture') ? 'capturar' : scopes.includes('write') ? 'propio' : 'leer';
    const client = `conecta-${principal.slice(0, 12)}`;
    const response = await fetch(`${this.localUrl}/mcp/connections`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: `Vera Conecta ${principal.slice(0, 8)}`, client, deal,
        ...(deal === 'propio' ? { kind: 'Captura remota', source: principal } : {}) }),
    });
    if (!response.ok) return null;
    const made = (await response.json()) as { secret?: unknown; client?: unknown };
    if (typeof made.secret !== 'string' || typeof made.client !== 'string') return null;
    saved.credentials[key] = { token: made.secret, client: made.client, scopes };
    this.store.write(saved);
    return saved.credentials[key];
  }
}
