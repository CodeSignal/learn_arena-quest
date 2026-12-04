import type { AnalyticsEvent } from '@arena-quest/contracts';
import { CONFIG_VERSION } from '@arena-quest/game-core';
import type { SimulatedPlayer } from './generate.js';
import type { Scenario } from './scenario.js';

/**
 * Bump when the generator changes in a way that changes its output for the
 * same scenario. A change to the game's rules changes the output too; the
 * manifest records the rules' version beside this one.
 */
export const GENERATOR_VERSION = 1;

export interface DayTotals {
  /** UTC date. */
  date: string;
  /** Players whose first event was on this day. */
  newPlayers: number;
  /** Players with at least one event on this day. */
  activePlayers: number;
  /** Rounds started on this day. */
  sessions: number;
}

export interface Retention {
  /** Players who first played early enough for day N to be inside the period. */
  players: number;
  /** Of those, the ones with an event exactly N days after their first day. */
  returned: number;
  rate: number;
}

export interface VariantTotals {
  players: number;
  sessions: number;
  /** Average coins of the rounds that were finished. */
  coinsPerFinishedSession: number;
  day1: Retention;
  day7: Retention;
}

/** What a dataset contains, worked out from its events alone. */
export interface Manifest {
  generator: { version: number; gameConfigVersion: string };
  scenario: Omit<Scenario, 'personas'>;
  /** SHA-256 of the events file. Filled in when the file is written. */
  checksum: string;
  totals: {
    events: number;
    players: number;
    sessions: number;
    byType: Record<string, number>;
  };
  daily: DayTotals[];
  retention: { day1: Retention; day7: Retention; day14: Retention };
  sessions: {
    finished: number;
    abandoned: number;
    averageDurationSeconds: number;
    medianDurationSeconds: number;
  };
  economy: { coinsEarned: number; coinsSpent: number; purchases: number };
  experiment: { id: string; variants: Record<string, VariantTotals> } | null;
  /** How many players of each kind the generator made. Not in the events. */
  personas: Record<string, { players: number; sessions: number }>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function rounded(value: number, places: number): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

function retention(
  activeDays: Iterable<Set<number>>,
  firstDays: Map<Set<number>, number>,
  n: number,
  periodDays: number,
): Retention {
  let players = 0;
  let returned = 0;
  for (const days of activeDays) {
    const first = firstDays.get(days) ?? 0;
    // Someone who started too late has no day N yet. Counting them would
    // make retention look worse than it is.
    if (first + n >= periodDays) {
      continue;
    }
    players += 1;
    if (days.has(first + n)) {
      returned += 1;
    }
  }
  return { players, returned, rate: players === 0 ? 0 : rounded(returned / players, 4) };
}

/**
 * Collects a dataset's headline numbers as its events stream past. It reads
 * events the way an analyst's query would, and never looks at what the
 * generator knows, so the two can be checked against each other.
 */
export function createManifestBuilder(scenario: Scenario): {
  add(event: AnalyticsEvent): void;
  finish(players: readonly SimulatedPlayer[]): Manifest;
} {
  const startMs = Date.parse(`${scenario.start}T00:00:00.000Z`);
  const byType: Record<string, number> = {};
  const activeDays = new Map<string, Set<number>>();
  const sessionsStarted = new Set<string>();
  const sessionsPerDay = new Map<number, number>();
  const durations: number[] = [];
  const variantOf = new Map<string, string>();
  const variantSessions = new Map<string, { sessions: number; finished: number; coins: number }>();
  const sessionVariant = new Map<string, string>();
  let events = 0;
  let coinsEarned = 0;
  let coinsSpent = 0;
  let purchases = 0;

  const dayOf = (event: AnalyticsEvent): number =>
    Math.floor((Date.parse(event.occurredAt) - startMs) / DAY_MS);
  const numberOf = (event: AnalyticsEvent, key: string): number => {
    const value = event.properties[key];
    return typeof value === 'number' ? value : 0;
  };

  return {
    add(event) {
      events += 1;
      byType[event.eventType] = (byType[event.eventType] ?? 0) + 1;
      const day = dayOf(event);
      let days = activeDays.get(event.playerId);
      if (!days) {
        days = new Set();
        activeDays.set(event.playerId, days);
      }
      days.add(day);

      if (event.eventType === 'experiment_exposed' && event.sessionId) {
        const variant = String(event.properties.variant);
        variantOf.set(event.playerId, variant);
        sessionVariant.set(event.sessionId, variant);
        const totals = variantSessions.get(variant) ?? { sessions: 0, finished: 0, coins: 0 };
        totals.sessions += 1;
        variantSessions.set(variant, totals);
      }
      if (event.eventType === 'session_started' && event.sessionId) {
        sessionsStarted.add(event.sessionId);
        sessionsPerDay.set(day, (sessionsPerDay.get(day) ?? 0) + 1);
      }
      if (event.eventType === 'session_ended' && event.sessionId) {
        durations.push(numberOf(event, 'durationSeconds'));
        coinsEarned += numberOf(event, 'coins');
        const variant = sessionVariant.get(event.sessionId);
        const totals = variant === undefined ? undefined : variantSessions.get(variant);
        if (totals) {
          totals.finished += 1;
          totals.coins += numberOf(event, 'coins');
        }
      }
      if (event.eventType === 'upgrade_purchased' && numberOf(event, 'cost') > 0) {
        purchases += 1;
        coinsSpent += numberOf(event, 'cost');
      }
    },

    finish(players) {
      const firstDays = new Map<Set<number>, number>();
      const newPerDay = new Map<number, number>();
      const activePerDay = new Map<number, number>();
      for (const days of activeDays.values()) {
        const first = Math.min(...days);
        firstDays.set(days, first);
        newPerDay.set(first, (newPerDay.get(first) ?? 0) + 1);
        for (const day of days) {
          activePerDay.set(day, (activePerDay.get(day) ?? 0) + 1);
        }
      }
      const daily: DayTotals[] = Array.from({ length: scenario.days }, (_, day) => ({
        date: new Date(startMs + day * DAY_MS).toISOString().slice(0, 10),
        newPlayers: newPerDay.get(day) ?? 0,
        activePlayers: activePerDay.get(day) ?? 0,
        sessions: sessionsPerDay.get(day) ?? 0,
      }));
      const all = [...activeDays.values()];
      const sorted = [...durations].sort((a, b) => a - b);
      const middle = sorted.length >> 1;
      const median =
        sorted.length === 0
          ? 0
          : sorted.length % 2 === 1
            ? (sorted[middle] ?? 0)
            : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;

      let experiment: Manifest['experiment'] = null;
      if (scenario.experiment) {
        const variants: Record<string, VariantTotals> = {};
        for (const variant of Object.keys(scenario.experiment.variants).sort()) {
          const members = [...activeDays.entries()]
            .filter(([playerId]) => variantOf.get(playerId) === variant)
            .map(([, days]) => days);
          const totals = variantSessions.get(variant) ?? { sessions: 0, finished: 0, coins: 0 };
          variants[variant] = {
            players: members.length,
            sessions: totals.sessions,
            coinsPerFinishedSession:
              totals.finished === 0 ? 0 : rounded(totals.coins / totals.finished, 2),
            day1: retention(members, firstDays, 1, scenario.days),
            day7: retention(members, firstDays, 7, scenario.days),
          };
        }
        experiment = { id: scenario.experiment.id, variants };
      }

      const personas: Manifest['personas'] = {};
      for (const player of players) {
        const entry = (personas[player.persona] ??= { players: 0, sessions: 0 });
        entry.players += 1;
        entry.sessions += player.sessions;
      }
      const settings: Manifest['scenario'] = {
        name: scenario.name,
        seed: scenario.seed,
        players: scenario.players,
        days: scenario.days,
        start: scenario.start,
        combatEvents: scenario.combatEvents,
        experiment: scenario.experiment,
      };

      return {
        generator: { version: GENERATOR_VERSION, gameConfigVersion: CONFIG_VERSION },
        scenario: settings,
        checksum: '',
        totals: {
          events,
          players: activeDays.size,
          sessions: sessionsStarted.size,
          byType: Object.fromEntries(Object.entries(byType).sort(([a], [b]) => a.localeCompare(b))),
        },
        daily,
        retention: {
          day1: retention(all, firstDays, 1, scenario.days),
          day7: retention(all, firstDays, 7, scenario.days),
          day14: retention(all, firstDays, 14, scenario.days),
        },
        sessions: {
          finished: durations.length,
          abandoned: sessionsStarted.size - durations.length,
          averageDurationSeconds:
            durations.length === 0
              ? 0
              : rounded(durations.reduce((sum, value) => sum + value, 0) / durations.length, 2),
          medianDurationSeconds: rounded(median, 2),
        },
        economy: { coinsEarned, coinsSpent, purchases },
        experiment,
        personas: Object.fromEntries(
          Object.entries(personas).sort(([a], [b]) => a.localeCompare(b)),
        ),
      };
    },
  };
}
