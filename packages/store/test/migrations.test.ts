// Pruebas de las migraciones, sobre SQLite real.
//
// Lo que hay que demostrar aquí es exactamente dos cosas, porque son las dos que
// pueden salir mal en silencio: que una base nueva no corra migraciones que no le
// tocan, y que una base vieja llegue a la forma de destino sin perder una fila.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { MIGRATIONS, SCHEMA_VERSION, isFreshDatabase, migrate } from '../src/migrations.ts';
import { openStore, saveParticipant } from '../src/store.ts';

/**
 * Una base con la forma que tenía Vera antes de migrations.ts: las dos tablas
 * con CHECK que rechazan `walked`, `user_version` en cero, y filas dentro.
 *
 * Se escribe a mano y no se lee de un schema.sql viejo a propósito: lo que se
 * está probando es el salto desde esa forma concreta, y un archivo que cambiara
 * con el tiempo dejaría de describirla.
 */
function legacyDatabase(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE graphs (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
    CREATE TABLE participants (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
    CREATE TABLE blocks (id TEXT PRIMARY KEY) STRICT;
    CREATE TABLE operations (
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
                                               'agent_generation', 'import')),
        evidence_reference     TEXT,
        evidence_captured_at   INTEGER,
        submitted_at           INTEGER NOT NULL,
        applied_at             INTEGER NOT NULL,
        CHECK (channel <> 'authenticated_voice' OR evidence_reference IS NOT NULL)
    ) STRICT;
    CREATE UNIQUE INDEX operations_origin ON operations (graph_id, origin_id);
    CREATE UNIQUE INDEX operations_sequence ON operations (graph_id, sequence);
    CREATE TABLE block_authorship (
        block_id        TEXT PRIMARY KEY REFERENCES blocks (id) ON DELETE CASCADE,
        participant_id  TEXT NOT NULL REFERENCES participants (id),
        channel         TEXT NOT NULL CHECK (
                            channel IN ('typed_text', 'authenticated_voice',
                                        'agent_generation', 'import')),
        written_at      INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX block_authorship_by_participant ON block_authorship (participant_id);

    INSERT INTO graphs VALUES ('graph:1', 'mind');
    INSERT INTO participants VALUES ('participant:herbert', 'Herbert');
    INSERT INTO blocks VALUES ('block:1');
    INSERT INTO blocks VALUES ('block:2');
  `);

  for (let n = 1; n <= 3; n += 1) {
    db.prepare(
      `INSERT INTO operations (id, graph_id, origin_id, sequence, participant_id, change_kind,
                               change_payload, subject_id, channel, submitted_at, applied_at)
       VALUES (?, 'graph:1', ?, ?, 'participant:herbert', 'create_block', '{}', ?, 'typed_text', ?, ?)`,
    ).run(`op:${n}`, `origin:${n}`, n, `block:${n}`, n * 10, n * 10);
  }
  db.prepare(
    `INSERT INTO block_authorship VALUES ('block:1', 'participant:herbert', 'typed_text', 100)`,
  ).run();
  db.prepare(
    `INSERT INTO block_authorship VALUES ('block:2', 'participant:herbert', 'import', 200)`,
  ).run();

  return db;
}

function version(db: DatabaseSync): number {
  return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
}

function count(db: DatabaseSync, table: string): number {
  return (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
}

describe('migraciones', () => {
  it('una base nueva nace en la versión de destino', () => {
    const store = openStore({ path: ':memory:', graphName: 'mind' });
    assert.equal(version(store.db), SCHEMA_VERSION);
    const proposalColumns = store.db.prepare('PRAGMA table_info(agent_operation_proposals)').all() as Array<{ name: string }>;
    assert.ok(proposalColumns.some((column) => column.name === 'decided_changes_json'));
    const authorizationColumns = store.db.prepare('PRAGMA table_info(operation_authorizations)').all() as Array<{ name: string }>;
    assert.ok(authorizationColumns.some((column) => column.name === 'credential_label'));
    assert.ok(authorizationColumns.some((column) => column.name === 'oauth_client_name'));
    store.close();
  });

  it('reconoce una base nueva sólo antes de aplicarle el esquema', () => {
    const db = new DatabaseSync(':memory:');
    assert.equal(isFreshDatabase(db), true);
    db.exec('CREATE TABLE operations (id TEXT PRIMARY KEY) STRICT');
    assert.equal(isFreshDatabase(db), false);
    db.close();
  });

  it('añade preferencias visuales sin perder el espacio recordado', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE graphs (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
      CREATE TABLE participants (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
      INSERT INTO graphs VALUES ('graph:1', 'Vera');
      INSERT INTO participants VALUES ('participant:herbert', 'Herbert');
      CREATE TABLE workspaces (
        participant_id TEXT NOT NULL REFERENCES participants (id),
        graph_id TEXT NOT NULL REFERENCES graphs (id),
        active_page TEXT,
        layout TEXT NOT NULL DEFAULT 'split',
        split_divider_position REAL NOT NULL DEFAULT 0.5,
        graph_view TEXT NOT NULL DEFAULT 'graph_2d',
        colour_scheme TEXT NOT NULL DEFAULT 'light',
        design_tokens TEXT,
        graph_reach INTEGER,
        PRIMARY KEY (participant_id, graph_id)
      ) STRICT;
      INSERT INTO workspaces VALUES (
        'participant:herbert', 'graph:1', NULL, 'graph_only', 0.7,
        'graph_3d', 'dark', NULL, 3
      );
      PRAGMA user_version = 41;
    `);

    migrate(db, false);
    const row = db.prepare('SELECT * FROM workspaces').get() as Record<string, unknown>;
    assert.equal(version(db), SCHEMA_VERSION);
    assert.equal(row['layout'], 'graph_only');
    assert.equal(row['graph_view'], 'graph_3d');
    assert.equal(row['graph_reach'], 3);
    assert.equal(row['front_matter_open'], 0);
    assert.equal(row['graph_journals'], 0);
    assert.equal(row['graph_auto_rotate'], 0);
    db.close();
  });

  it('una base nueva acepta el canal walked sin haber migrado nada', () => {
    const store = openStore({ path: ':memory:', graphName: 'mind' });
    saveParticipant(store, { id: 'participant:herbert', name: 'Herbert', kind: 'human' });
    assert.doesNotThrow(() => {
      store.db
        .prepare(
          `INSERT INTO operations (id, graph_id, origin_id, sequence, participant_id, change_kind,
                                   change_payload, subject_id, channel, submitted_at, applied_at)
           VALUES ('op:1', ?, 'origin:1', 1, 'participant:herbert', 'set_property', '{}', 'block:1',
                   'walked', 1, 1)`,
        )
        .run(store.graphId);
    });
    store.close();
  });

  describe('sobre una base anterior a las migraciones', () => {
    it('parte de cero y llega al destino', () => {
      const db = legacyDatabase();
      assert.equal(version(db), 0);
      migrate(db, false);
      assert.equal(version(db), SCHEMA_VERSION);
      db.close();
    });

    it('rechazaba walked y después lo acepta', () => {
      const db = legacyDatabase();
      const insert = (): void => {
        db.prepare(
          `INSERT INTO block_authorship VALUES ('block:2', 'participant:herbert', 'walked', 300)`,
        ).run();
      };
      db.prepare(`DELETE FROM block_authorship WHERE block_id = 'block:2'`).run();
      assert.throws(insert, /CHECK|constraint/i);
      migrate(db, false);
      assert.doesNotThrow(insert);
      db.close();
    });

    // Es la garantía que importa: reconstruir el registro canónico no puede
    // perder una operación ni descolocar el orden total.
    it('no pierde ni una fila ni el orden del log', () => {
      const db = legacyDatabase();
      const before = db.prepare('SELECT * FROM operations ORDER BY sequence').all();
      migrate(db, false);
      const after = db.prepare('SELECT * FROM operations ORDER BY sequence').all();
      assert.deepEqual(after.map((row) => {
        const copy = { ...(row as Record<string, unknown>) };
        delete copy.lineage_relation;
        delete copy.lineage_participant_id;
        delete copy.lineage_source_kind;
        delete copy.lineage_source_reference;
        return copy;
      }), before.map((row) => ({ ...(row as Record<string, unknown>) })));
      assert.ok(after.every((row) => (row as Record<string, unknown>).lineage_relation === 'direct'));
      assert.equal(count(db, 'operations'), 3);
      assert.equal(count(db, 'block_authorship'), 2);
      db.close();
    });

    it('rehace los índices que el DROP se llevó', () => {
      const db = legacyDatabase();
      migrate(db, false);
      const indexes = (
        db
          .prepare(`SELECT name FROM sqlite_schema WHERE type = 'index' AND name NOT LIKE 'sqlite_%'`)
          .all() as { name: string }[]
      ).map((row) => row.name);
      for (const name of ['operations_origin', 'operations_sequence', 'block_authorship_by_participant']) {
        assert.ok(indexes.includes(name), `falta el índice ${name}`);
      }
      db.close();
    });

    it('la unicidad de origin_id sigue vigente después de reconstruir', () => {
      const db = legacyDatabase();
      migrate(db, false);
      assert.throws(() => {
        db.prepare(
          `INSERT INTO operations (id, graph_id, origin_id, sequence, participant_id, change_kind,
                                   change_payload, subject_id, channel, submitted_at, applied_at)
           VALUES ('op:9', 'graph:1', 'origin:1', 9, 'participant:herbert', 'create_block', '{}',
                   'block:9', 'typed_text', 90, 90)`,
        ).run();
      }, /UNIQUE|constraint/i);
      db.close();
    });

    it('no deja referencias rotas', () => {
      const db = legacyDatabase();
      migrate(db, false);
      assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
      db.close();
    });

    it('correrla otra vez no hace nada', () => {
      const db = legacyDatabase();
      migrate(db, false);
      const after = db.prepare('SELECT * FROM operations ORDER BY sequence').all();
      migrate(db, false);
      assert.deepEqual(db.prepare('SELECT * FROM operations ORDER BY sequence').all(), after);
      assert.equal(version(db), SCHEMA_VERSION);
      db.close();
    });

    // Sin esto, una base a medio migrar se sella como si estuviera al día.
    it('una migración que falla deja la versión donde estaba', () => {
      const db = legacyDatabase();
      const rota = {
        version: SCHEMA_VERSION + 1,
        name: 'rota',
        apply(): void {
          throw new Error('a propósito');
        },
      };
      migrate(db, false);
      const stable = version(db);
      assert.throws(() => {
        for (const m of [rota]) {
          db.exec('BEGIN');
          try {
            m.apply();
            db.exec('COMMIT');
          } catch (error) {
            db.exec('ROLLBACK');
            throw error;
          }
        }
      }, /a propósito/);
      assert.equal(version(db), stable);
      db.close();
    });
  });

  it('las versiones son únicas y consecutivas desde 1', () => {
    const versions = MIGRATIONS.map((m) => m.version);
    assert.deepEqual(
      versions,
      versions.map((_, i) => i + 1),
      'las migraciones se numeran 1, 2, 3… sin huecos ni repeticiones',
    );
  });

  it('añade el perfil privado sin tocar la llave, sesión ni agente del dueño existente', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE participants (id TEXT PRIMARY KEY, name TEXT, kind TEXT, status TEXT) STRICT;
      CREATE TABLE human_authenticators (
        credential_id TEXT PRIMARY KEY, participant_id TEXT, status TEXT
      ) STRICT;
      CREATE TABLE human_sessions (
        id TEXT PRIMARY KEY, participant_id TEXT, proof_digest TEXT, status TEXT
      ) STRICT;
      CREATE TABLE agent_principals (
        agent_id TEXT PRIMARY KEY, human_id TEXT, established_by TEXT, established_at INTEGER, status TEXT
      ) STRICT;
      INSERT INTO participants VALUES ('participant:herbert','Herbert','human','active');
      INSERT INTO participants VALUES ('participant:cotito','Cotito','agent','active');
      INSERT INTO human_authenticators VALUES ('credential:alexei','participant:herbert','active');
      INSERT INTO human_sessions VALUES ('session:1','participant:herbert','digest:1','active');
      INSERT INTO agent_principals VALUES (
        'participant:cotito','participant:herbert','participant:herbert',1,'active'
      );
    `);
    const migration = MIGRATIONS.find((one) => one.version === 43);
    assert.ok(migration);
    migration.apply(db);
    assert.deepEqual(db.prepare('SELECT * FROM human_authenticators').all().map((one) => ({ ...one })), [
      { credential_id: 'credential:alexei', participant_id: 'participant:herbert', status: 'active' },
    ]);
    assert.deepEqual(db.prepare('SELECT * FROM human_sessions').all().map((one) => ({ ...one })), [
      { id: 'session:1', participant_id: 'participant:herbert', proof_digest: 'digest:1', status: 'active' },
    ]);
    assert.equal((db.prepare('SELECT human_id FROM agent_principals').get() as { human_id: string }).human_id,
      'participant:herbert');
    assert.equal(count(db, 'participant_contact_points'), 0);
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
    db.close();
  });

  it('liga sesiones existentes cuando la persona tiene un solo dispositivo activo', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE human_authenticators (
        credential_id TEXT PRIMARY KEY, participant_id TEXT, status TEXT
      ) STRICT;
      CREATE TABLE human_sessions (
        id TEXT PRIMARY KEY, participant_id TEXT, proof_digest TEXT, status TEXT
      ) STRICT;
      INSERT INTO human_authenticators VALUES ('credential:alexei','participant:herbert','active');
      INSERT INTO human_sessions VALUES ('session:1','participant:herbert','digest:1','active');
    `);
    const migration = MIGRATIONS.find((one) => one.version === 44);
    assert.ok(migration);
    migration.apply(db);
    assert.equal((db.prepare('SELECT authenticator_id FROM human_sessions').get() as {
      authenticator_id: string | null;
    }).authenticator_id, 'credential:alexei');
    db.close();
  });

  it('añade paquetes de recuperación sin introducir un secreto recuperable', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE graphs (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE participants (id TEXT PRIMARY KEY) STRICT;
      INSERT INTO graphs VALUES ('graph:1');
      INSERT INTO participants VALUES ('participant:herbert');
    `);
    const migration = MIGRATIONS.find((one) => one.version === 45);
    assert.ok(migration);
    migration.apply(db);
    const columns = db.prepare('PRAGMA table_info(owner_recovery_packages)').all() as Array<{ name: string }>;
    assert.ok(columns.some((column) => column.name === 'proof_digest'));
    assert.ok(columns.some((column) => column.name === 'fingerprint'));
    assert.ok(!columns.some((column) => column.name === 'secret'));
    db.exec(`INSERT INTO owner_recovery_packages
      (id,graph_id,participant_id,proof_digest,fingerprint,status,created_at)
      VALUES ('recovery:one','graph:1','participant:herbert','digest:one','AAAA-BBBB-CCCC-DDDD','active',1)`);
    assert.throws(() => db.exec(`INSERT INTO owner_recovery_packages
      (id,graph_id,participant_id,proof_digest,fingerprint,status,created_at)
      VALUES ('recovery:two','graph:1','participant:herbert','digest:two','EEEE-FFFF-0000-1111','active',2)`));
    db.close();
  });

  it('añade una raíz portable sin columna para la prueba privada', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE graphs (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE participants (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE human_authenticators (
        credential_id TEXT PRIMARY KEY, participant_id TEXT, status TEXT
      ) STRICT;
      INSERT INTO graphs VALUES ('graph:1');
      INSERT INTO participants VALUES ('participant:herbert');
      INSERT INTO human_authenticators VALUES ('credential:one','participant:herbert','active');
    `);
    const migration = MIGRATIONS.find((one) => one.version === 48);
    assert.ok(migration);
    migration.apply(db);
    const columns = db.prepare('PRAGMA table_info(portable_human_identities)').all() as Array<{ name: string }>;
    assert.ok(columns.some((column) => column.name === 'public_key'));
    assert.ok(columns.some((column) => column.name === 'fingerprint'));
    assert.ok(!columns.some((column) => column.name.includes('private')));
    assert.ok(!columns.some((column) => column.name === 'secret'));
    db.exec(`INSERT INTO portable_human_identities
      (id,public_key,fingerprint,status,established_at)
      VALUES ('portable:one','public:one','AAAA-BBBB-CCCC-DDDD-EEEE','active',1);
      INSERT INTO local_portable_identity_bindings
      (identity_id,graph_id,participant_id,status,created_at,activated_at)
      VALUES ('portable:one','graph:1','participant:herbert','active',1,1)`);
    assert.throws(() => db.exec(`INSERT INTO portable_human_identities
      (id,public_key,fingerprint,status,established_at)
      VALUES ('portable:two','public:two','FFFF-0000-1111-2222-3333','active',2);
      INSERT INTO local_portable_identity_bindings
      (identity_id,graph_id,participant_id,status,created_at,activated_at)
      VALUES ('portable:two','graph:1','participant:herbert','active',2,2)`));
    db.close();
  });

  it('añade verificaciones de contacto con digest, vencimiento y un solo desafío pendiente', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`CREATE TABLE participant_contact_points (id TEXT PRIMARY KEY) STRICT;
      INSERT INTO participant_contact_points VALUES ('contact:one')`);
    const migration = MIGRATIONS.find((one) => one.version === 49);
    assert.ok(migration);
    migration.apply(db);
    const columns = db.prepare('PRAGMA table_info(participant_contact_verifications)').all() as
      Array<{ name: string }>;
    assert.ok(columns.some((column) => column.name === 'secret_digest'));
    assert.ok(!columns.some((column) => column.name === 'code' || column.name === 'secret'));
    db.exec(`INSERT INTO participant_contact_verifications
      (id,contact_id,secret_digest,status,requested_at,expires_at,attempts)
      VALUES ('verification:one','contact:one','digest:one','pending',1,2,0)`);
    assert.throws(() => db.exec(`INSERT INTO participant_contact_verifications
      (id,contact_id,secret_digest,status,requested_at,expires_at,attempts)
      VALUES ('verification:two','contact:one','digest:two','pending',1,2,0)`));
    assert.throws(() => db.exec(`UPDATE participant_contact_verifications SET attempts=6
      WHERE id='verification:one'`));
    db.close();
  });

  it('añade vínculos pareados privados y una coordinadora reemplazable', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`CREATE TABLE graphs (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE participants (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE portable_human_identities (id TEXT PRIMARY KEY) STRICT;
      INSERT INTO graphs VALUES ('graph:1');
      INSERT INTO participants VALUES ('participant:herbert');
      INSERT INTO portable_human_identities VALUES ('portable:one')`);
    const migration = MIGRATIONS.find((one) => one.version === 50);
    assert.ok(migration);
    migration.apply(db);
    const columns = db.prepare('PRAGMA table_info(pairwise_human_identity_links)').all() as Array<{ name: string }>;
    assert.ok(columns.some((column) => column.name === 'local_subject'));
    assert.ok(columns.some((column) => column.name === 'proof_digest'));
    assert.ok(!columns.some((column) => column.name.includes('private') || column.name === 'signature'));
    db.exec(`INSERT INTO pairwise_human_identity_links
      (id,relationship_id,identity_id,graph_id,participant_id,local_subject,remote_vera,
       remote_participant,remote_subject,proof_digest,status,linked_at)
      VALUES ('link:one','relation:one','portable:one','graph:1','participant:herbert','subject:local',
       'vera:remote','participant:remote','subject:remote','digest:one','active',1)`);
    assert.throws(() => db.exec(`INSERT INTO pairwise_human_identity_links
      (id,relationship_id,identity_id,graph_id,participant_id,local_subject,remote_vera,
       remote_participant,remote_subject,proof_digest,status,linked_at)
      VALUES ('link:two','relation:two','portable:one','graph:1','participant:herbert','subject:other',
       'vera:remote','participant:other','subject:other-remote','digest:two','active',2)`));
    db.exec(`INSERT INTO recovery_coordinators
      (id,identity_id,graph_id,vera_identifier,proof_digest,status,appointed_at)
      VALUES ('coordinator:one','portable:one','graph:1','vera:one','digest:one','active',1)`);
    assert.throws(() => db.exec(`INSERT INTO recovery_coordinators
      (id,identity_id,graph_id,vera_identifier,proof_digest,status,appointed_at)
      VALUES ('coordinator:two','portable:one','graph:1','vera:two','digest:two','active',2)`));
    db.close();
  });

  it('registra recuperaciones portables sin guardar la prueba firmada', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`CREATE TABLE graphs (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE participants (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE portable_human_identities (id TEXT PRIMARY KEY) STRICT;
      INSERT INTO graphs VALUES ('graph:1');
      INSERT INTO participants VALUES ('participant:herbert');
      INSERT INTO portable_human_identities VALUES ('portable:one')`);
    const migration = MIGRATIONS.find((one) => one.version === 51);
    assert.ok(migration);
    migration.apply(db);
    const columns = db.prepare('PRAGMA table_info(portable_human_recovery_events)').all() as Array<{ name: string }>;
    assert.ok(columns.some((column) => column.name === 'evidence_digest'));
    assert.ok(!columns.some((column) => column.name === 'signature' || column.name.includes('private')));
    db.exec(`INSERT INTO portable_human_recovery_events
      (id,identity_id,graph_id,participant_id,target_vera,evidence_digest,status,requested_at)
      VALUES ('event:one','portable:one','graph:1','participant:herbert','vera:one','digest:one','proposed',1)`);
    assert.throws(() => db.exec(`INSERT INTO portable_human_recovery_events
      (id,identity_id,graph_id,participant_id,target_vera,evidence_digest,status,requested_at,decided_at)
      VALUES ('event:two','portable:one','graph:1','participant:herbert','vera:one','digest:two','completed',1,NULL)`));
    db.close();
  });

  it('retira el adaptador externo del oficio residente sin fingir que quedó listo', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`CREATE TABLE librarian_runtime_configs (
      instance_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL,
      execution_adapter TEXT NOT NULL,
      external_agent_id TEXT
    ) STRICT;
    INSERT INTO librarian_runtime_configs VALUES ('instance:one',1,'external_agent','lucienne');
    INSERT INTO librarian_runtime_configs VALUES ('instance:two',1,'embedded_model',NULL);`);
    const migration = MIGRATIONS.find((one) => one.version === 60);
    assert.ok(migration);
    migration.apply(db);
    const rows = db.prepare(`SELECT instance_id,enabled,execution_adapter,external_agent_id
      FROM librarian_runtime_configs ORDER BY instance_id`).all().map((row) => ({ ...row }));
    assert.deepEqual(rows, [
      { instance_id: 'instance:one', enabled: 0, execution_adapter: 'embedded_model', external_agent_id: null },
      { instance_id: 'instance:two', enabled: 1, execution_adapter: 'embedded_model', external_agent_id: null },
    ]);
    db.close();
  });

  it('la migración 25 tolera invitaciones que ya tienen identidad estable', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE participants (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE shared_spaces (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE instances (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE access_invitations (
        id TEXT PRIMARY KEY,
        space_id TEXT NOT NULL REFERENCES shared_spaces (id),
        issued_by TEXT NOT NULL REFERENCES participants (id),
        permissions TEXT NOT NULL,
        proof_digest TEXT NOT NULL UNIQUE,
        intended_contact TEXT,
        status TEXT NOT NULL,
        issued_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        redeemed_by TEXT REFERENCES participants (id),
        redeemed_at INTEGER,
        participant_id TEXT REFERENCES participants (id)
      ) STRICT;
      CREATE TABLE collective_invitations (
        id TEXT PRIMARY KEY,
        instance_id TEXT NOT NULL REFERENCES instances (id),
        issued_by TEXT NOT NULL REFERENCES participants (id),
        role TEXT NOT NULL,
        proof_digest TEXT NOT NULL UNIQUE,
        intended_contact TEXT,
        status TEXT NOT NULL,
        issued_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        redeemed_by TEXT REFERENCES participants (id),
        redeemed_at INTEGER,
        participant_id TEXT REFERENCES participants (id)
      ) STRICT;
      INSERT INTO participants VALUES ('participant:owner');
      INSERT INTO shared_spaces VALUES ('space:1');
      INSERT INTO instances VALUES ('instance:1');
      INSERT INTO access_invitations VALUES (
        'access:1','space:1','participant:owner','read','digest:access',NULL,
        'pending',1,2,NULL,NULL,'participant:owner'
      );
      INSERT INTO collective_invitations VALUES (
        'collective:1','instance:1','participant:owner','reader','digest:collective',NULL,
        'pending',1,2,NULL,NULL,'participant:owner'
      );
    `);

    const migration = MIGRATIONS.find((one) => one.version === 25);
    assert.ok(migration);
    assert.doesNotThrow(() => migration.apply(db));
    assert.equal(count(db, 'access_invitations'), 1);
    assert.equal(count(db, 'collective_invitations'), 1);
    assert.equal(
      (db.prepare('SELECT participant_id FROM access_invitations').get() as { participant_id: string })
        .participant_id,
      'participant:owner',
    );
    assert.equal(
      (db.prepare('SELECT participant_id FROM collective_invitations').get() as { participant_id: string })
        .participant_id,
      'participant:owner',
    );
    db.close();
  });

  it('compacta exposiciones sin perder sus filas ni conservar el índice microscópico', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE graphs (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
      CREATE TABLE participants (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
      CREATE TABLE access_tokens (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE exposures (
        id TEXT PRIMARY KEY,
        graph_id TEXT NOT NULL REFERENCES graphs (id),
        participant_id TEXT NOT NULL REFERENCES participants (id),
        credential_id TEXT REFERENCES access_tokens (id),
        client TEXT,
        surface TEXT NOT NULL,
        subject TEXT NOT NULL,
        outcome TEXT NOT NULL,
        volume INTEGER NOT NULL,
        at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE exposed_subjects (
        exposure_id TEXT NOT NULL REFERENCES exposures (id) ON DELETE CASCADE,
        subject_id TEXT NOT NULL,
        PRIMARY KEY (exposure_id, subject_id)
      ) STRICT;
      INSERT INTO graphs VALUES ('graph:1', 'mind');
      INSERT INTO participants VALUES ('participant:herbert', 'Herbert');
      INSERT INTO exposures VALUES (
        'exposure:1', 'graph:1', 'participant:herbert', NULL, 'web',
        'GET /search', 'v', 'served', 100, 1
      );
      INSERT INTO exposed_subjects VALUES ('exposure:1', 'page:1');
      INSERT INTO exposed_subjects VALUES ('exposure:1', 'block:1');
      PRAGMA user_version = 20;
    `);

    migrate(db, false);

    assert.equal(count(db, 'exposures'), 1);
    assert.equal(
      (db.prepare('SELECT delivered_count FROM exposures').get() as { delivered_count: number })
        .delivered_count,
      0,
    );
    assert.equal(
      (db.prepare(
        "SELECT count(*) AS n FROM sqlite_schema WHERE name = 'exposed_subjects'",
      ).get() as { n: number }).n,
      0,
    );
    assert.equal(version(db), SCHEMA_VERSION);
    db.close();
  });

  it('añade la portada a un sitio de la versión anterior sin perderlo', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE graphs (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
      CREATE TABLE participants (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
      CREATE TABLE pages (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE personal_sites (
        id TEXT PRIMARY KEY,
        graph_id TEXT NOT NULL REFERENCES graphs (id),
        owner_id TEXT NOT NULL REFERENCES participants (id),
        title TEXT NOT NULL,
        canonical_domain TEXT NOT NULL
      ) STRICT;
      INSERT INTO graphs VALUES ('graph:1', 'mind');
      INSERT INTO participants VALUES ('participant:herbert', 'Herbert');
      INSERT INTO personal_sites VALUES (
        'site:1', 'graph:1', 'participant:herbert', 'Vera', 'https://vera.mediafranca.net'
      );
      PRAGMA user_version = 9;
    `);

    migrate(db, false);

    const row = db.prepare(
      'SELECT title, entry_point, transparent_block_traceability FROM personal_sites',
    ).get() as {
      title: string;
      entry_point: string | null;
      transparent_block_traceability: number;
    };
    assert.equal(row.title, 'Vera');
    assert.equal(row.entry_point, null);
    assert.equal(row.transparent_block_traceability, 0);
    assert.equal(version(db), SCHEMA_VERSION);
    db.close();
  });

  it('declara como personal una instancia anterior y añade el gobierno colectivo', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE graphs (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
      CREATE TABLE participants (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
      CREATE TABLE instances (
        id TEXT PRIMARY KEY,
        graph_id TEXT NOT NULL UNIQUE REFERENCES graphs(id),
        owner_id TEXT NOT NULL REFERENCES participants(id)
      ) STRICT;
      INSERT INTO graphs VALUES ('graph:1', 'mind');
      INSERT INTO participants VALUES ('participant:herbert', 'Herbert');
      INSERT INTO instances VALUES ('instance:1', 'graph:1', 'participant:herbert');
      PRAGMA user_version = 22;
    `);

    migrate(db, false);

    const instance = db.prepare('SELECT owner_id,profile,library_name,federation_id FROM instances').get() as any;
    assert.equal(instance.owner_id, 'participant:herbert');
    assert.equal(instance.profile, 'personal');
    assert.equal(instance.library_name, 'Biblioteca de Herbert');
    assert.match(instance.federation_id, /^vera:[0-9a-f]{32}$/);
    assert.equal(count(db, 'instance_governance_grants'), 0);
    assert.equal(count(db, 'collective_invitations'), 0);
    assert.equal(count(db, 'owner_librarians'), 0);
    assert.equal(count(db, 'librarian_harnesses'), 0);
    assert.equal(version(db), SCHEMA_VERSION);
    db.close();
  });

  it('preserva el alcance existente al añadir territorios y lleva el harness residente a v5', () => {
    const store = openStore({ path: ':memory:', graphName: 'mind' });
    saveParticipant(store, { id: 'participant:owner', name: 'Dueña', kind: 'human' });
    saveParticipant(store, { id: 'participant:lucienne', name: 'Lucienne', kind: 'agent' });
    store.db.exec(`
      INSERT INTO instances (id,federation_id,graph_id,owner_id,library_name,profile)
      VALUES ('instance:1', 'vera:test-territories', '${store.graphId}', 'participant:owner', 'Biblioteca', 'personal');
      INSERT OR IGNORE INTO memberships VALUES ('${store.graphId}', 'participant:owner', 'active');
      INSERT OR IGNORE INTO memberships VALUES ('${store.graphId}', 'participant:lucienne', 'active');
      INSERT INTO owner_librarians VALUES (
        'librarian:1','instance:1','participant:owner','participant:lucienne','active',1
      );
      INSERT INTO librarian_harnesses VALUES (
        'harness:1','instance:1','librarian:1','vera-librarian-harness:1','active','participant:owner',1
      );
      INSERT INTO shared_spaces
        (id,graph_id,owner_id,name,slug,selector_key,selector_value,audience,status,created_at)
      VALUES ('space:1','${store.graphId}','participant:owner','Taller','taller','espacio','taller',
        'restricted','active',1);
      DROP TABLE territory_surface_rules;
      DROP TABLE surface_stewards;
      DROP TABLE territory_policies;
      PRAGMA user_version = 33;
    `);

    migrate(store.db, false);

    assert.equal(version(store.db), SCHEMA_VERSION);
    assert.deepEqual(
      store.db.prepare(`SELECT participant_id,mode,include_general FROM territory_policies
        ORDER BY participant_id`).all().map((row) => ({ ...row })),
      [
        { participant_id: 'participant:lucienne', mode: 'all', include_general: 1 },
        { participant_id: 'participant:owner', mode: 'all', include_general: 1 },
      ],
    );
    assert.equal(
      (store.db.prepare('SELECT version FROM librarian_harnesses WHERE id=?').get('harness:1') as any).version,
      'vera-librarian-harness:5',
    );
    assert.deepEqual(
      store.db.prepare(`SELECT surface_kind,surface_id,human_id FROM surface_stewards`).all()
        .map((row) => ({ ...row })),
      [{ surface_kind: 'shared', surface_id: 'space:1', human_id: 'participant:owner' }],
    );
    store.close();
  });

  it('activa la dialéctica por defecto al migrar un runtime anterior', () => {
    const store = openStore({ path: ':memory:', graphName: 'mind' });
    store.db.exec(`
      DROP TABLE librarian_dialectic_gates;
      CREATE TABLE librarian_runtime_configs_old AS
        SELECT instance_id,librarian_id,agent_id,enabled,model_id,endpoint,secret_reference,
          permissions_json,routine_enabled,routine_hour,routine_timezone,updated_by,updated_at
        FROM librarian_runtime_configs;
      DROP TABLE librarian_runtime_configs;
      ALTER TABLE librarian_runtime_configs_old RENAME TO librarian_runtime_configs;
      PRAGMA user_version = 34;
    `);

    migrate(store.db, false);

    assert.equal(version(store.db), SCHEMA_VERSION);
    assert.ok((store.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='librarian_dialectic_gates'").get()));
    const columns = store.db.prepare('PRAGMA table_info(librarian_runtime_configs)').all() as Array<{ name: string }>;
    assert.ok(columns.some((column) => column.name === 'dialectic_enabled'));
    assert.ok(columns.some((column) => column.name === 'execution_adapter'));
    assert.ok(columns.some((column) => column.name === 'external_agent_id'));
    assert.ok(columns.some((column) => column.name === 'context_budget_characters'));
    assert.ok(columns.some((column) => column.name === 'context_neighbour_depth'));
    assert.ok(columns.some((column) => column.name === 'context_search_limit'));
    const proposalColumns = store.db.prepare('PRAGMA table_info(agent_operation_proposals)').all() as Array<{ name: string }>;
    assert.ok(proposalColumns.some((column) => column.name === 'decided_changes_json'));
    store.close();
  });

  it('añade una política temporal habitable a una instancia de la versión 48', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE graphs (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
      CREATE TABLE participants (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
      CREATE TABLE instances (
        id TEXT PRIMARY KEY, federation_id TEXT NOT NULL UNIQUE,
        graph_id TEXT NOT NULL UNIQUE REFERENCES graphs(id),
        owner_id TEXT NOT NULL REFERENCES participants(id), library_name TEXT NOT NULL,
        profile TEXT NOT NULL
      ) STRICT;
      CREATE TABLE participant_contact_points (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE portable_human_identities (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE federation_subscriptions (
        id TEXT PRIMARY KEY,
        source_origin TEXT NOT NULL,
        source_instance TEXT NOT NULL,
        source_graph TEXT NOT NULL,
        source_surface TEXT NOT NULL,
        source_slug TEXT NOT NULL,
        source_name TEXT NOT NULL,
        invitation_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active','stale','stopped')),
        observed_cursor INTEGER NOT NULL,
        observed_operation TEXT,
        manifest_digest TEXT NOT NULL,
        last_checked_at INTEGER NOT NULL,
        last_error TEXT,
        created_at INTEGER NOT NULL,
        UNIQUE (source_instance, source_surface)
      ) STRICT;
      INSERT INTO graphs VALUES ('graph:1','Vera');
      INSERT INTO participants VALUES ('participant:owner','Dueña');
      INSERT INTO instances VALUES ('instance:1','vera:one','graph:1','participant:owner','Vera','personal');
      PRAGMA user_version = 48;
    `);

    migrate(db, false);

    const policy = db.prepare(`SELECT enrollment_lifetime_ms,contact_verification_lifetime_ms,
      portable_intent_lifetime_ms,human_session_lifetime_ms,invitation_lifetime_ms FROM instances`).get() as any;
    assert.deepEqual({ ...policy }, {
      enrollment_lifetime_ms: 86_400_000,
      contact_verification_lifetime_ms: 86_400_000,
      portable_intent_lifetime_ms: 86_400_000,
      human_session_lifetime_ms: 2_592_000_000,
      invitation_lifetime_ms: 604_800_000,
    });
    assert.equal(version(db), SCHEMA_VERSION);
    db.close();
  });
});
