import { createSocket } from 'node:dgram';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { handleAdmin } from './admin.js';
import { createFaults } from './faults.js';
import { handle, type Dependencies } from './handler.js';
import { createMetrics } from './metrics.js';
import { createPostgresStore, readSettings, setUpDatabase } from './postgres-store.js';
import { createRateLimiter } from './rate-limit.js';

const PORT = Number(process.env.PORT ?? 8090);
/** For the sandbox itself: metrics and the fault switches. The ingress has no route to it. */
const ADMIN_PORT = Number(process.env.ADMIN_PORT ?? 9101);
/** A full batch is far smaller than this. Anything bigger is not a batch. */
const MAX_BODY_BYTES = 256 * 1024;
const SERVICE = 'event-collector';

// With the observability services running, each log line is also sent to the
// log shipper, as one UDP packet. Nothing is shared with it but the network,
// and a line that does not arrive is not waited for. Standard output always
// gets every line.
const shipper =
  process.env.OBSERVABILITY === 'true'
    ? {
        socket: createSocket('udp4'),
        host: process.env.LOG_SHIPPER_HOST || process.env.SINGLE_HOST || 'log-shipper',
      }
    : undefined;
shipper?.socket.on('error', () => undefined);
shipper?.socket.unref();

/** One JSON object per line. Never the body of a request: only what happened to it. */
function logLine(
  level: 'info' | 'warn' | 'error',
  message: string,
  fields: Record<string, string | number> = {},
): void {
  const text = `${JSON.stringify({ time: new Date().toISOString(), level, service: SERVICE, message, ...fields })}\n`;
  process.stdout.write(text);
  shipper?.socket.send(text, 5142, shipper.host, () => undefined);
}

function log(message: string): void {
  logLine(/fail|fault|not ready/.test(message) ? 'warn' : 'info', message);
}

const metrics = createMetrics();
const countRequest = metrics.counter(
  'http_requests_total',
  'Requests handled, by route and status class.',
);
const timeRequest = metrics.histogram(
  'http_request_duration_seconds',
  'How long requests took, in seconds, by route.',
  [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
);
const eventsAccepted = metrics.counter(
  'telemetry_events_accepted_total',
  'Gameplay events stored, by event type.',
);
const eventsDuplicate = metrics.counter(
  'telemetry_events_duplicate_total',
  'Gameplay events that were already stored and were skipped.',
);
const eventsRejected = metrics.counter(
  'telemetry_events_rejected_total',
  'Gameplay events refused: malformed, mistimed, or over the rate limit.',
);
const ingestFailures = metrics.counter(
  'telemetry_ingest_failures_total',
  'Gameplay events that could not be stored and were handed back to the sender.',
);
const eventsDropped = metrics.counter(
  'telemetry_events_dropped_total',
  'Gameplay events thrown away by the drop fault.',
);
const sessionsStarted = metrics.counter('game_sessions_started_total', 'Rounds started.');
const sessionsCompleted = metrics.counter('game_sessions_completed_total', 'Rounds finished.');
// So each exists, at zero, from the first scrape.
for (const zero of [
  eventsDuplicate,
  eventsRejected,
  ingestFailures,
  eventsDropped,
  sessionsStarted,
  sessionsCompleted,
]) {
  zero({}, 0);
}

const faults = createFaults();
const ROUTES = new Set(['/events', '/health', '/summary']);

/** Reads a JSON body. Resolves undefined when it is absent, too big, or not JSON. */
function readBody(req: IncomingMessage): Promise<{ body: unknown; tooLarge: boolean }> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', () => {
      resolve({ body: undefined, tooLarge });
    });
    req.on('end', () => {
      if (tooLarge || chunks.length === 0) {
        resolve({ body: undefined, tooLarge });
        return;
      }
      try {
        resolve({ body: JSON.parse(Buffer.concat(chunks).toString('utf8')), tooLarge });
      } catch {
        resolve({ body: undefined, tooLarge });
      }
    });
  });
}

function write(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function connectWithRetry(): Promise<Dependencies['store']> {
  const settings = readSettings(process.env);
  if ('error' in settings) {
    log(settings.error);
    process.exit(1);
  }
  // The database may still be starting. Keep trying; the health check stays
  // red until this succeeds.
  for (let attempt = 1; ; attempt += 1) {
    try {
      await setUpDatabase(settings);
      log('analytics database is ready');
      return createPostgresStore(settings);
    } catch (error) {
      log(
        `database not ready (attempt ${String(attempt)}): ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      await new Promise((resolve) => setTimeout(resolve, Math.min(attempt, 5) * 1000));
    }
  }
}

// Filled in once the database is ready. Until then every request gets a 503.
const ready: { deps?: Dependencies } = {};

const server = createServer((req, res) => {
  const started = process.hrtime.bigint();
  const path = (req.url ?? '/').split('?')[0] ?? '/';
  const method = req.method ?? 'GET';
  const route = ROUTES.has(path) ? path : 'other';
  // The ingress gives every request an id, so its log line and this one match.
  const header = req.headers['x-request-id'];
  const requestId = (Array.isArray(header) ? header[0] : header)?.slice(0, 64) ?? '';
  res.on('finish', () => {
    const seconds = Number(process.hrtime.bigint() - started) / 1e9;
    const statusClass = `${String(Math.floor(res.statusCode / 100))}xx`;
    countRequest({ service: SERVICE, route, status_class: statusClass });
    timeRequest({ service: SERVICE, route }, seconds);
    // Health checks arrive every few seconds and say nothing; they are not logged.
    if (route !== '/health' || res.statusCode >= 500) {
      logLine(res.statusCode >= 500 ? 'error' : 'info', 'request', {
        method,
        route,
        status: res.statusCode,
        duration_ms: Math.round(seconds * 1000),
        ...(requestId ? { request_id: requestId } : {}),
      });
    }
  });
  void (async () => {
    const { body, tooLarge } =
      method === 'POST' ? await readBody(req) : { body: undefined, tooLarge: false };
    if (tooLarge) {
      write(res, 413, { error: 'batch is too large' });
      return;
    }
    const { deps } = ready;
    if (!deps) {
      write(res, 503, { status: 'starting' });
      return;
    }
    const key = req.headers['x-server-key'];
    const response = await handle(
      { method, path, body, serverKey: Array.isArray(key) ? key[0] : key },
      deps,
    );
    write(res, response.status, response.body);
  })().catch(() => {
    write(res, 500, { error: 'internal error' });
  });
});

server.listen(PORT, '0.0.0.0', () => {
  log(`listening on ${String(PORT)}`);
});

const adminServer = createServer((req, res) => {
  void (async () => {
    const method = req.method ?? 'GET';
    const { body } = method === 'POST' ? await readBody(req) : { body: undefined };
    const response = await handleAdmin(
      { method, path: (req.url ?? '/').split('?')[0] ?? '/', body },
      { metrics, faults, log, store: ready.deps?.store },
    );
    if (response.contentType) {
      res.writeHead(response.status, { 'content-type': response.contentType });
      res.end(String(response.body));
    } else {
      write(res, response.status, response.body);
    }
  })().catch(() => {
    write(res, 500, { error: 'internal error' });
  });
});

adminServer.listen(ADMIN_PORT, '0.0.0.0', () => {
  log(`metrics and fault switches on ${String(ADMIN_PORT)}, inside the sandbox only`);
});

ready.deps = {
  store: await connectWithRetry(),
  // A strong round sends about four events a second; this leaves room for
  // several tabs and for batches that arrive late together.
  allow: createRateLimiter({ perMinute: 3000, maxKeys: 5000, now: Date.now }),
  now: () => new Date(),
  log,
  serverKey: process.env.COLLECTOR_SERVER_KEY || undefined,
  faults,
  telemetry: {
    accepted(eventType) {
      eventsAccepted({ event_type: eventType });
      if (eventType === 'session_started') {
        sessionsStarted();
      } else if (eventType === 'session_ended') {
        sessionsCompleted();
      }
    },
    duplicates: (count) => {
      eventsDuplicate({}, count);
    },
    rejected: (count) => {
      eventsRejected({}, count);
    },
    failed: (count) => {
      ingestFailures({}, count);
    },
    dropped: (count) => {
      eventsDropped({}, count);
    },
  },
};
