import { FAULT_LIMITS, type Faults } from './faults.js';
import type { Metrics } from './metrics.js';
import type { Response } from './handler.js';
import type { EventStore } from './store.js';

/**
 * The collector's second listener, for the sandbox itself: Prometheus reads
 * /metrics here, `make fault` sets the fault switches, and `make reset`
 * removes the events that were played. The ingress has no
 * route to this port, so none of it can be reached from a browser.
 */
export interface AdminResponse extends Response {
  /** Set when the body is text, not JSON. */
  contentType?: string;
}

export async function handleAdmin(
  request: { method: string; path: string; body: unknown },
  deps: {
    metrics: Metrics;
    faults: Faults;
    log: (message: string) => void;
    /** Absent until the database is ready. */
    store?: EventStore | undefined;
  },
): Promise<AdminResponse> {
  const { method, path } = request;
  if (method === 'GET' && path === '/metrics') {
    return {
      status: 200,
      contentType: 'text/plain; version=0.0.4; charset=utf-8',
      body: deps.metrics.render(),
    };
  }
  if (path === '/faults' && (method === 'GET' || method === 'POST')) {
    const input =
      request.body && typeof request.body === 'object'
        ? (request.body as { clear?: unknown; set?: unknown })
        : {};
    if (input.clear === true) {
      deps.faults.clear();
      deps.log('all faults cleared');
    }
    if (input.set && typeof input.set === 'object') {
      const problem = deps.faults.set(input.set as Record<string, unknown>);
      if (problem) {
        return { status: 200, body: { ok: false, reason: problem, available: FAULT_LIMITS } };
      }
      if (Object.keys(input.set).length > 0) {
        deps.log(`faults set: ${JSON.stringify(input.set)}`);
      }
    }
    return {
      status: 200,
      body: { ok: true, faults: deps.faults.current(), available: FAULT_LIMITS },
    };
  }
  if (method === 'POST' && path === '/reset') {
    if (!deps.store) {
      return { status: 503, body: { ok: false, reason: 'the database is not ready' } };
    }
    try {
      const removed = await deps.store.clearPlayed();
      deps.faults.clear();
      deps.log(`reset: ${String(removed)} played events removed, faults cleared`);
      return { status: 200, body: { ok: true, eventsRemoved: removed } };
    } catch {
      return { status: 503, body: { ok: false, reason: 'the database is unreachable' } };
    }
  }
  return { status: 404, body: { error: 'not found' } };
}
