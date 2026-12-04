import {
  ATTACK_COOLDOWN_SECONDS,
  INVULNERABLE_SECONDS,
  PLAYER_MAX_HEALTH,
  ROUND_SECONDS,
  SCORE_PER_COIN,
  SCORE_PER_KILL,
  XP_PER_COIN,
} from './config.js';

export type Outcome = 'playing' | 'survived' | 'defeated';

/**
 * Everything the round keeps track of, in one object. Actors change it through
 * the functions below, and the HUD and results screen only read it.
 */
export interface GameState {
  health: number;
  score: number;
  coins: number;
  xp: number;
  kills: number;
  /** Seconds played this round. Pausing does not advance it. */
  elapsedSeconds: number;
  /** The player cannot be hurt before this time. */
  invulnerableUntil: number;
  /** The player cannot attack before this time. */
  attackReadyAt: number;
  outcome: Outcome;
}

export function createState(): GameState {
  return {
    health: PLAYER_MAX_HEALTH,
    score: 0,
    coins: 0,
    xp: 0,
    kills: 0,
    elapsedSeconds: 0,
    invulnerableUntil: 0,
    attackReadyAt: 0,
    outcome: 'playing',
  };
}

/** Moves the round clock forward. Reaching the end of the round is a win. */
export function advanceTime(state: GameState, seconds: number): void {
  if (state.outcome !== 'playing') {
    return;
  }
  state.elapsedSeconds = Math.min(ROUND_SECONDS, state.elapsedSeconds + seconds);
  if (state.elapsedSeconds >= ROUND_SECONDS) {
    state.outcome = 'survived';
  }
}

/** Whole seconds left in the round, for the countdown. */
export function secondsLeft(state: GameState): number {
  return Math.ceil(ROUND_SECONDS - state.elapsedSeconds);
}

export function isInvulnerable(state: GameState): boolean {
  return state.elapsedSeconds < state.invulnerableUntil;
}

/**
 * Hurts the player unless they were hurt a moment ago. Health reaching zero is
 * a loss. Returns whether any damage was dealt.
 */
export function damagePlayer(state: GameState, amount: number): boolean {
  if (state.outcome !== 'playing' || isInvulnerable(state)) {
    return false;
  }
  state.health = Math.max(0, state.health - amount);
  state.invulnerableUntil = state.elapsedSeconds + INVULNERABLE_SECONDS;
  if (state.health === 0) {
    state.outcome = 'defeated';
  }
  return true;
}

/** Starts an attack if the cooldown has passed. Returns whether it started. */
export function tryAttack(state: GameState): boolean {
  if (state.outcome !== 'playing' || state.elapsedSeconds < state.attackReadyAt) {
    return false;
  }
  state.attackReadyAt = state.elapsedSeconds + ATTACK_COOLDOWN_SECONDS;
  return true;
}

export function recordKill(state: GameState): void {
  state.kills += 1;
  state.score += SCORE_PER_KILL;
}

export function collectCoin(state: GameState): void {
  state.coins += 1;
  state.xp += XP_PER_COIN;
  state.score += SCORE_PER_COIN;
}
