import { expect, test } from 'vitest';
import { createWorld, parseGameplayConfig, step } from '@arena-quest/game-core';

const idle = { moveX: 0, moveY: 0, attack: false, pauseToggle: false };

test('session_started is emitted on createWorld', () => {
  const world = createWorld(parseGameplayConfig({}));
  expect(world.events[0]?.eventType).toBe('session_started');
});

test('kills and collects emit typed events', () => {
  const world = createWorld(
    parseGameplayConfig({ attackDamage: 50, pickupPullRadius: 80, pickupPullSpeed: 400 }),
  );
  world.enemies.push({
    id: 1,
    kind: 'chaser',
    x: world.player.x + 20,
    y: world.player.y,
    radius: 14,
    health: 10,
    speed: 0,
    contactDamage: 8,
  });
  step(world, 0.016, { ...idle, attack: true });
  const defeated = world.events.find((event) => event.eventType === 'enemy_defeated');
  expect(defeated?.properties.enemyType).toBe('chaser');
  expect(defeated?.properties.weaponId).toBe('blaster');
  step(world, 0.2, idle);
  expect(world.events.some((event) => event.eventType === 'coin_collected')).toBe(true);
});
