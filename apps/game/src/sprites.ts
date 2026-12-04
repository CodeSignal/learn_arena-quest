import { TILE_SIZE } from '@arena-quest/game-core';
import { Animation, AnimationStrategy, ImageSource, SpriteSheet, vec } from 'excalibur';

const FRAME = 48;
const COLS = 8;
const ROWS = 5;
const SHEET_PATH = '/game/sprites/arena-quest.png';

const image = new ImageSource(SHEET_PATH);

export const spriteSheet = SpriteSheet.fromImageSource({
  image,
  grid: { rows: ROWS, columns: COLS, spriteWidth: FRAME, spriteHeight: FRAME },
});

export async function loadSprites(): Promise<void> {
  await image.load();
  const width = FRAME * COLS;
  const height = FRAME * ROWS;
  if (image.width !== width || image.height !== height) {
    throw new Error(`arena-quest.png must be ${String(width)}x${String(height)}`);
  }
}

function loop(row: number, frames: number, duration: number): Animation {
  return Animation.fromSpriteSheet(
    spriteSheet,
    Array.from({ length: frames }, (_, index) => index + row * COLS),
    duration,
    AnimationStrategy.Loop,
  );
}

export function playerWalkAnim(): Animation {
  return loop(0, 4, 90);
}

export const playerIdle = spriteSheet.getSprite(0, 0);
export function chaserAnim(): Animation {
  return loop(1, 4, 110);
}
export function swarmAnim(): Animation {
  return loop(2, 4, 80);
}
export function bruteAnim(): Animation {
  return loop(3, 4, 160);
}
export const floorTile = spriteSheet.getSprite(0, 4);
export const wallTile = spriteSheet.getSprite(1, 4);
const tileScale = TILE_SIZE / FRAME;
floorTile.scale = vec(tileScale, tileScale);
wallTile.scale = vec(tileScale, tileScale);
export function gemAnim(): Animation {
  return Animation.fromSpriteSheet(
    spriteSheet,
    [2 + 4 * COLS, 3 + 4 * COLS],
    220,
    AnimationStrategy.Loop,
  );
}
export const dartSprite = spriteSheet.getSprite(4, 4);
export const orbSprite = spriteSheet.getSprite(5, 4);
export const healthPackSprite = spriteSheet.getSprite(6, 4);
