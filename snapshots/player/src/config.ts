/** Size of one arena tile in pixels. It matches the frames in the sprite sheet. */
export const TILE = 48;

/** The arena is 20 tiles wide and 12 tiles tall. Its outer ring of tiles is wall. */
export const ARENA_COLUMNS = 20;
export const ARENA_ROWS = 12;

/**
 * The logical size of the game. The engine always works in these units and
 * scales the canvas to fit the window.
 */
export const GAME_WIDTH = ARENA_COLUMNS * TILE;
export const GAME_HEIGHT = ARENA_ROWS * TILE;

export const PLAYER_RADIUS = 16;
/** Pixels per second. */
export const PLAYER_SPEED = 220;
