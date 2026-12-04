import { expect, test } from '@playwright/test';
import { probe, waitForScene, watchErrors } from './helpers.js';

test('playable version plays a round: title, enemies, pause, defeat, results, clean restart', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const errors = watchErrors(page);
  await page.goto('/');
  await waitForScene(page, 'title');

  // The title scene only reads keys once the loader has finished, so keep
  // pressing Enter until the game moves on.
  await expect(async () => {
    await page.keyboard.press('Enter');
    await waitForScene(page, 'arena', 1000);
  }).toPass({ timeout: 15_000 });
  expect((await probe(page)).state).toMatchObject({ health: 100, score: 0, outcome: 'playing' });

  // Enemies appear on a timer and walk toward the player.
  await expect
    .poll(async () => (await probe(page)).enemies.length, { timeout: 8000 })
    .toBeGreaterThan(1);

  // Pausing freezes the clock and every actor; P resumes.
  await page.keyboard.press('KeyP');
  // The game reads the key on its next frame, so the clock may tick once more
  // after the press. Wait until two readings in a row agree.
  let paused = await probe(page);
  await expect
    .poll(async () => {
      const next = await probe(page);
      const frozen = next.state?.elapsedSeconds === paused.state?.elapsedSeconds;
      paused = next;
      return frozen;
    })
    .toBe(true);
  await page.waitForTimeout(600);
  const stillPaused = await probe(page);
  expect(stillPaused.enemies).toEqual(paused.enemies);
  expect(stillPaused.state?.elapsedSeconds).toBe(paused.state?.elapsedSeconds);
  await page.keyboard.press('KeyP');
  await expect
    .poll(async () => (await probe(page)).state?.elapsedSeconds ?? 0)
    .toBeGreaterThan(paused.state?.elapsedSeconds ?? 0);

  // Attacking with enemies in reach scores.
  await page.keyboard.down('Space');
  await expect
    .poll(async () => (await probe(page)).state?.score ?? 0, { timeout: 30_000 })
    .toBeGreaterThan(0);
  await page.keyboard.up('Space');

  // Standing still without attacking ends in defeat and the results scene.
  await waitForScene(page, 'results', 60_000);

  // Play again: a fresh round with nothing left over.
  await page.keyboard.press('Enter');
  await waitForScene(page, 'arena');
  const fresh = await probe(page);
  expect(fresh.state).toMatchObject({ health: 100, score: 0, outcome: 'playing' });
  expect(fresh.enemies).toEqual([]);
  expect(fresh.state?.elapsedSeconds).toBeLessThan(1);

  expect(errors).toEqual([]);
});
