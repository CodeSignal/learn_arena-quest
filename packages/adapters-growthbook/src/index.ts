import type { FlagsPort, ServiceState } from '@arena-quest/contracts';
import { GrowthBook } from '@growthbook/growthbook';

/**
 * Reads flags from a self-hosted GrowthBook and evaluates them with
 * GrowthBook's own SDK, so targeting rules and A/B test assignment behave
 * exactly as its admin screens describe.
 *
 * The flag definitions are fetched here, not by the SDK, so that the request
 * has a timeout, is never served from a cache, and only ever goes to the
 * sandbox's own address.
 */
export interface GrowthbookOptions {
  /** Where the proxy exposes GrowthBook's API, for example "/growthbook-api". */
  apiHost: string;
  /** A client key. It is public: it can only read flag values. */
  clientKey: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

type Definitions = Record<string, unknown>;

export function createGrowthbookFlags(options: GrowthbookOptions): FlagsPort {
  const send = options.fetch ?? fetch.bind(globalThis);
  const timeoutMs = options.timeoutMs ?? 3000;
  const url = `${options.apiHost.replace(/\/$/, '')}/api/features/${encodeURIComponent(options.clientKey)}`;

  let client: GrowthBook | undefined;
  let count = 0;
  let failure: string | undefined = 'Flags have not been loaded yet.';
  const seen: Record<string, string> = {};

  async function fetchDefinitions(): Promise<Definitions | undefined> {
    try {
      const response = await send(url, {
        cache: 'no-store',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        failure = `GrowthBook answered ${String(response.status)}.`;
        return undefined;
      }
      const body: unknown = await response.json();
      const features =
        body && typeof body === 'object' ? (body as { features?: unknown }).features : undefined;
      if (!features || typeof features !== 'object') {
        failure = 'GrowthBook sent an answer that could not be read.';
        return undefined;
      }
      return features as Definitions;
    } catch {
      failure = 'GrowthBook cannot be reached.';
      return undefined;
    }
  }

  return {
    async load(playerId: string): Promise<void> {
      const features = await fetchDefinitions();
      if (!features) {
        return;
      }
      client?.destroy();
      client = new GrowthBook({
        // Players are split into A/B test groups by this id.
        attributes: { id: playerId },
        // Called the first time the player is put in an experiment's group.
        trackingCallback: (experiment, result) => {
          seen[experiment.key] = result.key;
        },
      });
      client.initSync({ payload: { features } as never });
      count = Object.keys(features).length;
      failure = undefined;
    },

    boolean(key: string, fallback: boolean): boolean {
      const value: unknown = client?.getFeatureValue(key, fallback);
      return typeof value === 'boolean' ? value : fallback;
    },

    number(key: string, fallback: number): number {
      const value: unknown = client?.getFeatureValue(key, fallback);
      return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
    },

    json(key: string, fallback: unknown): unknown {
      const value: unknown = client?.getFeatureValue(key, fallback as never);
      return value === null || value === undefined ? fallback : value;
    },

    exposures: () => ({ ...seen }),

    state(): ServiceState {
      if (client && !failure) {
        return {
          provider: 'growthbook',
          status: 'ok',
          detail: `${String(count)} flags loaded.`,
        };
      }
      return {
        provider: 'growthbook',
        status: 'degraded',
        detail: `${failure ?? 'Flags are not loaded.'} Using built-in defaults.`,
      };
    },
  };
}
