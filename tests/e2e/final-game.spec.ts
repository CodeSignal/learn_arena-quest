import { expect, test, type Page } from '@playwright/test';

type ArenaHook = {
  ready?: boolean;
  world?: { player: { x: number }; config?: { arenaWidth: number } };
};

async function collectErrors(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (error) => {
    errors.push(error.message);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  return errors;
}

test('short round: base, move, dash, pause, results, restart', async ({ page }) => {
  test.setTimeout(60_000);
  const errors = await collectErrors(page);

  await page.goto('/game/?test=1&seed=1');
  await page.waitForFunction(() => window.__arena?.ready === true);
  await expect(page.getByRole('heading', { name: 'Arena Quest' })).toBeVisible();

  await expect(page.getByTestId('hub-shop').getByRole('button')).toHaveCount(7);
  await expect(page.getByTestId('hub-board').getByTestId('board-me')).toContainText('Hunter');
  await page.getByLabel('Alias').fill('Ada');
  await page.getByRole('button', { name: 'Start run' }).click();
  await expect(page.getByTestId('hud')).toBeVisible();
  await expect(page.getByTestId('hud-health')).toBeVisible();
  await expect(page.getByTestId('hud-time')).toBeVisible();
  await expect(page.getByTestId('hud-arena')).toHaveText('Pillars');
  await expect(page.getByTestId('hud-loadout').locator('.badge-icon')).toHaveCount(1);

  const soundBtn = page.getByTestId('hud-sound');
  await expect(soundBtn).toHaveText('Sound: off');
  await soundBtn.click();
  await expect(soundBtn).toHaveText('Sound: on');
  await soundBtn.click();
  await expect(soundBtn).toHaveText('Sound: off');

  const x0 = await page.evaluate(() => window.__arena?.world?.player.x ?? 0);
  const arenaWidth = await page.evaluate(() => window.__arena?.world?.config?.arenaWidth ?? 0);
  expect(arenaWidth).toBeGreaterThan(960);
  await page.getByLabel('Arena Quest playfield').focus();
  await page.keyboard.down('KeyD');
  await expect
    .poll(async () => page.evaluate(() => window.__arena?.world?.player.x ?? 0))
    .toBeGreaterThan(x0);
  await page.keyboard.up('KeyD');

  await page.keyboard.press('Space');
  await page.keyboard.press('KeyP');
  await expect(page.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('hud')).toBeVisible();

  // Auto-attack earns level-ups, which pause the round until a choice is made.
  await expect(async () => {
    await page.keyboard.press('Digit1');
    await expect(page.getByTestId('results-outcome')).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 45_000 });
  await expect(page.getByTestId('screen-results')).toBeVisible();
  await expect(page.locator('#results-kills-by-type')).toContainText('Chaser');
  await expect(page.locator('#results-upgrades')).toBeVisible();
  await expect(page.getByTestId('results-board').getByTestId('board-me')).toContainText('Ada');

  await page.keyboard.press('Space');
  await expect(page.getByTestId('screen-results')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('hud')).toBeVisible();
  expect(errors).toEqual([]);
});

declare global {
  interface Window {
    __arena?: ArenaHook;
  }
}
