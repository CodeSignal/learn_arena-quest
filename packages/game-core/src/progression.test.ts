import { expect, test } from 'vitest';
import {
  DEFAULT_CONFIG,
  DEFAULT_META_UPGRADES,
  applyUpgrade,
  applyWeaponHit,
  collectPickup,
  comboMultiplier,
  createWorld,
  dashReadiness,
  isEndless,
  isSpawning,
  leaderboardWindow,
  metaUpgradeCost,
  parseGameplayConfig,
  purchaseMetaUpgrade,
  rankLeaderboard,
  rivalLeaderboard,
  step,
  surgeMinutes,
  type EnemyKind,
  type PlayerProfile,
  type World,
} from './index.js';

const idle = { moveX: 0, moveY: 0, attack: false, pauseToggle: false };

function addEnemy(world: World, kind: EnemyKind, dx = 400): number {
  const archetype = world.config.archetypes[kind];
  const id = world.nextEnemyId;
  world.enemies.push({
    id,
    kind,
    x: world.player.x + dx,
    y: world.player.y,
    radius: archetype.radius,
    health: archetype.health,
    speed: 0,
    contactDamage: archetype.contactDamage,
  });
  world.nextEnemyId += 1;
  return id;
}

function kill(world: World, kind: EnemyKind): void {
  const id = addEnemy(world, kind);
  const enemy = world.enemies.find((item) => item.id === id);
  if (!enemy) {
    throw new Error('enemy missing');
  }
  applyWeaponHit(world, enemy, 100000, 'cleave');
}

function profile(coins: number): PlayerProfile {
  return {
    playerId: 'p1',
    displayName: 'Ada',
    createdAt: '2026-01-01T00:00:00.000Z',
    totalSessions: 0,
    lifetimeCoins: coins,
    availableCoins: coins,
    highestScore: 0,
    unlockedUpgrades: [],
    equippedWeapons: ['cleave'],
    metaUpgrades: {},
  };
}

test('kills inside the combo window raise the score multiplier up to the cap', () => {
  const world = createWorld(DEFAULT_CONFIG);
  kill(world, 'chaser');
  expect(world.score).toBe(100);
  kill(world, 'chaser');
  expect(world.combo).toBe(2);
  expect(world.score).toBe(100 + 110);
  for (let index = 0; index < 40; index += 1) {
    kill(world, 'chaser');
  }
  expect(comboMultiplier(world)).toBe(DEFAULT_CONFIG.comboMaxMultiplier);
  expect(world.bestCombo).toBe(42);
});

test('the combo resets once the window lapses and never changes coins', () => {
  const world = createWorld({ ...DEFAULT_CONFIG, spawnGraceSeconds: 30 });
  kill(world, 'chaser');
  kill(world, 'chaser');
  step(world, DEFAULT_CONFIG.comboWindowSeconds + 0.1, idle);
  expect(comboMultiplier(world)).toBe(1);
  kill(world, 'chaser');
  expect(world.combo).toBe(1);
  expect(world.pickups.map((pickup) => pickup.coins)).toEqual([10, 10, 10]);
});

test('rewards scale with the archetype multiplier', () => {
  const world = createWorld(DEFAULT_CONFIG);
  kill(world, 'swarm');
  kill(world, 'brute');
  kill(world, 'elite');
  expect(world.pickups.map((pickup) => pickup.coins)).toEqual([5, 30, 150]);
  expect(world.killsByKind.elite).toBe(1);
});

test('a wave with elites spawns them once when it begins', () => {
  const world = createWorld({
    ...DEFAULT_CONFIG,
    spawnGraceSeconds: 0,
    waves: [
      {
        atSecond: 0,
        spawnInterval: 0,
        mix: { chaser: 1, swarm: 0, brute: 0, elite: 0 },
        elites: 2,
      },
    ],
  });
  step(world, 0.1, idle);
  step(world, 0.1, idle);
  expect(world.enemies.filter((enemy) => enemy.kind === 'elite')).toHaveLength(2);
});

test('dash moves fast, grants invulnerability, then goes on cooldown', () => {
  const world = createWorld({ ...DEFAULT_CONFIG, spawnGraceSeconds: 30 });
  const x0 = world.player.x;
  step(world, 0.1, { ...idle, moveX: 1, dash: true });
  expect(world.player.x - x0).toBeCloseTo(DEFAULT_CONFIG.dashSpeed * 0.1, 5);
  expect(world.player.invulnerableUntil).toBeGreaterThan(world.elapsedSeconds);
  expect(dashReadiness(world)).toBeLessThan(1);
  const readyAt = world.player.dashReadyAt;
  step(world, 0.5, { ...idle, moveX: 1, dash: true });
  expect(world.player.dashReadyAt).toBe(readyAt);
  step(world, DEFAULT_CONFIG.dashCooldownSeconds, idle);
  expect(dashReadiness(world)).toBe(1);
});

test('auto-attack only fires when an enemy is in reach', () => {
  const world = createWorld({ ...DEFAULT_CONFIG, spawnGraceSeconds: 30 });
  step(world, 0.1, { ...idle, autoAttack: true });
  expect(world.nextProjectileId).toBe(1);
  addEnemy(world, 'chaser', 300);
  step(world, 0.01, { ...idle, autoAttack: true });
  expect(world.nextProjectileId).toBe(2);
  expect(world.projectiles[0]?.weaponId).toBe('blaster');
});

test('the volley upgrade adds a bullet and fans the shot around the aim', () => {
  const world = createWorld({ ...DEFAULT_CONFIG, spawnGraceSeconds: 30 });
  world.awaitingUpgrade = true;
  world.upgradeChoices = ['volley'];
  applyUpgrade(world, 'volley');
  world.awaitingUpgrade = true;
  world.upgradeChoices = ['volley'];
  applyUpgrade(world, 'volley');
  expect(world.config.attackProjectiles).toBe(3);
  step(world, 0.001, { ...idle, aimX: 1, aimY: 0, attack: true });
  expect(world.projectiles).toHaveLength(3);
  const angles = world.projectiles.map((shot) => (Math.atan2(shot.vy, shot.vx) * 180) / Math.PI);
  expect(angles[0]).toBeCloseTo(-12, 5);
  expect(angles[1]).toBeCloseTo(0, 5);
  expect(angles[2]).toBeCloseTo(12, 5);
});

test('attack stats belong to whichever weapon is the primary', () => {
  const bullets = parseGameplayConfig({ attackDamage: 31, attackCooldown: 0.3 });
  expect(bullets.weapons.find((weapon) => weapon.id === 'blaster')).toMatchObject({
    damage: 31,
    cooldown: 0.3,
  });
  expect(bullets.weapons.find((weapon) => weapon.id === 'cleave')?.damage).toBe(30);
  const melee = parseGameplayConfig({ attackDamage: 31, startingWeapons: ['cleave'] });
  expect(melee.weapons.find((weapon) => weapon.id === 'cleave')?.damage).toBe(31);
  expect(melee.weapons.find((weapon) => weapon.id === 'blaster')?.damage).toBe(24);
});

test('level-up offers three seeded choices and rejects anything else', () => {
  const worldA = createWorld(DEFAULT_CONFIG);
  const worldB = createWorld(DEFAULT_CONFIG);
  for (const world of [worldA, worldB]) {
    kill(world, 'elite');
    const gem = world.pickups[0];
    if (!gem) {
      throw new Error('no gem');
    }
    collectPickup(world, gem);
  }
  expect(worldA.awaitingUpgrade).toBe(true);
  expect(worldA.upgradeChoices).toHaveLength(3);
  expect(new Set(worldA.upgradeChoices).size).toBe(3);
  expect(worldA.upgradeChoices).toEqual(worldB.upgradeChoices);
  const offered = worldA.upgradeChoices;
  const refused = worldA.config.upgrades.find((upgrade) => !offered.includes(upgrade.id));
  if (!refused) {
    throw new Error('expected an upgrade outside the offer');
  }
  applyUpgrade(worldA, refused.id);
  expect(worldA.awaitingUpgrade).toBe(true);
  const chosen = offered[0];
  if (!chosen) {
    throw new Error('no choice');
  }
  applyUpgrade(worldA, chosen);
  expect(worldA.awaitingUpgrade).toBe(false);
  expect(worldA.upgradeChoices).toEqual([]);
});

test('upgrade choices do not shift the spawn schedule', () => {
  const plain = createWorld({ ...DEFAULT_CONFIG, xpRequiredForFirstLevel: 10000 });
  const leveled = createWorld({ ...DEFAULT_CONFIG, xpRequiredForFirstLevel: 10000 });
  leveled.choiceRng();
  leveled.choiceRng();
  for (let tick = 0; tick < 300; tick += 1) {
    step(plain, 0.1, idle);
    step(leveled, 0.1, idle);
  }
  expect(leveled.enemies.map((enemy) => enemy.kind)).toEqual(
    plain.enemies.map((enemy) => enemy.kind),
  );
});

test('permanent upgrades change the round and cost more each level', () => {
  const base = createWorld(DEFAULT_CONFIG);
  const boosted = createWorld(DEFAULT_CONFIG, [], {
    meta: { vitality: 2, might: 1, fleet: 1, fortune: 3, unknown: 9 },
  });
  expect(boosted.player.maxHealth).toBe(base.player.maxHealth + 24);
  expect(boosted.config.attackDamage).toBe(base.config.attackDamage + 3);
  expect(boosted.config.playerSpeed).toBe(base.config.playerSpeed + 8);
  expect(boosted.coinMultiplier).toBeCloseTo(1.3, 5);
  kill(boosted, 'chaser');
  expect(boosted.pickups[0]?.coins).toBe(13);
  const vitality = DEFAULT_META_UPGRADES[0];
  if (!vitality) {
    throw new Error('missing catalog row');
  }
  expect(metaUpgradeCost(vitality, 0)).toBe(150);
  expect(metaUpgradeCost(vitality, 1)).toBe(240);
});

test('buying a permanent upgrade spends coins and refuses what is not allowed', () => {
  const rich = purchaseMetaUpgrade(profile(150), 'vitality', DEFAULT_META_UPGRADES);
  expect(rich.availableCoins).toBe(0);
  expect(rich.metaUpgrades.vitality).toBe(1);
  expect(rich.lifetimeCoins).toBe(150);
  const poor = profile(149);
  expect(purchaseMetaUpgrade(poor, 'vitality', DEFAULT_META_UPGRADES)).toBe(poor);
  const maxed = { ...profile(100000), metaUpgrades: { vitality: 5 } };
  expect(purchaseMetaUpgrade(maxed, 'vitality', DEFAULT_META_UPGRADES)).toBe(maxed);
  expect(purchaseMetaUpgrade(maxed, 'nope', DEFAULT_META_UPGRADES)).toBe(maxed);
});

test('events carry player and session ids when the round has them', () => {
  const world = createWorld(DEFAULT_CONFIG, [], { playerId: 'p1', sessionId: 's1' });
  expect(world.events[0]).toMatchObject({
    eventType: 'session_started',
    playerId: 'p1',
    sessionId: 's1',
  });
  expect(createWorld(DEFAULT_CONFIG).events[0]).not.toHaveProperty('playerId');
});

test('the rival leaderboard is deterministic, labeled, and ranks the player', () => {
  const rivals = rivalLeaderboard(7);
  expect(rivalLeaderboard(7)).toEqual(rivals);
  expect(rivals).toHaveLength(24);
  expect(rivals.every((entry) => entry.simulated)).toBe(true);
  const top = Math.max(...rivals.map((entry) => entry.score));
  const ranked = rankLeaderboard(rivals, { playerId: 'p1', displayName: 'Ada', score: top + 1 });
  expect(ranked[0]).toMatchObject({ rank: 1, isPlayer: true, simulated: false });
  const last = rankLeaderboard(rivals, { playerId: 'p1', displayName: 'Ada', score: 0 });
  expect(last.at(-1)?.isPlayer).toBe(true);
  const window = leaderboardWindow(last, 3);
  expect(window.map((entry) => entry.rank)).toEqual([1, 2, 3, 24, 25]);
});

test('spawning stops when the window closes and the round waits for the arena to be cleared', () => {
  const world = createWorld({
    ...DEFAULT_CONFIG,
    roundDurationSeconds: 5,
    spawnGraceSeconds: 0,
    archetypes: {
      ...DEFAULT_CONFIG.archetypes,
      chaser: { ...DEFAULT_CONFIG.archetypes.chaser, speed: 0, contactDamage: 0 },
    },
    waves: [
      {
        atSecond: 0,
        spawnInterval: 1,
        mix: { chaser: 1, swarm: 0, brute: 0, elite: 0 },
        elites: 0,
      },
    ],
  });
  for (let tick = 0; tick < 52; tick += 1) {
    step(world, 0.1, idle);
  }
  expect(isSpawning(world)).toBe(false);
  const spawned = world.enemies.length;
  expect(spawned).toBeGreaterThan(0);
  for (let tick = 0; tick < 100; tick += 1) {
    step(world, 0.1, idle);
  }
  expect(world.enemies).toHaveLength(spawned);
  expect(world.phase).toBe('playing');
  for (const enemy of [...world.enemies]) {
    applyWeaponHit(world, enemy, 100000, 'blaster');
  }
  step(world, 0.1, idle);
  expect(world.phase).toBe('survived');
  expect(world.elapsedSeconds).toBeGreaterThan(15);
  expect(world.events.at(-1)).toMatchObject({
    eventType: 'session_ended',
    properties: { outcome: 'survived', kills: spawned },
  });
});

test('clearing the arena early does not end the round while the window is open', () => {
  const world = createWorld({ ...DEFAULT_CONFIG, roundDurationSeconds: 10, spawnGraceSeconds: 30 });
  step(world, 5, idle);
  expect(world.enemies).toHaveLength(0);
  expect(world.phase).toBe('playing');
  step(world, 5.1, idle);
  expect(world.phase).toBe('survived');
  // Cleared 0.1 s after a 10 s window with 60 s of par left: 59.9 s × 50 points.
  expect(world.clearBonus).toBe(2995);
  expect(world.score).toBe(10 + 2995);
});

test('a slow clear earns no speed bonus', () => {
  const world = createWorld({
    ...DEFAULT_CONFIG,
    roundDurationSeconds: 5,
    clearParSeconds: 10,
    spawnGraceSeconds: 30,
  });
  addEnemy(world, 'chaser', 900);
  step(world, 20, idle);
  expect(world.phase).toBe('playing');
  kill(world, 'chaser');
  const enemy = world.enemies[0];
  if (enemy) {
    applyWeaponHit(world, enemy, 100000, 'blaster');
  }
  step(world, 0.1, idle);
  expect(world.phase).toBe('survived');
  expect(world.clearBonus).toBe(0);
});

test('the default round is endless: spawning never stops and an empty arena is not a win', () => {
  const world = createWorld({ ...DEFAULT_CONFIG, spawnGraceSeconds: 0 });
  expect(isEndless(world)).toBe(true);
  for (let tick = 0; tick < 400; tick += 1) {
    step(world, 1, idle);
    world.enemies = [];
    world.player.health = world.player.maxHealth;
  }
  expect(world.elapsedSeconds).toBe(400);
  expect(isSpawning(world)).toBe(true);
  expect(world.phase).toBe('playing');
  expect(world.nextEnemyId).toBeGreaterThan(400);
});

test('the surge makes later enemies tougher, faster, harder-hitting, and more frequent', () => {
  const config = {
    ...DEFAULT_CONFIG,
    spawnGraceSeconds: 0,
    enemyHealthGrowthPerMinute: 0,
    enemySpeedGrowthPerMinute: 0,
    surgeStartSeconds: 10,
    surgeEliteIntervalSeconds: 0,
    waves: [
      {
        atSecond: 0,
        spawnInterval: 1,
        mix: { chaser: 1, swarm: 0, brute: 0, elite: 0 },
        elites: 0,
      },
    ],
  };
  const world = createWorld(config);
  step(world, 1, idle);
  const early = world.enemies.at(-1);
  expect(surgeMinutes(world)).toBe(0);
  expect(early).toMatchObject({ health: 24, speed: 64, contactDamage: 8 });
  world.enemies = [];
  world.elapsedSeconds = 70;
  const before = world.nextEnemyId;
  step(world, 1, idle);
  expect(surgeMinutes(world)).toBeCloseTo(61 / 60, 5);
  const late = world.enemies.at(-1);
  expect(late?.health).toBeGreaterThan(24 * 2.4);
  expect(late?.speed).toBeGreaterThan(64 * 1.25);
  expect(late?.contactDamage).toBeGreaterThan(8);
  expect(world.nextEnemyId - before).toBeGreaterThanOrEqual(2);
});

test('the surge sends an elite on its interval, and never applies in window mode', () => {
  const quiet = [
    { atSecond: 0, spawnInterval: 0, mix: { chaser: 1, swarm: 0, brute: 0, elite: 0 }, elites: 0 },
  ];
  const endless = createWorld({
    ...DEFAULT_CONFIG,
    surgeStartSeconds: 5,
    surgeEliteIntervalSeconds: 10,
    waves: quiet,
  });
  for (let tick = 0; tick < 26; tick += 1) {
    step(endless, 1, idle);
    endless.player.health = endless.player.maxHealth;
  }
  expect(endless.enemies.filter((enemy) => enemy.kind === 'elite')).toHaveLength(2);
  const window = createWorld({
    ...DEFAULT_CONFIG,
    roundDurationSeconds: 60,
    surgeStartSeconds: 5,
    surgeEliteIntervalSeconds: 10,
    waves: quiet,
  });
  for (let tick = 0; tick < 26; tick += 1) {
    step(window, 1, idle);
  }
  expect(surgeMinutes(window)).toBe(0);
  expect(window.enemies).toHaveLength(0);
});

test('active enemies never exceed the cap', () => {
  const world = createWorld({
    ...DEFAULT_CONFIG,
    spawnGraceSeconds: 0,
    maxActiveEnemies: 12,
    archetypes: {
      ...DEFAULT_CONFIG.archetypes,
      chaser: { ...DEFAULT_CONFIG.archetypes.chaser, speed: 0 },
    },
    waves: [
      {
        atSecond: 0,
        spawnInterval: 0.2,
        mix: { chaser: 1, swarm: 0, brute: 0, elite: 0 },
        elites: 0,
      },
    ],
  });
  for (let tick = 0; tick < 100; tick += 1) {
    step(world, 0.2, idle);
  }
  expect(world.enemies).toHaveLength(12);
});
