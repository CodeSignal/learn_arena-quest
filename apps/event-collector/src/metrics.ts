/**
 * Counters and histograms in the text format Prometheus reads
 * (https://prometheus.io/docs/instrumenting/exposition_formats/). The format
 * is a few lines of text, so this needs no library.
 *
 * Label values must come from a short, fixed list: a route, a status class,
 * an event type. Never a player id or a session id, which would make a new
 * time series for every player. As a backstop each metric keeps at most
 * MAX_SERIES label combinations and ignores the rest.
 */

export type Labels = Readonly<Record<string, string>>;

const MAX_SERIES = 200;

function seriesKey(labels: Labels): string {
  return Object.keys(labels)
    .sort()
    .map((name) => `${name}="${String(labels[name]).replace(/[\\"\n]/g, '_')}"`)
    .join(',');
}

function line(name: string, key: string, value: number, extra = ''): string {
  const labels = [key, extra].filter((part) => part !== '').join(',');
  return `${name}${labels === '' ? '' : `{${labels}}`} ${String(value)}`;
}

export interface Metrics {
  /** A number that only goes up. Returns the function that adds to it. */
  counter(name: string, help: string): (labels?: Labels, by?: number) => void;
  /** How long things took, counted into buckets. Returns the function that records one. */
  histogram(
    name: string,
    help: string,
    buckets: readonly number[],
  ): (labels: Labels, value: number) => void;
  /** Everything recorded so far, as Prometheus reads it. */
  render(): string;
}

export function createMetrics(): Metrics {
  const writers: (() => string[])[] = [];

  return {
    counter(name, help) {
      const series = new Map<string, number>();
      writers.push(() => [
        `# HELP ${name} ${help}`,
        `# TYPE ${name} counter`,
        ...[...series.entries()].map(([key, value]) => line(name, key, value)),
      ]);
      return (labels = {}, by = 1) => {
        const key = seriesKey(labels);
        const current = series.get(key);
        if (current === undefined && series.size >= MAX_SERIES) {
          return;
        }
        series.set(key, (current ?? 0) + by);
      };
    },

    histogram(name, help, buckets) {
      const bounds = [...buckets].sort((a, b) => a - b);
      const series = new Map<string, { counts: number[]; sum: number; count: number }>();
      writers.push(() => {
        const lines = [`# HELP ${name} ${help}`, `# TYPE ${name} histogram`];
        for (const [key, data] of series) {
          bounds.forEach((bound, index) => {
            lines.push(
              line(`${name}_bucket`, key, data.counts[index] ?? 0, `le="${String(bound)}"`),
            );
          });
          lines.push(line(`${name}_bucket`, key, data.count, 'le="+Inf"'));
          lines.push(line(`${name}_sum`, key, data.sum));
          lines.push(line(`${name}_count`, key, data.count));
        }
        return lines;
      });
      return (labels, value) => {
        const key = seriesKey(labels);
        let data = series.get(key);
        if (!data) {
          if (series.size >= MAX_SERIES) {
            return;
          }
          data = { counts: bounds.map(() => 0), sum: 0, count: 0 };
          series.set(key, data);
        }
        // Buckets are cumulative: each counts everything at or below its bound.
        bounds.forEach((bound, index) => {
          if (value <= bound) {
            data.counts[index] = (data.counts[index] ?? 0) + 1;
          }
        });
        data.sum += value;
        data.count += 1;
      };
    },

    render: () => `${writers.flatMap((write) => write()).join('\n')}\n`,
  };
}
