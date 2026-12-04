import { expect, test } from '@playwright/test';
import { defineBackendTests } from './backend-shared.js';
import { defineEventTests } from './events-shared.js';
import { defineOperationsTests } from './operations-shared.js';

// The operations profile: the game with Nakama, the event collector, the
// simulated players, Grafana, Prometheus, Loki, and the log shipper.
defineEventTests();
defineOperationsTests();
defineBackendTests({ alerts: true, collector: true });

test('the workspace shows the tools this profile runs, and no others', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  const tools = page.getByTestId('tools');
  await expect(tools.getByRole('button', { name: 'Grafana' })).toBeVisible({ timeout: 20_000 });
  await expect(tools.getByRole('button', { name: 'Nakama Console' })).toBeVisible();
  await expect(tools.getByRole('button', { name: 'GrowthBook' })).toHaveCount(0);
});
