/**
 * Automatic sign-in to the admin tools. A sandbox has one user, so by default
 * whoever opens it is signed in to each tool as its administrator.
 *
 * The passwords stay here, on the server. The browser gets what a manual
 * sign-in would have given it: the tool's own session, never the password.
 * AUTO_SIGN_IN=false turns all of this off and every tool asks as usual.
 */
import { serviceHost } from './capabilities.js';

export interface SignInSettings {
  enabled: boolean;
  growthbook: { api: string; email: string; password: string };
  nakama: { console: string; username: string; password: string };
}

export type Send = (url: string, init: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 4000;

export function readSignInSettings(
  env: Readonly<Record<string, string | undefined>>,
): SignInSettings {
  return {
    enabled: env.AUTO_SIGN_IN !== 'false',
    growthbook: {
      api: `http://${serviceHost(env, 'GROWTHBOOK_HOST', 'growthbook')}:3210`,
      email: env.GROWTHBOOK_ADMIN_EMAIL ?? '',
      password: env.GROWTHBOOK_ADMIN_PASSWORD ?? '',
    },
    nakama: {
      console: `http://${serviceHost(env, 'NAKAMA_HOST', 'nakama')}:7351`,
      username: env.NAKAMA_CONSOLE_USERNAME ?? '',
      password: env.NAKAMA_CONSOLE_PASSWORD ?? '',
    },
  };
}

/** The name the setup job gives the game's client key in GrowthBook. */
const GAME_SDK_CONNECTION = 'arena-quest-game';

/**
 * Asks GrowthBook for the game's client key, signed in as the administrator.
 * The key is public: a client can only read flag values with it. It is asked
 * for once and remembered, because it never changes in a sandbox's life.
 */
export function growthbookClientKey(
  settings: SignInSettings,
  send: Send = fetch,
): () => Promise<string | null> {
  let known: string | null = null;
  return async () => {
    if (known) {
      return known;
    }
    const { api, email, password } = settings.growthbook;
    if (!email || !password) {
      return null;
    }
    try {
      const signedIn = await post(send, `${api}/auth/login`, { email, password }, {});
      const token = (JSON.parse(signedIn.text) as { token?: unknown }).token;
      if (!signedIn.ok || typeof token !== 'string') {
        return null;
      }
      const get = async (path: string, headers: Record<string, string>): Promise<unknown> => {
        const response = await send(`${api}${path}`, {
          method: 'GET',
          headers: { authorization: `Bearer ${token}`, ...headers },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        return response.ok ? ((await response.json()) as unknown) : null;
      };
      const user = (await get('/user', {})) as { organizations?: { id?: string }[] } | null;
      const organization = user?.organizations?.[0]?.id;
      if (!organization) {
        return null;
      }
      const listed = (await get('/sdk-connections', { 'x-organization': organization })) as {
        connections?: { name?: string; key?: string }[];
      } | null;
      const key = listed?.connections?.find(
        (connection) => connection.name === GAME_SDK_CONNECTION,
      )?.key;
      known = typeof key === 'string' && key !== '' ? key : null;
      return known;
    } catch {
      return null;
    }
  };
}

export interface Reply {
  status: number;
  /** JSON text, passed on as it is. */
  body: string;
  /** Set-Cookie lines for the browser. */
  cookies: string[];
}

const NOT_FOUND: Reply = { status: 404, body: '{"error":"not found"}', cookies: [] };

function hasToken(body: string): boolean {
  try {
    const parsed: unknown = JSON.parse(body);
    const token = (parsed as { token?: unknown } | null)?.token;
    return typeof token === 'string' && token !== '';
  } catch {
    return false;
  }
}

/**
 * GrowthBook scopes its long-lived cookie to /auth, its own path for these
 * calls. Through the sandbox's proxy the same calls are under
 * /growthbook-api/auth, so the cookie has to say that or it is never sent back.
 */
export function publicCookie(cookie: string): string {
  return cookie.replace(/;\s*Path=\/auth(?=;|$)/i, '; Path=/growthbook-api/auth');
}

async function post(
  send: Send,
  url: string,
  body: unknown,
  headers: Record<string, string>,
): Promise<{ ok: boolean; status: number; text: string; cookies: string[] }> {
  const response = await send(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return {
    ok: response.ok,
    status: response.status,
    text: await response.text(),
    cookies: response.headers.getSetCookie().map(publicCookie),
  };
}

/**
 * Answers GrowthBook's "am I still signed in?" call, which its pages make
 * whenever they load. The browser's own session is tried first. Only when
 * there is none, and automatic sign-in is on, is the administrator signed in
 * and that answer returned instead.
 */
export async function growthbookSession(
  browser: { cookie?: string | undefined; forwardedProto?: string | undefined },
  settings: SignInSettings,
  send: Send = fetch,
): Promise<Reply> {
  const { api, email, password } = settings.growthbook;
  const forwarded: Record<string, string> = browser.forwardedProto
    ? { 'x-forwarded-proto': browser.forwardedProto }
    : {};
  try {
    const current = await post(
      send,
      `${api}/auth/refresh`,
      {},
      {
        ...forwarded,
        ...(browser.cookie ? { cookie: browser.cookie } : {}),
      },
    );
    const asItIs: Reply = { status: current.status, body: current.text, cookies: current.cookies };
    if (!settings.enabled || !email || !password || hasToken(current.text)) {
      return asItIs;
    }
    const signedIn = await post(send, `${api}/auth/login`, { email, password }, forwarded);
    return signedIn.ok && hasToken(signedIn.text)
      ? { status: 200, body: signedIn.text, cookies: signedIn.cookies }
      : asItIs;
  } catch {
    // GrowthBook is not running or not answering.
    return NOT_FOUND;
  }
}

/**
 * A Nakama Console session for the administrator, for the console's page to
 * start with. Not found when automatic sign-in is off or Nakama is not running.
 */
export async function nakamaConsoleSession(
  settings: SignInSettings,
  send: Send = fetch,
): Promise<Reply> {
  const { console: api, username, password } = settings.nakama;
  if (!settings.enabled || !username || !password) {
    return NOT_FOUND;
  }
  // Tried twice: the console refuses a sign-in now and then when several
  // arrive at once, and a page that got "not found" here would show the
  // console's own sign-in form for no reason.
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const signedIn = await post(
        send,
        `${api}/v2/console/authenticate`,
        { username, password },
        {},
      );
      if (signedIn.ok && hasToken(signedIn.text)) {
        const { token } = JSON.parse(signedIn.text) as { token: string };
        return { status: 200, body: JSON.stringify({ token }), cookies: [] };
      }
    } catch {
      // Not reachable this time.
    }
    if (attempt === 1) {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  return NOT_FOUND;
}
