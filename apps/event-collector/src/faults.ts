/**
 * Switches that make the collector misbehave on purpose, to practise finding
 * and handling a fault. They are set from inside the sandbox only (see
 * admin.ts) and are off whenever the collector starts.
 */

/** The faults, and the largest value each takes. */
export const FAULT_LIMITS: Readonly<Record<string, number>> = {
  /** Every batch waits this many milliseconds before it is looked at. */
  delay_ms: 5000,
  /** This share of batches are answered 503 and not stored. The game sends them again. 0 to 1. */
  error_rate: 1,
  /**
   * This share of batches are answered as stored and thrown away: lost data
   * that no sender will notice. 0 to 1.
   */
  drop_rate: 1,
};

export interface Faults {
  /** The value of a fault, or 0 when it is off. */
  value(name: string): number;
  /** True this time with the probability the fault is set to. */
  hits(name: string): boolean;
  current(): Record<string, number>;
  /** Sets some faults. Returns what was wrong, or undefined when all were set. */
  set(values: Readonly<Record<string, unknown>>): string | undefined;
  clear(): void;
}

export function createFaults(random: () => number = Math.random): Faults {
  const active = new Map<string, number>();
  return {
    value: (name) => active.get(name) ?? 0,
    hits: (name) => random() < (active.get(name) ?? 0),
    current: () => Object.fromEntries(active),
    set(values) {
      // Checked first, so a request with one bad value changes nothing.
      for (const [name, value] of Object.entries(values)) {
        const limit = FAULT_LIMITS[name];
        if (
          limit === undefined ||
          typeof value !== 'number' ||
          !Number.isFinite(value) ||
          value < 0 ||
          value > limit
        ) {
          return `${name}: not a fault, or its value is out of range`;
        }
      }
      for (const [name, value] of Object.entries(values)) {
        if (value === 0) {
          active.delete(name);
        } else {
          active.set(name, value as number);
        }
      }
      return undefined;
    },
    clear: () => {
      active.clear();
    },
  };
}
