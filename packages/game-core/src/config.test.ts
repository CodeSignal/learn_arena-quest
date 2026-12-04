import { expect, test } from 'vitest';
import { DEFAULT_CONFIG, parseGameplayConfig } from './config.js';

test('clamps spec table values to documented ranges', () => {
  const parsed = parseGameplayConfig({
    roundDurationSeconds: -3,
    playerSpeed: 10_000,
    xpThresholdGrowth: 0.5,
    attackCooldown: 0,
  });
  expect(parsed.roundDurationSeconds).toBe(0);
  expect(parsed.playerSpeed).toBe(500);
  expect(parsed.xpThresholdGrowth).toBe(1);
  expect(parsed.attackCooldown).toBe(0.1);
});

test('ignores non-numeric payload fields and keeps defaults', () => {
  const parsed = parseGameplayConfig({ playerStartingHealth: 'nope', seed: 99 });
  expect(parsed.playerStartingHealth).toBe(DEFAULT_CONFIG.playerStartingHealth);
  expect(parsed.seed).toBe(99);
});

test('invalid wave and weapon payloads fall back to defaults', () => {
  const parsed = parseGameplayConfig({
    waves: ['nope', null],
    weapons: [{ kind: 'melee' }],
    startingWeapons: ['not-a-weapon'],
  });
  expect(parsed.waves).toEqual(DEFAULT_CONFIG.waves);
  expect(parsed.weapons.map((weapon) => weapon.id)).toEqual(
    DEFAULT_CONFIG.weapons.map((weapon) => weapon.id),
  );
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
