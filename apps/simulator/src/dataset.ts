import { parseAnalyticsEvent, type AnalyticsEvent } from '@arena-quest/contracts';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { createGunzip, createGzip } from 'node:zlib';
import { generateEvents, type SimulatedPlayer } from './generate.js';
import { createManifestBuilder, type Manifest } from './manifest.js';
import type { Scenario } from './scenario.js';

/** A dataset on disk: its events, what it contains, and what the generator decided. */
export const FILES = {
  events: 'events.ndjson.gz',
  manifest: 'manifest.json',
  players: 'players.ndjson',
} as const;

export interface WriteOptions {
  /** Generation stops with an error past this many events. */
  maxEvents: number;
  log: (message: string) => void;
}

/**
 * Generates a scenario into a directory. Every event is checked against the
 * same rules the collector applies, so a dataset can never hold an event the
 * live pipeline would have refused.
 */
export async function writeDataset(
  scenario: Scenario,
  directory: string,
  options: WriteOptions,
): Promise<Manifest> {
  await mkdir(directory, { recursive: true });
  const hash = createHash('sha256');
  const gzip = createGzip({ level: 6 });
  const file = createWriteStream(join(directory, FILES.events));
  gzip.pipe(file);

  const builder = createManifestBuilder(scenario);
  const players: SimulatedPlayer[] = [];
  let count = 0;
  for (const event of generateEvents(scenario, (player) => {
    players.push(player);
    if (players.length % 100 === 0) {
      options.log(`${String(players.length)} of ${String(scenario.players)} players simulated`);
    }
  })) {
    const checked = parseAnalyticsEvent(event);
    if ('reason' in checked) {
      throw new Error(`generated an event the collector would refuse: ${checked.reason}`);
    }
    count += 1;
    if (count > options.maxEvents) {
      throw new Error(
        `more than ${String(options.maxEvents)} events; use fewer players or days, or raise --max-events`,
      );
    }
    const line = `${JSON.stringify(checked.event)}\n`;
    hash.update(line);
    builder.add(checked.event);
    if (!gzip.write(line)) {
      await once(gzip, 'drain');
    }
  }
  gzip.end();
  await once(file, 'finish');

  const manifest: Manifest = {
    ...builder.finish(players),
    checksum: `sha256:${hash.digest('hex')}`,
  };
  await writeFile(join(directory, FILES.manifest), `${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(
    join(directory, FILES.players),
    players.map((player) => `${JSON.stringify(player)}\n`).join(''),
  );
  return manifest;
}

export async function readManifest(directory: string): Promise<Manifest> {
  return JSON.parse(await readFile(join(directory, FILES.manifest), 'utf8')) as Manifest;
}

/** Reads a dataset's events back in batches. */
export async function* readEventBatches(
  directory: string,
  batchSize: number,
): AsyncGenerator<AnalyticsEvent[]> {
  const lines = createInterface({
    input: createReadStream(join(directory, FILES.events)).pipe(createGunzip()),
    crlfDelay: Infinity,
  });
  let batch: AnalyticsEvent[] = [];
  for await (const line of lines) {
    if (line === '') {
      continue;
    }
    batch.push(JSON.parse(line) as AnalyticsEvent);
    if (batch.length >= batchSize) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length > 0) {
    yield batch;
  }
}
