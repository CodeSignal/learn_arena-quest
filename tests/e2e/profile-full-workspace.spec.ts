import { expect, test } from '@playwright/test';

// The workspace page with every optional service running: the game on the
// left, one admin tool at a time on the right, all on the one address.

test('workspace shows the game beside each admin tool, switched live', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const home = new URL(baseURL ?? 'http://localhost:3000').host;
  const outside: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith('http') && url.host !== home) {
      outside.push(request.url());
    }
  });

  await page.goto('/');
  const tools = page.getByTestId('tools');
  for (const name of ['Nakama Console', 'GrowthBook', 'Grafana']) {
    await expect(tools.getByRole('button', { name })).toBeVisible({ timeout: 20_000 });
  }
  const game = page.frameLocator('[data-testid="game-frame"]');
  const tool = page.frameLocator('[data-testid="tool-frame"]');
  await expect(game.getByRole('heading', { name: 'Arena Quest' })).toBeVisible({ timeout: 20_000 });

  // Mark the game frame: if a tool switch reloaded it, the mark would be gone.
  const gameFrame = page.frames().find((frame) => frame.url().endsWith('/game/'));
  await gameFrame?.evaluate(() => {
    (window as unknown as { marker: number }).marker = 7;
  });

  // Every tool opens signed in: its own first screen, never a sign-in form.
  await page.getByRole('button', { name: 'GrowthBook' }).click();
  await expect(tool.getByRole('link', { name: 'Experimentation' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(tool.locator('input[type="password"]')).toHaveCount(0);

  await page.getByRole('button', { name: 'Nakama Console' }).click();
  await expect(tool.getByText('Sessions (CCU)')).toBeVisible({
    timeout: 30_000,
  });
  await expect(tool.getByText('Sign in to continue')).toHaveCount(0);

  await page.getByRole('button', { name: 'Grafana' }).click();
  await expect(tool.getByText('Welcome to Grafana')).toBeVisible({ timeout: 30_000 });
  await expect(tool.locator('input[name="password"]')).toHaveCount(0);

  // Back to GrowthBook: the root paths are handed back without a restart.
  await page.getByRole('button', { name: 'GrowthBook' }).click();
  await expect(tool.getByRole('link', { name: 'Experimentation' })).toBeVisible({
    timeout: 30_000,
  });

  expect(await gameFrame?.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(
    7,
  );
  // Nothing on the page, in any frame, was requested from another address.
  expect(outside).toEqual([]);
});

test('the divider between the game and the tool can be dragged and is remembered', async ({
  page,
}) => {
  await page.goto('/');
  const left = page.locator('.split-panel-left');
  const divider = page.locator('.split-panel-divider');
  await expect(divider).toBeVisible({ timeout: 20_000 });
  const before = (await left.boundingBox())?.width ?? 0;
  const handle = await divider.boundingBox();
  if (!handle) {
    throw new Error('no divider');
  }
  const y = handle.y + handle.height / 2;
  await page.mouse.move(handle.x + handle.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(handle.x - 200, y, { steps: 8 });
  await page.mouse.up();
  const after = (await left.boundingBox())?.width ?? 0;
  expect(after).toBeLessThan(before - 150);

  // The keyboard works too, for people who cannot drag.
  await divider.focus();
  await page.keyboard.press('ArrowRight');
  expect((await left.boundingBox())?.width ?? 0).toBeGreaterThan(after);

  await page.reload();
  await expect(divider).toBeVisible({ timeout: 20_000 });
  const restored = (await left.boundingBox())?.width ?? 0;
  expect(Math.abs(restored - after)).toBeLessThan(60);
});

test("the Nakama Console's sign-in page has no panel that needs the internet", async ({ page }) => {
  test.setTimeout(90_000);
  // On a wide enough frame the console's sign-in page has a news panel, fed
  // from heroiclabs.com. The sandbox blocks that call, so the panel could only
  // say the feed failed. A style sheet the proxy adds to the page hides it.
  await page.setViewportSize({ width: 2600, height: 1000 });
  // Without a session from the sandbox, the console shows its sign-in page.
  await page.route('**/workspace-api/sign-in/nakama', (route) => route.abort());
  let styled = false;
  await page.route('**/tool-hooks/nakama-console.css', (route) =>
    styled ? route.continue() : route.abort(),
  );
  const tool = page.frameLocator('[data-testid="tool-frame"]');
  const open = async (): Promise<void> => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Nakama Console' }).click();
    await expect(tool.getByText('Sign in to continue to the Nakama Dashboard')).toBeVisible({
      timeout: 30_000,
    });
  };

  // First without the style sheet, to prove the panel is there to hide.
  await open();
  await expect(tool.getByText('Failed to load RSS feed')).toBeVisible({ timeout: 20_000 });

  styled = true;
  await open();
  await expect(tool.getByText('Failed to load RSS feed')).toBeHidden();
  await expect(tool.getByRole('button', { name: 'Sign in' })).toBeVisible();
});

test('the workspace header has only the title and the tool tabs', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('tools').getByRole('button')).toHaveCount(3, { timeout: 20_000 });
  await expect(page.locator('header .tag')).toHaveCount(0);
  // The game has no link out of its own frame.
  const game = page.frameLocator('[data-testid="game-frame"]');
  await expect(game.getByRole('button', { name: 'Start run' })).toBeVisible({ timeout: 20_000 });
  await expect(game.getByRole('link', { name: /workspace/i })).toHaveCount(0);
});
