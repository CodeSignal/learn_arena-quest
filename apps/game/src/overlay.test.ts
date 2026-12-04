import { expect, test } from 'vitest';
import { choiceIndexFromKey, clock, suppressOverlaySpaceKey } from './overlay.js';

test('maps number keys to offered choices', () => {
  expect(choiceIndexFromKey('Digit1')).toBe(0);
  expect(choiceIndexFromKey('Numpad2')).toBe(1);
  expect(choiceIndexFromKey('Digit3')).toBe(2);
  expect(choiceIndexFromKey('KeyQ')).toBeUndefined();
});

test('Space does not activate overlay buttons', () => {
  const blocked = {
    code: 'Space',
    defaultPrevented: false,
    target: { closest: (selector: string) => (selector === '.overlay' ? {} : null) },
    preventDefault() {
      this.defaultPrevented = true;
    },
  };
  const allowed = {
    code: 'Space',
    defaultPrevented: false,
    target: { closest: () => null },
    preventDefault() {
      this.defaultPrevented = true;
    },
  };
  suppressOverlaySpaceKey(blocked as unknown as KeyboardEvent);
  suppressOverlaySpaceKey(allowed as unknown as KeyboardEvent);
  expect(blocked.defaultPrevented).toBe(true);
  expect(allowed.defaultPrevented).toBe(false);
});

test('formats elapsed time as minutes and seconds', () => {
  expect(clock(0)).toBe('0:00');
  expect(clock(59.9)).toBe('0:59');
  expect(clock(187.2)).toBe('3:07');
});
