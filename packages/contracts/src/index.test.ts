import { expect, test } from 'vitest';
import {
  ANALYTICS_EVENT_TYPES,
  CONTRACTS_VERSION,
  EVENT_LIMITS,
  createDisabledAnalytics,
  createDisabledBackend,
  createDisabledEconomy,
  createDisabledEvents,
  createDisabledFlags,
  parseAnalyticsEvent,
} from './index.js';

test('contracts exports a version', () => {
  expect(CONTRACTS_VERSION).toBe(5);
});

test('a disabled backend saves nothing and never claims success', async () => {
  const backend = createDisabledBackend();
  expect(await backend.connect('device-1234567890')).toBe(false);
  expect(await backend.saveProfile({ coins: 5 })).toBe(false);
  expect(await backend.loadProfile()).toBeNull();
  expect(await backend.topScores(10)).toEqual([]);
  const outcome = await backend.submitRun({
    runId: 'run-12345678',
    displayName: 'Hunter',
    score: 10,
    kills: 1,
    coins: 1,
    durationSeconds: 5,
    outcome: 'defeated',
    configVersion: '3.0.0',
    seed: 1,
    flags: {},
    experiments: {},
  });
  expect(outcome.saved).toBe(false);
  expect(outcome.reason).toMatch(/No backend/);
  expect(backend.state()).toMatchObject({ provider: 'none', status: 'unavailable' });
});

test('disabled flags return every fallback and report no experiments', async () => {
  const flags = createDisabledFlags();
  await flags.load('player-1');
  expect(flags.boolean('arena.double_coins', false)).toBe(false);
  expect(flags.number('arena.coin_multiplier', 1)).toBe(1);
  expect(flags.json('arena.config', {})).toEqual({});
  expect(flags.exposures()).toEqual({});
  expect(flags.state().status).toBe('unavailable');
});

test('a disabled economy never reports a spend as done', async () => {
  const economy = createDisabledEconomy();
  expect(await economy.account()).toBeNull();
  expect(
    await economy.spend({ purchaseId: 'purchase-0001', amount: 50, item: 'weapon:dart' }),
  ).toEqual({ status: 'unavailable' });
  expect(await economy.claimDailyReward()).toBeNull();
  expect(economy.state()).toMatchObject({ provider: 'none', status: 'unavailable' });
});

test('disabled events list nothing and refuse a join with the reason', async () => {
  const events = createDisabledEvents();
  expect(await events.list()).toBeNull();
  const joined = await events.join('sprint');
  expect(joined.joined).toBe(false);
  expect(joined.reason).toMatch(/No live events/);
  expect(events.state().status).toBe('unavailable');
});

const EVENT = {
  eventId: 'session-0001-evt-1',
  schemaVersion: 1,
  eventType: 'enemy_defeated',
  occurredAt: '2026-11-14T19:03:22.120Z',
  playerId: 'player-0001',
  sessionId: 'session-0001',
  source: 'game',
  properties: { enemyType: 'grunt', combo: 3, elite: false },
};

function reasonFor(change: Record<string, unknown>): string {
  const result = parseAnalyticsEvent({ ...EVENT, ...change });
  return 'reason' in result ? result.reason : '';
}

test('disabled analytics sends nothing and says it is unavailable', async () => {
  const analytics = createDisabledAnalytics();
  analytics.track(EVENT as never);
  await analytics.flush();
  expect(analytics.state()).toMatchObject({ provider: 'none', status: 'unavailable' });
});

test('a well-formed event is accepted as it is', () => {
  expect(parseAnalyticsEvent(EVENT)).toEqual({ event: EVENT });
});

test('an event without a session or properties is accepted', () => {
  const bare = {
    eventId: EVENT.eventId,
    schemaVersion: 1,
    eventType: EVENT.eventType,
    occurredAt: EVENT.occurredAt,
    playerId: EVENT.playerId,
    source: EVENT.source,
  };
  expect(parseAnalyticsEvent(bare)).toEqual({ event: { ...bare, properties: {} } });
});

test('every event type the game sends is accepted, and no other', () => {
  for (const eventType of ANALYTICS_EVENT_TYPES) {
    expect(parseAnalyticsEvent({ ...EVENT, eventType })).toHaveProperty('event');
  }
  expect(reasonFor({ eventType: 'page_view' })).toMatch(/eventType/);
});

test('malformed events are refused with the reason', () => {
  expect(parseAnalyticsEvent(null)).toHaveProperty('reason');
  expect(parseAnalyticsEvent([EVENT])).toHaveProperty('reason');
  expect(reasonFor({ eventId: 'short' })).toMatch(/eventId/);
  expect(reasonFor({ eventId: 'has spaces in it' })).toMatch(/eventId/);
  expect(reasonFor({ schemaVersion: 2 })).toMatch(/schemaVersion/);
  expect(reasonFor({ playerId: 'someone@example.com' })).toMatch(/playerId/);
  expect(reasonFor({ sessionId: 7 })).toMatch(/sessionId/);
  expect(reasonFor({ source: 'browser' })).toMatch(/source/);
});

test('only UTC ISO 8601 times that are real dates are accepted', () => {
  expect(reasonFor({ occurredAt: '2026-11-14 19:03:22' })).toMatch(/occurredAt/);
  expect(reasonFor({ occurredAt: '2026-11-14T19:03:22+01:00' })).toMatch(/occurredAt/);
  expect(reasonFor({ occurredAt: '2026-02-31T10:00:00Z' })).toMatch(/real date/);
  expect(reasonFor({ occurredAt: 1763146000 })).toMatch(/occurredAt/);
  // Seconds without a fraction are fine, and are stored with one.
  expect(parseAnalyticsEvent({ ...EVENT, occurredAt: '2026-11-14T19:03:22Z' })).toMatchObject({
    event: { occurredAt: '2026-11-14T19:03:22.000Z' },
  });
});

test('properties must be flat, bounded, and plainly typed', () => {
  expect(reasonFor({ properties: ['a'] })).toMatch(/object/);
  expect(reasonFor({ properties: { nested: { a: 1 } } })).toMatch(/nested/);
  expect(reasonFor({ properties: { score: Number.NaN } })).toMatch(/score/);
  expect(reasonFor({ properties: { 'bad key': 1 } })).toMatch(/not allowed/);
  const many = Object.fromEntries(
    Array.from({ length: EVENT_LIMITS.properties + 1 }, (_, index) => [`k${String(index)}`, index]),
  );
  expect(reasonFor({ properties: many })).toMatch(/at most/);
});

test('text properties are stripped of markup and control characters, and cut to length', () => {
  const result = parseAnalyticsEvent({
    ...EVENT,
    properties: { note: '<img src=x onerror=alert(1)>\u0000ok', long: 'x'.repeat(500) },
  });
  expect(result).toMatchObject({
    event: { properties: { note: 'img src=x onerror=alert(1)ok' } },
  });
  if ('event' in result) {
    expect(String(result.event.properties.long)).toHaveLength(EVENT_LIMITS.textLength);
  }
});
