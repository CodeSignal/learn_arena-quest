// @ts-check
// Builds the source archives attached to a GitHub release, one per version of
// the game:
//
//   arena-quest-blank.tar.gz     an empty project
//   arena-quest-player.tar.gz    a player moving around the arena
//   arena-quest-playable.tar.gz  the first playable round
//   arena-quest-final.tar.gz     the final game, design system included
//
//   node scripts/build-release-archives.js [output directory] [--quick]
//
// Each of the first three is that folder under snapshots/ plus a lockfile and
// the licence. Before it is packed, the project is installed from that
// lockfile, checked, and built on its own, outside this workspace, which
// proves it stands alone.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
// --quick packs the earlier versions as they are, without proving first that
// each installs, checks, and builds on its own.
const quick = args.includes('--quick');
const outDir = path.resolve(
  args.find((arg) => !arg.startsWith('--')) ?? path.join(root, 'release'),
);
const EARLIER_VERSIONS = ['blank', 'player', 'playable'];
const SKIP = new Set(['node_modules', 'dist', '.vite']);

/**
 * @param {string} command
 * @param {string[]} args
 * @param {string} cwd
 */
function run(command, args, cwd) {
  execFileSync(command, args, { cwd, stdio: 'inherit' });
}

/**
 * @param {string} name
 * @param {string} parent directory that contains the folder `name`
 */
function pack(name, parent) {
  const archive = path.join(outDir, `${name}.tar.gz`);
  run('tar', ['-czf', archive, '-C', parent, name], root);
  const kib = Math.round(fs.statSync(archive).size / 1024);
  console.log(`${path.relative(root, archive)} (${String(kib)} KiB)`);
}

fs.mkdirSync(outDir, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-quest-release-'));

for (const id of EARLIER_VERSIONS) {
  const name = `arena-quest-${id}`;
  const dir = path.join(work, name);
  fs.cpSync(path.join(root, 'snapshots', id), dir, {
    recursive: true,
    filter: (source) => !SKIP.has(path.basename(source)),
  });
  fs.copyFileSync(path.join(root, 'LICENSE.md'), path.join(dir, 'LICENSE.md'));

  console.log(`\n== ${name}: install${quick ? '' : ', check, build'}`);
  // The lockfile is part of the archive either way.
  run('pnpm', ['install', '--ignore-workspace', '--lockfile-only'], dir);
  if (!quick) {
    run('pnpm', ['install', '--ignore-workspace', '--frozen-lockfile'], dir);
    run('pnpm', ['run', 'check'], dir);
    run('pnpm', ['run', 'build'], dir);
  }
  for (const generated of SKIP) {
    fs.rmSync(path.join(dir, generated), { recursive: true, force: true });
  }
  pack(name, work);
}

// The final game: every tracked file, including the design-system submodule.
const finalName = 'arena-quest-final';
const finalDir = path.join(work, finalName);
const tracked = execFileSync('git', ['ls-files', '--recurse-submodules', '-z'], {
  cwd: root,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
})
  .split('\0')
  .filter(Boolean);
if (!tracked.some((file) => file.startsWith('design-system/colors/'))) {
  console.error('design-system submodule is empty. Run: git submodule update --init');
  process.exit(2);
}
for (const file of tracked) {
  const target = path.join(finalDir, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(root, file), target);
}
console.log(`\n== ${finalName}: ${String(tracked.length)} files`);
pack(finalName, work);

fs.rmSync(work, { recursive: true, force: true });
