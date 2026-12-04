import type { AnalyticsEvent } from '@arena-quest/contracts';
import postgres from 'postgres';
import { MIGRATIONS } from './schema.js';
import type { EventStore, Summary } from './store.js';

interface Role {
  user: string;
  password: string;
}

export interface DatabaseSettings {
  host: string;
  port: number;
  /** The server's administrator. Used once at start, to create what is below. */
  admin: Role & { database: string };
  /** The analytics database. Separate from the game backend's. */
  database: string;
  /** Owns the analytics database. The collector and the simulator write as this role. */
  writer: Role;
  /** May only read. Dashboards and people's own queries use this role. */
  reader: Role;
}

// Names and passwords end up inside statements that take no parameters
// (CREATE ROLE, CREATE DATABASE), so they must be plainly safe to place there.
const NAME = /^[a-z_][a-z0-9_]{0,30}$/;
const PASSWORD = /^[A-Za-z0-9]{8,128}$/;

type Env = Record<string, string | undefined>;

/** Reads the settings from the environment, or says which one is wrong. */
export function readSettings(env: Env): DatabaseSettings | { error: string } {
  const need = (key: string, pattern: RegExp): string => {
    const value = env[key] ?? '';
    if (!pattern.test(value)) {
      throw new Error(`${key} is missing or has characters that are not allowed`);
    }
    return value;
  };
  try {
    // Its own name in Docker Compose; one shared host elsewhere.
    const host = env.POSTGRES_HOST || env.SINGLE_HOST || 'postgres';
    if (!/^[a-z0-9.-]{1,100}$/.test(host)) {
      throw new Error('POSTGRES_HOST has characters that are not allowed');
    }
    return {
      host,
      port: Number(env.POSTGRES_PORT ?? 5432),
      admin: {
        user: need('POSTGRES_USER', NAME),
        password: need('POSTGRES_PASSWORD', PASSWORD),
        database: need('POSTGRES_DB', NAME),
      },
      database: need('ANALYTICS_DB', NAME),
      writer: {
        user: need('ANALYTICS_WRITER_USER', NAME),
        password: need('ANALYTICS_WRITER_PASSWORD', PASSWORD),
      },
      reader: {
        user: need('ANALYTICS_READER_USER', NAME),
        password: need('ANALYTICS_READER_PASSWORD', PASSWORD),
      },
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'bad settings' };
  }
}

function connect(settings: DatabaseSettings, role: Role, database: string, max: number) {
  return postgres({
    host: settings.host,
    port: settings.port,
    database,
    username: role.user,
    password: role.password,
    max,
    connect_timeout: 5,
    idle_timeout: 30,
    onnotice: false,
  });
}

/**
 * Creates the analytics database, its two roles, and its tables and views.
 * Safe to run on every start: whatever already exists is left alone, and the
 * roles' passwords are set to the ones this sandbox was given.
 */
export async function setUpDatabase(settings: DatabaseSettings): Promise<void> {
  const { admin, writer, reader, database } = settings;
  const asAdmin = connect(settings, admin, admin.database, 1);
  try {
    for (const role of [writer, reader]) {
      const existing = await asAdmin`SELECT 1 FROM pg_roles WHERE rolname = ${role.user}`;
      const verb = existing.length > 0 ? 'ALTER' : 'CREATE';
      await asAdmin.unsafe(`${verb} ROLE ${role.user} WITH LOGIN PASSWORD '${role.password}'`);
    }
    const found = await asAdmin`SELECT 1 FROM pg_database WHERE datname = ${database}`;
    if (found.length === 0) {
      await asAdmin.unsafe(`CREATE DATABASE ${database} OWNER ${writer.user}`);
    }
    // The backend's own database is not for these roles.
    await asAdmin.unsafe(`REVOKE CONNECT ON DATABASE ${admin.database} FROM PUBLIC`);
    // A query someone left running must not hold the sandbox's database forever.
    await asAdmin.unsafe(`ALTER ROLE ${reader.user} SET statement_timeout = '30s'`);
  } finally {
    await asAdmin.end();
  }

  const asWriter = connect(settings, writer, database, 1);
  try {
    for (const statement of MIGRATIONS) {
      await asWriter.unsafe(statement);
    }
    await asWriter.unsafe(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${reader.user}`);
    await asWriter.unsafe(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO ${reader.user}`,
    );
  } finally {
    await asWriter.end();
  }
}

/** Events in PostgreSQL. */
export function createPostgresStore(settings: DatabaseSettings): EventStore {
  const sql = connect(settings, settings.writer, settings.database, 4);
  return {
    async insert(events: readonly AnalyticsEvent[]): Promise<string[]> {
      // The whole batch travels as one JSON value, so there is one statement
      // whatever the batch size. The event id is the key: a repeat is skipped.
      const stored = await sql<{ event_type: string }[]>`
        INSERT INTO gameplay_events
          (event_id, schema_version, event_type, occurred_at, player_id, session_id, source, properties)
        SELECT "eventId", "schemaVersion", "eventType", "occurredAt", "playerId", "sessionId",
               source, coalesce(properties, '{}')
        FROM jsonb_to_recordset(${JSON.stringify(events)}::text::jsonb) AS e(
          "eventId" text, "schemaVersion" integer, "eventType" text, "occurredAt" timestamptz,
          "playerId" text, "sessionId" text, source text, properties jsonb)
        ON CONFLICT (event_id) DO NOTHING
        RETURNING event_type`;
      return stored.map((row) => row.event_type);
    },

    async clearPlayed(): Promise<number> {
      const result = await sql`DELETE FROM gameplay_events WHERE source <> 'simulator'`;
      return result.count;
    },

    async summary(): Promise<Summary> {
      const groups = await sql<{ source: string; event_type: string; events: string }[]>`
        SELECT source, event_type, count(*) AS events
        FROM gameplay_events GROUP BY source, event_type`;
      const [totals] = await sql<
        { players: string; sessions: string; first: Date | null; last: Date | null }[]
      >`
        SELECT count(DISTINCT player_id) AS players, count(DISTINCT session_id) AS sessions,
               min(occurred_at) AS first, max(occurred_at) AS last
        FROM gameplay_events`;
      const summary: Summary = {
        events: 0,
        players: Number(totals?.players ?? 0),
        sessions: Number(totals?.sessions ?? 0),
        bySource: {},
        byType: {},
        firstEventAt: totals?.first?.toISOString() ?? null,
        lastEventAt: totals?.last?.toISOString() ?? null,
      };
      for (const row of groups) {
        const count = Number(row.events);
        summary.events += count;
        summary.bySource[row.source] = (summary.bySource[row.source] ?? 0) + count;
        summary.byType[row.event_type] = (summary.byType[row.event_type] ?? 0) + count;
      }
      return summary;
    },

    async ping(): Promise<boolean> {
      try {
        await sql`SELECT 1`;
        return true;
      } catch {
        return false;
      }
    },
  };
}
