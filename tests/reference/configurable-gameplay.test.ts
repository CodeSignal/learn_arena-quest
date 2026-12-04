import { expect, test } from 'vitest';
import { DEFAULT_CONFIG, parseGameplayConfig } from '@arena-quest/game-core';

test('invalid wave and weapon payloads fall back to defaults', () => {
  const parsed = parseGameplayConfig({
    waves: ['nope', null],
    weapons: [{ kind: 'melee' }],
    startingWeapons: ['not-a-weapon'],
  });
  expect(parsed.waves).toEqual(DEFAULT_CONFIG.waves);
  expect(parsed.startingWeapons).toEqual(['blaster']);
});

test('valid wave JSON is clamped and kept', () => {
  const parsed = parseGameplayConfig({
    waves: [{ atSecond: -4, spawnInterval: 99, mix: { chaser: 1, swarm: 2, brute: 0 } }],
  });
  expect(parsed.waves).toHaveLength(1);
  expect(parsed.waves[0]?.atSecond).toBe(0);
  expect(parsed.waves[0]?.spawnInterval).toBe(10);
});
