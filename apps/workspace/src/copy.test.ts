import { expect, test } from 'vitest';
import { WORKSPACE_TITLE } from './copy.js';

test('workspace is titled for Arena Quest', () => {
  expect(WORKSPACE_TITLE).toMatch(/Arena Quest/);
});
