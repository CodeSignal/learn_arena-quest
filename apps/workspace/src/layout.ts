/** One optional service, as reported by /workspace-api/capabilities. */
export interface ServiceStatus {
  id: string;
  name: string;
  available: boolean;
  tool?: { label: string; path: string; ownsRoot: boolean };
}

export interface Tool {
  id: string;
  label: string;
  path: string;
  ownsRoot: boolean;
}

/** Reads the capabilities response defensively: it comes over the network. */
export function parseServices(raw: unknown): ServiceStatus[] {
  if (!raw || typeof raw !== 'object') {
    return [];
  }
  const list = (raw as { services?: unknown }).services;
  if (!Array.isArray(list)) {
    return [];
  }
  const services: ServiceStatus[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const entry = item as Record<string, unknown>;
    if (typeof entry.id !== 'string' || typeof entry.name !== 'string') {
      continue;
    }
    const tool = entry.tool as Record<string, unknown> | undefined;
    const validTool =
      tool &&
      typeof tool.label === 'string' &&
      typeof tool.path === 'string' &&
      // Only paths on this same address may be framed.
      /^\/[a-z0-9-]+\/$/.test(tool.path);
    services.push({
      id: entry.id,
      name: entry.name,
      available: entry.available === true,
      ...(validTool
        ? {
            tool: {
              label: tool.label as string,
              path: tool.path as string,
              ownsRoot: tool.ownsRoot === true,
            },
          }
        : {}),
    });
  }
  return services;
}

/**
 * Whether the game has its side of the page. Only an explicit `false` from
 * the sandbox leaves it out: an answer that is missing or malformed shows it.
 */
export function parseShowGame(raw: unknown): boolean {
  return !(raw && typeof raw === 'object' && (raw as { showGame?: unknown }).showGame === false);
}

/** The admin screens that can be shown right now. */
export function availableTools(services: readonly ServiceStatus[]): Tool[] {
  const tools: Tool[] = [];
  for (const service of services) {
    if (service.available && service.tool) {
      tools.push({ id: service.id, ...service.tool });
    }
  }
  return tools;
}

/** The tool to show: the remembered one if it is still available, else the first. */
export function chooseTool(tools: readonly Tool[], remembered: string | null): Tool | undefined {
  return tools.find((tool) => tool.id === remembered) ?? tools[0];
}

/** Keeps a saved split between sensible bounds; falls back when it is not a number. */
export function clampSplit(value: unknown, fallback = 55): number {
  const number = typeof value === 'string' && value !== '' ? Number(value) : Number.NaN;
  if (!Number.isFinite(number)) {
    return fallback;
  }
  return Math.min(80, Math.max(20, number));
}
