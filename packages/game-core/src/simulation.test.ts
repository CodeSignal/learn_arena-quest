import { expect, test } from 'vitest';
import { DEFAULT_CONFIG, parseGameplayConfig } from './config.js';
import { applyUpgrade, createWorld, remainingSeconds, step } from './simulation.js';

const idle = { moveX: 0, moveY: 0, attack: false, pauseToggle: false };

function instant(overrides: Record<string, unknown> = {}) {
  return parseGameplayConfig({
    spawnGraceSeconds: 0,
    waves: [{ atSecond: 0, spawnInterval: 1, mix: { chaser: 1, swarm: 0, brute: 0 } }],
    archetypes: { chaser: { ...DEFAULT_CONFIG.archetypes.chaser, speed: 0 } },
    ...overrides,
  });
}

test('same seed yields the same spawn sequence', () => {
  const config = instant({ seed: 7 });
  const a = createWorld(config);
  const b = createWorld(config);
  step(a, 3, idle);
  step(b, 3, idle);
  expect(a.enemies.map((enemy) => [enemy.kind, enemy.x, enemy.y])).toEqual(
    b.enemies.map((enemy) => [enemy.kind, enemy.x, enemy.y]),
  );
});

test('elapsed time, not frame count, drives spawning', () => {
  const frames = createWorld(instant());
  step(frames, 0.5, idle);
  expect(frames.enemies).toHaveLength(0);
  step(frames, 0.5, idle);
  const oneTick = createWorld(instant());
  step(oneTick, 1, idle);
  expect(frames.enemies).toHaveLength(oneTick.enemies.length);
  expect(frames.enemies.length).toBeGreaterThan(0);
});

test('spawn grace delays the first wave', () => {
  const world = createWorld(parseGameplayConfig({ spawnGraceSeconds: 3 }));
  step(world, 2.9, idle);
  expect(world.enemies).toHaveLength(0);
});

test('player movement is clamped to the arena and sets facing', () => {
  const world = createWorld(DEFAULT_CONFIG);
  step(world, 10, { ...idle, moveX: -1, moveY: -1 });
  expect(world.player.x).toBe(world.config.playerRadius);
  expect(world.player.y).toBe(world.config.playerRadius);
  expect(world.player.facingX).toBeCloseTo(-Math.SQRT1_2, 5);
});

test('engine physics owner updates facing without integrating positions', () => {
  const world = createWorld(DEFAULT_CONFIG);
  world.physicsOwner = 'engine';
  const x = world.player.x;
  step(world, 1, { ...idle, moveX: 1, aimX: 0, aimY: -1 });
  expect(world.player.x).toBe(x);
  expect(world.player.facingX).toBeCloseTo(0, 5);
  expect(world.player.facingY).toBeCloseTo(-1, 5);
});

test('aim updates facing without moving', () => {
  const world = createWorld(DEFAULT_CONFIG);
  const x = world.player.x;
  step(world, 0.5, { ...idle, aimX: 0, aimY: -1 });
  expect(world.player.x).toBe(x);
  expect(world.player.facingX).toBeCloseTo(0, 5);
  expect(world.player.facingY).toBeCloseTo(-1, 5);
});

test('pause freezes simulation', () => {
  const world = createWorld(instant());
  step(world, 1, { ...idle, pauseToggle: true });
  expect(world.phase).toBe('paused');
  step(world, 5, idle);
  expect(world.elapsedSeconds).toBe(0);
  expect(world.enemies).toHaveLength(0);
});

test('cleave damages enemies in the facing cone', () => {
  const world = createWorld(parseGameplayConfig({ attackDamage: 20, startingWeapons: ['cleave'] }));
  world.enemies.push({
    id: 99,
    kind: 'chaser',
    x: world.player.x + 20,
    y: world.player.y,
    radius: 14,
    health: 30,
    speed: 0,
    contactDamage: 8,
  });
  step(world, 0.016, { ...idle, attack: true });
  expect(world.enemies[0]?.health).toBe(10);
});

test('cleave hits enemies overlapping the avatar even behind facing', () => {
  const world = createWorld(parseGameplayConfig({ attackDamage: 20, startingWeapons: ['cleave'] }));
  world.enemies.push({
    id: 2,
    kind: 'chaser',
    x: world.player.x - 20,
    y: world.player.y,
    radius: 14,
    health: 30,
    speed: 0,
    contactDamage: 8,
  });
  step(world, 0.016, { ...idle, attack: true });
  expect(world.enemies[0]?.health).toBe(10);
});

test('cleave misses enemies behind the player outside the avatar', () => {
  const world = createWorld(parseGameplayConfig({ attackDamage: 50, startingWeapons: ['cleave'] }));
  world.enemies.push({
    id: 2,
    kind: 'chaser',
    x: world.player.x - 70,
    y: world.player.y,
    radius: 14,
    health: 30,
    speed: 0,
    contactDamage: 8,
  });
  step(world, 0.016, { ...idle, attack: true });
  expect(world.enemies[0]?.health).toBe(30);
});

test('kills drop pickups that grant coins and xp on collect', () => {
  const world = createWorld(
    parseGameplayConfig({
      attackDamage: 50,
      coinRewardPerKill: 10,
      xpRewardPerKill: 5,
      pickupPullRadius: 0,
    }),
  );
  world.enemies.push({
    id: 1,
    kind: 'chaser',
    x: world.player.x + 40,
    y: world.player.y,
    radius: 14,
    health: 10,
    speed: 0,
    contactDamage: 8,
  });
  step(world, 0.016, { ...idle, attack: true });
  expect(world.kills).toBe(1);
  expect(world.killsByKind.chaser).toBe(1);
  expect(world.pickups).toHaveLength(1);
  expect(world.coins).toBe(0);
  step(world, 0.25, { ...idle, moveX: 1, moveY: 0 });
  expect(world.pickups).toHaveLength(0);
  expect(world.coins).toBe(10);
  expect(world.xp).toBe(5);
});

test('pickup pull draws gems toward the player', () => {
  const world = createWorld(parseGameplayConfig({ pickupPullRadius: 80, pickupPullSpeed: 400 }));
  world.pickups.push({
    id: 1,
    x: world.player.x + 40,
    y: world.player.y,
    radius: 16,
    coins: 10,
    xp: 5,
  });
  step(world, 0.2, idle);
  expect(world.coins).toBe(10);
  expect(world.events.some((event) => event.eventType === 'coin_collected')).toBe(true);
});

test('round ends as survived when time expires', () => {
  const world = createWorld(
    parseGameplayConfig({ roundDurationSeconds: 30, spawnGraceSeconds: 30 }),
  );
  step(world, 30, idle);
  expect(world.phase).toBe('survived');
  expect(remainingSeconds(world)).toBe(0);
  expect(world.events.some((event) => event.eventType === 'session_ended')).toBe(true);
});

test('contact damage can defeat the player', () => {
  const world = createWorld(
    parseGameplayConfig({ playerStartingHealth: 10, invulnerabilitySeconds: 0 }),
  );
  world.enemies.push({
    id: 1,
    kind: 'chaser',
    x: world.player.x,
    y: world.player.y,
    radius: 14,
    health: 30,
    speed: 0,
    contactDamage: 10,
  });
  step(world, 0.016, idle);
  expect(world.phase).toBe('defeated');
});

test('enemies spawn outside the safety radius', () => {
  const world = createWorld(instant());
  step(world, 1, idle);
  expect(world.enemies.length).toBeGreaterThan(0);
  for (const enemy of world.enemies) {
    const distance = Math.hypot(enemy.x - world.player.x, enemy.y - world.player.y);
    expect(distance).toBeGreaterThanOrEqual(world.config.safetyRadius);
  }
});

test('upgrade catalog applies felt stat mods', () => {
  const world = createWorld(DEFAULT_CONFIG);
  world.awaitingUpgrade = true;
  const speed = world.config.playerSpeed;
  world.upgradeChoices = ['swift'];
  applyUpgrade(world, 'swift');
  expect(world.awaitingUpgrade).toBe(false);
  expect(world.config.playerSpeed).toBe(speed + 40);
  expect(world.upgradesTaken).toEqual(['swift']);
});

test('orbit shard damages nearby enemies without attack input', () => {
  const world = createWorld(parseGameplayConfig({ startingWeapons: ['orbit'] }), ['orbit']);
  world.enemies.push({
    id: 3,
    kind: 'chaser',
    x: world.player.x + 48,
    y: world.player.y,
    radius: 14,
    health: 12,
    speed: 0,
    contactDamage: 8,
  });
  step(world, 0.016, idle);
  expect(world.kills).toBe(1);
});

test('dart projectiles travel and damage in facing direction', () => {
  const world = createWorld(parseGameplayConfig({ startingWeapons: ['dart'] }), ['dart']);
  world.equippedWeapons = ['dart'];
  world.enemies.push({
    id: 7,
    kind: 'chaser',
    x: world.player.x + 80,
    y: world.player.y,
    radius: 14,
    health: 16,
    speed: 0,
    contactDamage: 8,
  });
  step(world, 0.016, { ...idle, attack: true });
  expect(world.projectiles.length).toBeGreaterThan(0);
  step(world, 0.3, idle);
  expect(world.kills).toBe(1);
});

test('health pack spawns in center of map between interval min and max', () => {
  const world = createWorld(
    parseGameplayConfig({
      healthPackIntervalMin: 20,
      healthPackIntervalMax: 40,
      spawnGraceSeconds: 60,
    }),
  );
  expect(world.nextHealthPackAt).toBeGreaterThanOrEqual(20);
  expect(world.nextHealthPackAt).toBeLessThanOrEqual(40);
  world.player.x = 100;
  world.player.y = 100;
  step(world, world.nextHealthPackAt - 0.1, idle);
  expect(world.pickups.some((p) => p.kind === 'health')).toBe(false);
  step(world, 0.2, idle);
  const healthPack = world.pickups.find((p) => p.kind === 'health');
  expect(healthPack).toBeDefined();
  expect(healthPack?.x).toBe(world.config.arenaWidth / 2);
  expect(healthPack?.y).toBe(world.config.arenaHeight / 2);
});

test('health pack despawns after lifespan if not collected', () => {
  const world = createWorld(
    parseGameplayConfig({
      healthPackIntervalMin: 10,
      healthPackIntervalMax: 10,
      healthPackLifespanSeconds: 5,
      spawnGraceSeconds: 60,
    }),
  );
  world.player.x = 100;
  world.player.y = 100;
  step(world, 10.1, idle);
  expect(world.pickups.some((p) => p.kind === 'health')).toBe(true);
  step(world, 5.1, idle);
  expect(world.pickups.some((p) => p.kind === 'health')).toBe(false);
});

test('collecting health pack heals up to 50% of max health and caps at max health', () => {
  const world = createWorld(
    parseGameplayConfig({
      playerStartingHealth: 100,
      healthPackHealPercent: 0.5,
    }),
  );
  world.player.health = 30;
  world.pickups.push({
    id: 1,
    kind: 'health',
    x: world.player.x,
    y: world.player.y,
    radius: 16,
    coins: 0,
    xp: 0,
  });
  step(world, 0.016, idle);
  expect(world.player.health).toBe(80);
  expect(world.pickups).toHaveLength(0);

  world.pickups.push({
    id: 2,
    kind: 'health',
    x: world.player.x,
    y: world.player.y,
    radius: 16,
    coins: 0,
    xp: 0,
  });
  step(world, 0.016, idle);
  expect(world.player.health).toBe(100);
  expect(world.pickups).toHaveLength(0);
});

test('health pack is consumed even when player is already at full health', () => {
  const world = createWorld(parseGameplayConfig({ playerStartingHealth: 100 }));
  expect(world.player.health).toBe(100);
  world.pickups.push({
    id: 1,
    kind: 'health',
    x: world.player.x,
    y: world.player.y,
    radius: 16,
    coins: 0,
    xp: 0,
  });
  step(world, 0.016, idle);
  expect(world.player.health).toBe(100);
  expect(world.pickups).toHaveLength(0);
});

test('health pack is attracted by pickup pull radius', () => {
  const world = createWorld(parseGameplayConfig({ pickupPullRadius: 80, pickupPullSpeed: 400 }));
  world.pickups.push({
    id: 1,
    kind: 'health',
    x: world.player.x + 40,
    y: world.player.y,
    radius: 16,
    coins: 0,
    xp: 0,
  });
  world.player.health = 40;
  step(world, 0.2, idle);
  expect(world.player.health).toBe(90);
  expect(world.pickups).toHaveLength(0);
});

test('a round reports its end exactly once, however it ends', () => {
  // With the rules moving the actors themselves, a hit that defeats the
  // player happens inside the step that also checks for defeat.
  const world = createWorld({ ...DEFAULT_CONFIG, seed: 7 });
  for (let tick = 0; tick < 60 * 600 && world.phase === 'playing'; tick += 1) {
    if (world.awaitingUpgrade) {
      const pick = world.upgradeChoices[0];
      if (pick) applyUpgrade(world, pick);
      continue;
    }
    step(world, 1 / 60, {
      moveX: 0,
      moveY: 0,
      attack: false,
      autoAttack: true,
      pauseToggle: false,
    });
  }
  expect(world.phase).toBe('defeated');
  expect(world.events.filter((event) => event.eventType === 'session_ended')).toHaveLength(1);
});
