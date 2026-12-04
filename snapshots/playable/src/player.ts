import { Actor, CollisionType, type Engine, Keys, vec } from 'excalibur';
import { ENEMY_CONTACT_DAMAGE, PLAYER_RADIUS, PLAYER_SPEED } from './config.js';
import { Enemy } from './enemy.js';
import { playerGroup } from './groups.js';
import { directionFromKeys, type Point, velocityInsideArena } from './movement.js';
import { playerIdle, playerWalk } from './sprites.js';
import { damagePlayer, type GameState, isInvulnerable } from './state.js';

export class Player extends Actor {
  /** The last direction the player moved in. Attacks go this way. */
  facing: Point = { x: 1, y: 0 };
  private moving = false;

  constructor(
    x: number,
    y: number,
    private readonly state: GameState,
  ) {
    super({
      name: 'player',
      pos: vec(x, y),
      radius: PLAYER_RADIUS,
      z: 2,
      // Active actors block each other, so enemies cannot walk through the player.
      collisionType: CollisionType.Active,
      collisionGroup: playerGroup,
    });
  }

  override onInitialize(): void {
    this.graphics.add('idle', playerIdle());
    this.graphics.add('walk', playerWalk());
    this.graphics.use('idle');

    // This fires on every frame an enemy is touching the player. The state
    // decides whether the hit counts, so standing in a crowd hurts at a steady
    // rate and not once per frame.
    this.on('postcollision', (event) => {
      if (event.other.owner instanceof Enemy) {
        damagePlayer(this.state, ENEMY_CONTACT_DAMAGE);
      }
    });
  }

  /** Runs every frame, before Excalibur moves the actor. `elapsedMs` is the frame's length. */
  override onPreUpdate(engine: Engine, elapsedMs: number): void {
    const keyboard = engine.input.keyboard;
    const direction = directionFromKeys({
      left: keyboard.isHeld(Keys.A) || keyboard.isHeld(Keys.Left),
      right: keyboard.isHeld(Keys.D) || keyboard.isHeld(Keys.Right),
      up: keyboard.isHeld(Keys.W) || keyboard.isHeld(Keys.Up),
      down: keyboard.isHeld(Keys.S) || keyboard.isHeld(Keys.Down),
    });

    // Velocity is in pixels per second. Excalibur multiplies it by the time
    // since the last frame, so the speed is the same at any frame rate. The
    // velocity is shortened when the move would end inside a wall.
    const velocity = velocityInsideArena(
      { x: this.pos.x, y: this.pos.y },
      { x: direction.x * PLAYER_SPEED, y: direction.y * PLAYER_SPEED },
      PLAYER_RADIUS,
      elapsedMs / 1000,
    );
    this.vel = vec(velocity.x, velocity.y);

    const moving = direction.x !== 0 || direction.y !== 0;
    if (moving) {
      this.facing = direction;
    }
    if (moving !== this.moving) {
      this.moving = moving;
      this.graphics.use(moving ? 'walk' : 'idle');
    }
    // The sheet faces right. Flip it when moving left, and keep the last
    // facing when moving straight up or down.
    if (direction.x !== 0) {
      this.graphics.flipHorizontal = direction.x < 0;
    }
    // Fade the player while they cannot be hurt.
    this.graphics.opacity = isInvulnerable(this.state) ? 0.5 : 1;
  }
}
