import type { AnalyticsEvent } from '@arena-quest/contracts';
import { CONFIG_VERSION, DEFAULT_CONFIG, createRng } from '@arena-quest/game-core';
import { playRound } from './bot.js';
import { mixSeed } from './generate.js';

/**
 * Live load: players who are playing right now. Each one signs in to the game
 * server, plays rounds with the real game rules, sends the round's events to
 * the event collector, and reports the run, all through the sandbox's front
 * door, the way a browser does. It is for watching the dashboards move and
 * for giving a fault something to break.
 *
 * Unlike the simulated dataset, this is not repeatable to the byte: it runs in
 * real time against live services.
 */
export interface LoadOptions {
  /** The sandbox's address as the load generator sees it, for example http://ingress:3000. */
  url: string;
  players: number;
  seconds: number;
  seed: number;
  /** The longest a player waits between rounds, in milliseconds. */
  thinkMs?: number;
  send?: typeof fetch;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
  log: (message: string) => void;
}

export interface LoadSummary {
  rounds: number;
  /** Requests by where they went, and how each kind ended. */
  events: { batches: number; failed: number; stored: number };
  runs: { sent: number; failed: number; refused: number; skipped: number };
}

export const LOAD_LIMITS = { players: 200, seconds: 3600 } as const;

const COMBAT_EVENTS = new Set(['enemy_defeated', 'coin_collected', 'player_damaged']);
const BATCH = 200;

function field(source: unknown, key: string): unknown {
  return source && typeof source === 'object'
    ? (source as Record<string, unknown>)[key]
    : undefined;
}

export async function runLoad(options: LoadOptions): Promise<LoadSummary> {
  const send = options.send ?? fetch;
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const players = Math.min(LOAD_LIMITS.players, Math.max(1, Math.floor(options.players)));
  const seconds = Math.min(LOAD_LIMITS.seconds, Math.max(1, Math.floor(options.seconds)));
  const thinkMs = options.thinkMs ?? 1500;
  const base = options.url.replace(/\/$/, '');
  const deadline = now() + seconds * 1000;
  const summary: LoadSummary = {
    rounds: 0,
    events: { batches: 0, failed: 0, stored: 0 },
    runs: { sent: 0, failed: 0, refused: 0, skipped: 0 },
  };

  /** Never throws: a failed request is a result, and the player carries on. */
  async function post(path: string, body: unknown, token?: string): Promise<unknown> {
    try {
      const response = await send(`${base}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      return response.ok ? ((await response.json()) as unknown) : undefined;
    } catch {
      return undefined;
    }
  }

  async function play(index: number): Promise<void> {
    const rng = createRng(mixSeed(options.seed, index, 77));
    // The same seed gives the same players, so a second run continues them.
    const playerId = `load-${String(options.seed)}-${String(index).padStart(4, '0')}`;
    const skill = 0.2 + rng() * 0.7;
    // With no game server in this profile the players still send events.
    const signedIn = await post('/api/nakama/v2/account/authenticate/device?create=true', {
      id: playerId,
    });
    const token = field(signedIn, 'token');
    for (let round = 1; now() < deadline; round += 1) {
      const sessionId = `${playerId}-${String(now())}-${String(round)}`;
      const seed = mixSeed(options.seed, index, now() % 1_000_000, round);
      const world = playRound({
        config: { ...DEFAULT_CONFIG, seed },
        weapons: [],
        meta: {},
        skill,
        choices: createRng(mixSeed(seed, 3)),
        playerId,
        sessionId,
      });
      summary.rounds += 1;

      // The round is over as of now, so its events lie in the minutes before.
      const startedMs = now() - Math.round(world.elapsedSeconds * 1000);
      const events: AnalyticsEvent[] = world.events
        .filter((event) => !COMBAT_EVENTS.has(event.eventType))
        .map((event) => ({
          eventId: `${sessionId}-${event.eventId}`,
          schemaVersion: 1,
          eventType: event.eventType,
          occurredAt: new Date(startedMs + Date.parse(event.occurredAt)).toISOString(),
          playerId,
          sessionId,
          source: 'game',
          properties: event.properties,
        }));
      for (let from = 0; from < events.length; from += BATCH) {
        const stored = await post('/events-api/events', {
          events: events.slice(from, from + BATCH),
        });
        summary.events.batches += 1;
        if (stored === undefined) {
          summary.events.failed += 1;
        } else {
          const accepted = field(stored, 'accepted');
          summary.events.stored += typeof accepted === 'number' ? accepted : 0;
        }
      }

      if (typeof token === 'string') {
        const outcome = await post(
          '/api/nakama/v2/rpc/submit_result?unwrap',
          {
            runId: sessionId,
            displayName: `Load ${String(index)}`,
            score: world.score,
            kills: world.kills,
            coins: world.coins,
            durationSeconds: Math.round(world.elapsedSeconds * 10) / 10,
            outcome: world.phase === 'survived' ? 'survived' : 'defeated',
            configVersion: CONFIG_VERSION,
            seed,
            flags: {},
            experiments: {},
          },
          token,
        );
        summary.runs.sent += 1;
        if (outcome === undefined) {
          summary.runs.failed += 1;
        } else if (field(outcome, 'accepted') !== true) {
          summary.runs.refused += 1;
        }
      } else {
        summary.runs.skipped += 1;
      }
      await sleep(Math.round(thinkMs * (0.5 + rng() * 0.5)));
    }
  }

  options.log(`${String(players)} players for ${String(seconds)} seconds against ${base}`);
  let reported = now();
  const progress = setInterval(() => {
    if (now() - reported >= 5000) {
      reported = now();
      options.log(describe(summary));
    }
  }, 1000);
  try {
    await Promise.all(Array.from({ length: players }, (_, index) => play(index + 1)));
  } finally {
    clearInterval(progress);
  }
  options.log(`done: ${describe(summary)}`);
  return summary;
}

export function describe(summary: LoadSummary): string {
  const { rounds, events, runs } = summary;
  return [
    `${String(rounds)} rounds`,
    `${String(events.stored)} events stored in ${String(events.batches)} batches (${String(events.failed)} failed)`,
    runs.sent === 0 && runs.skipped > 0
      ? 'no game server to report runs to'
      : `${String(runs.sent)} runs reported (${String(runs.failed)} failed, ${String(runs.refused)} refused)`,
  ].join(', ');
}
