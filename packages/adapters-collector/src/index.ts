import type { AnalyticsEvent, AnalyticsPort, ServiceState } from '@arena-quest/contracts';

/**
 * Sends gameplay events to the sandbox's event collector over HTTP.
 *
 * The game calls `track` many times a second and must never wait: events go
 * into a queue and are sent in batches on a timer. If the collector cannot be
 * reached the batch stays queued and is tried again, with a growing pause.
 * The queue has a fixed size, so a long outage costs the oldest events and
 * never the browser's memory. The collector skips events it already has, so a
 * batch that is sent twice is stored once.
 */
export interface CollectorOptions {
  /** Where batches are posted, such as /events-api/events. */
  url: string;
  fetch?: typeof fetch;
  /** Events per request. The collector refuses more than 200. */
  batchSize?: number;
  /** Events kept while waiting to be sent. Past this, the oldest are dropped. */
  maxQueue?: number;
  /** How long events wait before a batch is sent. */
  flushIntervalMs?: number;
  timeoutMs?: number;
  /** Longest pause between tries during an outage. */
  maxBackoffMs?: number;
  /** Runs a function later. Tests replace it; the default is setTimeout. */
  schedule?: (run: () => void, delayMs: number) => void;
}

const PROVIDER = 'event-collector';

function defaultSchedule(run: () => void, delayMs: number): void {
  const timer: unknown = setTimeout(run, delayMs);
  // In Node a pending timer keeps the process alive; a browser has no unref.
  if (timer && typeof timer === 'object' && 'unref' in timer) {
    (timer as { unref: () => void }).unref();
  }
}

export function createCollectorAnalytics(options: CollectorOptions): AnalyticsPort {
  const send = options.fetch ?? fetch.bind(globalThis);
  const batchSize = Math.min(200, Math.max(1, options.batchSize ?? 100));
  const maxQueue = Math.max(batchSize, options.maxQueue ?? 2000);
  const flushIntervalMs = options.flushIntervalMs ?? 2000;
  const timeoutMs = options.timeoutMs ?? 2500;
  const maxBackoffMs = options.maxBackoffMs ?? 30_000;
  const schedule = options.schedule ?? defaultSchedule;

  const queue: AnalyticsEvent[] = [];
  let timerSet = false;
  let sending: Promise<void> | undefined;
  /** Tries in a row that did not reach the collector. */
  let failures = 0;
  let sent = 0;
  let dropped = 0;
  let refused = 0;

  function arm(delayMs: number): void {
    if (timerSet) {
      return;
    }
    timerSet = true;
    schedule(() => {
      timerSet = false;
      void flush();
    }, delayMs);
  }

  /** Posts one batch. Resolves true when the collector answered for it. */
  async function post(batch: AnalyticsEvent[], final: boolean): Promise<boolean> {
    try {
      const response = await send(options.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ events: batch }),
        // Lets the request finish after the page that made it has closed.
        keepalive: final,
        ...(final ? {} : { signal: AbortSignal.timeout(timeoutMs) }),
      });
      if (response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const rejected =
          body && typeof body === 'object' ? (body as { rejected?: unknown }).rejected : undefined;
        refused += Array.isArray(rejected) ? rejected.length : 0;
        sent += batch.length;
        return true;
      }
      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        // The collector will never take this batch; sending it again cannot help.
        refused += batch.length;
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  async function drain(final: boolean): Promise<void> {
    // A closing page gets one try per batch and no retries.
    let budget = final ? Math.ceil(queue.length / batchSize) : 20;
    while (queue.length > 0 && budget > 0) {
      budget -= 1;
      const batch = queue.slice(0, batchSize);
      const delivered = await post(batch, final);
      if (!delivered) {
        failures += 1;
        if (!final) {
          arm(Math.min(maxBackoffMs, flushIntervalMs * 2 ** Math.min(failures, 10)));
        }
        return;
      }
      failures = 0;
      // Events dropped from the front during the request are already gone.
      const stillQueued = batch.filter((item) => queue.includes(item)).length;
      queue.splice(0, stillQueued);
    }
    if (queue.length > 0 && !final) {
      arm(flushIntervalMs);
    }
  }

  function flush(flushOptions?: { final?: boolean }): Promise<void> {
    const final = flushOptions?.final === true;
    const previous = sending ?? Promise.resolve();
    const next = previous.then(() => drain(final)).catch(() => undefined);
    sending = next;
    return next;
  }

  return {
    track(event: AnalyticsEvent): void {
      if (event === null || typeof event !== 'object') {
        return;
      }
      queue.push(event);
      if (queue.length > maxQueue) {
        dropped += queue.length - maxQueue;
        queue.splice(0, queue.length - maxQueue);
      }
      // During an outage the retry timer is already set, with its longer pause.
      arm(queue.length >= batchSize && failures === 0 ? 0 : flushIntervalMs);
    },

    flush,

    state(): ServiceState {
      const lost = dropped > 0 ? ` ${String(dropped)} were dropped.` : '';
      if (failures > 0) {
        return {
          provider: PROVIDER,
          status: 'degraded',
          detail: `The event collector cannot be reached. ${String(queue.length)} events are waiting to be sent again.${lost}`,
        };
      }
      const turnedAway = refused > 0 ? ` ${String(refused)} were refused.` : '';
      return {
        provider: PROVIDER,
        status: 'ok',
        detail: `Gameplay events are sent to the event collector. ${String(sent)} sent so far.${turnedAway}${lost}`,
      };
    },
  };
}
