import type {
  AnalyticsEvent,
  FlagsPort,
  LeaderboardRow,
  LiveEvent,
  RunReport,
  ServiceState,
} from '@arena-quest/contracts';
import {
  CONFIG_VERSION,
  parseGameplayConfig,
  type GameplayConfig,
  type GameplayEvent,
  type LeaderboardEntry,
  type PlayerProfile,
  type World,
} from '@arena-quest/game-core';
import { sanitizeDisplayName } from './sanitize.js';
import { parseProfile } from './storage.js';

/** The flags the game reads. Each default leaves the game as it is without a flag service. */
export const FLAGS = {
  /** Boolean. Doubles the coins every enemy drops. */
  doubleCoins: 'arena.double_coins',
  /** Number. Multiplies coin drops; carries the coin-reward-test A/B test. */
  coinMultiplier: 'arena.coin_multiplier',
  /** JSON object of gameplay settings to override (remote configuration). */
  config: 'arena.config',
} as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Applies flags and remote configuration to a config. Whatever arrives is
 * passed through `parseGameplayConfig`, which clamps every value to its
 * allowed range and falls back to the default for anything invalid, so a bad
 * remote value can never break a round.
 */
export function configWithFlags(base: GameplayConfig, flags: FlagsPort): GameplayConfig {
  const remote = flags.json(FLAGS.config, {});
  const overrides =
    remote !== null && typeof remote === 'object' && !Array.isArray(remote) ? remote : {};
  // The seed and version stay the game's own.
  const merged = parseGameplayConfig({ ...base, ...overrides, seed: base.seed });
  const multiplier =
    clamp(flags.number(FLAGS.coinMultiplier, 1), 0.5, 3) *
    (flags.boolean(FLAGS.doubleCoins, false) ? 2 : 1);
  return parseGameplayConfig({
    ...merged,
    coinRewardPerKill: merged.coinRewardPerKill * multiplier,
  });
}

/** The flag values in force, as text, to store with each run. */
export function flagSnapshot(flags: FlagsPort): Record<string, string> {
  return {
    [FLAGS.doubleCoins]: String(flags.boolean(FLAGS.doubleCoins, false)),
    [FLAGS.coinMultiplier]: String(flags.number(FLAGS.coinMultiplier, 1)),
    [FLAGS.config]: JSON.stringify(flags.json(FLAGS.config, {})).slice(0, 60),
  };
}

/**
 * Chooses between the profile in this browser and the one on the server: the
 * one with more runs played wins, and a tie keeps the local one. The player id
 * is always this browser's, because it is what the server knows the device by.
 */
export function mergeProfiles(local: PlayerProfile, remote: unknown): PlayerProfile {
  const saved = parseProfile(remote);
  if (!saved || saved.totalSessions <= local.totalSessions) {
    return local;
  }
  return { ...saved, playerId: local.playerId };
}

export function runReport(
  world: World,
  runId: string,
  displayName: string,
  flags: FlagsPort,
): RunReport {
  return {
    runId,
    displayName,
    score: world.score,
    kills: world.kills,
    coins: world.coins,
    durationSeconds: Math.round(world.elapsedSeconds * 10) / 10,
    outcome: world.phase === 'survived' ? 'survived' : 'defeated',
    configVersion: CONFIG_VERSION,
    seed: world.config.seed,
    flags: flagSnapshot(flags),
    experiments: flags.exposures(),
  };
}

/** Who an event is about and when it happened, which the game rules do not know. */
export interface EventContext {
  playerId: string;
  /** The round, when there is one. Also the id the run is reported under. */
  sessionId?: string;
  at: Date;
}

/**
 * Turns an event from the game rules into one for the event collector. The
 * rules number a round's events from 1, so the round's id in front makes each
 * id unique, and the same whenever the event is sent again.
 */
export function analyticsEvent(event: GameplayEvent, context: EventContext): AnalyticsEvent {
  return {
    eventId: `${context.sessionId ?? context.playerId}-${event.eventId}`,
    schemaVersion: 1,
    eventType: event.eventType,
    occurredAt: context.at.toISOString(),
    playerId: context.playerId,
    ...(context.sessionId === undefined ? {} : { sessionId: context.sessionId }),
    source: 'game',
    properties: event.properties,
  };
}

/** One event per A/B test the player is in, sent at the start of every round. */
export function exposureEvents(flags: FlagsPort, context: EventContext): AnalyticsEvent[] {
  return Object.entries(flags.exposures()).map(([experimentId, variant]) => ({
    eventId: `${context.sessionId ?? context.playerId}-exposed-${experimentId}`.slice(0, 96),
    schemaVersion: 1,
    eventType: 'experiment_exposed',
    occurredAt: context.at.toISOString(),
    playerId: context.playerId,
    ...(context.sessionId === undefined ? {} : { sessionId: context.sessionId }),
    source: 'game',
    properties: { experimentId, variant },
  }));
}

/** A purchase at the base: a weapon or a permanent upgrade, paid for in coins. */
export function purchaseEvent(
  purchase: { id: string; kind: 'weapon' | 'permanent'; cost: number; balanceAfter: number },
  purchaseId: string,
  context: EventContext,
): AnalyticsEvent {
  return {
    eventId: `purchase-${purchaseId}`,
    schemaVersion: 1,
    eventType: 'upgrade_purchased',
    occurredAt: context.at.toISOString(),
    playerId: context.playerId,
    source: 'game',
    properties: {
      upgradeId: purchase.id,
      kind: purchase.kind,
      cost: purchase.cost,
      balanceAfter: purchase.balanceAfter,
    },
  };
}

/**
 * A profile with what the server says the player owns, in place of what this
 * browser remembered: weapons bought ("weapon:dart") and the level of each
 * permanent upgrade ("permanent:vitality" to 2).
 */
export function withServerItems(
  profile: PlayerProfile,
  items: Readonly<Record<string, number>>,
): PlayerProfile {
  const weapons: string[] = [];
  const upgrades: Record<string, number> = {};
  for (const [item, level] of Object.entries(items)) {
    const [kind, id] = item.split(':');
    if (!id || !/^[a-z0-9_-]{1,40}$/.test(id) || !(level > 0)) {
      continue;
    }
    if (kind === 'weapon') {
      weapons.push(id);
    } else if (kind === 'permanent') {
      upgrades[id] = Math.floor(level);
    }
  }
  weapons.sort();
  return {
    ...profile,
    unlockedUpgrades: weapons,
    equippedWeapons: weapons,
    metaUpgrades: upgrades,
  };
}

/** The player joined a live event. Sent once per event. */
export function eventJoinedEvent(eventId: string, context: EventContext): AnalyticsEvent {
  return {
    eventId: `joined-${eventId}-${context.playerId}`.slice(0, 96),
    schemaVersion: 1,
    eventType: 'tournament_joined',
    occurredAt: context.at.toISOString(),
    playerId: context.playerId,
    source: 'game',
    properties: { eventId },
  };
}

/** A length of time in the largest unit that fits: 45s, 6m, 3h, 5d. */
export function shortDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  if (seconds < 60) {
    return `${String(seconds)}s`;
  }
  if (seconds < 3600) {
    return `${String(Math.floor(seconds / 60))}m`;
  }
  if (seconds < 86400) {
    return `${String(Math.floor(seconds / 3600))}h`;
  }
  return `${String(Math.floor(seconds / 86400))}d`;
}

/** One live event as the base screen shows it. */
export interface EventRow {
  eventId: string;
  name: string;
  /** When it ends or starts, how many are in it, and the top prize. */
  detail: string;
  /** The player's place, or what they need to do. */
  standing: string;
  canJoin: boolean;
}

/**
 * `now` is the server's time, not this browser's: the sandbox clock can be
 * moved, and the two would then disagree about what has ended.
 */
export function eventRow(event: LiveEvent, now: Date): EventRow {
  const starts = Date.parse(event.startsAt);
  const ends = Date.parse(event.endsAt);
  const when =
    event.status === 'upcoming'
      ? `Starts in ${shortDuration(starts - now.getTime())}`
      : event.status === 'active'
        ? `Ends in ${shortDuration(ends - now.getTime())}`
        : 'Ended';
  const top = event.prizes.ranks[0];
  const detail = [
    when,
    `${String(event.players)} ${event.players === 1 ? 'player' : 'players'}`,
    ...(top ? [`1st wins ${String(top)}`] : []),
  ].join(' · ');
  let standing = '';
  if (event.joined) {
    standing =
      event.rank === undefined
        ? event.status === 'ended'
          ? 'No score posted'
          : 'Joined. Play a run to post a score'
        : `Rank ${String(event.rank)} with ${String(event.score ?? 0)}`;
  } else if (event.status === 'active' && !event.eligible) {
    standing = `Play ${String(event.minRuns)} ${event.minRuns === 1 ? 'run' : 'runs'} to join`;
  }
  return {
    eventId: event.eventId,
    name: sanitizeDisplayName(event.name),
    detail,
    standing,
    canJoin: event.status === 'active' && !event.joined && event.eligible,
  };
}

/** Other players' server scores, as leaderboard entries. Names are untrusted text. */
export function serverEntries(
  rows: readonly LeaderboardRow[],
  ownServerId: string | undefined,
): LeaderboardEntry[] {
  return rows
    .filter((row) => row.playerId !== ownServerId)
    .map((row) => ({
      playerId: `server-${row.playerId}`,
      displayName: sanitizeDisplayName(row.displayName),
      score: Math.max(0, Math.floor(row.score)),
      simulated: false,
    }));
}

export interface StatusTag {
  text: string;
  tone: 'success' | 'warning' | 'secondary';
  detail: string;
}

const NAMES: Record<string, string> = {
  nakama: 'Nakama',
  growthbook: 'GrowthBook',
  'event-collector': 'collector',
};

/** One short tag per service for the base screen. */
export function statusTag(label: string, state: ServiceState): StatusTag {
  const name = NAMES[state.provider] ?? state.provider;
  if (state.status === 'ok') {
    return { text: `${label}: ${name}`, tone: 'success', detail: state.detail };
  }
  if (state.status === 'degraded') {
    return { text: `${label}: ${name} unreachable`, tone: 'warning', detail: state.detail };
  }
  return { text: `${label}: none`, tone: 'secondary', detail: state.detail };
}
