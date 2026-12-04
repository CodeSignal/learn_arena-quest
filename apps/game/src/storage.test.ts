import { expect, test } from 'vitest';
import {
  emptyProfile,
  loadPendingRuns,
  loadProfile,
  savePendingRuns,
  saveProfile,
} from './storage.js';

const memory = new Map<string, string>();

Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem(key: string) {
      return memory.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      memory.set(key, value);
    },
  },
});

test('round-trips a profile and rejects garbage', () => {
  memory.clear();
  expect(loadProfile()).toBeNull();
  const profile = emptyProfile('Ada');
  saveProfile(profile);
  expect(loadProfile()?.displayName).toBe('Ada');
  memory.set('arena-quest.profile', '{not json');
  expect(loadProfile()).toBeNull();
});

test('runs waiting for the server are kept, newest last, and garbage is dropped', () => {
  memory.clear();
  expect(loadPendingRuns()).toEqual([]);
  const run = (index: number) => ({
    runId: `run-${String(index).padStart(10, '0')}`,
    displayName: 'Ada',
    score: index,
    kills: 1,
    coins: 1,
    durationSeconds: 10,
    outcome: 'defeated' as const,
    configVersion: '3.0.0',
    seed: 1,
    flags: {},
    experiments: {},
  });
  savePendingRuns([run(1), run(2)]);
  expect(loadPendingRuns().map((item) => item.score)).toEqual([1, 2]);
  // No more than twenty are kept: the oldest go first.
  savePendingRuns(Array.from({ length: 25 }, (_, index) => run(index)));
  const kept = loadPendingRuns();
  expect(kept).toHaveLength(20);
  expect(kept[0]?.score).toBe(5);
  memory.set('arena-quest.pending-runs', JSON.stringify([{ nonsense: true }, null, run(7)]));
  expect(loadPendingRuns().map((item) => item.score)).toEqual([7]);
  memory.set('arena-quest.pending-runs', '{not json');
  expect(loadPendingRuns()).toEqual([]);
});
