import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// The earlier versions of the game are standalone projects. Each ships its own
// copy of the sprite sheet, which must not drift from the final game's.
const VERSIONS = ['blank', 'player', 'playable'];
const REFERENCE_SHEET = 'apps/game/public/sprites/arena-quest.png';

test.each(VERSIONS)('%s is a self-contained project', (id) => {
  for (const file of [
    'package.json',
    'tsconfig.json',
    'vite.config.ts',
    'index.html',
    'README.md',
  ]) {
    expect(existsSync(`snapshots/${id}/${file}`), file).toBe(true);
  }
  expect(existsSync(`snapshots/${id}/src/main.ts`)).toBe(true);
});

test.each(VERSIONS)('%s pins exact dependency versions and no workspace packages', (id) => {
  const manifest = JSON.parse(readFileSync(`snapshots/${id}/package.json`, 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const versions = { ...manifest.dependencies, ...manifest.devDependencies };
  expect(Object.keys(versions)).toContain('excalibur');
  for (const [name, version] of Object.entries(versions)) {
    expect(version, name).toMatch(/^\d+\.\d+\.\d+$/);
  }
});

test.each(VERSIONS)('%s has the same sprite sheet as the final game', (id) => {
  const reference = readFileSync(REFERENCE_SHEET);
  const copy = readFileSync(`snapshots/${id}/public/sprites/arena-quest.png`);
  expect(copy.equals(reference)).toBe(true);
});

test.each(VERSIONS)('%s does not depend on the final game or the design system', (id) => {
  const html = readFileSync(`snapshots/${id}/index.html`, 'utf8');
  expect(html).not.toContain('design-system');
  const manifest = readFileSync(`snapshots/${id}/package.json`, 'utf8');
  expect(manifest).not.toContain('@arena-quest/');
});
