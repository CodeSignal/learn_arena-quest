import { expect, test } from '@playwright/test';
import { probe, waitForScene, watchErrors } from './helpers.js';

test('player version has a player that moves with the keyboard and stays inside the walls', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await waitForScene(page, 'arena');
  await expect.poll(async () => (await probe(page)).player).not.toBeNull();

  const start = (await probe(page)).player;
  expect(start).toEqual({ x: 480, y: 288, flipped: false });

  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(400);
  await page.keyboard.up('ArrowRight');
  const afterRight = (await probe(page)).player;
  expect(afterRight?.x).toBeGreaterThan(520);
  expect(afterRight?.y).toBe(288);

  await page.keyboard.down('KeyA');
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(3500);
  await page.keyboard.up('KeyA');
  await page.keyboard.up('KeyW');
  const corner = (await probe(page)).player;
  // One tile of wall plus the player's radius.
  expect(corner?.x).toBeCloseTo(64, 5);
  expect(corner?.y).toBeCloseTo(64, 5);
  expect(corner?.flipped).toBe(true);

  // Pushing against the walls never puts the player inside them, on any frame.
  await page.keyboard.down('KeyA');
  await page.keyboard.down('KeyW');
  for (let sample = 0; sample < 20; sample += 1) {
    const pushing = (await probe(page)).player;
    expect(pushing?.x).toBeGreaterThanOrEqual(64 - 1e-6);
    expect(pushing?.y).toBeGreaterThanOrEqual(64 - 1e-6);
    await page.waitForTimeout(25);
  }
  await page.keyboard.up('KeyA');
  await page.keyboard.up('KeyW');

  const enemies = (await probe(page)).enemies;
  expect(enemies).toEqual([]);
  expect(errors).toEqual([]);
});
