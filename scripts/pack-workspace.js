// @ts-check
// Packs the sandbox's own programs into one archive, for places where they
// run in a workspace instead of in containers (docs/single-host.md):
//
//   arena-quest-workspace.tar.gz   unpacks to arena-quest/
//
//   pnpm build && node scripts/pack-workspace.js [output directory]
//
// Everything in it is already built: one or a few plain JavaScript files per
// program, the built game, and the data. It has no node_modules and needs
// only Node to run: `node start.mjs`.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.resolve(process.argv[2] ?? path.join(root, 'release'));
const name = 'arena-quest';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-quest-workspace-'));
const target = path.join(work, name);

/**
 * Copies a file or folder into the archive. `only` keeps files by extension.
 * @param {string} from path under the repository
 * @param {string} to path under the archive
 * @param {{ only?: string[], optional?: boolean }} [options]
 */
function add(from, to, options = {}) {
  const source = path.join(root, from);
  if (!fs.existsSync(source)) {
    if (options.optional) {
      return;
    }
    throw new Error(`${from} is missing. Run \`pnpm build\` first.`);
  }
  const only = options.only;
  fs.cpSync(source, path.join(target, to), {
    recursive: true,
    filter: (file) =>
      !only || fs.statSync(file).isDirectory() || only.some((ending) => file.endsWith(ending)),
  });
}

// The programs.
add('infrastructure/workspace/start.mjs', 'start.mjs');
add('infrastructure/workspace/sandbox.sh', 'sandbox.sh');
add('apps/front-door/dist', 'front-door', { only: ['.js'] });
add('apps/workspace-api/dist', 'workspace-api', { only: ['.js'] });
add('apps/event-collector/dist', 'event-collector', { only: ['.js'] });
add('apps/simulator/dist', 'simulator', { only: ['.js'] });
add('infrastructure/growthbook/setup.mjs', 'growthbook-setup/setup.mjs');
add('infrastructure/grafana/setup.mjs', 'grafana-setup/setup.mjs');
add('infrastructure/grafana/alerts.json', 'grafana-setup/alerts.json');
add('infrastructure/grafana/dashboards', 'grafana-setup/dashboards');

// The game server: its module, and the script that starts Nakama with it.
add('packages/nakama-runtime/build/index.js', 'game-server/modules/index.js');
add('infrastructure/nakama/start.sh', 'game-server/start.sh');

// Every version of the game. GAME_VERSION picks the one served.
add('apps/workspace/dist', 'site/final');
add('apps/game/dist', 'site/final/game');
for (const version of ['blank', 'player', 'playable']) {
  add(`snapshots/${version}/dist`, `site/${version}`);
}
add('infrastructure/nginx/tool-hooks', 'tool-hooks');

// The simulated players.
add('infrastructure/datasets/baseline', 'datasets/baseline');

add('LICENSE.md', 'LICENSE.md', { optional: true });
add('LICENSES.md', 'LICENSES.md', { optional: true });

const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
fs.writeFileSync(
  path.join(target, 'package.json'),
  `${JSON.stringify(
    {
      name: 'arena-quest-workspace',
      version,
      private: true,
      type: 'module',
      scripts: { start: 'node start.mjs' },
    },
    null,
    2,
  )}\n`,
);
for (const script of ['start.mjs', 'sandbox.sh', 'game-server/start.sh']) {
  fs.chmodSync(path.join(target, script), 0o755);
}

fs.mkdirSync(outDir, { recursive: true });
const archive = path.join(outDir, `${name}-workspace.tar.gz`);
execFileSync('tar', ['-czf', archive, '-C', work, name], { stdio: 'inherit' });
fs.rmSync(work, { recursive: true, force: true });
const kib = Math.round(fs.statSync(archive).size / 1024);
console.log(`${path.relative(root, archive)} (${String(kib)} KiB)`);
