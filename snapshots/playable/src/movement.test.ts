import { expect, test } from 'vitest';
import { GAME_HEIGHT, GAME_WIDTH, PLAYER_RADIUS, TILE } from './config.js';
import { clampToArena, directionFromKeys, velocityInsideArena } from './movement.js';

const none = { left: false, right: false, up: false, down: false };

test('no keys held means no movement', () => {
  expect(directionFromKeys(none)).toEqual({ x: 0, y: 0 });
});

test('one key gives a direction of length 1', () => {
  expect(directionFromKeys({ ...none, right: true })).toEqual({ x: 1, y: 0 });
  expect(directionFromKeys({ ...none, up: true })).toEqual({ x: 0, y: -1 });
});

test('diagonal movement is not faster than straight movement', () => {
  const direction = directionFromKeys({ ...none, right: true, down: true });
  expect(Math.hypot(direction.x, direction.y)).toBeCloseTo(1, 10);
  expect(direction.x).toBeCloseTo(direction.y, 10);
});

test('opposite keys cancel out', () => {
  expect(directionFromKeys({ ...none, left: true, right: true })).toEqual({ x: 0, y: 0 });
});

test('positions are kept inside the walls', () => {
  const margin = TILE + PLAYER_RADIUS;
  expect(clampToArena(-50, -50, PLAYER_RADIUS)).toEqual({ x: margin, y: margin });
  expect(clampToArena(9999, 9999, PLAYER_RADIUS)).toEqual({
    x: GAME_WIDTH - margin,
    y: GAME_HEIGHT - margin,
  });
  expect(clampToArena(300, 200, PLAYER_RADIUS)).toEqual({ x: 300, y: 200 });
});

test('velocity is cut short so a move ends at the wall, not past it', () => {
  const margin = TILE + PLAYER_RADIUS;
  // 10 pixels from the left wall, heading left at 200 pixels per second for 0.1 s.
  const velocity = velocityInsideArena(
    { x: margin + 10, y: 200 },
    { x: -200, y: 0 },
    PLAYER_RADIUS,
    0.1,
  );
  expect(velocity.x).toBeCloseTo(-100, 10);
  expect(velocity.y).toBe(0);
  // Away from the walls the velocity is unchanged.
  const free = velocityInsideArena({ x: 300, y: 200 }, { x: -200, y: 50 }, PLAYER_RADIUS, 0.1);
  expect(free.x).toBeCloseTo(-200, 10);
  expect(free.y).toBeCloseTo(50, 10);
});
