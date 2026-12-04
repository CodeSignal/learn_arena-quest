import type { AnalyticsEvent } from '@arena-quest/contracts';
import {
  DEFAULT_CONFIG,
  createRng,
  metaUpgradeCost,
  parseGameplayConfig,
  purchaseMetaUpgrade,
  purchaseWeapon,
  type GameplayConfig,
  type PlayerProfile,
  type Rng,
} from '@arena-quest/game-core';
import { playRound } from './bot.js';
import type { Persona, Scenario } from './scenario.js';

/** What the generator decided about one player. Never stored with the events. */
export interface SimulatedPlayer {
  playerId: string;
  persona: string;
  /** Days after the start of the period on which they first played. */
  firstDay: number;
  /** Their group in the A/B test, when there is one. */
  variant: string | null;
  skill: number;
  sessions: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Events for every kill, pickup, and hit. Left out unless the scenario asks for them. */
const COMBAT_EVENTS = new Set(['enemy_defeated', 'coin_collected', 'player_damaged']);

/**
 * How likely a round is to start in each hour of the day (UTC), relative to
 * the others: quiet at night, busiest in the evening.
 */
const HOUR_WEIGHTS = [
  2, 1, 1, 1, 1, 2, 3, 5, 6, 6, 6, 7, 8, 8, 7, 7, 8, 10, 13, 15, 15, 13, 9, 0,
] as const;

/** Mixes numbers into one well-spread 32-bit seed, so nearby inputs give unrelated streams. */
export function mixSeed(...parts: number[]): number {
  let hash = 0x9e3779b9;
  for (const part of parts) {
    hash = Math.imul(hash ^ (part >>> 0), 0x85ebca6b);
    hash ^= hash >>> 13;
    hash = Math.imul(hash, 0xc2b2ae35);
    hash ^= hash >>> 16;
  }
  return hash >>> 0;
}

function pickWeighted(rng: Rng, weights: readonly number[]): number {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let roll = rng() * total;
  for (let index = 0; index < weights.length; index += 1) {
    roll -= weights[index] ?? 0;
    if (roll < 0) {
      return index;
    }
  }
  return weights.length - 1;
}

function isWeekend(startMs: number, day: number): boolean {
  const weekday = new Date(startMs + day * DAY_MS).getUTCDay();
  return weekday === 0 || weekday === 6;
}

/** More people try a game in its first days and at weekends. */
function firstDayWeights(scenario: Scenario, startMs: number): number[] {
  return Array.from({ length: scenario.days }, (_, day) => {
    const launch = day < 3 ? 1.5 : 1;
    return launch * (isWeekend(startMs, day) ? 1.3 : 1);
  });
}

function padded(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

interface PlayerState {
  profile: PlayerProfile;
  purchases: number;
  sessions: number;
}

function emptyProfile(playerId: string, createdAt: string): PlayerProfile {
  return {
    playerId,
    displayName: 'Simulated',
    createdAt,
    totalSessions: 0,
    lifetimeCoins: 0,
    availableCoins: 0,
    highestScore: 0,
    unlockedUpgrades: [],
    equippedWeapons: [],
    metaUpgrades: {},
  };
}

/** What a player can afford right now, cheapest first. */
function affordable(
  profile: PlayerProfile,
  config: GameplayConfig,
): { id: string; kind: 'weapon' | 'permanent'; cost: number }[] {
  const options: { id: string; kind: 'weapon' | 'permanent'; cost: number }[] = [];
  for (const upgrade of config.metaUpgrades) {
    const owned = profile.metaUpgrades[upgrade.id] ?? 0;
    if (owned < upgrade.maxLevel) {
      options.push({ id: upgrade.id, kind: 'permanent', cost: metaUpgradeCost(upgrade, owned) });
    }
  }
  for (const weapon of config.weapons) {
    if (weapon.coinCost > 0 && !profile.equippedWeapons.includes(weapon.id)) {
      options.push({ id: weapon.id, kind: 'weapon', cost: weapon.coinCost });
    }
  }
  return options
    .filter((option) => option.cost <= profile.availableCoins)
    .sort((a, b) => a.cost - b.cost || a.id.localeCompare(b.id));
}

/**
 * Generates one player's whole history: which days they play, every round
 * (played with the real game rules), and what they buy. Everything random
 * comes from generators seeded by the scenario's seed and the player's
 * number, so adding players never changes the ones already there.
 */
function* simulatePlayer(
  scenario: Scenario,
  index: number,
  startMs: number,
  firstDays: readonly number[],
  assignVariant: (persona: string) => string | null,
  report: (player: SimulatedPlayer) => void,
): Generator<AnalyticsEvent> {
  const rng = createRng(mixSeed(scenario.seed, index, 1));
  const playerId = `sim-${padded(index + 1, 5)}`;
  const persona: Persona =
    scenario.personas[
      pickWeighted(
        rng,
        scenario.personas.map((item) => item.share),
      )
    ] ?? (scenario.personas[0] as Persona);
  const firstDay = pickWeighted(rng, firstDays);
  const skill = persona.skill[0] + rng() * (persona.skill[1] - persona.skill[0]);
  const variant = assignVariant(persona.id);
  const group = variant && scenario.experiment ? scenario.experiment.variants[variant] : undefined;
  // The A/B test changes the coins a kill pays, exactly as the live flag does.
  const config = parseGameplayConfig({
    ...DEFAULT_CONFIG,
    coinRewardPerKill: DEFAULT_CONFIG.coinRewardPerKill * (group?.coinMultiplier ?? 1),
  });
  const dailyChurn = persona.dailyChurn * (group?.churnMultiplier ?? 1);

  const state: PlayerState = {
    profile: emptyProfile(playerId, new Date(startMs + firstDay * DAY_MS).toISOString()),
    purchases: 0,
    sessions: 0,
  };
  let away = false;
  let comebackDay = -1;
  let cameBack = false;

  for (let day = firstDay; day < scenario.days; day += 1) {
    const isFirstDay = day === firstDay;
    if (away) {
      if (day !== comebackDay) {
        continue;
      }
      away = false;
      cameBack = true;
    } else if (!isFirstDay) {
      if (rng() < dailyChurn) {
        away = true;
        if (!cameBack && rng() < persona.comebackChance) {
          comebackDay = day + 6 + Math.floor(rng() * 7);
        }
        continue;
      }
      const playChance = Math.min(1, persona.playChance * (isWeekend(startMs, day) ? 1.2 : 1));
      if (rng() >= playChance) {
        continue;
      }
    }

    // One round for sure, then more while the dice keep saying so.
    let rounds = 1;
    const another = 1 - 1 / persona.roundsPerDay;
    while (rounds < 6 && rng() < another) {
      rounds += 1;
    }
    const hour = pickWeighted(rng, HOUR_WEIGHTS);
    let clockMs = startMs + day * DAY_MS + hour * 3_600_000 + Math.floor(rng() * 3_600_000);
    const dayEndMs = startMs + (day + 1) * DAY_MS - 20 * 60_000;

    for (let round = 0; round < rounds && clockMs < dayEndMs; round += 1) {
      state.sessions += 1;
      const sessionId = `${playerId}-s${padded(state.sessions, 4)}`;
      const sessionSeed = mixSeed(scenario.seed, index, 2, state.sessions);
      // Practice helps a little, and nobody plays the same way twice.
      const practiced = Math.min(1, skill + 0.01 * (state.sessions - 1));
      const form = Math.min(1, Math.max(0, practiced + (rng() - 0.5) * 0.2));
      const abandons = rng() < persona.abandonChance;
      const abandonAfterSeconds = 5 + rng() * 55;

      const world = playRound({
        config: { ...config, seed: sessionSeed },
        weapons: state.profile.equippedWeapons,
        meta: state.profile.metaUpgrades,
        skill: form,
        choices: createRng(mixSeed(sessionSeed, 3)),
        ...(abandons ? { abandonAfterSeconds } : {}),
        playerId,
        sessionId,
      });

      const startedAt = new Date(clockMs).toISOString();
      if (variant && scenario.experiment) {
        yield {
          eventId: `${sessionId}-exposed-${scenario.experiment.id}`,
          schemaVersion: 1,
          eventType: 'experiment_exposed',
          occurredAt: startedAt,
          playerId,
          sessionId,
          source: 'simulator',
          properties: { experimentId: scenario.experiment.id, variant },
        };
      }
      for (const event of world.events) {
        if (!scenario.combatEvents && COMBAT_EVENTS.has(event.eventType)) {
          continue;
        }
        yield {
          eventId: `${sessionId}-${event.eventId}`,
          schemaVersion: 1,
          eventType: event.eventType,
          // The rules stamp each event with the seconds since the round began.
          occurredAt: new Date(clockMs + Date.parse(event.occurredAt)).toISOString(),
          playerId,
          sessionId,
          source: 'simulator',
          properties: event.properties,
        };
      }
      clockMs += Math.round(world.elapsedSeconds * 1000);

      const finished = world.phase === 'survived' || world.phase === 'defeated';
      if (finished) {
        // As in the game: coins are banked only when a round is seen through.
        state.profile = {
          ...state.profile,
          totalSessions: state.profile.totalSessions + 1,
          lifetimeCoins: state.profile.lifetimeCoins + world.coins,
          availableCoins: state.profile.availableCoins + world.coins,
          highestScore: Math.max(state.profile.highestScore, world.score),
        };
        for (let attempt = 0; attempt < 3 && rng() < persona.spendChance; attempt += 1) {
          const options = affordable(state.profile, config);
          const choice = options[Math.floor(rng() * options.length)];
          if (!choice) {
            break;
          }
          const before = state.profile;
          state.profile =
            choice.kind === 'weapon'
              ? purchaseWeapon(before, choice.id, config.weapons)
              : purchaseMetaUpgrade(before, choice.id, config.metaUpgrades);
          if (state.profile === before) {
            break;
          }
          state.purchases += 1;
          clockMs += 4000 + Math.floor(rng() * 20_000);
          yield {
            eventId: `${playerId}-p${padded(state.purchases, 4)}`,
            schemaVersion: 1,
            eventType: 'upgrade_purchased',
            occurredAt: new Date(clockMs).toISOString(),
            playerId,
            source: 'simulator',
            properties: {
              upgradeId: choice.id,
              kind: choice.kind,
              cost: before.availableCoins - state.profile.availableCoins,
              balanceAfter: state.profile.availableCoins,
            },
          };
        }
      }
      // A short break before the next round of the same sitting.
      clockMs += 20_000 + Math.floor(rng() * 10 * 60_000);
      if (abandons) {
        break;
      }
    }
  }

  report({
    playerId,
    persona: persona.id,
    firstDay,
    variant,
    skill: Math.round(skill * 1000) / 1000,
    sessions: state.sessions,
  });
}

/**
 * Every event of a scenario, player by player. Pure: no clock, no network,
 * and no randomness beyond the scenario's seed, so the same scenario always
 * yields the same events in the same order.
 */
export function* generateEvents(
  scenario: Scenario,
  onPlayer: (player: SimulatedPlayer) => void = () => undefined,
): Generator<AnalyticsEvent> {
  const startMs = Date.parse(`${scenario.start}T00:00:00.000Z`);
  const firstDays = firstDayWeights(scenario, startMs);
  // The A/B groups take turns within each kind of player, so both groups get
  // the same mix. Left to chance, a thousand players split unevenly enough
  // (a few more of the most active in one group) to drown the test's effect.
  const variants = scenario.experiment ? Object.keys(scenario.experiment.variants).sort() : [];
  const seenPerPersona = new Map<string, number>();
  const assignVariant = (persona: string): string | null => {
    const seen = seenPerPersona.get(persona) ?? 0;
    seenPerPersona.set(persona, seen + 1);
    return variants[seen % variants.length] ?? null;
  };
  for (let index = 0; index < scenario.players; index += 1) {
    yield* simulatePlayer(scenario, index, startMs, firstDays, assignVariant, onPlayer);
  }
}
