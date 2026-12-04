// The sandbox clock, the fault switches, and what every RPC starts with.
//
// This file and the others in this folder are plain scripts with global
// functions, the form Nakama's JavaScript runtime loads: no imports and no
// exports. The build joins them, in the order of their names, into one file.

const CLOCK_SETTING = 'clock_offset_seconds';

/** The faults that can be switched on, and the largest value each takes. */
const FAULTS: Record<string, number> = {
  /** Every RPC waits this many milliseconds before it starts. */
  rpc_delay_ms: 5000,
  /** This share of RPCs fail outright. 0 to 1. */
  rpc_error_rate: 1,
  /** This share of coin and reward writes fail. 0 to 1. */
  reward_failure_rate: 1,
};

interface Settings {
  /** The sandbox's "now". */
  now: Date;
  offsetSeconds: number;
  faults: Record<string, number>;
}

function readSettings(nk: nkruntime.Nakama): Settings {
  const faults: Record<string, number> = {};
  let offsetSeconds = 0;
  nk.sqlQuery('SELECT name, value FROM sandbox_settings').forEach((row) => {
    const name = String(row.name);
    const value = Number(row.value);
    if (!isFinite(value)) {
      return;
    }
    if (name === CLOCK_SETTING) {
      offsetSeconds = value;
    } else if (name.indexOf('fault.') === 0 && value > 0) {
      faults[name.slice(6)] = value;
    }
  });
  return { now: new Date(Date.now() + offsetSeconds * 1000), offsetSeconds, faults };
}

function writeSetting(nk: nkruntime.Nakama, name: string, value: number): void {
  nk.sqlExec(
    `INSERT INTO sandbox_settings (name, value) VALUES ($1, $2)
     ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value`,
    [name, String(value)],
  );
}

/** Adds to one of this module's counters. A metric can never fail a request. */
function count(nk: nkruntime.Nakama, name: string, tags: Record<string, string>, by = 1): void {
  try {
    nk.metricsCounterAdd(name, tags, by);
  } catch {
    // Metrics are optional.
  }
}

/**
 * The first thing every player-facing RPC does: read the clock, and apply the
 * faults that are switched on. Throwing here is how an RPC fails with a 500.
 */
function begin(nk: nkruntime.Nakama, rpc: string): Settings {
  const settings = readSettings(nk);
  const delay = settings.faults.rpc_delay_ms ?? 0;
  if (delay > 0) {
    // The runtime has no sleep; the database does.
    nk.sqlQuery('SELECT pg_sleep($1)', [delay / 1000]);
  }
  if (Math.random() < (settings.faults.rpc_error_rate ?? 0)) {
    count(nk, 'arena_rpc_faults', { rpc });
    throw new Error('injected fault: rpc_error_rate');
  }
  return settings;
}

function parsePayload(payload: string): Record<string, unknown> | undefined {
  if (!payload) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(payload);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** A timestamp column as ISO 8601 text, whatever form the database driver would give it. */
function isoColumn(column: string, alias: string): string {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ${alias}`;
}
