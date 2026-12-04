export const ENEMY_KINDS = ['chaser', 'swarm', 'brute', 'elite'] as const;
export type EnemyKind = (typeof ENEMY_KINDS)[number];

export interface EnemyMix {
  chaser: number;
  swarm: number;
  brute: number;
  elite: number;
}

export interface EnemyArchetype {
  kind: EnemyKind;
  health: number;
  speed: number;
  radius: number;
  contactDamage: number;
  packSize: number;
  /** Scales the base coin and XP reward per kill. */
  rewardMultiplier: number;
}

export interface WaveDefinition {
  atSecond: number;
  spawnInterval: number;
  mix: EnemyMix;
  /** Elites spawned once when this wave begins. */
  elites: number;
}

export const WEAPON_KINDS = ['melee', 'projectile', 'orbit'] as const;
export type WeaponKind = (typeof WEAPON_KINDS)[number];

export interface WeaponDefinition {
  id: string;
  kind: WeaponKind;
  cooldown: number;
  damage: number;
  range: number;
  coneDegrees: number;
  projectileSpeed: number;
  projectileRadius: number;
  orbitRadius: number;
  orbitCount: number;
  /** Bullets fired per shot by a projectile weapon. */
  projectileCount: number;
  /** Angle between neighbouring bullets of one shot. */
  spreadDegrees: number;
  coinCost: number;
}

export const UPGRADE_IDS = [
  'swift',
  'steel',
  'hardy',
  'magnet',
  'haste',
  'greed',
  'volley',
] as const;
export type UpgradeId = (typeof UPGRADE_IDS)[number];

export interface UpgradeMods {
  playerSpeed: number;
  attackDamage: number;
  attackRange: number;
  attackConeDegrees: number;
  maxHealth: number;
  pickupPullRadius: number;
  /** Seconds removed from the attack cooldown. */
  cooldownCut: number;
  /** Added to the coin multiplier, e.g. 0.25 for +25%. */
  coinBonus: number;
  /** Extra bullets per shot for the primary weapon. */
  projectileCount: number;
}

export interface UpgradeDefinition {
  id: UpgradeId;
  label: string;
  mods: UpgradeMods;
  coinCost: number;
}

export const DEFAULT_ARCHETYPES: Record<EnemyKind, EnemyArchetype> = {
  chaser: {
    kind: 'chaser',
    health: 24,
    speed: 64,
    radius: 14,
    contactDamage: 8,
    packSize: 1,
    rewardMultiplier: 1,
  },
  swarm: {
    kind: 'swarm',
    health: 1,
    speed: 100,
    radius: 8,
    contactDamage: 5,
    packSize: 3,
    rewardMultiplier: 0.5,
  },
  brute: {
    kind: 'brute',
    health: 70,
    speed: 36,
    radius: 22,
    contactDamage: 16,
    packSize: 1,
    rewardMultiplier: 3,
  },
  elite: {
    kind: 'elite',
    health: 420,
    speed: 46,
    radius: 30,
    contactDamage: 22,
    packSize: 1,
    rewardMultiplier: 15,
  },
};

/** The spawn window is three minutes by default: a ramp, a rest beat, then two elite waves. */
export const DEFAULT_WAVES: WaveDefinition[] = [
  { atSecond: 0, spawnInterval: 1.9, mix: { chaser: 1, swarm: 0, brute: 0, elite: 0 }, elites: 0 },
  { atSecond: 22, spawnInterval: 1.6, mix: { chaser: 3, swarm: 1, brute: 0, elite: 0 }, elites: 0 },
  {
    atSecond: 50,
    spawnInterval: 1.35,
    mix: { chaser: 2, swarm: 2, brute: 1, elite: 0 },
    elites: 0,
  },
  { atSecond: 80, spawnInterval: 0, mix: { chaser: 0, swarm: 0, brute: 0, elite: 0 }, elites: 0 },
  {
    atSecond: 88,
    spawnInterval: 1.25,
    mix: { chaser: 2, swarm: 3, brute: 1, elite: 0 },
    elites: 1,
  },
  {
    atSecond: 125,
    spawnInterval: 1.05,
    mix: { chaser: 1, swarm: 3, brute: 2, elite: 0 },
    elites: 0,
  },
  {
    atSecond: 152,
    spawnInterval: 0.9,
    mix: { chaser: 1, swarm: 2, brute: 2, elite: 0 },
    elites: 1,
  },
];

export const TEST_WAVES: WaveDefinition[] = [
  { atSecond: 0, spawnInterval: 1.6, mix: { chaser: 1, swarm: 0, brute: 0, elite: 0 }, elites: 0 },
  { atSecond: 4, spawnInterval: 1.3, mix: { chaser: 2, swarm: 1, brute: 0, elite: 0 }, elites: 0 },
  { atSecond: 8, spawnInterval: 1.1, mix: { chaser: 1, swarm: 2, brute: 1, elite: 0 }, elites: 1 },
];

const WEAPON_BASE = {
  coneDegrees: 0,
  projectileSpeed: 0,
  projectileRadius: 0,
  orbitRadius: 0,
  orbitCount: 0,
  projectileCount: 1,
  spreadDegrees: 0,
};

export const DEFAULT_WEAPONS: WeaponDefinition[] = [
  {
    ...WEAPON_BASE,
    id: 'blaster',
    kind: 'projectile',
    cooldown: 0.45,
    damage: 24,
    range: 440,
    projectileSpeed: 560,
    projectileRadius: 5,
    spreadDegrees: 12,
    coinCost: 0,
  },
  {
    ...WEAPON_BASE,
    id: 'cleave',
    kind: 'melee',
    cooldown: 0.9,
    damage: 30,
    range: 84,
    coneDegrees: 110,
    coinCost: 300,
  },
  {
    ...WEAPON_BASE,
    id: 'dart',
    kind: 'projectile',
    cooldown: 1.2,
    damage: 60,
    range: 520,
    projectileSpeed: 420,
    projectileRadius: 7,
    coinCost: 400,
  },
  {
    ...WEAPON_BASE,
    id: 'orbit',
    kind: 'orbit',
    cooldown: 0.25,
    damage: 12,
    range: 52,
    projectileRadius: 8,
    orbitRadius: 48,
    orbitCount: 1,
    coinCost: 600,
  },
];

export const WEAPON_HINTS: Record<string, string> = {
  blaster: 'Rapid bullets',
  cleave: 'Close-range sweep',
  dart: 'Slow, heavy shot',
  orbit: 'Circling shard',
};

const ZERO_MODS: UpgradeMods = {
  playerSpeed: 0,
  attackDamage: 0,
  attackRange: 0,
  attackConeDegrees: 0,
  maxHealth: 0,
  pickupPullRadius: 0,
  cooldownCut: 0,
  coinBonus: 0,
  projectileCount: 0,
};

export const DEFAULT_UPGRADES: UpgradeDefinition[] = [
  {
    id: 'swift',
    label: 'Swift',
    mods: { ...ZERO_MODS, playerSpeed: 40, pickupPullRadius: 12 },
    coinCost: 0,
  },
  {
    id: 'steel',
    label: 'Steel',
    mods: { ...ZERO_MODS, attackDamage: 8, attackRange: 16, attackConeDegrees: 12 },
    coinCost: 0,
  },
  {
    id: 'hardy',
    label: 'Hardy',
    mods: { ...ZERO_MODS, maxHealth: 30 },
    coinCost: 0,
  },
  {
    id: 'magnet',
    label: 'Magnet',
    mods: { ...ZERO_MODS, pickupPullRadius: 48, playerSpeed: 12 },
    coinCost: 0,
  },
  {
    id: 'haste',
    label: 'Haste',
    mods: { ...ZERO_MODS, cooldownCut: 0.06 },
    coinCost: 0,
  },
  {
    id: 'greed',
    label: 'Greed',
    mods: { ...ZERO_MODS, coinBonus: 0.25 },
    coinCost: 0,
  },
  {
    id: 'volley',
    label: 'Volley',
    mods: { ...ZERO_MODS, projectileCount: 1 },
    coinCost: 0,
  },
];

export const UPGRADE_HINTS: Record<UpgradeId, string> = {
  swift: 'Move faster',
  steel: 'Shots hit harder',
  hardy: 'More max health',
  magnet: 'Pull gems from further',
  haste: 'Fire faster',
  greed: 'Gems give more coins',
  volley: 'One more bullet per shot',
};

export interface MetaUpgradeDefinition {
  id: string;
  label: string;
  hint: string;
  maxLevel: number;
  baseCost: number;
  costGrowth: number;
  /** Added per owned level when a round is created. */
  perLevel: {
    maxHealth: number;
    attackDamage: number;
    playerSpeed: number;
    coinBonus: number;
  };
}

const ZERO_META = { maxHealth: 0, attackDamage: 0, playerSpeed: 0, coinBonus: 0 };

export const DEFAULT_META_UPGRADES: MetaUpgradeDefinition[] = [
  {
    id: 'vitality',
    label: 'Vitality',
    hint: '+12 max health',
    maxLevel: 5,
    baseCost: 150,
    costGrowth: 1.6,
    perLevel: { ...ZERO_META, maxHealth: 12 },
  },
  {
    id: 'might',
    label: 'Might',
    hint: '+3 damage',
    maxLevel: 5,
    baseCost: 180,
    costGrowth: 1.6,
    perLevel: { ...ZERO_META, attackDamage: 3 },
  },
  {
    id: 'fleet',
    label: 'Fleet',
    hint: '+8 speed',
    maxLevel: 5,
    baseCost: 150,
    costGrowth: 1.6,
    perLevel: { ...ZERO_META, playerSpeed: 8 },
  },
  {
    id: 'fortune',
    label: 'Fortune',
    hint: '+10% coins',
    maxLevel: 5,
    baseCost: 220,
    costGrowth: 1.7,
    perLevel: { ...ZERO_META, coinBonus: 0.1 },
  },
];

export function weaponById(weapons: WeaponDefinition[], id: string): WeaponDefinition | undefined {
  return weapons.find((weapon) => weapon.id === id);
}
