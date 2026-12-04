import { expect, test } from '@playwright/test';
import { defineBackendTests } from './backend-shared.js';
import { defineGrowthbookTests } from './growthbook-shared.js';

// The experiments profile: the game with Nakama, the event collector, the
// simulated players, and GrowthBook. No Grafana.
defineGrowthbookTests();
defineBackendTests({ collector: true });

test('the workspace shows the tools this profile runs, and no others', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  const tools = page.getByTestId('tools');
  await expect(tools.getByRole('button', { name: 'GrowthBook' })).toBeVisible({ timeout: 20_000 });
  await expect(tools.getByRole('button', { name: 'Nakama Console' })).toBeVisible();
  await expect(tools.getByRole('button', { name: 'Grafana' })).toHaveCount(0);

  const game = page.frameLocator('[data-testid="game-frame"]');
  const status = game.getByTestId('hub-status');
  await expect(status).toContainText('Server: Nakama', { timeout: 20_000 });
  await expect(status).toContainText('Flags: GrowthBook');
  await expect(status).toContainText('Events: collector');
});
