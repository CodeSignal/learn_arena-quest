#!/usr/bin/env node
// Compares what SQL found in the database (JSON on stdin, from
// scripts/verify-dataset.sql) with a dataset's manifest. Every number the
// manifest promises must be what a query on the loaded events returns.
import { readFileSync } from 'node:fs';

const manifestPath = process.argv[2];
if (!manifestPath) {
  console.error('usage: compare-dataset.js <manifest.json> < query-result.json');
  process.exit(2);
}
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const actual = JSON.parse(readFileSync(0, 'utf8'));

const expected = {
  totals: manifest.totals,
  daily: manifest.daily,
  retention: manifest.retention,
  sessions: manifest.sessions,
  economy: manifest.economy,
  experiment: Object.fromEntries(
    Object.entries(manifest.experiment?.variants ?? {}).map(([variant, totals]) => [
      variant,
      {
        players: totals.players,
        sessions: totals.sessions,
        coinsPerFinishedSession: totals.coinsPerFinishedSession,
        day7: { players: totals.day7.players, returned: totals.day7.returned },
      },
    ]),
  ),
};

const differences = [];
let compared = 0;

function compare(path, want, got) {
  if (want !== null && typeof want === 'object') {
    for (const key of Object.keys(want)) {
      compare(`${path}.${key}`, want[key], got?.[key]);
    }
    return;
  }
  compared += 1;
  // Averages and medians are rounded on both sides; allow the last digit.
  const same =
    typeof want === 'number' && typeof got === 'number'
      ? Math.abs(want - got) <= 0.011
      : want === got;
  if (!same) {
    differences.push(
      `${path}: manifest says ${JSON.stringify(want)}, SQL found ${JSON.stringify(got)}`,
    );
  }
}

compare('dataset', expected, actual);

if (differences.length > 0) {
  console.error(`${String(differences.length)} of ${String(compared)} values differ:`);
  for (const line of differences.slice(0, 40)) {
    console.error(`  ${line}`);
  }
  process.exit(1);
}
console.log(`dataset verified: ${String(compared)} values match the manifest`);
