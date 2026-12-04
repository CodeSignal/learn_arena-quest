import { expect, test } from '@playwright/test';
import { defineEventTests } from './events-shared.js';

// The analytics profile: the game, the event collector, simulated players, and
// Grafana. No game backend and no flag service.
defineEventTests();

test('the workspace shows Grafana beside the game, and only what this profile runs', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.goto('/');
  const tools = page.getByTestId('tools');
  await expect(tools.getByRole('button', { name: 'Grafana' })).toBeVisible({ timeout: 20_000 });
  await expect(tools.getByRole('button')).toHaveCount(1);
  const game = page.frameLocator('[data-testid="game-frame"]');
  await expect(game.getByRole('heading', { name: 'Arena Quest' })).toBeVisible({ timeout: 20_000 });
  // The game says plainly which services it has.
  const status = game.getByTestId('hub-status');
  await expect(status).toContainText('Server: none');
  await expect(status).toContainText('Flags: none');
  await expect(status).toContainText('Events: collector');
  // Grafana opens signed in: its home page, not a sign-in form.
  const tool = page.frameLocator('[data-testid="tool-frame"]');
  await expect(tool.getByText('Welcome to Grafana')).toBeVisible({ timeout: 30_000 });
  await expect(tool.locator('input[name="password"]')).toHaveCount(0);
});

test('a tool that starts after the page was opened gets its tab without a reload', async ({
  page,
}) => {
  // The first two times the page asks, Grafana is still starting.
  let asked = 0;
  await page.route('**/workspace-api/capabilities', async (route) => {
    asked += 1;
    const response = await route.fetch();
    const body = (await response.json()) as { services: { id: string; available: boolean }[] };
    if (asked <= 2) {
      for (const service of body.services) {
        if (service.id === 'grafana') {
          service.available = false;
        }
      }
    }
    await route.fulfill({ response, json: body });
  });

  await page.goto('/');
  const game = page.frameLocator('[data-testid="game-frame"]');
  await expect(game.getByRole('heading', { name: 'Arena Quest' })).toBeVisible({ timeout: 20_000 });
  const tools = page.getByTestId('tools');
  await expect(tools.getByRole('button')).toHaveCount(0);
  // Mark the game: if adding the tab reloaded it, the mark would be gone.
  const gameFrame = page.frames().find((frame) => frame.url().endsWith('/game/'));
  await gameFrame?.evaluate(() => {
    (window as unknown as { marker: number }).marker = 7;
  });

  await expect(tools.getByRole('button', { name: 'Grafana' })).toBeVisible({ timeout: 20_000 });
  const tool = page.frameLocator('[data-testid="tool-frame"]');
  await expect(tool.getByText('Welcome to Grafana')).toBeVisible({ timeout: 30_000 });
  expect(await gameFrame?.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(
    7,
  );
});
