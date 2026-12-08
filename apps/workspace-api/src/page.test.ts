import { expect, test } from 'vitest';
import { pageRequest } from './page.js';

test('the page switch can be read and changed, and nothing else', () => {
  expect(pageRequest('GET', '/page', '', true)).toMatchObject({ status: 200, showGame: true });
  const off = pageRequest('POST', '/page', '{"showGame":false}', true);
  expect(off).toMatchObject({ status: 200, showGame: false, body: { ok: true, showGame: false } });
  expect(pageRequest('POST', '/page', '{"showGame":true}', false).showGame).toBe(true);
  // An empty change reports the switch and leaves it.
  expect(pageRequest('POST', '/page', '{}', false)).toMatchObject({ status: 200, showGame: false });
});

test('a change that cannot be read is refused and leaves the switch alone', () => {
  for (const text of ['{"showGame":"false"}', '{"showGame":0}', 'not json', '[]', 'null']) {
    const result = pageRequest('POST', '/page', text, true);
    expect(result.showGame, text).toBe(true);
  }
  expect(pageRequest('POST', '/page', '{"showGame":"no"}', true).status).toBe(400);
  expect(pageRequest('DELETE', '/page', '', true).status).toBe(405);
  expect(pageRequest('GET', '/faults', '', true).status).toBe(404);
});
