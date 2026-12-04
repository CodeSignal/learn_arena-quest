import { timingSafeEqual } from 'node:crypto';
import type { Faults } from './faults.js';
import { checkBatch, type Allow, type Rejection } from './ingest.js';
import type { EventStore } from './store.js';

export interface Request {
  method: string;
  path: string;
  /** The parsed JSON body, or undefined when there was none or it was not JSON. */
  body: unknown;
  /** The key a server sent to say its events are its own. Browsers send none. */
  serverKey?: string | undefined;
}

export interface Response {
  status: number;
  body: unknown;
}

export interface Dependencies {
  store: EventStore;
  allow: Allow;
  now: () => Date;
  log: (message: string) => void;
  /** The key the game server must send for its events to be stored as the server's. */
  serverKey?: string | undefined;
  /** Optional: what to count, and the faults that are switched on. */
  telemetry?: Telemetry;
  faults?: Faults;
  /** Waits, for the delay fault. */
  sleep?: (milliseconds: number) => Promise<void>;
}

/** What the collector counts about the events it is sent. */
export interface Telemetry {
  accepted(eventType: string): void;
  duplicates(count: number): void;
  rejected(count: number): void;
  /** Events that could not be stored and were handed back to the sender. */
  failed(count: number): void;
  /** Events thrown away by the drop fault. */
  dropped(count: number): void;
}

export interface IngestResult {
  /** Events stored by this request. */
  accepted: number;
  /** Events that were already stored: sent before, and recorded once. */
  duplicates: number;
  rejected: Rejection[];
}

/** Compares without stopping at the first difference, so timing says nothing about the key. */
function sameKey(offered: string, expected: string | undefined): boolean {
  if (!expected) {
    return false;
  }
  const a = Buffer.from(offered);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The collector's routes. The ingress serves them under /events-api/. */
export async function handle(request: Request, deps: Dependencies): Promise<Response> {
  const { method, path } = request;
  if (method === 'GET' && path === '/health') {
    return (await deps.store.ping())
      ? { status: 200, body: { status: 'ok' } }
      : { status: 503, body: { status: 'database unreachable' } };
  }
  if (method === 'GET' && path === '/summary') {
    try {
      return { status: 200, body: await deps.store.summary() };
    } catch {
      return { status: 503, body: { error: 'database unreachable' } };
    }
  }
  if (path === '/events') {
    if (method !== 'POST') {
      return { status: 405, body: { error: 'send events with POST' } };
    }
    const { faults, telemetry } = deps;
    const delay = faults?.value('delay_ms') ?? 0;
    if (delay > 0) {
      await (deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))))(delay);
    }
    // A sender that offers a key must offer the right one. Events are never
    // quietly stored as a browser's when the sender meant them as the server's.
    if (request.serverKey !== undefined && !sameKey(request.serverKey, deps.serverKey)) {
      return { status: 403, body: { error: 'wrong server key' } };
    }
    const checked = checkBatch(
      request.body,
      deps.now(),
      deps.allow,
      request.serverKey === undefined ? 'game' : 'server',
    );
    if ('error' in checked) {
      return { status: 400, body: { error: checked.error } };
    }
    telemetry?.rejected(checked.rejected.length);
    if (faults?.hits('error_rate')) {
      telemetry?.failed(checked.events.length);
      deps.log('injected fault: error_rate. The batch was not stored');
      return { status: 503, body: { error: 'events could not be stored; send them again' } };
    }
    let stored = 0;
    if (checked.events.length > 0) {
      if (faults?.hits('drop_rate')) {
        // The worst kind of fault: the sender is told all is well.
        telemetry?.dropped(checked.events.length);
        deps.log('injected fault: drop_rate. The batch was answered as stored and thrown away');
        return {
          status: 200,
          body: { accepted: checked.events.length, duplicates: 0, rejected: checked.rejected },
        };
      }
      try {
        const types = await deps.store.insert(checked.events);
        stored = types.length;
        for (const eventType of types) {
          telemetry?.accepted(eventType);
        }
      } catch (error) {
        // Nothing was stored. The sender keeps the batch and tries again.
        telemetry?.failed(checked.events.length);
        deps.log(`insert failed: ${error instanceof Error ? error.message : 'unknown error'}`);
        return { status: 503, body: { error: 'events could not be stored; send them again' } };
      }
    }
    telemetry?.duplicates(checked.events.length - stored);
    const result: IngestResult = {
      accepted: stored,
      duplicates: checked.events.length - stored,
      rejected: checked.rejected,
    };
    return { status: 200, body: result };
  }
  return { status: 404, body: { error: 'not found' } };
}
