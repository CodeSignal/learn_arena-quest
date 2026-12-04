import { expect, test } from 'vitest';
import { createRng } from './rng.js';

test('the same seed gives the same sequence', () => {
  const first = createRng(7);
  const second = createRng(7);
  const a = [first(), first(), first()];
  const b = [second(), second(), second()];
  expect(a).toEqual(b);
});

test('different seeds give different sequences', () => {
  expect(createRng(1)()).not.toBe(createRng(2)());
});

test('numbers are from 0 up to 1', () => {
  const rng = createRng(3);
  for (let index = 0; index < 1000; index += 1) {
    const value = rng();
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(1);
  }
});
