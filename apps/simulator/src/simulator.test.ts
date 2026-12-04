import { parseAnalyticsEvent, type AnalyticsEvent } from '@arena-quest/contracts';
import { DEFAULT_CONFIG, createRng } from '@arena-quest/game-core';
import { createHash } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import { playRound } from './bot.js';
import { parseArgs } from './cli.js';
import { generateEvents, mixSeed, type SimulatedPlayer } from './generate.js';
import { describe, runLoad } from './live-load.js';
import { seedPlayers } from './live-seed.js';
import { createManifestBuilder } from './manifest.js';
import { BASELINE, PERSONAS, scenarioWith } from './scenario.js';

// These tests play real rounds. They take seconds, more on a slow machine.
vi.setConfig({ testTimeout: 120_000 });

/** Small enough to generate in about a second, large enough to hold every kind of event. */
const SMALL = scenarioWith({ players: 40, days: 10, name: 'small' });

function generate(scenario = SMALL): { events: AnalyticsEvent[]; players: SimulatedPlayer[] } {
  const players: SimulatedPlayer[] = [];
  const events = [...generateEvents(scenario, (player) => players.push(player))];
  return { events, players };
}

function digest(events: readonly AnalyticsEvent[]): string {
  const hash = createHash('sha256');
  for (const event of events) {
    hash.update(`${JSON.stringify(event)}\n`);
  }
  return hash.digest('hex');
}

const small = generate();

test('the same scenario gives the same events, byte for byte', () => {
  expect(digest(generate().events)).toBe(digest(small.events));
});

test('a different seed gives different players', () => {
  expect(digest(generate(scenarioWith({ players: 40, days: 10, seed: 43 })).events)).not.toBe(
    digest(small.events),
  );
});

test('adding players leaves the earlier players exactly as they were', () => {
  const more = generate(scenarioWith({ players: 45, days: 10 }));
  const firstForty = more.events.filter((event) => Number(event.playerId.slice(4)) <= 40);
  expect(digest(firstForty)).toBe(digest(small.events));
});

test('every generated event is one the collector would accept', () => {
  expect(small.events.length).toBeGreaterThan(500);
  for (const event of small.events) {
    expect(parseAnalyticsEvent(event)).toEqual({ event });
    expect(event.source).toBe('simulator');
  }
});

test('event ids are unique and every event falls inside the period', () => {
  expect(new Set(small.events.map((event) => event.eventId)).size).toBe(small.events.length);
  const start = Date.parse('2026-11-01T00:00:00.000Z');
  const end = start + SMALL.days * 24 * 60 * 60 * 1000;
  for (const event of small.events) {
    const at = Date.parse(event.occurredAt);
    expect(at).toBeGreaterThanOrEqual(start);
    expect(at).toBeLessThan(end);
  }
});

test('a round has one start, at most one end, and its events in time order', () => {
  const bySession = new Map<string, AnalyticsEvent[]>();
  for (const event of small.events) {
    if (event.sessionId) {
      bySession.set(event.sessionId, [...(bySession.get(event.sessionId) ?? []), event]);
    }
  }
  let abandoned = 0;
  for (const events of bySession.values()) {
    const types = events.map((event) => event.eventType);
    expect(types.filter((type) => type === 'session_started')).toHaveLength(1);
    const ends = types.filter((type) => type === 'session_ended').length;
    expect(ends).toBeLessThanOrEqual(1);
    abandoned += ends === 0 ? 1 : 0;
    const times = events.map((event) => Date.parse(event.occurredAt));
    expect(times).toEqual([...times].sort((a, b) => a - b));
  }
  // Some rounds are closed early, as real ones are, and they have no end event.
  expect(abandoned).toBeGreaterThan(0);
  expect(abandoned).toBeLessThan(bySession.size / 3);
});

test('every round reports the A/B group, and a player never changes group', () => {
  const groups = new Map<string, Set<string>>();
  let exposures = 0;
  for (const event of small.events) {
    if (event.eventType === 'experiment_exposed') {
      exposures += 1;
      expect(event.properties.experimentId).toBe('coin-reward-test');
      const seen = groups.get(event.playerId) ?? new Set<string>();
      seen.add(String(event.properties.variant));
      groups.set(event.playerId, seen);
    }
  }
  expect(exposures).toBe(small.events.filter((e) => e.eventType === 'session_started').length);
  for (const seen of groups.values()) {
    expect(seen.size).toBe(1);
  }
  expect(new Set([...groups.values()].flatMap((seen) => [...seen]))).toEqual(new Set(['0', '1']));
});

test('coins are never overspent: purchases cost what was earned, at most', () => {
  const earned = new Map<string, number>();
  const spent = new Map<string, number>();
  for (const event of small.events) {
    if (event.eventType === 'session_ended') {
      earned.set(
        event.playerId,
        (earned.get(event.playerId) ?? 0) + Number(event.properties.coins),
      );
    }
    if (event.eventType === 'upgrade_purchased' && event.properties.kind !== 'round') {
      expect(Number(event.properties.cost)).toBeGreaterThan(0);
      expect(Number(event.properties.balanceAfter)).toBeGreaterThanOrEqual(0);
      spent.set(event.playerId, (spent.get(event.playerId) ?? 0) + Number(event.properties.cost));
      expect(event.sessionId).toBeUndefined();
    }
  }
  expect(spent.size).toBeGreaterThan(0);
  for (const [playerId, coins] of spent) {
    expect(coins).toBeLessThanOrEqual(earned.get(playerId) ?? 0);
  }
});

test('combat events are left out unless asked for, and the totals do not change', () => {
  const combat = ['enemy_defeated', 'coin_collected', 'player_damaged'];
  expect(small.events.some((event) => combat.includes(event.eventType))).toBe(false);
  const full = generate(scenarioWith({ players: 8, days: 5, combatEvents: true }));
  const lean = generate(scenarioWith({ players: 8, days: 5 }));
  expect(full.events.length).toBeGreaterThan(lean.events.length * 5);
  expect(digest(full.events.filter((event) => !combat.includes(event.eventType)))).toBe(
    digest(lean.events),
  );
  // A round's kill count on its end event matches its kill events.
  const ended = full.events.find((event) => event.eventType === 'session_ended');
  const kills = full.events.filter(
    (event) => event.sessionId === ended?.sessionId && event.eventType === 'enemy_defeated',
  ).length;
  expect(ended?.properties.kills).toBe(kills);
});

test('the manifest counts what the events hold', () => {
  const builder = createManifestBuilder(SMALL);
  for (const event of small.events) {
    builder.add(event);
  }
  const manifest = builder.finish(small.players);
  expect(manifest.totals.events).toBe(small.events.length);
  expect(manifest.totals.players).toBe(40);
  expect(manifest.daily).toHaveLength(10);
  expect(manifest.daily[0]?.date).toBe('2026-11-01');
  expect(manifest.daily.reduce((sum, day) => sum + day.newPlayers, 0)).toBe(40);
  expect(manifest.daily.reduce((sum, day) => sum + day.sessions, 0)).toBe(manifest.totals.sessions);
  expect(manifest.sessions.finished + manifest.sessions.abandoned).toBe(manifest.totals.sessions);
  expect(manifest.sessions.abandoned).toBeGreaterThan(0);
  // Players who started too late for a day 7 are not counted against it.
  expect(manifest.retention.day7.players).toBeLessThan(manifest.retention.day1.players);
  expect(manifest.retention.day1.rate).toBeGreaterThan(0);
  expect(manifest.retention.day1.rate).toBeLessThan(1);
  const variants = manifest.experiment?.variants ?? {};
  expect((variants['0']?.players ?? 0) + (variants['1']?.players ?? 0)).toBe(40);
  // The second group is paid more per kill, with the real rules.
  expect(variants['1']?.coinsPerFinishedSession).toBeGreaterThan(0);
  expect(Object.values(manifest.personas).reduce((sum, row) => sum + row.players, 0)).toBe(40);
  expect(manifest.scenario).not.toHaveProperty('personas');
});

test('a more skilled scripted player lasts longer, and an abandoned round has no end', () => {
  const round = (skill: number, abandonAfterSeconds?: number) =>
    playRound({
      config: { ...DEFAULT_CONFIG, seed: 11 },
      weapons: [],
      meta: {},
      skill,
      choices: createRng(5),
      ...(abandonAfterSeconds === undefined ? {} : { abandonAfterSeconds }),
      playerId: 'sim-00001',
      sessionId: 'sim-00001-s0001',
    });
  const weak = round(0);
  const strong = round(0.9);
  expect(weak.phase).toBe('defeated');
  expect(strong.elapsedSeconds).toBeGreaterThan(weak.elapsedSeconds);
  const left = round(0.9, 12);
  expect(left.phase).toBe('playing');
  expect(left.elapsedSeconds).toBeLessThan(13);
  expect(left.events.some((event) => event.eventType === 'session_ended')).toBe(false);
});

test('the player kinds add up to everyone, and settings stay inside their limits', () => {
  expect(PERSONAS.reduce((sum, persona) => sum + persona.share, 0)).toBeCloseTo(1, 10);
  expect(scenarioWith({})).toEqual(BASELINE);
  expect(scenarioWith({ players: 5_000_000, days: 0 })).toMatchObject({
    players: 10_000,
    days: 1,
    name: 'custom',
  });
  expect(scenarioWith({ players: Number.NaN, start: 'tomorrow' })).toEqual(BASELINE);
});

test('seeds for neighbouring players and rounds are unrelated', () => {
  const seeds = new Set<number>();
  for (let player = 0; player < 200; player += 1) {
    for (let round = 0; round < 20; round += 1) {
      seeds.add(mixSeed(42, player, 2, round));
    }
  }
  expect(seeds.size).toBe(4000);
});

test('command-line options are read as pairs and flags', () => {
  expect(parseArgs(['--players', '50', '--combat-events', '--out', '/data'])).toEqual({
    players: '50',
    'combat-events': true,
    out: '/data',
  });
});

// ---- Live load ----

test('live load signs players in, sends their rounds as game events, and reports their runs', async () => {
  const calls: { path: string; body: Record<string, unknown>; token: string | undefined }[] = [];
  let clock = Date.parse('2026-12-04T12:00:00Z');
  const send = ((input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    calls.push({ path, body, token: headers.authorization });
    const answer = path.includes('authenticate')
      ? { token: `token-for-${String(body.id)}` }
      : path === '/events-api/events'
        ? { accepted: (body.events as unknown[]).length, duplicates: 0, rejected: [] }
        : { accepted: true };
    return Promise.resolve(new Response(JSON.stringify(answer)));
  }) as typeof fetch;

  const lines: string[] = [];
  const summary = await runLoad({
    url: 'http://ingress:3000/',
    players: 2,
    seconds: 10,
    seed: 7,
    send,
    now: () => clock,
    // Each player plays until ten seconds have gone by; a pause is four of them.
    sleep: () => {
      clock += 4000;
      return Promise.resolve();
    },
    log: (line) => lines.push(line),
  });

  expect(summary.rounds).toBeGreaterThanOrEqual(2);
  expect(summary.events.failed).toBe(0);
  expect(summary.runs).toMatchObject({ sent: summary.rounds, failed: 0, refused: 0, skipped: 0 });

  const signIns = calls.filter((call) => call.path.includes('authenticate'));
  expect(signIns.map((call) => call.body.id)).toEqual(['load-7-0001', 'load-7-0002']);
  const batch = calls.find((call) => call.path === '/events-api/events');
  const events = batch?.body.events as AnalyticsEvent[];
  expect(events.every((event) => event.source === 'game')).toBe(true);
  expect(events.map((event) => event.eventType)).toContain('session_started');
  expect(events.some((event) => event.eventType === 'enemy_defeated')).toBe(false);
  // Every event passes the collector's own check, and lies in the recent past.
  for (const event of events) {
    expect(parseAnalyticsEvent(event)).toHaveProperty('event');
    expect(Date.parse(event.occurredAt)).toBeLessThanOrEqual(clock);
  }
  const report = calls.find((call) => call.path.includes('submit_result'));
  expect(report?.token).toBe('Bearer token-for-load-7-0001');
  expect(report?.body).toMatchObject({ outcome: 'defeated', flags: {}, experiments: {} });
  expect(lines.at(-1)).toMatch(/^done: \d+ rounds, \d+ events stored/);
});

test('live load carries on when nothing answers, and counts what failed', async () => {
  let clock = 0;
  const summary = await runLoad({
    url: 'http://ingress:3000',
    players: 1,
    seconds: 5,
    seed: 1,
    send: (() => Promise.reject(new TypeError('connection refused'))) as typeof fetch,
    now: () => clock,
    sleep: () => {
      clock += 3000;
      return Promise.resolve();
    },
    log: () => undefined,
  });
  expect(summary.rounds).toBeGreaterThan(0);
  expect(summary.events.failed).toBe(summary.events.batches);
  expect(summary.events.stored).toBe(0);
  // No game server answered the sign-in, so no runs were reported.
  expect(summary.runs).toMatchObject({ sent: 0, skipped: summary.rounds });
  expect(describe(summary)).toMatch(/no game server to report runs to/);
});

// ---- Seeded players for the game server ----

/** A stand-in for the sandbox that records every request and accepts them all. */
function recordingSandbox() {
  const calls: string[] = [];
  const send = ((input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    // Events carry the time of seeding; everything sent to the game server must not.
    calls.push(path === '/events-api/events' ? path : `${path} ${JSON.stringify(body)}`);
    const answer = path.includes('authenticate')
      ? { token: `token-${String(body.id)}` }
      : path.includes('submit_result')
        ? { accepted: true }
        : { ok: true };
    return Promise.resolve(new Response(JSON.stringify(answer)));
  }) as typeof fetch;
  return { calls, send };
}

test('seeding sends the game server exactly the same requests every time', async () => {
  const first = recordingSandbox();
  const second = recordingSandbox();
  const options = { url: 'http://ingress:3000', players: 12, seed: 42, log: () => undefined };
  const summary = await seedPlayers({ ...options, send: first.send, now: () => 1_000_000 });
  await seedPlayers({ ...options, send: second.send, now: () => 9_000_000_000 });
  expect(second.calls).toEqual(first.calls);

  // 12 players: runs of 2, 3, 1 in turn; every second claims the daily reward;
  // two in three join the event; every fourth and every fifth buy something.
  expect(summary).toEqual({
    players: 12,
    runs: 24,
    dailyRewards: 6,
    eventJoins: 8,
    purchases: 5,
    failed: 0,
  });
  expect(first.calls[0]).toBe(
    '/api/nakama/v2/account/authenticate/device {"id":"seed-player-0001"}',
  );
  expect(first.calls.some((call) => call.includes('"item":"permanent:vitality"'))).toBe(true);
  expect(first.calls.join('\n')).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
});

test('a different seed gives different rounds, and an unreachable sandbox is reported, not thrown', async () => {
  const a = recordingSandbox();
  const b = recordingSandbox();
  const options = { url: 'http://ingress:3000', players: 3, log: () => undefined };
  await seedPlayers({ ...options, seed: 1, send: a.send });
  await seedPlayers({ ...options, seed: 2, send: b.send });
  expect(b.calls).not.toEqual(a.calls);
  const down = await seedPlayers({
    ...options,
    seed: 1,
    send: (() => Promise.reject(new TypeError('connection refused'))) as typeof fetch,
  });
  expect(down).toMatchObject({ players: 0, runs: 0, failed: 3 });
});
