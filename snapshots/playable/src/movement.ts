import { GAME_HEIGHT, GAME_WIDTH, TILE } from './config.js';

export interface HeldKeys {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
}

export interface Point {
  x: number;
  y: number;
}

/**
 * Turns the held keys into a direction. The result has length 1, or length 0
 * when nothing (or two opposite keys) is held, so moving diagonally is not
 * faster than moving straight.
 */
export function directionFromKeys(keys: HeldKeys): Point {
  const x = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
  const y = (keys.down ? 1 : 0) - (keys.up ? 1 : 0);
  const length = Math.hypot(x, y);
  return length === 0 ? { x: 0, y: 0 } : { x: x / length, y: y / length };
}

/** Keeps a circle of the given radius inside the arena's walls. */
export function clampToArena(x: number, y: number, radius: number): Point {
  const margin = TILE + radius;
  return {
    x: Math.min(Math.max(x, margin), GAME_WIDTH - margin),
    y: Math.min(Math.max(y, margin), GAME_HEIGHT - margin),
  };
}

/**
 * The velocity to use this frame so that a circle heading at (vx, vy) stops at
 * the walls instead of crossing them. Distance is velocity times elapsed time,
 * so the frame's length is needed to know where the move would end.
 */
export function velocityInsideArena(
  position: Point,
  velocity: Point,
  radius: number,
  elapsedSeconds: number,
): Point {
  if (elapsedSeconds <= 0) {
    return velocity;
  }
  const end = clampToArena(
    position.x + velocity.x * elapsedSeconds,
    position.y + velocity.y * elapsedSeconds,
    radius,
  );
  return {
    x: (end.x - position.x) / elapsedSeconds,
    y: (end.y - position.y) / elapsedSeconds,
  };
}
