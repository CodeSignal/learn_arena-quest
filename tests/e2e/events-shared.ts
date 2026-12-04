import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Checks for any profile that runs the event collector, the simulated
// players, and Grafana. Each such profile's spec file calls these.

interface Summary {
  events: number;
  bySource: Record<string, number>;
  byType: Record<string, number>;
}

interface IngestResult {
  accepted: number;
  duplicates: number;
  rejected: { index: number; reason: string }[];
}

const root = process.cwd();
interface BaselineManifest {
  totals: { events: number; byType: Record<string, number> };
  retention: { day1: { rate: number } };
  experiment: { variants: Record<string, { players: number; day7: { rate: number } }> };
}

const full = JSON.parse(
  readFileSync(join(root, 'infrastructure/datasets/baseline/manifest.json'), 'utf8'),
) as BaselineManifest;
const manifest = full;

async function summary(request: APIRequestContext): Promise<Summary> {
  const response = await request.get('/events-api/summary');
  expect(response.status()).toBe(200);
  return (await response.json()) as Summary;
}

function sampleEvent(id: string, change: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    eventId: id,
    schemaVersion: 1,
    eventType: 'client_error',
    occurredAt: new Date().toISOString(),
    playerId: 'e2e-test-player',
    source: 'game',
    properties: { note: 'sent by the browser tests' },
    ...change,
  };
}

async function waitForGame(page: Page): Promise<void> {
  await page.waitForFunction(
    () => (window as unknown as { __arena?: { ready?: boolean } }).__arena?.ready === true,
  );
}

/** Plays the short test round to its results screen. */
async function playToResults(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Start run' }).click();
  await expect(page.getByTestId('hud')).toBeVisible();
  await expect(async () => {
    await page.keyboard.press('Digit1');
    await expect(page.getByTestId('results-outcome')).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 45_000 });
}

/** Sign-in values for this sandbox's Grafana, generated at `make up`. Never logged. */
export function grafanaSignIn(): { user: string; password: string } | undefined {
  try {
    const text = readFileSync(join(root, '.secrets/sandbox.env'), 'utf8');
    const read = (key: string): string =>
      new RegExp(`^${key}=(.*)$`, 'm').exec(text)?.[1]?.trim() ?? '';
    const user = read('GRAFANA_ADMIN_USER');
    const password = read('GRAFANA_ADMIN_PASSWORD');
    return user && password ? { user, password } : undefined;
  } catch {
    return undefined;
  }
}

export function defineEventTests(): void {
  test('the simulated players are loaded, exactly as the manifest lists them', async ({
    request,
  }) => {
    // The load runs once at start and takes a few seconds.
    await expect
      .poll(async () => (await summary(request)).bySource.simulator ?? 0, { timeout: 90_000 })
      .toBe(manifest.totals.events);
  });

  test('a played round sends its events to the collector', async ({ page, request }) => {
    test.setTimeout(120_000);
    const before = await summary(request);
    await page.goto('/game/?test=1&seed=1');
    await waitForGame(page);
    await expect(page.getByTestId('hub-status')).toContainText('Events: collector');
    await playToResults(page);

    const sessionId = await page.evaluate(
      () =>
        (window as unknown as { __arena?: { world?: { sessionId?: string } } }).__arena?.world
          ?.sessionId,
    );
    expect(sessionId).toBeTruthy();
    await expect
      .poll(
        async () => {
          const now = await summary(request);
          return {
            started: (now.byType.session_started ?? 0) > (before.byType.session_started ?? 0),
            ended: (now.byType.session_ended ?? 0) > (before.byType.session_ended ?? 0),
            fromGame: (now.bySource.game ?? 0) > (before.bySource.game ?? 0),
          };
        },
        { timeout: 20_000 },
      )
      .toEqual({ started: true, ended: true, fromGame: true });
  });

  test('the same events sent twice are stored once', async ({ request }) => {
    const id = `e2e-${String(Date.now())}-${String(Math.floor(Math.random() * 1e9))}`;
    const events = [sampleEvent(`${id}-a`), sampleEvent(`${id}-b`)];
    const first = (await (
      await request.post('/events-api/events', { data: { events } })
    ).json()) as IngestResult;
    expect(first).toEqual({ accepted: 2, duplicates: 0, rejected: [] });
    const second = (await (
      await request.post('/events-api/events', { data: { events } })
    ).json()) as IngestResult;
    expect(second).toEqual({ accepted: 0, duplicates: 2, rejected: [] });
  });

  test('a browser cannot backdate events or pass them off as simulated', async ({ request }) => {
    const id = `e2e-${String(Date.now())}-${String(Math.floor(Math.random() * 1e9))}`;
    const before = await summary(request);
    const response = await request.post('/events-api/events', {
      data: {
        events: [
          sampleEvent(`${id}-old`, { occurredAt: '2026-11-05T12:00:00.000Z' }),
          sampleEvent(`${id}-sim`, { source: 'simulator' }),
          sampleEvent(`${id}-bad`, { eventType: 'made_up' }),
        ],
      },
    });
    const result = (await response.json()) as IngestResult;
    expect(result.accepted).toBe(1);
    expect(result.rejected.map((item) => item.index)).toEqual([0, 2]);
    const after = await summary(request);
    // The one that was stored counts as coming from a game, not the simulator.
    expect(after.bySource.simulator ?? 0).toBe(before.bySource.simulator ?? 0);
    expect(after.bySource.game ?? 0).toBeGreaterThan(before.bySource.game ?? 0);
  });

  test('a body that is not a batch is refused', async ({ request }) => {
    expect((await request.post('/events-api/events', { data: { nope: true } })).status()).toBe(400);
    expect((await request.get('/events-api/events')).status()).toBe(405);
    const tooLarge = 'x'.repeat(300 * 1024);
    expect(
      (
        await request.post('/events-api/events', { data: { events: [], padding: tooLarge } })
      ).status(),
    ).toBe(413);
  });

  test('with the collector unreachable, the game is still playable', async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => {
      errors.push(error.message);
    });
    let attempts = 0;
    await page.route('**/events-api/**', (route) => {
      attempts += 1;
      return route.abort();
    });
    await page.goto('/game/?test=1&seed=1');
    await waitForGame(page);
    await playToResults(page);
    await expect(page.getByTestId('results-outcome')).toBeVisible();
    // It tried, failed, and the game carried on into another round.
    await expect.poll(() => attempts, { timeout: 15_000 }).toBeGreaterThan(0);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('hud')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('every dashboard panel runs its query against the loaded data', async ({ request }) => {
    test.setTimeout(120_000);
    const signIn = grafanaSignIn();
    test.skip(!signIn, 'no .secrets/sandbox.env beside the tests');
    const authorization = `Basic ${Buffer.from(`${signIn?.user ?? ''}:${signIn?.password ?? ''}`).toString('base64')}`;
    const directory = join(root, 'infrastructure/grafana/provisioning/dashboards/json');
    let panels = 0;
    for (const file of readdirSync(directory).filter((name) => name.endsWith('.json'))) {
      const dashboard = JSON.parse(readFileSync(join(directory, file), 'utf8')) as {
        uid: string;
        panels: { title: string; targets: { rawSql: string; format: string }[] }[];
      };
      // The dashboard itself was provisioned.
      const found = await request.get(`/grafana/api/dashboards/uid/${dashboard.uid}`, {
        headers: { authorization },
      });
      expect(found.status(), `${dashboard.uid} is provisioned`).toBe(200);

      for (const panel of dashboard.panels) {
        const target = panel.targets[0];
        if (!target) {
          continue;
        }
        const response = await request.post('/grafana/api/ds/query', {
          headers: { authorization },
          data: {
            // The period of the baseline dataset.
            from: String(Date.parse('2026-11-01T00:00:00Z')),
            to: String(Date.parse('2026-12-01T00:00:00Z')),
            queries: [
              {
                refId: 'A',
                datasource: { type: 'postgres', uid: 'arena-pg' },
                rawSql: target.rawSql,
                format: target.format,
                intervalMs: 86_400_000,
                maxDataPoints: 500,
              },
            ],
          },
        });
        const body = await response.text();
        expect(response.status(), `${dashboard.uid} / ${panel.title}: ${body.slice(0, 300)}`).toBe(
          200,
        );
        panels += 1;
      }
    }
    expect(panels).toBeGreaterThan(10);
  });

  test('the dashboards show the numbers in the manifest, whatever has been played since', async ({
    request,
  }) => {
    const signIn = grafanaSignIn();
    test.skip(!signIn, 'no .secrets/sandbox.env beside the tests');
    const authorization = `Basic ${Buffer.from(`${signIn?.user ?? ''}:${signIn?.password ?? ''}`).toString('base64')}`;
    const dashboard = JSON.parse(
      readFileSync(
        join(root, 'infrastructure/grafana/provisioning/dashboards/json/arena-players.json'),
        'utf8',
      ),
    ) as { panels: { title: string; targets: { rawSql: string; format: string }[] }[] };
    const run = async (title: string): Promise<unknown[][]> => {
      const target = dashboard.panels.find((panel) => panel.title === title)?.targets[0];
      const response = await request.post('/grafana/api/ds/query', {
        headers: { authorization },
        data: {
          from: String(Date.parse('2026-11-01T00:00:00Z')),
          to: String(Date.parse('2026-12-01T00:00:00Z')),
          queries: [
            {
              refId: 'A',
              datasource: { type: 'postgres', uid: 'arena-pg' },
              rawSql: target?.rawSql,
              format: target?.format,
            },
          ],
        },
      });
      const body = (await response.json()) as {
        results: { A: { frames: { data: { values: unknown[][] } }[] } };
      };
      return body.results.A.frames[0]?.data.values ?? [];
    };
    const percent = (rate: number): number => Math.round(rate * 1000) / 10;

    expect((await run('Day-1 retention (%)'))[0]?.[0]).toBe(percent(full.retention.day1.rate));
    // Columns: test, group, players, rounds, coins per finished round, day 7 %.
    const groups = await run('A/B test groups');
    expect(groups[1]).toEqual(['0', '1']);
    expect(groups[2]).toEqual([
      full.experiment.variants['0']?.players,
      full.experiment.variants['1']?.players,
    ]);
    expect(groups[5]).toEqual([
      percent(full.experiment.variants['0']?.day7.rate ?? 0),
      percent(full.experiment.variants['1']?.day7.rate ?? 0),
    ]);
  });

  test('the dashboards can read but not change the data', async ({ request }) => {
    const signIn = grafanaSignIn();
    test.skip(!signIn, 'no .secrets/sandbox.env beside the tests');
    const authorization = `Basic ${Buffer.from(`${signIn?.user ?? ''}:${signIn?.password ?? ''}`).toString('base64')}`;
    const response = await request.post('/grafana/api/ds/query', {
      headers: { authorization },
      data: {
        from: 'now-1h',
        to: 'now',
        queries: [
          {
            refId: 'A',
            datasource: { type: 'postgres', uid: 'arena-pg' },
            rawSql: "DELETE FROM gameplay_events WHERE source = 'simulator'",
            format: 'table',
          },
        ],
      },
    });
    expect(response.status()).not.toBe(200);
    expect(await response.text()).toMatch(/permission denied/i);
  });
}
