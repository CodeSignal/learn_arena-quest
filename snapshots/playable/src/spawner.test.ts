import { expect, test } from 'vitest';
import { ENEMY_RADIUS, GAME_HEIGHT, GAME_WIDTH, SPAWN_MIN_DISTANCE, TILE } from './config.js';
import { createRng } from './rng.js';
import { spawnPoint } from './spawner.js';

const centerX = GAME_WIDTH / 2;
const centerY = GAME_HEIGHT / 2;

test('enemies appear inside the walls and away from the player', () => {
  const rng = createRng(1);
  const margin = TILE + ENEMY_RADIUS;
  for (let index = 0; index < 200; index += 1) {
    const point = spawnPoint(rng, centerX, centerY);
    expect(point.x).toBeGreaterThanOrEqual(margin);
    expect(point.x).toBeLessThanOrEqual(GAME_WIDTH - margin);
    expect(point.y).toBeGreaterThanOrEqual(margin);
    expect(point.y).toBeLessThanOrEqual(GAME_HEIGHT - margin);
    const distance = Math.hypot(point.x - centerX, point.y - centerY);
    expect(distance).toBeGreaterThanOrEqual(SPAWN_MIN_DISTANCE);
  }
});

test('the same seed gives the same spawn positions', () => {
  const first = createRng(42);
  const second = createRng(42);
  for (let index = 0; index < 20; index += 1) {
    expect(spawnPoint(first, centerX, centerY)).toEqual(spawnPoint(second, centerX, centerY));
  }
});
