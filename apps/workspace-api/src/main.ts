import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readCapabilities, readShowGame, serviceDefinitions } from './capabilities.js';
import { route } from './handler.js';
import { readLabSettings } from './lab.js';
import { startScheduler } from './scheduler.js';
import {
  growthbookClientKey,
  growthbookSession,
  nakamaConsoleSession,
  readSignInSettings,
  type Reply,
} from './sign-in.js';

const PORT = Number(process.env.PORT ?? 8080);
const signIn = readSignInSettings(process.env);
const services = serviceDefinitions(process.env);
const clientKey = growthbookClientKey(signIn);
const showGame = readShowGame(process.env);

function pathnameOf(url: string | undefined): string {
  const path = url ?? '/';
  const query = path.indexOf('?');
  return query === -1 ? path : path.slice(0, query);
}

function writeJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function writeReply(res: ServerResponse, reply: Reply): void {
  res.setHeader('cache-control', 'no-store');
  if (reply.cookies.length > 0) {
    res.setHeader('set-cookie', reply.cookies);
  }
  res.writeHead(reply.status, { 'content-type': 'application/json' });
  res.end(reply.body);
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value.join('; ') : value;
}

function handleRequest(req: IncomingMessage, res: ServerResponse): void {
  const method = req.method ?? 'GET';
  const pathname = pathnameOf(req.url);
  // Sign-in calls carry nothing in their body; whatever was sent is discarded.
  req.resume();
  if (method === 'GET' && pathname === '/workspace-api/capabilities') {
    void readCapabilities(undefined, clientKey, services, showGame).then((capabilities) => {
      res.setHeader('cache-control', 'no-store');
      writeJson(res, 200, capabilities);
    });
    return;
  }
  if (method === 'POST' && pathname === '/workspace-api/sign-in/growthbook') {
    void growthbookSession(
      { cookie: header(req, 'cookie'), forwardedProto: header(req, 'x-forwarded-proto') },
      signIn,
    ).then((reply) => {
      writeReply(res, reply);
    });
    return;
  }
  if (method === 'POST' && pathname === '/workspace-api/sign-in/nakama') {
    void nakamaConsoleSession(signIn).then((reply) => {
      writeReply(res, reply);
    });
    return;
  }
  const result = route(method, pathname);
  writeJson(res, result.status, result.body);
}

const server = createServer(handleRequest);
server.listen(PORT, '0.0.0.0', () => {
  process.stdout.write(`workspace-api listening on ${String(PORT)}\n`);
});

// The game server's scheduler: every TICK_SECONDS (15 unless set; 0 for never).
startScheduler(readLabSettings(process.env), Number(process.env.TICK_SECONDS ?? 15), (line) => {
  process.stdout.write(`${line}\n`);
});
