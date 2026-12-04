import { describe, expect, it } from 'vitest';
import { route, type RouteSettings } from './routes.js';

const settings: RouteSettings = {
  version: 'final',
  gameIsUpstream: false,
  nakamaAuthorization: 'Basic a2V5Og==',
  grafanaUser: 'admin',
};

describe('the front door routes', () => {
  it('answers its own health and version addresses', () => {
    expect(route({ path: '/healthz' }, settings)).toEqual({
      kind: 'text',
      status: 200,
      body: 'ok\n',
    });
    expect(route({ path: '/versionz' }, settings)).toMatchObject({ body: 'final\n' });
  });

  it('serves the workspace page at /, never cached', () => {
    expect(route({ path: '/' }, settings)).toMatchObject({
      kind: 'file',
      candidates: ['/index.html'],
      headers: { 'cache-control': 'no-store' },
    });
  });

  it('gives / to the admin tool that has the root paths when a frame asks', () => {
    const frame = { path: '/', fetchDest: 'iframe', fetchSite: 'same-origin' };
    expect(route({ ...frame, tool: 'nakama' }, settings)).toMatchObject({
      upstream: 'nakamaConsole',
      inject: true,
    });
    expect(route(frame, settings)).toMatchObject({ upstream: 'growthbookApp', tool: true });
    // A frame on another site does not get a tool.
    expect(route({ ...frame, fetchSite: 'cross-site', tool: 'nakama' }, settings)).toMatchObject({
      kind: 'file',
    });
  });

  it('removes the prefix for services that do not know about it', () => {
    expect(route({ path: '/api/nakama/v2/rpc/x' }, settings)).toMatchObject({
      upstream: 'nakamaApi',
      path: '/v2/rpc/x',
    });
    expect(route({ path: '/events-api/events' }, settings)).toMatchObject({
      upstream: 'collector',
      path: '/events',
    });
    expect(route({ path: '/growthbook/features' }, settings)).toMatchObject({
      upstream: 'growthbookApp',
      path: '/features',
    });
    expect(route({ path: '/nakama-console/' }, settings)).toMatchObject({
      upstream: 'nakamaConsole',
      path: '/',
    });
  });

  it('keeps the prefix for Grafana and the workspace API', () => {
    expect(route({ path: '/grafana/api/health' }, settings)).toMatchObject({
      upstream: 'grafana',
      path: '/grafana/api/health',
    });
    expect(route({ path: '/workspace-api/health' }, settings)).toMatchObject({
      upstream: 'workspaceApi',
      path: '/workspace-api/health',
    });
  });

  it('adds the server key to Nakama sign-in, and only there', () => {
    expect(route({ path: '/api/nakama/v2/account/authenticate/device' }, settings)).toMatchObject({
      setHeaders: { authorization: 'Basic a2V5Og==' },
    });
    expect(route({ path: '/api/nakama/v2/account' }, settings)).not.toHaveProperty('setHeaders');
  });

  it("never passes a browser's server key on to the collector", () => {
    expect(route({ path: '/events-api/events' }, settings)).toMatchObject({
      setHeaders: { 'x-server-key': null },
      maxBody: 256 * 1024,
    });
  });

  it('always decides who Grafana is told is signed in', () => {
    expect(route({ path: '/grafana/' }, settings)).toMatchObject({
      setHeaders: { 'x-webauth-user': 'admin' },
    });
    expect(route({ path: '/grafana/' }, { ...settings, grafanaUser: '' })).toMatchObject({
      setHeaders: { 'x-webauth-user': null },
    });
  });

  it("lets the sandbox's API answer GrowthBook's sign-in check", () => {
    expect(route({ path: '/growthbook-api/auth/refresh' }, settings)).toMatchObject({
      upstream: 'workspaceApi',
      path: '/workspace-api/sign-in/growthbook',
    });
    expect(route({ path: '/growthbook-api/auth/login' }, settings)).toMatchObject({
      upstream: 'growthbookApi',
      path: '/auth/login',
      cookiePath: ['/auth', '/growthbook-api/auth'],
    });
  });

  it("sends GrowthBook's root paths to GrowthBook, but not the game's Nakama API", () => {
    expect(route({ path: '/_next/static/x.js' }, settings)).toMatchObject({
      upstream: 'growthbookApp',
      path: '/_next/static/x.js',
    });
    expect(route({ path: '/api/features' }, settings)).toMatchObject({ upstream: 'growthbookApp' });
    expect(route({ path: '/api/nakama/healthcheck' }, settings)).toMatchObject({
      upstream: 'nakamaApi',
    });
  });

  it("corrects GrowthBook's own idea of its address, under either path", () => {
    for (const path of ['/api/init', '/growthbook/api/init']) {
      expect(route({ path }, settings)).toMatchObject({
        upstream: 'growthbookApp',
        path: '/api/init',
        publicAddress: true,
      });
    }
    expect(route({ path: '/api/initial' }, settings)).not.toHaveProperty('publicAddress');
  });

  it('serves the game from files, or from a development server when one is named', () => {
    expect(route({ path: '/game/' }, settings)).toMatchObject({
      kind: 'file',
      candidates: ['/game/', '/game/index.html', '/game/index.html'],
    });
    expect(route({ path: '/game/src/main.ts' }, { ...settings, gameIsUpstream: true })).toEqual({
      kind: 'proxy',
      upstream: 'game',
      path: '/game/src/main.ts',
    });
  });

  it('tries a file first for anything else, then the tool that has the root paths', () => {
    expect(route({ path: '/assets/app.js' }, settings)).toMatchObject({
      kind: 'file',
      candidates: ['/assets/app.js'],
      otherwise: { upstream: 'growthbookApp', path: '/assets/app.js' },
    });
    expect(route({ path: '/login', tool: 'nakama' }, settings)).toMatchObject({
      otherwise: { upstream: 'nakamaConsole', inject: true },
    });
  });
});
