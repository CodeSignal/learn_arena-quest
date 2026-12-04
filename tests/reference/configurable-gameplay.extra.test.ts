import { expect, test } from 'vitest';
import { createWorld, parseGameplayConfig, step } from '@arena-quest/game-core';

const idle = { moveX: 0, moveY: 0, attack: false, pauseToggle: false };

test('dart projectiles travel and damage in facing direction', () => {
  const world = createWorld(parseGameplayConfig({ startingWeapons: ['dart'] }));
  world.enemies.push({
    id: 7,
    kind: 'chaser',
    x: world.player.x + 80,
    y: world.player.y,
    radius: 14,
    health: 16,
    speed: 0,
    contactDamage: 8,
  });
  step(world, 0.016, { ...idle, attack: true });
  expect(world.projectiles.length).toBeGreaterThan(0);
  step(world, 0.3, idle);
  expect(world.kills).toBe(1);
});
