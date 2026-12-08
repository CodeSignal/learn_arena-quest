/**
 * Controls for whoever runs the sandbox: the game server's clock, its live
 * events, and the faults that can be switched on. `make clock`, `make event`,
 * and `make fault` run these through cli.ts, inside the sandbox's network.
 * Nothing here is reachable from a browser.
 */
import { serviceHost } from './capabilities.js';

export type Send = (url: string, init: RequestInit) => Promise<Response>;

export interface LabSettings {
  /** Nakama's API, on the sandbox's own network. */
  nakama: string;
  /** Lets a server call Nakama's RPCs without a player session. */
  nakamaHttpKey: string;
  /** The event collector's admin listener, on the sandbox's own network. */
  collector: string;
  /** This API's own admin listener, on the sandbox's own network. */
  page: string;
}

export function readLabSettings(env: Readonly<Record<string, string | undefined>>): LabSettings {
  return {
    nakama: `http://${serviceHost(env, 'NAKAMA_HOST', 'nakama')}:7350`,
    nakamaHttpKey: env.NAKAMA_RUNTIME_HTTP_KEY ?? '',
    collector: `http://${serviceHost(env, 'EVENT_COLLECTOR_HOST', 'event-collector')}:9101`,
    page: `http://${serviceHost(env, 'WORKSPACE_API_HOST', 'workspace-api')}:9102`,
  };
}

const UNITS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };

/** "90s", "15m", "6h", "1d", "2w", or a bare number of seconds. Undefined when it is none of those. */
export function parseDuration(text: string): number | undefined {
  const match = /^(\d+(?:\.\d+)?)([smhdw]?)$/.exec(text.trim());
  if (!match) {
    return undefined;
  }
  const seconds = Math.round(Number(match[1]) * (UNITS[match[2] ?? ''] ?? 1));
  return seconds > 0 ? seconds : undefined;
}

/** "name=value" pairs, as given to `make fault SET="..."`. Undefined when one is malformed. */
export function parseAssignments(words: readonly string[]): Record<string, number> | undefined {
  const result: Record<string, number> = {};
  for (const word of words) {
    const match = /^([a-z_]+)=(\d+(?:\.\d+)?)$/.exec(word);
    if (!match?.[1]) {
      return undefined;
    }
    result[match[1]] = Number(match[2]);
  }
  return result;
}

export interface Answer {
  /** False when the service did not answer at all. */
  reached: boolean;
  body: Record<string, unknown>;
}

async function post(send: Send, url: string, body: unknown): Promise<Answer> {
  try {
    const response = await send(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    const parsed: unknown = await response.json().catch(() => null);
    return {
      reached: true,
      body:
        parsed && typeof parsed === 'object'
          ? (parsed as Record<string, unknown>)
          : { ok: false, reason: `http ${String(response.status)}` },
    };
  } catch {
    return { reached: false, body: {} };
  }
}

/** Calls one of the game server's admin RPCs. */
export function gameServer(
  settings: LabSettings,
  rpc: string,
  body: unknown,
  send: Send = fetch,
): Promise<Answer> {
  const key = encodeURIComponent(settings.nakamaHttpKey);
  return post(send, `${settings.nakama}/v2/rpc/${rpc}?unwrap&http_key=${key}`, body);
}

/** Reads or changes the event collector's fault switches. */
export function collectorFaults(
  settings: LabSettings,
  body: unknown,
  send: Send = fetch,
): Promise<Answer> {
  return post(send, `${settings.collector}/faults`, body);
}

/** Reads or changes whether the workspace page shows the game. */
export function pageSwitch(
  settings: LabSettings,
  body: unknown,
  send: Send = fetch,
): Promise<Answer> {
  return post(send, `${settings.page}/page`, body);
}

/** Removes the played events from the analytics database. The simulated players stay. */
export function collectorReset(settings: LabSettings, send: Send = fetch): Promise<Answer> {
  return post(send, `${settings.collector}/reset`, {});
}

/**
 * The fault names are prefixed by the service they belong to: `game_` for the
 * game server, `collector_` for the event collector.
 */
export function splitFaults(faults: Record<string, number>): {
  game: Record<string, number>;
  collector: Record<string, number>;
  unknown: string[];
} {
  const game: Record<string, number> = {};
  const collector: Record<string, number> = {};
  const unknown: string[] = [];
  for (const [name, value] of Object.entries(faults)) {
    if (name.startsWith('game_')) {
      game[name.slice(5)] = value;
    } else if (name.startsWith('collector_')) {
      collector[name.slice(10)] = value;
    } else {
      unknown.push(name);
    }
  }
  return { game, collector, unknown };
}
