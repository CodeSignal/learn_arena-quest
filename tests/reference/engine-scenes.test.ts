import { expect, test } from 'vitest';
import { TITLE } from '../../apps/game/src/title.js';
import { DEFAULT_CONFIG, TEST_CONFIG, createWorld } from '@arena-quest/game-core';

test('title is Arena Quest', () => {
  expect(TITLE).toBe('Arena Quest');
});

test('logical viewport is 960 by 540 and the tilemap world is larger', () => {
  expect(DEFAULT_CONFIG.arenaWidth).toBe(1920);
  expect(DEFAULT_CONFIG.arenaHeight).toBe(1152);
});

test('test config has a 12 second spawn window', () => {
  expect(TEST_CONFIG.roundDurationSeconds).toBe(12);
});

test('player starts at arena center', () => {
  const world = createWorld(DEFAULT_CONFIG);
  expect(world.player.x).toBe(DEFAULT_CONFIG.arenaWidth / 2);
  expect(world.player.y).toBe(DEFAULT_CONFIG.arenaHeight / 2);
});
