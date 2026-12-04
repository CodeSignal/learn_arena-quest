import type {
  AnalyticsEvent,
  AnalyticsPort,
  BackendPort,
  EconomyPort,
  FlagsPort,
  LiveEventsPort,
  RunReport,
} from '@arena-quest/contracts';
import { expect, test } from 'vitest';

export const TEST_UTILS_VERSION = 5 as const;

export const SAMPLE_RUN: RunReport = {
  runId: 'run-0123456789',
  displayName: 'Hunter',
  score: 1200,
  kills: 30,
  coins: 150,
  durationSeconds: 60,
  outcome: 'defeated',
  configVersion: '3.0.0',
  seed: 1,
  flags: {},
  experiments: {},
};

/**
 * The promises every backend adapter must keep, whatever is behind it and
 * whether or not that thing is reachable. Call this from the adapter's own
 * test file, once per situation worth checking.
 */
export function backendContract(name: string, make: () => BackendPort): void {
  test(`${name}: no call ever rejects`, async () => {
    const backend = make();
    await expect(backend.connect('device-0123456789')).resolves.toBeTypeOf('boolean');
    await expect(backend.loadProfile()).resolves.not.toBeUndefined();
    await expect(backend.saveProfile({ coins: 1 })).resolves.toBeTypeOf('boolean');
    await expect(backend.submitRun(SAMPLE_RUN)).resolves.toHaveProperty('saved');
    await expect(backend.topScores(5)).resolves.toBeInstanceOf(Array);
  });

  test(`${name}: an unsaved run always says why`, async () => {
    const backend = make();
    await backend.connect('device-0123456789');
    const outcome = await backend.submitRun(SAMPLE_RUN);
    if (!outcome.saved) {
      expect(outcome.reason).toBeTypeOf('string');
      expect(outcome.reason).not.toBe('');
    }
  });

  test(`${name}: state is one of the three statuses with a sentence for the player`, async () => {
    const backend = make();
    await backend.connect('device-0123456789');
    const state = backend.state();
    expect(['ok', 'degraded', 'unavailable']).toContain(state.status);
    expect(state.detail.length).toBeGreaterThan(0);
    // "ok" may only be claimed by a backend that really is signed in.
    if (state.status === 'ok') {
      expect(backend.playerId()).toBeTypeOf('string');
    }
  });
}

/** The promises every economy adapter must keep. */
export function economyContract(
  name: string,
  make: () => Promise<EconomyPort> | EconomyPort,
): void {
  test(`${name}: no call ever rejects`, async () => {
    const economy = await make();
    await expect(economy.account()).resolves.not.toBeUndefined();
    await expect(
      economy.spend({ purchaseId: 'purchase-0001', amount: 10, item: 'weapon:dart' }),
    ).resolves.toHaveProperty('status');
    await expect(economy.claimDailyReward()).resolves.not.toBeUndefined();
  });

  test(`${name}: a spend is never reported as done unless coins were taken`, async () => {
    const economy = await make();
    const outcome = await economy.spend({
      purchaseId: 'purchase-0002',
      amount: 10,
      item: 'weapon:dart',
    });
    expect(['ok', 'refused', 'failed', 'unavailable']).toContain(outcome.status);
    if (outcome.status === 'ok') {
      expect(outcome.balance).toBeTypeOf('number');
      expect(economy.state().status).toBe('ok');
    }
    if (outcome.status === 'refused' || outcome.status === 'failed') {
      expect(outcome.reason.length).toBeGreaterThan(0);
    }
    // Only an economy that is not there may answer "unavailable".
    if (outcome.status === 'unavailable') {
      expect(economy.state().status).toBe('unavailable');
    }
  });
}

/** The promises every live-events adapter must keep. */
export function eventsContract(
  name: string,
  make: () => Promise<LiveEventsPort> | LiveEventsPort,
): void {
  test(`${name}: no call ever rejects, and a refused join says why`, async () => {
    const events = await make();
    const listed = await events.list();
    if (listed !== null) {
      expect(Number.isNaN(Date.parse(listed.now))).toBe(false);
      expect(listed.events).toBeInstanceOf(Array);
    }
    const joined = await events.join('no-such-event');
    if (!joined.joined) {
      expect(joined.reason).toBeTypeOf('string');
      expect(joined.reason).not.toBe('');
    }
    expect(['ok', 'degraded', 'unavailable']).toContain(events.state().status);
  });
}

/** The promises every flags adapter must keep. */
export function flagsContract(name: string, make: () => FlagsPort): void {
  test(`${name}: loading never rejects and unknown flags return their fallback`, async () => {
    const flags = make();
    await expect(flags.load('player-1')).resolves.toBeUndefined();
    expect(flags.boolean('no.such.flag', true)).toBe(true);
    expect(flags.boolean('no.such.flag', false)).toBe(false);
    expect(flags.number('no.such.flag', 7)).toBe(7);
    expect(flags.json('no.such.flag', { a: 1 })).toEqual({ a: 1 });
  });

  test(`${name}: reads work before loading, with fallbacks`, () => {
    const flags = make();
    expect(flags.boolean('arena.double_coins', false)).toBe(false);
    expect(flags.number('arena.coin_multiplier', 1)).toBe(1);
    expect(flags.exposures()).toEqual({});
  });

  test(`${name}: state is one of the three statuses with a sentence for the player`, async () => {
    const flags = make();
    await flags.load('player-1');
    const state = flags.state();
    expect(['ok', 'degraded', 'unavailable']).toContain(state.status);
    expect(state.detail.length).toBeGreaterThan(0);
  });
}

export const SAMPLE_EVENT: AnalyticsEvent = {
  eventId: 'session-0001-evt-1',
  schemaVersion: 1,
  eventType: 'session_started',
  occurredAt: '2026-11-14T19:03:22.120Z',
  playerId: 'player-0001',
  sessionId: 'session-0001',
  source: 'game',
  properties: { seed: 42 },
};

/** The promises every analytics adapter must keep. */
export function analyticsContract(name: string, make: () => AnalyticsPort): void {
  test(`${name}: tracking never throws, whatever it is given`, () => {
    const analytics = make();
    expect(() => {
      analytics.track(SAMPLE_EVENT);
      analytics.track({ ...SAMPLE_EVENT, eventId: 'session-0001-evt-2', properties: {} });
      // A caller's mistake must not take the game down with it.
      analytics.track(null as unknown as AnalyticsEvent);
    }).not.toThrow();
  });

  test(`${name}: flushing never rejects, including for a closing page`, async () => {
    const analytics = make();
    analytics.track(SAMPLE_EVENT);
    await expect(analytics.flush()).resolves.toBeUndefined();
    await expect(analytics.flush({ final: true })).resolves.toBeUndefined();
  });

  test(`${name}: state is one of the three statuses with a sentence for the player`, async () => {
    const analytics = make();
    analytics.track(SAMPLE_EVENT);
    await analytics.flush();
    const state = analytics.state();
    expect(['ok', 'degraded', 'unavailable']).toContain(state.status);
    expect(state.detail.length).toBeGreaterThan(0);
  });
}
