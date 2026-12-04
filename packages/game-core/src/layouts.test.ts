import { expect, test } from 'vitest';
import {
  ARENA_COLUMNS,
  ARENA_LAYOUTS,
  ARENA_ROWS,
  DEFAULT_CONFIG,
  arenaWallTiles,
  createWorld,
  parseGameplayConfig,
  pickArenaLayout,
  step,
} from './index.js';

const idle = { moveX: 0, moveY: 0, attack: false, pauseToggle: false };

function openTiles(walls: { column: number; row: number }[]): Set<string> {
  const solid = new Set(walls.map((tile) => `${String(tile.column)},${String(tile.row)}`));
  const open = new Set<string>();
  for (let row = 1; row <= ARENA_ROWS - 2; row += 1) {
    for (let column = 1; column <= ARENA_COLUMNS - 2; column += 1) {
      if (!solid.has(`${String(column)},${String(row)}`)) {
        open.add(`${String(column)},${String(row)}`);
      }
    }
  }
  return open;
}

test('every layout keeps the centre open and every open tile reachable', () => {
  const cx = Math.floor(ARENA_COLUMNS / 2);
  const cy = Math.floor(ARENA_ROWS / 2);
  for (const layout of ARENA_LAYOUTS) {
    for (const seed of [1, 7, 42, 2026, 123456]) {
      const walls = arenaWallTiles(layout, ARENA_COLUMNS, ARENA_ROWS, seed);
      expect(walls.length).toBeGreaterThan(0);
      const open = openTiles(walls);
      for (let dx = -2; dx <= 2; dx += 1) {
        for (let dy = -2; dy <= 2; dy += 1) {
          expect(open.has(`${String(cx + dx)},${String(cy + dy)}`)).toBe(true);
        }
      }
      const seen = new Set([`${String(cx)},${String(cy)}`]);
      const queue = [[cx, cy]];
      while (queue.length > 0) {
        const [column, row] = queue.pop() ?? [0, 0];
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const id = `${String((column ?? 0) + (dx ?? 0))},${String((row ?? 0) + (dy ?? 0))}`;
          if (open.has(id) && !seen.has(id)) {
            seen.add(id);
            queue.push([(column ?? 0) + (dx ?? 0), (row ?? 0) + (dy ?? 0)]);
          }
        }
      }
      expect(seen.size).toBe(open.size);
      expect(open.size).toBeGreaterThan(ARENA_COLUMNS * ARENA_ROWS * 0.8);
    }
  }
});

test('layouts are deterministic, and only ruins depends on the seed', () => {
  expect(arenaWallTiles('ruins', ARENA_COLUMNS, ARENA_ROWS, 5)).toEqual(
    arenaWallTiles('ruins', ARENA_COLUMNS, ARENA_ROWS, 5),
  );
  expect(arenaWallTiles('ruins', ARENA_COLUMNS, ARENA_ROWS, 5)).not.toEqual(
    arenaWallTiles('ruins', ARENA_COLUMNS, ARENA_ROWS, 6),
  );
  expect(arenaWallTiles('cross', ARENA_COLUMNS, ARENA_ROWS, 5)).toEqual(
    arenaWallTiles('cross', ARENA_COLUMNS, ARENA_ROWS, 6),
  );
});

test('random picks every layout across seeds and a fixed layout is honoured', () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 200; seed += 1) {
    seen.add(pickArenaLayout(seed));
  }
  expect([...seen].sort()).toEqual([...ARENA_LAYOUTS].sort());
  expect(createWorld({ ...DEFAULT_CONFIG, seed: 9 }).layout).toBe(pickArenaLayout(9));
  expect(createWorld(parseGameplayConfig({ arenaLayout: 'ring' })).layout).toBe('ring');
  expect(parseGameplayConfig({ arenaLayout: 'nope' }).arenaLayout).toBe('random');
  expect(createWorld(DEFAULT_CONFIG).events[0]?.properties.arenaLayout).toBe(
    pickArenaLayout(DEFAULT_CONFIG.seed),
  );
});

test('the layout does not change the spawn schedule', () => {
  const a = createWorld(parseGameplayConfig({ arenaLayout: 'pillars' }));
  const b = createWorld(parseGameplayConfig({ arenaLayout: 'ruins' }));
  for (let tick = 0; tick < 300; tick += 1) {
    step(a, 0.1, idle);
    step(b, 0.1, idle);
  }
  expect(b.enemies.map((enemy) => [enemy.kind, enemy.x, enemy.y])).toEqual(
    a.enemies.map((enemy) => [enemy.kind, enemy.x, enemy.y]),
  );
});
