import { expect, test } from 'vitest';
import {
  ATTACK_COOLDOWN_SECONDS,
  INVULNERABLE_SECONDS,
  PLAYER_MAX_HEALTH,
  ROUND_SECONDS,
  SCORE_PER_COIN,
  SCORE_PER_KILL,
  XP_PER_COIN,
} from './config.js';
import {
  advanceTime,
  collectCoin,
  createState,
  damagePlayer,
  recordKill,
  secondsLeft,
  tryAttack,
} from './state.js';

test('a new round starts at full health with nothing earned', () => {
  const state = createState();
  expect(state.health).toBe(PLAYER_MAX_HEALTH);
  expect([state.score, state.coins, state.xp, state.kills]).toEqual([0, 0, 0, 0]);
  expect(state.outcome).toBe('playing');
  expect(secondsLeft(state)).toBe(ROUND_SECONDS);
});

test('damage is ignored during the invulnerability window', () => {
  const state = createState();
  expect(damagePlayer(state, 10)).toBe(true);
  expect(damagePlayer(state, 10)).toBe(false);
  expect(state.health).toBe(PLAYER_MAX_HEALTH - 10);

  advanceTime(state, INVULNERABLE_SECONDS);
  expect(damagePlayer(state, 10)).toBe(true);
  expect(state.health).toBe(PLAYER_MAX_HEALTH - 20);
});

test('health reaching zero loses the round and never goes negative', () => {
  const state = createState();
  damagePlayer(state, PLAYER_MAX_HEALTH + 50);
  expect(state.health).toBe(0);
  expect(state.outcome).toBe('defeated');
});

test('surviving the whole round wins it', () => {
  const state = createState();
  advanceTime(state, ROUND_SECONDS - 1);
  expect(state.outcome).toBe('playing');
  expect(secondsLeft(state)).toBe(1);
  advanceTime(state, 5);
  expect(state.outcome).toBe('survived');
  expect(state.elapsedSeconds).toBe(ROUND_SECONDS);
});

test('nothing changes once the round is over', () => {
  const state = createState();
  advanceTime(state, ROUND_SECONDS);
  expect(damagePlayer(state, 10)).toBe(false);
  expect(tryAttack(state)).toBe(false);
  expect(state.health).toBe(PLAYER_MAX_HEALTH);
});

test('the attack has a cooldown', () => {
  const state = createState();
  expect(tryAttack(state)).toBe(true);
  expect(tryAttack(state)).toBe(false);
  advanceTime(state, ATTACK_COOLDOWN_SECONDS);
  expect(tryAttack(state)).toBe(true);
});

test('kills and coins add to the score', () => {
  const state = createState();
  recordKill(state);
  collectCoin(state);
  collectCoin(state);
  expect(state.kills).toBe(1);
  expect(state.coins).toBe(2);
  expect(state.xp).toBe(2 * XP_PER_COIN);
  expect(state.score).toBe(SCORE_PER_KILL + 2 * SCORE_PER_COIN);
});
