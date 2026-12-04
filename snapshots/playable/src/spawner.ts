import { ENEMY_RADIUS, GAME_HEIGHT, GAME_WIDTH, SPAWN_MIN_DISTANCE, TILE } from './config.js';
import type { Point } from './movement.js';
import type { Rng } from './rng.js';

/**
 * Picks where the next enemy appears: inside the walls and not too close to
 * the player. It tries a few random points and takes the first one far enough
 * away, or the farthest one it found.
 */
export function spawnPoint(rng: Rng, playerX: number, playerY: number): Point {
  const margin = TILE + ENEMY_RADIUS;
  let best: Point = { x: margin, y: margin };
  let bestDistance = -1;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const candidate = {
      x: margin + rng() * (GAME_WIDTH - 2 * margin),
      y: margin + rng() * (GAME_HEIGHT - 2 * margin),
    };
    const distance = Math.hypot(candidate.x - playerX, candidate.y - playerY);
    if (distance >= SPAWN_MIN_DISTANCE) {
      return candidate;
    }
    if (distance > bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}
