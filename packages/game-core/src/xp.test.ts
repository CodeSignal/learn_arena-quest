import { expect, test } from 'vitest';
import { levelFromXp, xpCostForLevel } from './xp.js';

test('first level-up costs the configured first threshold', () => {
  expect(xpCostForLevel(1, 25, 1.25)).toBe(25);
  expect(levelFromXp(24, 25, 1.25)).toBe(1);
  expect(levelFromXp(25, 25, 1.25)).toBe(2);
});

test('thresholds grow by the configured factor', () => {
  expect(xpCostForLevel(2, 25, 1.25)).toBe(31);
  expect(levelFromXp(25 + 31, 25, 1.25)).toBe(3);
});
