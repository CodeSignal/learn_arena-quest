import { expect, test } from 'vitest';
import { DEFAULT_CONFIG, createWorld, step } from '@arena-quest/game-core';

const idle = { moveX: 0, moveY: 0, attack: false, pauseToggle: false };

test('diagonal movement is normalized', () => {
  const world = createWorld(DEFAULT_CONFIG);
  const startX = world.player.x;
  const startY = world.player.y;
  step(world, 1, { ...idle, moveX: 1, moveY: 1 });
  const distance = Math.hypot(world.player.x - startX, world.player.y - startY);
  expect(distance).toBeCloseTo(DEFAULT_CONFIG.playerSpeed, 5);
});
