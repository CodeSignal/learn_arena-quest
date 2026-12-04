import { expect, test, type APIRequestContext } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grafanaSignIn } from './events-shared.js';

// Checks for any profile that runs Prometheus, Loki, and the log shipper.
// Neither Prometheus nor Loki is reachable from outside the sandbox, so
// everything here goes through Grafana, as a person would.

const PROMETHEUS = { type: 'prometheus', uid: 'arena-prom' };
const LOKI = { type: 'loki', uid: 'arena-loki' };

function headers(): Record<string, string> {
  const signIn = grafanaSignIn();
  return signIn
    ? {
        authorization: `Basic ${Buffer.from(`${signIn.user}:${signIn.password}`).toString('base64')}`,
      }
    : {};
}

interface Frame {
  schema: { fields: { name: string; labels?: Record<string, string> }[] };
  data: { values: unknown[][] };
}

async function query(
  request: APIRequestContext,
  datasource: { type: string; uid: string },
  expr: string,
  minutes = 10,
): Promise<Frame[]> {
  const response = await request.post('/grafana/api/ds/query', {
    headers: headers(),
    data: {
      from: `now-${String(minutes)}m`,
      to: 'now',
      queries: [
        {
          refId: 'A',
          datasource,
          expr,
          ...(datasource.type === 'loki'
            ? { queryType: 'range', maxLines: 200 }
            : { instant: true, range: false }),
          intervalMs: 5000,
          maxDataPoints: 300,
        },
      ],
    },
  });
  const text = await response.text();
  expect(response.status(), `${expr}: ${text.slice(0, 300)}`).toBe(200);
  return (JSON.parse(text) as { results: { A: { frames?: Frame[] } } }).results.A.frames ?? [];
}

/** The value of an instant Prometheus query that gives one number. */
async function number(request: APIRequestContext, expr: string): Promise<number> {
  const frames = await query(request, PROMETHEUS, expr);
  const values = frames[0]?.data.values ?? [];
  const last = values[values.length - 1]?.[0];
  return typeof last === 'number' ? last : Number.NaN;
}

/** Log lines matching a Loki query, newest first. */
async function lines(request: APIRequestContext, expr: string): Promise<string[]> {
  const frames = await query(request, LOKI, expr);
  const fields = frames[0]?.schema.fields ?? [];
  const index = fields.findIndex((field) => field.name === 'Line');
  return ((frames[0]?.data.values[index] ?? []) as string[]).map(String);
}

function unique(prefix: string): string {
  return `${prefix}-${String(Date.now())}-${String(Math.floor(Math.random() * 1e9))}`;
}

function sampleEvents(id: string, count: number): Record<string, unknown>[] {
  return Array.from({ length: count }, (_, index) => ({
    eventId: `${id}-${String(index)}`,
    schemaVersion: 1,
    eventType: index === 0 ? 'session_started' : 'client_error',
    occurredAt: new Date().toISOString(),
    playerId: 'e2e-operations',
    sessionId: id,
    source: 'game',
    properties: { note: 'sent by the browser tests' },
  }));
}

export function defineOperationsTests(): void {
  test('Prometheus is reading the game server and the event collector', async ({ request }) => {
    await expect
      .poll(() => number(request, 'sum(up{job=~"nakama|event-collector"})'), { timeout: 60_000 })
      .toBe(2);
  });

  test('stored events are counted by type, and no metric is labelled by player or session', async ({
    request,
  }) => {
    test.setTimeout(90_000);
    const total = 'sum(telemetry_events_accepted_total)';
    const sessions = 'sum(game_sessions_started_total)';
    await expect.poll(() => number(request, total), { timeout: 60_000 }).not.toBeNaN();
    const before = {
      total: await number(request, total),
      sessions: await number(request, sessions),
    };
    const sent = await request.post('/events-api/events', {
      data: { events: sampleEvents(unique('e2e-metrics'), 5) },
    });
    expect(await sent.json()).toMatchObject({ accepted: 5 });
    // Prometheus reads the collector every five seconds.
    await expect
      .poll(() => number(request, total), { timeout: 45_000 })
      .toBeGreaterThanOrEqual(before.total + 5);
    expect(await number(request, sessions)).toBeGreaterThanOrEqual(before.sessions + 1);

    const frames = await query(
      request,
      PROMETHEUS,
      '{__name__=~"telemetry_.*|http_requests_total|game_sessions_.*|nakama_custom_arena_.*"}',
    );
    const labels = new Set(
      frames.flatMap((frame) =>
        frame.schema.fields.flatMap((field) => Object.keys(field.labels ?? {})),
      ),
    );
    expect(labels.size).toBeGreaterThan(3);
    for (const label of labels) {
      expect(label).not.toMatch(/player|session|user|device|request_id/i);
    }
  });

  test("a request shows in the ingress's log within seconds, without its query string", async ({
    request,
  }) => {
    test.setTimeout(90_000);
    const mark = unique('e2e-log');
    const secret = unique('not-for-the-log');
    expect((await request.get(`/workspace-api/${mark}?key=${secret}`)).status()).toBe(404);
    let found: string[] = [];
    await expect
      .poll(
        async () => {
          found = await lines(request, `{service="ingress"} |= "${mark}"`);
          return found.length;
        },
        { timeout: 60_000 },
      )
      .toBe(1);
    const line = JSON.parse(found[0] ?? '{}') as Record<string, unknown>;
    // The service's name is the line's label in Loki, not a field inside it.
    expect(line).toMatchObject({
      method: 'GET',
      path: `/workspace-api/${mark}`,
      status: 404,
      status_class: '4xx',
    });
    expect(String(line.request_id)).toMatch(/^[0-9a-f]{32}$/);
    // A query string can carry a key. It is never written down.
    expect(await lines(request, `{job="arena-quest"} |= "${secret}"`)).toEqual([]);
    expect(await lines(request, '{job="arena-quest"} |= "http_key"')).toEqual([]);
  });

  test("one request can be followed from the ingress's log to the collector's by its id", async ({
    request,
  }) => {
    test.setTimeout(90_000);
    // A batch that is not a batch: answered 400, which few other requests are.
    const before = Date.now();
    expect(
      (await request.post('/events-api/events', { data: { nope: unique('e2e') } })).status(),
    ).toBe(400);
    let requestId = '';
    await expect
      .poll(
        async () => {
          const found = (
            await lines(
              request,
              '{service="ingress"} | json | path="/events-api/events" | status=400',
            )
          )
            .map((text) => JSON.parse(text) as { time: string; request_id: string })
            .filter((line) => Date.parse(line.time) >= before - 2000);
          requestId = found[0]?.request_id ?? '';
          return requestId;
        },
        { timeout: 60_000 },
      )
      .toMatch(/^[0-9a-f]{32}$/);
    await expect
      .poll(async () => lines(request, `{service="event-collector"} |= "${requestId}"`), {
        timeout: 60_000,
      })
      .toHaveLength(1);
    const line = JSON.parse(
      (await lines(request, `{service="event-collector"} |= "${requestId}"`))[0] ?? '{}',
    ) as Record<string, unknown>;
    expect(line).toMatchObject({ message: 'request', route: '/events', status: 400 });
  });

  test("the game server's log reaches Loki too", async ({ request }) => {
    await expect
      .poll(
        async () =>
          (await lines(request, '{service="nakama"} |= "arena quest module loaded"')).length,
        {
          timeout: 60_000,
        },
      )
      .toBeGreaterThan(0);
  });

  test('the services dashboard and the alerts are provisioned, and every panel query runs', async ({
    request,
  }) => {
    test.setTimeout(120_000);
    const dashboard = JSON.parse(
      readFileSync(
        join(
          process.cwd(),
          'infrastructure/grafana/provisioning-operations/dashboards/operations/arena-services.json',
        ),
        'utf8',
      ),
    ) as {
      uid: string;
      panels: {
        title: string;
        datasource: { type: string; uid: string };
        targets: { expr: string }[];
      }[];
    };
    const found = await request.get(`/grafana/api/dashboards/uid/${dashboard.uid}`, {
      headers: headers(),
    });
    expect(found.status()).toBe(200);
    let queries = 0;
    for (const panel of dashboard.panels) {
      for (const target of panel.targets) {
        // A query that Prometheus or Loki cannot parse fails here with its message.
        await query(request, panel.datasource, target.expr);
        queries += 1;
      }
    }
    expect(queries).toBeGreaterThan(15);

    const rules = (await (
      await request.get('/grafana/api/v1/provisioning/alert-rules', { headers: headers() })
    ).json()) as { title: string }[];
    expect(rules.map((rule) => rule.title).sort()).toEqual([
      'Coins and rewards are not being saved',
      'Event collector is down',
      'Event collector is failing',
      'Event collector is slow',
      'Game server RPCs are failing',
      'Game server RPCs are slow',
      'Game server is down',
      'Gameplay events are being lost',
    ]);
    // Every rule has been checked at least once and none is broken.
    await expect
      .poll(
        async () => {
          const body = (await (
            await request.get('/grafana/api/prometheus/grafana/api/v1/rules', {
              headers: headers(),
            })
          ).json()) as { data: { groups: { rules: { health: string }[] }[] } };
          return body.data.groups.flatMap((group) => group.rules).map((rule) => rule.health);
        },
        { timeout: 90_000 },
      )
      .toEqual(Array.from({ length: 8 }, () => 'ok'));
  });

  test('Prometheus and Loki cannot be reached from outside the sandbox', async ({ request }) => {
    // ("/metrics" is not in this list: with GrowthBook running it is one of its pages.)
    for (const path of [
      '/prometheus/',
      '/loki/ready',
      '/events-api/metrics',
      '/events-api/faults',
    ]) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(404);
    }
    // The collector's fault switches are on a listener the ingress has no route to.
    const set = await request.post('/events-api/faults', { data: { set: { error_rate: 1 } } });
    expect(set.status()).toBe(404);
  });
}
