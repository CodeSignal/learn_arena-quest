import type {
  BackendPort,
  DailyReward,
  EconomyPort,
  LeaderboardRow,
  LiveEvent,
  LiveEventsPort,
  Reward,
  RunReport,
  ServiceState,
  SpendOutcome,
  SubmitOutcome,
} from '@arena-quest/contracts';

/**
 * Talks to Nakama's HTTP API (https://heroiclabs.com/docs/nakama/api/) through
 * the sandbox's proxy. Two things differ from a stock Nakama client:
 *
 * - The API lives under a path ("/api/nakama"), because the sandbox has one
 *   address for everything.
 * - This code never holds the server key. The proxy adds it to sign-in
 *   requests, so it is not in the browser bundle.
 */
export interface NakamaOptions {
  /** Where the proxy exposes Nakama's API, for example "/api/nakama". */
  baseUrl: string;
  fetch?: typeof fetch;
  /** Give up on a request after this long. */
  timeoutMs?: number;
  /** Extra attempts after a network error, timeout, or 5xx answer. */
  retries?: number;
}

export const LEADERBOARD_ID = 'arena_high_scores';
const PROFILE_OBJECT = { collection: 'profile', key: 'main' };

interface Answer {
  ok: boolean;
  status: number;
  json: unknown;
}

function field(source: unknown, key: string): unknown {
  return source && typeof source === 'object'
    ? (source as Record<string, unknown>)[key]
    : undefined;
}

/** A session token is a JWT; its middle part is JSON that names the user. */
function userIdFromToken(token: string): string | undefined {
  try {
    const middle = token.split('.')[1] ?? '';
    const json = atob(middle.replace(/-/g, '+').replace(/_/g, '/'));
    const uid = field(JSON.parse(json), 'uid');
    return typeof uid === 'string' ? uid : undefined;
  } catch {
    return undefined;
  }
}

function text(source: unknown, key: string): string | undefined {
  const value = field(source, key);
  return typeof value === 'string' ? value : undefined;
}

function count(source: unknown, key: string): number | undefined {
  const value = field(source, key);
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function rewardsFrom(raw: unknown): Reward[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const rewards: Reward[] = [];
  for (const item of raw.slice(0, 20)) {
    const id = text(item, 'id');
    const coins = count(item, 'coins');
    if (id && coins !== undefined) {
      rewards.push({ id, title: text(item, 'title') ?? id, coins });
    }
  }
  return rewards;
}

function eventFrom(raw: unknown): LiveEvent | undefined {
  const eventId = text(raw, 'eventId');
  const startsAt = text(raw, 'startsAt');
  const endsAt = text(raw, 'endsAt');
  const status = text(raw, 'status');
  if (
    !eventId ||
    !startsAt ||
    !endsAt ||
    (status !== 'upcoming' && status !== 'active' && status !== 'ended')
  ) {
    return undefined;
  }
  const prizes = field(raw, 'prizes');
  const ranks = field(prizes, 'ranks');
  const rank = count(raw, 'rank');
  const score = count(raw, 'score');
  return {
    eventId,
    name: text(raw, 'name') ?? eventId,
    startsAt,
    endsAt,
    status,
    minRuns: count(raw, 'minRuns') ?? 0,
    eligible: field(raw, 'eligible') === true,
    players: count(raw, 'players') ?? 0,
    joined: field(raw, 'joined') === true,
    ...(rank === undefined ? {} : { rank }),
    ...(score === undefined ? {} : { score }),
    prizes: {
      ranks: Array.isArray(ranks)
        ? ranks.filter((value): value is number => typeof value === 'number')
        : [],
      participation: count(prizes, 'participation') ?? 0,
    },
  };
}

/** Everything Nakama provides to the game. The three ports share one session. */
export interface NakamaServices {
  backend: BackendPort;
  economy: EconomyPort;
  events: LiveEventsPort;
}

export function createNakamaBackend(options: NakamaOptions): BackendPort {
  return createNakamaServices(options).backend;
}

export function createNakamaServices(options: NakamaOptions): NakamaServices {
  const send = options.fetch ?? fetch.bind(globalThis);
  const timeoutMs = options.timeoutMs ?? 4000;
  const retries = options.retries ?? 1;
  const base = options.baseUrl.replace(/\/$/, '');

  let deviceId: string | undefined;
  let token: string | undefined;
  let userId: string | undefined;
  let lastFailure: string | undefined;

  async function once(method: string, path: string, body: unknown, auth: boolean): Promise<Answer> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (auth && token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const response = await send(`${base}${path}`, {
      method,
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    let json: unknown = null;
    try {
      json = await response.json();
    } catch {
      // An empty or non-JSON body; the status is enough.
    }
    return { ok: response.ok, status: response.status, json };
  }

  /** Bounded retries: every call here is safe to repeat. Never throws. */
  async function request(
    method: string,
    path: string,
    body?: unknown,
    auth = true,
  ): Promise<Answer> {
    let answer: Answer = { ok: false, status: 0, json: null };
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        answer = await once(method, path, body, auth);
      } catch {
        answer = { ok: false, status: 0, json: null };
      }
      if (answer.ok || (answer.status >= 400 && answer.status < 500)) {
        break;
      }
    }
    if (answer.ok) {
      lastFailure = undefined;
    } else {
      lastFailure =
        answer.status === 0
          ? 'The server cannot be reached.'
          : `The server answered ${String(answer.status)}.`;
    }
    return answer;
  }

  async function signIn(): Promise<boolean> {
    if (!deviceId) {
      return false;
    }
    const answer = await request(
      'POST',
      '/v2/account/authenticate/device?create=true',
      { id: deviceId },
      false,
    );
    const received = field(answer.json, 'token');
    if (!answer.ok || typeof received !== 'string') {
      token = undefined;
      return false;
    }
    token = received;
    userId = userIdFromToken(received);
    return true;
  }

  /** A session expires; sign in again once and repeat the call. */
  async function authed(method: string, path: string, body?: unknown): Promise<Answer> {
    if (!token && !(await signIn())) {
      return { ok: false, status: 0, json: null };
    }
    const answer = await request(method, path, body);
    if (answer.status === 401 && (await signIn())) {
      return request(method, path, body);
    }
    return answer;
  }

  /**
   * Calls one of the server module's RPCs. Resolves with the RPC's own JSON,
   * or undefined when the call did not get through.
   */
  async function rpc(name: string, body: unknown = {}): Promise<unknown> {
    // "unwrap" sends the body as plain JSON instead of JSON inside a string.
    const answer = await authed('POST', `/v2/rpc/${name}?unwrap`, body);
    if (!answer.ok) {
      return undefined;
    }
    // With "unwrap", Nakama answers with the RPC's own JSON. Without it, the
    // JSON arrives as text inside a "payload" field. Accept either.
    const wrapped = field(answer.json, 'payload');
    if (typeof wrapped === 'string') {
      try {
        return JSON.parse(wrapped) as unknown;
      } catch {
        return null;
      }
    }
    return answer.json;
  }

  function state(working: string): ServiceState {
    if (token && !lastFailure) {
      return { provider: 'nakama', status: 'ok', detail: working };
    }
    return {
      provider: 'nakama',
      status: 'degraded',
      detail: `${lastFailure ?? 'Not signed in.'} Playing on with local saves.`,
    };
  }

  const backend: BackendPort = {
    async connect(id: string): Promise<boolean> {
      deviceId = id;
      return signIn();
    },

    playerId: () => userId,

    async loadProfile(): Promise<unknown> {
      if (!userId && !(await signIn())) {
        return null;
      }
      const answer = await authed('POST', '/v2/storage', {
        object_ids: [{ ...PROFILE_OBJECT, user_id: userId }],
      });
      const objects = field(answer.json, 'objects');
      const value = Array.isArray(objects) ? field(objects[0], 'value') : undefined;
      if (!answer.ok || typeof value !== 'string') {
        return null;
      }
      try {
        return JSON.parse(value) as unknown;
      } catch {
        return null;
      }
    },

    async saveProfile(profile: unknown): Promise<boolean> {
      const answer = await authed('PUT', '/v2/storage', {
        objects: [
          {
            ...PROFILE_OBJECT,
            value: JSON.stringify(profile),
            // Only the owner may read or write their profile.
            permission_read: 1,
            permission_write: 1,
          },
        ],
      });
      return answer.ok;
    },

    async submitRun(report: RunReport): Promise<SubmitOutcome> {
      const result = await rpc('submit_result', report);
      if (result === undefined) {
        return {
          saved: false,
          retry: true,
          reason: lastFailure ?? 'The result could not be sent.',
        };
      }
      if (typeof field(result, 'accepted') !== 'boolean') {
        return { saved: false, reason: 'The server sent an answer that could not be read.' };
      }
      if (field(result, 'accepted') !== true) {
        const reason = field(result, 'reason');
        return {
          saved: false,
          reason: `The server refused the result: ${typeof reason === 'string' ? reason : 'no reason given'}.`,
        };
      }
      const best = count(result, 'best');
      const balance = count(result, 'balance');
      const rewards = rewardsFrom(field(result, 'rewards'));
      return {
        saved: true,
        ...(best === undefined ? {} : { best }),
        ...(balance === undefined ? {} : { balance }),
        ...(rewards.length > 0 ? { rewards } : {}),
        // The run is stored, but its coins were not: sending it again adds them.
        ...(field(result, 'coinsSaved') === false ? { retry: true } : {}),
      };
    },

    async topScores(limit: number): Promise<LeaderboardRow[]> {
      const count = Math.min(100, Math.max(1, Math.floor(limit)));
      const answer = await authed(
        'GET',
        `/v2/leaderboard/${LEADERBOARD_ID}?limit=${String(count)}`,
      );
      const records = field(answer.json, 'records');
      if (!answer.ok || !Array.isArray(records)) {
        return [];
      }
      const rows: LeaderboardRow[] = [];
      for (const record of records) {
        const owner = field(record, 'owner_id');
        const name = field(record, 'username');
        // Nakama sends 64-bit numbers as strings.
        const score = Number(field(record, 'score'));
        const rank = Number(field(record, 'rank'));
        if (typeof owner === 'string' && Number.isFinite(score)) {
          rows.push({
            playerId: owner,
            displayName: typeof name === 'string' && name !== '' ? name : 'Player',
            score,
            rank: Number.isFinite(rank) ? rank : rows.length + 1,
          });
        }
      }
      return rows;
    },

    state: () => state('Signed in. Runs are saved to the server.'),
  };

  const economy: EconomyPort = {
    async account(): Promise<{ balance: number; items: Record<string, number> } | null> {
      const result = await rpc('wallet');
      const balance = count(result, 'balance');
      if (balance === undefined) {
        return null;
      }
      const items: Record<string, number> = {};
      const owned = field(result, 'items');
      if (owned && typeof owned === 'object') {
        for (const [item, level] of Object.entries(owned).slice(0, 100)) {
          if (typeof level === 'number' && Number.isFinite(level) && level > 0) {
            items[item] = Math.floor(level);
          }
        }
      }
      return { balance, items };
    },

    async spend(request): Promise<SpendOutcome> {
      const result = await rpc('spend', request);
      if (result === undefined) {
        return {
          status: 'failed',
          reason: `${lastFailure ?? 'The server could not be reached.'} Nothing was spent.`,
        };
      }
      const balance = count(result, 'balance');
      if (field(result, 'ok') === true && balance !== undefined) {
        return { status: 'ok', balance };
      }
      if (field(result, 'ok') === false) {
        return { status: 'refused', reason: text(result, 'reason') ?? 'The server refused.' };
      }
      return { status: 'failed', reason: 'The server sent an answer that could not be read.' };
    },

    async claimDailyReward(): Promise<DailyReward | null> {
      const result = await rpc('claim_daily_reward');
      const coins = count(result, 'coins');
      const balance = count(result, 'balance');
      const nextClaimAt = text(result, 'nextClaimAt');
      if (
        field(result, 'ok') !== true ||
        coins === undefined ||
        balance === undefined ||
        !nextClaimAt
      ) {
        return null;
      }
      return { granted: field(result, 'granted') === true, coins, balance, nextClaimAt };
    },

    state: () => state('The server keeps your coins.'),
  };

  const events: LiveEventsPort = {
    async list(): Promise<{ now: string; events: LiveEvent[] } | null> {
      const result = await rpc('list_events');
      const now = text(result, 'now');
      const listed = field(result, 'events');
      if (!now || Number.isNaN(Date.parse(now)) || !Array.isArray(listed)) {
        return null;
      }
      return {
        now,
        events: listed
          .slice(0, 50)
          .map(eventFrom)
          .filter((event): event is LiveEvent => event !== undefined),
      };
    },

    async join(eventId: string): Promise<{ joined: boolean; reason?: string }> {
      const result = await rpc('join_event', { eventId });
      if (field(result, 'ok') === true) {
        return { joined: true };
      }
      return {
        joined: false,
        reason:
          text(result, 'reason') ??
          lastFailure ??
          'The server sent an answer that could not be read.',
      };
    },

    state: () => state('Live events come from the server.'),
  };

  return { backend, economy, events };
}
