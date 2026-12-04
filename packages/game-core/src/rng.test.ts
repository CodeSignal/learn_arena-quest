import { expect, test } from 'vitest';
import { createRng } from './rng.js';

test('same seed produces the same sequence', () => {
  const a = createRng(42);
  const b = createRng(42);
  const seqA = [a(), a(), a(), a(), a()];
  const seqB = [b(), b(), b(), b(), b()];
  expect(seqA).toEqual(seqB);
});

test('different seeds diverge', () => {
  expect(createRng(1)()).not.toBe(createRng(2)());
});
