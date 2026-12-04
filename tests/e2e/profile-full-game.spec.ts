import { expect, test, type Page } from '@playwright/test';

// The game with its backend and flag service running: runs are saved to the
// server, flags change the game, and the game carries on when either is down.

interface Probe {
  coinReward: number;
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
  // Auto-attack earns level-ups, which pause the round until a choice is made.
  await expect(async () => {
    await page.keyboard.press('Digit1');
    await expect(page.getByTestId('results-outcome')).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 45_000 });
}

async function coinReward(page: Page): Promise<number> {
  return page.evaluate(() => {
    const arena = (window as unknown as { __arena?: { world?: { config: Probe } } }).__arena;
    return (arena?.world?.config as unknown as { coinRewardPerKill: number }).coinRewardPerKill;
  });
}

test('with the services up, a run is saved to the server and shown as saved', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/game/?test=1&seed=1');
  await waitForGame(page);
  const status = page.getByTestId('hub-status');
  await expect(status).toContainText('Server: Nakama');
  await expect(status).toContainText('Flags: GrowthBook');
  await expect(status).not.toContainText('unreachable');

  await playToResults(page);
  const saved = page.getByTestId('results-server');
  await expect(saved).not.toHaveAttribute('data-saved', 'pending', { timeout: 15_000 });
  await expect(saved).toHaveAttribute('data-saved', 'true');
  await expect(saved).toContainText('Saved to the server');
});

test('the player is put in one A/B group and stays there', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/game/?test=1&seed=1');
  await waitForGame(page);
  await page.getByRole('button', { name: 'Start run' }).click();
  await expect(page.getByTestId('hud')).toBeVisible();
  const first = await coinReward(page);

  // The same browser (same player id) gets the same group after a reload.
  await page.reload();
  await waitForGame(page);
  await page.getByRole('button', { name: 'Start run' }).click();
  await expect(page.getByTestId('hud')).toBeVisible();
  const second = await coinReward(page);
  expect(second).toBe(first);
});

test('a flag value from GrowthBook changes the game', async ({ page }) => {
  test.setTimeout(60_000);
  // Baseline, with the flags as seeded: double coins off.
  await page.goto('/game/?test=1&seed=1');
  await waitForGame(page);
  await page.getByRole('button', { name: 'Start run' }).click();
  await expect(page.getByTestId('hud')).toBeVisible();
  const baseline = await coinReward(page);

  // The same GrowthBook answer, with double coins switched on.
  await page.route('**/growthbook-api/api/features/**', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { features: Record<string, { defaultValue: unknown }> };
    const flag = body.features['arena.double_coins'];
    if (flag) {
      flag.defaultValue = true;
    }
    await route.fulfill({ response, json: body });
  });
  await page.reload();
  await waitForGame(page);
  await page.getByRole('button', { name: 'Start run' }).click();
  await expect(page.getByTestId('hud')).toBeVisible();
  expect(await coinReward(page)).toBe(baseline * 2);
});

test('with the backend and the flag service unreachable, the game is still playable', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => {
    errors.push(error.message);
  });
  // The sandbox says both services exist, but every call to them fails.
  await page.route('**/api/nakama/**', (route) => route.abort());
  await page.route('**/growthbook-api/**', (route) => route.abort());

  await page.goto('/game/?test=1&seed=1');
  await waitForGame(page);
  const status = page.getByTestId('hub-status');
  await expect(status).toContainText('Server: Nakama unreachable');
  await expect(status).toContainText('Flags: GrowthBook unreachable');

  await playToResults(page);
  await expect(page.getByTestId('results-outcome')).toBeVisible();
  const saved = page.getByTestId('results-server');
  await expect(saved).toHaveAttribute('data-saved', 'false', { timeout: 20_000 });
  await expect(saved).toContainText('Not saved to the server');
  await expect(saved).toContainText('kept in this browser');
  // The run is kept too, to be sent when the server answers again.
  await expect(saved).toContainText('the run will be sent again');
  expect(
    await page.evaluate(
      () =>
        (JSON.parse(localStorage.getItem('arena-quest.pending-runs') ?? '[]') as unknown[]).length,
    ),
  ).toBe(1);

  // Progress was still saved locally, and another round starts.
  expect(
    await page.evaluate(() => {
      const raw = localStorage.getItem('arena-quest.profile');
      return raw ? (JSON.parse(raw) as { totalSessions: number }).totalSessions : 0;
    }),
  ).toBe(1);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('hud')).toBeVisible();
  expect(errors).toEqual([]);
});
