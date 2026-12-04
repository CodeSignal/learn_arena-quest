import {
  applyUpgrade,
  createWorld,
  step,
  type GameplayConfig,
  type Rng,
  type World,
} from '@arena-quest/game-core';

export interface RoundOptions {
  config: GameplayConfig;
  /** Weapons bought at the base. */
  weapons: string[];
  /** Permanent upgrade levels. */
  meta: Record<string, number>;
  /** How well this player plays, 0 to 1. */
  skill: number;
  /** Decides which upgrade is picked at a level-up. */
  choices: Rng;
  /** When set, the player closes the game this many seconds into the round. */
  abandonAfterSeconds?: number;
  playerId: string;
  sessionId: string;
}

/** A coarser step than the browser's 60 a second: three times faster, same rules. */
const STEP_SECONDS = 1 / 30;
/** No round is allowed to run longer than this. */
const MAX_ROUND_SECONDS = 900;

/**
 * Plays one round with the real game rules and a scripted player. The player
 * auto-attacks and backs away from the nearest enemy once it is close; a more
 * skilled player starts backing away sooner and dashes out of trouble. The
 * returned world holds the round's result and every event it produced.
 */
export function playRound(options: RoundOptions): World {
  const world = createWorld(options.config, options.weapons, {
    meta: options.meta,
    playerId: options.playerId,
    sessionId: options.sessionId,
  });
  const skill = Math.min(1, Math.max(0, options.skill));
  const retreatDistance = 110 * skill;
  const stopAt = Math.min(MAX_ROUND_SECONDS, options.abandonAfterSeconds ?? MAX_ROUND_SECONDS);

  while (world.phase === 'playing' && world.elapsedSeconds < stopAt) {
    if (world.awaitingUpgrade) {
      const pick =
        world.upgradeChoices[Math.floor(options.choices() * world.upgradeChoices.length)];
      if (!pick) {
        break;
      }
      applyUpgrade(world, pick);
      continue;
    }
    let aimX = 0;
    let aimY = 0;
    let nearest = Infinity;
    for (const enemy of world.enemies) {
      const dx = enemy.x - world.player.x;
      const dy = enemy.y - world.player.y;
      const distance = Math.hypot(dx, dy);
      if (distance < nearest) {
        nearest = distance;
        aimX = dx;
        aimY = dy;
      }
    }
    let moveX = 0;
    let moveY = 0;
    if (nearest < retreatDistance) {
      // Away from the enemy, with a pull toward the middle so walls do not trap.
      moveX = -aimX + (world.config.arenaWidth / 2 - world.player.x) * 0.02;
      moveY = -aimY + (world.config.arenaHeight / 2 - world.player.y) * 0.02;
    }
    step(world, STEP_SECONDS, {
      moveX,
      moveY,
      aimX,
      aimY,
      attack: false,
      autoAttack: true,
      pauseToggle: false,
      dash: skill > 0.5 && nearest < 40,
    });
  }
  return world;
}
