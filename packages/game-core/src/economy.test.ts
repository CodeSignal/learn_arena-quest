import { expect, test } from 'vitest';
import { DEFAULT_WEAPONS } from './catalogs.js';
import { purchaseWeapon } from './economy.js';
import type { PlayerProfile } from './types.js';

function profile(coins: number): PlayerProfile {
  return {
    playerId: 'p1',
    displayName: 'Ada',
    createdAt: '2026-01-01T00:00:00.000Z',
    totalSessions: 0,
    lifetimeCoins: coins,
    availableCoins: coins,
    highestScore: 0,
    unlockedUpgrades: [],
    equippedWeapons: ['cleave'],
    metaUpgrades: {},
  };
}

test('buying dart spends coins and equips it', () => {
  const next = purchaseWeapon(profile(400), 'dart', DEFAULT_WEAPONS);
  expect(next.availableCoins).toBe(0);
  expect(next.equippedWeapons).toContain('dart');
});

test('insufficient coins leave the profile unchanged', () => {
  const start = profile(10);
  const next = purchaseWeapon(start, 'orbit', DEFAULT_WEAPONS);
  expect(next).toEqual(start);
});
