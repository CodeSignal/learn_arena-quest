import { Actor, type Engine, Keys, vec } from 'excalibur';
import { PLAYER_RADIUS, PLAYER_SPEED } from './config.js';
import { directionFromKeys, velocityInsideArena } from './movement.js';
import { playerIdle, playerWalk } from './sprites.js';

export class Player extends Actor {
  private moving = false;

  constructor(x: number, y: number) {
    super({ name: 'player', pos: vec(x, y), radius: PLAYER_RADIUS, z: 2 });
  }

  override onInitialize(): void {
    this.graphics.add('idle', playerIdle());
    this.graphics.add('walk', playerWalk());
    this.graphics.use('idle');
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
    if (moving !== this.moving) {
      this.moving = moving;
      this.graphics.use(moving ? 'walk' : 'idle');
    }
    // The sheet faces right. Flip it when moving left, and keep the last
    // facing when moving straight up or down.
    if (direction.x !== 0) {
      this.graphics.flipHorizontal = direction.x < 0;
    }
  }
}
