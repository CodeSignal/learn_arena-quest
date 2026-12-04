import {
  TILE_SIZE,
  arenaWallTiles,
  type ArenaLayoutId,
  type GameplayConfig,
} from '@arena-quest/game-core';
import { TileMap, vec } from 'excalibur';
import { floorTile, wallTile } from './sprites.js';

export function createArenaTileMap(config: GameplayConfig, layout: ArenaLayoutId): TileMap {
  const columns = Math.round(config.arenaWidth / TILE_SIZE);
  const rows = Math.round(config.arenaHeight / TILE_SIZE);
  const map = new TileMap({
    name: 'arena-tiles',
    pos: vec(0, 0),
    tileWidth: TILE_SIZE,
    tileHeight: TILE_SIZE,
    columns,
    rows,
    meshingLookBehind: Number.POSITIVE_INFINITY,
  });
  const walls = new Set(
    arenaWallTiles(layout, columns, rows, config.seed).map(
      (tile) => `${String(tile.column)},${String(tile.row)}`,
    ),
  );
  for (const tile of map.tiles) {
    const edge = tile.x === 0 || tile.y === 0 || tile.x === columns - 1 || tile.y === rows - 1;
    const solid = edge || walls.has(`${String(tile.x)},${String(tile.y)}`);
    tile.solid = solid;
    const graphic = solid ? wallTile : floorTile;
    if (graphic) {
      tile.addGraphic(graphic);
    }
  }
  return map;
}

export function snapToWalkable(
  map: TileMap,
  x: number,
  y: number,
  radius: number,
): { x: number; y: number } {
  const tile = map.getTileByPoint(vec(x, y));
  if (!tile?.solid) {
    return { x, y };
  }
  const max = 12;
  for (let ring = 1; ring <= max; ring += 1) {
    for (let dx = -ring; dx <= ring; dx += 1) {
      for (let dy = -ring; dy <= ring; dy += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) {
          continue;
        }
        const candidate = map.getTile(tile.x + dx, tile.y + dy);
        if (!candidate || candidate.solid) {
          continue;
        }
        return {
          x: candidate.pos.x + candidate.width / 2,
          y: candidate.pos.y + candidate.height / 2,
        };
      }
    }
  }
  return { x: Math.max(radius, x), y: Math.max(radius, y) };
}
