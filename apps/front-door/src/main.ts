import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createFrontDoor, type Address, type FrontDoorSettings } from './server.js';
import type { Upstream } from './routes.js';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Where a service is. In Docker Compose each service has its own name; where
 * everything shares one host (SINGLE_HOST=127.0.0.1) they differ only by port.
 * A <NAME>_HOST variable overrides either for one service.
 */
function at(env: Env, variable: string, name: string, port: number): Address {
  return { host: env[variable] || env.SINGLE_HOST || name, port };
}

/** Reads the settings from the environment, or says which one is wrong. */
export function readSettings(env: Env): FrontDoorSettings {
  const version = env.GAME_VERSION || 'final';
  if (!/^[a-z0-9-]+$/.test(version)) {
    throw new Error(`GAME_VERSION='${version}' is not a valid version name`);
  }
  // SITE_ROOT holds one folder per version of the game.
  const versions = resolve(env.SITE_ROOT || 'site');
  const siteRoot = join(versions, version);
  if (!existsSync(siteRoot)) {
    const known = existsSync(versions) ? readdirSync(versions).join(' ') : '(none)';
    throw new Error(`GAME_VERSION='${version}' is unknown. Choose one of: ${known}`);
  }

  // Who may show the admin tools in a frame. 'self' means only pages from this
  // same address. A hosted sandbox that itself sits inside another site's
  // frame must add that site, for example: FRAME_ANCESTORS="'self' https://example.com"
  const ancestors = env.FRAME_ANCESTORS || "'self'";
  if (/["\\;]/.test(ancestors)) {
    throw new Error('FRAME_ANCESTORS contains characters that are not allowed');
  }

  // Automatic sign-in to Grafana. Grafana trusts a header (and only when
  // AUTO_SIGN_IN is on) to say who is signed in.
  const grafanaUser = env.AUTO_SIGN_IN === 'false' ? '' : (env.GRAFANA_ADMIN_USER ?? '');
  if (/[^A-Za-z0-9._@-]/.test(grafanaUser)) {
    throw new Error('GRAFANA_ADMIN_USER contains characters that are not allowed');
  }

  const upstreams: Partial<Record<Upstream, Address>> = {
    workspaceApi: at(env, 'WORKSPACE_API_HOST', 'workspace-api', 8080),
    nakamaApi: at(env, 'NAKAMA_HOST', 'nakama', 7350),
    nakamaConsole: at(env, 'NAKAMA_HOST', 'nakama', 7351),
    collector: at(env, 'EVENT_COLLECTOR_HOST', 'event-collector', 8090),
    growthbookApp: at(env, 'GROWTHBOOK_HOST', 'growthbook', 3200),
    growthbookApi: at(env, 'GROWTHBOOK_HOST', 'growthbook', 3210),
    grafana: at(env, 'GRAFANA_HOST', 'grafana', 3001),
  };
  // The game being edited: when GAME_UPSTREAM names a development server (for
  // example http://127.0.0.1:5173), requests for /game/ go there instead.
  const game = env.GAME_UPSTREAM ?? '';
  if (game !== '') {
    const found = /^http:\/\/([A-Za-z0-9.-]+):([0-9]{1,5})\/?$/.exec(game);
    if (!found?.[1] || !found[2]) {
      throw new Error('GAME_UPSTREAM must look like http://host:port');
    }
    upstreams.game = { host: found[1], port: Number(found[2]) };
  }

  return {
    version,
    gameIsUpstream: game !== '',
    // The Nakama server key. Nakama expects it on sign-in requests; it is
    // added here, so it is never sent to or stored in the browser.
    nakamaAuthorization: env.NAKAMA_SERVER_KEY
      ? `Basic ${Buffer.from(`${env.NAKAMA_SERVER_KEY}:`).toString('base64')}`
      : undefined,
    grafanaUser,
    siteRoot,
    hooksRoot: resolve(env.HOOKS_ROOT || 'tool-hooks'),
    upstreams,
    toolPolicy: `frame-ancestors ${ancestors}; default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:`,
    // With the observability services running, requests are also sent to the
    // log shipper as JSON.
    logShipper:
      env.OBSERVABILITY === 'true' ? at(env, 'LOG_SHIPPER_HOST', 'log-shipper', 5140) : undefined,
    log: (line) => {
      process.stdout.write(`${line}\n`);
    },
  };
}

function main(): void {
  let settings: FrontDoorSettings;
  try {
    settings = readSettings(process.env);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
  const port = Number(process.env.INGRESS_PORT || 3000);
  createFrontDoor(settings).listen(port, '0.0.0.0', () => {
    process.stdout.write(
      `front door listening on ${String(port)}, serving game version: ${settings.version}\n`,
    );
  });
}

// Only when run as a program, not when a test imports readSettings.
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/^.*[\\/]/, ''))) {
  main();
}
