#!/usr/bin/env node
// Starts the sandbox's own programs, all in one place.
//
// Where the tools (PostgreSQL, Grafana, GrowthBook and so on) run as
// containers beside a workspace, and the workspace itself can only run
// programs, this runs everything of ours there: the front door on port 3000,
// the sandbox's API, the event collector, the game server, and the one-off
// jobs that load data and set the tools up. See docs/single-host.md.
//
//   PROFILE=analytics node start.mjs
//
// It needs Node and nothing else, stays in the foreground, and starts a
// program again if it stops. Every setting comes from the environment, the
// same names as in the Compose file. ENV_FILE names a file of KEY=value lines
// to read first; a value already in the environment wins.

import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { chmod, mkdir, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export const PROFILES = ['game', 'backend', 'analytics', 'experiments', 'operations', 'full'];
const WITH_SERVER = ['backend', 'experiments', 'operations', 'full'];
const WITH_EVENTS = ['analytics', 'experiments', 'operations', 'full'];
const WITH_GRAFANA = ['analytics', 'operations', 'full'];
const WITH_EXPERIMENTS = ['experiments', 'full'];
const WITH_OPERATIONS = ['operations', 'full'];

const NAKAMA_VERSION = '3.42.0';

/**
 * What a profile runs in the workspace. `services` run until stopped and are
 * started again if they stop; `jobs` run once, and again only if they fail.
 */
export function plan(profile, env = {}) {
  if (!PROFILES.includes(profile)) {
    throw new Error(`PROFILE='${profile}' is unknown. Choose one of: ${PROFILES.join(' ')}`);
  }
  const node = process.execPath;
  const services = [
    {
      name: 'workspace-api',
      command: [node, 'workspace-api/main.js'],
      env: { PORT: '8080', ADMIN_PORT: '9102' },
    },
  ];
  const jobs = [];
  if (WITH_EVENTS.includes(profile)) {
    services.push({
      name: 'event-collector',
      command: [node, 'event-collector/main.js'],
      env: { PORT: '8090', ADMIN_PORT: '9101' },
    });
    // Loads the simulated players. It waits for the collector by itself.
    jobs.push({
      name: 'dataset',
      command: [node, 'simulator/cli.js', 'load', '--from', 'datasets/baseline'],
    });
  }
  // The game server runs here unless GAME_SERVER says it runs elsewhere: as a
  // container beside the workspace, or from the source while it is being edited.
  if (WITH_SERVER.includes(profile) && (env.GAME_SERVER || 'workspace') === 'workspace') {
    services.push({
      name: 'game-server',
      command: ['bash', join(here, 'game-server', 'start.sh')],
      env: {
        NAKAMA_BIN: join(here, '.cache', 'nakama', 'nakama'),
        NAKAMA_MODULES: join(here, 'game-server', 'modules'),
      },
      // Nakama keeps its own files in the folder it is started from.
      cwd: join(here, '.cache', 'nakama'),
      needsNakama: true,
    });
  }
  if (WITH_GRAFANA.includes(profile)) {
    // Gives Grafana its data sources, dashboards, and alerts. It waits for Grafana by itself.
    jobs.push({ name: 'grafana-setup', command: [node, 'grafana-setup/setup.mjs'] });
  }
  if (WITH_EXPERIMENTS.includes(profile)) {
    // Sets GrowthBook up. It waits for GrowthBook and for the dataset by itself.
    jobs.push({ name: 'growthbook-setup', command: [node, 'growthbook-setup/setup.mjs'] });
  }
  services.push({
    name: 'front-door',
    command: [node, 'front-door/main.js'],
    env: { SITE_ROOT: join(here, 'site'), HOOKS_ROOT: join(here, 'tool-hooks') },
  });
  return {
    services,
    jobs,
    // Shared by every program: where the others are, and whether logs are shipped.
    env: {
      SINGLE_HOST: env.SINGLE_HOST || '127.0.0.1',
      OBSERVABILITY: env.OBSERVABILITY || (WITH_OPERATIONS.includes(profile) ? 'true' : 'false'),
    },
  };
}

function say(name, line) {
  process.stdout.write(`[${name}] ${line}\n`);
}

/** Downloads Nakama's own release once, for this machine. */
async function fetchNakama(target) {
  if (existsSync(target)) {
    return;
  }
  const arch = { x64: 'amd64', arm64: 'arm64' }[process.arch];
  const system = { linux: 'linux', darwin: 'darwin' }[process.platform];
  if (!arch || !system) {
    throw new Error(`no Nakama release for ${process.platform} ${process.arch}`);
  }
  const url = `https://github.com/heroiclabs/nakama/releases/download/v${NAKAMA_VERSION}/nakama-${NAKAMA_VERSION}-${system}-${arch}.tar.gz`;
  say('game-server', `downloading Nakama ${NAKAMA_VERSION} (${system}-${arch})`);
  const folder = dirname(target);
  await mkdir(folder, { recursive: true });
  const answer = await fetch(url);
  if (!answer.ok || !answer.body) {
    throw new Error(`could not download Nakama: ${String(answer.status)}`);
  }
  const archive = join(folder, 'nakama.tar.gz');
  await pipeline(answer.body, createWriteStream(archive));
  await new Promise((resolve, reject) => {
    const tar = spawn('tar', ['-xzf', archive, '-C', folder, 'nakama'], { stdio: 'inherit' });
    tar.on('error', reject);
    tar.on('exit', (code) => {
      if (code === 0) {
        resolve(undefined);
      } else {
        reject(new Error(`tar exited with ${String(code)}`));
      }
    });
  });
  await rename(join(folder, 'nakama'), `${target}.new`);
  await chmod(`${target}.new`, 0o755);
  await rename(`${target}.new`, target);
}

const children = new Set();
let stopping = false;

function run(program, shared) {
  return new Promise((resolve) => {
    const [command, ...args] = program.command;
    const child = spawn(command, args, {
      cwd: program.cwd ?? here,
      env: { ...process.env, ...shared, ...program.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.add(child);
    for (const stream of [child.stdout, child.stderr]) {
      let rest = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        const lines = (rest + chunk).split('\n');
        rest = lines.pop() ?? '';
        for (const line of lines) {
          say(program.name, line);
        }
      });
      stream.on('end', () => {
        if (rest !== '') {
          say(program.name, rest);
        }
      });
    }
    child.on('error', (error) => {
      say(program.name, `could not start: ${error.message}`);
      children.delete(child);
      resolve(1);
    });
    child.on('exit', (code) => {
      children.delete(child);
      resolve(code ?? 1);
    });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function keepRunning(service, shared) {
  while (!stopping) {
    if (service.needsNakama) {
      try {
        mkdirSync(service.cwd, { recursive: true });
        await fetchNakama(service.env.NAKAMA_BIN);
      } catch (error) {
        say(service.name, error instanceof Error ? error.message : String(error));
        await sleep(10_000);
        continue;
      }
    }
    const code = await run(service, shared);
    if (stopping) {
      return;
    }
    say(service.name, `stopped (${String(code)}); starting it again`);
    await sleep(2000);
  }
}

async function runOnce(job, shared) {
  for (let attempt = 1; attempt <= 5 && !stopping; attempt++) {
    const code = await run(job, shared);
    if (code === 0) {
      say(job.name, 'done');
      return;
    }
    say(job.name, `failed (${String(code)}), attempt ${String(attempt)} of 5`);
    await sleep(5000);
  }
}

function main() {
  const file = process.env.ENV_FILE;
  if (file) {
    // Does not replace a value the environment already has.
    process.loadEnvFile(file);
  }
  let planned;
  try {
    planned = plan(process.env.PROFILE || 'game', process.env);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
  const stop = () => {
    stopping = true;
    for (const child of children) {
      child.kill('SIGTERM');
    }
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);

  say(
    'start',
    `profile ${process.env.PROFILE || 'game'}: ${planned.services.map((s) => s.name).join(', ')}`,
  );
  for (const service of planned.services) {
    void keepRunning(service, planned.env);
  }
  for (const job of planned.jobs) {
    void runOnce(job, planned.env);
  }
}

// Only when run as a program, not when a test imports plan().
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
