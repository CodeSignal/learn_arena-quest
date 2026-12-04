import { createRng } from './rng.js';

export const ARENA_LAYOUTS = ['pillars', 'cross', 'lanes', 'ring', 'diamonds', 'ruins'] as const;
export type ArenaLayoutId = (typeof ARENA_LAYOUTS)[number];

export const ARENA_LAYOUT_NAMES: Record<ArenaLayoutId, string> = {
  pillars: 'Pillars',
  cross: 'Crossroads',
  lanes: 'Lanes',
  ring: 'Broken Ring',
  diamonds: 'Diamonds',
  ruins: 'Ruins',
};

export interface TilePoint {
  column: number;
  row: number;
}

/** Tiles this close to the centre stay open: the player and health packs spawn there. */
const CLEAR_RADIUS = 2;

export function isArenaLayout(value: unknown): value is ArenaLayoutId {
  return typeof value === 'string' && (ARENA_LAYOUTS as readonly string[]).includes(value);
}

/** Chooses a layout from the round seed, on its own stream so spawns are unaffected. */
export function pickArenaLayout(seed: number): ArenaLayoutId {
  const rng = createRng(seed ^ 0x6d2b79f5);
  rng();
  return ARENA_LAYOUTS[Math.floor(rng() * ARENA_LAYOUTS.length)] ?? 'pillars';
}

/**
 * The solid interior tiles of a layout. The border wall is not included.
 * Walls are short segments so chasing enemies can slide around them, and any
 * pocket that cannot be reached from the centre is filled in, because an enemy
 * trapped there could never be defeated.
 */
export function arenaWallTiles(
  layout: ArenaLayoutId,
  columns: number,
  rows: number,
  seed: number,
): TilePoint[] {
  const cx = Math.floor(columns / 2);
  const cy = Math.floor(rows / 2);
  const solid = new Set<string>();
  const key = (column: number, row: number): string => `${String(column)},${String(row)}`;
  const inside = (column: number, row: number): boolean =>
    column >= 1 && row >= 1 && column <= columns - 2 && row <= rows - 2;
  const add = (column: number, row: number): void => {
    if (!inside(column, row)) {
      return;
    }
    if (Math.abs(column - cx) <= CLEAR_RADIUS && Math.abs(row - cy) <= CLEAR_RADIUS) {
      return;
    }
    solid.add(key(column, row));
  };
  const plus = (column: number, row: number): void => {
    add(column, row);
    add(column - 1, row);
    add(column + 1, row);
    add(column, row - 1);
    add(column, row + 1);
  };

  if (layout === 'pillars') {
    for (const fx of [0.22, 0.78]) {
      for (const fy of [0.32, 0.68]) {
        add(Math.floor(columns * fx), Math.floor(rows * fy));
      }
    }
  } else if (layout === 'cross') {
    for (let d = 4; d <= 8; d += 1) {
      add(cx - d, cy);
      add(cx + d, cy);
    }
    for (let d = 4; d <= 7; d += 1) {
      add(cx, cy - d);
      add(cx, cy + d);
    }
  } else if (layout === 'lanes') {
    const upper = Math.floor(rows * 0.3);
    const lower = Math.floor(rows * 0.7);
    for (let start = 5; start < columns - 6; start += 9) {
      for (let offset = 0; offset < 5; offset += 1) {
        add(start + offset, upper);
        add(start + offset + 4, lower);
      }
    }
  } else if (layout === 'ring') {
    const halfWidth = 8;
    const halfHeight = 5;
    for (let dx = -halfWidth + 1; dx <= halfWidth - 1; dx += 1) {
      if (Math.abs(dx) > 1) {
        add(cx + dx, cy - halfHeight);
        add(cx + dx, cy + halfHeight);
      }
    }
    for (let dy = -halfHeight + 1; dy <= halfHeight - 1; dy += 1) {
      if (Math.abs(dy) > 1) {
        add(cx - halfWidth, cy + dy);
        add(cx + halfWidth, cy + dy);
      }
    }
  } else if (layout === 'diamonds') {
    for (const [dx, dy] of [
      [-9, -5],
      [9, -5],
      [-9, 5],
      [9, 5],
      [-15, 0],
      [15, 0],
    ] as const) {
      plus(cx + dx, cy + dy);
    }
  } else {
    const rng = createRng(seed ^ 0x2c1b3c6d);
    for (let block = 0; block < 16; block += 1) {
      const column = 2 + Math.floor(rng() * (columns - 4));
      const row = 2 + Math.floor(rng() * (rows - 4));
      const shape = Math.floor(rng() * 4);
      add(column, row);
      if (shape === 1 || shape === 3) {
        add(column + 1, row);
      }
      if (shape === 2 || shape === 3) {
        add(column, row + 1);
      }
    }
  }

  // Fill in anything that cannot be reached from the centre.
  const reached = new Set<string>([key(cx, cy)]);
  const queue: TilePoint[] = [{ column: cx, row: cy }];
  while (queue.length > 0) {
    const tile = queue.pop();
    if (!tile) {
      break;
    }
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const column = tile.column + dx;
      const row = tile.row + dy;
      const id = key(column, row);
      if (inside(column, row) && !solid.has(id) && !reached.has(id)) {
        reached.add(id);
        queue.push({ column, row });
      }
    }
  }
  const tiles: TilePoint[] = [];
  for (let row = 1; row <= rows - 2; row += 1) {
    for (let column = 1; column <= columns - 2; column += 1) {
      const id = key(column, row);
      if (solid.has(id) || !reached.has(id)) {
        tiles.push({ column, row });
      }
    }
  }
  return tiles;
}
