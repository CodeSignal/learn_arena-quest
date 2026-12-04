import { expect, test } from 'vitest';
import { DEFAULT_CONFIG, TEST_CONFIG } from '@arena-quest/game-core';
import { configFromLocation } from './read-config.js';

test('test=1 selects the short test round', () => {
  const config = configFromLocation('?test=1&seed=9');
  expect(config.roundDurationSeconds).toBe(TEST_CONFIG.roundDurationSeconds);
  expect(config.seed).toBe(9);
});

test('a duration in the URL sets a spawn window and a negative one clamps to endless', () => {
  expect(configFromLocation('?duration=45').roundDurationSeconds).toBe(45);
  const config = configFromLocation('?duration=-5');
  expect(config.roundDurationSeconds).toBe(0);
});

test('absent query params keep the default 180s round and seed', () => {
  const config = configFromLocation('');
  expect(config.roundDurationSeconds).toBe(DEFAULT_CONFIG.roundDurationSeconds);
  expect(config.seed).toBe(DEFAULT_CONFIG.seed);
});
