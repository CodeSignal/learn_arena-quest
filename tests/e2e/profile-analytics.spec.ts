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
