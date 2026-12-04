import type { AnalyticsEvent } from '@arena-quest/contracts';

/** Totals over everything stored. Holds no player or session ids. */
export interface Summary {
  events: number;
  players: number;
  sessions: number;
  /** Event counts per source: game, simulator, server. */
  bySource: Record<string, number>;
  /** Event counts per event type. */
  byType: Record<string, number>;
  firstEventAt: string | null;
  lastEventAt: string | null;
}

/** Where accepted events are kept. The collector's routes know nothing about PostgreSQL. */
export interface EventStore {
  /**
   * Stores events. Ones already stored are skipped. Resolves with the event
   * type of each one that was new, so its length is how many were stored.
   */
  insert(events: readonly AnalyticsEvent[]): Promise<string[]>;
  summary(): Promise<Summary>;
  /**
   * Removes every event that did not come from the simulated dataset: played
   * rounds, load, and what the game server reported. Resolves with how many.
   */
  clearPlayed(): Promise<number>;
  /** Resolves true when the store can be reached. Never rejects. */
  ping(): Promise<boolean>;
}
