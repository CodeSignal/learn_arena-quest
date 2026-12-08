import { expect, test } from 'vitest';
import {
  collectorFaults,
  collectorReset,
  gameServer,
  parseAssignments,
  parseDuration,
  readLabSettings,
  splitFaults,
  type Send,
} from './lab.js';
import { startScheduler, tick } from './scheduler.js';

test('lengths of time are read in seconds, minutes, hours, days, and weeks', () => {
  expect(parseDuration('90s')).toBe(90);
  expect(parseDuration('15m')).toBe(900);
  expect(parseDuration('6h')).toBe(21_600);
  expect(parseDuration('1d')).toBe(86_400);
  expect(parseDuration('2w')).toBe(1_209_600);
  expect(parseDuration('1.5h')).toBe(5400);
  expect(parseDuration('45')).toBe(45);
  for (const bad of ['', '0', '-5m', '5 minutes', 'tomorrow', '1y']) {
    expect(parseDuration(bad), bad).toBeUndefined();
  }
});

test('fault settings are name=value pairs, split by the service they belong to', () => {
  expect(parseAssignments(['game_rpc_delay_ms=800', 'collector_error_rate=0.5'])).toEqual({
    game_rpc_delay_ms: 800,
    collector_error_rate: 0.5,
  });
  expect(parseAssignments(['game_rpc_delay_ms'])).toBeUndefined();
  expect(parseAssignments(['x=-1'])).toBeUndefined();
  expect(parseAssignments(['x=1; rm -rf /'])).toBeUndefined();
  expect(splitFaults({ game_rpc_delay_ms: 800, collector_error_rate: 0.5, made_up: 1 })).toEqual({
    game: { rpc_delay_ms: 800 },
    collector: { error_rate: 0.5 },
    unknown: ['made_up'],
  });
});

const settings = readLabSettings({ NAKAMA_RUNTIME_HTTP_KEY: 'test only/key' });

test('the game server is called with its server key, on the sandbox network', async () => {
  const urls: string[] = [];
  const send: Send = (url, init) => {
    urls.push(url);
    expect(JSON.parse(String(init.body))).toEqual({ advanceSeconds: 60 });
    return Promise.resolve(new Response(JSON.stringify({ ok: true, offsetSeconds: 60 })));
  };
  const answer = await gameServer(settings, 'admin_clock', { advanceSeconds: 60 }, send);
  expect(answer).toEqual({ reached: true, body: { ok: true, offsetSeconds: 60 } });
  expect(urls).toEqual(['http://nakama:7350/v2/rpc/admin_clock?unwrap&http_key=test%20only%2Fkey']);
  // Where everything shares one host, the same service is found by its port.
  expect(readLabSettings({ SINGLE_HOST: '127.0.0.1' })).toMatchObject({
    nakama: 'http://127.0.0.1:7350',
    collector: 'http://127.0.0.1:9101',
    page: 'http://127.0.0.1:9102',
  });
});

test('a service that is not running is reported as not reached, not as an error', async () => {
  const down: Send = () => Promise.reject(new TypeError('getaddrinfo ENOTFOUND'));
  expect(await gameServer(settings, 'admin_clock', {}, down)).toEqual({ reached: false, body: {} });
  expect(await collectorFaults(settings, {}, down)).toEqual({ reached: false, body: {} });
  const broken: Send = () => Promise.resolve(new Response('oops', { status: 502 }));
  expect(await collectorFaults(settings, {}, broken)).toEqual({
    reached: true,
    body: { ok: false, reason: 'http 502' },
  });
});

test('the scheduler tick reports what the game server closed, and a missing server quietly', async () => {
  const send: Send = (url) => {
    expect(new URL(url).pathname).toBe('/v2/rpc/admin_tick');
    return Promise.resolve(new Response(JSON.stringify({ ok: true, closedEvents: ['sprint'] })));
  };
  expect(await tick(settings, send)).toEqual({ reached: true, closedEvents: ['sprint'] });
  const down: Send = () => Promise.reject(new TypeError('getaddrinfo ENOTFOUND'));
  expect(await tick(settings, down)).toEqual({ reached: false, closedEvents: [] });
});

test('the scheduler does not start without a key or with an interval of zero', () => {
  const never: Send = () => Promise.reject(new Error('must not be called'));
  startScheduler(readLabSettings({}), 15, () => undefined, never)();
  startScheduler(settings, 0, () => undefined, never)();
});

test('a reset is asked of the collector on its admin listener', async () => {
  const urls: string[] = [];
  const send: Send = (url) => {
    urls.push(url);
    return Promise.resolve(new Response(JSON.stringify({ ok: true, eventsRemoved: 3 })));
  };
  expect((await collectorReset(settings, send)).body).toEqual({ ok: true, eventsRemoved: 3 });
  expect(urls).toEqual(['http://event-collector:9101/reset']);
});
