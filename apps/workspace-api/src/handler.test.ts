import { afterEach, expect, test } from 'vitest';
import { API_NAME, route } from './handler.js';

afterEach(() => {
  delete process.env.APP_VERSION;
});

test('health returns ok', () => {
  expect(route('GET', '/workspace-api/health')).toEqual({
    status: 200,
    body: { status: 'ok' },
  });
});

test('version reports the api name and env version', () => {
  process.env.APP_VERSION = '9.9.9';
  expect(route('GET', '/workspace-api/version')).toEqual({
    status: 200,
    body: { name: API_NAME, version: '9.9.9' },
  });
});

test('unknown paths return 404', () => {
  expect(route('GET', '/workspace-api/missing').status).toBe(404);
  expect(route('POST', '/workspace-api/health').status).toBe(404);
});
