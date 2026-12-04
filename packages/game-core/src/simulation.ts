import type { GameplayConfig } from './config.js';
import { CONFIG_VERSION, copyConfig, syncPrimaryWeapon } from './config.js';
import {
  ENEMY_KINDS,
  weaponById,
  type EnemyKind,
  type UpgradeId,
  type WaveDefinition,
  type WeaponDefinition,
} from './catalogs.js';
import { eventAt, type GameplayEvent, type GameplayEventType } from './events.js';
import { pickArenaLayout, type ArenaLayoutId } from './layouts.js';
import { createRng, type Rng } from './rng.js';
import type { AttackFlash, Enemy, Pickup, Projectile, RoundPhase, SimInput } from './types.js';
import { levelFromXp } from './xp.js';

export type PhysicsOwner = 'sim' | 'engine';

export interface WorldOptions {
  /** Owned level per permanent upgrade id, applied to the round's config. */
  meta?: Record<string, number>;
  playerId?: string;
  sessionId?: string;
}

export interface World {
  config: GameplayConfig;
  rng: Rng;
  /** Separate stream for level-up choices so they never shift the spawn schedule. */
  choiceRng: Rng;
  playerId: string | undefined;
  sessionId: string | undefined;
  /** The arena layout for this round, resolved from the config and seed. */
  layout: ArenaLayoutId;
  elapsedSeconds: number;
  scoredSeconds: number;
  phase: RoundPhase;
  physicsOwner: PhysicsOwner;
  player: {
    x: number;
    y: number;
    facingX: number;
    facingY: number;
    health: number;
    maxHealth: number;
    invulnerableUntil: number;
    radius: number;
    weaponReadyAt: Record<string, number>;
    dashUntil: number;
    dashReadyAt: number;
    dashX: number;
    dashY: number;
  };
  enemies: Enemy[];
  pickups: Pickup[];
  projectiles: Projectile[];
  equippedWeapons: string[];
  score: number;
  coins: number;
  xp: number;
  level: number;
  kills: number;
  killsByKind: Record<EnemyKind, number>;
  upgradesTaken: UpgradeId[];
  upgradeChoices: UpgradeId[];
  awaitingUpgrade: boolean;
  combo: number;
  comboExpiresAt: number;
  bestCombo: number;
  /** Score awarded for clearing the arena quickly. Zero until the round is won. */
  clearBonus: number;
  coinMultiplier: number;
  lastWaveAt: number;
  attackFlash: AttackFlash | undefined;
  nextEnemyId: number;
  nextPickupId: number;
  nextProjectileId: number;
  nextEventId: number;
  spawnAccumulator: number;
  nextHealthPackAt: number;
  nextSurgeEliteAt: number;
  events: GameplayEvent[];
}

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

function clampToArena(
  x: number,
  y: number,
  radius: number,
  config: GameplayConfig,
): { x: number; y: number } {
  return {
    x: Math.min(config.arenaWidth - radius, Math.max(radius, x)),
    y: Math.min(config.arenaHeight - radius, Math.max(radius, y)),
  };
}

/** A round's length to a tenth of a second: steps of 1/60 s leave long fractions. */
function roundedSeconds(seconds: number): number {
  return Math.round(seconds * 10) / 10;
}

function emit(
  world: World,
  eventType: GameplayEventType,
  properties: GameplayEvent['properties'] = {},
): void {
  world.events.push({
    eventId: `evt-${String(world.nextEventId)}`,
    schemaVersion: 1,
    eventType,
    occurredAt: eventAt(world.elapsedSeconds),
    ...(world.playerId === undefined ? {} : { playerId: world.playerId }),
    ...(world.sessionId === undefined ? {} : { sessionId: world.sessionId }),
    source: 'game-core',
    properties,
  });
  world.nextEventId += 1;
}

export function currentWave(world: World): WaveDefinition {
  let current = world.config.waves[0];
  if (!current) {
    return {
      atSecond: 0,
      spawnInterval: world.config.enemySpawnInterval,
      mix: { chaser: 1, swarm: 0, brute: 0, elite: 0 },
      elites: 0,
    };
  }
  for (const wave of world.config.waves) {
    if (wave.atSecond <= world.elapsedSeconds) {
      current = wave;
    }
  }
  return current;
}

function nextHealthPackInterval(world: World): number {
  const min = world.config.healthPackIntervalMin;
  const max = Math.max(min, world.config.healthPackIntervalMax);
  if (max <= 0) {
    return Number.POSITIVE_INFINITY;
  }
  return min + world.rng() * (max - min);
}

function applyMeta(config: GameplayConfig, meta: Record<string, number>): number {
  let coinMultiplier = 1;
  for (const definition of config.metaUpgrades) {
    const level = Math.max(0, Math.min(definition.maxLevel, Math.floor(meta[definition.id] ?? 0)));
    config.playerStartingHealth += definition.perLevel.maxHealth * level;
    config.attackDamage += definition.perLevel.attackDamage * level;
    config.playerSpeed += definition.perLevel.playerSpeed * level;
    coinMultiplier += definition.perLevel.coinBonus * level;
  }
  syncPrimaryWeapon(config);
  return coinMultiplier;
}

export function createWorld(
  config: GameplayConfig,
  extraWeapons: string[] = [],
  options: WorldOptions = {},
): World {
  const copied = copyConfig(config);
  const coinMultiplier = applyMeta(copied, options.meta ?? {});
  const equipped = [...new Set([...copied.startingWeapons, ...extraWeapons])].filter((id) =>
    copied.weapons.some((weapon) => weapon.id === id),
  );
  const world: World = {
    config: copied,
    rng: createRng(copied.seed),
    choiceRng: createRng(copied.seed ^ 0x7f4a7c15),
    playerId: options.playerId,
    sessionId: options.sessionId,
    layout: copied.arenaLayout === 'random' ? pickArenaLayout(copied.seed) : copied.arenaLayout,
    elapsedSeconds: 0,
    scoredSeconds: 0,
    phase: 'playing',
    physicsOwner: 'sim',
    player: {
      x: copied.arenaWidth / 2,
      y: copied.arenaHeight / 2,
      facingX: 1,
      facingY: 0,
      health: copied.playerStartingHealth,
      maxHealth: copied.playerStartingHealth,
      invulnerableUntil: 0,
      radius: copied.playerRadius,
      weaponReadyAt: {},
      dashUntil: 0,
      dashReadyAt: 0,
      dashX: 0,
      dashY: 0,
    },
    enemies: [],
    pickups: [],
    projectiles: [],
    equippedWeapons: equipped.length > 0 ? equipped : [copied.weapons[0]?.id ?? 'blaster'],
    score: 0,
    coins: 0,
    xp: 0,
    level: 1,
    kills: 0,
    killsByKind: { chaser: 0, swarm: 0, brute: 0, elite: 0 },
    upgradesTaken: [],
    upgradeChoices: [],
    awaitingUpgrade: false,
    combo: 0,
    comboExpiresAt: 0,
    bestCombo: 0,
    clearBonus: 0,
    coinMultiplier,
    lastWaveAt: -1,
    attackFlash: undefined,
    nextEnemyId: 1,
    nextPickupId: 1,
    nextProjectileId: 1,
    nextEventId: 1,
    spawnAccumulator: 0,
    nextHealthPackAt: 0,
    nextSurgeEliteAt: copied.surgeStartSeconds + copied.surgeEliteIntervalSeconds,
    events: [],
  };
  world.nextHealthPackAt = nextHealthPackInterval(world);
  emit(world, 'session_started', {
    configVersion: CONFIG_VERSION,
    roundDurationSeconds: copied.roundDurationSeconds,
    seed: copied.seed,
    arenaLayout: world.layout,
  });
  return world;
}

function pickKind(world: World, mix: WaveDefinition['mix']): EnemyKind {
  const total = mix.chaser + mix.swarm + mix.brute + mix.elite;
  if (total <= 0) {
    return 'chaser';
  }
  let roll = world.rng() * total;
  for (const kind of ENEMY_KINDS) {
    roll -= mix[kind];
    if (roll <= 0) {
      return kind;
    }
  }
  return 'chaser';
}

function spawnEnemy(world: World, kind: EnemyKind): void {
  const archetype = world.config.archetypes[kind];
  const minutes = world.elapsedSeconds / 60;
  const surge = surgeMinutes(world);
  const health = Math.round(
    archetype.health *
      (1 + world.config.enemyHealthGrowthPerMinute * minutes) *
      (1 + world.config.surgeHealthGrowthPerMinute * surge),
  );
  const speed =
    archetype.speed *
    (1 + world.config.enemySpeedGrowthPerMinute * minutes) *
    (1 + world.config.surgeSpeedGrowthPerMinute * surge);
  const contactDamage = Math.round(
    archetype.contactDamage * (1 + world.config.surgeDamageGrowthPerMinute * surge),
  );
  if (world.enemies.length >= world.config.maxActiveEnemies) {
    return;
  }
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const angle = world.rng() * Math.PI * 2;
    const distance = world.config.safetyRadius + 24 + world.rng() * 120;
    const raw = clampToArena(
      world.player.x + Math.cos(angle) * distance,
      world.player.y + Math.sin(angle) * distance,
      archetype.radius,
      world.config,
    );
    if (dist(raw.x, raw.y, world.player.x, world.player.y) < world.config.safetyRadius) {
      continue;
    }
    world.enemies.push({
      id: world.nextEnemyId,
      kind,
      x: raw.x,
      y: raw.y,
      radius: archetype.radius,
      health,
      speed,
      contactDamage,
    });
    world.nextEnemyId += 1;
    return;
  }
}

function spawnPack(world: World): void {
  const wave = currentWave(world);
  if (wave.spawnInterval <= 0) {
    return;
  }
  const kind = pickKind(world, wave.mix);
  const pack = world.config.archetypes[kind].packSize;
  for (let i = 0; i < pack; i += 1) {
    spawnEnemy(world, kind);
  }
}

function angleDelta(ax: number, ay: number, bx: number, by: number): number {
  const dot = ax * bx + ay * by;
  const mag = Math.hypot(ax, ay) * Math.hypot(bx, by);
  if (mag === 0) {
    return Math.PI;
  }
  return Math.acos(Math.min(1, Math.max(-1, dot / mag)));
}

export function intendedVelocity(
  moveX: number,
  moveY: number,
  speed: number,
): { x: number; y: number } {
  const length = Math.hypot(moveX, moveY);
  if (length === 0) {
    return { x: 0, y: 0 };
  }
  return { x: (moveX / length) * speed, y: (moveY / length) * speed };
}

export function cleaveSectorPoints(
  range: number,
  coneDegrees: number,
  segments = 8,
): { x: number; y: number }[] {
  const half = (coneDegrees / 2) * (Math.PI / 180);
  const points = [{ x: 0, y: 0 }];
  for (let i = 0; i <= segments; i += 1) {
    const angle = -half + (i / segments) * 2 * half;
    points.push({ x: Math.cos(angle) * range, y: Math.sin(angle) * range });
  }
  return points;
}

export function inCleave(world: World, enemy: Enemy, weapon: WeaponDefinition): boolean {
  const dx = enemy.x - world.player.x;
  const dy = enemy.y - world.player.y;
  const gap = Math.hypot(dx, dy) - world.player.radius - enemy.radius;
  if (gap > weapon.range) {
    return false;
  }
  if (gap <= 0) {
    return true;
  }
  const half = ((weapon.coneDegrees || world.config.attackConeDegrees) / 2) * (Math.PI / 180);
  return angleDelta(world.player.facingX, world.player.facingY, dx, dy) <= half;
}

function rollUpgradeChoices(world: World): UpgradeId[] {
  const pool = world.config.upgrades.map((upgrade) => upgrade.id);
  for (let index = pool.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(world.choiceRng() * (index + 1));
    const held = pool[index];
    const other = pool[swap];
    if (held !== undefined && other !== undefined) {
      pool[index] = other;
      pool[swap] = held;
    }
  }
  return pool.slice(0, 3);
}

/** Score multiplier for the next kill, from the current combo. */
export function comboMultiplier(world: World): number {
  if (world.combo <= 1 || world.elapsedSeconds > world.comboExpiresAt) {
    return 1;
  }
  return Math.min(world.config.comboMaxMultiplier, 1 + (world.combo - 1) * world.config.comboStep);
}

/** 0 while the dash is on cooldown, rising to 1 when it is ready. */
export function dashReadiness(world: World): number {
  const cooldown = world.config.dashCooldownSeconds;
  if (cooldown <= 0) {
    return 1;
  }
  return Math.max(0, Math.min(1, 1 - (world.player.dashReadyAt - world.elapsedSeconds) / cooldown));
}

/** The player's velocity for this frame: the dash while it lasts, otherwise walking. */
export function playerVelocity(
  world: World,
  moveX: number,
  moveY: number,
): { x: number; y: number } {
  if (world.elapsedSeconds < world.player.dashUntil) {
    return {
      x: world.player.dashX * world.config.dashSpeed,
      y: world.player.dashY * world.config.dashSpeed,
    };
  }
  return intendedVelocity(moveX, moveY, world.config.playerSpeed);
}

function maybeLevelUp(world: World): void {
  const nextLevel = levelFromXp(
    world.xp,
    world.config.xpRequiredForFirstLevel,
    world.config.xpThresholdGrowth,
  );
  if (nextLevel > world.level) {
    world.level = nextLevel;
    world.upgradeChoices = rollUpgradeChoices(world);
    world.awaitingUpgrade = world.upgradeChoices.length > 0;
    emit(world, 'level_up', { level: world.level, xp: world.xp });
  }
}

function killEnemy(world: World, enemy: Enemy, weaponId: string): void {
  world.enemies = world.enemies.filter((item) => item.id !== enemy.id);
  world.kills += 1;
  world.killsByKind[enemy.kind] += 1;
  world.combo = world.elapsedSeconds <= world.comboExpiresAt ? world.combo + 1 : 1;
  world.comboExpiresAt = world.elapsedSeconds + world.config.comboWindowSeconds;
  world.bestCombo = Math.max(world.bestCombo, world.combo);
  const multiplier = comboMultiplier(world);
  world.score += Math.round(world.config.scorePerKill * multiplier);
  const reward = world.config.archetypes[enemy.kind].rewardMultiplier;
  world.pickups.push({
    id: world.nextPickupId,
    kind: 'gem',
    x: enemy.x,
    y: enemy.y,
    radius: world.config.pickupRadius,
    coins: Math.round(world.config.coinRewardPerKill * reward * world.coinMultiplier),
    xp: Math.round(world.config.xpRewardPerKill * reward),
  });
  world.nextPickupId += 1;
  emit(world, 'enemy_defeated', {
    enemyType: enemy.kind,
    weaponId,
    waveId: currentWave(world).atSecond,
    combo: world.combo,
  });
}

export function applyWeaponHit(
  world: World,
  enemy: Enemy,
  amount: number,
  weaponId: string,
): { killed: boolean; knockX: number; knockY: number } {
  const dx = enemy.x - world.player.x;
  const dy = enemy.y - world.player.y;
  const length = Math.hypot(dx, dy) || 1;
  const knockX = (dx / length) * world.config.knockbackPixels;
  const knockY = (dy / length) * world.config.knockbackPixels;
  enemy.health -= amount;
  if (world.physicsOwner !== 'engine') {
    const pushed = clampToArena(enemy.x + knockX, enemy.y + knockY, enemy.radius, world.config);
    enemy.x = pushed.x;
    enemy.y = pushed.y;
  }
  if (enemy.health <= 0) {
    killEnemy(world, enemy, weaponId);
    return { killed: true, knockX, knockY };
  }
  return { killed: false, knockX, knockY };
}

export function applyContactDamage(world: World, enemy: Enemy): boolean {
  if (world.elapsedSeconds < world.player.invulnerableUntil) {
    return false;
  }
  world.player.health -= enemy.contactDamage;
  world.player.invulnerableUntil = world.elapsedSeconds + world.config.invulnerabilitySeconds;
  emit(world, 'player_damaged', {
    enemyType: enemy.kind,
    amount: enemy.contactDamage,
    health: world.player.health,
  });
  if (world.player.health <= 0) {
    world.player.health = 0;
    world.phase = 'defeated';
    emit(world, 'session_ended', {
      outcome: 'defeated',
      score: world.score,
      kills: world.kills,
      coins: world.coins,
      bestCombo: world.bestCombo,
      durationSeconds: roundedSeconds(world.elapsedSeconds),
    });
  }
  return true;
}

export function collectPickup(world: World, pickup: Pickup): { healed: number } {
  world.pickups = world.pickups.filter((item) => item.id !== pickup.id);
  let healed = 0;
  if (pickup.kind === 'health') {
    const healCapacity = Math.round(world.player.maxHealth * world.config.healthPackHealPercent);
    const before = world.player.health;
    world.player.health = Math.min(world.player.maxHealth, world.player.health + healCapacity);
    healed = world.player.health - before;
  }
  world.coins += pickup.coins;
  world.xp += pickup.xp;
  if (pickup.coins > 0 || pickup.xp > 0) {
    emit(world, 'coin_collected', { coins: pickup.coins, xp: pickup.xp });
    maybeLevelUp(world);
  }
  return { healed };
}

export function removeProjectile(world: World, id: number): void {
  world.projectiles = world.projectiles.filter((shot) => shot.id !== id);
}

function fireMelee(world: World, weapon: WeaponDefinition): void {
  world.attackFlash = {
    x: world.player.x,
    y: world.player.y,
    facingX: world.player.facingX,
    facingY: world.player.facingY,
    range: weapon.range,
    coneDegrees: weapon.coneDegrees || world.config.attackConeDegrees,
    innerRadius: world.player.radius,
    until: world.elapsedSeconds + 0.12,
  };
  if (world.physicsOwner === 'engine') {
    return;
  }
  for (const enemy of [...world.enemies]) {
    if (inCleave(world, enemy, weapon)) {
      applyWeaponHit(world, enemy, weapon.damage, weapon.id);
    }
  }
}

function fireProjectiles(world: World, weapon: WeaponDefinition): void {
  const count = Math.max(1, weapon.projectileCount);
  const spread = (weapon.spreadDegrees * Math.PI) / 180;
  const facing = Math.atan2(world.player.facingY, world.player.facingX);
  for (let index = 0; index < count; index += 1) {
    const angle = facing + (index - (count - 1) / 2) * spread;
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    world.projectiles.push({
      id: world.nextProjectileId,
      x: world.player.x + dirX * (world.player.radius + 4),
      y: world.player.y + dirY * (world.player.radius + 4),
      vx: dirX * weapon.projectileSpeed,
      vy: dirY * weapon.projectileSpeed,
      radius: weapon.projectileRadius,
      damage: weapon.damage,
      maxRange: weapon.range,
      traveled: 0,
      weaponId: weapon.id,
    });
    world.nextProjectileId += 1;
  }
}

function enemyInReach(world: World, weapon: WeaponDefinition): boolean {
  const slack = weapon.kind === 'melee' ? 1.15 : 1;
  return world.enemies.some(
    (enemy) =>
      dist(world.player.x, world.player.y, enemy.x, enemy.y) - world.player.radius - enemy.radius <=
      weapon.range * slack,
  );
}

function fireReadyWeapons(world: World, onlyInReach: boolean): void {
  for (const id of world.equippedWeapons) {
    const weapon = weaponById(world.config.weapons, id);
    if (!weapon || weapon.kind === 'orbit') {
      continue;
    }
    const readyAt = world.player.weaponReadyAt[id] ?? 0;
    if (world.elapsedSeconds < readyAt) {
      continue;
    }
    if (onlyInReach && !enemyInReach(world, weapon)) {
      continue;
    }
    world.player.weaponReadyAt[id] = world.elapsedSeconds + weapon.cooldown;
    if (weapon.kind === 'melee') {
      fireMelee(world, weapon);
    } else {
      fireProjectiles(world, weapon);
    }
  }
}

function segmentHits(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  ex: number,
  ey: number,
  radius: number,
): boolean {
  const vx = x1 - x0;
  const vy = y1 - y0;
  const len2 = vx * vx + vy * vy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((ex - x0) * vx + (ey - y0) * vy) / len2));
  return Math.hypot(x0 + t * vx - ex, y0 + t * vy - ey) <= radius;
}

function stepProjectiles(world: World, dt: number): void {
  const kept: Projectile[] = [];
  for (const shot of world.projectiles) {
    const prevX = shot.x;
    const prevY = shot.y;
    shot.x += shot.vx * dt;
    shot.y += shot.vy * dt;
    shot.traveled += Math.hypot(shot.vx, shot.vy) * dt;
    if (
      shot.traveled > shot.maxRange ||
      shot.x < 0 ||
      shot.y < 0 ||
      shot.x > world.config.arenaWidth ||
      shot.y > world.config.arenaHeight
    ) {
      continue;
    }
    const hit = world.enemies.find((enemy) =>
      segmentHits(prevX, prevY, shot.x, shot.y, enemy.x, enemy.y, shot.radius + enemy.radius),
    );
    if (hit) {
      applyWeaponHit(world, hit, shot.damage, shot.weaponId);
      continue;
    }
    kept.push(shot);
  }
  world.projectiles = kept;
}

function stepOrbits(world: World): void {
  for (const id of world.equippedWeapons) {
    const weapon = weaponById(world.config.weapons, id);
    if (!weapon || weapon.kind !== 'orbit') {
      continue;
    }
    const readyAt = world.player.weaponReadyAt[id] ?? 0;
    if (world.elapsedSeconds < readyAt) {
      continue;
    }
    const angle = world.elapsedSeconds * 2.4;
    for (let i = 0; i < Math.max(1, weapon.orbitCount); i += 1) {
      const theta = angle + (i * Math.PI * 2) / Math.max(1, weapon.orbitCount);
      const x = world.player.x + Math.cos(theta) * weapon.orbitRadius;
      const y = world.player.y + Math.sin(theta) * weapon.orbitRadius;
      const hit = world.enemies.find(
        (enemy) => dist(x, y, enemy.x, enemy.y) <= weapon.projectileRadius + enemy.radius,
      );
      if (hit) {
        applyWeaponHit(world, hit, weapon.damage, weapon.id);
        world.player.weaponReadyAt[id] = world.elapsedSeconds + weapon.cooldown;
        break;
      }
    }
  }
}

export function applyUpgrade(world: World, upgrade: UpgradeId): void {
  if (!world.awaitingUpgrade || !world.upgradeChoices.includes(upgrade)) {
    return;
  }
  const definition = world.config.upgrades.find((item) => item.id === upgrade);
  if (!definition) {
    return;
  }
  const mods = definition.mods;
  world.config.playerSpeed = Math.min(500, world.config.playerSpeed + mods.playerSpeed);
  world.config.attackDamage = Math.min(500, world.config.attackDamage + mods.attackDamage);
  world.config.attackRange = Math.min(240, world.config.attackRange + mods.attackRange);
  world.config.attackConeDegrees = Math.min(
    180,
    world.config.attackConeDegrees + mods.attackConeDegrees,
  );
  world.config.pickupPullRadius = Math.min(
    200,
    world.config.pickupPullRadius + mods.pickupPullRadius,
  );
  world.config.attackCooldown = Math.max(0.15, world.config.attackCooldown - mods.cooldownCut);
  world.coinMultiplier += mods.coinBonus;
  if (mods.maxHealth > 0) {
    world.player.maxHealth += mods.maxHealth;
    world.player.health = Math.min(world.player.maxHealth, world.player.health + mods.maxHealth);
  }
  world.config.attackProjectiles = Math.min(
    7,
    world.config.attackProjectiles + mods.projectileCount,
  );
  syncPrimaryWeapon(world.config);
  world.upgradesTaken.push(upgrade);
  world.upgradeChoices = [];
  world.awaitingUpgrade = false;
  // Picked at a level-up, so it costs nothing. Purchases at the base report
  // the same event with their price.
  emit(world, 'upgrade_purchased', {
    upgradeId: upgrade,
    level: world.level,
    kind: 'round',
    cost: 0,
  });
}

/** Endless rounds have no spawn window and end only when the player is defeated. */
export function isEndless(world: World): boolean {
  return world.config.roundDurationSeconds <= 0;
}

/** True while enemies can still spawn: always in endless mode, else until the window closes. */
export function isSpawning(world: World): boolean {
  return isEndless(world) || world.elapsedSeconds < world.config.roundDurationSeconds;
}

/** Minutes since the surge began. Zero before it, and always zero in window mode. */
export function surgeMinutes(world: World): number {
  if (!isEndless(world)) {
    return 0;
  }
  return Math.max(0, (world.elapsedSeconds - world.config.surgeStartSeconds) / 60);
}

/** Seconds left in the spawn window. */
export function remainingSeconds(world: World): number {
  return Math.max(0, world.config.roundDurationSeconds - world.elapsedSeconds);
}

export function orbitPositions(world: World): { x: number; y: number; radius: number }[] {
  const positions: { x: number; y: number; radius: number }[] = [];
  for (const id of world.equippedWeapons) {
    const weapon = weaponById(world.config.weapons, id);
    if (!weapon || weapon.kind !== 'orbit') {
      continue;
    }
    const angle = world.elapsedSeconds * 2.4;
    for (let i = 0; i < Math.max(1, weapon.orbitCount); i += 1) {
      const theta = angle + (i * Math.PI * 2) / Math.max(1, weapon.orbitCount);
      positions.push({
        x: world.player.x + Math.cos(theta) * weapon.orbitRadius,
        y: world.player.y + Math.sin(theta) * weapon.orbitRadius,
        radius: weapon.projectileRadius,
      });
    }
  }
  return positions;
}

export function step(world: World, dtSeconds: number, input: SimInput): void {
  if (world.phase === 'survived' || world.phase === 'defeated') {
    return;
  }
  if (input.pauseToggle && !world.awaitingUpgrade) {
    world.phase = world.phase === 'paused' ? 'playing' : 'paused';
  }
  if (world.phase === 'paused' || world.awaitingUpgrade) {
    return;
  }

  const dt = Math.max(0, dtSeconds);
  world.elapsedSeconds += dt;
  const whole = Math.floor(world.elapsedSeconds);
  if (whole > world.scoredSeconds) {
    world.score += whole - world.scoredSeconds;
    world.scoredSeconds = whole;
  }
  if (world.attackFlash && world.elapsedSeconds >= world.attackFlash.until) {
    world.attackFlash = undefined;
  }

  const moveLen = Math.hypot(input.moveX, input.moveY);
  const enginePhysics = world.physicsOwner === 'engine';
  if (
    input.dash &&
    world.elapsedSeconds >= world.player.dashReadyAt &&
    world.config.dashSpeed > 0 &&
    world.config.dashDurationSeconds > 0
  ) {
    world.player.dashX = moveLen > 0 ? input.moveX / moveLen : world.player.facingX;
    world.player.dashY = moveLen > 0 ? input.moveY / moveLen : world.player.facingY;
    world.player.dashUntil = world.elapsedSeconds + world.config.dashDurationSeconds;
    world.player.dashReadyAt = world.elapsedSeconds + world.config.dashCooldownSeconds;
    world.player.invulnerableUntil = Math.max(
      world.player.invulnerableUntil,
      world.player.dashUntil,
    );
  }
  const dashing = world.elapsedSeconds < world.player.dashUntil;
  if ((moveLen > 0 || dashing) && !enginePhysics) {
    const velocity = playerVelocity(world, input.moveX, input.moveY);
    const pos = clampToArena(
      world.player.x + velocity.x * dt,
      world.player.y + velocity.y * dt,
      world.player.radius,
      world.config,
    );
    world.player.x = pos.x;
    world.player.y = pos.y;
  }
  const aimLen = Math.hypot(input.aimX ?? 0, input.aimY ?? 0);
  if (aimLen > 0) {
    world.player.facingX = (input.aimX ?? 0) / aimLen;
    world.player.facingY = (input.aimY ?? 0) / aimLen;
  } else if (moveLen > 0) {
    world.player.facingX = input.moveX / moveLen;
    world.player.facingY = input.moveY / moveLen;
  }

  if (world.elapsedSeconds >= world.config.spawnGraceSeconds && isSpawning(world)) {
    const wave = currentWave(world);
    if (wave.atSecond !== world.lastWaveAt) {
      world.lastWaveAt = wave.atSecond;
      for (let index = 0; index < wave.elites; index += 1) {
        spawnEnemy(world, 'elite');
      }
    }
    if (wave.spawnInterval > 0) {
      const interval =
        wave.spawnInterval / (1 + world.config.surgeSpawnGrowthPerMinute * surgeMinutes(world));
      world.spawnAccumulator += dt;
      while (world.spawnAccumulator >= interval) {
        world.spawnAccumulator -= interval;
        spawnPack(world);
      }
    }
  }

  if (
    surgeMinutes(world) > 0 &&
    world.config.surgeEliteIntervalSeconds > 0 &&
    world.elapsedSeconds >= world.nextSurgeEliteAt
  ) {
    world.nextSurgeEliteAt += world.config.surgeEliteIntervalSeconds;
    spawnEnemy(world, 'elite');
  }

  if (world.elapsedSeconds >= world.nextHealthPackAt && world.config.healthPackIntervalMax > 0) {
    world.pickups = world.pickups.filter((item) => item.kind !== 'health');
    world.pickups.push({
      id: world.nextPickupId,
      kind: 'health',
      x: world.config.arenaWidth / 2,
      y: world.config.arenaHeight / 2,
      radius: world.config.pickupRadius,
      coins: 0,
      xp: 0,
      expiresAt: world.elapsedSeconds + world.config.healthPackLifespanSeconds,
    });
    world.nextPickupId += 1;
    world.nextHealthPackAt = world.elapsedSeconds + nextHealthPackInterval(world);
  }

  world.pickups = world.pickups.filter(
    (item) => item.expiresAt === undefined || world.elapsedSeconds < item.expiresAt,
  );

  if (!enginePhysics) {
    for (const enemy of world.enemies) {
      const dx = world.player.x - enemy.x;
      const dy = world.player.y - enemy.y;
      const length = Math.hypot(dx, dy);
      if (length > 0) {
        enemy.x += (dx / length) * enemy.speed * dt;
        enemy.y += (dy / length) * enemy.speed * dt;
      }
      const overlap =
        dist(world.player.x, world.player.y, enemy.x, enemy.y) - world.player.radius - enemy.radius;
      if (overlap <= 0) {
        applyContactDamage(world, enemy);
      }
    }
    // A hit that defeats the player ends the round there, and has already
    // reported it. Nothing more happens in a round that is over: no shot is
    // fired, and the end is not reported a second time further down.
    if ((world.phase as RoundPhase) === 'defeated') {
      return;
    }
  }

  if (input.attack) {
    fireReadyWeapons(world, false);
  } else if (input.autoAttack) {
    fireReadyWeapons(world, true);
  }
  if (!enginePhysics) {
    stepProjectiles(world, dt);
    stepOrbits(world);
  }

  if (!enginePhysics) {
    const kept: Pickup[] = [];
    for (const pickup of [...world.pickups]) {
      const reach =
        dist(world.player.x, world.player.y, pickup.x, pickup.y) -
        world.player.radius -
        pickup.radius;
      if (reach <= world.config.pickupPullRadius && reach > 0) {
        const pull = world.config.pickupPullSpeed * dt;
        if (pull >= reach) {
          collectPickup(world, pickup);
          continue;
        }
        const dx = world.player.x - pickup.x;
        const dy = world.player.y - pickup.y;
        const length = Math.hypot(dx, dy) || 1;
        pickup.x += (dx / length) * pull;
        pickup.y += (dy / length) * pull;
      }
      const after =
        dist(world.player.x, world.player.y, pickup.x, pickup.y) -
        world.player.radius -
        pickup.radius;
      if (after <= 0) {
        collectPickup(world, pickup);
        continue;
      }
      kept.push(pickup);
    }
    world.pickups = kept;
  }

  if (world.player.health <= 0) {
    world.player.health = 0;
    world.phase = 'defeated';
    emit(world, 'session_ended', {
      outcome: 'defeated',
      score: world.score,
      kills: world.kills,
      coins: world.coins,
      bestCombo: world.bestCombo,
      durationSeconds: roundedSeconds(world.elapsedSeconds),
    });
    return;
  }
  if (!isSpawning(world) && world.enemies.length === 0) {
    const par = world.config.roundDurationSeconds + world.config.clearParSeconds;
    world.clearBonus = Math.round(
      Math.max(0, par - world.elapsedSeconds) * world.config.clearBonusPerSecond,
    );
    world.score += world.clearBonus;
    world.phase = 'survived';
    emit(world, 'session_ended', {
      outcome: 'survived',
      score: world.score,
      kills: world.kills,
      coins: world.coins,
      bestCombo: world.bestCombo,
      clearBonus: world.clearBonus,
      durationSeconds: roundedSeconds(world.elapsedSeconds),
    });
  }
}
