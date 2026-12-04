import { flagsContract } from '@arena-quest/test-utils';
import { expect, test } from 'vitest';
import { createGrowthbookFlags } from './index.js';

/** What GrowthBook's API returns for a client key, as seeded for the game. */
const PAYLOAD = {
  status: 200,
  features: {
    'arena.double_coins': { defaultValue: true },
    'arena.config': { defaultValue: { surgeStartSeconds: 120 } },
    'arena.coin_multiplier': {
      defaultValue: 1,
      rules: [
        {
          key: 'coin-reward-test',
          hashAttribute: 'id',
          coverage: 1,
          variations: [1, 1.5],
          weights: [0.5, 0.5],
          meta: [{ key: '0' }, { key: '1' }],
        },
      ],
    },
  },
};

const serving: typeof fetch = () => Promise.resolve(new Response(JSON.stringify(PAYLOAD)));
const dead: typeof fetch = () => Promise.reject(new TypeError('network down'));
const broken: typeof fetch = () => Promise.resolve(new Response('oops', { status: 500 }));

const make = (fetchFake: typeof fetch) =>
  createGrowthbookFlags({ apiHost: '/growthbook-api', clientKey: 'sdk-test', fetch: fetchFake });

flagsContract('growthbook, reachable', () => make(serving));
// The outage tests: without GrowthBook every flag falls back to its default.
flagsContract('growthbook, network down', () => make(dead));
flagsContract('growthbook, answering 500', () => make(broken));

test('flag values come from GrowthBook once loaded', async () => {
  const flags = make(serving);
  await flags.load('player-1');
  expect(flags.boolean('arena.double_coins', false)).toBe(true);
  expect(flags.json('arena.config', {})).toEqual({ surgeStartSeconds: 120 });
  expect(flags.state()).toEqual({
    provider: 'growthbook',
    status: 'ok',
    detail: '3 flags loaded.',
  });
});

test('a flag of the wrong type falls back', async () => {
  const flags = make(serving);
  await flags.load('player-1');
  expect(flags.number('arena.double_coins', 3)).toBe(3);
  expect(flags.boolean('arena.coin_multiplier', false)).toBe(false);
});

test('the same player always lands in the same A/B group, and the exposure is recorded', async () => {
  const first = make(serving);
  await first.load('player-42');
  expect(first.exposures()).toEqual({});
  const value = first.number('arena.coin_multiplier', 1);
  expect([1, 1.5]).toContain(value);
  expect(first.exposures()).toEqual({ 'coin-reward-test': value === 1 ? '0' : '1' });

  const again = make(serving);
  await again.load('player-42');
  expect(again.number('arena.coin_multiplier', 1)).toBe(value);
});

test('players are split across both groups', async () => {
  const seen = new Set<number>();
  for (let index = 0; index < 40; index += 1) {
    const flags = make(serving);
    await flags.load(`player-${String(index)}`);
    seen.add(flags.number('arena.coin_multiplier', 1));
  }
  expect([...seen].sort()).toEqual([1, 1.5]);
});

test('the request goes only to the given address and is never cached', async () => {
  const urls: string[] = [];
  let cache: string | undefined;
  const spy: typeof fetch = (input, init) => {
    urls.push(String(input));
    cache = init?.cache;
    return Promise.resolve(new Response(JSON.stringify(PAYLOAD)));
  };
  await make(spy).load('player-1');
  expect(urls).toEqual(['/growthbook-api/api/features/sdk-test']);
  expect(cache).toBe('no-store');
});

test('when GrowthBook is down the state says so and defaults apply', async () => {
  const flags = make(dead);
  await flags.load('player-1');
  expect(flags.boolean('arena.double_coins', false)).toBe(false);
  expect(flags.state()).toMatchObject({ provider: 'growthbook', status: 'degraded' });
  expect(flags.state().detail).toMatch(/cannot be reached/);
});
