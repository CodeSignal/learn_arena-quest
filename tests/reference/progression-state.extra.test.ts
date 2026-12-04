import { expect, test } from 'vitest';
import { DEFAULT_WEAPONS, purchaseWeapon } from '@arena-quest/game-core';

test('insufficient coins leave the profile unchanged', () => {
  const profile = {
    playerId: 'p1',
    displayName: 'Ada',
    createdAt: '2026-01-01T00:00:00.000Z',
    totalSessions: 0,
    lifetimeCoins: 10,
    availableCoins: 10,
    highestScore: 0,
    unlockedUpgrades: [],
    equippedWeapons: ['cleave'],
    metaUpgrades: {},
  };
  expect(purchaseWeapon(profile, 'orbit', DEFAULT_WEAPONS)).toEqual(profile);
});
