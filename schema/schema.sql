-- VERA: esquema canónico.
--
-- Un único archivo aplicado igual en el servidor (node:sqlite) y en la copia de
-- trabajo del cliente (SQLite WASM + OPFS, todavía sin construir), para que las
-- consultas de grafo y de texto se escriban una sola vez.
--
-- Correspondencia con las specs:
--   participants, graphs, memberships, pages, blocks, revisions  core.allium
--   property_assignments, publications, personal_sites           core.allium
--   instances                                                    identity-access.allium
--   operations                                                   change-application.allium
--   page_links                                                   graph-navigation.allium
--   unported_queries                                             query-language.allium
--   blocks_fts, pages_fts                                        search-index.allium
--   media, media_references                                      content-media.allium
--   recordings, spoken_origins                                   voice-capture.allium
--   access_tokens, block_authorship                              agent-participation.allium
--
-- Los días de la bitácora (daily-log.allium) no tienen tabla propia: un día es
-- una página cuyo título es su fecha, y darle una tabla partiría en dos lo que el
-- corpus tiene como uno solo. Lo que sí falta es `inscription_origins`, el
-- equivalente de `spoken_origins` para lo que se inscribe desde un día: hoy nada
-- guarda de qué día salió un bloque, y el @invariant InscribedContentNamesItsDay
-- no tiene dónde apoyarse.
--
-- Los índices `*_search` sirven a la búsqueda interactiva por subcadena; los
-- `*_fts` anteriores se conservan como índice léxico canónico. Ambos son
-- derivados y reconstruibles desde las tablas de estado.
--
-- Regla que gobierna todo lo demás: `operations` es el registro canónico. Las
-- tablas de estado son su materialización y los índices derivados son
-- reconstruibles. Nada fuera de submitOperation() escribe en ellas.
--
-- Este archivo describe la forma de DESTINO, no la historia. Es lo que se crea
-- en una base nueva, de una vez y ya al día. Una base que ya existía no llega
-- aquí sola: `CREATE TABLE IF NOT EXISTS` no toca una tabla que está, así que
-- cualquier cambio sobre una tabla existente —una columna, un CHECK, un índice—
-- pide además una migración en packages/store/src/migrations.ts. Las dos cosas
-- se escriben juntas o la base de quien ya venía usando Vera se queda atrás sin
-- que nada lo diga. Ver SCHEMA_VERSION allí.

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

------------------------------------------------------------
-- Participación e instancia
------------------------------------------------------------

CREATE TABLE IF NOT EXISTS participants (
    id      TEXT PRIMARY KEY,
    name    TEXT NOT NULL,
    kind    TEXT NOT NULL CHECK (kind IN ('human', 'agent')),
    status  TEXT NOT NULL CHECK (status IN ('active', 'suspended'))
) STRICT;

-- Una reconciliación no reescribe el pasado: conserva el identificador que
-- apareció históricamente y declara a qué identidad canónica resuelve ahora.
CREATE TABLE IF NOT EXISTS participant_reconciliations (
    duplicate_id    TEXT PRIMARY KEY REFERENCES participants (id),
    canonical_id    TEXT NOT NULL REFERENCES participants (id),
    reconciled_by   TEXT NOT NULL REFERENCES participants (id),
    reason          TEXT NOT NULL,
    reconciled_at   INTEGER NOT NULL,
    CHECK (duplicate_id <> canonical_id)
) STRICT;

CREATE TABLE IF NOT EXISTS participant_name_history (
    id              TEXT PRIMARY KEY,
    participant_id  TEXT NOT NULL REFERENCES participants (id),
    former_name     TEXT NOT NULL,
    new_name        TEXT NOT NULL,
    changed_by      TEXT NOT NULL REFERENCES participants (id),
    changed_at      INTEGER NOT NULL
) STRICT;

-- Los medios de contacto pertenecen al perfil privado de la persona. Un correo
-- pendiente todavía no autentica, recupera ni autoriza nada; sólo una futura
-- ceremonia explícita puede volverlo verificado.
CREATE TABLE IF NOT EXISTS participant_contact_points (
    id                TEXT PRIMARY KEY,
    participant_id    TEXT NOT NULL REFERENCES participants (id),
    kind              TEXT NOT NULL CHECK (kind IN ('email')),
    value             TEXT NOT NULL,
    normalized_value  TEXT NOT NULL,
    purposes          TEXT NOT NULL,
    status            TEXT NOT NULL CHECK (status IN ('pending','verified','revoked')),
    created_at        INTEGER NOT NULL,
    verified_at       INTEGER,
    revoked_at        INTEGER,
    CHECK (status <> 'verified' OR verified_at IS NOT NULL),
    CHECK (status <> 'revoked' OR revoked_at IS NOT NULL)
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS one_active_participant_contact
    ON participant_contact_points(participant_id,kind,normalized_value)
    WHERE status <> 'revoked';

-- Desafíos breves para probar control de un medio de contacto. El código viaja
-- por un adaptador externo; Vera conserva sólo su digest y limita los intentos.
CREATE TABLE IF NOT EXISTS participant_contact_verifications (
    id              TEXT PRIMARY KEY,
    contact_id      TEXT NOT NULL REFERENCES participant_contact_points (id),
    secret_digest   TEXT NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('pending','verified','expired','revoked')),
    requested_at    INTEGER NOT NULL,
    expires_at      INTEGER NOT NULL,
    attempts        INTEGER NOT NULL DEFAULT 0,
    decided_at      INTEGER,
    CHECK (status = 'pending' OR decided_at IS NOT NULL),
    CHECK (attempts >= 0 AND attempts <= 5)
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS one_pending_contact_verification
    ON participant_contact_verifications(contact_id) WHERE status = 'pending';

-- Una IA participa con identidad propia, pero su autoridad nace de una persona.
-- La relación no se deriva de la credencial: una persona puede renovar o
-- revocar muchas credenciales sin que el agente cambie de principal.
CREATE TABLE IF NOT EXISTS agent_principals (
    agent_id        TEXT PRIMARY KEY REFERENCES participants (id),
    human_id        TEXT NOT NULL REFERENCES participants (id),
    established_by  TEXT NOT NULL REFERENCES participants (id),
    established_at  INTEGER NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('active','revoked'))
) STRICT;

CREATE TABLE IF NOT EXISTS agent_constitution_pages (
    agent_id    TEXT NOT NULL REFERENCES participants (id),
    page_id     TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
    role        TEXT NOT NULL CHECK (role IN ('identity','purpose','practice','memory','governance')),
    position    INTEGER NOT NULL,
    added_by    TEXT NOT NULL REFERENCES participants (id),
    added_at    INTEGER NOT NULL,
    status      TEXT NOT NULL CHECK (status IN ('active','removed')),
    PRIMARY KEY (agent_id, page_id)
) STRICT;

CREATE TABLE IF NOT EXISTS agent_manifests (
    id              TEXT PRIMARY KEY,
    agent_id        TEXT NOT NULL REFERENCES participants (id),
    version         INTEGER NOT NULL,
    digest          TEXT NOT NULL,
    content         TEXT NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('draft','active','superseded','failed')),
    created_by      TEXT NOT NULL REFERENCES participants (id),
    created_at      INTEGER NOT NULL,
    activated_by    TEXT REFERENCES participants (id),
    activated_at    INTEGER,
    supersedes_id   TEXT REFERENCES agent_manifests (id),
    failure_reason  TEXT,
    UNIQUE (agent_id, version)
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS one_active_agent_manifest
    ON agent_manifests(agent_id) WHERE status = 'active';

-- Activar una constitución expresa intención. Este recibo deja visible qué
-- revisión cargó realmente cada runtime sin meter su secreto en el corpus.
CREATE TABLE IF NOT EXISTS agent_runtime_receipts (
    id              TEXT PRIMARY KEY,
    agent_id        TEXT NOT NULL REFERENCES participants (id),
    runtime_id      TEXT NOT NULL,
    runtime_label   TEXT NOT NULL,
    manifest_id     TEXT NOT NULL REFERENCES agent_manifests (id),
    manifest_digest TEXT NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('ready','degraded','failed')),
    detail          TEXT,
    reported_at     INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS agent_runtime_receipts_by_agent
    ON agent_runtime_receipts(agent_id, reported_at DESC);

CREATE TABLE IF NOT EXISTS graphs (
    id    TEXT PRIMARY KEY,
    name  TEXT NOT NULL
) STRICT;

-- invariant OneInstanceServesOneGraph
CREATE TABLE IF NOT EXISTS instances (
    id            TEXT PRIMARY KEY,
    federation_id TEXT NOT NULL UNIQUE,
    graph_id      TEXT NOT NULL UNIQUE REFERENCES graphs (id),
    owner_id      TEXT NOT NULL REFERENCES participants (id),
    library_name  TEXT NOT NULL,
    profile       TEXT NOT NULL DEFAULT 'personal' CHECK (profile IN ('personal', 'collective')),
    enrollment_lifetime_ms           INTEGER NOT NULL DEFAULT 86400000,
    contact_verification_lifetime_ms INTEGER NOT NULL DEFAULT 86400000,
    portable_intent_lifetime_ms      INTEGER NOT NULL DEFAULT 86400000,
    human_session_lifetime_ms        INTEGER NOT NULL DEFAULT 2592000000,
    invitation_lifetime_ms           INTEGER NOT NULL DEFAULT 604800000
) STRICT;

-- La bibliotecaria de una instalación pertenece a la persona dueña. Vera no
-- es su principal: aporta el harness versionado con que ejerce el oficio.
CREATE TABLE IF NOT EXISTS owner_librarians (
    id              TEXT PRIMARY KEY,
    instance_id     TEXT NOT NULL REFERENCES instances (id) ON DELETE CASCADE,
    owner_id        TEXT NOT NULL REFERENCES participants (id),
    agent_id        TEXT NOT NULL REFERENCES participants (id),
    status          TEXT NOT NULL CHECK (status IN ('active', 'replaced')),
    designated_at   INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS one_active_owner_librarian
    ON owner_librarians(instance_id) WHERE status = 'active';

CREATE UNIQUE INDEX IF NOT EXISTS one_active_owner_librarian_role_per_agent
    ON owner_librarians(agent_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS librarian_harnesses (
    id              TEXT PRIMARY KEY,
    instance_id     TEXT NOT NULL REFERENCES instances (id) ON DELETE CASCADE,
    librarian_id    TEXT NOT NULL REFERENCES owner_librarians (id),
    version         TEXT NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('active', 'withdrawn')),
    attached_by     TEXT NOT NULL REFERENCES participants (id),
    attached_at     INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS one_active_librarian_harness
    ON librarian_harnesses(librarian_id) WHERE status = 'active';

-- El runtime es reemplazable; su configuración pertenece a la instalación y
-- sólo conserva referencias a secretos custodiados fuera del corpus.
CREATE TABLE IF NOT EXISTS librarian_runtime_configs (
    instance_id       TEXT PRIMARY KEY REFERENCES instances (id) ON DELETE CASCADE,
    librarian_id      TEXT NOT NULL REFERENCES owner_librarians (id),
    agent_id          TEXT NOT NULL REFERENCES participants (id),
    enabled           INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
    execution_adapter TEXT NOT NULL DEFAULT 'embedded_model' CHECK (execution_adapter IN ('embedded_model','external_agent')),
    external_agent_id TEXT,
    model_id          TEXT,
    endpoint          TEXT,
    secret_reference TEXT,
    permissions_json  TEXT NOT NULL DEFAULT '["read_request_context","reply"]',
    dialectic_enabled INTEGER NOT NULL DEFAULT 1 CHECK (dialectic_enabled IN (0,1)),
    routine_enabled   INTEGER NOT NULL DEFAULT 0 CHECK (routine_enabled IN (0,1)),
    routine_hour      INTEGER NOT NULL DEFAULT 9 CHECK (routine_hour BETWEEN 0 AND 23),
    routine_timezone  TEXT NOT NULL DEFAULT 'local',
    context_budget_characters INTEGER NOT NULL DEFAULT 24000 CHECK (context_budget_characters BETWEEN 8000 AND 60000),
    context_neighbour_depth INTEGER NOT NULL DEFAULT 1 CHECK (context_neighbour_depth BETWEEN 0 AND 2),
    context_search_limit INTEGER NOT NULL DEFAULT 8 CHECK (context_search_limit BETWEEN 0 AND 20),
    updated_by        TEXT NOT NULL REFERENCES participants (id),
    updated_at        INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS librarian_runtime_runs (
    id            TEXT PRIMARY KEY,
    instance_id   TEXT NOT NULL REFERENCES instances (id) ON DELETE CASCADE,
    agent_id      TEXT NOT NULL REFERENCES participants (id),
    kind          TEXT NOT NULL CHECK (kind IN ('request','routine')),
    request_id    TEXT REFERENCES agent_requests (id) ON DELETE SET NULL,
    manifest_id   TEXT REFERENCES agent_manifests (id),
    model_id      TEXT NOT NULL,
    status        TEXT NOT NULL CHECK (status IN ('running','completed','failed')),
    started_at    INTEGER NOT NULL,
    finished_at   INTEGER,
    output        TEXT,
    error         TEXT
) STRICT;

CREATE INDEX IF NOT EXISTS librarian_runtime_runs_recent
    ON librarian_runtime_runs(instance_id, started_at DESC);

-- La dialéctica es un protocolo durable de conversación. El desafío puede
-- resolverse con una tentativa humana o franquearse de forma explícita.
CREATE TABLE IF NOT EXISTS librarian_dialectic_gates (
    id                 TEXT PRIMARY KEY,
    instance_id        TEXT NOT NULL REFERENCES instances (id) ON DELETE CASCADE,
    conversation_id    TEXT NOT NULL REFERENCES agent_conversations (id) ON DELETE CASCADE,
    opening_request_id TEXT NOT NULL UNIQUE REFERENCES agent_requests (id) ON DELETE CASCADE,
    practice           TEXT NOT NULL CHECK (practice IN (
                           'reading','selection','interpretation','comparison','synthesis','conclusion')),
    challenge          TEXT NOT NULL,
    status             TEXT NOT NULL CHECK (status IN ('open','responding','fulfilled','bypassed')),
    closing_request_id TEXT UNIQUE REFERENCES agent_requests (id) ON DELETE SET NULL,
    closing_mode       TEXT CHECK (closing_mode IN ('contribution','bypass')),
    opened_at          INTEGER NOT NULL,
    closed_at          INTEGER,
    CHECK ((status='open' AND closing_request_id IS NULL AND closing_mode IS NULL AND closed_at IS NULL)
        OR (status='responding' AND closing_request_id IS NOT NULL AND closing_mode IS NOT NULL AND closed_at IS NULL)
        OR (status IN ('fulfilled','bypassed') AND closing_request_id IS NOT NULL AND closing_mode IS NOT NULL AND closed_at IS NOT NULL))
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS one_active_librarian_dialectic_gate
    ON librarian_dialectic_gates(instance_id, conversation_id)
    WHERE status IN ('open','responding');

CREATE INDEX IF NOT EXISTS librarian_dialectic_gates_by_request
    ON librarian_dialectic_gates(opening_request_id, closing_request_id);

-- Territorio efectivo de cada participante. Una política no duplica páginas:
-- selecciona la biblioteca general y las superficies compartidas o públicas
-- que las otras tablas ya gobiernan.
CREATE TABLE IF NOT EXISTS territory_policies (
    id               TEXT PRIMARY KEY,
    instance_id      TEXT NOT NULL REFERENCES instances (id) ON DELETE CASCADE,
    participant_id   TEXT NOT NULL REFERENCES participants (id),
    mode             TEXT NOT NULL CHECK (mode IN ('selected','all')),
    include_general  INTEGER NOT NULL CHECK (include_general IN (0,1)),
    changed_by       TEXT NOT NULL REFERENCES participants (id),
    changed_at       INTEGER NOT NULL,
    UNIQUE (instance_id, participant_id)
) STRICT;

CREATE TABLE IF NOT EXISTS territory_surface_rules (
    id               TEXT PRIMARY KEY,
    policy_id        TEXT NOT NULL REFERENCES territory_policies (id) ON DELETE CASCADE,
    surface_kind     TEXT NOT NULL CHECK (surface_kind IN ('shared','public')),
    surface_id       TEXT NOT NULL,
    disposition      TEXT NOT NULL CHECK (disposition IN ('included','excluded')),
    permissions_json TEXT NOT NULL,
    status           TEXT NOT NULL CHECK (status IN ('active','removed')),
    governed_by      TEXT NOT NULL REFERENCES participants (id),
    created_at       INTEGER NOT NULL,
    removed_at       INTEGER,
    CHECK (status <> 'removed' OR removed_at IS NOT NULL)
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS one_active_territory_surface_rule
    ON territory_surface_rules(policy_id, surface_kind, surface_id)
    WHERE status = 'active';

CREATE TABLE IF NOT EXISTS surface_stewards (
    id               TEXT PRIMARY KEY,
    instance_id      TEXT NOT NULL REFERENCES instances (id) ON DELETE CASCADE,
    surface_kind     TEXT NOT NULL CHECK (surface_kind IN ('shared','public')),
    surface_id       TEXT NOT NULL,
    human_id         TEXT NOT NULL REFERENCES participants (id),
    status           TEXT NOT NULL CHECK (status IN ('active','removed')),
    appointed_by     TEXT NOT NULL REFERENCES participants (id),
    appointed_at     INTEGER NOT NULL,
    removed_at       INTEGER,
    CHECK (status <> 'removed' OR removed_at IS NOT NULL)
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS one_active_surface_steward
    ON surface_stewards(instance_id, surface_kind, surface_id, human_id)
    WHERE status = 'active';

CREATE TABLE IF NOT EXISTS instance_governance_grants (
    id              TEXT PRIMARY KEY,
    instance_id     TEXT NOT NULL REFERENCES instances (id) ON DELETE CASCADE,
    participant_id  TEXT NOT NULL REFERENCES participants (id),
    role            TEXT NOT NULL CHECK (role IN (
                        'root_custodian', 'administrator', 'editor',
                        'contributor', 'reader', 'publisher')),
    status          TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
    granted_by      TEXT NOT NULL REFERENCES participants (id),
    granted_at      INTEGER NOT NULL,
    revoked_at      INTEGER
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS one_active_instance_role
    ON instance_governance_grants(instance_id, participant_id, role)
    WHERE status = 'active';

CREATE TABLE IF NOT EXISTS collective_invitations (
    id                TEXT PRIMARY KEY,
    instance_id       TEXT NOT NULL REFERENCES instances (id) ON DELETE CASCADE,
    issued_by         TEXT NOT NULL REFERENCES participants (id),
    participant_id    TEXT REFERENCES participants (id),
    role              TEXT NOT NULL CHECK (role IN (
                          'administrator', 'editor', 'contributor', 'reader', 'publisher')),
    proof_digest      TEXT NOT NULL UNIQUE,
    intended_contact  TEXT,
    status            TEXT NOT NULL CHECK (status IN ('pending', 'redeemed', 'revoked', 'expired')),
    issued_at         INTEGER NOT NULL,
    expires_at        INTEGER NOT NULL,
    redeemed_by       TEXT REFERENCES participants (id),
    redeemed_at       INTEGER,
    CHECK (participant_id IS NOT NULL OR status IN ('revoked', 'expired'))
) STRICT;

CREATE TABLE IF NOT EXISTS memberships (
    graph_id        TEXT NOT NULL REFERENCES graphs (id),
    participant_id  TEXT NOT NULL REFERENCES participants (id),
    status          TEXT NOT NULL CHECK (status IN ('active', 'suspended')),
    PRIMARY KEY (graph_id, participant_id)
) STRICT;

-- Espacios compartidos: subconjuntos del grafo delimitados por una propiedad.
CREATE TABLE IF NOT EXISTS shared_spaces (
    id              TEXT PRIMARY KEY,
    graph_id        TEXT NOT NULL REFERENCES graphs (id),
    owner_id        TEXT NOT NULL REFERENCES participants (id),
    name            TEXT NOT NULL,
    slug            TEXT NOT NULL,
    selector_key    TEXT NOT NULL,
    selector_value  TEXT NOT NULL,
    criterion_combination TEXT NOT NULL DEFAULT 'any' CHECK (criterion_combination IN ('any', 'all')),
    audience        TEXT NOT NULL CHECK (audience IN ('anybody', 'restricted')),
    status          TEXT NOT NULL CHECK (status IN ('active', 'withdrawn')),
    entry_point     TEXT REFERENCES pages (id) ON DELETE SET NULL,
    created_at      INTEGER NOT NULL,
    UNIQUE (graph_id, slug)
) STRICT;

CREATE TABLE IF NOT EXISTS shared_space_criteria (
    id              TEXT PRIMARY KEY,
    space_id        TEXT NOT NULL REFERENCES shared_spaces (id) ON DELETE CASCADE,
    selector_key    TEXT NOT NULL,
    selector_value  TEXT NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('active', 'removed')),
    added_by        TEXT NOT NULL REFERENCES participants (id),
    added_at        INTEGER NOT NULL,
    removed_at      INTEGER
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS one_active_shared_space_criterion
    ON shared_space_criteria(space_id, selector_key, selector_value) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS shared_space_manual_pages (
    id              TEXT PRIMARY KEY,
    space_id        TEXT NOT NULL REFERENCES shared_spaces (id) ON DELETE CASCADE,
    page_id         TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
    status          TEXT NOT NULL CHECK (status IN ('active', 'removed')),
    added_by        TEXT NOT NULL REFERENCES participants (id),
    added_at        INTEGER NOT NULL,
    removed_at      INTEGER
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS one_active_manual_page_inclusion
    ON shared_space_manual_pages(space_id, page_id) WHERE status = 'active';

-- Una capacidad de lectura para una sola página. La página no se vuelve pública
-- ni entra a un espacio; quien posee el secreto puede leerla hasta revocación o
-- vencimiento. Como en las demás credenciales, sólo se conserva el digest.
CREATE TABLE IF NOT EXISTS page_shares (
    id              TEXT PRIMARY KEY,
    graph_id        TEXT NOT NULL REFERENCES graphs (id),
    page_id         TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
    issued_by       TEXT NOT NULL REFERENCES participants (id),
    secret_digest   TEXT NOT NULL UNIQUE,
    status          TEXT NOT NULL CHECK (status IN ('active', 'revoked', 'expired')),
    issued_at       INTEGER NOT NULL,
    expires_at      INTEGER,
    revoked_at      INTEGER,
    last_used_at    INTEGER,
    CHECK (status <> 'revoked' OR revoked_at IS NOT NULL)
) STRICT;

CREATE INDEX IF NOT EXISTS page_shares_by_page
    ON page_shares(graph_id, page_id, issued_at);

CREATE TABLE IF NOT EXISTS access_invitations (
    id                TEXT PRIMARY KEY,
    space_id          TEXT NOT NULL REFERENCES shared_spaces (id) ON DELETE CASCADE,
    issued_by         TEXT NOT NULL REFERENCES participants (id),
    participant_id    TEXT REFERENCES participants (id),
    permissions       TEXT NOT NULL,
    proof_digest      TEXT NOT NULL UNIQUE,
    intended_contact  TEXT,
    proof_mode        TEXT NOT NULL DEFAULT 'bearer' CHECK (proof_mode IN ('bearer', 'identified')),
    status            TEXT NOT NULL CHECK (status IN ('pending', 'redeemed', 'revoked', 'expired')),
    issued_at         INTEGER NOT NULL,
    expires_at        INTEGER NOT NULL,
    redeemed_by       TEXT REFERENCES participants (id),
    redeemed_at       INTEGER,
    CHECK (participant_id IS NOT NULL OR status IN ('revoked', 'expired'))
) STRICT;

CREATE TABLE IF NOT EXISTS access_grants (
    id              TEXT PRIMARY KEY,
    space_id        TEXT NOT NULL REFERENCES shared_spaces (id) ON DELETE CASCADE,
    participant_id  TEXT NOT NULL REFERENCES participants (id),
    permissions     TEXT NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
    granted_by      TEXT NOT NULL REFERENCES participants (id),
    granted_at      INTEGER NOT NULL,
    revoked_at      INTEGER
) STRICT;

-- Invitaciones estrechas para que otra VERA siga una superficie. Leer siempre;
-- contribuir sólo cuando la persona dueña lo concedió explícitamente.
-- El secreto nunca se conserva: la fuente guarda sólo su digest y la suscriptora
-- lo entrega desde su almacén seguro al refrescar.
CREATE TABLE IF NOT EXISTS federation_invitations (
    id              TEXT PRIMARY KEY,
    space_id        TEXT NOT NULL REFERENCES shared_spaces (id) ON DELETE CASCADE,
    issued_by       TEXT NOT NULL REFERENCES participants (id),
    pairwise_link_id TEXT REFERENCES pairwise_human_identity_links (id),
    permissions     TEXT NOT NULL DEFAULT 'read',
    secret_digest   TEXT NOT NULL UNIQUE,
    status          TEXT NOT NULL CHECK (status IN ('active', 'revoked', 'expired')),
    issued_at       INTEGER NOT NULL,
    expires_at      INTEGER NOT NULL,
    revoked_at      INTEGER,
    last_used_at    INTEGER,
    CHECK (status <> 'revoked' OR revoked_at IS NOT NULL)
) STRICT;

CREATE TABLE IF NOT EXISTS federation_subscriptions (
    id                 TEXT PRIMARY KEY,
    source_origin      TEXT NOT NULL,
    source_instance    TEXT NOT NULL,
    source_graph       TEXT NOT NULL,
    source_surface     TEXT NOT NULL,
    source_slug        TEXT NOT NULL,
    source_name        TEXT NOT NULL,
    invitation_id      TEXT NOT NULL,
    identity_relationship TEXT,
    local_identity_subject TEXT,
    remote_identity_subject TEXT,
    local_identity_participant TEXT REFERENCES participants (id),
    permissions        TEXT NOT NULL DEFAULT 'read',
    status             TEXT NOT NULL CHECK (status IN ('active', 'stopped', 'withdrawn')),
    freshness          TEXT NOT NULL CHECK (freshness IN ('current', 'stale', 'unreachable', 'revoked')),
    observed_cursor    INTEGER NOT NULL,
    observed_operation TEXT,
    manifest_digest    TEXT NOT NULL,
    last_checked_at    INTEGER NOT NULL,
    last_success_at    INTEGER,
    last_error         TEXT,
    created_at         INTEGER NOT NULL,
    UNIQUE (source_instance, source_surface)
) STRICT;

-- Credencial presentada por la VERA suscriptora. Como las claves de servicios,
-- vive fuera del registro append-only, no se proyecta ni se publica y se puede
-- olvidar de verdad al detener la relación.
CREATE TABLE IF NOT EXISTS federation_subscription_secrets (
    subscription_id TEXT PRIMARY KEY REFERENCES federation_subscriptions (id) ON DELETE CASCADE,
    secret          TEXT NOT NULL,
    saved_at        INTEGER NOT NULL,
    last_used_at    INTEGER
) STRICT;

CREATE TABLE IF NOT EXISTS federated_replica_pages (
    subscription_id TEXT NOT NULL REFERENCES federation_subscriptions (id) ON DELETE CASCADE,
    source_page_id  TEXT NOT NULL,
    title           TEXT NOT NULL,
    visibility      TEXT NOT NULL CHECK (visibility IN ('private', 'public')),
    source_revision TEXT,
    PRIMARY KEY (subscription_id, source_page_id)
) STRICT;

CREATE TABLE IF NOT EXISTS federated_replica_blocks (
    subscription_id       TEXT NOT NULL REFERENCES federation_subscriptions (id) ON DELETE CASCADE,
    source_block_id       TEXT NOT NULL,
    source_page_id        TEXT NOT NULL,
    parent_source_block_id TEXT,
    position              INTEGER NOT NULL,
    content               TEXT NOT NULL,
    source_revision       TEXT,
    authored_by           TEXT,
    PRIMARY KEY (subscription_id, source_block_id),
    FOREIGN KEY (subscription_id, source_page_id)
      REFERENCES federated_replica_pages (subscription_id, source_page_id) ON DELETE CASCADE
) STRICT;

CREATE TABLE IF NOT EXISTS federated_replica_authors (
    subscription_id TEXT NOT NULL REFERENCES federation_subscriptions (id) ON DELETE CASCADE,
    source_author_id TEXT NOT NULL,
    name             TEXT NOT NULL,
    kind             TEXT NOT NULL CHECK (kind IN ('human', 'agent')),
    PRIMARY KEY (subscription_id, source_author_id)
) STRICT;

CREATE TABLE IF NOT EXISTS federated_replica_media (
    subscription_id TEXT NOT NULL REFERENCES federation_subscriptions (id) ON DELETE CASCADE,
    source_path     TEXT NOT NULL,
    hash            TEXT NOT NULL,
    media_type      TEXT NOT NULL,
    byte_size       INTEGER NOT NULL,
    PRIMARY KEY (subscription_id, source_path)
) STRICT;

CREATE TABLE IF NOT EXISTS federated_replica_retirements (
    id              TEXT PRIMARY KEY,
    subscription_id TEXT NOT NULL REFERENCES federation_subscriptions (id) ON DELETE CASCADE,
    source_page_id  TEXT,
    reason          TEXT NOT NULL CHECK (reason IN ('left_selection', 'surface_withdrawn')),
    observed_at     INTEGER NOT NULL,
    source_revision TEXT
) STRICT;

-- La identidad afirmada por una VERA remota no se confunde con una sesión
-- humana local. La capacidad federada autoriza la propuesta; esta tabla conserva
-- quién dijo ser su autor y desde qué instancia llegó.
CREATE TABLE IF NOT EXISTS federated_participants (
    participant_id     TEXT PRIMARY KEY REFERENCES participants (id),
    source_instance    TEXT NOT NULL,
    source_participant TEXT NOT NULL,
    asserted_name      TEXT NOT NULL,
    kind               TEXT NOT NULL CHECK (kind IN ('human', 'agent')),
    first_seen_at      INTEGER NOT NULL,
    last_seen_at       INTEGER NOT NULL,
    UNIQUE (source_instance, source_participant)
) STRICT;

-- S8 conserva un recibo verificable por ronda y otro por operación remota. La
-- estrategia queda nombrada para poder sustituir el algoritmo sin reescribir la
-- identidad ni el progreso de la suscripción.
CREATE TABLE IF NOT EXISTS federation_convergence_rounds (
    id               TEXT PRIMARY KEY,
    subscription_id  TEXT NOT NULL REFERENCES federation_subscriptions (id) ON DELETE CASCADE,
    strategy         TEXT NOT NULL,
    from_cursor      INTEGER NOT NULL,
    to_cursor        INTEGER NOT NULL,
    manifest_digest  TEXT NOT NULL,
    operation_count  INTEGER NOT NULL,
    outcome          TEXT NOT NULL CHECK (outcome IN ('converged', 'no_change', 'withdrawn')),
    checked_at       INTEGER NOT NULL,
    CHECK (to_cursor >= from_cursor),
    CHECK (operation_count >= 0)
) STRICT;

CREATE TABLE IF NOT EXISTS federation_applied_operations (
    subscription_id    TEXT NOT NULL REFERENCES federation_subscriptions (id) ON DELETE CASCADE,
    source_operation_id TEXT NOT NULL,
    source_sequence    INTEGER NOT NULL,
    manifest_digest    TEXT NOT NULL,
    first_round_id     TEXT NOT NULL REFERENCES federation_convergence_rounds (id) ON DELETE CASCADE,
    applied_at         INTEGER NOT NULL,
    PRIMARY KEY (subscription_id, source_operation_id),
    UNIQUE (subscription_id, source_sequence)
) STRICT;

-- S8b: una contribución nacida sin red conserva base, intención y autoría. La
-- réplica sólo la entrega después de reconciliar; una base desplazada queda
-- como conflicto visible y nunca se reenvía a ciegas.
CREATE TABLE IF NOT EXISTS federation_proposal_outbox (
    id                   TEXT PRIMARY KEY,
    subscription_id      TEXT NOT NULL REFERENCES federation_subscriptions (id) ON DELETE CASCADE,
    origin_id            TEXT NOT NULL,
    source_block_id      TEXT NOT NULL,
    base_revision        TEXT NOT NULL,
    base_content         TEXT NOT NULL,
    proposed_content     TEXT NOT NULL,
    purpose              TEXT NOT NULL,
    contributor_instance TEXT NOT NULL,
    contributor_id       TEXT NOT NULL,
    contributor_name     TEXT NOT NULL,
    contributor_kind     TEXT NOT NULL CHECK (contributor_kind IN ('human', 'agent')),
    status               TEXT NOT NULL CHECK (status IN ('queued', 'sent', 'conflicted')),
    remote_proposal_id   TEXT,
    current_revision     TEXT,
    current_content      TEXT,
    attempts             INTEGER NOT NULL DEFAULT 0,
    last_error           TEXT,
    created_at           INTEGER NOT NULL,
    updated_at           INTEGER NOT NULL,
    UNIQUE (subscription_id, origin_id)
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS one_active_space_grant
    ON access_grants(space_id, participant_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS authenticator_enrollments (
    id              TEXT PRIMARY KEY,
    graph_id        TEXT NOT NULL REFERENCES graphs (id),
    participant_id  TEXT NOT NULL REFERENCES participants (id),
    authorized_by   TEXT NOT NULL REFERENCES participants (id),
    proof_digest    TEXT NOT NULL UNIQUE,
    status          TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'revoked', 'expired')),
    expires_at      INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS human_authenticators (
    credential_id   TEXT PRIMARY KEY,
    participant_id  TEXT NOT NULL REFERENCES participants (id),
    public_key      BLOB NOT NULL,
    counter         INTEGER NOT NULL,
    transports      TEXT NOT NULL,
    device_type     TEXT NOT NULL,
    backed_up       INTEGER NOT NULL CHECK (backed_up IN (0, 1)),
    label           TEXT,
    registered_at   INTEGER NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('active', 'revoked'))
) STRICT;

CREATE TABLE IF NOT EXISTS webauthn_challenges (
    id              TEXT PRIMARY KEY,
    participant_id  TEXT NOT NULL REFERENCES participants (id),
    purpose         TEXT NOT NULL CHECK (purpose IN ('registration', 'authentication')),
    challenge       TEXT NOT NULL,
    rp_id           TEXT NOT NULL,
    origin          TEXT NOT NULL,
    expires_at      INTEGER NOT NULL
) STRICT;

-- rule FreshInstanceBeginsOwnerAuthenticationBootstrap,
-- rule FirstOwnerPasskeyCompletesBootstrap (shared-space-access.allium).
-- Una fila por graph_id: el dueño no tiene passkey activa hasta que registra
-- la primera, y hasta entonces el único camino de alta es la máquina.
CREATE TABLE IF NOT EXISTS human_access_bootstrap (
    graph_id  TEXT PRIMARY KEY REFERENCES graphs (id),
    status    TEXT NOT NULL CHECK (status IN ('awaiting_first_passkey', 'ready'))
) STRICT;

CREATE TABLE IF NOT EXISTS human_sessions (
    id              TEXT PRIMARY KEY,
    participant_id  TEXT NOT NULL REFERENCES participants (id),
    authenticator_id TEXT REFERENCES human_authenticators (credential_id),
    proof_digest    TEXT NOT NULL UNIQUE,
    status          TEXT NOT NULL CHECK (status IN ('active', 'revoked', 'expired')),
    began_at        INTEGER NOT NULL,
    expires_at      INTEGER NOT NULL,
    last_seen_at    INTEGER NOT NULL,
    revoked_at      INTEGER
) STRICT;

-- Paquete offline del dueño. El secreto nunca se almacena: sólo su digest y
-- una huella breve que permite reconocer la copia correcta sin revelarla.
CREATE TABLE IF NOT EXISTS owner_recovery_packages (
    id              TEXT PRIMARY KEY,
    graph_id        TEXT NOT NULL REFERENCES graphs (id),
    participant_id  TEXT NOT NULL REFERENCES participants (id),
    proof_digest    TEXT NOT NULL UNIQUE,
    fingerprint     TEXT NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('active', 'consumed', 'revoked')),
    created_at      INTEGER NOT NULL,
    consumed_at     INTEGER,
    revoked_at      INTEGER,
    CHECK (status <> 'consumed' OR consumed_at IS NOT NULL),
    CHECK (status <> 'revoked' OR revoked_at IS NOT NULL)
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS one_active_owner_recovery_package
    ON owner_recovery_packages(graph_id, participant_id) WHERE status = 'active';


-- Raíz humana portable. La prueba privada vive sólo en el paquete offline;
-- Vera conserva material público, huella, vínculo local e intenciones breves.
CREATE TABLE IF NOT EXISTS portable_human_identities (
    id              TEXT PRIMARY KEY,
    public_key      TEXT NOT NULL UNIQUE,
    fingerprint     TEXT NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('active', 'retired')),
    established_at  INTEGER NOT NULL,
    retired_at      INTEGER,
    CHECK (status <> 'retired' OR retired_at IS NOT NULL)
) STRICT;

CREATE TABLE IF NOT EXISTS local_portable_identity_bindings (
    identity_id     TEXT NOT NULL REFERENCES portable_human_identities (id),
    graph_id        TEXT NOT NULL REFERENCES graphs (id),
    participant_id  TEXT NOT NULL REFERENCES participants (id),
    status          TEXT NOT NULL CHECK (status IN ('pending', 'active', 'revoked')),
    created_at      INTEGER NOT NULL,
    activated_at    INTEGER,
    revoked_at      INTEGER,
    CHECK (status <> 'active' OR activated_at IS NOT NULL),
    CHECK (status <> 'revoked' OR revoked_at IS NOT NULL),
    PRIMARY KEY (identity_id, graph_id, participant_id)
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS one_active_portable_identity_per_participant
    ON local_portable_identity_bindings(graph_id, participant_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS portable_identity_intents (
    id                        TEXT PRIMARY KEY,
    identity_id               TEXT NOT NULL REFERENCES portable_human_identities (id),
    graph_id                  TEXT NOT NULL REFERENCES graphs (id),
    participant_id            TEXT NOT NULL REFERENCES participants (id),
    package_fingerprint       TEXT NOT NULL,
    status                    TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'expired', 'revoked')),
    requested_at              INTEGER NOT NULL,
    expires_at                INTEGER NOT NULL,
    decided_at                INTEGER,
    approved_by_authenticator TEXT REFERENCES human_authenticators (credential_id),
    CHECK (status = 'pending' OR decided_at IS NOT NULL),
    CHECK (status <> 'approved' OR approved_by_authenticator IS NOT NULL)
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS one_pending_portable_identity_intent
    ON portable_identity_intents(graph_id, participant_id) WHERE status = 'pending';

-- Cada relación entre dos Veras recibe presentaciones opacas propias. La prueba
-- firmada queda privada y su digest permite auditar sin publicarla.
CREATE TABLE IF NOT EXISTS pairwise_human_identity_links (
    id                  TEXT PRIMARY KEY,
    relationship_id     TEXT NOT NULL,
    identity_id         TEXT NOT NULL REFERENCES portable_human_identities (id),
    graph_id            TEXT NOT NULL REFERENCES graphs (id),
    participant_id      TEXT NOT NULL REFERENCES participants (id),
    local_subject       TEXT NOT NULL,
    remote_vera         TEXT NOT NULL,
    remote_participant  TEXT NOT NULL,
    remote_subject      TEXT NOT NULL,
    proof_digest        TEXT NOT NULL,
    status              TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
    linked_at           INTEGER NOT NULL,
    revoked_at          INTEGER,
    CHECK (local_subject <> remote_subject),
    CHECK (status <> 'revoked' OR revoked_at IS NOT NULL),
    UNIQUE (graph_id, relationship_id),
    UNIQUE (graph_id, local_subject)
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS one_active_pairwise_link_per_remote
    ON pairwise_human_identity_links(graph_id, participant_id, remote_vera) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS recovery_coordinators (
    id               TEXT PRIMARY KEY,
    identity_id      TEXT NOT NULL REFERENCES portable_human_identities (id),
    graph_id         TEXT NOT NULL REFERENCES graphs (id),
    vera_identifier  TEXT NOT NULL,
    proof_digest     TEXT NOT NULL,
    status           TEXT NOT NULL CHECK (status IN ('active', 'replaced')),
    appointed_at     INTEGER NOT NULL,
    replaced_at      INTEGER,
    CHECK (status <> 'replaced' OR replaced_at IS NOT NULL)
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS one_active_recovery_coordinator
    ON recovery_coordinators(identity_id, graph_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS portable_human_recovery_events (
    id                      TEXT PRIMARY KEY,
    identity_id             TEXT NOT NULL REFERENCES portable_human_identities (id),
    graph_id                TEXT NOT NULL REFERENCES graphs (id),
    participant_id          TEXT NOT NULL REFERENCES participants (id),
    target_vera             TEXT NOT NULL,
    evidence_digest         TEXT NOT NULL UNIQUE,
    status                  TEXT NOT NULL CHECK (status IN ('proposed', 'completed', 'refused')),
    requested_at            INTEGER NOT NULL,
    decided_at              INTEGER,
    revoked_authenticators  INTEGER NOT NULL DEFAULT 0,
    revoked_sessions        INTEGER NOT NULL DEFAULT 0,
    CHECK (status = 'proposed' OR decided_at IS NOT NULL),
    CHECK (revoked_authenticators >= 0 AND revoked_sessions >= 0)
) STRICT;

------------------------------------------------------------
-- Contenido
------------------------------------------------------------

CREATE TABLE IF NOT EXISTS pages (
    id          TEXT PRIMARY KEY,
    graph_id    TEXT NOT NULL REFERENCES graphs (id),
    title       TEXT NOT NULL,
    title_key   TEXT NOT NULL,
    visibility  TEXT NOT NULL CHECK (visibility IN ('private', 'public')),
    created_at  INTEGER NOT NULL,
    origin_created_at INTEGER
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS pages_title_key ON pages (graph_id, title_key);

-- blocks.id ES el stable_id de core.allium. No se regenera al editar ni al mover:
-- esa ausencia de UPDATE sobre la clave es la garantía StableBlockAddress.
CREATE TABLE IF NOT EXISTS blocks (
    id          TEXT PRIMARY KEY,
    page_id     TEXT REFERENCES pages (id),
    crossing_id TEXT REFERENCES crossings (id),
    parent_id   TEXT REFERENCES blocks (id),
    position    INTEGER NOT NULL,
    content     TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    CHECK ((page_id IS NULL) <> (crossing_id IS NULL))
) STRICT;

CREATE INDEX IF NOT EXISTS blocks_by_page ON blocks (page_id, parent_id, position);
CREATE INDEX IF NOT EXISTS blocks_by_parent ON blocks (parent_id);

-- Una sola marginalia canónica por bloque. Su historia vive en operations y
-- revisions; esta tabla materializa únicamente la versión visible actual.
CREATE TABLE IF NOT EXISTS block_glosses (
    block_id    TEXT PRIMARY KEY REFERENCES blocks (id) ON DELETE CASCADE,
    content     TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
) STRICT;

-- Una conectiva es contenido de la arista, no un bloque de ninguna de sus
-- páginas. La pareja ordenada es única; la vuelta ocupa otra fila.
CREATE TABLE IF NOT EXISTS crossings (
    id          TEXT PRIMARY KEY,
    graph_id    TEXT NOT NULL REFERENCES graphs (id),
    from_page   TEXT NOT NULL REFERENCES pages (id),
    to_page     TEXT NOT NULL REFERENCES pages (id),
    content     TEXT NOT NULL,
    term        TEXT,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    CHECK (from_page <> to_page),
    UNIQUE (graph_id, from_page, to_page)
) STRICT;

CREATE INDEX IF NOT EXISTS crossings_by_destination ON crossings (graph_id, to_page);

-- invariant PropertyTargetsOneSubject y PropertyKeyIsUniquePerSubject
CREATE TABLE IF NOT EXISTS property_assignments (
    id        TEXT PRIMARY KEY,
    graph_id  TEXT NOT NULL REFERENCES graphs (id),
    page_id   TEXT REFERENCES pages (id),
    block_id  TEXT REFERENCES blocks (id),
    key       TEXT NOT NULL,
    value     TEXT NOT NULL,
    CHECK ((page_id IS NULL) <> (block_id IS NULL))
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS property_unique_per_page
    ON property_assignments (page_id, key) WHERE page_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS property_unique_per_block
    ON property_assignments (block_id, key) WHERE block_id IS NOT NULL;

------------------------------------------------------------
-- Registro de cambios: la fuente de verdad
------------------------------------------------------------

CREATE TABLE IF NOT EXISTS change_logs (
    graph_id       TEXT PRIMARY KEY REFERENCES graphs (id),
    last_sequence  INTEGER NOT NULL DEFAULT 0
) STRICT;

-- origin_id lo genera el dispositivo que envía: es la clave de idempotencia.
-- sequence lo asigna el servidor: es el orden total dentro del grafo.
CREATE TABLE IF NOT EXISTS operations (
    id                     TEXT PRIMARY KEY,
    graph_id               TEXT NOT NULL REFERENCES graphs (id),
    origin_id              TEXT NOT NULL,
    sequence               INTEGER NOT NULL,
    participant_id         TEXT NOT NULL REFERENCES participants (id),
    change_kind            TEXT NOT NULL,
    change_payload         TEXT NOT NULL,
    subject_id             TEXT NOT NULL,
    channel                TEXT NOT NULL CHECK (
                               channel IN ('typed_text', 'authenticated_voice',
                                           'agent_generation', 'import', 'walked',
                                           'drawn')),
    evidence_reference     TEXT,
    evidence_captured_at   INTEGER,
    lineage_relation       TEXT NOT NULL DEFAULT 'direct' CHECK (
                               lineage_relation IN ('direct','mediated','derived','coauthored')),
    lineage_participant_id TEXT REFERENCES participants (id),
    lineage_source_kind    TEXT CHECK (
                               lineage_source_kind IN ('conversation','recording','page','block','document','external')),
    lineage_source_reference TEXT,
    submitted_at           INTEGER NOT NULL,
    applied_at             INTEGER NOT NULL,
    CHECK (channel <> 'authenticated_voice' OR evidence_reference IS NOT NULL),
    CHECK ((lineage_source_kind IS NULL) = (lineage_source_reference IS NULL)),
    CHECK ((lineage_relation = 'direct' AND lineage_participant_id IS NULL)
        OR (lineage_relation <> 'direct' AND lineage_participant_id IS NOT NULL
            AND lineage_source_kind IS NOT NULL AND lineage_source_reference IS NOT NULL)),
    CHECK (lineage_participant_id IS NULL OR lineage_participant_id <> participant_id)
) STRICT;

-- invariant OperationOriginIsUniqueWithinLog: reenviar no aplica dos veces
CREATE UNIQUE INDEX IF NOT EXISTS operations_origin ON operations (graph_id, origin_id);
-- invariant OperationSequenceIsUniqueWithinLog
CREATE UNIQUE INDEX IF NOT EXISTS operations_sequence ON operations (graph_id, sequence);

-- La autorización operacional no es autoría. Este recibo conserva qué
-- credencial permitió una escritura, con los alcances y nombres que tenía en
-- ese instante, aunque después se renombre, reduzca o revoque.
CREATE TABLE IF NOT EXISTS operation_authorizations (
    operation_id       TEXT PRIMARY KEY REFERENCES operations (id) ON DELETE CASCADE,
    credential_id      TEXT NOT NULL,
    credential_label   TEXT NOT NULL,
    scopes             TEXT NOT NULL,
    authorized_by      TEXT NOT NULL REFERENCES participants (id),
    oauth_grant_id     TEXT,
    oauth_client_id    TEXT,
    oauth_client_name  TEXT,
    recorded_at        INTEGER NOT NULL,
    CHECK ((oauth_grant_id IS NULL) = (oauth_client_id IS NULL)),
    CHECK ((oauth_grant_id IS NULL) = (oauth_client_name IS NULL))
) STRICT;

CREATE INDEX IF NOT EXISTS operation_authorizations_by_credential
    ON operation_authorizations (credential_id, recorded_at);

CREATE TABLE IF NOT EXISTS revisions (
    id              TEXT PRIMARY KEY,
    operation_id    TEXT NOT NULL UNIQUE REFERENCES operations (id),
    graph_id        TEXT NOT NULL REFERENCES graphs (id),
    page_id         TEXT,
    block_id        TEXT,
    crossing_id     TEXT,
    authored_by     TEXT NOT NULL REFERENCES participants (id),
    channel         TEXT NOT NULL,
    lineage_relation TEXT NOT NULL DEFAULT 'direct' CHECK (
                         lineage_relation IN ('direct','mediated','derived','coauthored')),
    lineage_participant_id TEXT REFERENCES participants (id),
    lineage_source_kind TEXT CHECK (
                         lineage_source_kind IN ('conversation','recording','page','block','document','external')),
    lineage_source_reference TEXT,
    recorded_at     INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS revisions_by_block ON revisions (block_id);
CREATE INDEX IF NOT EXISTS revisions_by_page ON revisions (page_id);

------------------------------------------------------------
-- Índices derivados: reconstruibles, nunca fuente de verdad
------------------------------------------------------------

-- target_id nulo = la página nombrada todavía no existe. La referencia se
-- conserva porque es intención de escribirla, no basura.
CREATE TABLE IF NOT EXISTS page_links (
    id            TEXT PRIMARY KEY,
    graph_id      TEXT NOT NULL REFERENCES graphs (id),
    source_page   TEXT NOT NULL REFERENCES pages (id),
    source_block  TEXT NOT NULL REFERENCES blocks (id) ON DELETE CASCADE,
    target_title  TEXT NOT NULL,
    target_key    TEXT NOT NULL,
    target_id     TEXT REFERENCES pages (id)
) STRICT;

CREATE INDEX IF NOT EXISTS links_by_source ON page_links (source_block);
CREATE INDEX IF NOT EXISTS links_by_target ON page_links (target_id);
CREATE INDEX IF NOT EXISTS links_waiting ON page_links (graph_id, target_key)
    WHERE target_id IS NULL;

CREATE TABLE IF NOT EXISTS block_tags (
    block_id  TEXT NOT NULL REFERENCES blocks (id) ON DELETE CASCADE,
    page_id   TEXT NOT NULL REFERENCES pages (id),
    tag       TEXT NOT NULL,
    PRIMARY KEY (block_id, tag)
) STRICT;

CREATE INDEX IF NOT EXISTS tags_by_name ON block_tags (tag);

-- Las 32 {{query}} del corpus. Se preserva el texto literal: el invariante
-- NoSilentTranslation prohíbe traducirlas a máquina.
CREATE TABLE IF NOT EXISTS unported_queries (
    id           TEXT PRIMARY KEY,
    graph_id     TEXT NOT NULL REFERENCES graphs (id),
    block_id     TEXT NOT NULL UNIQUE REFERENCES blocks (id) ON DELETE CASCADE,
    source_text  TEXT NOT NULL,
    ported_to    TEXT,
    ported_by    TEXT REFERENCES participants (id),
    ported_at    INTEGER,
    CHECK (ported_to IS NULL OR ported_by IS NOT NULL)
) STRICT;

------------------------------------------------------------
-- Búsqueda de texto completo
------------------------------------------------------------

CREATE VIRTUAL TABLE IF NOT EXISTS blocks_fts USING fts5 (
    content,
    content = 'blocks',
    content_rowid = 'rowid',
    tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TABLE IF NOT EXISTS shared_proposals (
  id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES shared_spaces (id) ON DELETE CASCADE,
  page_id TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES participants (id),
  origin_id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('typed_text','drawn','walked')),
  change_json TEXT NOT NULL,
  target_revision TEXT,
  original_content TEXT,
  status TEXT NOT NULL CHECK (status IN ('awaiting_review','accepted','rejected')),
  proposed_at INTEGER NOT NULL,
  reviewed_by TEXT REFERENCES participants (id),
  reviewed_at INTEGER,
  UNIQUE (space_id, author_id, origin_id)
) STRICT;

-- Una propuesta pareada se atribuye a la persona canónica local, pero conserva
-- también la mano remota que la produjo. Vincular no reescribe procedencia.
CREATE TABLE IF NOT EXISTS shared_proposal_federated_origins (
  proposal_id TEXT PRIMARY KEY REFERENCES shared_proposals (id) ON DELETE CASCADE,
  relationship_id TEXT NOT NULL,
  source_instance TEXT NOT NULL,
  source_participant TEXT NOT NULL,
  source_subject TEXT NOT NULL,
  recorded_at INTEGER NOT NULL
) STRICT;

CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5 (
    title,
    content = 'pages',
    content_rowid = 'rowid',
    tokenize = 'unicode61 remove_diacritics 2'
);

CREATE VIRTUAL TABLE IF NOT EXISTS glosses_fts USING fts5 (
    content,
    content = 'block_glosses',
    content_rowid = 'rowid',
    tokenize = 'unicode61 remove_diacritics 2'
);

CREATE VIRTUAL TABLE IF NOT EXISTS pages_search USING fts5 (
    title,
    content = 'pages',
    content_rowid = 'rowid',
    tokenize = 'trigram remove_diacritics 1'
);

CREATE VIRTUAL TABLE IF NOT EXISTS blocks_search USING fts5 (
    content,
    content = 'blocks',
    content_rowid = 'rowid',
    tokenize = 'trigram remove_diacritics 1'
);

CREATE VIRTUAL TABLE IF NOT EXISTS property_values_search USING fts5 (
    value,
    content = 'property_assignments',
    content_rowid = 'rowid',
    tokenize = 'trigram remove_diacritics 1'
);

CREATE VIRTUAL TABLE IF NOT EXISTS glosses_search USING fts5 (
    content,
    content = 'block_glosses',
    content_rowid = 'rowid',
    tokenize = 'trigram remove_diacritics 1'
);

CREATE TRIGGER IF NOT EXISTS blocks_fts_insert AFTER INSERT ON blocks BEGIN
    INSERT INTO blocks_fts (rowid, content) VALUES (new.rowid, new.content);
END;

CREATE TRIGGER IF NOT EXISTS blocks_fts_delete AFTER DELETE ON blocks BEGIN
    INSERT INTO blocks_fts (blocks_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
END;

CREATE TRIGGER IF NOT EXISTS blocks_fts_update AFTER UPDATE OF content ON blocks BEGIN
    INSERT INTO blocks_fts (blocks_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
    INSERT INTO blocks_fts (rowid, content) VALUES (new.rowid, new.content);
END;

CREATE TRIGGER IF NOT EXISTS pages_fts_insert AFTER INSERT ON pages BEGIN
    INSERT INTO pages_fts (rowid, title) VALUES (new.rowid, new.title);
END;

CREATE TRIGGER IF NOT EXISTS pages_fts_delete AFTER DELETE ON pages BEGIN
    INSERT INTO pages_fts (pages_fts, rowid, title) VALUES ('delete', old.rowid, old.title);
END;

CREATE TRIGGER IF NOT EXISTS pages_fts_update AFTER UPDATE OF title ON pages BEGIN
    INSERT INTO pages_fts (pages_fts, rowid, title) VALUES ('delete', old.rowid, old.title);
    INSERT INTO pages_fts (rowid, title) VALUES (new.rowid, new.title);
END;

CREATE TRIGGER IF NOT EXISTS glosses_fts_insert AFTER INSERT ON block_glosses BEGIN
    INSERT INTO glosses_fts (rowid, content) VALUES (new.rowid, new.content);
END;

CREATE TRIGGER IF NOT EXISTS glosses_fts_delete AFTER DELETE ON block_glosses BEGIN
    INSERT INTO glosses_fts (glosses_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
END;

CREATE TRIGGER IF NOT EXISTS glosses_fts_update AFTER UPDATE OF content ON block_glosses BEGIN
    INSERT INTO glosses_fts (glosses_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
    INSERT INTO glosses_fts (rowid, content) VALUES (new.rowid, new.content);
END;

CREATE TRIGGER IF NOT EXISTS pages_search_insert AFTER INSERT ON pages BEGIN
    INSERT INTO pages_search (rowid, title) VALUES (new.rowid, new.title);
END;
CREATE TRIGGER IF NOT EXISTS pages_search_delete AFTER DELETE ON pages BEGIN
    INSERT INTO pages_search (pages_search, rowid, title) VALUES ('delete', old.rowid, old.title);
END;
CREATE TRIGGER IF NOT EXISTS pages_search_update AFTER UPDATE OF title ON pages BEGIN
    INSERT INTO pages_search (pages_search, rowid, title) VALUES ('delete', old.rowid, old.title);
    INSERT INTO pages_search (rowid, title) VALUES (new.rowid, new.title);
END;

CREATE TRIGGER IF NOT EXISTS blocks_search_insert AFTER INSERT ON blocks BEGIN
    INSERT INTO blocks_search (rowid, content) VALUES (new.rowid, new.content);
END;
CREATE TRIGGER IF NOT EXISTS blocks_search_delete AFTER DELETE ON blocks BEGIN
    INSERT INTO blocks_search (blocks_search, rowid, content) VALUES ('delete', old.rowid, old.content);
END;
CREATE TRIGGER IF NOT EXISTS blocks_search_update AFTER UPDATE OF content ON blocks BEGIN
    INSERT INTO blocks_search (blocks_search, rowid, content) VALUES ('delete', old.rowid, old.content);
    INSERT INTO blocks_search (rowid, content) VALUES (new.rowid, new.content);
END;

CREATE TRIGGER IF NOT EXISTS property_values_search_insert AFTER INSERT ON property_assignments BEGIN
    INSERT INTO property_values_search (rowid, value) VALUES (new.rowid, new.value);
END;
CREATE TRIGGER IF NOT EXISTS property_values_search_delete AFTER DELETE ON property_assignments BEGIN
    INSERT INTO property_values_search (property_values_search, rowid, value)
      VALUES ('delete', old.rowid, old.value);
END;
CREATE TRIGGER IF NOT EXISTS property_values_search_update AFTER UPDATE OF value ON property_assignments BEGIN
    INSERT INTO property_values_search (property_values_search, rowid, value)
      VALUES ('delete', old.rowid, old.value);
    INSERT INTO property_values_search (rowid, value) VALUES (new.rowid, new.value);
END;

CREATE TRIGGER IF NOT EXISTS glosses_search_insert AFTER INSERT ON block_glosses BEGIN
    INSERT INTO glosses_search (rowid, content) VALUES (new.rowid, new.content);
END;
CREATE TRIGGER IF NOT EXISTS glosses_search_delete AFTER DELETE ON block_glosses BEGIN
    INSERT INTO glosses_search (glosses_search, rowid, content) VALUES ('delete', old.rowid, old.content);
END;
CREATE TRIGGER IF NOT EXISTS glosses_search_update AFTER UPDATE OF content ON block_glosses BEGIN
    INSERT INTO glosses_search (glosses_search, rowid, content) VALUES ('delete', old.rowid, old.content);
    INSERT INTO glosses_search (rowid, content) VALUES (new.rowid, new.content);
END;

------------------------------------------------------------
-- Medios y publicación
------------------------------------------------------------

-- Los binarios viven en el almacén de objetos direccionado por hash; aquí sólo
-- su metadata y sus relaciones.
CREATE TABLE IF NOT EXISTS media (
    hash           TEXT PRIMARY KEY,
    media_type     TEXT NOT NULL,
    byte_size      INTEGER NOT NULL,
    custody        TEXT NOT NULL CHECK (custody IN ('internal', 'external_reference')),
    original_name  TEXT,
    description    TEXT,
    alternative_text TEXT,
    created_at     INTEGER NOT NULL
) STRICT;

-- La cascada de validación que va de una grabación al contenido.
--
-- Lo canónico es la cadena, no ninguno de sus eslabones. Vive fuera del registro
-- de operaciones por la misma razón que `media`: una grabación es un activo con
-- ciclo de vida, no un cambio del grafo. Lo que sí pasa por el registro son los
-- bloques que se asientan de ella, con canal `authenticated_voice` y su evidencia.
CREATE TABLE IF NOT EXISTS recordings (
    id                    TEXT PRIMARY KEY,
    graph_id              TEXT NOT NULL REFERENCES graphs (id),
    -- Nulo cuando se descartó el audio, que sólo se puede hacer al final.
    audio_hash            TEXT REFERENCES media (hash),
    media_type            TEXT NOT NULL,
    duration_ms           INTEGER,
    stage                 TEXT NOT NULL CHECK (
                            stage IN ('captured', 'transcribed', 'transcript_validated', 'content_settled')
                          ),
    transcript            TEXT,
    -- El bloque que le guarda el lugar en la escritura, cuando se habló dentro de
    -- un documento. Nulo cuando la grabación no tiene lugar: existe por sí sola y
    -- se asentará donde su hablante decida después. Si el bloque se borra antes
    -- de asentar, esto vuelve a nulo y la grabación sobrevive.
    placed_in_block       TEXT REFERENCES blocks (id) ON DELETE SET NULL,
    -- Quien habla y cuándo. Sin autenticación todavía, se asume el propietario,
    -- y queda dicho en la referencia en vez de fingir que está probado.
    evidence_reference    TEXT NOT NULL,
    evidence_captured_at  INTEGER NOT NULL,
    captured_by           TEXT NOT NULL REFERENCES participants (id),
    captured_at           INTEGER NOT NULL,
    validated_by          TEXT REFERENCES participants (id),
    validated_at          INTEGER
) STRICT;

-- La denominación de origen de un bloque. Va aparte del bloque porque el
-- contenido cambia y el origen no: reescribir lo dicho no cambia que se dijo.
CREATE TABLE IF NOT EXISTS spoken_origins (
    block_id      TEXT PRIMARY KEY REFERENCES blocks (id) ON DELETE CASCADE,
    recording_id  TEXT NOT NULL REFERENCES recordings (id)
) STRICT;

CREATE INDEX IF NOT EXISTS spoken_origins_by_recording ON spoken_origins (recording_id);

-- La ruta tal como está escrita en el Markdown, y el objeto al que resuelve.
--
-- Vive aparte de `media` por dos razones. La primera es que `media` está
-- indexada por contenido: dos rutas distintas con los mismos bytes son un solo
-- objeto, y no cabrían en una columna de `media`. La segunda es que el texto del
-- bloque no se toca. El bloque sigue diciendo `../assets/foo.png` —que es lo que
-- mantiene la proyección Markdown portable y legible fuera de Vera— y la
-- resolución ocurre al presentar, no al guardar.
CREATE TABLE IF NOT EXISTS media_references (
    graph_id  TEXT NOT NULL REFERENCES graphs (id),
    path      TEXT NOT NULL,
    hash      TEXT NOT NULL REFERENCES media (hash),
    PRIMARY KEY (graph_id, path)
) STRICT;

CREATE INDEX IF NOT EXISTS media_references_by_hash ON media_references (hash);

CREATE TABLE IF NOT EXISTS personal_sites (
    id                TEXT PRIMARY KEY,
    graph_id          TEXT NOT NULL REFERENCES graphs (id),
    owner_id          TEXT NOT NULL REFERENCES participants (id),
    title             TEXT NOT NULL,
    canonical_domain  TEXT NOT NULL,
    entry_point       TEXT REFERENCES pages (id) ON DELETE SET NULL,
    transparent_block_traceability INTEGER NOT NULL DEFAULT 0 CHECK (transparent_block_traceability IN (0, 1))
) STRICT;

-- Publicar es una operación, no un atributo de la página: deja escrito qué
-- revisión de qué página quedó en qué dirección de qué sitio, cuándo y de qué
-- mano. `revision_operation_id` apunta al registro canónico y no a la tabla
-- `revisions`, que es su materialización: una operación aceptada deja
-- exactamente una revisión, así que nombrar la operación nombra la revisión sin
-- un segundo identificador que mantener de acuerdo con el primero.
CREATE TABLE IF NOT EXISTS publications (
    id                     TEXT PRIMARY KEY,
    site_id                TEXT NOT NULL REFERENCES personal_sites (id),
    page_id                TEXT NOT NULL REFERENCES pages (id),
    revision_operation_id  TEXT NOT NULL REFERENCES operations (id),
    path                   TEXT NOT NULL,
    published_at           INTEGER NOT NULL,
    published_by           TEXT NOT NULL REFERENCES participants (id)
) STRICT;

-- @invariant PublicationPathIsUniqueWithinSite
CREATE UNIQUE INDEX IF NOT EXISTS publications_path ON publications (site_id, path);

------------------------------------------------------------
-- Preferencias de sesión (RememberedSessionPresentation)
------------------------------------------------------------

CREATE TABLE IF NOT EXISTS workspaces (
    participant_id          TEXT NOT NULL REFERENCES participants (id),
    graph_id                TEXT NOT NULL REFERENCES graphs (id),
    active_page             TEXT REFERENCES pages (id),
    layout                  TEXT NOT NULL DEFAULT 'split'
                                CHECK (layout IN ('text_only', 'graph_only', 'split')),
    split_divider_position  REAL NOT NULL DEFAULT 0.5,
    graph_view              TEXT NOT NULL DEFAULT 'graph_2d'
                                CHECK (graph_view IN ('graph_2d', 'graph_3d', 'graph_d4')),
    colour_scheme           TEXT NOT NULL DEFAULT 'light'
                                CHECK (colour_scheme IN ('light', 'dark')),
    -- Los tokens de diseño, como JSON. Van con el participante y no con el
    -- navegador: el sistema de diseño es de quien lo ajustó, no del aparato
    -- desde el que lo ajustó. Guardarlos como texto y no en columnas evita que
    -- añadir un token pida una migración del esquema; lo que los valida es
    -- DEFAULT_TOKENS en el cliente, que es donde se sabe qué token existe.
    design_tokens           TEXT,
    -- Cuántos saltos alcanza el mapa desde la página en foco. Saltos y no
    -- cantidad de nodos: la pregunta es «qué tan lejos de aquí», que es un hecho
    -- del grafo y no de la pantalla.
    graph_reach             INTEGER,
    -- Preferencias visuales estables del participante. La cámara, el zoom y
    -- los paneles transitorios no viven aquí: describen una sesión concreta.
    front_matter_open       INTEGER NOT NULL DEFAULT 0
                                CHECK (front_matter_open IN (0, 1)),
    graph_journals          INTEGER NOT NULL DEFAULT 0
                                CHECK (graph_journals IN (0, 1)),
    graph_auto_rotate       INTEGER NOT NULL DEFAULT 0
                                CHECK (graph_auto_rotate IN (0, 1)),
    PRIMARY KEY (participant_id, graph_id)
) STRICT;

-- collapsed:: del corpus importado es estado de interfaz, no contenido.
CREATE TABLE IF NOT EXISTS block_collapse_state (
    participant_id  TEXT NOT NULL REFERENCES participants (id),
    block_id        TEXT NOT NULL REFERENCES blocks (id) ON DELETE CASCADE,
    collapsed       INTEGER NOT NULL CHECK (collapsed IN (0, 1)),
    PRIMARY KEY (participant_id, block_id)
) STRICT;

-- El montaje inicial que el dueño decidió para todas las proyecciones. Es
-- presentación compartida, no contenido: no entra al registro de operaciones.
CREATE TABLE IF NOT EXISTS block_presentation_folds (
    block_id        TEXT PRIMARY KEY REFERENCES blocks (id) ON DELETE CASCADE,
    set_by          TEXT NOT NULL REFERENCES participants (id),
    set_at          INTEGER NOT NULL
) STRICT;

------------------------------------------------------------
-- Participación de agentes (agent-participation.allium)
------------------------------------------------------------

-- Credenciales de agente.
--
-- No pasan por `operations` y es deliberado: una credencial no es contenido del
-- grafo. Emitirla y retirarla no cambia lo que el corpus dice, del mismo modo
-- que plegar un bloque no lo cambia. El registro canónico guarda lo que se
-- escribió, no quién tenía permiso para escribirlo.
--
-- @invariant TheSecretIsNeverStored: aquí sólo vive el digest. El secreto se
-- devuelve una vez, al emitirlo, y no se puede reconstruir desde esta tabla.
CREATE TABLE IF NOT EXISTS access_tokens (
    id              TEXT PRIMARY KEY,
    graph_id        TEXT NOT NULL REFERENCES graphs (id),
    participant_id  TEXT NOT NULL REFERENCES participants (id),
    secret_digest   TEXT NOT NULL UNIQUE,
    -- Los alcances van como lista separada por comas y ordenada. Son tres y no
    -- se consultan por alcance; una tabla aparte costaría una unión por petición
    -- para no ganar nada.
    scopes          TEXT NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
    label           TEXT NOT NULL,
    issued_by       TEXT NOT NULL REFERENCES participants (id),
    issued_at       INTEGER NOT NULL,
    expires_at      INTEGER,
    revoked_at      INTEGER,
    last_used_at    INTEGER,
    -- @invariant RevokedCredentialsAreInert
    CHECK (status <> 'revoked' OR revoked_at IS NOT NULL)
) STRICT;

CREATE INDEX IF NOT EXISTS access_tokens_by_participant
    ON access_tokens (graph_id, participant_id);

-- Clientes OAuth públicos y concesiones revocables para conectores MCP.
CREATE TABLE IF NOT EXISTS oauth_clients (
    id TEXT PRIMARY KEY, graph_id TEXT NOT NULL REFERENCES graphs(id), name TEXT NOT NULL,
    redirect_uris TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('active','revoked')),
    created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS oauth_authorization_requests (
    id TEXT PRIMARY KEY, graph_id TEXT NOT NULL REFERENCES graphs(id),
    client_id TEXT NOT NULL REFERENCES oauth_clients(id), redirect_uri TEXT NOT NULL,
    state TEXT NOT NULL, scopes TEXT NOT NULL, code_challenge TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending','approved','denied')),
    created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, decided_at INTEGER
) STRICT;
CREATE TABLE IF NOT EXISTS oauth_authorization_codes (
    code_digest TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE REFERENCES oauth_authorization_requests(id),
    participant_id TEXT NOT NULL REFERENCES participants(id), approved_by TEXT NOT NULL REFERENCES participants(id),
    scopes TEXT NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER
) STRICT;
CREATE TABLE IF NOT EXISTS oauth_grants (
    id TEXT PRIMARY KEY, graph_id TEXT NOT NULL REFERENCES graphs(id), client_id TEXT NOT NULL REFERENCES oauth_clients(id),
    participant_id TEXT NOT NULL REFERENCES participants(id), approved_by TEXT NOT NULL REFERENCES participants(id),
    scopes TEXT NOT NULL, refresh_digest TEXT NOT NULL UNIQUE,
    credential_id TEXT NOT NULL REFERENCES access_tokens(id), status TEXT NOT NULL CHECK(status IN ('active','revoked')),
    created_at INTEGER NOT NULL, last_used_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS oauth_grants_by_participant ON oauth_grants(graph_id,participant_id,status);

-- El cerco de una credencial: qué clase puede plantar y con qué se marca.
--
-- Una credencial cercada escribe sin que nadie revise, a cambio de no poder
-- salir de casa: crea páginas de la clase concedida, escribe dentro de las que
-- ella plantó, y no borra nada aunque traiga el alcance `discard`. Ver
-- specs/confined-writing.allium.
--
-- Una fila por credencial cercada, y ninguna para las que escriben sin cerco: el
-- cerco se concede, no es un régimen que caiga sobre lo que ya existe.
--
-- No guarda qué páginas plantó. Eso se deriva del registro de operaciones —quién
-- sometió el `create_page` de cada página—, que ya lo sabe y no puede
-- desincronizarse de lo que de verdad pasó.
CREATE TABLE IF NOT EXISTS confinements (
    token_id    TEXT PRIMARY KEY REFERENCES access_tokens (id) ON DELETE CASCADE,
    graph_id    TEXT NOT NULL REFERENCES graphs (id),
    -- La clase de cosa que puede crear, con la palabra del corpus.
    kind        TEXT NOT NULL,
    -- Con qué se marca su procedencia. Nulo cuando no se quiso marcar nada.
    source      TEXT,
    -- @invariant AFenceIsGrantedByAPerson
    granted_by  TEXT NOT NULL REFERENCES participants (id),
    granted_at  INTEGER NOT NULL
) STRICT;

-- Y el índice que hace barato preguntar quién plantó una página: se pregunta en
-- cada escritura de una credencial cercada, y sin él es un recorrido del log.
CREATE INDEX IF NOT EXISTS operations_by_subject
    ON operations (subject_id, change_kind);

-- De qué mano salió el texto que un bloque tiene ahora.
--
-- @invariant GeneratedContentIsAlwaysDistinguishable: se materializa aquí para
-- que distinguir lo escrito de lo generado sea una lectura y no un recorrido del
-- registro. Es reconstruible desde `operations`, como todo lo demás.
--
-- Vive aparte de `spoken_origins` porque responden preguntas distintas: uno dice
-- de dónde vinieron las palabras y el otro quién las escribió por última vez. Un
-- bloque puede tener los dos y nombrar participantes distintos en cada uno.
CREATE TABLE IF NOT EXISTS block_authorship (
    block_id        TEXT PRIMARY KEY REFERENCES blocks (id) ON DELETE CASCADE,
    participant_id  TEXT NOT NULL REFERENCES participants (id),
    channel         TEXT NOT NULL CHECK (
                        channel IN ('typed_text', 'authenticated_voice',
                                    'agent_generation', 'import', 'walked',
                                    'drawn')),
    written_at      INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS block_authorship_by_participant
    ON block_authorship (participant_id);


-- ---------------------------------------------------------------------------
-- Servicios de fuera: lo que Vera necesita presentar para hablar con ellos
-- ---------------------------------------------------------------------------

-- El secreto de un servicio, y sólo el secreto.
--
-- Una página de servicio gobierna todo lo demás a la vista —qué servicio es, qué
-- biblioteca, qué colecciones, cuándo se sincronizó— porque eso es conocimiento y
-- el conocimiento vive en el corpus. El secreto no: es un valor que hay que
-- poder presentar y que no se puede publicar.
--
-- Fuera del log a propósito. El log es append-only y es lo que hace auditable a
-- Vera; una clave escrita ahí no se puede desescribir nunca, ni rotándola ni
-- borrando el bloque. Aquí, en cambio, olvidar una clave la borra de verdad, que
-- es lo único que significa «olvidar» tratándose de un secreto.
--
-- Y por eso mismo no viaja: no entra al Markdown que se copia o se descarga, no
-- entra a la proyección, no se indexa y no se publica. Lo que la página enseña de
-- él es que está guardado, cuándo, y sus últimos caracteres.
--
-- Ver specs/service-connections.allium.
CREATE TABLE IF NOT EXISTS service_secrets (
    graph_id      TEXT NOT NULL REFERENCES graphs (id),
    -- La página que gobierna este servicio. Borrarla olvida su secreto: una
    -- credencial sin página que la explique es una llave sin puerta.
    page_id       TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
    -- Cuál de las credenciales de ese servicio es. Casi siempre una —«clave»—,
    -- pero hay servicios que piden dos, y nombrarlas es más barato que
    -- descubrir el día que haga falta que aquí sólo cabía una.
    name          TEXT NOT NULL,
    secret        TEXT NOT NULL,
    saved_at      INTEGER NOT NULL,
    last_used_at  INTEGER,
    PRIMARY KEY (graph_id, page_id, name)
) STRICT;


-- ---------------------------------------------------------------------------
-- Registro de exposición: qué memoria salió, hacia dónde y bajo qué concesión
-- ---------------------------------------------------------------------------

-- El log de operaciones cuenta lo que se escribió, y eso bastaba mientras todo
-- el que entraba escribía. Una inteligencia artificial hace algo que el log no
-- ve: recibe. Se lleva páginas, extractos y contexto sin modificar una coma, y
-- de eso no quedaba rastro.
--
-- Vive en la API y no en el adaptador MCP, y la diferencia es la que decide si
-- esto sirve: en MCP, el mayor lector del corpus —un agente que entra por HTTP
-- directo— quedaría fuera del registro y el registro sería decorativo. Aquí lo
-- hereda toda puerta.
--
-- Se mide lo entregado sin duplicar el corpus: una búsqueda que devolvió doce
-- extractos registra doce identidades distintas, no doce filas auxiliares. El
-- texto completo y las direcciones individuales no se guardan; hacerlo dejaría
-- una segunda estructura del corpus dentro del registro que existe para vigilar
-- la puerta.
--
-- Ver specs/mcp-server.allium, contrato WhatWasReadIsRecorded.
CREATE TABLE IF NOT EXISTS exposures (
    id              TEXT PRIMARY KEY,
    graph_id        TEXT NOT NULL REFERENCES graphs (id),
    -- Quién se lo llevó. Sale de la credencial, nunca de lo que diga quien pide.
    participant_id  TEXT NOT NULL REFERENCES participants (id),
    -- Con qué credencial, para poder revocar sabiendo qué se revoca. Nulo cuando
    -- la lectura entró sin credencial, que es hoy el caso del cliente web: no se
    -- oculta esa ausencia, se registra como lo que es.
    credential_id   TEXT REFERENCES access_tokens (id),
    -- Qué cliente dijo ser. Se registra y no se cree.
    client          TEXT,
    -- Por dónde entró y qué pidió.
    surface         TEXT NOT NULL,
    subject         TEXT NOT NULL,
    outcome         TEXT NOT NULL,
    -- Cuánto viajó, en caracteres. Un número tosco a propósito: sirve para ver
    -- de un vistazo cuánta memoria salió por ahí, no para facturar.
    volume          INTEGER NOT NULL,
    -- Cuántas identidades estables distintas viajaron en esta respuesta.
    delivered_count INTEGER NOT NULL DEFAULT 0,
    at              INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS exposures_by_participant ON exposures (participant_id, at);
CREATE INDEX IF NOT EXISTS exposures_by_time ON exposures (at);


-- ---------------------------------------------------------------------------
-- Conversaciones con agentes: solicitudes durables, respuestas y propuestas
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS agent_conversations (
    id              TEXT PRIMARY KEY,
    graph_id        TEXT NOT NULL REFERENCES graphs (id),
    human_id        TEXT NOT NULL REFERENCES participants (id),
    agent_id        TEXT NOT NULL REFERENCES participants (id),
    title           TEXT NOT NULL,
    scope_kind      TEXT NOT NULL DEFAULT 'library' CHECK (scope_kind IN ('library', 'page', 'block')),
    scope_page_id   TEXT REFERENCES pages (id) ON DELETE SET NULL,
    scope_block_id  TEXT REFERENCES blocks (id) ON DELETE SET NULL,
    status          TEXT NOT NULL CHECK (status IN ('active', 'closed')),
    created_at      INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS agent_requests (
    id                 TEXT PRIMARY KEY,
    conversation_id    TEXT NOT NULL REFERENCES agent_conversations (id),
    graph_id            TEXT NOT NULL REFERENCES graphs (id),
    asked_by            TEXT NOT NULL REFERENCES participants (id),
    modality            TEXT NOT NULL CHECK (modality IN ('audio', 'command', 'block', 'conversation_page', 'page')),
    text                TEXT NOT NULL,
    source_page_id      TEXT REFERENCES pages (id) ON DELETE SET NULL,
    source_block_id     TEXT REFERENCES blocks (id) ON DELETE SET NULL,
    recording_id        TEXT REFERENCES recordings (id) ON DELETE SET NULL,
    context_snapshot    TEXT NOT NULL,
    retry_of            TEXT REFERENCES agent_requests (id),
    status              TEXT NOT NULL CHECK (status IN ('queued', 'working', 'answered', 'failed', 'cancelled')),
    dispatch_status     TEXT NOT NULL CHECK (dispatch_status IN ('pending', 'delivered', 'failed')),
    dispatch_attempts   INTEGER NOT NULL DEFAULT 0,
    created_at          INTEGER NOT NULL,
    started_at          INTEGER,
    finished_at         INTEGER,
    last_dispatch_at    INTEGER,
    failure_reason      TEXT
) STRICT;

CREATE INDEX IF NOT EXISTS agent_requests_by_source
    ON agent_requests (source_page_id, source_block_id, created_at);
CREATE INDEX IF NOT EXISTS agent_requests_pending
    ON agent_requests (status, dispatch_status, created_at);

CREATE TABLE IF NOT EXISTS agent_request_events (
    id              TEXT PRIMARY KEY,
    request_id      TEXT NOT NULL REFERENCES agent_requests (id) ON DELETE CASCADE,
    kind            TEXT NOT NULL CHECK (kind IN ('stage', 'tool', 'pending')),
    text            TEXT NOT NULL,
    created_by      TEXT NOT NULL REFERENCES participants (id),
    created_at      INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS agent_request_events_by_request
    ON agent_request_events (request_id, created_at);

-- Investigación pública de la bibliotecaria. Estos recibos demuestran qué se
-- buscó y abrió; el contenido sólo entra al corpus mediante una operación
-- ordinaria y con su linaje propio.
CREATE TABLE IF NOT EXISTS external_research_assignments (
    id                    TEXT PRIMARY KEY,
    request_id            TEXT NOT NULL UNIQUE REFERENCES agent_requests (id) ON DELETE CASCADE,
    librarian_id          TEXT NOT NULL REFERENCES participants (id),
    requested_by          TEXT NOT NULL REFERENCES participants (id),
    purpose               TEXT NOT NULL,
    scope                 TEXT NOT NULL,
    completion_criterion  TEXT NOT NULL,
    opened_at             INTEGER NOT NULL,
    status                TEXT NOT NULL CHECK (status IN ('open','completed','failed','cancelled')),
    closed_at             INTEGER
) STRICT;

CREATE TABLE IF NOT EXISTS external_searches (
    id                TEXT PRIMARY KEY,
    assignment_id     TEXT NOT NULL REFERENCES external_research_assignments (id) ON DELETE CASCADE,
    query             TEXT NOT NULL,
    provider          TEXT NOT NULL,
    searched_at       INTEGER NOT NULL,
    result_urls_json  TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS external_searches_by_assignment
    ON external_searches (assignment_id, searched_at);

CREATE TABLE IF NOT EXISTS external_retrievals (
    id              TEXT PRIMARY KEY,
    assignment_id   TEXT NOT NULL REFERENCES external_research_assignments (id) ON DELETE CASCADE,
    requested_url   TEXT NOT NULL,
    final_url       TEXT,
    media_type      TEXT,
    content_digest  TEXT,
    retrieved_at    INTEGER NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('retrieved','blocked','unsupported','failed')),
    diagnostic      TEXT
) STRICT;

CREATE INDEX IF NOT EXISTS external_retrievals_by_assignment
    ON external_retrievals (assignment_id, retrieved_at);

CREATE TABLE IF NOT EXISTS agent_replies (
    id              TEXT PRIMARY KEY,
    request_id      TEXT NOT NULL UNIQUE REFERENCES agent_requests (id) ON DELETE CASCADE,
    answered_by     TEXT NOT NULL REFERENCES participants (id),
    text            TEXT NOT NULL,
    lineage_relation TEXT NOT NULL DEFAULT 'direct' CHECK (
                         lineage_relation IN ('direct','mediated','derived','coauthored')),
    lineage_participant_id TEXT REFERENCES participants (id),
    lineage_source_kind TEXT CHECK (
                         lineage_source_kind IN ('conversation','recording','page','block','document','external')),
    lineage_source_reference TEXT,
    created_at      INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS agent_operation_proposals (
    id              TEXT PRIMARY KEY,
    reply_id        TEXT NOT NULL UNIQUE REFERENCES agent_replies (id) ON DELETE CASCADE,
    proposed_by     TEXT NOT NULL REFERENCES participants (id),
    changes_json    TEXT NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('proposed', 'accepted', 'rejected')),
    proposed_at     INTEGER NOT NULL,
    decided_changes_json TEXT,
    decided_by      TEXT REFERENCES participants (id),
    decided_at      INTEGER
) STRICT;

-- Una corrección propuesta por cualquier agente, independiente de una
-- conversación o espacio compartido. Todavía no es contenido: sólo aceptar
-- contra la misma revisión crea una operación canónica.
CREATE TABLE IF NOT EXISTS operation_review_proposals (
    id                TEXT PRIMARY KEY,
    graph_id          TEXT NOT NULL REFERENCES graphs (id),
    proposed_by       TEXT NOT NULL REFERENCES participants (id),
    origin_id         TEXT NOT NULL,
    channel           TEXT NOT NULL,
    page_id           TEXT NOT NULL,
    block_id          TEXT NOT NULL,
    change_json       TEXT NOT NULL,
    target_revision   TEXT NOT NULL,
    original_content  TEXT NOT NULL,
    purpose           TEXT NOT NULL,
    status            TEXT NOT NULL CHECK (
                        status IN ('awaiting_review','accepted','rejected','conflicted')
                      ),
    proposed_at       INTEGER NOT NULL,
    decided_by        TEXT REFERENCES participants (id),
    decided_at        INTEGER,
    UNIQUE (graph_id, proposed_by, origin_id)
) STRICT;

CREATE INDEX IF NOT EXISTS operation_review_proposals_pending
    ON operation_review_proposals (graph_id, status, proposed_at);
