import { expect, test } from '@playwright/test';

/** Admin tools are other people's pages; only our own pages must be error-free. */
function fromAdminTool(text: string): boolean {
  return /\/(_next|static|grafana|growthbook|nakama-console|v2\/console)\//.test(text);
}

test('workspace loads without console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => {
    if (!fromAdminTool(error.stack ?? '')) {
      errors.push(error.message);
    }
  });
  page.on('console', (message) => {
    if (message.type() === 'error' && !fromAdminTool(message.location().url)) {
      errors.push(message.text());
    }
  });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Arena Quest LiveOps Academy/ })).toBeVisible();
  // The workspace page shows the game itself, in a frame.
  await expect(
    page.frameLocator('[data-testid="game-frame"]').getByRole('button', { name: 'Start run' }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test('game title loads without console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => {
    errors.push(error.message);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });

  await page.goto('/game/');
  await expect(page.getByRole('heading', { name: 'Arena Quest' })).toBeVisible();
  await expect(page.getByLabel('Alias')).toBeVisible();
  expect(errors).toEqual([]);
});
