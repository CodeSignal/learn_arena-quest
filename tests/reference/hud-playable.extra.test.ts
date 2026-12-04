import { expect, test } from 'vitest';
import { applyUpgrade, createWorld, parseGameplayConfig, step } from '@arena-quest/game-core';

const idle = { moveX: 0, moveY: 0, attack: false, pauseToggle: false };

test('contact damage can defeat the player', () => {
  const world = createWorld(
    parseGameplayConfig({ playerStartingHealth: 10, invulnerabilitySeconds: 0 }),
  );
  world.enemies.push({
    id: 1,
    kind: 'chaser',
    x: world.player.x,
    y: world.player.y,
    radius: 14,
    health: 30,
    speed: 0,
    contactDamage: 10,
  });
  step(world, 0.016, idle);
  expect(world.phase).toBe('defeated');
});

test('upgrades do nothing unless a level-up is pending', () => {
  const world = createWorld(parseGameplayConfig({}));
  const speed = world.config.playerSpeed;
  world.upgradeChoices = ['swift'];
  applyUpgrade(world, 'swift');
  expect(world.config.playerSpeed).toBe(speed);
});
