import { Actor, GraphicsGroup, type GraphicsGrouping, vec } from 'excalibur';
import { ARENA_COLUMNS, ARENA_ROWS, TILE } from './config.js';
import { floorTile, wallTile } from './sprites.js';

/** One actor that draws the whole arena: floor tiles with a ring of wall tiles. */
export function createFloor(): Actor {
  const floor = floorTile();
  const wall = wallTile();
  const members: GraphicsGrouping[] = [];
  for (let row = 0; row < ARENA_ROWS; row += 1) {
    for (let column = 0; column < ARENA_COLUMNS; column += 1) {
      const edge =
        row === 0 || column === 0 || row === ARENA_ROWS - 1 || column === ARENA_COLUMNS - 1;
      members.push({ graphic: edge ? wall : floor, offset: vec(column * TILE, row * TILE) });
    }
  }

  // The anchor (0, 0) puts the actor's top-left corner at its position. A low z
  // draws it behind everything else.
  const actor = new Actor({ name: 'floor', pos: vec(0, 0), anchor: vec(0, 0), z: -1 });
  actor.graphics.use(new GraphicsGroup({ members }));
  return actor;
}
