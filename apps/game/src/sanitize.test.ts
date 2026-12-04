import { expect, test } from 'vitest';
import { sanitizeDisplayName } from './sanitize.js';

test('strips tags and empty names become Hunter', () => {
  expect(sanitizeDisplayName('<img src=x onerror=alert(1)>Ada')).toBe('Ada');
  expect(sanitizeDisplayName('   ')).toBe('Hunter');
  expect(sanitizeDisplayName('a'.repeat(40)).length).toBe(24);
});
