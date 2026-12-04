import type { AnalyticsEvent } from '@arena-quest/contracts';
import { SAMPLE_EVENT, analyticsContract } from '@arena-quest/test-utils';
import { expect, test } from 'vitest';
import { createCollectorAnalytics } from './index.js';

function event(n: number): AnalyticsEvent {
  return { ...SAMPLE_EVENT, eventId: `session-0001-evt-${String(n)}` };
}

/** A collector that records what it was sent and can be switched off. */
function fakeCollector() {
  const collector = {
    mode: 'up' as 'up' | 'down' | 'broken' | 'refusing',
    requests: [] as { ids: string[]; keepalive: boolean }[],
    stored: new Set<string>(),
    fetch: ((_url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse(String(init?.body)) as { events: AnalyticsEvent[] };
      collector.requests.push({
        ids: body.events.map((item) => item.eventId),
        keepalive: init?.keepalive === true,
      });
      if (collector.mode === 'down') {
        return Promise.reject(new TypeError('Failed to fetch'));
      }
      if (collector.mode === 'broken') {
        return Promise.resolve(new Response('{"error":"try again"}', { status: 503 }));
      }
      if (collector.mode === 'refusing') {
        return Promise.resolve(new Response('{"error":"bad batch"}', { status: 400 }));
      }
      for (const item of body.events) {
        collector.stored.add(item.eventId);
      }
      return Promise.resolve(
        Response.json({ accepted: body.events.length, duplicates: 0, rejected: [] }),
      );
    }) as typeof fetch,
  };
  return collector;
}

/** Timers the test fires by hand. */
function manualTimers() {
  const pending: { run: () => void; delayMs: number }[] = [];
  return {
    pending,
    schedule: (run: () => void, delayMs: number) => {
      pending.push({ run, delayMs });
    },
    fire(): void {
      pending.shift()?.run();
    },
  };
}

function make(
  collector: ReturnType<typeof fakeCollector>,
  timers = manualTimers(),
  extra: { batchSize?: number; maxQueue?: number } = {},
) {
  return createCollectorAnalytics({
    url: '/events-api/events',
    fetch: collector.fetch,
    flushIntervalMs: 1000,
    schedule: timers.schedule,
    ...extra,
  });
}

analyticsContract('collector, reachable', () => make(fakeCollector()));
analyticsContract('collector, network down', () => {
  const collector = fakeCollector();
  collector.mode = 'down';
  return make(collector);
});
analyticsContract('collector, answering 503', () => {
  const collector = fakeCollector();
  collector.mode = 'broken';
  return make(collector);
});

test('tracking sends nothing by itself; a timer sends the batch', async () => {
  const collector = fakeCollector();
  const timers = manualTimers();
  const analytics = make(collector, timers);
  analytics.track(event(1));
  analytics.track(event(2));
  expect(collector.requests).toHaveLength(0);
  expect(timers.pending).toHaveLength(1);

  timers.fire();
  await analytics.flush();
  expect(collector.requests).toEqual([
    { ids: ['session-0001-evt-1', 'session-0001-evt-2'], keepalive: false },
  ]);
  expect(analytics.state()).toMatchObject({ provider: 'event-collector', status: 'ok' });
  expect(analytics.state().detail).toContain('2 sent');
});

test('a long queue is sent in batches, in order', async () => {
  const collector = fakeCollector();
  const analytics = make(collector, manualTimers(), { batchSize: 3 });
  for (let n = 1; n <= 8; n += 1) {
    analytics.track(event(n));
  }
  await analytics.flush();
  expect(collector.requests.map((request) => request.ids.length)).toEqual([3, 3, 2]);
  expect([...collector.stored]).toHaveLength(8);
});

test('during an outage events wait, the state says so, and they arrive once it is over', async () => {
  const collector = fakeCollector();
  const timers = manualTimers();
  const analytics = make(collector, timers);
  collector.mode = 'down';
  analytics.track(event(1));
  analytics.track(event(2));
  await analytics.flush();
  expect(analytics.state().status).toBe('degraded');
  expect(analytics.state().detail).toContain('2 events are waiting');
  expect(collector.stored.size).toBe(0);

  // A 503 is an outage too.
  collector.mode = 'broken';
  await analytics.flush();
  expect(analytics.state().status).toBe('degraded');

  collector.mode = 'up';
  analytics.track(event(3));
  await analytics.flush();
  expect([...collector.stored]).toEqual([
    'session-0001-evt-1',
    'session-0001-evt-2',
    'session-0001-evt-3',
  ]);
  expect(analytics.state().status).toBe('ok');
});

test('retries wait longer each time, up to a limit', async () => {
  const collector = fakeCollector();
  const timers = manualTimers();
  const analytics = createCollectorAnalytics({
    url: '/events-api/events',
    fetch: collector.fetch,
    flushIntervalMs: 1000,
    maxBackoffMs: 5000,
    schedule: timers.schedule,
  });
  collector.mode = 'down';
  analytics.track(event(1));
  const delays: number[] = [];
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const next = timers.pending.shift();
    delays.push(next?.delayMs ?? -1);
    next?.run();
    await analytics.flush();
    // The explicit flush above failed as well and re-armed the timer once.
  }
  expect(delays[0]).toBe(1000);
  expect(delays.at(-1)).toBe(5000);
  expect(delays).toEqual([...delays].sort((a, b) => a - b));
});

test('the queue is bounded: a long outage drops the oldest events and says how many', async () => {
  const collector = fakeCollector();
  collector.mode = 'down';
  const analytics = make(collector, manualTimers(), { batchSize: 5, maxQueue: 10 });
  for (let n = 1; n <= 25; n += 1) {
    analytics.track(event(n));
  }
  await analytics.flush();
  expect(analytics.state().detail).toContain('10 events are waiting');
  expect(analytics.state().detail).toContain('15 were dropped');

  collector.mode = 'up';
  await analytics.flush();
  // The newest ten survived.
  expect([...collector.stored]).toEqual(
    Array.from({ length: 10 }, (_, index) => `session-0001-evt-${String(index + 16)}`),
  );
});

test('a batch the collector refuses outright is not sent again', async () => {
  const collector = fakeCollector();
  collector.mode = 'refusing';
  const analytics = make(collector);
  analytics.track(event(1));
  await analytics.flush();
  await analytics.flush();
  expect(collector.requests).toHaveLength(1);
  expect(analytics.state()).toMatchObject({ status: 'ok' });
  expect(analytics.state().detail).toContain('1 were refused');
});

test('a closing page sends what is left with keepalive and does not retry', async () => {
  const collector = fakeCollector();
  const timers = manualTimers();
  const analytics = make(collector, timers, { batchSize: 2 });
  for (let n = 1; n <= 3; n += 1) {
    analytics.track(event(n));
  }
  await analytics.flush({ final: true });
  expect(collector.requests).toEqual([
    { ids: ['session-0001-evt-1', 'session-0001-evt-2'], keepalive: true },
    { ids: ['session-0001-evt-3'], keepalive: true },
  ]);

  collector.mode = 'down';
  analytics.track(event(4));
  const armed = timers.pending.length;
  await analytics.flush({ final: true });
  expect(timers.pending).toHaveLength(armed);
});

test('tracking returns at once even when the collector never answers', () => {
  const never = (() => new Promise<Response>(() => undefined)) as typeof fetch;
  const analytics = createCollectorAnalytics({ url: '/events-api/events', fetch: never });
  const started = performance.now();
  for (let n = 0; n < 5000; n += 1) {
    analytics.track(event(n));
  }
  void analytics.flush();
  expect(performance.now() - started).toBeLessThan(200);
});
