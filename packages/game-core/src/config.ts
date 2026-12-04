import {
  DEFAULT_ARCHETYPES,
  DEFAULT_META_UPGRADES,
  DEFAULT_UPGRADES,
  DEFAULT_WAVES,
  DEFAULT_WEAPONS,
  ENEMY_KINDS,
  TEST_WAVES,
  UPGRADE_IDS,
  WEAPON_KINDS,
  type EnemyArchetype,
  type EnemyKind,
  type EnemyMix,
  type MetaUpgradeDefinition,
  type UpgradeDefinition,
  type UpgradeMods,
  type WaveDefinition,
  type WeaponDefinition,
  type WeaponKind,
} from './catalogs.js';

export const CONFIG_VERSION = '3.0.0';
import { isArenaLayout, type ArenaLayoutId } from './layouts.js';

export const TILE_SIZE = 48;
export const ARENA_COLUMNS = 40;
export const ARENA_ROWS = 24;
export const VIEWPORT_WIDTH = 960;
export const VIEWPORT_HEIGHT = 540;

export interface GameplayConfig {
  /**
   * Zero means endless: enemies never stop and the run ends in defeat. Above zero it is the
   * length of a spawn window, and the round is won once it has closed and the arena is clear.
   */
  roundDurationSeconds: number;
  playerStartingHealth: number;
  playerSpeed: number;
  enemyBaseHealth: number;
  enemyBaseSpeed: number;
  enemySpawnInterval: number;
  attackDamage: number;
  attackCooldown: number;
  attackProjectiles: number;
  attackSpreadDegrees: number;
  coinRewardPerKill: number;
  xpRewardPerKill: number;
  xpRequiredForFirstLevel: number;
  xpThresholdGrowth: number;
  seed: number;
  arenaWidth: number;
  arenaHeight: number;
  playerRadius: number;
  enemyRadius: number;
  attackRange: number;
  attackConeDegrees: number;
  invulnerabilitySeconds: number;
  contactDamage: number;
  pickupRadius: number;
  pickupPullRadius: number;
  pickupPullSpeed: number;
  healthPackIntervalMin: number;
  healthPackIntervalMax: number;
  healthPackLifespanSeconds: number;
  healthPackHealPercent: number;
  safetyRadius: number;
  scorePerKill: number;
  spawnGraceSeconds: number;
  knockbackPixels: number;
  comboWindowSeconds: number;
  comboStep: number;
  comboMaxMultiplier: number;
  dashSpeed: number;
  dashDurationSeconds: number;
  dashCooldownSeconds: number;
  enemyHealthGrowthPerMinute: number;
  enemySpeedGrowthPerMinute: number;
  /** Seconds after the spawn window within which clearing the arena still earns a speed bonus. */
  clearParSeconds: number;
  clearBonusPerSecond: number;
  /** Endless mode only: when the surge begins, and how fast each pressure grows per minute after. */
  surgeStartSeconds: number;
  surgeSpawnGrowthPerMinute: number;
  surgeHealthGrowthPerMinute: number;
  surgeSpeedGrowthPerMinute: number;
  surgeDamageGrowthPerMinute: number;
  surgeEliteIntervalSeconds: number;
  maxActiveEnemies: number;
  archetypes: Record<EnemyKind, EnemyArchetype>;
  waves: WaveDefinition[];
  weapons: WeaponDefinition[];
  upgrades: UpgradeDefinition[];
  metaUpgrades: MetaUpgradeDefinition[];
  startingWeapons: string[];
  /** A layout id, or `random` to let the round seed choose one. */
  arenaLayout: ArenaLayoutId | 'random';
}

export const DEFAULT_CONFIG: GameplayConfig = {
  roundDurationSeconds: 0,
  playerStartingHealth: 100,
  playerSpeed: 180,
  enemyBaseHealth: 24,
  enemyBaseSpeed: 64,
  enemySpawnInterval: 2.6,
  attackDamage: 24,
  attackCooldown: 0.45,
  attackProjectiles: 1,
  attackSpreadDegrees: 12,
  coinRewardPerKill: 10,
  xpRewardPerKill: 5,
  xpRequiredForFirstLevel: 25,
  xpThresholdGrowth: 1.25,
  seed: 42,
  arenaWidth: TILE_SIZE * ARENA_COLUMNS,
  arenaHeight: TILE_SIZE * ARENA_ROWS,
  playerRadius: 16,
  enemyRadius: 14,
  attackRange: 84,
  attackConeDegrees: 70,
  invulnerabilitySeconds: 0.7,
  contactDamage: 8,
  pickupRadius: 16,
  pickupPullRadius: 56,
  pickupPullSpeed: 140,
  healthPackIntervalMin: 20,
  healthPackIntervalMax: 40,
  healthPackLifespanSeconds: 10,
  healthPackHealPercent: 0.5,
  safetyRadius: 140,
  scorePerKill: 100,
  spawnGraceSeconds: 3,
  knockbackPixels: 28,
  comboWindowSeconds: 2.5,
  comboStep: 0.1,
  comboMaxMultiplier: 3,
  dashSpeed: 520,
  dashDurationSeconds: 0.16,
  dashCooldownSeconds: 1.6,
  enemyHealthGrowthPerMinute: 0.45,
  enemySpeedGrowthPerMinute: 0.1,
  clearParSeconds: 60,
  clearBonusPerSecond: 50,
  surgeStartSeconds: 150,
  surgeSpawnGrowthPerMinute: 1.2,
  surgeHealthGrowthPerMinute: 1.5,
  surgeSpeedGrowthPerMinute: 0.3,
  surgeDamageGrowthPerMinute: 0.5,
  surgeEliteIntervalSeconds: 30,
  maxActiveEnemies: 140,
  archetypes: clone(DEFAULT_ARCHETYPES),
  waves: clone(DEFAULT_WAVES),
  weapons: clone(DEFAULT_WEAPONS),
  upgrades: clone(DEFAULT_UPGRADES),
  metaUpgrades: clone(DEFAULT_META_UPGRADES),
  startingWeapons: ['blaster'],
  arenaLayout: 'random',
};

export const TEST_CONFIG: GameplayConfig = {
  ...clone(DEFAULT_CONFIG),
  roundDurationSeconds: 12,
  spawnGraceSeconds: 1,
  arenaLayout: 'pillars',
  waves: clone(TEST_WAVES),
};

const RANGES: Record<string, { min: number; max: number }> = {
  roundDurationSeconds: { min: 0, max: 600 },
  playerStartingHealth: { min: 1, max: 1000 },
  playerSpeed: { min: 50, max: 500 },
  enemyBaseHealth: { min: 1, max: 500 },
  enemyBaseSpeed: { min: 10, max: 300 },
  enemySpawnInterval: { min: 0.2, max: 10 },
  attackDamage: { min: 1, max: 500 },
  attackCooldown: { min: 0.1, max: 5 },
  attackProjectiles: { min: 1, max: 7 },
  attackSpreadDegrees: { min: 0, max: 60 },
  coinRewardPerKill: { min: 0, max: 1000 },
  xpRewardPerKill: { min: 0, max: 1000 },
  xpRequiredForFirstLevel: { min: 1, max: 10000 },
  xpThresholdGrowth: { min: 1, max: 3 },
  spawnGraceSeconds: { min: 0, max: 30 },
  attackConeDegrees: { min: 20, max: 180 },
  pickupPullRadius: { min: 0, max: 200 },
  pickupPullSpeed: { min: 0, max: 400 },
  healthPackIntervalMin: { min: 0, max: 300 },
  healthPackIntervalMax: { min: 0, max: 600 },
  healthPackLifespanSeconds: { min: 1, max: 60 },
  healthPackHealPercent: { min: 0.05, max: 1 },
  knockbackPixels: { min: 0, max: 120 },
  comboWindowSeconds: { min: 0, max: 10 },
  comboStep: { min: 0, max: 1 },
  comboMaxMultiplier: { min: 1, max: 10 },
  dashSpeed: { min: 0, max: 1200 },
  dashDurationSeconds: { min: 0, max: 1 },
  dashCooldownSeconds: { min: 0.2, max: 30 },
  enemyHealthGrowthPerMinute: { min: 0, max: 3 },
  enemySpeedGrowthPerMinute: { min: 0, max: 1 },
  clearParSeconds: { min: 0, max: 600 },
  clearBonusPerSecond: { min: 0, max: 1000 },
  surgeStartSeconds: { min: 0, max: 3600 },
  surgeSpawnGrowthPerMinute: { min: 0, max: 10 },
  surgeHealthGrowthPerMinute: { min: 0, max: 10 },
  surgeSpeedGrowthPerMinute: { min: 0, max: 5 },
  surgeDamageGrowthPerMinute: { min: 0, max: 5 },
  surgeEliteIntervalSeconds: { min: 0, max: 600 },
  maxActiveEnemies: { min: 10, max: 400 },
};

const NESTED = new Set([
  'archetypes',
  'waves',
  'weapons',
  'upgrades',
  'metaUpgrades',
  'startingWeapons',
  'arenaLayout',
]);

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function num(raw: unknown, fallback: number, min: number, max: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return fallback;
  }
  return clamp(raw, min, max);
}

function parseMix(raw: unknown, fallback: EnemyMix): EnemyMix {
  if (!raw || typeof raw !== 'object') {
    return { ...fallback };
  }
  const src = raw as Record<string, unknown>;
  return {
    chaser: num(src.chaser, fallback.chaser, 0, 100),
    swarm: num(src.swarm, fallback.swarm, 0, 100),
    brute: num(src.brute, fallback.brute, 0, 100),
    elite: num(src.elite, fallback.elite, 0, 100),
  };
}

function parseArchetype(kind: EnemyKind, raw: unknown): EnemyArchetype {
  const fallback = DEFAULT_ARCHETYPES[kind];
  if (!raw || typeof raw !== 'object') {
    return { ...fallback };
  }
  const src = raw as Record<string, unknown>;
  return {
    kind,
    health: num(src.health, fallback.health, 1, 500),
    speed: num(src.speed, fallback.speed, 0, 300),
    radius: num(src.radius, fallback.radius, 4, 48),
    contactDamage: num(src.contactDamage, fallback.contactDamage, 0, 100),
    packSize: Math.round(num(src.packSize, fallback.packSize, 1, 8)),
    rewardMultiplier: num(src.rewardMultiplier, fallback.rewardMultiplier, 0, 100),
  };
}

function parseWave(raw: unknown): WaveDefinition | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }
  const src = raw as Record<string, unknown>;
  return {
    atSecond: num(src.atSecond, 0, 0, 600),
    spawnInterval: num(src.spawnInterval, 2, 0, 10),
    mix: parseMix(src.mix, { chaser: 1, swarm: 0, brute: 0, elite: 0 }),
    elites: Math.round(num(src.elites, 0, 0, 10)),
  };
}

function parseWeapon(raw: unknown): WeaponDefinition | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }
  const src = raw as Record<string, unknown>;
  if (typeof src.id !== 'string' || src.id.length === 0) {
    return undefined;
  }
  const kind = WEAPON_KINDS.includes(src.kind as WeaponKind) ? (src.kind as WeaponKind) : 'melee';
  return {
    id: src.id.slice(0, 32),
    kind,
    cooldown: num(src.cooldown, 0.45, 0.05, 5),
    damage: num(src.damage, 24, 1, 500),
    range: num(src.range, 84, 8, 600),
    coneDegrees: num(src.coneDegrees, 70, 0, 180),
    projectileSpeed: num(src.projectileSpeed, 0, 0, 800),
    projectileRadius: num(src.projectileRadius, 0, 0, 32),
    orbitRadius: num(src.orbitRadius, 0, 0, 200),
    orbitCount: Math.round(num(src.orbitCount, 0, 0, 6)),
    projectileCount: Math.round(num(src.projectileCount, 1, 1, 7)),
    spreadDegrees: num(src.spreadDegrees, 0, 0, 60),
    coinCost: num(src.coinCost, 0, 0, 10000),
  };
}

function parseUpgrade(raw: unknown): UpgradeDefinition | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }
  const src = raw as Record<string, unknown>;
  if (!UPGRADE_IDS.includes(src.id as UpgradeDefinition['id'])) {
    return undefined;
  }
  const modsRaw =
    src.mods && typeof src.mods === 'object' ? (src.mods as Record<string, unknown>) : {};
  const mods: UpgradeMods = {
    playerSpeed: num(modsRaw.playerSpeed, 0, 0, 200),
    attackDamage: num(modsRaw.attackDamage, 0, 0, 200),
    attackRange: num(modsRaw.attackRange, 0, 0, 200),
    attackConeDegrees: num(modsRaw.attackConeDegrees, 0, 0, 90),
    maxHealth: num(modsRaw.maxHealth, 0, 0, 200),
    pickupPullRadius: num(modsRaw.pickupPullRadius, 0, 0, 200),
    cooldownCut: num(modsRaw.cooldownCut, 0, 0, 1),
    coinBonus: num(modsRaw.coinBonus, 0, 0, 5),
    projectileCount: Math.round(num(modsRaw.projectileCount, 0, 0, 3)),
  };
  return {
    id: src.id as UpgradeDefinition['id'],
    label: typeof src.label === 'string' ? src.label.slice(0, 24) : String(src.id),
    mods,
    coinCost: num(src.coinCost, 0, 0, 10000),
  };
}

function parseMetaUpgrade(raw: unknown): MetaUpgradeDefinition | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }
  const src = raw as Record<string, unknown>;
  if (typeof src.id !== 'string' || src.id.length === 0) {
    return undefined;
  }
  const per =
    src.perLevel && typeof src.perLevel === 'object'
      ? (src.perLevel as Record<string, unknown>)
      : {};
  return {
    id: src.id.slice(0, 32),
    label: typeof src.label === 'string' ? src.label.slice(0, 24) : src.id.slice(0, 24),
    hint: typeof src.hint === 'string' ? src.hint.slice(0, 48) : '',
    maxLevel: Math.round(num(src.maxLevel, 5, 1, 20)),
    baseCost: num(src.baseCost, 100, 1, 100000),
    costGrowth: num(src.costGrowth, 1.5, 1, 5),
    perLevel: {
      maxHealth: num(per.maxHealth, 0, 0, 200),
      attackDamage: num(per.attackDamage, 0, 0, 100),
      playerSpeed: num(per.playerSpeed, 0, 0, 100),
      coinBonus: num(per.coinBonus, 0, 0, 5),
    },
  };
}

export function parseGameplayConfig(input: unknown): GameplayConfig {
  const src = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const next: GameplayConfig = clone(DEFAULT_CONFIG);
  for (const key of Object.keys(DEFAULT_CONFIG) as (keyof GameplayConfig)[]) {
    if (NESTED.has(key)) {
      continue;
    }
    const raw = src[key];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      continue;
    }
    const range = RANGES[key];
    next[key] = (range ? clamp(raw, range.min, range.max) : raw) as never;
  }

  if (src.archetypes && typeof src.archetypes === 'object') {
    const pack = src.archetypes as Record<string, unknown>;
    for (const kind of ENEMY_KINDS) {
      next.archetypes[kind] = parseArchetype(kind, pack[kind]);
    }
  }

  if (Array.isArray(src.waves)) {
    const waves = src.waves.map(parseWave).filter((wave): wave is WaveDefinition => Boolean(wave));
    if (waves.length > 0) {
      next.waves = waves.sort((a, b) => a.atSecond - b.atSecond);
    }
  }

  if (Array.isArray(src.weapons)) {
    const weapons = src.weapons
      .map(parseWeapon)
      .filter((weapon): weapon is WeaponDefinition => Boolean(weapon));
    if (weapons.length > 0) {
      next.weapons = weapons;
    }
  }

  if (Array.isArray(src.upgrades)) {
    const upgrades = src.upgrades
      .map(parseUpgrade)
      .filter((upgrade): upgrade is UpgradeDefinition => Boolean(upgrade));
    if (upgrades.length > 0) {
      next.upgrades = upgrades;
    }
  }

  if (Array.isArray(src.metaUpgrades)) {
    const rows = src.metaUpgrades
      .map(parseMetaUpgrade)
      .filter((row): row is MetaUpgradeDefinition => Boolean(row));
    if (rows.length > 0) {
      next.metaUpgrades = rows;
    }
  }

  if (Array.isArray(src.startingWeapons)) {
    const ids = src.startingWeapons.filter(
      (id): id is string => typeof id === 'string' && next.weapons.some((w) => w.id === id),
    );
    if (ids.length > 0) {
      next.startingWeapons = ids;
    }
  }

  if (src.arenaLayout === 'random' || isArenaLayout(src.arenaLayout)) {
    next.arenaLayout = src.arenaLayout;
  }

  next.attackProjectiles = Math.round(next.attackProjectiles);
  syncPrimaryWeapon(next);
  return next;
}

/**
 * The attack fields of the config are the stats of the primary weapon, the
 * first starting weapon. Call this after changing them.
 */
export function syncPrimaryWeapon(config: GameplayConfig): void {
  const primary = config.weapons.find((weapon) => weapon.id === config.startingWeapons[0]);
  if (!primary) {
    return;
  }
  primary.damage = config.attackDamage;
  primary.cooldown = config.attackCooldown;
  if (primary.kind === 'melee') {
    primary.range = config.attackRange;
    primary.coneDegrees = config.attackConeDegrees;
  } else if (primary.kind === 'projectile') {
    primary.projectileCount = config.attackProjectiles;
    primary.spreadDegrees = config.attackSpreadDegrees;
  }
}

export function copyConfig(config: GameplayConfig): GameplayConfig {
  return clone(config);
}
