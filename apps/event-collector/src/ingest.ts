import { EVENT_LIMITS, parseAnalyticsEvent, type AnalyticsEvent } from '@arena-quest/contracts';

/**
 * How far an event's time may be from the server's clock. Browsers' clocks
 * drift, and a closed laptop sends its last events late, so the past is
 * generous; nothing can have happened in the future.
 */
export const CLOCK_LIMITS = {
  futureSeconds: 300,
  pastSeconds: 24 * 60 * 60,
} as const;

export interface Rejection {
  /** Position of the event in the batch that was sent. */
  index: number;
  reason: string;
}

export interface CheckedBatch {
  events: AnalyticsEvent[];
  rejected: Rejection[];
}

/** Decides per event whether a player is sending too much. */
export type Allow = (playerId: string) => boolean;

/**
 * Checks a batch. Each event is judged on its own: one bad event does not
 * sink the rest. Returns an error when the body is not a batch at all.
 *
 * `source` is who sent it, as the collector established it: a browser
 * (`game`), or the game server with its key (`server`). What the events
 * themselves claim is ignored.
 */
export function checkBatch(
  body: unknown,
  now: Date,
  allow: Allow = () => true,
  source: 'game' | 'server' = 'game',
): CheckedBatch | { error: string } {
  const list =
    body !== null && typeof body === 'object' ? (body as { events?: unknown }).events : undefined;
  if (!Array.isArray(list)) {
    return { error: 'body must be {"events": [...]}' };
  }
  if (list.length > EVENT_LIMITS.batchSize) {
    return { error: `a batch may hold at most ${String(EVENT_LIMITS.batchSize)} events` };
  }
  const events: AnalyticsEvent[] = [];
  const rejected: Rejection[] = [];
  const seen = new Set<string>();
  list.forEach((raw: unknown, index) => {
    // Whatever the event claims, its source is the sender the collector
    // identified. The simulator writes to the database and does not come
    // through here at all.
    const candidate =
      raw !== null && typeof raw === 'object' && !Array.isArray(raw)
        ? { ...(raw as Record<string, unknown>), source }
        : raw;
    const parsed = parseAnalyticsEvent(candidate);
    if ('reason' in parsed) {
      rejected.push({ index, reason: parsed.reason });
      return;
    }
    const { event } = parsed;
    const ageSeconds = (now.getTime() - new Date(event.occurredAt).getTime()) / 1000;
    if (ageSeconds < -CLOCK_LIMITS.futureSeconds) {
      rejected.push({ index, reason: 'occurredAt is in the future' });
      return;
    }
    if (ageSeconds > CLOCK_LIMITS.pastSeconds) {
      rejected.push({ index, reason: 'occurredAt is more than a day old' });
      return;
    }
    if (seen.has(event.eventId)) {
      rejected.push({ index, reason: 'eventId appears twice in this batch' });
      return;
    }
    if (!allow(event.playerId)) {
      rejected.push({ index, reason: 'too many events from this player; send fewer' });
      return;
    }
    seen.add(event.eventId);
    events.push(event);
  });
  return { events, rejected };
}
