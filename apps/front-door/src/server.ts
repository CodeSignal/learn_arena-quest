import { randomBytes } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type Server,
  type ServerResponse,
} from 'node:http';
import { connect } from 'node:net';
import { extname, join, normalize, sep } from 'node:path';
import type { Duplex } from 'node:stream';
import {
  DEFAULT_MAX_BODY,
  route,
  type Action,
  type FileAction,
  type ProxyAction,
  type RouteSettings,
  type Upstream,
} from './routes.js';

export interface Address {
  host: string;
  port: number;
}

export interface FrontDoorSettings extends RouteSettings {
  /** The folder of the version being served. */
  siteRoot: string;
  /** The folder with the files added to the Nakama Console's page. */
  hooksRoot: string;
  /** Where each service is. One that is not listed answers "not found". */
  upstreams: Readonly<Partial<Record<Upstream, Address>>>;
  /** The Content-Security-Policy given to the admin tools' pages. */
  toolPolicy: string;
  /** Where request logs are also sent as JSON, when the log shipper runs. */
  logShipper?: Address | undefined;
  /** Receives one line per request. */
  log?: ((line: string) => void) | undefined;
}

const INJECTED =
  '<link rel="stylesheet" href="/tool-hooks/nakama-console.css">' +
  '<script src="/tool-hooks/nakama-console.js"></script></head>';

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.map': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.wasm': 'application/wasm',
};

const NOT_FOUND = '<html><body><h1>404 Not Found</h1></body></html>\n';

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Reads one cookie from a Cookie header. */
export function cookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const equals = part.indexOf('=');
    if (equals !== -1 && part.slice(0, equals).trim() === name) {
      return part.slice(equals + 1).trim();
    }
  }
  return undefined;
}

/** Rewrites the Path of a cookie a service set, when it starts with `from`. */
export function rewriteCookiePath(value: string, from: string, to: string): string {
  return value.replace(/(;\s*path=)([^;]*)/i, (whole, label: string, path: string) =>
    path.startsWith(from) ? `${label}${to}${path.slice(from.length)}` : whole,
  );
}

/**
 * The address the browser is using for the sandbox: scheme and host, no path.
 * A page's own requests say which page sent them, and that is the surest
 * source; a proxy in front may not say whether it was reached over HTTPS.
 */
export function publicOrigin(headers: IncomingHttpHeaders): string {
  const host = headers.host ?? 'localhost';
  for (const sender of [one(headers.origin), one(headers.referer)]) {
    const found = /^(https?):\/\/([^/]+)/.exec(sender ?? '');
    if (found?.[2] === host) {
      return `${found[1] ?? 'http'}://${host}`;
    }
  }
  return `${one(headers['x-forwarded-proto']) === 'https' ? 'https' : 'http'}://${host}`;
}

/** GrowthBook's "where am I?" answer, with the sandbox's real address in it. */
export function withPublicAddress(body: string, origin: string): string {
  try {
    const answer = JSON.parse(body) as Record<string, unknown>;
    answer.appOrigin = `${origin}/growthbook`;
    answer.apiHost = `${origin}/growthbook-api`;
    return JSON.stringify(answer);
  } catch {
    return body;
  }
}

function sendText(res: ServerResponse, status: number, body: string, type = 'text/plain'): void {
  res.writeHead(status, { 'content-type': type, 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

function notFound(res: ServerResponse): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  sendText(res, 404, NOT_FOUND, 'text/html');
}

/** The file a request path names under a root, or null when it points outside it. */
function fileUnder(root: string, path: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) {
    return null;
  }
  const file = normalize(join(root, decoded));
  return file.startsWith(root.endsWith(sep) ? root : root + sep) ? file : null;
}

async function sendFile(
  req: IncomingMessage,
  res: ServerResponse,
  root: string,
  action: FileAction,
): Promise<boolean> {
  for (const candidate of action.candidates) {
    const file = fileUnder(root, candidate);
    const info = file ? await stat(file).catch(() => null) : null;
    if (!file || !info?.isFile()) {
      continue;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendText(res, 405, 'method not allowed\n');
      return true;
    }
    const etag = `"${info.mtimeMs.toString(16)}-${info.size.toString(16)}"`;
    const headers: OutgoingHttpHeaders = {
      'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'last-modified': info.mtime.toUTCString(),
      etag,
      ...action.headers,
    };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      res.end();
      return true;
    }
    res.writeHead(200, { ...headers, 'content-length': info.size });
    if (req.method === 'HEAD') {
      res.end();
      return true;
    }
    createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res);
    return true;
  }
  return false;
}

/** The headers of the request as it is passed on to a service. */
function forwardedHeaders(
  req: IncomingMessage,
  action: ProxyAction,
  requestId: string,
): IncomingHttpHeaders {
  const headers: IncomingHttpHeaders = { ...req.headers };
  // These describe one connection, not the request.
  delete headers.connection;
  delete headers['keep-alive'];
  delete headers['proxy-connection'];
  delete headers['transfer-encoding'];
  headers.host = req.headers.host ?? 'localhost';
  // Whether the browser is on HTTPS, which the services need for their
  // cookies. Said by the proxy in front, or else read from the page's address.
  headers['x-forwarded-proto'] =
    one(req.headers['x-forwarded-proto']) ??
    (publicOrigin(req.headers).startsWith('https:') ? 'https' : 'http');
  headers['x-forwarded-for'] = req.socket.remoteAddress ?? '';
  // One id per request, so a service's log line can be matched to this one's.
  headers['x-request-id'] = requestId;
  if (action.inject || action.publicAddress) {
    // The answer has to arrive uncompressed to be changed.
    delete headers['accept-encoding'];
  }
  for (const [name, value] of Object.entries(action.setHeaders ?? {})) {
    if (value === null) {
      delete headers[name];
    } else {
      headers[name] = value;
    }
  }
  return headers;
}

function answerHeaders(
  upstream: IncomingMessage,
  action: ProxyAction,
  settings: FrontDoorSettings,
): IncomingHttpHeaders {
  const headers: IncomingHttpHeaders = { ...upstream.headers };
  delete headers.connection;
  delete headers['keep-alive'];
  delete headers['transfer-encoding'];
  if (action.tool) {
    // The admin tools forbid being framed at all. That rule is replaced with
    // the sandbox's, which also keeps their pages from loading or calling
    // anything outside this address.
    delete headers['x-frame-options'];
    headers['content-security-policy'] = settings.toolPolicy;
  }
  const cookies = headers['set-cookie'];
  if (action.cookiePath && cookies) {
    const [from, to] = action.cookiePath;
    headers['set-cookie'] = cookies.map((value) => rewriteCookiePath(value, from, to));
  }
  return headers;
}

function passOn(
  req: IncomingMessage,
  res: ServerResponse,
  action: ProxyAction,
  search: string,
  requestId: string,
  settings: FrontDoorSettings,
): void {
  const target = settings.upstreams[action.upstream];
  if (!target) {
    req.resume();
    notFound(res);
    return;
  }
  const limit = action.maxBody ?? DEFAULT_MAX_BODY;
  if (Number(req.headers['content-length'] ?? 0) > limit) {
    req.resume();
    sendText(res, 413, 'request body too large\n');
    return;
  }

  const upstream = httpRequest({
    host: target.host,
    port: target.port,
    method: req.method,
    path: action.path + search,
    headers: forwardedHeaders(req, action, requestId),
    timeout: action.timeoutMs ?? 60_000,
  });
  // An optional service that is not running answers "not found", not "bad gateway".
  upstream.on('error', () => {
    notFound(res);
  });
  upstream.on('timeout', () => {
    upstream.destroy(new Error('timed out'));
  });
  upstream.on('response', (answer) => {
    const headers = answerHeaders(answer, action, settings);
    const status = answer.statusCode ?? 502;
    const type = one(answer.headers['content-type']) ?? '';
    const change =
      action.inject && type.startsWith('text/html')
        ? (body: string): string => body.replace('</head>', INJECTED)
        : action.publicAddress && type.startsWith('application/json')
          ? (body: string): string => withPublicAddress(body, publicOrigin(req.headers))
          : null;
    if (!change) {
      res.writeHead(status, headers);
      answer.on('error', () => res.destroy());
      answer.pipe(res);
      return;
    }
    const chunks: Buffer[] = [];
    answer.on('data', (chunk: Buffer) => chunks.push(chunk));
    answer.on('error', () => res.destroy());
    answer.on('end', () => {
      const page = change(Buffer.concat(chunks).toString('utf8'));
      headers['content-length'] = String(Buffer.byteLength(page));
      res.writeHead(status, headers);
      res.end(page);
    });
  });
  res.on('close', () => {
    upstream.destroy();
  });

  let received = 0;
  req.on('data', (chunk: Buffer) => {
    received += chunk.length;
    if (received > limit) {
      upstream.destroy();
      req.destroy();
    }
  });
  req.pipe(upstream);
}

/** Passes a WebSocket (or any other upgraded connection) straight through. */
function passOnUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  action: ProxyAction,
  search: string,
  settings: FrontDoorSettings,
): void {
  const target = settings.upstreams[action.upstream];
  if (!target) {
    socket.destroy();
    return;
  }
  const headers = forwardedHeaders(req, action, randomBytes(16).toString('hex'));
  headers.connection = 'Upgrade';
  const lines = [`${req.method ?? 'GET'} ${action.path}${search} HTTP/1.1`];
  for (const [name, value] of Object.entries(headers)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined) {
        lines.push(`${name}: ${item}`);
      }
    }
  }
  const upstream = connect(target.port, target.host, () => {
    upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
    upstream.write(head);
    socket.pipe(upstream).pipe(socket);
  });
  upstream.on('error', () => socket.destroy());
  socket.on('error', () => upstream.destroy());
  socket.on('close', () => upstream.destroy());
  upstream.on('close', () => socket.destroy());
}

function decide(req: IncomingMessage, settings: FrontDoorSettings): [Action, string] | null {
  let url: URL;
  try {
    // Also resolves "." and ".." in the path, so a request cannot be matched
    // by one rule and mean another address.
    url = new URL(req.url ?? '/', 'http://front-door');
  } catch {
    return null;
  }
  const action = route(
    {
      path: url.pathname,
      fetchDest: one(req.headers['sec-fetch-dest']),
      fetchSite: one(req.headers['sec-fetch-site']),
      tool: cookie(req.headers.cookie, 'aq_tool'),
    },
    settings,
  );
  return [action, url.search];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A syslog header as NGINX writes it: "<190>Dec  4 13:06:16 ingress: ". */
export function syslogHeader(now: Date): string {
  const two = (value: number): string => String(value).padStart(2, '0');
  const day = String(now.getUTCDate()).padStart(2, ' ');
  const time = `${two(now.getUTCHours())}:${two(now.getUTCMinutes())}:${two(now.getUTCSeconds())}`;
  return `<190>${MONTHS[now.getUTCMonth()] ?? 'Jan'} ${day} ${time} ingress: `;
}

/** The sandbox's front door: one port, every address. */
export function createFrontDoor(settings: FrontDoorSettings): Server {
  const shipper = settings.logShipper ? createSocket('udp4') : null;
  shipper?.on('error', () => undefined);
  shipper?.unref();

  const record = (
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
    started: bigint,
    id: string,
  ): void => {
    // The container's own health check asks every few seconds. It is not logged.
    if (path === '/healthz') {
      return;
    }
    const seconds = Number(process.hrtime.bigint() - started) / 1e9;
    const status = res.statusCode;
    const now = new Date();
    settings.log?.(
      `${req.socket.remoteAddress ?? '-'} [${now.toISOString()}] "${req.method ?? '-'} ${path}" ` +
        `${String(status)} ${seconds.toFixed(3)}s ${id}`,
    );
    if (shipper && settings.logShipper) {
      // A request's path without its query string: a query can carry a key,
      // and keys do not belong in logs.
      const line = JSON.stringify({
        time: now.toISOString(),
        level: status >= 500 ? 'error' : 'info',
        service: 'ingress',
        message: 'request',
        method: req.method ?? '',
        path,
        status,
        status_class: `${String(Math.floor(status / 100))}xx`,
        duration_seconds: Number(seconds.toFixed(3)),
        request_id: id,
      });
      shipper.send(syslogHeader(now) + line, settings.logShipper.port, settings.logShipper.host);
    }
  };

  const server = createServer((req, res) => {
    const started = process.hrtime.bigint();
    const requestId = randomBytes(16).toString('hex');
    const decided = decide(req, settings);
    if (!decided) {
      req.resume();
      sendText(res, 400, 'bad request\n');
      return;
    }
    const [action, search] = decided;
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    res.on('close', () => {
      record(req, res, path, started, requestId);
    });

    if (action.kind === 'text') {
      req.resume();
      sendText(res, action.status, action.body);
      return;
    }
    if (action.kind === 'proxy') {
      passOn(req, res, action, search, requestId, settings);
      return;
    }
    const root = action.root === 'site' ? settings.siteRoot : settings.hooksRoot;
    void sendFile(req, res, root, action).then((sent) => {
      if (sent) {
        req.resume();
      } else if (action.otherwise) {
        passOn(req, res, action.otherwise, search, requestId, settings);
      } else {
        req.resume();
        notFound(res);
      }
    });
  });

  server.on('upgrade', (req, socket, head) => {
    const decided = decide(req, settings);
    if (!decided) {
      socket.destroy();
      return;
    }
    const [action, search] = decided;
    const proxied =
      action.kind === 'proxy' ? action : action.kind === 'file' ? action.otherwise : undefined;
    if (!proxied) {
      socket.destroy();
      return;
    }
    passOnUpgrade(req, socket, head, proxied, search, settings);
  });

  return server;
}
