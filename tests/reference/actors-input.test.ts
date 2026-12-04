import { expect, test } from 'vitest';
import { DEFAULT_CONFIG, createWorld, step } from '@arena-quest/game-core';

const idle = { moveX: 0, moveY: 0, attack: false, pauseToggle: false };

test('player movement is clamped to the arena', () => {
  const world = createWorld(DEFAULT_CONFIG);
  step(world, 10, { ...idle, moveX: -1, moveY: -1 });
  expect(world.player.x).toBe(world.config.playerRadius);
  expect(world.player.y).toBe(world.config.playerRadius);
});

test('one second of rightward input moves at player speed and faces right', () => {
  const world = createWorld(DEFAULT_CONFIG);
  const start = world.player.x;
  step(world, 1, { ...idle, moveX: 1 });
  expect(world.player.x).toBeCloseTo(start + DEFAULT_CONFIG.playerSpeed, 5);
  expect(world.player.facingX).toBe(1);
  expect(world.player.facingY).toBe(0);
});
