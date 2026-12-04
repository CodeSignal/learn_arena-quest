import type { EnemyKind } from '@arena-quest/game-core';
import {
  Actor,
  Canvas,
  CircleCollider,
  CollisionType,
  Color,
  CompositeCollider,
  PolygonCollider,
  vec,
} from 'excalibur';
import { enemyGroup, pickupGroup, playerGroup, sensorGroup, shotGroup } from './groups.js';
import {
  bruteAnim,
  chaserAnim,
  dartSprite,
  gemAnim,
  healthPackSprite,
  orbSprite,
  playerIdle,
  playerWalkAnim,
  swarmAnim,
} from './sprites.js';

const FACE_DEADZONE = 0.05;

export function faceHorizontal(actor: Actor, dirX: number): void {
  if (dirX > FACE_DEADZONE) {
    actor.graphics.flipHorizontal = false;
  } else if (dirX < -FACE_DEADZONE) {
    actor.graphics.flipHorizontal = true;
  }
}

export function playerActor(x: number, y: number, radius: number): Actor {
  const actor = new Actor({
    name: 'player',
    pos: vec(x, y),
    radius,
    z: 2,
    collisionType: CollisionType.Active,
    collisionGroup: playerGroup,
  });
  actor.body.useGravity = false;
  const walk = playerWalkAnim();
  walk.scale = vec(1.1, 1.1);
  actor.graphics.use(walk);
  if (playerIdle) {
    const idle = playerIdle.clone();
    idle.scale = vec(1.1, 1.1);
    actor.graphics.add('idle', idle);
  }
  return actor;
}

export function enemyActor(kind: EnemyKind, x: number, y: number, radius: number): Actor {
  const actor =
    kind === 'brute' || kind === 'elite'
      ? new Actor({
          name: `enemy-${kind}`,
          pos: vec(x, y),
          width: radius * 2,
          height: radius * 2,
          collisionType: CollisionType.Active,
          collisionGroup: enemyGroup,
        })
      : new Actor({
          name: `enemy-${kind}`,
          pos: vec(x, y),
          radius,
          collisionType: CollisionType.Active,
          collisionGroup: enemyGroup,
        });
  actor.body.useGravity = false;
  const graphic =
    kind === 'brute' || kind === 'elite'
      ? bruteAnim()
      : kind === 'swarm'
        ? swarmAnim()
        : chaserAnim();
  const scale = kind === 'swarm' ? 0.95 : kind === 'brute' ? 1.15 : kind === 'elite' ? 1.7 : 1.05;
  graphic.scale = vec(scale, scale);
  if (kind === 'elite') {
    graphic.tint = Color.fromHex('#FF8E5B');
    actor.z = 1;
  }
  actor.graphics.use(graphic);
  return actor;
}

export function gemActor(x: number, y: number, radius: number): Actor {
  const actor = new Actor({
    name: 'pickup',
    pos: vec(x, y),
    radius,
    z: 1,
    collisionType: CollisionType.Passive,
    collisionGroup: pickupGroup,
  });
  actor.body.useGravity = false;
  const gem = gemAnim();
  gem.scale = vec(1, 1);
  actor.graphics.use(gem);
  return actor;
}

export function healthPackActor(x: number, y: number, radius: number): Actor {
  const actor = new Actor({
    name: 'pickup',
    pos: vec(x, y),
    radius,
    z: 1,
    collisionType: CollisionType.Passive,
    collisionGroup: pickupGroup,
  });
  actor.body.useGravity = false;
  const pack = healthPackSprite.clone();
  pack.scale = vec(1.1, 1.1);
  actor.graphics.use(pack);
  return actor;
}

export function coneActor(): Actor {
  const actor = new Actor({
    name: 'cleave',
    z: 3,
    collisionType: CollisionType.Passive,
    collisionGroup: sensorGroup,
  });
  actor.body.useGravity = false;
  actor.graphics.opacity = 0;
  return actor;
}

export function setCleaveCollider(
  actor: Actor,
  innerRadius: number,
  points: { x: number; y: number }[],
): void {
  actor.collider.set(
    new CompositeCollider([
      new CircleCollider({ radius: innerRadius }),
      new PolygonCollider({ points: points.map((point) => vec(point.x, point.y)) }),
    ]),
  );
}

const bulletGraphic = new Canvas({
  width: 30,
  height: 10,
  cache: true,
  draw(ctx) {
    const trail = ctx.createLinearGradient(0, 0, 30, 0);
    trail.addColorStop(0, 'rgba(255, 220, 102, 0)');
    trail.addColorStop(0.7, 'rgba(255, 220, 102, 0.9)');
    trail.addColorStop(1, '#FFF3CC');
    ctx.fillStyle = trail;
    ctx.beginPath();
    ctx.roundRect(0, 2, 30, 6, 3);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(25, 5, 3, 0, Math.PI * 2);
    ctx.fill();
  },
});

/** A projectile. Blaster bullets are a bright streak; the dart keeps its sprite. */
export function shotActor(x: number, y: number, radius: number, weaponId: string): Actor {
  const actor = new Actor({
    name: 'shot',
    pos: vec(x, y),
    radius,
    collisionType: CollisionType.Passive,
    collisionGroup: shotGroup,
  });
  actor.body.useGravity = false;
  actor.z = 3;
  actor.graphics.use(weaponId === 'dart' ? dartSprite.clone() : bulletGraphic.clone());
  return actor;
}

export function orbActor(x: number, y: number, radius: number): Actor {
  const actor = new Actor({
    name: 'orbit',
    pos: vec(x, y),
    radius,
    collisionType: CollisionType.Passive,
    collisionGroup: sensorGroup,
  });
  actor.body.useGravity = false;
  actor.graphics.use(orbSprite.clone());
  return actor;
}

export function isEnemyActor(actor: Actor): boolean {
  return actor.name.startsWith('enemy-');
}

/**
 * A bar that floats above an enemy. Scale the fill's x from 0 to 1 to show
 * remaining health. `width` is in world pixels.
 */
export function healthBarActor(width: number): { frame: Actor; fill: Actor } {
  const tall = width >= 48;
  const frame = new Actor({
    name: 'health-bar',
    width: width + 2,
    height: tall ? 7 : 5,
    color: Color.fromHex('#060C1C'),
    z: 4,
    collisionType: CollisionType.PreventCollision,
  });
  const fill = new Actor({
    name: 'health-bar-fill',
    pos: vec(-width / 2, 0),
    anchor: vec(0, 0.5),
    width,
    height: tall ? 5 : 3,
    color: Color.fromHex('#FF3254'),
    z: 5,
    collisionType: CollisionType.PreventCollision,
  });
  frame.addChild(fill);
  return { frame, fill };
}
