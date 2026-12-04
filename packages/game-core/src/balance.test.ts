import { expect, test } from 'vitest';
import { DEFAULT_CONFIG, applyUpgrade, createWorld, step, type World } from './index.js';

/**
 * Scripted players that guard the balance targets in the spec. They run the
 * sim-owned physics path, so they approximate the browser game.
 */
type Policy = 'afk' | 'kite';
function run(seed: number, policy: Policy, meta: Record<string, number> = {}): World {
  const world = createWorld({ ...DEFAULT_CONFIG, seed }, [], { meta });
  let tick = 0;
  while (world.phase === 'playing') {
    tick += 1;
    if (world.awaitingUpgrade) {
      const pick = world.upgradeChoices[0];
      if (pick) applyUpgrade(world, pick);
      continue;
    }
    let moveX = 0;
    let moveY = 0;
    let aimX = 0;
    let aimY = 0;
    let best = Infinity;
    for (const enemy of world.enemies) {
      const dx = enemy.x - world.player.x;
      const dy = enemy.y - world.player.y;
      const d = Math.hypot(dx, dy);
      if (d < best) {
        best = d;
        aimX = dx;
        aimY = dy;
      }
    }
    if (policy === 'kite' && best < 110) {
      moveX = -aimX;
      moveY = -aimY;
      const cx = world.config.arenaWidth / 2 - world.player.x;
      const cy = world.config.arenaHeight / 2 - world.player.y;
      moveX += cx * 0.02;
      moveY += cy * 0.02;
    }
    step(world, 1 / 60, {
      moveX,
      moveY,
      aimX,
      aimY,
      attack: false,
      autoAttack: true,
      pauseToggle: false,
      dash: policy !== 'afk' && best < 40,
    });
    if (tick > 60 * 900) break;
  }
  return world;
}

const SEEDS = [1, 7, 42];

test('a player who never moves is defeated, but not in the opening seconds', () => {
  for (const seed of SEEDS) {
    const world = run(seed, 'afk');
    expect(world.phase).toBe('defeated');
    expect(world.elapsedSeconds).toBeGreaterThan(20);
    expect(world.elapsedSeconds).toBeLessThan(150);
  }
});

test('a strong endless run reaches the surge and falls within about two minutes of it', () => {
  for (const seed of SEEDS) {
    const world = run(seed, 'kite');
    expect(world.phase).toBe('defeated');
    expect(world.elapsedSeconds).toBeGreaterThan(DEFAULT_CONFIG.surgeStartSeconds);
    expect(world.elapsedSeconds).toBeLessThan(DEFAULT_CONFIG.surgeStartSeconds + 130);
    expect(world.killsByKind.elite).toBeGreaterThan(0);
  }
});

test('permanent upgrades do not shorten a run', () => {
  const plain = run(42, 'kite');
  const boosted = run(42, 'kite', { vitality: 5, might: 5, fleet: 5 });
  expect(boosted.elapsedSeconds).toBeGreaterThanOrEqual(plain.elapsedSeconds);
});
