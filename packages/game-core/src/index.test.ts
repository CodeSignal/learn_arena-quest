import { expect, test } from 'vitest';
import { GAME_CORE_VERSION } from './index.js';

test('game-core exports a version', () => {
  expect(GAME_CORE_VERSION).toBe(1);
});
