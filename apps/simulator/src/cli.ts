import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeDataset } from './dataset.js';
import { runLoad } from './live-load.js';
import { seedPlayers } from './live-seed.js';
import { loadDataset, readWriterSettings } from './load.js';
import { scenarioWith } from './scenario.js';

const USAGE = `Simulated players for Arena Quest.

  generate --out DIR [options]   write a dataset to a directory
  load --from DIR                load a dataset into the analytics database
  simulate [options]             generate a dataset and load it
  play --url URL [options]       players playing right now, through the sandbox's front door
  seed --url URL [options]       a fixed cast of players for the game server, the same every time

Options (the defaults give the baseline dataset):
  --players N         how many players (1 to 10000, default 1000)
  --days N            how many days (1 to 90, default 30)
  --seed N            the random seed (default 42)
  --start YYYY-MM-DD  the first day, UTC (default 2026-11-01)
  --combat-events     also keep an event for every kill, pickup, and hit
  --max-events N      stop if the dataset would be larger (default 1500000)

Options for play:
  --url URL           the sandbox's address (required)
  --players N         how many at once (1 to 200, default 10)
  --seconds N         for how long (1 to 3600, default 60)
  --seed N            which players (default 42); the same seed continues the same ones

Options for seed:
  --url URL           the sandbox's address (required)
  --players N         how many (1 to 500, default 20)
  --seed N            the random seed (default 42)
`;

function log(message: string): void {
  process.stdout.write(`${message}\n`);
}

/** Reads `--name value` pairs and bare `--flags`. */
export function parseArgs(args: readonly string[]): Record<string, string | true> {
  const options: Record<string, string | true> = {};
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? '';
    if (!arg.startsWith('--')) {
      continue;
    }
    const next = args[index + 1];
    if (next === undefined || next.startsWith('--')) {
      options[arg.slice(2)] = true;
    } else {
      options[arg.slice(2)] = next;
      index += 1;
    }
  }
  return options;
}

function numberOption(value: string | true | undefined): number | undefined {
  return typeof value === 'string' && value !== '' ? Number(value) : undefined;
}

async function generate(options: Record<string, string | true>, directory: string): Promise<void> {
  const players = numberOption(options.players);
  const days = numberOption(options.days);
  const seed = numberOption(options.seed);
  const scenario = scenarioWith({
    ...(players === undefined ? {} : { players }),
    ...(days === undefined ? {} : { days }),
    ...(seed === undefined ? {} : { seed }),
    ...(typeof options.start === 'string' ? { start: options.start } : {}),
    ...(options['combat-events'] === true ? { combatEvents: true } : {}),
  });
  log(
    `simulating ${String(scenario.players)} players over ${String(scenario.days)} days from ${scenario.start}, seed ${String(scenario.seed)}`,
  );
  const started = Date.now();
  const manifest = await writeDataset(scenario, directory, {
    maxEvents: numberOption(options['max-events']) ?? 1_500_000,
    log,
  });
  log(
    `${String(manifest.totals.events)} events, ${String(manifest.totals.sessions)} rounds, in ${String(Math.round((Date.now() - started) / 1000))}s (${manifest.checksum.slice(0, 19)})`,
  );
}

/** How long a load waits for the database and its tables to be there. */
const LOAD_WAIT_MS = 5 * 60 * 1000;

async function load(directory: string): Promise<void> {
  const settings = readWriterSettings(process.env);
  if ('error' in settings) {
    throw new Error(settings.error);
  }
  // The event collector creates the database and its tables when it starts.
  // Where every service starts at once, this may be running before it has.
  const deadline = Date.now() + LOAD_WAIT_MS;
  for (let attempt = 1; ; attempt += 1) {
    try {
      await loadDataset(directory, settings, log);
      break;
    } catch (error) {
      if (Date.now() > deadline) {
        throw error;
      }
      if (attempt === 1) {
        log('the analytics database is not ready yet; waiting for it');
      }
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
  // A container that exits may be started again by whatever runs it. With
  // KEEP_RUNNING=true this one stays, doing nothing, once its work is done.
  if (process.env.KEEP_RUNNING === 'true') {
    log('done; staying up because KEEP_RUNNING is set');
    await new Promise(() => undefined);
  }
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const options = parseArgs(rest);
  if (command === 'generate' && typeof options.out === 'string') {
    await generate(options, options.out);
  } else if (command === 'load' && typeof options.from === 'string') {
    await load(options.from);
  } else if (command === 'play' && typeof options.url === 'string') {
    await runLoad({
      url: options.url,
      players: numberOption(options.players) ?? 10,
      seconds: numberOption(options.seconds) ?? 60,
      seed: numberOption(options.seed) ?? 42,
      log,
    });
  } else if (command === 'seed' && typeof options.url === 'string') {
    const summary = await seedPlayers({
      url: options.url,
      players: numberOption(options.players) ?? 20,
      seed: numberOption(options.seed) ?? 42,
      log,
    });
    // Seeding that reached nobody is a failure whoever started it should see.
    if (summary.players === 0) {
      process.exitCode = 1;
    }
  } else if (command === 'simulate') {
    const directory = await mkdtemp(join(tmpdir(), 'arena-dataset-'));
    try {
      await generate(options, directory);
      await load(directory);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  } else {
    log(USAGE);
    process.exitCode = command === undefined || command === 'help' ? 0 : 2;
  }
}

// Only when run as a command, so tests can import parseArgs.
if (process.argv[1] && /cli\.(js|ts)$/.test(process.argv[1])) {
  main().catch((error: unknown) => {
    log(`failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
