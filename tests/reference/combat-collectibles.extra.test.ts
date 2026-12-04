import { expect, test } from 'vitest';
import { parseGameplayConfig, createWorld, step } from '@arena-quest/game-core';

const idle = { moveX: 0, moveY: 0, attack: false, pauseToggle: false };

test('enemies spawn outside the safety radius after grace', () => {
  const world = createWorld(
    parseGameplayConfig({
      spawnGraceSeconds: 0,
      waves: [{ atSecond: 0, spawnInterval: 1, mix: { chaser: 1, swarm: 0, brute: 0 } }],
      archetypes: { chaser: { speed: 0 } },
    }),
  );
  step(world, 1, idle);
  expect(world.enemies.length).toBeGreaterThan(0);
  for (const enemy of world.enemies) {
    const distance = Math.hypot(enemy.x - world.player.x, enemy.y - world.player.y);
    expect(distance).toBeGreaterThanOrEqual(world.config.safetyRadius);
    expect(enemy.kind).toBe('chaser');
  }
});

test('cleave hits enemies overlapping the avatar even behind facing', () => {
  const world = createWorld(parseGameplayConfig({ attackDamage: 20, startingWeapons: ['cleave'] }));
  world.enemies.push({
    id: 2,
    kind: 'chaser',
    x: world.player.x - 20,
    y: world.player.y,
    radius: 14,
    health: 30,
    speed: 0,
    contactDamage: 8,
  });
  step(world, 0.016, { ...idle, attack: true });
  expect(world.enemies[0]?.health).toBe(10);
});

test('cleave misses enemies behind the player outside the avatar', () => {
  const world = createWorld(parseGameplayConfig({ attackDamage: 50, startingWeapons: ['cleave'] }));
  world.enemies.push({
    id: 2,
    kind: 'chaser',
    x: world.player.x - 70,
    y: world.player.y,
    radius: 14,
    health: 30,
    speed: 0,
    contactDamage: 8,
  });
  step(world, 0.016, { ...idle, attack: true });
  expect(world.enemies[0]?.health).toBe(30);
});
