import { Animation, AnimationStrategy, ImageSource, type Sprite, SpriteSheet } from 'excalibur';

/** The sheet is a grid of 48 by 48 pixel frames: 8 columns and 5 rows. */
const FRAME = 48;
const COLUMNS = 8;
const ROWS = 5;

// BASE_URL is "/" in development. It lets the game also run from a sub-path.
export const sheetImage = new ImageSource(`${import.meta.env.BASE_URL}sprites/arena-quest.png`);

export const sheet = SpriteSheet.fromImageSource({
  image: sheetImage,
  grid: { rows: ROWS, columns: COLUMNS, spriteWidth: FRAME, spriteHeight: FRAME },
});

/** Frame numbers count left to right, then top to bottom, starting at 0. */
function frames(row: number, count: number, firstColumn = 0): number[] {
  return Array.from({ length: count }, (_, index) => row * COLUMNS + firstColumn + index);
}

/** The player standing still: the first frame of the walk. */
export function playerIdle(): Sprite {
  return sheet.getSprite(0, 0);
}

/** Four frames, 90 milliseconds each, repeating. */
export function playerWalk(): Animation {
  return Animation.fromSpriteSheet(sheet, frames(0, 4), 90, AnimationStrategy.Loop);
}

export function enemyWalk(): Animation {
  return Animation.fromSpriteSheet(sheet, frames(1, 4), 110, AnimationStrategy.Loop);
}

/** The coin is the two-frame gem on the bottom row. */
export function coinSpin(): Animation {
  return Animation.fromSpriteSheet(sheet, frames(4, 2, 2), 220, AnimationStrategy.Loop);
}

export function floorTile(): Sprite {
  return sheet.getSprite(0, 4);
}

export function wallTile(): Sprite {
  return sheet.getSprite(1, 4);
}
