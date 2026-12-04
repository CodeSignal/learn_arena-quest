/**
 * What kind of player someone is. The numbers are the whole model: nothing
 * else decides how often a simulated player comes back or how well they play.
 */
export interface Persona {
  id: string;
  /** Share of all players. The shares add up to 1. */
  share: number;
  /** Chance, each day after the first, of leaving for good. */
  dailyChurn: number;
  /** Chance of playing on a day they have not left. */
  playChance: number;
  /** Average rounds on a day they play. At least 1. */
  roundsPerDay: number;
  /** How well they play, 0 to 1, drawn once per player from this range. */
  skill: [number, number];
  /** Chance, after a round, of buying something they can afford. */
  spendChance: number;
  /** Chance of closing the game in the middle of a round. */
  abandonChance: number;
  /** Chance of coming back once, a week or two after leaving. */
  comebackChance: number;
}

export const PERSONAS: readonly Persona[] = [
  {
    id: 'newcomer',
    share: 0.4,
    dailyChurn: 0.45,
    playChance: 0.6,
    roundsPerDay: 1.2,
    skill: [0, 0.25],
    spendChance: 0.1,
    abandonChance: 0.12,
    comebackChance: 0,
  },
  {
    id: 'casual',
    share: 0.25,
    dailyChurn: 0.08,
    playChance: 0.35,
    roundsPerDay: 1.3,
    skill: [0.1, 0.45],
    spendChance: 0.3,
    abandonChance: 0.08,
    comebackChance: 0,
  },
  {
    id: 'regular',
    share: 0.15,
    dailyChurn: 0.04,
    playChance: 0.7,
    roundsPerDay: 1.6,
    skill: [0.3, 0.7],
    spendChance: 0.5,
    abandonChance: 0.05,
    comebackChance: 0,
  },
  {
    id: 'dedicated',
    share: 0.08,
    dailyChurn: 0.01,
    playChance: 0.92,
    roundsPerDay: 3,
    skill: [0.6, 1],
    spendChance: 0.7,
    abandonChance: 0.02,
    comebackChance: 0,
  },
  {
    id: 'spender',
    share: 0.05,
    dailyChurn: 0.03,
    playChance: 0.75,
    roundsPerDay: 2,
    skill: [0.2, 0.6],
    spendChance: 0.95,
    abandonChance: 0.04,
    comebackChance: 0,
  },
  {
    id: 'returning',
    share: 0.07,
    dailyChurn: 0.25,
    playChance: 0.6,
    roundsPerDay: 1.5,
    skill: [0.2, 0.6],
    spendChance: 0.4,
    abandonChance: 0.06,
    comebackChance: 0.8,
  },
];

/** An A/B test running for the whole period. Players are split evenly. */
export interface ExperimentSetup {
  id: string;
  /** Variant key to what that group gets. Keys match the ones the live game reports. */
  variants: Record<string, { coinMultiplier: number; churnMultiplier: number }>;
}

/** Everything that decides a dataset. The same scenario always gives the same events. */
export interface Scenario {
  name: string;
  seed: number;
  players: number;
  days: number;
  /** The first day, as a UTC date such as 2026-11-01. */
  start: string;
  /**
   * Whether to keep the events for every kill, pickup, and hit. They are
   * about 95% of all events; without them a round's totals are still on its
   * session_ended event.
   */
  combatEvents: boolean;
  experiment: ExperimentSetup | null;
  personas: readonly Persona[];
}

/**
 * The dataset every sandbox gets. Its A/B test gives the second group 1.5
 * times the coins per kill, as the live flag does, and that group is also 30%
 * less likely to leave each day: a real difference for an analysis to find.
 */
export const BASELINE: Scenario = {
  name: 'baseline',
  seed: 42,
  players: 1000,
  days: 30,
  start: '2026-11-01',
  combatEvents: false,
  experiment: {
    id: 'coin-reward-test',
    variants: {
      '0': { coinMultiplier: 1, churnMultiplier: 1 },
      '1': { coinMultiplier: 1.5, churnMultiplier: 0.7 },
    },
  },
  personas: PERSONAS,
};

export const SCENARIO_LIMITS = {
  players: { min: 1, max: 10_000 },
  days: { min: 1, max: 90 },
} as const;

/** Applies overrides to the baseline, keeping every number inside its limits. */
export function scenarioWith(overrides: {
  players?: number;
  days?: number;
  seed?: number;
  start?: string;
  combatEvents?: boolean;
  name?: string;
}): Scenario {
  const clamp = (value: number | undefined, fallback: number, min: number, max: number): number =>
    value === undefined || !Number.isFinite(value)
      ? fallback
      : Math.min(max, Math.max(min, Math.floor(value)));
  const start =
    overrides.start !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(overrides.start)
      ? overrides.start
      : BASELINE.start;
  const scenario: Scenario = {
    ...BASELINE,
    players: clamp(
      overrides.players,
      BASELINE.players,
      SCENARIO_LIMITS.players.min,
      SCENARIO_LIMITS.players.max,
    ),
    days: clamp(overrides.days, BASELINE.days, SCENARIO_LIMITS.days.min, SCENARIO_LIMITS.days.max),
    seed: clamp(overrides.seed, BASELINE.seed, 0, 0xffffffff),
    start,
    combatEvents: overrides.combatEvents ?? BASELINE.combatEvents,
  };
  const changed =
    scenario.players !== BASELINE.players ||
    scenario.days !== BASELINE.days ||
    scenario.seed !== BASELINE.seed ||
    scenario.start !== BASELINE.start ||
    scenario.combatEvents !== BASELINE.combatEvents;
  return { ...scenario, name: overrides.name ?? (changed ? 'custom' : BASELINE.name) };
}
