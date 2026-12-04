import type { EnemyKind } from './catalogs.js';

export type { EnemyKind, UpgradeId, WeaponKind } from './catalogs.js';
export { ENEMY_KINDS, UPGRADE_IDS, WEAPON_KINDS } from './catalogs.js';

export type RoundPhase = 'playing' | 'paused' | 'survived' | 'defeated';

export interface SimInput {
  moveX: number;
  moveY: number;
  attack: boolean;
  pauseToggle: boolean;
  /** Fire each ready weapon only when an enemy is within its reach. */
  autoAttack?: boolean;
  /** Start a dash if it is off cooldown. */
  dash?: boolean;
  /** When set, facing follows this vector even if the player is standing still. */
  aimX?: number;
  aimY?: number;
}

export interface ActorBody {
  id: number;
  x: number;
  y: number;
  radius: number;
}

export interface Enemy extends ActorBody {
  kind: EnemyKind;
  health: number;
  speed: number;
  contactDamage: number;
}

export type PickupKind = 'gem' | 'health';

export interface Pickup extends ActorBody {
  kind?: PickupKind;
  coins: number;
  xp: number;
  expiresAt?: number;
}

export interface Projectile extends ActorBody {
  vx: number;
  vy: number;
  damage: number;
  maxRange: number;
  traveled: number;
  weaponId: string;
}

export interface AttackFlash {
  x: number;
  y: number;
  facingX: number;
  facingY: number;
  range: number;
  coneDegrees: number;
  innerRadius: number;
  until: number;
}

export interface PlayerProfile {
  playerId: string;
  displayName: string;
  createdAt: string;
  totalSessions: number;
  lifetimeCoins: number;
  availableCoins: number;
  highestScore: number;
  unlockedUpgrades: string[];
  equippedWeapons: string[];
  /** Owned level per permanent upgrade id. */
  metaUpgrades: Record<string, number>;
}

export interface SessionResult {
  sessionId: string;
  playerId: string;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  score: number;
  kills: number;
  coinsEarned: number;
  xpEarned: number;
  levelReached: number;
  outcome: 'survived' | 'defeated' | 'abandoned';
  configVersion: string;
  experimentAssignments: Record<string, string>;
}

export type { GameplayEvent, GameplayEventType } from './events.js';
