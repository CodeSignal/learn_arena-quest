import { Actor, Circle, CollisionType, Color, type Engine, vec } from 'excalibur';
import { ATTACK_RADIUS, ATTACK_SECONDS } from './config.js';
import { Enemy } from './enemy.js';
import { attackGroup } from './groups.js';

/**
 * The player's attack: a circle that exists for a moment and reports each
 * enemy it overlaps. Passive actors detect overlaps without pushing anything.
 */
export class Attack extends Actor {
  private secondsLeft = ATTACK_SECONDS;

  constructor(
    x: number,
    y: number,
    private readonly onHit: (enemy: Enemy) => void,
  ) {
    super({
      name: 'attack',
      pos: vec(x, y),
      radius: ATTACK_RADIUS,
      z: 3,
      collisionType: CollisionType.Passive,
      collisionGroup: attackGroup,
    });
  }

  override onInitialize(): void {
    this.graphics.use(
      new Circle({ radius: ATTACK_RADIUS, color: Color.fromRGB(255, 220, 102, 0.4) }),
    );
    // "collisionstart" fires once for each enemy, when the overlap begins.
    this.on('collisionstart', (event) => {
      if (event.other.owner instanceof Enemy) {
        this.onHit(event.other.owner);
      }
    });
  }

  override onPreUpdate(_engine: Engine, elapsedMs: number): void {
    this.secondsLeft -= elapsedMs / 1000;
    if (this.secondsLeft <= 0) {
      this.kill();
    }
  }
}
