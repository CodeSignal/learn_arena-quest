import { ANALYTICS_EVENT_TYPES } from '@arena-quest/contracts';
import { CONFIG_VERSION, GAMEPLAY_EVENT_TYPES } from '@arena-quest/game-core';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, test, vi } from 'vitest';
import { generateEvents } from '../../apps/simulator/src/generate.js';
import { GENERATOR_VERSION, type Manifest } from '../../apps/simulator/src/manifest.js';
import { BASELINE } from '../../apps/simulator/src/scenario.js';

// These tests play real rounds. They take seconds, more on a slow machine.
vi.setConfig({ testTimeout: 120_000 });

// The baseline dataset is stored ready-made, because generating it takes
// minutes. These checks keep the stored files honest without regenerating
// all of it.

const directory = new URL('../../infrastructure/datasets/baseline/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', directory), 'utf8')) as Manifest;
const stored = gunzipSync(readFileSync(new URL('events.ndjson.gz', directory))).toString('utf8');

const REBUILD =
  'Rebuild it: pnpm --filter @arena-quest/simulator build && node apps/simulator/dist/cli.js generate --out infrastructure/datasets/baseline';

test('the analytics contract accepts exactly the event types the game rules define', () => {
  expect([...ANALYTICS_EVENT_TYPES]).toEqual([...GAMEPLAY_EVENT_TYPES]);
});

test('the stored events are the ones the manifest describes', () => {
  expect(`sha256:${createHash('sha256').update(stored).digest('hex')}`).toBe(manifest.checksum);
  expect(stored.split('\n').filter((line) => line !== '')).toHaveLength(manifest.totals.events);
});

test('the manifest was made by this generator, these rules, and the baseline scenario', () => {
  expect(manifest.generator, REBUILD).toEqual({
    version: GENERATOR_VERSION,
    gameConfigVersion: CONFIG_VERSION,
  });
  expect(manifest.scenario, REBUILD).toEqual({
    name: BASELINE.name,
    seed: BASELINE.seed,
    players: BASELINE.players,
    days: BASELINE.days,
    start: BASELINE.start,
    combatEvents: BASELINE.combatEvents,
    experiment: BASELINE.experiment,
  });
});

test('generating the first players again gives the stored events exactly', () => {
  // Players are generated one after another and none depends on a later one,
  // so the first few are a true sample of the whole file. If this fails, the
  // game rules or the generator changed and the stored dataset is stale.
  const fresh = [...generateEvents({ ...BASELINE, players: 12 })]
    .map((event) => `${JSON.stringify(event)}\n`)
    .join('');
  expect(fresh.length).toBeGreaterThan(10_000);
  expect(stored.startsWith(fresh), `The stored baseline is out of date. ${REBUILD}`).toBe(true);
});

test('the manifest lists every day of the period and adds up', () => {
  expect(manifest.daily).toHaveLength(BASELINE.days);
  expect(manifest.daily.reduce((sum, day) => sum + day.newPlayers, 0)).toBe(
    manifest.totals.players,
  );
  expect(manifest.daily.reduce((sum, day) => sum + day.sessions, 0)).toBe(manifest.totals.sessions);
  expect(manifest.sessions.finished + manifest.sessions.abandoned).toBe(manifest.totals.sessions);
  const groups = Object.values(manifest.experiment?.variants ?? {});
  expect(groups.reduce((sum, group) => sum + group.players, 0)).toBe(manifest.totals.players);
});
