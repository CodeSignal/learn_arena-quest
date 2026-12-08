import { expect, test } from 'vitest';
import {
  addressOf,
  readCapabilities,
  readShowGame,
  serviceDefinitions,
  serviceHost,
} from './capabilities.js';

const none = (): Promise<boolean> => Promise.resolve(false);
const missing = (): Promise<string | null> => Promise.resolve(null);

test('with nothing running, every service is reported unavailable', async () => {
  const capabilities = await readCapabilities(none, missing);
  expect(capabilities.services.map((service) => service.id)).toEqual([
    'nakama',
    'growthbook',
    'grafana',
    'events',
  ]);
  expect(capabilities.services.every((service) => !service.available)).toBe(true);
  expect(capabilities.growthbook).toBeNull();
});

test('a running service is reported with its admin screen', async () => {
  const capabilities = await readCapabilities(
    (url) => Promise.resolve(url.includes('nakama')),
    missing,
  );
  const nakama = capabilities.services.find((service) => service.id === 'nakama');
  expect(nakama).toMatchObject({
    available: true,
    tool: { label: 'Nakama Console', path: '/nakama-console/', ownsRoot: true },
  });
  expect(capabilities.services.find((service) => service.id === 'grafana')?.available).toBe(false);
});

test('the GrowthBook client key is passed on only when GrowthBook is up and the key is well formed', async () => {
  const up = (url: string): Promise<boolean> => Promise.resolve(url.includes('growthbook'));
  const key = (): Promise<string | null> => Promise.resolve('sdk-abc123');
  expect((await readCapabilities(up, key)).growthbook).toEqual({ clientKey: 'sdk-abc123' });
  expect((await readCapabilities(none, key)).growthbook).toBeNull();
  const bad = (): Promise<string | null> => Promise.resolve('<script>');
  expect((await readCapabilities(up, bad)).growthbook).toBeNull();
  expect((await readCapabilities(up, missing)).growthbook).toBeNull();
});

test('each service is looked for by its own name, or on one shared host by its port', () => {
  expect(serviceHost({}, 'NAKAMA_HOST', 'nakama')).toBe('nakama');
  expect(serviceHost({ SINGLE_HOST: '127.0.0.1' }, 'NAKAMA_HOST', 'nakama')).toBe('127.0.0.1');
  expect(
    serviceHost({ SINGLE_HOST: '127.0.0.1', NAKAMA_HOST: 'elsewhere' }, 'NAKAMA_HOST', 'nakama'),
  ).toBe('elsewhere');
  const probes = (env: Record<string, string>): string[] =>
    serviceDefinitions(env).map((service) => service.probeUrl);
  expect(probes({})).toEqual([
    'http://nakama:7350/healthcheck',
    'http://growthbook:3210/auth/hasorgs',
    'http://grafana:3001/api/health',
    'http://event-collector:8090/health',
  ]);
  // On one host no two services may share a port.
  const shared = probes({ SINGLE_HOST: '127.0.0.1' });
  expect(shared.every((url) => url.startsWith('http://127.0.0.1:'))).toBe(true);
  expect(new Set(shared.map((url) => new URL(url).port)).size).toBe(shared.length);
});

test('an address needs no lookup, and a name nothing has is simply absent', async () => {
  expect(await addressOf('127.0.0.1')).toBe('127.0.0.1');
  expect(await addressOf('localhost')).toBe('localhost');
  // ".invalid" is reserved: no name server has it.
  expect(await addressOf('no-such-service.invalid')).toBeNull();
});

test('the game is shown unless SHOW_GAME is false, and the page is told which', async () => {
  expect(readShowGame({})).toBe(true);
  expect(readShowGame({ SHOW_GAME: 'true' })).toBe(true);
  expect(readShowGame({ SHOW_GAME: '' })).toBe(true);
  expect(readShowGame({ SHOW_GAME: 'false' })).toBe(false);
  expect((await readCapabilities(none, missing)).showGame).toBe(true);
  expect((await readCapabilities(none, missing, undefined, false)).showGame).toBe(false);
});
