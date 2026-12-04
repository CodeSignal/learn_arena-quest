import {
  applyContactDamage,
  applyUpgrade,
  applyWeaponHit,
  cleaveSectorPoints,
  collectPickup,
  createWorld,
  currentWave,
  intendedVelocity,
  isSpawning,
  orbitPositions,
  playerVelocity,
  removeProjectile,
  step,
  surgeMinutes,
  weaponById,
  type SimInput,
  type World,
} from '@arena-quest/game-core';
import {
  Actor,
  BoundingBox,
  CollisionStartEvent,
  CollisionType,
  Engine,
  Entity,
  Keys,
  Scene,
  TileMap,
  vec,
  Vector,
} from 'excalibur';
import {
  coneActor,
  enemyActor,
  faceHorizontal,
  gemActor,
  healthBarActor,
  healthPackActor,
  isEnemyActor,
  orbActor,
  playerActor,
  setCleaveCollider,
  shotActor,
} from './actors.js';
import {
  aimArcActor,
  cleaveReachActor,
  createBurstEmitter,
  drawAimArc,
  drawCleaveReach,
  drawCleaveSlash,
  drawCone,
  reticleActor,
  spawnDamageFloater,
  spawnHealFloater,
} from './combat-fx.js';
import { newId } from './ids.js';
import { bindOverlay, choiceIndexFromKey, type OverlayScreen } from './overlay.js';
import { applyServerBalance, type GameShell } from './shell.js';
import type { SubmitOutcome } from '@arena-quest/contracts';
import { analyticsEvent, exposureEvents, runReport } from './liveops.js';
import { loadPendingRuns, savePendingRuns, saveProfile } from './storage.js';
import { createArenaTileMap, snapToWalkable } from './tilemap.js';

declare global {
  interface Window {
    __arena?: { ready: boolean; world?: World; scene?: ArenaScene };
  }
}

const AIM_DEADZONE = 4;
/** How long the cleave's swing crescent stays on screen. */
const SLASH_MS = 240;

/**
 * Movement comes from WASD or the arrow keys. Aim follows the mouse; with no
 * pointer on the canvas it locks to the nearest enemy so the keyboard alone works.
 */
function readMove(
  engine: Engine,
  world: World,
  pointerScreen: Vector | undefined,
): { moveX: number; moveY: number; aimX: number; aimY: number } {
  const keys = engine.input.keyboard;
  let moveX = 0;
  let moveY = 0;
  if (keys.isHeld(Keys.Left) || keys.isHeld(Keys.A)) {
    moveX -= 1;
  }
  if (keys.isHeld(Keys.Right) || keys.isHeld(Keys.D)) {
    moveX += 1;
  }
  if (keys.isHeld(Keys.Up) || keys.isHeld(Keys.W)) {
    moveY -= 1;
  }
  if (keys.isHeld(Keys.Down) || keys.isHeld(Keys.S)) {
    moveY += 1;
  }
  let aimX = 0;
  let aimY = 0;
  if (pointerScreen) {
    const pointer = engine.screen.screenToWorldCoordinates(pointerScreen);
    const dx = pointer.x - world.player.x;
    const dy = pointer.y - world.player.y;
    if (Math.hypot(dx, dy) > AIM_DEADZONE) {
      aimX = dx;
      aimY = dy;
    }
  } else {
    let best = Number.POSITIVE_INFINITY;
    for (const enemy of world.enemies) {
      const distance = Math.hypot(enemy.x - world.player.x, enemy.y - world.player.y);
      if (distance < best) {
        best = distance;
        aimX = enemy.x - world.player.x;
        aimY = enemy.y - world.player.y;
      }
    }
  }
  return { moveX, moveY, aimX, aimY };
}

function asActor(entity: Entity | undefined): Actor | undefined {
  return entity instanceof Actor ? entity : undefined;
}

export class ArenaScene extends Scene {
  private readonly overlay: ReturnType<typeof bindOverlay>;
  private sim: World | undefined;
  private tiles: TileMap | undefined;
  private playerActor: Actor | undefined;
  private cone: Actor | undefined;
  private aimArc: Actor | undefined;
  private aimSpread = -1;
  private wasSpawning = true;
  private wasSurging = false;
  private cleaveReach: Actor | undefined;
  private slash: Actor | undefined;
  private slashLife = 0;
  private readonly lastEnemyPos = new Map<number, Vector>();
  private readonly steerUntil = new Map<number, number>();
  private reticle: Actor | undefined;
  private hurtbox: Actor | undefined;
  private readonly enemyActors = new Map<number, Actor>();
  private readonly pickupActors = new Map<number, Actor>();
  private readonly shotActors = new Map<number, Actor>();
  private readonly orbActors: Actor[] = [];
  private readonly knockback = new WeakMap<Actor, Vector>();
  private screen: OverlayScreen = 'hud';
  private pointerScreen: Vector | undefined;
  private readonly healthBars = new Map<number, { frame: Actor; fill: Actor; max: number }>();
  private lastFlashUntil = 0;
  private lastWaveSecond = -1;
  /** How many of the round's events have been handed to analytics. */
  private eventsSent = 0;
  private readonly burst = createBurstEmitter();

  constructor(private readonly shell: GameShell) {
    super();
    this.overlay = shell.overlay;
  }

  override onInitialize(engine: Engine): void {
    engine.canvas.tabIndex = 0;
    document.getElementById('resume-button')?.addEventListener('click', () => {
      this.togglePause();
    });
    document.getElementById('hud-pause')?.addEventListener('click', () => {
      if (this.screen === 'hud') {
        this.togglePause();
      }
    });
    engine.input.pointers.on('move', (event) => {
      this.pointerScreen = event.screenPos.clone();
    });
    document.getElementById('upgrade-choices')?.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target.closest('button') : null;
      const index = Number(target?.dataset.choice ?? Number.NaN);
      if (Number.isInteger(index)) {
        this.chooseUpgrade(index);
      }
    });
    this.add(this.burst);
  }

  override onActivate(): void {
    this.startRound(this.engine);
  }

  override onDeactivate(): void {
    this.lastWaveSecond = -1;
    this.camera.clearAllStrategies();
    this.clearActors();
    this.tiles?.kill();
    this.tiles = undefined;
    this.sim = undefined;
  }

  override onPreUpdate(engine: Engine, elapsedMs: number): void {
    const keys = engine.input.keyboard;
    if (!this.sim || !this.playerActor) {
      return;
    }
    if (this.screen === 'pause' && keys.wasPressed(Keys.Enter)) {
      this.togglePause();
      return;
    }
    if (this.screen === 'upgrade') {
      const chosen = this.readUpgrade(keys);
      if (chosen !== undefined) {
        this.chooseUpgrade(chosen);
      }
      return;
    }
    if (
      (keys.wasPressed(Keys.P) || keys.wasPressed(Keys.Escape)) &&
      (this.screen === 'hud' || this.screen === 'pause')
    ) {
      this.togglePause();
    }
    if (this.screen !== 'hud') {
      this.zeroVelocities();
      return;
    }
    const move = readMove(engine, this.sim, this.pointerScreen);
    const input: SimInput = {
      moveX: move.moveX,
      moveY: move.moveY,
      aimX: move.aimX,
      aimY: move.aimY,
      attack: engine.input.pointers.isDown(0),
      autoAttack: true,
      dash:
        keys.wasPressed(Keys.Space) ||
        keys.wasPressed(Keys.ShiftLeft) ||
        keys.wasPressed(Keys.ShiftRight),
      pauseToggle: false,
    };
    const dashReadyAt = this.sim.player.dashReadyAt;
    step(this.sim, elapsedMs / 1000, input);
    if (this.sim.player.dashReadyAt !== dashReadyAt) {
      this.burst.pos = this.playerActor.pos.clone();
      this.burst.emitParticles(8);
      this.shell.audio.playDash();
    }
    const velocity = playerVelocity(this.sim, move.moveX, move.moveY);
    this.playerActor.vel = vec(velocity.x, velocity.y);
    this.playerActor.rotation = 0;
    faceHorizontal(this.playerActor, this.sim.player.facingX);
    this.driveEnemies(elapsedMs / 1000);
    this.drivePickups();
    this.syncNewActors();
    this.driveShots();
    this.syncCleave();
    this.syncOrbs();
    const wave = currentWave(this.sim);
    if (this.lastWaveSecond >= 0 && wave.atSecond !== this.lastWaveSecond) {
      this.shell.audio.playWaveStart();
    }
    this.lastWaveSecond = wave.atSecond;
    const spawning = isSpawning(this.sim);
    if (this.wasSpawning && !spawning && this.sim.enemies.length > 0) {
      this.shell.audio.playArenaClear();
    }
    this.wasSpawning = spawning;
    const surging = surgeMinutes(this.sim) > 0;
    if (surging && !this.wasSurging) {
      this.shell.audio.playArenaClear();
      this.camera.shake(6, 6, 300);
    }
    this.wasSurging = surging;

    if (this.sim.awaitingUpgrade) {
      if ((this.screen as OverlayScreen) !== 'upgrade') {
        this.shell.audio.playLevelUp();
      }
      this.screen = 'upgrade';
      this.overlay.renderUpgradeChoices(this.sim);
      this.overlay.show('upgrade');
      this.zeroVelocities();
    }
  }

  /**
   * Hands the events the game rules have produced since last time to the
   * analytics port. It only queues them; sending happens off the game loop.
   */
  private trackNewEvents(): void {
    if (!this.sim || this.eventsSent >= this.sim.events.length) {
      return;
    }
    const context = {
      playerId: this.shell.profile.playerId,
      ...(this.sim.sessionId === undefined ? {} : { sessionId: this.sim.sessionId }),
      at: new Date(),
    };
    for (const event of this.sim.events.slice(this.eventsSent)) {
      this.shell.services.analytics.track(analyticsEvent(event, context));
    }
    this.eventsSent = this.sim.events.length;
  }

  override onPostUpdate(engine: Engine): void {
    this.trackNewEvents();
    if (!this.sim || !this.playerActor || this.screen !== 'hud') {
      return;
    }
    this.sim.player.x = this.playerActor.pos.x;
    this.sim.player.y = this.playerActor.pos.y;
    this.playerActor.graphics.opacity =
      this.sim.elapsedSeconds < this.sim.player.invulnerableUntil ? 0.45 : 1;
    for (const [id, actor] of this.enemyActors) {
      const enemy = this.sim.enemies.find((item) => item.id === id);
      if (enemy) {
        enemy.x = actor.pos.x;
        enemy.y = actor.pos.y;
      }
    }
    for (const [id, actor] of this.pickupActors) {
      const pickup = this.sim.pickups.find((item) => item.id === id);
      if (pickup) {
        pickup.x = actor.pos.x;
        pickup.y = actor.pos.y;
      } else {
        actor.kill();
        this.pickupActors.delete(id);
      }
    }
    for (const [id, actor] of this.shotActors) {
      const shot = this.sim.projectiles.find((item) => item.id === id);
      if (shot) {
        shot.x = actor.pos.x;
        shot.y = actor.pos.y;
      }
    }
    this.syncAim(engine);
    this.overlay.renderHud(this.sim);
    this.publishWorld();
    if (this.sim.phase === 'survived' || this.sim.phase === 'defeated') {
      this.finishRound(engine);
    }
  }

  private readUpgrade(keys: Engine['input']['keyboard']): number | undefined {
    for (const code of ['Digit1', 'Digit2', 'Digit3', 'Numpad1', 'Numpad2', 'Numpad3']) {
      if (keys.wasPressed(code as Keys)) {
        return choiceIndexFromKey(code);
      }
    }
    return undefined;
  }

  private startRound(engine: Engine): void {
    this.shell.audio.setMusic('arena');
    const config = this.shell.seedPinned
      ? this.shell.baseConfig
      : { ...this.shell.baseConfig, seed: Math.floor(Math.random() * 0xffffffff) };
    const sessionId = newId();
    this.sim = createWorld(config, this.shell.profile.equippedWeapons, {
      meta: this.shell.profile.metaUpgrades,
      playerId: this.shell.profile.playerId,
      sessionId,
    });
    this.sim.physicsOwner = 'engine';
    this.eventsSent = 0;
    const { analytics, flags } = this.shell.services;
    for (const exposure of exposureEvents(flags, {
      playerId: this.shell.profile.playerId,
      sessionId,
      at: new Date(),
    })) {
      analytics.track(exposure);
    }
    this.lastWaveSecond = currentWave(this.sim).atSecond;
    this.clearActors();
    this.tiles?.kill();
    this.tiles = createArenaTileMap(this.sim.config, this.sim.layout);
    this.add(this.tiles);
    const spawn = snapToWalkable(
      this.tiles,
      this.sim.player.x,
      this.sim.player.y,
      this.sim.player.radius,
    );
    this.sim.player.x = spawn.x;
    this.sim.player.y = spawn.y;
    this.playerActor = playerActor(spawn.x, spawn.y, this.sim.player.radius);
    this.playerActor.on('postcollision', (event) => {
      this.onPlayerCollision(event.other.owner);
    });
    this.playerActor.on('collisionstart', (event) => {
      this.onPlayerCollisionStart(event);
    });
    this.add(this.playerActor);
    this.cone = coneActor();
    this.cone.body.collisionType = CollisionType.PreventCollision;
    this.add(this.cone);
    this.aimArc = aimArcActor();
    this.aimSpread = -1;
    this.wasSpawning = true;
    this.wasSurging = false;
    this.add(this.aimArc);
    this.reticle = reticleActor();
    this.reticle.graphics.opacity = 0;
    this.add(this.reticle);
    this.cleaveReach = undefined;
    this.slashLife = 0;
    this.lastEnemyPos.clear();
    this.steerUntil.clear();
    this.overlay.renderLoadout(this.sim);
    this.camera.clearAllStrategies();
    this.camera.strategy.lockToActor(this.playerActor);
    this.camera.strategy.limitCameraBounds(
      new BoundingBox(0, 0, this.sim.config.arenaWidth, this.sim.config.arenaHeight),
    );
    this.screen = 'hud';
    this.lastFlashUntil = 0;
    this.overlay.show('hud');
    this.overlay.renderHud(this.sim);
    this.publishWorld();
    this.overlay.aliasInput.blur();
    engine.canvas.focus();
  }

  private togglePause(): void {
    if (!this.sim || this.sim.phase === 'survived' || this.sim.phase === 'defeated') {
      return;
    }
    this.shell.audio.playPause();
    step(this.sim, 0, { moveX: 0, moveY: 0, attack: false, pauseToggle: true });
    this.screen = this.sim.phase === 'paused' ? 'pause' : 'hud';
    this.overlay.show(this.screen === 'pause' ? 'pause' : 'hud');
    if (this.screen === 'hud') {
      document.getElementById('game-canvas')?.focus();
    } else {
      this.zeroVelocities();
    }
  }

  private chooseUpgrade(index: number): void {
    const upgrade = this.sim?.upgradeChoices[index];
    if (!this.sim || !upgrade || this.screen !== 'upgrade') {
      return;
    }
    this.shell.audio.playUpgradeSelect();
    applyUpgrade(this.sim, upgrade);
    this.screen = 'hud';
    this.overlay.show('hud');
    document.getElementById('game-canvas')?.focus();
  }

  private finishRound(engine: Engine): void {
    if (!this.sim) {
      return;
    }
    const won = this.sim.phase === 'survived';
    this.shell.audio.playGameOver(won);
    if (!won) {
      this.shell.audio.playPlayerDeath();
    }
    this.shell.profile.displayName = this.shell.displayName;
    this.shell.profile.totalSessions += 1;
    this.shell.profile.lifetimeCoins += this.sim.coins;
    this.shell.profile.availableCoins += this.sim.coins;
    this.shell.lastRunWasBest = this.sim.score > this.shell.profile.highestScore;
    this.shell.profile.highestScore = Math.max(this.shell.profile.highestScore, this.sim.score);
    saveProfile(this.shell.profile);
    this.shell.lastWorld = this.sim;
    this.trackNewEvents();
    void this.shell.services.analytics.flush();
    this.shell.pendingSave = this.reportRun(this.sim);
    this.screen = 'results';
    void engine.goToScene('results');
  }

  /**
   * Sends the finished run and the updated profile to the backend, then
   * refreshes the real scores. The local save above has already happened, so
   * nothing here can lose progress; without a backend this only reports why
   * nothing was sent.
   */
  private async reportRun(world: World): Promise<SubmitOutcome> {
    const { backend, flags } = this.shell.services;
    // The run is reported under the round's id, so the server's record of it
    // and the round's events can be matched up.
    const report = runReport(world, world.sessionId ?? newId(), this.shell.displayName, flags);
    const [outcome] = await Promise.all([
      backend.submitRun(report),
      backend.saveProfile(this.shell.profile),
    ]);
    if (outcome.retry) {
      // Not confirmed: keep the run and send it again when the server answers.
      savePendingRuns([...loadPendingRuns().filter((run) => run.runId !== report.runId), report]);
    }
    if (outcome.balance !== undefined) {
      applyServerBalance(this.shell, outcome.balance);
    }
    if (outcome.saved) {
      this.shell.serverScores = await backend.topScores(20);
    }
    return outcome;
  }

  private onPlayerCollision(other: Entity): void {
    if (!this.sim) {
      return;
    }
    const actor = asActor(other);
    if (!actor || !isEnemyActor(actor)) {
      return;
    }
    const enemy = this.enemyByActor(actor);
    if (!enemy) {
      return;
    }
    const health = this.sim.player.health;
    if (applyContactDamage(this.sim, enemy)) {
      this.camera.shake(10, 10, 180);
      if (this.sim.player.health < health) {
        this.shell.audio.playPlayerHurt();
        spawnDamageFloater(this.engine, this.sim.player.x, this.sim.player.y, enemy.contactDamage);
      }
    }
  }

  private onPlayerCollisionStart(event: CollisionStartEvent): void {
    if (!this.sim) {
      return;
    }
    const actor = asActor(event.other.owner);
    if (!actor || actor.name !== 'pickup') {
      return;
    }
    const pickup = this.pickupByActor(actor);
    if (!pickup) {
      return;
    }
    const { healed } = collectPickup(this.sim, pickup);
    if (healed > 0 && this.playerActor) {
      spawnHealFloater(this.engine, this.playerActor.pos.x, this.playerActor.pos.y, healed);
    }
    this.shell.audio.playPickup();
    actor.kill();
    this.pickupActors.delete(pickup.id);
  }

  private hitEnemy(actor: Actor, amount: number, weaponId: string): void {
    if (!this.sim) {
      return;
    }
    const enemy = this.enemyByActor(actor);
    if (!enemy) {
      return;
    }
    const result = applyWeaponHit(this.sim, enemy, amount, weaponId);
    if (result.killed) {
      this.shell.audio.playEnemyDown(enemy.kind);
    } else {
      this.shell.audio.playHit(enemy.kind);
    }
    spawnDamageFloater(this.engine, actor.pos.x, actor.pos.y, amount);
    const current = this.knockback.get(actor) ?? vec(0, 0);
    this.knockback.set(actor, current.add(vec(result.knockX * 14, result.knockY * 14)));
    if (!result.killed) {
      this.burst.pos = actor.pos.clone();
      this.burst.emitParticles(3);
    }
    if (result.killed) {
      this.burst.pos = actor.pos.clone();
      this.burst.emitParticles(enemy.kind === 'elite' ? 60 : 14);
      if (enemy.kind === 'elite') {
        this.camera.shake(8, 8, 260);
      }
      this.healthBars.get(enemy.id)?.frame.kill();
      this.healthBars.delete(enemy.id);
      actor.kill();
      this.enemyActors.delete(enemy.id);
    }
  }

  private driveEnemies(dt: number): void {
    if (!this.sim || !this.playerActor) {
      return;
    }
    for (const [id, actor] of this.enemyActors) {
      const enemy = this.sim.enemies.find((item) => item.id === id);
      if (!enemy) {
        continue;
      }
      const chase = intendedVelocity(
        this.playerActor.pos.x - actor.pos.x,
        this.playerActor.pos.y - actor.pos.y,
        enemy.speed,
      );
      const knock = this.knockback.get(actor) ?? vec(0, 0);
      // An enemy pressed flat against a wall makes no progress. Steer it sideways
      // for a moment, each enemy keeping to one side, so it slides past the obstacle.
      const last = this.lastEnemyPos.get(id);
      const farFromPlayer =
        actor.pos.distance(this.playerActor.pos) > this.sim.player.radius + enemy.radius + 14;
      if (
        last !== undefined &&
        dt > 0 &&
        farFromPlayer &&
        actor.pos.distance(last) < enemy.speed * dt * 0.35
      ) {
        this.steerUntil.set(id, this.sim.elapsedSeconds + 0.6);
      }
      this.lastEnemyPos.set(id, actor.pos.clone());
      if (this.sim.elapsedSeconds < (this.steerUntil.get(id) ?? 0)) {
        const side = id % 2 === 0 ? 1 : -1;
        const sideX = -chase.y * side;
        const sideY = chase.x * side;
        chase.x = chase.x * 0.3 + sideX;
        chase.y = chase.y * 0.3 + sideY;
      }
      actor.vel = vec(chase.x + knock.x, chase.y + knock.y);
      faceHorizontal(actor, chase.x);
      const bar = this.healthBars.get(id);
      if (bar) {
        bar.frame.pos = vec(
          actor.pos.x,
          actor.pos.y - enemy.radius - (enemy.kind === 'elite' ? 22 : 10),
        );
        bar.fill.scale = vec(Math.max(0, enemy.health / bar.max), 1);
      }
      knock.scaleEqual(0.82);
    }
  }

  private driveShots(): void {
    if (!this.sim) {
      return;
    }
    for (const [id, actor] of [...this.shotActors]) {
      const shot = this.sim.projectiles.find((item) => item.id === id);
      if (!shot) {
        actor.kill();
        this.shotActors.delete(id);
        continue;
      }
      actor.vel = vec(shot.vx, shot.vy);
    }
  }

  private drivePickups(): void {
    if (!this.sim || !this.playerActor) {
      return;
    }
    for (const actor of this.pickupActors.values()) {
      const dx = this.playerActor.pos.x - actor.pos.x;
      const dy = this.playerActor.pos.y - actor.pos.y;
      const reach =
        Math.hypot(dx, dy) -
        this.sim.player.radius -
        (actor.collider.get()?.bounds.width ?? 16) / 2;
      if (reach <= this.sim.config.pickupPullRadius && reach > 0) {
        const pull = intendedVelocity(dx, dy, this.sim.config.pickupPullSpeed);
        actor.vel = vec(pull.x, pull.y);
      } else {
        actor.vel = vec(0, 0);
      }
    }
  }

  private syncNewActors(): void {
    if (!this.sim || !this.tiles) {
      return;
    }
    for (const enemy of this.sim.enemies) {
      if (this.enemyActors.has(enemy.id)) {
        continue;
      }
      const pos = snapToWalkable(this.tiles, enemy.x, enemy.y, enemy.radius);
      enemy.x = pos.x;
      enemy.y = pos.y;
      const actor = enemyActor(enemy.kind, pos.x, pos.y, enemy.radius);
      this.enemyActors.set(enemy.id, actor);
      this.add(actor);
      const bar = healthBarActor(enemy.kind === 'elite' ? 56 : Math.max(18, enemy.radius * 2));
      this.healthBars.set(enemy.id, { ...bar, max: enemy.health });
      this.add(bar.frame);
      if (enemy.kind === 'elite') {
        this.shell.audio.playEliteAlert();
      }
    }
    for (const pickup of this.sim.pickups) {
      if (this.pickupActors.has(pickup.id)) {
        continue;
      }
      const actor =
        pickup.kind === 'health'
          ? healthPackActor(pickup.x, pickup.y, pickup.radius)
          : gemActor(pickup.x, pickup.y, pickup.radius);
      this.pickupActors.set(pickup.id, actor);
      this.add(actor);
    }
    let firedShot = false;
    for (const shot of this.sim.projectiles) {
      if (this.shotActors.has(shot.id)) {
        continue;
      }
      const actor = shotActor(shot.x, shot.y, shot.radius, shot.weaponId);
      firedShot = true;
      actor.rotation = Math.atan2(shot.vy, shot.vx);
      const origin = actor.pos.clone();
      const maxRange = shot.maxRange;
      const weaponId = shot.weaponId;
      const damage = shot.damage;
      const id = shot.id;
      actor.on('collisionstart', (event) => {
        const other = asActor(event.other.owner);
        if (other && isEnemyActor(other)) {
          this.hitEnemy(other, damage, weaponId);
          this.despawnShot(id, actor);
          return;
        }
        if (event.other.owner instanceof TileMap) {
          this.despawnShot(id, actor);
        }
      });
      actor.on('postupdate', () => {
        if (actor.pos.distance(origin) > maxRange) {
          this.despawnShot(id, actor);
        }
      });
      this.shotActors.set(id, actor);
      this.add(actor);
    }
    if (firedShot) {
      this.shell.audio.playShot();
    }
  }

  private despawnShot(id: number, actor: Actor): void {
    if (!this.sim) {
      return;
    }
    removeProjectile(this.sim, id);
    actor.kill();
    this.shotActors.delete(id);
  }

  /** Keeps the aim wedge on the avatar and the reticle on the pointer. */
  private syncAim(engine: Engine): void {
    if (!this.sim || !this.playerActor || !this.aimArc || !this.reticle) {
      return;
    }
    const spread = (this.sim.config.attackProjectiles - 1) * this.sim.config.attackSpreadDegrees;
    if (spread !== this.aimSpread) {
      this.aimSpread = spread;
      drawAimArc(this.aimArc, spread);
    }
    this.aimArc.pos = this.playerActor.pos.clone();
    this.aimArc.rotation = Math.atan2(this.sim.player.facingY, this.sim.player.facingX);
    if (this.pointerScreen) {
      this.reticle.pos = engine.screen.screenToWorldCoordinates(this.pointerScreen);
      this.reticle.graphics.opacity = 1;
    } else {
      this.reticle.graphics.opacity = 0;
    }
    const cleave = this.sim.equippedWeapons.includes('cleave')
      ? weaponById(this.sim.config.weapons, 'cleave')
      : undefined;
    if (cleave) {
      if (!this.cleaveReach) {
        this.cleaveReach = cleaveReachActor();
        drawCleaveReach(this.cleaveReach, cleave.range, cleave.coneDegrees);
        this.add(this.cleaveReach);
      }
      this.cleaveReach.pos = this.playerActor.pos.clone();
      this.cleaveReach.rotation = this.aimArc.rotation;
      const ready = this.sim.elapsedSeconds >= (this.sim.player.weaponReadyAt.cleave ?? 0);
      this.cleaveReach.graphics.opacity = ready ? 1 : 0.3;
    }
    if (this.slash) {
      this.slashLife = Math.max(0, this.slashLife - engine.clock.elapsed());
      this.slash.graphics.opacity = this.slashLife / SLASH_MS;
      this.slash.pos = this.playerActor.pos.clone();
    }
  }

  private syncCleave(): void {
    if (!this.sim || !this.playerActor) {
      return;
    }
    if (this.cone) {
      if (this.sim.attackFlash) {
        drawCone(
          this.cone,
          this.sim.attackFlash.range,
          this.sim.attackFlash.coneDegrees,
          this.sim.attackFlash.innerRadius,
        );
        this.cone.pos = this.playerActor.pos.clone();
        this.cone.rotation = Math.atan2(this.sim.attackFlash.facingY, this.sim.attackFlash.facingX);
      } else {
        this.cone.graphics.opacity = 0;
      }
    }
    const flash = this.sim.attackFlash;
    if (flash && flash.until !== this.lastFlashUntil) {
      this.lastFlashUntil = flash.until;
      this.spawnHurtbox(flash.range, flash.coneDegrees, flash.innerRadius);
      if (!this.slash) {
        this.slash = cleaveReachActor();
        this.slash.z = 3;
        this.add(this.slash);
      }
      drawCleaveSlash(this.slash, flash.range, flash.coneDegrees);
      this.slash.rotation = Math.atan2(flash.facingY, flash.facingX);
      this.slash.pos = this.playerActor.pos.clone();
      this.slash.graphics.opacity = 1;
      this.slashLife = SLASH_MS;
      this.shell.audio.playSwing();
    }
    if (!flash) {
      this.hurtbox?.kill();
      this.hurtbox = undefined;
    }
  }

  private spawnHurtbox(range: number, coneDegrees: number, innerRadius: number): void {
    if (!this.playerActor || !this.sim) {
      return;
    }
    this.hurtbox?.kill();
    const hurtbox = coneActor();
    setCleaveCollider(hurtbox, innerRadius, cleaveSectorPoints(range, coneDegrees));
    hurtbox.pos = this.playerActor.pos.clone();
    hurtbox.rotation = Math.atan2(this.sim.player.facingY, this.sim.player.facingX);
    hurtbox.on('collisionstart', (event) => {
      const other = asActor(event.other.owner);
      if (!other || !isEnemyActor(other) || !this.sim) {
        return;
      }
      const weapon = weaponById(this.sim.config.weapons, 'cleave');
      this.hitEnemy(other, weapon?.damage ?? this.sim.config.attackDamage, weapon?.id ?? 'cleave');
    });
    this.hurtbox = hurtbox;
    this.add(hurtbox);
  }

  private syncOrbs(): void {
    if (!this.sim) {
      return;
    }
    const positions = orbitPositions(this.sim);
    while (this.orbActors.length > positions.length) {
      this.orbActors.pop()?.kill();
    }
    positions.forEach((pos, index) => {
      let actor = this.orbActors[index];
      if (!actor) {
        actor = orbActor(pos.x, pos.y, pos.radius);
        actor.on('collisionstart', (event) => {
          const other = asActor(event.other.owner);
          if (!other || !isEnemyActor(other) || !this.sim) {
            return;
          }
          const weapon = weaponById(this.sim.config.weapons, 'orbit');
          if (!weapon) {
            return;
          }
          this.hitEnemy(other, weapon.damage, weapon.id);
        });
        this.orbActors[index] = actor;
        this.add(actor);
      }
      actor.pos = vec(pos.x, pos.y);
    });
  }

  private enemyByActor(actor: Actor) {
    for (const [id, item] of this.enemyActors) {
      if (item === actor) {
        return this.sim?.enemies.find((enemy) => enemy.id === id);
      }
    }
    return undefined;
  }

  private pickupByActor(actor: Actor) {
    for (const [id, item] of this.pickupActors) {
      if (item === actor) {
        return this.sim?.pickups.find((pickup) => pickup.id === id);
      }
    }
    return undefined;
  }

  private zeroVelocities(): void {
    this.playerActor?.vel.setTo(0, 0);
    for (const actor of this.enemyActors.values()) {
      actor.vel.setTo(0, 0);
    }
    for (const actor of this.pickupActors.values()) {
      actor.vel.setTo(0, 0);
    }
    for (const actor of this.shotActors.values()) {
      actor.vel.setTo(0, 0);
    }
  }

  private clearActors(): void {
    this.playerActor?.kill();
    this.playerActor = undefined;
    this.cone?.kill();
    this.cone = undefined;
    this.aimArc?.kill();
    this.aimArc = undefined;
    this.reticle?.kill();
    this.reticle = undefined;
    this.cleaveReach?.kill();
    this.cleaveReach = undefined;
    this.slash?.kill();
    this.slash = undefined;
    this.hurtbox?.kill();
    this.hurtbox = undefined;
    for (const actor of this.enemyActors.values()) {
      actor.kill();
    }
    this.enemyActors.clear();
    for (const bar of this.healthBars.values()) {
      bar.frame.kill();
    }
    this.healthBars.clear();
    for (const actor of this.pickupActors.values()) {
      actor.kill();
    }
    this.pickupActors.clear();
    for (const actor of this.shotActors.values()) {
      actor.kill();
    }
    this.shotActors.clear();
    for (const actor of this.orbActors) {
      actor.kill();
    }
    this.orbActors.length = 0;
  }

  private publishWorld(): void {
    if (!this.shell.testMode || !this.sim) {
      return;
    }
    window.__arena = { ready: true, world: this.sim, scene: this };
  }
}
