/**
 * Which address goes where. Everything the sandbox serves comes through one
 * port, and this decides, for each request, whether it is a file, a fixed
 * answer, or a request to pass on to one of the services.
 *
 * The same rules as infrastructure/nginx/nginx.conf, for places where the
 * front door runs as a plain Node program instead of an NGINX container.
 */

export type Upstream =
  | 'workspaceApi'
  | 'nakamaApi'
  | 'nakamaConsole'
  | 'collector'
  | 'growthbookApp'
  | 'growthbookApi'
  | 'grafana'
  | 'game';

export interface ProxyAction {
  kind: 'proxy';
  upstream: Upstream;
  /** The path sent on, without the query string. */
  path: string;
  /**
   * An admin tool shown in the workspace page's frame. Its own framing rules
   * are replaced with the sandbox's.
   */
  tool?: true;
  /** The Nakama Console's page: two small files of ours are added to it. */
  inject?: true;
  /**
   * GrowthBook's answer to "where am I?". The address it was started with is
   * replaced by the one this request came in on.
   */
  publicAddress?: true;
  /** Rewrites the path of cookies the service sets: [from, to]. */
  cookiePath?: readonly [string, string];
  /** Headers set on the request passed on. Null removes one a browser sent. */
  setHeaders?: Readonly<Record<string, string | null>>;
  /** Largest request body accepted, in bytes. */
  maxBody?: number;
  /** How long the service may take to answer, in milliseconds. */
  timeoutMs?: number;
}

export interface FileAction {
  kind: 'file';
  root: 'site' | 'hooks';
  /** Paths tried in order, relative to the root. The first that is a file is sent. */
  candidates: readonly string[];
  headers?: Readonly<Record<string, string>>;
  /** Where the request goes when none of the candidates is a file. */
  otherwise?: ProxyAction;
}

export interface TextAction {
  kind: 'text';
  status: number;
  body: string;
}

export type Action = ProxyAction | FileAction | TextAction;

export interface RouteRequest {
  /** The request's path, without the query string. */
  path: string;
  /** The Sec-Fetch-Dest and Sec-Fetch-Site headers, as the browser sent them. */
  fetchDest?: string | undefined;
  fetchSite?: string | undefined;
  /** The aq_tool cookie: which admin tool has the root paths right now. */
  tool?: string | undefined;
}

export interface RouteSettings {
  /** Which version of the game is served: blank, player, playable, or final. */
  version: string;
  /** True when /game/ is passed on to a development server. */
  gameIsUpstream: boolean;
  /** The Authorization header added to Nakama sign-in requests, if any. */
  nakamaAuthorization?: string | undefined;
  /** Who Grafana is told is signed in. Empty for nobody. */
  grafanaUser: string;
}

const MEBIBYTE = 1024 * 1024;

function text(status: number, body: string): TextAction {
  return { kind: 'text', status, body };
}

function growthbookPage(path: string): ProxyAction {
  return { kind: 'proxy', upstream: 'growthbookApp', path, tool: true };
}

function nakamaConsolePage(path: string): ProxyAction {
  return { kind: 'proxy', upstream: 'nakamaConsole', path, tool: true, inject: true };
}

/** Removes a prefix such as /api/nakama, keeping the slash that follows it. */
function strip(path: string, prefix: string): string {
  return path.slice(prefix.length - 1);
}

export function route(request: RouteRequest, settings: RouteSettings): Action {
  const { path } = request;

  // ---- Exact addresses ----
  if (path === '/healthz') {
    return text(200, 'ok\n');
  }
  if (path === '/versionz') {
    return text(200, `${settings.version}\n`);
  }
  // "Am I still signed in?", asked by GrowthBook's pages whenever they load.
  // The sandbox's own API answers (apps/workspace-api/src/sign-in.ts).
  if (path === '/growthbook-api/auth/refresh') {
    return { kind: 'proxy', upstream: 'workspaceApi', path: '/workspace-api/sign-in/growthbook' };
  }
  // GrowthBook tells its pages where it is from the address it was started
  // with. A sandbox's address is often not known until it exists, so the
  // answer is corrected here to the address the browser is really using.
  if (path === '/api/init' || path === '/growthbook/api/init') {
    return { ...growthbookPage('/api/init'), publicAddress: true };
  }
  if (path === '/') {
    // "/" is the workspace page. The Nakama Console also sends itself to "/"
    // after loading, from inside the workspace page's frame. A request for "/"
    // that comes from a frame on this same address is therefore for the tool
    // that has the root paths right now.
    if (request.fetchDest === 'iframe' && request.fetchSite === 'same-origin') {
      return request.tool === 'nakama' ? nakamaConsolePage('/') : growthbookPage('/');
    }
    return {
      kind: 'file',
      root: 'site',
      candidates: ['/index.html'],
      // The same address answers differently as a page and as a frame, so the
      // browser must not reuse one answer for the other.
      headers: { 'cache-control': 'no-store', vary: 'Sec-Fetch-Dest, Sec-Fetch-Site, Cookie' },
    };
  }

  // ---- Addresses by how they start ----
  if (path.startsWith('/workspace-api/')) {
    return { kind: 'proxy', upstream: 'workspaceApi', path };
  }
  // Two small files added to the Nakama Console's page.
  if (path.startsWith('/tool-hooks/')) {
    return {
      kind: 'file',
      root: 'hooks',
      candidates: [strip(path, '/tool-hooks/')],
      headers: { 'cache-control': 'no-cache' },
    };
  }
  // Nakama: the game's API. Sign-in needs the server key, which is added here
  // and never leaves the server.
  if (path.startsWith('/api/nakama/v2/account/authenticate/')) {
    return {
      kind: 'proxy',
      upstream: 'nakamaApi',
      path: strip(path, '/api/nakama/'),
      ...(settings.nakamaAuthorization
        ? { setHeaders: { authorization: settings.nakamaAuthorization } }
        : {}),
    };
  }
  if (path.startsWith('/api/nakama/')) {
    return {
      kind: 'proxy',
      upstream: 'nakamaApi',
      path: strip(path, '/api/nakama/'),
      timeoutMs: 3_600_000,
    };
  }
  // The event collector, where the game sends its gameplay events. The game
  // server's key for its own events reaches the collector only from inside the
  // sandbox, never through here.
  if (path.startsWith('/events-api/')) {
    return {
      kind: 'proxy',
      upstream: 'collector',
      path: strip(path, '/events-api/'),
      setHeaders: { 'x-server-key': null },
      maxBody: 256 * 1024,
    };
  }
  if (path.startsWith('/nakama-console/')) {
    return nakamaConsolePage(strip(path, '/nakama-console/'));
  }
  if (path.startsWith('/static/') || path.startsWith('/v2/console/')) {
    return { kind: 'proxy', upstream: 'nakamaConsole', path, tool: true };
  }
  if (path.startsWith('/growthbook/')) {
    return growthbookPage(strip(path, '/growthbook/'));
  }
  // GrowthBook's API, which the game also reads its flags from. GrowthBook
  // scopes its sign-in cookie to /auth, which is under /growthbook-api/ here.
  // Without the rewrite the browser never sends it back.
  if (path.startsWith('/growthbook-api/')) {
    return {
      kind: 'proxy',
      upstream: 'growthbookApi',
      path: strip(path, '/growthbook-api/'),
      cookiePath: ['/auth', '/growthbook-api/auth'],
    };
  }
  // Grafana runs under its own path. The header says who is signed in; it is
  // always set here, to the administrator or to nothing, so a value sent by a
  // browser never reaches Grafana.
  if (path.startsWith('/grafana/')) {
    return {
      kind: 'proxy',
      upstream: 'grafana',
      path,
      setHeaders: { 'x-webauth-user': settings.grafanaUser === '' ? null : settings.grafanaUser },
    };
  }
  // The built game, or a development server when one is named.
  if (path.startsWith('/game/')) {
    if (settings.gameIsUpstream) {
      return { kind: 'proxy', upstream: 'game', path };
    }
    return {
      kind: 'file',
      root: 'site',
      candidates: [path, ...(path.endsWith('/') ? [`${path}index.html`] : []), '/game/index.html'],
    };
  }
  // GrowthBook's pages load these from the root; it has no base-path setting.
  if (/^\/(?:_next|api|logo)\//.test(path)) {
    return growthbookPage(path);
  }

  // Files of the selected version first; anything else belongs to the admin
  // tool that has the root paths right now.
  return {
    kind: 'file',
    root: 'site',
    candidates: [path],
    otherwise: request.tool === 'nakama' ? nakamaConsolePage(path) : growthbookPage(path),
  };
}

/** The largest request body accepted where a route does not set its own. */
export const DEFAULT_MAX_BODY = 8 * MEBIBYTE;
