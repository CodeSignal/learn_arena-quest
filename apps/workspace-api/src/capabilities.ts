import { Resolver } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * The optional services a sandbox may be running. Each is probed over the
 * internal network; one that is not running simply does not resolve.
 */
export interface ServiceDefinition {
  id: string;
  name: string;
  /** Internal URL that answers 2xx when the service is up. */
  probeUrl: string;
  /** Present when the service has an admin screen to show beside the game. */
  tool?: {
    label: string;
    path: string;
    /**
     * True when the screen needs the root paths nobody else claims. Only one
     * such tool can be shown at a time; see infrastructure/nginx/nginx.conf.
     */
    ownsRoot: boolean;
  };
}

/**
 * Where a service is. In Docker Compose each service has its own name; where
 * everything shares one host (SINGLE_HOST=127.0.0.1) they differ only by port.
 * A <NAME>_HOST variable overrides either for one service.
 */
export function serviceHost(
  env: Readonly<Record<string, string | undefined>>,
  variable: string,
  name: string,
): string {
  return env[variable] || env.SINGLE_HOST || name;
}

export function serviceDefinitions(
  env: Readonly<Record<string, string | undefined>> = process.env,
): ServiceDefinition[] {
  return [
    {
      id: 'nakama',
      name: 'Nakama',
      probeUrl: `http://${serviceHost(env, 'NAKAMA_HOST', 'nakama')}:7350/healthcheck`,
      tool: { label: 'Nakama Console', path: '/nakama-console/', ownsRoot: true },
    },
    {
      id: 'growthbook',
      name: 'GrowthBook',
      probeUrl: `http://${serviceHost(env, 'GROWTHBOOK_HOST', 'growthbook')}:3210/auth/hasorgs`,
      tool: { label: 'GrowthBook', path: '/growthbook/', ownsRoot: true },
    },
    {
      id: 'grafana',
      name: 'Grafana',
      probeUrl: `http://${serviceHost(env, 'GRAFANA_HOST', 'grafana')}:3001/api/health`,
      tool: { label: 'Grafana', path: '/grafana/', ownsRoot: false },
    },
    // Stores the game's gameplay events. It has no screen of its own.
    {
      id: 'events',
      name: 'Event collector',
      probeUrl: `http://${serviceHost(env, 'EVENT_COLLECTOR_HOST', 'event-collector')}:8090/health`,
    },
  ];
}

/** The services as Docker Compose names them. */
export const SERVICES: readonly ServiceDefinition[] = serviceDefinitions({});

export interface ServiceStatus {
  id: string;
  name: string;
  available: boolean;
  tool?: ServiceDefinition['tool'];
}

export interface Capabilities {
  services: ServiceStatus[];
  /** Public settings the game needs to read flags. Null until GrowthBook is set up. */
  growthbook: { clientKey: string } | null;
  /** False when the workspace page is to show the admin tools without the game. */
  showGame: boolean;
}

/** SHOW_GAME=false leaves the game out of the workspace page; anything else shows it. */
export function readShowGame(env: Readonly<Record<string, string | undefined>>): boolean {
  return env.SHOW_GAME !== 'false';
}

export type Probe = (url: string) => Promise<boolean>;

const PROBE_TIMEOUT_MS = 800;

const LOOKUP_TIMEOUT_MS = 400;

/**
 * The address a service's name stands for, or null when nothing has that name.
 *
 * Asked of the name server directly, with a short limit. The system's own
 * lookup runs on a small pool of threads and, on some hosts, takes seconds to
 * give up on a name that does not exist. Lookups for the services a profile
 * leaves out would then hold up the ones for services that are running, and
 * those would be reported as missing.
 */
export async function addressOf(host: string): Promise<string | null> {
  if (isIP(host) !== 0 || host === 'localhost') {
    return host;
  }
  const resolver = new Resolver({ timeout: LOOKUP_TIMEOUT_MS, tries: 1 });
  let limit: NodeJS.Timeout | undefined;
  try {
    const [first] = await Promise.race([
      resolver.resolve4(host),
      new Promise<never>((_, reject) => {
        limit = setTimeout(() => {
          reject(new Error('lookup took too long'));
        }, LOOKUP_TIMEOUT_MS);
      }),
    ]);
    return first ?? null;
  } catch {
    resolver.cancel();
    return null;
  } finally {
    clearTimeout(limit);
  }
}

export const httpProbe: Probe = async (url) => {
  try {
    const target = new URL(url);
    const address = await addressOf(target.hostname);
    if (address === null) {
      return false;
    }
    target.hostname = address;
    const response = await fetch(target, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    return response.ok;
  } catch {
    return false;
  }
};

/** Looks up the game's public client key. Null until GrowthBook has been set up. */
export type ReadClientKey = () => Promise<string | null>;

export async function readCapabilities(
  probe: Probe = httpProbe,
  clientKey: ReadClientKey = () => Promise.resolve(null),
  definitions: readonly ServiceDefinition[] = SERVICES,
  showGame = true,
): Promise<Capabilities> {
  const services = await Promise.all(
    definitions.map(async (service): Promise<ServiceStatus> => {
      const available = await probe(service.probeUrl);
      return {
        id: service.id,
        name: service.name,
        available,
        ...(service.tool ? { tool: service.tool } : {}),
      };
    }),
  );
  const growthbookUp = services.some((service) => service.id === 'growthbook' && service.available);
  // The client key is public by design: it only lets a client read flag values.
  const key = growthbookUp ? await clientKey() : null;
  return {
    services,
    growthbook: key && /^[A-Za-z0-9_-]{4,80}$/.test(key) ? { clientKey: key } : null,
    showGame,
  };
}
