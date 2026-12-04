import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cookie,
  createFrontDoor,
  publicOrigin,
  rewriteCookiePath,
  syslogHeader,
  withPublicAddress,
} from './server.js';

interface Seen {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
}

const seen: Seen[] = [];
const servers: Server[] = [];
let base = '';

function listen(server: Server): Promise<number> {
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve((server.address() as AddressInfo).port);
    });
  });
}

beforeAll(async () => {
  // Stands in for every service: records what reached it and answers by path.
  const service = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      seen.push({
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      if (req.url === '/page') {
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'x-frame-options': 'DENY',
          'content-security-policy': "frame-ancestors 'none'",
        });
        res.end('<html><head><title>t</title></head><body>console</body></html>');
        return;
      }
      if (req.url === '/auth/login') {
        res.writeHead(200, {
          'set-cookie': ['session=1; Path=/auth; HttpOnly', 'other=2; Path=/'],
        });
        res.end('{}');
        return;
      }
      res.writeHead(req.url === '/missing' ? 404 : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ url: req.url }));
    });
  });
  const port = await listen(service);
  const here = { host: '127.0.0.1', port };

  const root = mkdtempSync(join(tmpdir(), 'front-door-'));
  mkdirSync(join(root, 'site', 'game'), { recursive: true });
  mkdirSync(join(root, 'hooks'));
  writeFileSync(join(root, 'site', 'index.html'), '<h1>workspace</h1>');
  writeFileSync(join(root, 'site', 'game', 'index.html'), '<h1>game</h1>');
  writeFileSync(join(root, 'site', 'game', 'app.js'), 'console.log(1)');
  writeFileSync(join(root, 'hooks', 'nakama-console.js'), '// hook');
  writeFileSync(join(root, 'secret.txt'), 'outside the site');

  const door = createFrontDoor({
    version: 'final',
    gameIsUpstream: false,
    nakamaAuthorization: 'Basic a2V5Og==',
    grafanaUser: 'admin',
    siteRoot: join(root, 'site'),
    hooksRoot: join(root, 'hooks'),
    upstreams: {
      workspaceApi: here,
      nakamaApi: here,
      nakamaConsole: here,
      collector: here,
      growthbookApi: here,
      grafana: here,
      // GrowthBook's pages are not running: nothing listens on this port.
      growthbookApp: { host: '127.0.0.1', port: 1 },
    },
    toolPolicy: "frame-ancestors 'self'",
  });
  base = `http://127.0.0.1:${String(await listen(door))}`;
});

afterAll(() => {
  for (const server of servers) {
    server.close();
  }
});

function last(): Seen {
  const request = seen.at(-1);
  if (!request) {
    throw new Error('nothing reached the service');
  }
  return request;
}

describe('the front door', () => {
  it('serves the workspace page, the game, and the hook files', async () => {
    const page = await fetch(`${base}/`);
    expect(await page.text()).toBe('<h1>workspace</h1>');
    expect(page.headers.get('content-type')).toBe('text/html');
    expect(page.headers.get('cache-control')).toBe('no-store');

    const script = await fetch(`${base}/game/app.js`);
    expect(script.headers.get('content-type')).toBe('application/javascript');
    expect(await script.text()).toBe('console.log(1)');
    // An address inside the game that is not a file is the game's own page.
    expect(await (await fetch(`${base}/game/shop`)).text()).toBe('<h1>game</h1>');
    expect(await (await fetch(`${base}/tool-hooks/nakama-console.js`)).text()).toBe('// hook');
  });

  it('answers "not modified" when the browser already has the file', async () => {
    const first = await fetch(`${base}/game/app.js`);
    const again = await fetch(`${base}/game/app.js`, {
      headers: { 'if-none-match': first.headers.get('etag') ?? '' },
    });
    expect(again.status).toBe(304);
  });

  it('does not serve files outside the site', async () => {
    for (const path of ['/..%2fsecret.txt', '/game/..%2f..%2fsecret.txt', '/%2e%2e/secret.txt']) {
      const answer = await fetch(`${base}${path}`);
      // "Not found", or inside /game/ the game's own page; never the file.
      expect(await answer.text()).not.toContain('outside the site');
    }
    expect((await fetch(`${base}/..%2fsecret.txt`)).status).toBe(404);
  });

  it('passes a request on with its query, body, and an id', async () => {
    const answer = await fetch(`${base}/api/nakama/v2/rpc/submit_run?unwrap=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"score":3}',
    });
    expect(await answer.json()).toEqual({ url: '/v2/rpc/submit_run?unwrap=1' });
    expect(last()).toMatchObject({ method: 'POST', body: '{"score":3}' });
    expect(last().headers['x-request-id']).toMatch(/^[0-9a-f]{32}$/);
    expect(last().headers['x-forwarded-proto']).toBe('http');
    expect(last().headers.authorization).toBeUndefined();
  });

  it("passes a service's own errors through unchanged", async () => {
    expect((await fetch(`${base}/api/nakama/missing`)).status).toBe(404);
  });

  it('adds the server key on sign-in and removes one sent to the collector', async () => {
    await fetch(`${base}/api/nakama/v2/account/authenticate/device`, { method: 'POST' });
    expect(last().headers.authorization).toBe('Basic a2V5Og==');
    await fetch(`${base}/events-api/events`, {
      method: 'POST',
      headers: { 'x-server-key': 'guessed' },
      body: '{}',
    });
    expect(last().headers['x-server-key']).toBeUndefined();
  });

  it('refuses a body larger than the collector accepts', async () => {
    const answer = await fetch(`${base}/events-api/events`, {
      method: 'POST',
      body: 'x'.repeat(300 * 1024),
    });
    expect(answer.status).toBe(413);
  });

  it('replaces whatever a browser says about who is signed in to Grafana', async () => {
    await fetch(`${base}/grafana/api/health`, { headers: { 'x-webauth-user': 'someone-else' } });
    expect(last().headers['x-webauth-user']).toBe('admin');
    expect(last().url).toBe('/grafana/api/health');
  });

  it("adds the hook files to the Nakama Console's page and lets it be framed", async () => {
    const answer = await fetch(`${base}/nakama-console/page`);
    const page = await answer.text();
    expect(page).toContain('<script src="/tool-hooks/nakama-console.js"></script></head>');
    expect(answer.headers.get('content-length')).toBe(String(Buffer.byteLength(page)));
    expect(answer.headers.get('x-frame-options')).toBeNull();
    expect(answer.headers.get('content-security-policy')).toBe("frame-ancestors 'self'");
    expect(last().headers['accept-encoding']).toBeUndefined();
  });

  it("moves GrowthBook's sign-in cookie under the address the browser uses", async () => {
    const answer = await fetch(`${base}/growthbook-api/auth/login`, { method: 'POST' });
    expect(answer.headers.getSetCookie()).toEqual([
      'session=1; Path=/growthbook-api/auth; HttpOnly',
      'other=2; Path=/',
    ]);
  });

  it('answers "not found" for a service that is not running', async () => {
    expect((await fetch(`${base}/growthbook/features`)).status).toBe(404);
    // Anything that is not a file belongs to the tool with the root paths.
    expect((await fetch(`${base}/no-such-page`)).status).toBe(404);
  });
});

describe('helpers', () => {
  it('reads one cookie', () => {
    expect(cookie('a=1; aq_tool=nakama; b=2', 'aq_tool')).toBe('nakama');
    expect(cookie(undefined, 'aq_tool')).toBeUndefined();
  });

  it('rewrites only cookie paths that start with the given one', () => {
    expect(rewriteCookiePath('s=1; Path=/auth/x; Secure', '/auth', '/gb/auth')).toBe(
      's=1; Path=/gb/auth/x; Secure',
    );
    expect(rewriteCookiePath('s=1; Path=/', '/auth', '/gb/auth')).toBe('s=1; Path=/');
  });

  it('works out the address the browser is using', () => {
    const host = 'abc.preview.example.com';
    // From the page that sent the request, which knows it is on HTTPS.
    expect(publicOrigin({ host, referer: `https://${host}/growthbook/features` })).toBe(
      `https://${host}`,
    );
    expect(publicOrigin({ host, origin: `https://${host}` })).toBe(`https://${host}`);
    // A page on another site says nothing about this one.
    expect(publicOrigin({ host, referer: 'https://elsewhere.example.com/' })).toBe(
      `http://${host}`,
    );
    expect(publicOrigin({ host, 'x-forwarded-proto': 'https' })).toBe(`https://${host}`);
    expect(publicOrigin({ host: 'localhost:3000' })).toBe('http://localhost:3000');
  });

  it("puts that address into GrowthBook's answer and leaves the rest alone", () => {
    const answer = JSON.parse(
      withPublicAddress(
        '{"appOrigin":"http://x.invalid/growthbook","apiHost":"http://x.invalid/growthbook-api","cloud":false}',
        'https://abc.example.com',
      ),
    ) as Record<string, unknown>;
    expect(answer).toEqual({
      appOrigin: 'https://abc.example.com/growthbook',
      apiHost: 'https://abc.example.com/growthbook-api',
      cloud: false,
    });
    expect(withPublicAddress('not json', 'https://abc.example.com')).toBe('not json');
  });

  it('writes the syslog header the log shipper expects', () => {
    expect(syslogHeader(new Date('2026-12-04T13:06:16Z'))).toBe('<190>Dec  4 13:06:16 ingress: ');
  });
});
