import { expect, test } from '@playwright/test';

test('healthz returns ok', async ({ request }) => {
  const response = await request.get('/healthz');
  expect(response.ok()).toBeTruthy();
  expect(await response.text()).toContain('ok');
});

test('workspace-api health returns ok', async ({ request }) => {
  const response = await request.get('/workspace-api/health');
  expect(response.ok()).toBeTruthy();
  expect(await response.json()).toEqual({ status: 'ok' });
});

test('workspace-api version returns the service name', async ({ request }) => {
  const response = await request.get('/workspace-api/version');
  expect(response.ok()).toBeTruthy();
  const body: unknown = await response.json();
  expect(body).toEqual({ name: 'workspace-api', version: expect.any(String) });
});

test('the served version matches GAME_VERSION', async ({ request }) => {
  const expected = process.env.GAME_VERSION ?? 'final';
  const response = await request.get('/versionz');
  expect(response.ok()).toBeTruthy();
  expect((await response.text()).trim()).toBe(expected);
});

test('the root page loads with nothing missing', async ({ page }) => {
  const failed: string[] = [];
  page.on('response', (response) => {
    if (response.status() >= 400) {
      failed.push(`${String(response.status())} ${response.url()}`);
    }
  });
  await page.goto('/');
  await expect(page).toHaveTitle(/Arena Quest/);
  expect(failed).toEqual([]);
});
