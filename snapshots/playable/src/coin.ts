import { Actor, CollisionType, vec } from 'excalibur';
import { COIN_RADIUS } from './config.js';
import { coinGroup } from './groups.js';
import { Player } from './player.js';
import { coinSpin } from './sprites.js';

/** Dropped by a defeated enemy and picked up by walking over it. */
export class Coin extends Actor {
  private collected = false;

  constructor(
    x: number,
    y: number,
    private readonly onCollect: () => void,
  ) {
    super({
      name: 'coin',
      pos: vec(x, y),
      radius: COIN_RADIUS,
      z: 1,
      collisionType: CollisionType.Passive,
      collisionGroup: coinGroup,
    });
  }

  override onInitialize(): void {
    this.graphics.use(coinSpin());
    this.on('collisionstart', (event) => {
      // The flag makes sure a coin is awarded exactly once, even if two
      // collisions are reported before the coin is removed.
      if (this.collected || !(event.other.owner instanceof Player)) {
        return;
      }
      this.collected = true;
      this.onCollect();
      this.kill();
    });
  }
}
