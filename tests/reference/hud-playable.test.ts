import { expect, test } from 'vitest';
import { sanitizeDisplayName } from '../../apps/game/src/sanitize.js';
import {
  DEFAULT_CONFIG,
  applyUpgrade,
  createWorld,
  parseGameplayConfig,
  remainingSeconds,
  step,
} from '@arena-quest/game-core';

const idle = { moveX: 0, moveY: 0, attack: false, pauseToggle: false };

test('pause freezes simulation', () => {
  const world = createWorld(DEFAULT_CONFIG);
  step(world, 1, { ...idle, pauseToggle: true });
  expect(world.phase).toBe('paused');
  step(world, 5, idle);
  expect(world.elapsedSeconds).toBe(0);
});

test('aliases cannot store markup', () => {
  expect(sanitizeDisplayName('<img src=x onerror=alert(1)>Ada')).toBe('Ada');
  expect(sanitizeDisplayName('   ')).toBe('Hunter');
});

test('round ends as survived when time expires', () => {
  const world = createWorld(
    parseGameplayConfig({ roundDurationSeconds: 30, spawnGraceSeconds: 30 }),
  );
  step(world, 30, idle);
  expect(world.phase).toBe('survived');
  expect(remainingSeconds(world)).toBe(0);
});

test('upgrade selection resumes play', () => {
  const world = createWorld(DEFAULT_CONFIG);
  world.awaitingUpgrade = true;
  const speed = world.config.playerSpeed;
  world.upgradeChoices = ['swift'];
  applyUpgrade(world, 'swift');
  expect(world.awaitingUpgrade).toBe(false);
  expect(world.config.playerSpeed).toBe(speed + 40);
});
