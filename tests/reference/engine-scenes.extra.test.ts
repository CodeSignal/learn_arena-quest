import { expect, test } from 'vitest';
import { DEFAULT_CONFIG, createWorld, step } from '@arena-quest/game-core';

const idle = { moveX: 0, moveY: 0, attack: false, pauseToggle: false };

test('elapsed time, not frame count, drives spawning', () => {
  const frames = createWorld({ ...DEFAULT_CONFIG, enemySpawnInterval: 1 });
  step(frames, 0.5, idle);
  expect(frames.enemies).toHaveLength(0);
  step(frames, 0.5, idle);
  const oneTick = createWorld({ ...DEFAULT_CONFIG, enemySpawnInterval: 1 });
  step(oneTick, 1, idle);
  expect(frames.enemies).toHaveLength(oneTick.enemies.length);
});
