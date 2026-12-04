import { createRng } from './rng.js';

export interface LeaderboardEntry {
  playerId: string;
  displayName: string;
  score: number;
  /** True for generated rivals. Local mode has no real opponents. */
  simulated: boolean;
}

export interface RankedEntry extends LeaderboardEntry {
  rank: number;
  isPlayer: boolean;
}

const FIRST = [
  'Brass',
  'Ember',
  'Quiet',
  'Rapid',
  'Lunar',
  'Iron',
  'Velvet',
  'Amber',
  'Cobalt',
  'Frost',
  'Hollow',
  'Crimson',
  'Silent',
  'Wild',
  'Ashen',
  'Gilded',
];
const SECOND = [
  'Otter',
  'Falcon',
  'Lynx',
  'Badger',
  'Heron',
  'Viper',
  'Marten',
  'Raven',
  'Tapir',
  'Wolf',
  'Gecko',
  'Stoat',
  'Moth',
  'Pike',
  'Ibex',
  'Wren',
];

/**
 * A deterministic sample of rival scores for local mode, calibrated against
 * the default endless round: a first run lands mid-board, and the top places
 * need a run that lasts well into the surge.
 */
export function rivalLeaderboard(seed: number, count = 24): LeaderboardEntry[] {
  const rng = createRng(seed ^ 0x51ab);
  const entries: LeaderboardEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    const first = FIRST[Math.floor(rng() * FIRST.length)] ?? 'Brass';
    const second = SECOND[Math.floor(rng() * SECOND.length)] ?? 'Otter';
    const skill = rng() ** 2.4;
    entries.push({
      playerId: `rival-${String(index + 1)}`,
      displayName: `${first}${second}${String(10 + Math.floor(rng() * 90))}`,
      score: Math.round((800 + skill * 130000) / 10) * 10,
      simulated: true,
    });
  }
  return entries;
}

/** Sorts by score, breaking ties by player id, and ranks from 1. */
export function rankLeaderboard(
  rivals: LeaderboardEntry[],
  player: { playerId: string; displayName: string; score: number },
): RankedEntry[] {
  const all: LeaderboardEntry[] = [
    ...rivals.filter((entry) => entry.playerId !== player.playerId),
    { ...player, simulated: false },
  ];
  all.sort((a, b) => b.score - a.score || a.playerId.localeCompare(b.playerId));
  return all.map((entry, index) => ({
    ...entry,
    rank: index + 1,
    isPlayer: entry.playerId === player.playerId,
  }));
}

/** The rows worth showing: the top few plus the player and their neighbours. */
export function leaderboardWindow(ranked: RankedEntry[], top = 5): RankedEntry[] {
  const playerIndex = ranked.findIndex((entry) => entry.isPlayer);
  return ranked.filter(
    (_, index) => index < top || (playerIndex >= 0 && Math.abs(index - playerIndex) <= 1),
  );
}
