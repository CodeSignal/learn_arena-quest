import { Actor, CollisionType, vec } from 'excalibur';
import { ENEMY_HEALTH, ENEMY_RADIUS, ENEMY_SPEED } from './config.js';
import { enemyGroup } from './groups.js';
import { enemyWalk } from './sprites.js';

/** Walks straight at its target. */
export class Enemy extends Actor {
  private health = ENEMY_HEALTH;

  constructor(
    x: number,
    y: number,
    private readonly target: Actor,
  ) {
    super({
      name: 'enemy',
      pos: vec(x, y),
      radius: ENEMY_RADIUS,
      z: 1,
      collisionType: CollisionType.Active,
      collisionGroup: enemyGroup,
    });
  }

  override onInitialize(): void {
    this.graphics.use(enemyWalk());
  }

  override onPreUpdate(): void {
    const toTarget = this.target.pos.sub(this.pos);
    if (toTarget.magnitude < 1) {
      this.vel = vec(0, 0);
      return;
    }
    this.vel = toTarget.normalize().scale(ENEMY_SPEED);
    this.graphics.flipHorizontal = toTarget.x < 0;
  }

  /** Returns true when this hit defeats the enemy. */
  takeDamage(amount: number): boolean {
    this.health -= amount;
    return this.health <= 0;
  }
}
