import {
  createDisabledFlags,
  parseAnalyticsEvent,
  type FlagsPort,
  type LiveEvent,
} from '@arena-quest/contracts';
import { DEFAULT_CONFIG, createWorld } from '@arena-quest/game-core';
import { expect, test } from 'vitest';
import {
  FLAGS,
  configWithFlags,
  mergeProfiles,
  runReport,
  serverEntries,
  statusTag,
  analyticsEvent,
  exposureEvents,
  purchaseEvent,
  eventJoinedEvent,
  eventRow,
  shortDuration,
  withServerItems,
} from './liveops.js';

/** Flags with fixed values, standing in for a flag service. */
function fixedFlags(values: Record<string, unknown>, exposures = {}): FlagsPort {
  const read = (key: string, fallback: unknown): unknown =>
    key in values ? values[key] : fallback;
  return {
    load: () => Promise.resolve(),
    boolean: (key, fallback) => read(key, fallback) as boolean,
    number: (key, fallback) => read(key, fallback) as number,
    json: (key, fallback) => read(key, fallback),
    exposures: () => exposures,
    state: () => ({ provider: 'test', status: 'ok', detail: 'fixed' }),
  };
}

const profile = {
  playerId: 'local-device-id',
  displayName: 'Hunter',
  createdAt: '2026-01-01T00:00:00.000Z',
  totalSessions: 3,
  lifetimeCoins: 300,
  availableCoins: 120,
  highestScore: 900,
  unlockedUpgrades: [],
  equippedWeapons: [],
  metaUpgrades: {},
};

test('without a flag service the config is unchanged', () => {
  expect(configWithFlags(DEFAULT_CONFIG, createDisabledFlags())).toEqual(DEFAULT_CONFIG);
});

test('double coins and the coin multiplier both scale the coin reward', () => {
  const base = DEFAULT_CONFIG.coinRewardPerKill;
  const doubled = configWithFlags(DEFAULT_CONFIG, fixedFlags({ [FLAGS.doubleCoins]: true }));
  expect(doubled.coinRewardPerKill).toBe(base * 2);
  const both = configWithFlags(
    DEFAULT_CONFIG,
    fixedFlags({ [FLAGS.doubleCoins]: true, [FLAGS.coinMultiplier]: 1.5 }),
  );
  expect(both.coinRewardPerKill).toBe(base * 3);
});

test('remote configuration overrides settings but is clamped to the allowed ranges', () => {
  const tuned = configWithFlags(
    DEFAULT_CONFIG,
    fixedFlags({ [FLAGS.config]: { surgeStartSeconds: 120 } }),
  );
  expect(tuned.surgeStartSeconds).toBe(120);

  const absurd = configWithFlags(
    DEFAULT_CONFIG,
    fixedFlags({
      [FLAGS.config]: { playerSpeed: 1e9, surgeStartSeconds: 'soon', seed: 999 },
      [FLAGS.coinMultiplier]: 1000,
    }),
  );
  expect(absurd.playerSpeed).toBeLessThan(1e6);
  expect(absurd.surgeStartSeconds).toBe(DEFAULT_CONFIG.surgeStartSeconds);
  // The seed is the game's own, whatever the remote config says.
  expect(absurd.seed).toBe(DEFAULT_CONFIG.seed);
  // The multiplier is capped at 3.
  expect(absurd.coinRewardPerKill).toBeLessThanOrEqual(DEFAULT_CONFIG.coinRewardPerKill * 3);
});

test('remote configuration that is not an object is ignored', () => {
  for (const bad of ['fast', 7, null, [1, 2]]) {
    expect(configWithFlags(DEFAULT_CONFIG, fixedFlags({ [FLAGS.config]: bad }))).toEqual(
      DEFAULT_CONFIG,
    );
  }
});

test('the server profile wins only when it has more runs, and keeps this device id', () => {
  expect(mergeProfiles(profile, null)).toBe(profile);
  expect(mergeProfiles(profile, { ...profile, totalSessions: 3, availableCoins: 9999 })).toBe(
    profile,
  );
  const ahead = mergeProfiles(profile, {
    ...profile,
    playerId: 'someone-else',
    totalSessions: 8,
    availableCoins: 700,
  });
  expect(ahead.totalSessions).toBe(8);
  expect(ahead.availableCoins).toBe(700);
  expect(ahead.playerId).toBe('local-device-id');
});

test('a malformed server profile is ignored', () => {
  expect(mergeProfiles(profile, 'not a profile')).toBe(profile);
  expect(mergeProfiles(profile, { totalSessions: 99 })).toBe(profile);
  const negative = mergeProfiles(profile, { ...profile, totalSessions: 9, availableCoins: -50 });
  expect(negative.availableCoins).toBe(0);
});

test('a run report carries the result, the flags in force, and the experiments', () => {
  const world = createWorld(DEFAULT_CONFIG);
  world.score = 1234;
  world.kills = 20;
  world.coins = 80;
  world.elapsedSeconds = 61.234;
  world.phase = 'defeated';
  const report = runReport(
    world,
    'run-abcdef123456',
    'Hunter',
    fixedFlags({ [FLAGS.doubleCoins]: true }, { 'coin-reward-test': '1' }),
  );
  expect(report).toMatchObject({
    runId: 'run-abcdef123456',
    displayName: 'Hunter',
    score: 1234,
    kills: 20,
    coins: 80,
    durationSeconds: 61.2,
    outcome: 'defeated',
    experiments: { 'coin-reward-test': '1' },
  });
  expect(report.flags[FLAGS.doubleCoins]).toBe('true');
});

test('server scores become leaderboard entries without the player and with safe names', () => {
  const entries = serverEntries(
    [
      { playerId: 'me', displayName: 'Hunter', score: 500, rank: 2 },
      { playerId: 'other', displayName: '<img src=x>Rival', score: 900.7, rank: 1 },
    ],
    'me',
  );
  expect(entries).toEqual([
    { playerId: 'server-other', displayName: 'Rival', score: 900, simulated: false },
  ]);
});

test('status tags say which service is working, failing, or absent', () => {
  expect(statusTag('Server', { provider: 'nakama', status: 'ok', detail: 'd' })).toMatchObject({
    text: 'Server: Nakama',
    tone: 'success',
  });
  expect(
    statusTag('Server', { provider: 'nakama', status: 'degraded', detail: 'd' }),
  ).toMatchObject({ text: 'Server: Nakama unreachable', tone: 'warning' });
  expect(
    statusTag('Flags', { provider: 'none', status: 'unavailable', detail: 'd' }),
  ).toMatchObject({ text: 'Flags: none', tone: 'secondary' });
});

test('the status tag for events names the collector', () => {
  expect(
    statusTag('Events', { provider: 'event-collector', status: 'ok', detail: 'd' }),
  ).toMatchObject({ text: 'Events: collector', tone: 'success' });
});

const AT = new Date('2026-11-14T19:03:22.120Z');

test('a game event becomes an analytics event the collector accepts', () => {
  const world = createWorld(DEFAULT_CONFIG, [], {
    playerId: 'player-0001',
    sessionId: 'sess-0001',
  });
  const started = world.events[0];
  expect(started?.eventType).toBe('session_started');
  if (!started) {
    return;
  }
  const event = analyticsEvent(started, {
    playerId: 'player-0001',
    sessionId: 'sess-0001',
    at: AT,
  });
  expect(event).toMatchObject({
    eventId: 'sess-0001-evt-1',
    eventType: 'session_started',
    occurredAt: '2026-11-14T19:03:22.120Z',
    playerId: 'player-0001',
    sessionId: 'sess-0001',
    source: 'game',
  });
  expect(parseAnalyticsEvent(event)).toEqual({ event });
  // The id depends only on the round and the event, so a resend is recognised.
  expect(
    analyticsEvent(started, { playerId: 'player-0001', sessionId: 'sess-0001', at: new Date() })
      .eventId,
  ).toBe(event.eventId);
});

test('each A/B test the player is in is reported once per round', () => {
  const flags = fixedFlags({}, { 'coin-reward-test': '1', 'other-test': '0' });
  const events = exposureEvents(flags, { playerId: 'player-0001', sessionId: 'sess-0001', at: AT });
  expect(events.map((event) => event.properties)).toEqual([
    { experimentId: 'coin-reward-test', variant: '1' },
    { experimentId: 'other-test', variant: '0' },
  ]);
  expect(new Set(events.map((event) => event.eventId)).size).toBe(2);
  for (const event of events) {
    expect(parseAnalyticsEvent(event)).toEqual({ event });
  }
  expect(exposureEvents(fixedFlags({}, {}), { playerId: 'player-0001', at: AT })).toEqual([]);
});

test('a purchase at the base is reported with its price and has no round', () => {
  const event = purchaseEvent(
    { id: 'vitality', kind: 'permanent', cost: 120, balanceAfter: 35 },
    'abcdef12',
    { playerId: 'player-0001', at: AT },
  );
  expect(event).toMatchObject({
    eventType: 'upgrade_purchased',
    properties: { upgradeId: 'vitality', kind: 'permanent', cost: 120, balanceAfter: 35 },
  });
  expect(event.sessionId).toBeUndefined();
  expect(parseAnalyticsEvent(event)).toEqual({ event });
});

// ---- Rewards and live events ----

test('joining an event is reported once per player and event', () => {
  const event = eventJoinedEvent('sprint', {
    playerId: 'player-0001',
    at: new Date('2026-12-04T10:00:00Z'),
  });
  expect(event).toMatchObject({
    eventId: 'joined-sprint-player-0001',
    eventType: 'tournament_joined',
    properties: { eventId: 'sprint' },
  });
  expect(parseAnalyticsEvent(event)).toHaveProperty('event');
});

test('durations are shown in the largest unit that fits', () => {
  expect(shortDuration(-5)).toBe('0s');
  expect(shortDuration(45_000)).toBe('45s');
  expect(shortDuration(6 * 60_000 + 30_000)).toBe('6m');
  expect(shortDuration(3 * 3_600_000)).toBe('3h');
  expect(shortDuration(5 * 86_400_000)).toBe('5d');
});

const SPRINT: LiveEvent = {
  eventId: 'sprint',
  name: 'Ten-minute <b>sprint</b>',
  startsAt: '2026-12-04T10:00:00.000Z',
  endsAt: '2026-12-04T10:10:00.000Z',
  status: 'active',
  minRuns: 0,
  eligible: true,
  players: 3,
  joined: false,
  prizes: { ranks: [100, 60, 40], participation: 10 },
};

test("an event row counts down by the server's time and offers a join only when it can work", () => {
  const now = new Date('2026-12-04T10:04:00.000Z');
  const open = eventRow(SPRINT, now);
  expect(open).toMatchObject({
    name: 'Ten-minute sprint',
    detail: 'Ends in 6m · 3 players · 1st wins 100',
    standing: '',
    canJoin: true,
  });
  expect(eventRow({ ...SPRINT, joined: true }, now)).toMatchObject({
    standing: 'Joined. Play a run to post a score',
    canJoin: false,
  });
  expect(eventRow({ ...SPRINT, joined: true, rank: 2, score: 900 }, now).standing).toBe(
    'Rank 2 with 900',
  );
  expect(eventRow({ ...SPRINT, eligible: false, minRuns: 1 }, now)).toMatchObject({
    standing: 'Play 1 run to join',
    canJoin: false,
  });
  expect(
    eventRow({ ...SPRINT, status: 'upcoming', players: 1 }, new Date('2026-12-04T09:00:00Z')),
  ).toMatchObject({
    detail: 'Starts in 1h · 1 player · 1st wins 100',
    canJoin: false,
  });
  expect(eventRow({ ...SPRINT, status: 'ended', joined: true }, now)).toMatchObject({
    detail: 'Ended · 3 players · 1st wins 100',
    standing: 'No score posted',
    canJoin: false,
  });
});

test('what the server says a player owns replaces what this browser remembered', () => {
  const local = {
    ...profile,
    unlockedUpgrades: ['orbit'],
    equippedWeapons: ['orbit'],
    metaUpgrades: { might: 4 },
  };
  expect(
    withServerItems(local, {
      'weapon:dart': 1,
      'weapon:cleave': 1,
      'permanent:vitality': 2,
      'permanent:fleet': 0,
      'something:else': 3,
      'weapon:<script>': 1,
    }),
  ).toMatchObject({
    unlockedUpgrades: ['cleave', 'dart'],
    equippedWeapons: ['cleave', 'dart'],
    metaUpgrades: { vitality: 2 },
  });
  // A new account on the server owns nothing, whatever the browser held.
  expect(withServerItems(local, {})).toMatchObject({ equippedWeapons: [], metaUpgrades: {} });
});
