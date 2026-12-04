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

/** Survive this long to win the round. */
export const ROUND_SECONDS = 60;
/** The same seed always produces the same enemy spawn positions. */
export const SEED = 1;

export const PLAYER_RADIUS = 16;
/** Pixels per second. */
export const PLAYER_SPEED = 220;
export const PLAYER_MAX_HEALTH = 100;
/** After taking damage the player cannot be hurt again for this long. */
export const INVULNERABLE_SECONDS = 0.6;

/** The attack is a short-lived circle in front of the player. */
export const ATTACK_DAMAGE = 20;
export const ATTACK_COOLDOWN_SECONDS = 0.45;
export const ATTACK_RADIUS = 38;
/** How far in front of the player the attack is centered. */
export const ATTACK_REACH = 34;
/** How long the attack stays in the world. */
export const ATTACK_SECONDS = 0.12;

export const ENEMY_RADIUS = 14;
export const ENEMY_SPEED = 80;
export const ENEMY_HEALTH = 40;
export const ENEMY_CONTACT_DAMAGE = 10;
/** One enemy appears every this many seconds. */
export const SPAWN_INTERVAL_SECONDS = 1.4;
/** Enemies never appear closer to the player than this. */
export const SPAWN_MIN_DISTANCE = 220;

export const COIN_RADIUS = 12;
export const SCORE_PER_KILL = 10;
export const SCORE_PER_COIN = 5;
export const XP_PER_COIN = 5;
