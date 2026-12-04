import type { AnalyticsEvent } from '@arena-quest/contracts';
import { CONFIG_VERSION, DEFAULT_CONFIG, createRng } from '@arena-quest/game-core';
import { playRound } from './bot.js';
import { mixSeed } from './generate.js';

/**
 * A fixed cast of players for the game server. Each signs in, plays one to
 * three rounds with the real game rules, and some claim the daily reward,
 * join the weekly event, and buy something, all through the sandbox's front
 * door.
 *
 * Unlike live load this is repeatable: players are handled one after another,
 * nothing depends on the time, and every id is worked out from the seed. On a
 * game server that was just reset, the same seed always leaves the same
 * players, coins, purchases, and event ranking. Run twice without a reset, the
 * second run changes nothing: the server has seen every id before.
 */
export interface SeedOptions {
  /** The sandbox's address as this program sees it, for example http://ingress:3000. */
  url: string;
  players: number;
  seed: number;
  send?: typeof fetch;
  now?: () => number;
  log: (message: string) => void;
}

export interface SeedSummary {
  players: number;
  runs: number;
  dailyRewards: number;
  eventJoins: number;
  purchases: number;
  /** Requests the game server did not answer or refused. */
  failed: number;
}

export const SEED_LIMITS = { players: 500 } as const;
const COMBAT_EVENTS = new Set(['enemy_defeated', 'coin_collected', 'player_damaged']);
const EVENT = 'weekly-arena';

function field(source: unknown, key: string): unknown {
  return source && typeof source === 'object'
    ? (source as Record<string, unknown>)[key]
    : undefined;
}

export async function seedPlayers(options: SeedOptions): Promise<SeedSummary> {
  const send = options.send ?? fetch;
  const now = options.now ?? Date.now;
  const players = Math.min(SEED_LIMITS.players, Math.max(1, Math.floor(options.players)));
  const base = options.url.replace(/\/$/, '');
  const summary: SeedSummary = {
    players: 0,
    runs: 0,
    dailyRewards: 0,
    eventJoins: 0,
    purchases: 0,
    failed: 0,
  };

  async function post(path: string, body: unknown, token?: string): Promise<unknown> {
    try {
      const response = await send(`${base}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      return response.ok ? ((await response.json()) as unknown) : undefined;
    } catch {
      return undefined;
    }
  }

  /** An RPC that must succeed. Anything else is counted as failed. */
  async function rpc(name: string, body: unknown, token: string): Promise<boolean> {
    const answer = await post(`/api/nakama/v2/rpc/${name}?unwrap`, body, token);
    const ok = field(answer, 'ok') === true || field(answer, 'accepted') === true;
    if (!ok) {
      summary.failed += 1;
    }
    return ok;
  }

  options.log(`seeding ${String(players)} players, seed ${String(options.seed)}, on ${base}`);
  for (let index = 1; index <= players; index += 1) {
    const playerId = `seed-player-${String(index).padStart(4, '0')}`;
    const signedIn = await post('/api/nakama/v2/account/authenticate/device?create=true', {
      id: playerId,
    });
    const token = field(signedIn, 'token');
    if (typeof token !== 'string') {
      summary.failed += 1;
      continue;
    }
    summary.players += 1;
    const rng = createRng(mixSeed(options.seed, index, 11));
    const skill = 0.2 + rng() * 0.7;
    const rounds = 1 + (index % 3);
    for (let round = 1; round <= rounds; round += 1) {
      const sessionId = `seed-${String(options.seed)}-${String(index)}-run-${String(round)}`;
      const seed = mixSeed(options.seed, index, round);
      const world = playRound({
        config: { ...DEFAULT_CONFIG, seed },
        weapons: [],
        meta: {},
        skill,
        choices: createRng(mixSeed(seed, 3)),
        playerId,
        sessionId,
      });
      const reported = await rpc(
        'submit_result',
        {
          runId: sessionId,
          displayName: `Seed ${String(index)}`,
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
      summary.runs += reported ? 1 : 0;

      // The round's events, where there is a collector to take them. They are
      // stamped with the time of seeding; the game server's state is not.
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
      await post('/events-api/events', { events: events.slice(0, 200) });

      // Two players in three join the weekly event once they have played a
      // round, so their later rounds count in it.
      if (round === 1 && index % 3 !== 0) {
        summary.eventJoins += (await rpc('join_event', { eventId: EVENT }, token)) ? 1 : 0;
      }
    }
    if (index % 2 === 0) {
      summary.dailyRewards += (await rpc('claim_daily_reward', {}, token)) ? 1 : 0;
    }
    const purchases = [
      ...(index % 4 === 0 ? ['permanent:vitality'] : []),
      ...(index % 5 === 0 ? ['weapon:cleave'] : []),
    ];
    for (const item of purchases) {
      const bought = await rpc(
        'spend',
        {
          purchaseId: `seed-${String(options.seed)}-${String(index)}-${item.split(':')[1] ?? 'item'}`,
          item,
        },
        token,
      );
      summary.purchases += bought ? 1 : 0;
    }
  }
  options.log(
    `done: ${String(summary.players)} players, ${String(summary.runs)} runs, ${String(summary.dailyRewards)} daily rewards, ${String(summary.eventJoins)} event joins, ${String(summary.purchases)} purchases, ${String(summary.failed)} failed`,
  );
  return summary;
}
