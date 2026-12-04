import { expect, test } from '@playwright/test';
import { defineBackendTests } from './backend-shared.js';

// The backend profile: the game with Nakama and PostgreSQL. No flag service,
// no event collector, no dashboards.
defineBackendTests();

test('the workspace shows the Nakama Console beside the game, and no other tool', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.goto('/');
  const tools = page.getByTestId('tools');
  await expect(tools.getByRole('button', { name: 'Nakama Console' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(tools.getByRole('button')).toHaveCount(1);
  const status = page.frameLocator('[data-testid="game-frame"]').getByTestId('hub-status');
  await expect(status).toContainText('Server: Nakama', { timeout: 20_000 });
  await expect(status).toContainText('Flags: none');
  await expect(status).toContainText('Events: none');
});
