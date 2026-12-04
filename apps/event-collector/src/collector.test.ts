import type { AnalyticsEvent } from '@arena-quest/contracts';
import { expect, test } from 'vitest';
import { handleAdmin } from './admin.js';
import { createFaults } from './faults.js';
import { handle, type Dependencies, type IngestResult } from './handler.js';
import { CLOCK_LIMITS, checkBatch } from './ingest.js';
import { createMetrics } from './metrics.js';
import { readSettings } from './postgres-store.js';
import { createRateLimiter } from './rate-limit.js';
import { MIGRATIONS } from './schema.js';
import type { EventStore } from './store.js';

const NOW = new Date('2026-11-14T19:05:00.000Z');

function event(id: string, change: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    eventId: `session-0001-${id}`,
    schemaVersion: 1,
    eventType: 'enemy_defeated',
    occurredAt: '2026-11-14T19:03:22.120Z',
    playerId: 'player-0001',
    sessionId: 'session-0001',
    source: 'game',
    properties: { enemyType: 'grunt' },
    ...change,
  };
}

/** A store that keeps events in memory and counts what it was asked to do. */
function memoryStore(): EventStore & { rows: Map<string, AnalyticsEvent>; failing: boolean } {
  const rows = new Map<string, AnalyticsEvent>();
  const store = {
    rows,
    failing: false,
    insert(events: readonly AnalyticsEvent[]): Promise<string[]> {
      if (store.failing) {
        return Promise.reject(new Error('connection refused'));
      }
      const added: string[] = [];
      for (const item of events) {
        if (!rows.has(item.eventId)) {
          rows.set(item.eventId, item);
          added.push(item.eventType);
        }
      }
      return Promise.resolve(added);
    },
    clearPlayed: () => {
      let removed = 0;
      for (const [id, item] of rows) {
        if (item.source !== 'simulator') {
          rows.delete(id);
          removed += 1;
        }
      }
      return Promise.resolve(removed);
    },
    summary: () =>
      store.failing
        ? Promise.reject(new Error('connection refused'))
        : Promise.resolve({
            events: rows.size,
            players: 1,
            sessions: 1,
            bySource: { game: rows.size },
            byType: {},
            firstEventAt: null,
            lastEventAt: null,
          }),
    ping: () => Promise.resolve(!store.failing),
  };
  return store;
}

function dependencies(store: EventStore): Dependencies & { logged: string[] } {
  const logged: string[] = [];
  return { store, allow: () => true, now: () => NOW, log: (line) => logged.push(line), logged };
}

async function post(deps: Dependencies, events: unknown): Promise<IngestResult> {
  const response = await handle({ method: 'POST', path: '/events', body: { events } }, deps);
  expect(response.status).toBe(200);
  return response.body as IngestResult;
}

test('a batch is stored and counted', async () => {
  const store = memoryStore();
  const result = await post(dependencies(store), [event('evt-1'), event('evt-2')]);
  expect(result).toEqual({ accepted: 2, duplicates: 0, rejected: [] });
  expect(store.rows.size).toBe(2);
});

test('sending the same events again stores nothing new', async () => {
  const store = memoryStore();
  const deps = dependencies(store);
  await post(deps, [event('evt-1'), event('evt-2')]);
  const again = await post(deps, [event('evt-1'), event('evt-2'), event('evt-3')]);
  expect(again).toEqual({ accepted: 1, duplicates: 2, rejected: [] });
  expect(store.rows.size).toBe(3);
});

test('a bad event is refused with its position and reason; the rest are stored', async () => {
  const store = memoryStore();
  const result = await post(dependencies(store), [
    event('evt-1'),
    event('evt-2', { eventType: 'page_view' }),
    'not an event',
    event('evt-4'),
  ]);
  expect(result.accepted).toBe(2);
  expect(result.rejected.map((item) => item.index)).toEqual([1, 2]);
  expect(result.rejected[0]?.reason).toMatch(/eventType/);
});

test('an event sent by a browser is stored as coming from the game, whatever it claims', async () => {
  const store = memoryStore();
  await post(dependencies(store), [
    event('evt-1', { source: 'server' }),
    event('evt-2', { source: undefined }),
  ]);
  expect([...store.rows.values()].map((row) => row.source)).toEqual(['game', 'game']);
});

test('times in the future or more than a day old are refused', () => {
  const future = new Date(NOW.getTime() + (CLOCK_LIMITS.futureSeconds + 5) * 1000).toISOString();
  const nearFuture = new Date(NOW.getTime() + 60_000).toISOString();
  const old = new Date(NOW.getTime() - (CLOCK_LIMITS.pastSeconds + 5) * 1000).toISOString();
  const checked = checkBatch(
    {
      events: [
        event('evt-1', { occurredAt: future }),
        event('evt-2', { occurredAt: nearFuture }),
        event('evt-3', { occurredAt: old }),
      ],
    },
    NOW,
  );
  expect(checked).toMatchObject({
    events: [{ eventId: 'session-0001-evt-2' }],
    rejected: [
      { index: 0, reason: 'occurredAt is in the future' },
      { index: 2, reason: 'occurredAt is more than a day old' },
    ],
  });
});

test('the same event id twice in one batch is stored once', () => {
  const checked = checkBatch({ events: [event('evt-1'), event('evt-1')] }, NOW);
  expect(checked).toMatchObject({ events: [{}], rejected: [{ index: 1 }] });
});

test('a body that is not a batch, or is too long, is refused outright', async () => {
  const deps = dependencies(memoryStore());
  for (const body of [undefined, 'text', { events: 'none' }, [event('evt-1')]]) {
    const response = await handle({ method: 'POST', path: '/events', body }, deps);
    expect(response.status).toBe(400);
  }
  const tooMany = Array.from({ length: 201 }, (_, index) => event(`evt-${String(index)}`));
  const response = await handle(
    { method: 'POST', path: '/events', body: { events: tooMany } },
    deps,
  );
  expect(response.status).toBe(400);
  expect(response.body).toMatchObject({ error: expect.stringMatching(/at most 200/) as string });
});

test('when the database is down, the sender is told to try again and nothing is lost quietly', async () => {
  const store = memoryStore();
  store.failing = true;
  const deps = dependencies(store);
  const response = await handle(
    { method: 'POST', path: '/events', body: { events: [event('evt-1')] } },
    deps,
  );
  expect(response.status).toBe(503);
  expect(deps.logged.join('\n')).toMatch(/insert failed: connection refused/);
  expect((await handle({ method: 'GET', path: '/health', body: undefined }, deps)).status).toBe(
    503,
  );
  expect((await handle({ method: 'GET', path: '/summary', body: undefined }, deps)).status).toBe(
    503,
  );

  // Back up: the same batch is accepted.
  store.failing = false;
  expect(await post(deps, [event('evt-1')])).toMatchObject({ accepted: 1 });
  expect((await handle({ method: 'GET', path: '/health', body: undefined }, deps)).status).toBe(
    200,
  );
});

test('the summary has totals and no player ids', async () => {
  const store = memoryStore();
  const deps = dependencies(store);
  await post(deps, [event('evt-1')]);
  const response = await handle({ method: 'GET', path: '/summary', body: undefined }, deps);
  expect(response).toMatchObject({ status: 200, body: { events: 1, bySource: { game: 1 } } });
  expect(JSON.stringify(response.body)).not.toContain('player-0001');
});

test('other paths and methods are refused', async () => {
  const deps = dependencies(memoryStore());
  expect((await handle({ method: 'GET', path: '/events', body: undefined }, deps)).status).toBe(
    405,
  );
  expect((await handle({ method: 'GET', path: '/nope', body: undefined }, deps)).status).toBe(404);
});

test('a player sending too much is refused until the next minute, others are not', async () => {
  let now = 0;
  const allow = createRateLimiter({ perMinute: 3, maxKeys: 10, now: () => now });
  const store = memoryStore();
  const deps = { ...dependencies(store), allow };
  const batch = [1, 2, 3, 4, 5].map((n) => event(`evt-${String(n)}`));
  const first = await post(deps, batch);
  expect(first.accepted).toBe(3);
  expect(first.rejected.map((item) => item.reason)).toEqual([
    'too many events from this player; send fewer',
    'too many events from this player; send fewer',
  ]);
  // Someone else is unaffected.
  expect(await post(deps, [event('other-1', { playerId: 'player-0002' })])).toMatchObject({
    accepted: 1,
  });
  // A minute later the refused events go through.
  now = 60_001;
  expect(await post(deps, batch.slice(3))).toMatchObject({ accepted: 2, rejected: [] });
});

test('the rate limiter remembers a bounded number of players', () => {
  let now = 0;
  const allow = createRateLimiter({ perMinute: 1, maxKeys: 3, now: () => now });
  for (let player = 0; player < 50; player += 1) {
    now += 1;
    expect(allow(`player-${String(player)}`)).toBe(true);
  }
  // The newest player is still remembered and still limited.
  expect(allow('player-49')).toBe(false);
});

test('settings with unsafe names or passwords are refused before any SQL is built', () => {
  // A made-up value in the shape the generated ones have. Not a real password.
  const made = 'testonly'.repeat(2);
  const good = {
    POSTGRES_HOST: 'postgres',
    POSTGRES_USER: 'arena',
    POSTGRES_PASSWORD: made,
    POSTGRES_DB: 'arena',
    ANALYTICS_DB: 'analytics',
    ANALYTICS_WRITER_USER: 'analytics_writer',
    ANALYTICS_WRITER_PASSWORD: made,
    ANALYTICS_READER_USER: 'analytics_reader',
    ANALYTICS_READER_PASSWORD: made,
  };
  expect(readSettings(good)).toMatchObject({ database: 'analytics', port: 5432 });
  expect(readSettings({ ...good, ANALYTICS_DB: 'analytics; DROP DATABASE arena' })).toHaveProperty(
    'error',
  );
  expect(readSettings({ ...good, ANALYTICS_READER_PASSWORD: "x' SUPERUSER --" })).toHaveProperty(
    'error',
  );
  expect(readSettings({ ...good, POSTGRES_PASSWORD: undefined })).toMatchObject({
    error: expect.stringMatching(/POSTGRES_PASSWORD/) as string,
  });
});

test('every migration can be run again on an existing database', () => {
  for (const statement of MIGRATIONS) {
    expect(statement).toMatch(/IF NOT EXISTS|CREATE OR REPLACE/);
  }
});

// ---- Metrics ----

test('counters and histograms come out in the text format Prometheus reads', () => {
  const metrics = createMetrics();
  const requests = metrics.counter('http_requests_total', 'Requests handled.');
  const seconds = metrics.histogram('http_request_duration_seconds', 'How long.', [0.1, 0.5, 1]);
  requests({ route: '/events', status_class: '2xx' });
  requests({ status_class: '2xx', route: '/events' }, 2);
  requests({ route: '/events', status_class: '5xx' });
  seconds({ route: '/events' }, 0.25);
  seconds({ route: '/events' }, 0.5);
  seconds({ route: '/events' }, 7);
  expect(metrics.render()).toBe(
    [
      '# HELP http_requests_total Requests handled.',
      '# TYPE http_requests_total counter',
      'http_requests_total{route="/events",status_class="2xx"} 3',
      'http_requests_total{route="/events",status_class="5xx"} 1',
      '# HELP http_request_duration_seconds How long.',
      '# TYPE http_request_duration_seconds histogram',
      'http_request_duration_seconds_bucket{route="/events",le="0.1"} 0',
      'http_request_duration_seconds_bucket{route="/events",le="0.5"} 2',
      'http_request_duration_seconds_bucket{route="/events",le="1"} 2',
      'http_request_duration_seconds_bucket{route="/events",le="+Inf"} 3',
      'http_request_duration_seconds_sum{route="/events"} 7.75',
      'http_request_duration_seconds_count{route="/events"} 3',
      '',
    ].join('\n'),
  );
});

test('a metric cannot grow without limit, and a label value cannot break the format', () => {
  const metrics = createMetrics();
  const perPlayer = metrics.counter('mistake_total', 'A label that should not have been one.');
  for (let index = 0; index < 5000; index += 1) {
    perPlayer({ player: `player-${String(index)}` });
  }
  // HELP, TYPE, and no more series than the cap.
  expect(metrics.render().trim().split('\n').length).toBe(202);
  const odd = createMetrics();
  odd.counter('odd_total', 'Odd.')({ route: 'a"b\\c\nd' });
  expect(odd.render()).toContain('odd_total{route="a_b_c_d"} 1');
});

// ---- Faults ----

function telemetry() {
  const counts = { accepted: [] as string[], duplicates: 0, rejected: 0, failed: 0, dropped: 0 };
  return {
    counts,
    telemetry: {
      accepted: (type: string) => {
        counts.accepted.push(type);
      },
      duplicates: (count: number) => {
        counts.duplicates += count;
      },
      rejected: (count: number) => {
        counts.rejected += count;
      },
      failed: (count: number) => {
        counts.failed += count;
      },
      dropped: (count: number) => {
        counts.dropped += count;
      },
    },
  };
}

test('what is stored, repeated, and refused is counted, by event type and never by player', async () => {
  const counted = telemetry();
  const deps = { ...dependencies(memoryStore()), telemetry: counted.telemetry };
  const batch = [
    event('evt-1', { eventType: 'session_started' }),
    event('evt-2'),
    event('evt-3', { eventType: 'made_up' }),
  ];
  await post(deps, batch);
  await post(deps, batch);
  expect(counted.counts).toEqual({
    accepted: ['session_started', 'enemy_defeated'],
    duplicates: 2,
    rejected: 2,
    failed: 0,
    dropped: 0,
  });
});

test('the error fault hands batches back, and the drop fault loses them while saying all is well', async () => {
  const store = memoryStore();
  const counted = telemetry();
  const faults = createFaults(() => 0.5);
  const deps = { ...dependencies(store), faults, telemetry: counted.telemetry };
  const batch = { events: [event('evt-1')] };

  expect(faults.set({ error_rate: 1 })).toBeUndefined();
  expect((await handle({ method: 'POST', path: '/events', body: batch }, deps)).status).toBe(503);
  expect(store.rows.size).toBe(0);

  faults.clear();
  faults.set({ drop_rate: 1 });
  expect(await post(deps, batch.events)).toEqual({ accepted: 1, duplicates: 0, rejected: [] });
  expect(store.rows.size).toBe(0);

  faults.clear();
  expect(await post(deps, batch.events)).toMatchObject({ accepted: 1 });
  expect(store.rows.size).toBe(1);
  expect(counted.counts).toMatchObject({ failed: 1, dropped: 1, accepted: ['enemy_defeated'] });
});

test('the delay fault makes every batch wait', async () => {
  const faults = createFaults();
  faults.set({ delay_ms: 800 });
  const waits: number[] = [];
  await post(
    {
      ...dependencies(memoryStore()),
      faults,
      sleep: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    },
    [event('evt-1')],
  );
  expect(waits).toEqual([800]);
});

test('fault settings are checked against the list, and a bad request changes nothing', () => {
  const faults = createFaults();
  expect(faults.set({ error_rate: 0.5, made_up: 1 })).toMatch(/made_up/);
  expect(faults.set({ error_rate: 2 })).toMatch(/error_rate/);
  expect(faults.set({ delay_ms: '800' })).toMatch(/delay_ms/);
  expect(faults.current()).toEqual({});
  faults.set({ error_rate: 0.5, delay_ms: 100 });
  faults.set({ delay_ms: 0 });
  expect(faults.current()).toEqual({ error_rate: 0.5 });
});

test('the admin listener serves metrics and the fault switches, and nothing else', async () => {
  const metrics = createMetrics();
  metrics.counter('up_total', 'Up.')();
  const faults = createFaults();
  const logged: string[] = [];
  const deps = { metrics, faults, log: (message: string) => logged.push(message) };
  const scraped = await handleAdmin({ method: 'GET', path: '/metrics', body: undefined }, deps);
  expect(scraped.contentType).toMatch(/^text\/plain/);
  expect(scraped.body).toContain('up_total 1');

  expect(
    (
      await handleAdmin(
        { method: 'POST', path: '/faults', body: { set: { error_rate: 0.5 } } },
        deps,
      )
    ).body,
  ).toMatchObject({ ok: true, faults: { error_rate: 0.5 } });
  expect(
    (await handleAdmin({ method: 'POST', path: '/faults', body: { set: { nope: 1 } } }, deps)).body,
  ).toMatchObject({ ok: false });
  expect(
    (await handleAdmin({ method: 'GET', path: '/faults', body: undefined }, deps)).body,
  ).toMatchObject({
    faults: { error_rate: 0.5 },
    available: { delay_ms: 5000, error_rate: 1, drop_rate: 1 },
  });
  expect(
    (await handleAdmin({ method: 'POST', path: '/faults', body: { clear: true } }, deps)).body,
  ).toMatchObject({ ok: true, faults: {} });
  expect(
    (await handleAdmin({ method: 'GET', path: '/events', body: undefined }, deps)).status,
  ).toBe(404);
  expect(logged.join('\n')).toMatch(/faults set.*all faults cleared/s);
});

test('a reset removes what was played, keeps the simulated players, and clears the faults', async () => {
  const store = memoryStore();
  await post(dependencies(store), [event('evt-1'), event('evt-2')]);
  store.rows.set('sim-1', {
    ...([...store.rows.values()][0] as AnalyticsEvent),
    source: 'simulator',
  });
  const faults = createFaults();
  faults.set({ error_rate: 1 });
  const deps = { metrics: createMetrics(), faults, log: () => undefined, store };
  const reset = await handleAdmin({ method: 'POST', path: '/reset', body: undefined }, deps);
  expect(reset.body).toEqual({ ok: true, eventsRemoved: 2 });
  expect([...store.rows.keys()]).toEqual(['sim-1']);
  expect(faults.current()).toEqual({});
  // Before the database is ready there is nothing to reset.
  const early = await handleAdmin(
    { method: 'POST', path: '/reset', body: undefined },
    { ...deps, store: undefined },
  );
  expect(early.status).toBe(503);
});

// ---- Events from the game server ----

test("events sent with the server's key are stored as the server's, and a wrong key is refused", async () => {
  const store = memoryStore();
  const deps = { ...dependencies(store), serverKey: 'test-only-key' };
  const body = { events: [event('evt-1', { eventType: 'reward_granted', source: 'game' })] };

  const trusted = await handle(
    { method: 'POST', path: '/events', body, serverKey: 'test-only-key' },
    deps,
  );
  expect(trusted.body).toMatchObject({ accepted: 1 });
  expect([...store.rows.values()][0]?.source).toBe('server');

  // A wrong key is never quietly treated as no key.
  for (const serverKey of ['wrong-key', '', 'test-only-key-and-more']) {
    const refused = await handle({ method: 'POST', path: '/events', body, serverKey }, deps);
    expect(refused.status, serverKey).toBe(403);
  }
  // A collector that was given no key accepts none.
  const keyless = await handle(
    { method: 'POST', path: '/events', body, serverKey: 'anything' },
    dependencies(memoryStore()),
  );
  expect(keyless.status).toBe(403);
});

test("without a key, an event that calls itself the server's is stored as a game's", async () => {
  const store = memoryStore();
  await post(dependencies(store), [event('evt-1', { source: 'server' })]);
  expect([...store.rows.values()][0]?.source).toBe('game');
});

test('the rewards view reads what the server reports', () => {
  const view = MIGRATIONS.find((statement) => statement.includes('VIEW rewards'));
  expect(view).toContain("event_type = 'reward_granted'");
  for (const column of ['reward_id', 'reason', 'coins', 'player_id', 'occurred_at']) {
    expect(view).toContain(column);
  }
});
