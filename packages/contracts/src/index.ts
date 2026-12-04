/**
 * The ports the game talks to its live services through. They name no vendor:
 * Nakama, GrowthBook, and anything else live behind them in `packages/adapters-*`.
 * The game depends on this file only.
 */
export const CONTRACTS_VERSION = 5 as const;

/** How a service is doing, for the status shown to the player. */
export interface ServiceState {
  /** Who provides it: a vendor name, or `none` when the sandbox has no such service. */
  provider: string;
  /** `ok`: working. `degraded`: configured but failing right now. `unavailable`: not in this sandbox. */
  status: 'ok' | 'degraded' | 'unavailable';
  /** One short sentence for the player. */
  detail: string;
}

/** What the game reports when a run ends. The server decides whether to accept it. */
export interface RunReport {
  /** Unique per run. Sending the same run twice must record it once. */
  runId: string;
  displayName: string;
  score: number;
  kills: number;
  coins: number;
  durationSeconds: number;
  outcome: 'survived' | 'defeated';
  configVersion: string;
  seed: number;
  /** Flag values in force during the run. */
  flags: Record<string, string>;
  /** Experiments the player was in: experiment key to variation key. */
  experiments: Record<string, string>;
}

/** Coins the server gave the player for something they did. */
export interface Reward {
  id: string;
  /** A few words for the player, such as "First ten kills". */
  title: string;
  coins: number;
}

export interface SubmitOutcome {
  /** True only when the server accepted and stored the run. */
  saved: boolean;
  /** The player's best score according to the server. */
  best?: number;
  /** Why it was not saved, for the player. */
  reason?: string;
  /**
   * True when sending the same run again later may succeed: the server could
   * not be reached, or it stored the run but not the run's coins. False when
   * the server refused the run.
   */
  retry?: boolean;
  /** The player's coins according to the server, when the server keeps them. */
  balance?: number;
  /** Rewards this run earned, such as achievements. */
  rewards?: Reward[];
}

export interface LeaderboardRow {
  playerId: string;
  displayName: string;
  score: number;
  rank: number;
}

/** Accounts, saved progress, and scores. */
export interface BackendPort {
  /** Signs the player in. Resolves false when the backend cannot be used. Never rejects. */
  connect(deviceId: string): Promise<boolean>;
  /** The signed-in player's id on the backend, once connected. */
  playerId(): string | undefined;
  /** The saved profile, or null when there is none or it cannot be read. Never rejects. */
  loadProfile(): Promise<unknown>;
  /** Resolves true when the profile was stored. Never rejects. */
  saveProfile(profile: unknown): Promise<boolean>;
  /** Never rejects; a failure is an outcome with `saved: false`. */
  submitRun(report: RunReport): Promise<SubmitOutcome>;
  /** Highest scores first. Empty when unavailable. Never rejects. */
  topScores(limit: number): Promise<LeaderboardRow[]>;
  state(): ServiceState;
}

/** What happened to a request to spend coins. */
export type SpendOutcome =
  /** The server took the coins. */
  | { status: 'ok'; balance: number }
  /** The server said no, for example because the balance is too low. */
  | { status: 'refused'; reason: string }
  /** The server keeps the coins but could not be reached. Nothing was spent. */
  | { status: 'failed'; reason: string }
  /** No server keeps the coins: the game keeps them itself. */
  | { status: 'unavailable' };

export interface DailyReward {
  /** False when today's reward had already been claimed. */
  granted: boolean;
  coins: number;
  balance: number;
  /** When the next one can be claimed: UTC, ISO 8601. */
  nextClaimAt: string;
}

/** The player's coins, when a server keeps them. */
export interface EconomyPort {
  /**
   * What the server holds for the player: their coins, and what they own
   * ("weapon:dart" to 1, "permanent:vitality" to its level). Null when no
   * server keeps coins or it cannot be read. Never rejects.
   */
  account(): Promise<{ balance: number; items: Record<string, number> } | null>;
  /**
   * Asks the server to sell an item, such as "weapon:dart". `amount` is the
   * price the game expects; a server that works out a different price
   * refuses. `purchaseId` is unique per purchase: sending the same purchase
   * twice must take the coins once. Never rejects.
   */
  spend(request: { purchaseId: string; amount: number; item: string }): Promise<SpendOutcome>;
  /** Null when there is no reward to claim from or it cannot be reached. Never rejects. */
  claimDailyReward(): Promise<DailyReward | null>;
  state(): ServiceState;
}

/** A competition that runs for a limited time, with its own ranking and prizes. */
export interface LiveEvent {
  eventId: string;
  name: string;
  /** UTC, ISO 8601. */
  startsAt: string;
  endsAt: string;
  status: 'upcoming' | 'active' | 'ended';
  /** Runs a player must have played before joining. */
  minRuns: number;
  /** Whether this player has played enough to join. */
  eligible: boolean;
  /** How many players have joined. */
  players: number;
  joined: boolean;
  /** This player's place and best score in the event, once they have one. */
  rank?: number;
  score?: number;
  prizes: { ranks: number[]; participation: number };
}

export interface LiveEventsPort {
  /**
   * The events, and the server's time, which the game must use for countdowns
   * instead of its own clock. Null when there are none to ask. Never rejects.
   */
  list(): Promise<{ now: string; events: LiveEvent[] } | null>;
  /** Never rejects; a refusal says why. */
  join(eventId: string): Promise<{ joined: boolean; reason?: string }>;
  state(): ServiceState;
}

/** Feature flags, remote configuration, and experiments. */
export interface FlagsPort {
  /** Fetches the flags for this player. Never rejects; on failure the fallbacks apply. */
  load(playerId: string): Promise<void>;
  boolean(key: string, fallback: boolean): boolean;
  number(key: string, fallback: number): number;
  /** A JSON value, or the fallback. The caller must validate what it gets. */
  json(key: string, fallback: unknown): unknown;
  /** Experiments this player has been assigned in, so far: experiment key to variation key. */
  exposures(): Record<string, string>;
  state(): ServiceState;
}

/** Every kind of gameplay event the analytics pipeline accepts. */
export const ANALYTICS_EVENT_TYPES = [
  'session_started',
  'session_ended',
  'enemy_defeated',
  'player_damaged',
  'coin_collected',
  'level_up',
  'upgrade_purchased',
  'feature_exposed',
  'experiment_exposed',
  'tournament_joined',
  'reward_granted',
  'client_error',
] as const;

export type AnalyticsEventType = (typeof ANALYTICS_EVENT_TYPES)[number];

/** Who produced an event: a played game, the player simulator, or server code. */
export const ANALYTICS_SOURCES = ['game', 'simulator', 'server'] as const;

export type AnalyticsSource = (typeof ANALYTICS_SOURCES)[number];

/** One thing a player did, as it is sent to the event collector and stored. */
export interface AnalyticsEvent {
  /** Unique. Sending the same event twice must store it once. */
  eventId: string;
  schemaVersion: 1;
  eventType: AnalyticsEventType;
  /** When it happened: UTC, ISO 8601, such as 2026-11-14T19:03:22.120Z. */
  occurredAt: string;
  /** Never an email or a real name. */
  playerId: string;
  /** Absent for events outside a round, such as a purchase at the base. */
  sessionId?: string;
  source: AnalyticsSource;
  /** Flat: no nested objects or lists. */
  properties: Record<string, string | number | boolean>;
}

/** Size limits on an event and on a batch of them. */
export const EVENT_LIMITS = {
  idLength: 96,
  properties: 24,
  keyLength: 48,
  textLength: 120,
  batchSize: 200,
} as const;

const EVENT_ID = /^[A-Za-z0-9_:.-]{8,96}$/;
const PLAYER_ID = /^[A-Za-z0-9_-]{4,64}$/;
const PROPERTY_KEY = /^[A-Za-z][A-Za-z0-9_]{0,47}$/;
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
// Control characters and angle brackets never belong in a stored property:
// whatever shows these values later must not be handed markup.
// eslint-disable-next-line no-control-regex
const UNSAFE_TEXT = /[\u0000-\u001f\u007f<>]/g;

function cleanProperties(raw: unknown): AnalyticsEvent['properties'] | string {
  if (raw === undefined) {
    return {};
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return 'properties must be an object';
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > EVENT_LIMITS.properties) {
    return `properties may hold at most ${String(EVENT_LIMITS.properties)} values`;
  }
  const result: AnalyticsEvent['properties'] = {};
  for (const [key, value] of entries) {
    if (!PROPERTY_KEY.test(key)) {
      return `property name "${key.slice(0, 20)}" is not allowed`;
    }
    if (typeof value === 'string') {
      result[key] = value.replace(UNSAFE_TEXT, '').slice(0, EVENT_LIMITS.textLength);
    } else if (typeof value === 'boolean' || (typeof value === 'number' && isFinite(value))) {
      result[key] = value;
    } else {
      return `property "${key}" must be text, a finite number, or true/false`;
    }
  }
  return result;
}

/**
 * Checks something that claims to be an event. Returns the cleaned-up event,
 * or the reason it is refused. Nothing in the input is trusted: this runs on
 * the server for every event a browser sends.
 */
export function parseAnalyticsEvent(raw: unknown): { event: AnalyticsEvent } | { reason: string } {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { reason: 'event must be an object' };
  }
  const input = raw as Record<string, unknown>;
  if (typeof input.eventId !== 'string' || !EVENT_ID.test(input.eventId)) {
    return { reason: 'eventId must be 8 to 96 letters, digits, or _ : . -' };
  }
  if (input.schemaVersion !== 1) {
    return { reason: 'schemaVersion must be 1' };
  }
  const eventType = ANALYTICS_EVENT_TYPES.find((type) => type === input.eventType);
  if (!eventType) {
    return { reason: 'eventType is not one this game sends' };
  }
  if (typeof input.occurredAt !== 'string' || !UTC_TIMESTAMP.test(input.occurredAt)) {
    return { reason: 'occurredAt must be a UTC time such as 2026-11-14T19:03:22.120Z' };
  }
  const occurred = new Date(input.occurredAt);
  // A date such as 31 February must not quietly become another day.
  if (
    Number.isNaN(occurred.getTime()) ||
    occurred.toISOString().slice(0, 19) !== input.occurredAt.slice(0, 19)
  ) {
    return { reason: 'occurredAt is not a real date' };
  }
  if (typeof input.playerId !== 'string' || !PLAYER_ID.test(input.playerId)) {
    return { reason: 'playerId must be 4 to 64 letters, digits, dashes, or underscores' };
  }
  if (
    input.sessionId !== undefined &&
    (typeof input.sessionId !== 'string' || !EVENT_ID.test(input.sessionId))
  ) {
    return { reason: 'sessionId must be 8 to 96 letters, digits, or _ : . -' };
  }
  const source = ANALYTICS_SOURCES.find((name) => name === input.source);
  if (!source) {
    return { reason: 'source must be game, simulator, or server' };
  }
  const properties = cleanProperties(input.properties);
  if (typeof properties === 'string') {
    return { reason: properties };
  }
  return {
    event: {
      eventId: input.eventId,
      schemaVersion: 1,
      eventType,
      occurredAt: occurred.toISOString(),
      playerId: input.playerId,
      ...(typeof input.sessionId === 'string' ? { sessionId: input.sessionId } : {}),
      source,
      properties,
    },
  };
}

/** Where the game sends its gameplay events. */
export interface AnalyticsPort {
  /** Queues an event to be sent. Never throws and never waits for the network. */
  track(event: AnalyticsEvent): void;
  /** Sends what is queued now. Never rejects. `final` is for a page that is closing. */
  flush(options?: { final?: boolean }): Promise<void>;
  state(): ServiceState;
}

export interface LiveOpsServices {
  backend: BackendPort;
  flags: FlagsPort;
  analytics: AnalyticsPort;
  economy: EconomyPort;
  events: LiveEventsPort;
}

/**
 * A backend that is not there. It does nothing and says so: nothing is saved,
 * and no call pretends to succeed.
 */
export function createDisabledBackend(detail = 'No backend in this sandbox.'): BackendPort {
  return {
    connect: () => Promise.resolve(false),
    playerId: () => undefined,
    loadProfile: () => Promise.resolve(null),
    saveProfile: () => Promise.resolve(false),
    submitRun: () => Promise.resolve({ saved: false, reason: detail }),
    topScores: () => Promise.resolve([]),
    state: () => ({ provider: 'none', status: 'unavailable', detail }),
  };
}

/**
 * No server keeps coins. A spend is never reported as done: the answer is
 * "unavailable", and the game then uses the coins it keeps itself.
 */
export function createDisabledEconomy(detail = 'Coins are kept in this browser.'): EconomyPort {
  return {
    account: () => Promise.resolve(null),
    spend: () => Promise.resolve({ status: 'unavailable' }),
    claimDailyReward: () => Promise.resolve(null),
    state: () => ({ provider: 'none', status: 'unavailable', detail }),
  };
}

/** No live events: there is nothing to list or join. */
export function createDisabledEvents(detail = 'No live events in this sandbox.'): LiveEventsPort {
  return {
    list: () => Promise.resolve(null),
    join: () => Promise.resolve({ joined: false, reason: detail }),
    state: () => ({ provider: 'none', status: 'unavailable', detail }),
  };
}

/** Flags that are not there: every read returns its fallback. */
export function createDisabledFlags(detail = 'No flag service in this sandbox.'): FlagsPort {
  return {
    load: () => Promise.resolve(),
    boolean: (_key, fallback) => fallback,
    number: (_key, fallback) => fallback,
    json: (_key, fallback) => fallback,
    exposures: () => ({}),
    state: () => ({ provider: 'none', status: 'unavailable', detail }),
  };
}

/** Analytics that is not there: events go nowhere, and it says so. */
export function createDisabledAnalytics(
  detail = 'No event collector in this sandbox.',
): AnalyticsPort {
  return {
    track: () => undefined,
    flush: () => Promise.resolve(),
    state: () => ({ provider: 'none', status: 'unavailable', detail }),
  };
}
