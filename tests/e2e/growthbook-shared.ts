import { expect, test, type APIRequestContext } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Checks for any profile that runs GrowthBook next to the event collector and
// the simulated players. Each such profile's spec file calls these.

interface Retention {
  players: number;
  returned: number;
}
interface Manifest {
  scenario: { start: string };
  experiment: {
    id: string;
    variants: Record<
      string,
      {
        players: number;
        sessions: number;
        coinsPerFinishedSession: number;
        day1: Retention;
        day7: Retention;
      }
    >;
  };
}

const manifest = JSON.parse(
  readFileSync(join(process.cwd(), 'infrastructure/datasets/baseline/manifest.json'), 'utf8'),
) as Manifest;

interface Session {
  headers: Record<string, string>;
}

/**
 * Opens GrowthBook the way its pages do: by asking whether there is a session.
 * The sandbox answers with one, so no sign-in values are needed here.
 */
async function open(request: APIRequestContext): Promise<Session> {
  const refresh = await request.post('/growthbook-api/auth/refresh');
  expect(refresh.status()).toBe(200);
  const body = (await refresh.json()) as { token?: string };
  expect(typeof body.token).toBe('string');
  const authorization = `Bearer ${body.token ?? ''}`;
  const user = await request.get('/growthbook-api/user', { headers: { authorization } });
  const organization = ((await user.json()) as { organizations: { id: string }[] }).organizations[0]
    ?.id;
  expect(organization).toBeTruthy();
  return { headers: { authorization, 'x-organization': organization ?? '' } };
}

interface MetricResult {
  value: number;
  denominator: number;
  cr: number;
}
interface Snapshot {
  status: string;
  multipleExposures: number;
  unknownVariations: string[];
  analyses: {
    results: { variations: { users: number; metrics: Record<string, MetricResult> }[] }[];
  }[];
}

export function defineGrowthbookTests(): void {
  test('opening the sandbox signs you in to GrowthBook, and hands over only a session', async ({
    request,
  }) => {
    const refresh = await request.post('/growthbook-api/auth/refresh');
    expect(refresh.status()).toBe(200);
    expect(Object.keys((await refresh.json()) as object).sort()).toEqual(['status', 'token']);
    // The cookie that keeps the session is scoped to where the browser calls.
    const cookies = refresh.headersArray().filter((header) => header.name === 'set-cookie');
    expect(
      cookies.some((cookie) =>
        /^AUTH_REFRESH_TOKEN=[^;]+;.*Path=\/growthbook-api\/auth/.test(cookie.value),
      ),
    ).toBe(true);
  });

  test("GrowthBook's pages are told the address the browser is using, whatever it was started with", async ({
    request,
    baseURL,
  }) => {
    const home = (baseURL ?? 'http://localhost:3000').replace(/\/$/, '');
    for (const path of ['/api/init', '/growthbook/api/init']) {
      // As a page of the sandbox asks: the request says which page sent it.
      const response = await request.get(path, { headers: { referer: `${home}/growthbook/` } });
      expect(response.ok()).toBe(true);
      expect(await response.json()).toMatchObject({
        appOrigin: `${home}/growthbook`,
        apiHost: `${home}/growthbook-api`,
      });
    }
  });

  test('GrowthBook reads the analytics database and cannot change it', async ({ request }) => {
    const { headers } = await open(request);
    const sources = (await (
      await request.get('/growthbook-api/datasources', { headers })
    ).json()) as { datasources: { id: string; name: string; params: { password?: string } }[] };
    expect(sources.datasources.map((source) => source.name)).toEqual(['Arena Quest analytics']);
    const source = sources.datasources[0];
    // The database password is stored by GrowthBook and never sent to a browser.
    expect(source?.params.password ?? '').toBe('');

    const run = async (query: string): Promise<{ results?: unknown[]; error?: string }> =>
      (await (
        await request.post('/growthbook-api/query/test', {
          headers,
          data: { query, datasourceId: source?.id },
        })
      ).json()) as { results?: unknown[]; error?: string };

    const read = await run("SELECT count(*) AS n FROM gameplay_events WHERE source = 'simulator'");
    expect(Number((read.results?.[0] as { n: string } | undefined)?.n)).toBeGreaterThan(0);
    const write = await run("DELETE FROM gameplay_events WHERE source = 'simulator' RETURNING 1");
    expect(write.results ?? []).toEqual([]);
    expect(write.error).toMatch(/permission denied/i);
  });

  test('the A/B test is an experiment in GrowthBook, and it drives the coin flag', async ({
    request,
  }) => {
    const { headers } = await open(request);
    const found = (await (
      await request.get(
        `/growthbook-api/experiments/tracking-key?trackingKey=${manifest.experiment.id}`,
        {
          headers,
        },
      )
    ).json()) as { experimentId: string | null };
    expect(found.experimentId).toBeTruthy();
    const detail = (await (
      await request.get(`/growthbook-api/experiment/${found.experimentId ?? ''}`, { headers })
    ).json()) as {
      experiment: {
        status: string;
        variations: { key: string }[];
        phases: { dateStarted: string }[];
      };
      linkedFeatures: { feature: { id: string }; state: string; values: { value: string }[] }[];
    };
    expect(detail.experiment.status).toBe('running');
    // The groups have the keys the game reports and the dataset uses.
    expect(detail.experiment.variations.map((variation) => variation.key)).toEqual(
      Object.keys(manifest.experiment.variants).sort(),
    );
    expect(detail.experiment.phases[0]?.dateStarted.slice(0, 10)).toBe(manifest.scenario.start);
    const linked = detail.linkedFeatures.find(
      (link) => link.feature.id === 'arena.coin_multiplier',
    );
    expect(linked?.state).toBe('live');
    expect(linked?.values.map((entry) => entry.value)).toEqual(['1', '1.5']);
  });

  test("GrowthBook's results for the A/B test are the dataset's own numbers", async ({
    request,
  }) => {
    const { headers } = await open(request);
    const found = (await (
      await request.get(
        `/growthbook-api/experiments/tracking-key?trackingKey=${manifest.experiment.id}`,
        {
          headers,
        },
      )
    ).json()) as { experimentId: string };
    const definitions = (await (
      await request.get('/growthbook-api/organization/definitions', { headers })
    ).json()) as { factMetrics: { id: string; name: string }[] };
    const idOf = (name: string): string =>
      definitions.factMetrics.find((metric) => metric.name === name)?.id ?? `no metric ${name}`;

    // Worked out once when the sandbox started.
    let snapshot: Snapshot | undefined;
    await expect
      .poll(
        async () => {
          snapshot = (
            (await (
              await request.get(`/growthbook-api/experiment/${found.experimentId}/snapshot/0`, {
                headers,
              })
            ).json()) as { snapshot?: Snapshot }
          ).snapshot;
          return snapshot?.status;
        },
        { timeout: 120_000 },
      )
      .toBe('success');
    expect(snapshot?.unknownVariations).toEqual([]);
    expect(snapshot?.multipleExposures).toBe(0);

    const groups = snapshot?.analyses[0]?.results[0]?.variations ?? [];
    expect(groups).toHaveLength(2);
    for (const [index, key] of Object.keys(manifest.experiment.variants).sort().entries()) {
      const expected = manifest.experiment.variants[key];
      const group = groups[index];
      if (!expected || !group) {
        throw new Error(`no group ${key}`);
      }
      // Anyone who has played in this sandbox since is in the experiment too.
      expect(group.users).toBeGreaterThanOrEqual(expected.players);
      expect(group.users).toBeLessThan(expected.players + 50);

      // Retention only counts players whose day 1 or day 7 has happened, so
      // someone who first played today changes neither number.
      const day7 = group.metrics[idOf('Day-7 retention')];
      expect([day7?.value, day7?.denominator]).toEqual([
        expected.day7.returned,
        expected.day7.players,
      ]);
      const day1 = group.metrics[idOf('Day-1 retention')];
      expect([day1?.value, day1?.denominator]).toEqual([
        expected.day1.returned,
        expected.day1.players,
      ]);

      const coins = group.metrics[idOf('Coins per finished round')]?.cr ?? 0;
      expect(Math.abs(coins / expected.coinsPerFinishedSession - 1)).toBeLessThan(0.03);
      const rounds = group.metrics[idOf('Rounds per player')]?.value ?? 0;
      expect(rounds).toBeGreaterThanOrEqual(expected.sessions);
      expect(rounds).toBeLessThan(expected.sessions + 200);
    }
  });

  test('a flag service that starts after the game is found without a reload', async ({ page }) => {
    test.setTimeout(60_000);
    // The sandbox's answer as it is while GrowthBook is still starting.
    let started = false;
    await page.route('**/workspace-api/capabilities', async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { growthbook: unknown };
      if (!started) {
        body.growthbook = null;
      }
      await route.fulfill({ response, json: body });
    });
    await page.goto('/game/?test=1&seed=1');
    const status = page.getByTestId('hub-status');
    await expect(status).toContainText('Flags: none');

    started = true;
    await expect(status).toContainText('Flags: GrowthBook', { timeout: 30_000 });
  });

  test('a flag changed while the game is open counts in the next round', async ({ page }) => {
    test.setTimeout(90_000);
    const coinReward = (): Promise<number> =>
      page.evaluate(() => {
        const arena = (window as unknown as { __arena?: { world?: { config: unknown } } }).__arena;
        return (arena?.world?.config as { coinRewardPerKill: number }).coinRewardPerKill;
      });
    // GrowthBook's own answer, with double coins as this test sets it.
    let double = false;
    await page.route('**/growthbook-api/api/features/**', async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as {
        features: Record<string, { defaultValue: unknown }>;
      };
      const flag = body.features['arena.double_coins'];
      if (flag) {
        flag.defaultValue = double;
      }
      await route.fulfill({ response, json: body });
    });

    await page.goto('/game/?test=1&seed=1');
    await expect(page.getByTestId('hub-status')).toContainText('Flags: GrowthBook');
    await page.getByRole('button', { name: 'Start run' }).click();
    await expect(page.getByTestId('hud')).toBeVisible();
    const baseline = await coinReward();

    // A fresh base screen, then the flag is switched on with the game left open.
    await page.goto('/game/?test=1&seed=1');
    await expect(page.getByTestId('hub-status')).toContainText('Flags: GrowthBook');
    double = true;
    await page.waitForResponse('**/growthbook-api/api/features/**', { timeout: 30_000 });
    // The answer has arrived; give the game a moment to apply it.
    await page.waitForTimeout(250);
    await page.getByRole('button', { name: 'Start run' }).click();
    await expect(page.getByTestId('hud')).toBeVisible();
    expect(await coinReward()).toBe(baseline * 2);
  });
}
