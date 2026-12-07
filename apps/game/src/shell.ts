import {
  rankLeaderboard,
  rivalLeaderboard,
  type GameplayConfig,
  type PlayerProfile,
  type RankedEntry,
  type World,
} from '@arena-quest/game-core';
import type {
  LeaderboardRow,
  LiveEvent,
  LiveOpsServices,
  SubmitOutcome,
} from '@arena-quest/contracts';
import { GameAudio } from './audio.js';
import { configWithFlags, mergeProfiles, serverEntries, withServerItems } from './liveops.js';
import { bindOverlay } from './overlay.js';
import { configFromLocation, seedIsPinned } from './read-config.js';
import {
  emptyProfile,
  loadPendingRuns,
  loadProfile,
  savePendingRuns,
  saveProfile,
} from './storage.js';

export type GameShell = {
  overlay: ReturnType<typeof bindOverlay>;
  profile: PlayerProfile;
  displayName: string;
  lastWorld: World | undefined;
  lastRunWasBest: boolean;
  testMode: boolean;
  /** The config rounds are played with: the game's own, with flags applied. */
  baseConfig: GameplayConfig;
  /** The game's own config, before any flag. Flags are always applied to this one. */
  ownConfig: GameplayConfig;
  /** When false, each round draws a fresh seed, and with it a fresh arena. */
  seedPinned: boolean;
  audio: GameAudio;
  /** Accounts and scores, and flags. Disabled implementations when the sandbox has neither. */
  services: LiveOpsServices;
  /** Real players' best scores from the server. Empty without a backend. */
  serverScores: LeaderboardRow[];
  /** The server's answer for the run that just ended, while it is on its way. */
  pendingSave: Promise<SubmitOutcome> | undefined;
  /** Live events and the server's time when they were read. Null when there are none. */
  liveEvents: { now: Date; readAt: number; events: LiveEvent[] } | null;
  /** One line under the status on the base screen: what a purchase or a claim did. */
  hubMessage: string | null;
};

export function createShell(services: LiveOpsServices): GameShell {
  const overlay = bindOverlay();
  const testMode = new URLSearchParams(window.location.search).get('test') === '1';
  const saved = loadProfile();
  const profile = saved ?? emptyProfile('Hunter');
  if (!saved) {
    // Keep the new player id straight away: the backend knows this device by
    // it, and A/B tests use it to put the player in the same group every time.
    saveProfile(profile);
  }
  overlay.aliasInput.value = profile.displayName;
  const ownConfig = configFromLocation(window.location.search);
  return {
    overlay,
    profile,
    displayName: profile.displayName,
    lastWorld: undefined,
    lastRunWasBest: false,
    testMode,
    baseConfig: ownConfig,
    ownConfig,
    seedPinned: seedIsPinned(window.location.search),
    audio: new GameAudio(testMode || readMuted()),
    services,
    serverScores: [],
    pendingSave: undefined,
    liveEvents: null,
    hubMessage: null,
  };
}

/**
 * The board is a fixed sample of simulated rivals, plus real players' scores
 * when a backend is connected.
 */
const SEASON_SEED = 2026;

export function currentLeaderboard(shell: GameShell): RankedEntry[] {
  const others = serverEntries(shell.serverScores, shell.services.backend.playerId());
  return rankLeaderboard([...rivalLeaderboard(SEASON_SEED), ...others], {
    playerId: shell.profile.playerId,
    displayName: shell.displayName,
    score: shell.profile.highestScore,
  });
}

const MUTED_KEY = 'arena-quest.muted';

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

/** Wires every sound toggle button to the same state and remembers the choice. */
export function bindSoundToggle(shell: GameShell): void {
  const buttons = ['hud-sound', 'title-sound']
    .map((id) => document.getElementById(id))
    .filter((node): node is HTMLElement => node !== null);
  const render = (): void => {
    for (const button of buttons) {
      button.textContent = shell.audio.muted ? 'Sound: off' : 'Sound: on';
    }
  };
  for (const button of buttons) {
    button.addEventListener('click', () => {
      const muted = shell.audio.toggleMuted();
      try {
        localStorage.setItem(MUTED_KEY, muted ? '1' : '0');
      } catch {
        // Storage can be unavailable; the toggle still works for this visit.
      }
      render();
    });
  }
  render();
  const unlock = (): void => {
    shell.audio.unlock();
  };
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });
}

/**
 * Reads the flags again and applies them to the game's own config, so a flag
 * changed while the game is open counts from the next round, and a flag
 * service that started after the game is picked up.
 */
export async function refreshFlags(shell: GameShell): Promise<void> {
  const { flags } = shell.services;
  await flags.load(shell.profile.playerId);
  shell.baseConfig = configWithFlags(shell.ownConfig, flags);
}

/** The longest a round waits for the flags before starting with the ones it has. */
const START_FLAG_WAIT_MS = 1000;
let starting = false;

/**
 * Starts a round with the flags as they are right now: reads them once more
 * first, so a flag changed a moment ago is in this round. A flag service that
 * is slow or down holds the round up for a second at most.
 */
export async function startRound(
  shell: GameShell,
  engine: { goToScene(name: string): unknown },
): Promise<void> {
  if (starting) {
    return;
  }
  starting = true;
  try {
    await Promise.race([
      refreshFlags(shell),
      new Promise((resolve) => setTimeout(resolve, START_FLAG_WAIT_MS)),
    ]);
  } finally {
    starting = false;
  }
  void engine.goToScene('arena');
}

/**
 * Connects to whatever live services the sandbox has, before the first screen:
 * loads flags and applies them to the config, signs in, and takes the saved
 * profile if the server's is further along. Every step is bounded by the
 * adapters' timeouts and none can fail the game: without services, or with
 * them down, the game plays exactly as it does on its own.
 */
export async function startLiveOps(shell: GameShell): Promise<void> {
  const { backend } = shell.services;
  const [, connected] = await Promise.all([
    refreshFlags(shell),
    backend.connect(shell.profile.playerId),
  ]);
  if (!connected) {
    return;
  }
  const merged = mergeProfiles(shell.profile, await backend.loadProfile());
  if (merged !== shell.profile) {
    shell.profile = merged;
    shell.displayName = merged.displayName;
    shell.overlay.aliasInput.value = merged.displayName;
    saveProfile(merged);
  }
  await resendPendingRuns(shell);
  // When a server keeps the coins, what it holds is what counts: the balance,
  // and what the player owns.
  const account = await shell.services.economy.account();
  if (account) {
    shell.profile = withServerItems(shell.profile, account.items);
    applyServerBalance(shell, account.balance);
  }
  shell.serverScores = await backend.topScores(20);
}

/** Takes the server's word for how many coins the player has. */
export function applyServerBalance(shell: GameShell, balance: number): void {
  shell.profile.availableCoins = Math.max(0, Math.floor(balance));
  saveProfile(shell.profile);
}

/**
 * Sends again the runs the server has not confirmed. A run stays in the list
 * only while trying again could still help.
 */
export async function resendPendingRuns(shell: GameShell): Promise<void> {
  const waiting = loadPendingRuns();
  if (waiting.length === 0) {
    return;
  }
  const still = [];
  for (const report of waiting) {
    const outcome = await shell.services.backend.submitRun(report);
    if (outcome.retry) {
      still.push(report);
    } else if (outcome.balance !== undefined) {
      applyServerBalance(shell, outcome.balance);
    }
  }
  savePendingRuns(still);
}

/** Reads the live events again. Leaves the old list in place when the server does not answer. */
export async function refreshLiveEvents(shell: GameShell): Promise<void> {
  const listed = await shell.services.events.list();
  if (listed) {
    shell.liveEvents = { now: new Date(listed.now), readAt: Date.now(), events: listed.events };
  }
}
