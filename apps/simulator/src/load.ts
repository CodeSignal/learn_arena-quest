import postgres from 'postgres';
import { readEventBatches, readManifest } from './dataset.js';

export interface WriterSettings {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
}

type Env = Record<string, string | undefined>;

export function readWriterSettings(env: Env): WriterSettings | { error: string } {
  const missing = ['ANALYTICS_DB', 'ANALYTICS_WRITER_USER', 'ANALYTICS_WRITER_PASSWORD'].filter(
    (key) => !env[key],
  );
  if (missing.length > 0) {
    return { error: `missing settings: ${missing.join(', ')}` };
  }
  return {
    // Its own name in Docker Compose; one shared host elsewhere.
    host: env.POSTGRES_HOST || env.SINGLE_HOST || 'postgres',
    port: Number(env.POSTGRES_PORT ?? 5432),
    database: env.ANALYTICS_DB ?? '',
    user: env.ANALYTICS_WRITER_USER ?? '',
    password: env.ANALYTICS_WRITER_PASSWORD ?? '',
  };
}

const BATCH = 2000;

/**
 * Loads a dataset into the analytics database, replacing any simulated
 * players already there. Played games' events are never touched. Simulated
 * events keep their own times: they are written straight to the database by
 * the one role allowed to, which is why the collector's rule against old
 * timestamps does not apply to them.
 *
 * Loading the same dataset again does nothing, so this is safe to run on
 * every start.
 */
export async function loadDataset(
  directory: string,
  settings: WriterSettings,
  log: (message: string) => void,
): Promise<{ loaded: number; skipped: boolean }> {
  const manifest = await readManifest(directory);
  const sql = postgres({
    host: settings.host,
    port: settings.port,
    database: settings.database,
    username: settings.user,
    password: settings.password,
    max: 1,
    connect_timeout: 10,
    onnotice: false,
  });
  try {
    const [present] = await sql<{ events: string }[]>`
      SELECT (SELECT count(*) FROM gameplay_events WHERE source = 'simulator') AS events
      FROM datasets WHERE checksum = ${manifest.checksum}`;
    if (present && Number(present.events) === manifest.totals.events) {
      log(`dataset ${manifest.scenario.name} is already loaded`);
      return { loaded: 0, skipped: true };
    }

    let loaded = 0;
    // All or nothing: a load that fails halfway leaves what was there before.
    await sql.begin(async (tx) => {
      await tx`DELETE FROM gameplay_events WHERE source = 'simulator'`;
      await tx`DELETE FROM datasets`;
      for await (const batch of readEventBatches(directory, BATCH)) {
        const result = await tx`
          INSERT INTO gameplay_events
            (event_id, schema_version, event_type, occurred_at, player_id, session_id, source,
             properties, received_at)
          SELECT "eventId", "schemaVersion", "eventType", "occurredAt", "playerId", "sessionId",
                 'simulator', coalesce(properties, '{}'), "occurredAt"
          FROM jsonb_to_recordset(${JSON.stringify(batch)}::text::jsonb) AS e(
            "eventId" text, "schemaVersion" integer, "eventType" text, "occurredAt" timestamptz,
            "playerId" text, "sessionId" text, properties jsonb)
          ON CONFLICT (event_id) DO NOTHING`;
        loaded += result.count;
        if (loaded % (BATCH * 10) < BATCH) {
          log(`${String(loaded)} of ${String(manifest.totals.events)} events loaded`);
        }
      }
      await tx`
        INSERT INTO datasets (checksum, name, seed, players, days, first_day, events)
        VALUES (${manifest.checksum}, ${manifest.scenario.name}, ${manifest.scenario.seed},
                ${manifest.scenario.players}, ${manifest.scenario.days},
                ${manifest.scenario.start}, ${loaded})`;
    });
    // Fresh statistics, so the first queries are planned well.
    await sql`ANALYZE gameplay_events`;
    log(`dataset ${manifest.scenario.name} loaded: ${String(loaded)} events`);
    return { loaded, skipped: false };
  } finally {
    await sql.end();
  }
}
