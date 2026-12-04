import { expect, test } from 'vitest';
import { parseGameplayConfig, createWorld, step } from '@arena-quest/game-core';

const idle = { moveX: 0, moveY: 0, attack: false, pauseToggle: false };

test('cleave damages enemies in the facing cone', () => {
  const world = createWorld(parseGameplayConfig({ attackDamage: 20, startingWeapons: ['cleave'] }));
  world.enemies.push({
    id: 99,
    kind: 'chaser',
    x: world.player.x + 20,
    y: world.player.y,
    radius: 14,
    health: 30,
    speed: 0,
    contactDamage: 8,
  });
  step(world, 0.016, { ...idle, attack: true });
  expect(world.enemies[0]?.health).toBe(10);
});

test('kills drop pickups that grant coins and xp on collect', () => {
  const world = createWorld(
    parseGameplayConfig({
      attackDamage: 50,
      coinRewardPerKill: 10,
      xpRewardPerKill: 5,
      pickupPullRadius: 0,
    }),
  );
  world.enemies.push({
    id: 1,
    kind: 'chaser',
    x: world.player.x + 40,
    y: world.player.y,
    radius: 14,
    health: 10,
    speed: 0,
    contactDamage: 8,
  });
  step(world, 0.016, { ...idle, attack: true });
  expect(world.kills).toBe(1);
  expect(world.pickups).toHaveLength(1);
  step(world, 0.25, { ...idle, moveX: 1, moveY: 0 });
  expect(world.coins).toBe(10);
  expect(world.xp).toBe(5);
});
