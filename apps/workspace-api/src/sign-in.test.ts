import { expect, test } from 'vitest';
import {
  growthbookClientKey,
  growthbookSession,
  nakamaConsoleSession,
  publicCookie,
  readSignInSettings,
  type Send,
} from './sign-in.js';

const settings = readSignInSettings({
  GROWTHBOOK_ADMIN_EMAIL: 'admin@arena-quest.test',
  GROWTHBOOK_ADMIN_PASSWORD: 'test-only-password',
  NAKAMA_CONSOLE_USERNAME: 'admin',
  NAKAMA_CONSOLE_PASSWORD: 'test-only-password',
});
const off = { ...settings, enabled: false };

interface Call {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

/** A stand-in for the tools: answers each URL with what the test gives it. */
function tools(answers: Record<string, { status?: number; body: unknown; cookies?: string[] }>): {
  send: Send;
  calls: Call[];
} {
  const calls: Call[] = [];
  const send: Send = (url, init) => {
    calls.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)),
    });
    const path = new URL(url).pathname;
    const answer = answers[path];
    if (!answer) {
      return Promise.reject(new Error('connection refused'));
    }
    const headers = new Headers({ 'content-type': 'application/json' });
    for (const cookie of answer.cookies ?? []) {
      headers.append('set-cookie', cookie);
    }
    return Promise.resolve(
      new Response(JSON.stringify(answer.body), { status: answer.status ?? 200, headers }),
    );
  };
  return { send, calls };
}

const NO_SESSION = { status: 200, showLogin: true, newInstallation: false };

test('automatic sign-in is on unless it is switched off', () => {
  expect(readSignInSettings({}).enabled).toBe(true);
  expect(readSignInSettings({ AUTO_SIGN_IN: 'true' }).enabled).toBe(true);
  expect(readSignInSettings({ AUTO_SIGN_IN: 'false' }).enabled).toBe(false);
});

test('a browser that is already signed in to GrowthBook keeps its own session', async () => {
  const { send, calls } = tools({
    '/auth/refresh': { body: { status: 200, token: 'browser-token' } },
  });
  const reply = await growthbookSession({ cookie: 'AUTH_ID_TOKEN=abc' }, settings, send);
  expect(JSON.parse(reply.body)).toEqual({ status: 200, token: 'browser-token' });
  expect(calls).toHaveLength(1);
  expect(calls[0]?.headers.cookie).toBe('AUTH_ID_TOKEN=abc');
});

test('a browser with no GrowthBook session is signed in as the administrator', async () => {
  const { send, calls } = tools({
    '/auth/refresh': { body: NO_SESSION },
    '/auth/login': {
      body: { status: 200, token: 'admin-token' },
      cookies: [
        'AUTH_ID_TOKEN=one; Max-Age=1799; Path=/; HttpOnly',
        'AUTH_REFRESH_TOKEN=two; Max-Age=2592000; Path=/auth; HttpOnly',
      ],
    },
  });
  const reply = await growthbookSession({ forwardedProto: 'https' }, settings, send);
  expect(reply.status).toBe(200);
  expect(JSON.parse(reply.body)).toEqual({ status: 200, token: 'admin-token' });
  expect(reply.cookies).toEqual([
    'AUTH_ID_TOKEN=one; Max-Age=1799; Path=/; HttpOnly',
    'AUTH_REFRESH_TOKEN=two; Max-Age=2592000; Path=/growthbook-api/auth; HttpOnly',
  ]);
  expect(calls.map((call) => new URL(call.url).pathname)).toEqual(['/auth/refresh', '/auth/login']);
  expect(calls[1]?.body).toEqual({
    email: 'admin@arena-quest.test',
    password: 'test-only-password',
  });
  expect(calls[1]?.headers['x-forwarded-proto']).toBe('https');
  // The password goes to GrowthBook and never comes back towards the browser.
  expect(reply.body).not.toContain('test-only-password');
});

test('with automatic sign-in off, GrowthBook asks for a sign-in as usual', async () => {
  const { send, calls } = tools({
    '/auth/refresh': { body: NO_SESSION },
    '/auth/login': { body: { status: 200, token: 'admin-token' } },
  });
  const reply = await growthbookSession({}, off, send);
  expect(JSON.parse(reply.body)).toEqual(NO_SESSION);
  expect(calls).toHaveLength(1);
});

test('a refused sign-in leaves GrowthBook asking, and an unreachable one is not found', async () => {
  const refused = tools({
    '/auth/refresh': { body: NO_SESSION },
    '/auth/login': { status: 400, body: { status: 400, message: 'Invalid email or password' } },
  });
  expect(JSON.parse((await growthbookSession({}, settings, refused.send)).body)).toEqual(
    NO_SESSION,
  );
  expect((await growthbookSession({}, settings, tools({}).send)).status).toBe(404);
});

test('the long-lived GrowthBook cookie is scoped to the path the browser calls', () => {
  expect(publicCookie('AUTH_REFRESH_TOKEN=x; Path=/auth; HttpOnly')).toBe(
    'AUTH_REFRESH_TOKEN=x; Path=/growthbook-api/auth; HttpOnly',
  );
  expect(publicCookie('AUTH_REFRESH_TOKEN=x; Max-Age=5; Path=/auth')).toBe(
    'AUTH_REFRESH_TOKEN=x; Max-Age=5; Path=/growthbook-api/auth',
  );
  // Cookies for the whole site are left alone.
  expect(publicCookie('AUTH_ID_TOKEN=x; Path=/; HttpOnly')).toBe(
    'AUTH_ID_TOKEN=x; Path=/; HttpOnly',
  );
});

test('the Nakama Console is given a session, and only the session', async () => {
  const { send, calls } = tools({
    '/v2/console/authenticate': { body: { token: 'console-token', mfa_code: null } },
  });
  const reply = await nakamaConsoleSession(settings, send);
  expect(reply.status).toBe(200);
  expect(JSON.parse(reply.body)).toEqual({ token: 'console-token' });
  expect(calls[0]?.body).toEqual({ username: 'admin', password: 'test-only-password' });
});

test('no Nakama Console session when sign-in is off, refused, or Nakama is not running', async () => {
  const up = tools({ '/v2/console/authenticate': { body: { token: 'console-token' } } });
  expect((await nakamaConsoleSession(off, up.send)).status).toBe(404);
  expect(up.calls).toHaveLength(0);
  const refused = tools({ '/v2/console/authenticate': { status: 401, body: { code: 16 } } });
  expect((await nakamaConsoleSession(settings, refused.send)).status).toBe(404);
  expect((await nakamaConsoleSession(settings, tools({}).send)).status).toBe(404);
});

test("the game's client key is read from GrowthBook itself, once", async () => {
  const requests: string[] = [];
  const send: Send = (url, init) => {
    const path = new URL(url).pathname;
    requests.push(`${String(init.method)} ${path}`);
    const body =
      path === '/auth/login'
        ? { status: 200, token: 'admin-token' }
        : path === '/user'
          ? { organizations: [{ id: 'org_1' }] }
          : {
              connections: [
                { name: 'something-else', key: 'sdk-other' },
                { name: 'arena-quest-game', key: 'sdk-abc123' },
              ],
            };
    return Promise.resolve(new Response(JSON.stringify(body)));
  };
  const clientKey = growthbookClientKey(settings, send);
  expect(await clientKey()).toBe('sdk-abc123');
  expect(await clientKey()).toBe('sdk-abc123');
  expect(requests).toEqual(['POST /auth/login', 'GET /user', 'GET /sdk-connections']);
});

test('no client key before GrowthBook is set up, or when it does not answer', async () => {
  const notSetUp: Send = (url) =>
    Promise.resolve(
      new Response(
        JSON.stringify(
          new URL(url).pathname === '/auth/login'
            ? { status: 400, message: 'Invalid email or password' }
            : {},
        ),
        { status: new URL(url).pathname === '/auth/login' ? 400 : 200 },
      ),
    );
  expect(await growthbookClientKey(settings, notSetUp)()).toBeNull();
  const down: Send = () => Promise.reject(new TypeError('connection refused'));
  expect(await growthbookClientKey(settings, down)()).toBeNull();
});
