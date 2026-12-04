import {
  Actor,
  Canvas,
  CollisionType,
  Color,
  EmitterType,
  Engine,
  Font,
  ParticleEmitter,
  ScreenElement,
  Text,
  vec,
} from 'excalibur';

export function drawCone(
  actor: Actor,
  range: number,
  coneDegrees: number,
  innerRadius: number,
): void {
  const half = (coneDegrees / 2) * (Math.PI / 180);
  const size = Math.ceil(Math.max(range, innerRadius) * 2);
  actor.graphics.use(
    new Canvas({
      width: size,
      height: size,
      cache: true,
      draw(ctx) {
        ctx.translate(size / 2, size / 2);
        ctx.fillStyle = '#64D3FF';
        ctx.beginPath();
        ctx.arc(0, 0, innerRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, range, -half, half);
        ctx.closePath();
        ctx.fill();
      },
    }),
  );
  actor.graphics.opacity = 0.35;
}

export function createBurstEmitter(): ParticleEmitter {
  const emitter = new ParticleEmitter({
    emitterType: EmitterType.Circle,
    radius: 10,
    emitRate: 0,
    isEmitting: false,
    particle: {
      beginColor: Color.fromHex('#FFD133'),
      endColor: Color.fromHex('#FF7232'),
      minSpeed: 40,
      maxSpeed: 160,
      life: 280,
      fade: true,
      minSize: 2,
      maxSize: 5,
    },
  });
  emitter.body.collisionType = CollisionType.PreventCollision;
  return emitter;
}

export function spawnDamageFloater(
  engine: Engine,
  worldX: number,
  worldY: number,
  amount: number,
): void {
  const screen = engine.screen.worldToScreenCoordinates(vec(worldX, worldY));
  const floater = new ScreenElement({
    name: 'floater',
    pos: screen,
    z: 20,
  });
  floater.graphics.use(
    new Text({
      text: `-${String(amount)}`,
      font: new Font({ size: 14, family: 'sans-serif', color: Color.fromHex('#FFDC66') }),
    }),
  );
  let life = 550;
  floater.on('preupdate', (event) => {
    life -= event.elapsed;
    floater.pos.y -= (48 * event.elapsed) / 1000;
    floater.graphics.opacity = Math.max(0, life / 550);
    if (life <= 0) {
      floater.kill();
    }
  });
  engine.currentScene.add(floater);
}

export function spawnHealFloater(
  engine: Engine,
  worldX: number,
  worldY: number,
  amount: number,
): void {
  const screen = engine.screen.worldToScreenCoordinates(vec(worldX, worldY));
  const floater = new ScreenElement({
    name: 'floater',
    pos: screen,
    z: 20,
  });
  floater.graphics.use(
    new Text({
      text: `+${String(amount)}`,
      font: new Font({ size: 14, family: 'sans-serif', color: Color.fromHex('#4DD99B') }),
    }),
  );
  let life = 550;
  floater.on('preupdate', (event) => {
    life -= event.elapsed;
    floater.pos.y -= (48 * event.elapsed) / 1000;
    floater.graphics.opacity = Math.max(0, life / 550);
    if (life <= 0) {
      floater.kill();
    }
  });
  engine.currentScene.add(floater);
}

const AIM_INNER = 26;
const AIM_OUTER = 130;

/** The wedge in front of the avatar that shows where shots will go. */
export function aimArcActor(): Actor {
  const actor = new Actor({ name: 'aim-arc', z: 1, collisionType: CollisionType.PreventCollision });
  actor.body.useGravity = false;
  return actor;
}

/** Redraws the aim wedge for a total spread, in degrees, between the outer bullets. */
export function drawAimArc(actor: Actor, spreadDegrees: number): void {
  const half = ((spreadDegrees / 2 + 13) * Math.PI) / 180;
  const size = AIM_OUTER * 2;
  actor.graphics.use(
    new Canvas({
      width: size,
      height: size,
      cache: true,
      draw(ctx) {
        ctx.translate(AIM_OUTER, AIM_OUTER);
        const fade = ctx.createRadialGradient(0, 0, AIM_INNER, 0, 0, AIM_OUTER);
        fade.addColorStop(0, 'rgba(144, 183, 255, 0.5)');
        fade.addColorStop(0.6, 'rgba(144, 183, 255, 0.14)');
        fade.addColorStop(1, 'rgba(144, 183, 255, 0)');
        ctx.fillStyle = fade;
        ctx.beginPath();
        ctx.arc(0, 0, AIM_OUTER, -half, half);
        ctx.arc(0, 0, AIM_INNER, half, -half, true);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(210, 226, 255, 0.95)';
        ctx.lineWidth = 2.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, 0, AIM_INNER + 8, -half, half);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(AIM_INNER + 16, -5);
        ctx.lineTo(AIM_INNER + 23, 0);
        ctx.lineTo(AIM_INNER + 16, 5);
        ctx.stroke();
      },
    }),
  );
}

/** A ring that marks the pointer in the world. */
export function reticleActor(): Actor {
  const actor = new Actor({ name: 'reticle', z: 6, collisionType: CollisionType.PreventCollision });
  actor.body.useGravity = false;
  actor.graphics.use(
    new Canvas({
      width: 30,
      height: 30,
      cache: true,
      draw(ctx) {
        ctx.translate(15, 15);
        ctx.strokeStyle = 'rgba(255, 209, 51, 0.95)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        for (const [x, y] of [
          [0, -1],
          [1, 0],
          [0, 1],
          [-1, 0],
        ] as const) {
          ctx.moveTo(x * 11, y * 11);
          ctx.lineTo(x * 14, y * 14);
        }
        ctx.stroke();
        ctx.fillStyle = 'rgba(255, 209, 51, 0.95)';
        ctx.beginPath();
        ctx.arc(0, 0, 1.5, 0, Math.PI * 2);
        ctx.fill();
      },
    }),
  );
  return actor;
}

/** The standing outline of the cleave's reach, shown while the cleave is equipped. */
export function cleaveReachActor(): Actor {
  const actor = new Actor({
    name: 'cleave-reach',
    z: 1,
    collisionType: CollisionType.PreventCollision,
  });
  actor.body.useGravity = false;
  return actor;
}

export function drawCleaveReach(actor: Actor, range: number, coneDegrees: number): void {
  const half = ((coneDegrees / 2) * Math.PI) / 180;
  const size = Math.ceil(range * 2 + 8);
  actor.graphics.use(
    new Canvas({
      width: size,
      height: size,
      cache: true,
      draw(ctx) {
        ctx.translate(size / 2, size / 2);
        ctx.fillStyle = 'rgba(100, 211, 255, 0.08)';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, range, -half, half);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(100, 211, 255, 0.9)';
        ctx.lineWidth = 2;
        ctx.setLineDash([7, 6]);
        ctx.beginPath();
        ctx.arc(0, 0, range, -half, half);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(100, 211, 255, 0.45)';
        for (const angle of [-half, half]) {
          ctx.beginPath();
          ctx.moveTo(Math.cos(angle) * range * 0.45, Math.sin(angle) * range * 0.45);
          ctx.lineTo(Math.cos(angle) * range, Math.sin(angle) * range);
          ctx.stroke();
        }
      },
    }),
  );
}

/** The bright crescent left by a cleave swing. Fade it by lowering the opacity. */
export function drawCleaveSlash(actor: Actor, range: number, coneDegrees: number): void {
  const half = ((coneDegrees / 2) * Math.PI) / 180;
  const size = Math.ceil(range * 2 + 16);
  actor.graphics.use(
    new Canvas({
      width: size,
      height: size,
      cache: true,
      draw(ctx) {
        ctx.translate(size / 2, size / 2);
        const glow = ctx.createRadialGradient(0, 0, range * 0.45, 0, 0, range);
        glow.addColorStop(0, 'rgba(100, 211, 255, 0)');
        glow.addColorStop(0.75, 'rgba(162, 229, 255, 0.55)');
        glow.addColorStop(1, 'rgba(240, 251, 255, 0.95)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, range, -half, half);
        ctx.arc(0, 0, range * 0.45, half, -half, true);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#F0FBFF';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, 0, range, -half, half);
        ctx.stroke();
      },
    }),
  );
}
