import type { RunReport } from '@arena-quest/contracts';
import type { PlayerProfile } from '@arena-quest/game-core';
import { newId } from './ids.js';

const STORAGE_KEY = 'arena-quest.profile';

export function emptyProfile(displayName: string): PlayerProfile {
  return {
    playerId: newId(),
    displayName,
    createdAt: new Date().toISOString(),
    totalSessions: 0,
    lifetimeCoins: 0,
    availableCoins: 0,
    highestScore: 0,
    unlockedUpgrades: [],
    equippedWeapons: [],
    metaUpgrades: {},
  };
}

/** Checks something that claims to be a saved profile, filling in what is missing. */
export function parseProfile(parsed: unknown): PlayerProfile | null {
  if (!parsed || typeof parsed !== 'object') {
    return null;
  }
  const record = parsed as Partial<PlayerProfile>;
  if (typeof record.playerId !== 'string' || typeof record.displayName !== 'string') {
    return null;
  }
  const base = emptyProfile(record.displayName);
  const unlocked = Array.isArray(record.unlockedUpgrades) ? record.unlockedUpgrades : [];
  const count = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
  return {
    ...base,
    ...record,
    playerId: record.playerId,
    displayName: record.displayName,
    totalSessions: count(record.totalSessions),
    lifetimeCoins: count(record.lifetimeCoins),
    availableCoins: count(record.availableCoins),
    highestScore: count(record.highestScore),
    unlockedUpgrades: unlocked,
    // Only bought weapons are equipped; the starting weapon comes from the config.
    equippedWeapons: Array.isArray(record.equippedWeapons)
      ? record.equippedWeapons.filter((id) => unlocked.includes(id))
      : [],
    metaUpgrades:
      record.metaUpgrades && typeof record.metaUpgrades === 'object' ? record.metaUpgrades : {},
  };
}

export function loadProfile(): PlayerProfile | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    return null;
  }
  try {
    return parseProfile(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveProfile(profile: PlayerProfile): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
}

const PENDING_RUNS_KEY = 'arena-quest.pending-runs';
const MAX_PENDING_RUNS = 20;

/**
 * Runs the server has not confirmed yet. They are sent again the next time
 * the server answers; the server records each run id once, so sending one
 * twice is harmless.
 */
export function loadPendingRuns(): RunReport[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PENDING_RUNS_KEY) ?? '[]');
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter(
        (item): item is RunReport =>
          item !== null &&
          typeof item === 'object' &&
          typeof (item as RunReport).runId === 'string' &&
          typeof (item as RunReport).score === 'number',
      )
      .slice(-MAX_PENDING_RUNS);
  } catch {
    return [];
  }
}

export function savePendingRuns(runs: readonly RunReport[]): void {
  try {
    localStorage.setItem(PENDING_RUNS_KEY, JSON.stringify(runs.slice(-MAX_PENDING_RUNS)));
  } catch {
    // Storage can be unavailable; the runs are then only kept for this visit.
  }
}
