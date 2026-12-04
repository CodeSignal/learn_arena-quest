import { expect, test } from '@playwright/test';
import { watchErrors } from './helpers.js';

test('blank is an empty project that loads cleanly', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await expect(page.getByText('No game yet')).toBeVisible();
  await expect(page.locator('#game-canvas')).toBeAttached();
  expect(await page.evaluate(() => 'game' in window)).toBe(false);
  expect(errors).toEqual([]);
});
