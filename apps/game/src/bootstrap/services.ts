import { createCollectorAnalytics } from '@arena-quest/adapters-collector';
import { createGrowthbookFlags } from '@arena-quest/adapters-growthbook';
import { createNakamaServices } from '@arena-quest/adapters-nakama';
import {
  createDisabledAnalytics,
  createDisabledBackend,
  createDisabledEconomy,
  createDisabledEvents,
  createDisabledFlags,
  type FlagsPort,
  type LiveOpsServices,
} from '@arena-quest/contracts';

/**
 * The one place the game learns which live services exist and picks an
 * implementation for each port. Nothing else in the game names a vendor.
 */
export interface Capabilities {
  nakama: boolean;
  /** GrowthBook's public client key, when GrowthBook is running and set up. */
  growthbookClientKey: string | undefined;
  /** True when the event collector is running. */
  events: boolean;
}

const NOTHING: Capabilities = { nakama: false, growthbookClientKey: undefined, events: false };

/** Reads /workspace-api/capabilities defensively: it comes over the network. */
export function parseCapabilities(raw: unknown): Capabilities {
  if (!raw || typeof raw !== 'object') {
    return NOTHING;
  }
  const body = raw as { services?: unknown; growthbook?: unknown };
  const services = Array.isArray(body.services) ? body.services : [];
  const running = (id: string): boolean =>
    services.some(
      (service: unknown) =>
        service !== null &&
        typeof service === 'object' &&
        (service as { id?: unknown }).id === id &&
        (service as { available?: unknown }).available === true,
    );
  const key =
    body.growthbook && typeof body.growthbook === 'object'
      ? (body.growthbook as { clientKey?: unknown }).clientKey
      : undefined;
  return {
    nakama: running('nakama'),
    growthbookClientKey:
      running('growthbook') && typeof key === 'string' && /^[A-Za-z0-9_-]{4,80}$/.test(key)
        ? key
        : undefined,
    events: running('events'),
  };
}

/** Asks the sandbox what is running. No answer means nothing is. */
export async function discover(send: typeof fetch = fetch.bind(globalThis)): Promise<Capabilities> {
  try {
    const response = await send('/workspace-api/capabilities', {
      cache: 'no-store',
      signal: AbortSignal.timeout(1500),
    });
    return response.ok ? parseCapabilities(await response.json()) : NOTHING;
  } catch {
    return NOTHING;
  }
}

function growthbookFlags(clientKey: string): FlagsPort {
  return createGrowthbookFlags({ apiHost: '/growthbook-api', clientKey, timeoutMs: 2500 });
}

/**
 * Flags for a sandbox whose flag service was not there when the game loaded.
 * It may only be slow to start, so every load asks the sandbox again, and from
 * the load that finds it the game has real flags. Until then this is exactly
 * the disabled implementation.
 */
export function createLateFlags(findClientKey: () => Promise<string | undefined>): FlagsPort {
  let current = createDisabledFlags();
  let found = false;
  return {
    async load(playerId: string): Promise<void> {
      if (!found) {
        const key = await findClientKey();
        if (key) {
          current = growthbookFlags(key);
          found = true;
        }
      }
      await current.load(playerId);
    },
    boolean: (key, fallback) => current.boolean(key, fallback),
    number: (key, fallback) => current.number(key, fallback),
    json: (key, fallback) => current.json(key, fallback),
    exposures: () => current.exposures(),
    state: () => current.state(),
  };
}

export function buildServices(
  capabilities: Capabilities,
  look: () => Promise<Capabilities> = discover,
): LiveOpsServices {
  // Accounts, coins, and live events all come from the one game server.
  const server = capabilities.nakama
    ? createNakamaServices({ baseUrl: '/api/nakama', timeoutMs: 2500, retries: 1 })
    : {
        backend: createDisabledBackend(),
        economy: createDisabledEconomy(),
        events: createDisabledEvents(),
      };
  return {
    ...server,
    flags: capabilities.growthbookClientKey
      ? growthbookFlags(capabilities.growthbookClientKey)
      : createLateFlags(async () => (await look()).growthbookClientKey),
    analytics: capabilities.events
      ? createCollectorAnalytics({ url: '/events-api/events', timeoutMs: 2500 })
      : createDisabledAnalytics(),
  };
}

export async function createServices(): Promise<LiveOpsServices> {
  return buildServices(await discover());
}
