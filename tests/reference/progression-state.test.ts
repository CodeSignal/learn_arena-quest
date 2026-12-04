import { expect, test } from 'vitest';
import {
  DEFAULT_CONFIG,
  DEFAULT_WEAPONS,
  applyUpgrade,
  createWorld,
  purchaseWeapon,
} from '@arena-quest/game-core';

test('upgrade catalog applies swift speed', () => {
  const world = createWorld(DEFAULT_CONFIG);
  world.awaitingUpgrade = true;
  const speed = world.config.playerSpeed;
  world.upgradeChoices = ['swift'];
  applyUpgrade(world, 'swift');
  expect(world.config.playerSpeed).toBe(speed + 40);
  expect(world.upgradesTaken).toEqual(['swift']);
});

test('buying dart spends coins and equips it', () => {
  const profile = {
    playerId: 'p1',
    displayName: 'Ada',
    createdAt: '2026-01-01T00:00:00.000Z',
    totalSessions: 0,
    lifetimeCoins: 400,
    availableCoins: 400,
    highestScore: 0,
    unlockedUpgrades: [],
    equippedWeapons: ['cleave'],
    metaUpgrades: {},
  };
  const next = purchaseWeapon(profile, 'dart', DEFAULT_WEAPONS);
  expect(next.availableCoins).toBe(0);
  expect(next.equippedWeapons).toContain('dart');
});
