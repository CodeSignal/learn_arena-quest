import { expect, test } from 'vitest';
import { TITLE } from './title.js';

test('title is Arena Quest', () => {
  expect(TITLE).toBe('Arena Quest');
});
