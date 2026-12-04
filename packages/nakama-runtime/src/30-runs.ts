// Runs. A player's game reports the result of a run through `submit_result`.
// The server checks that the result is possible, records it once, updates the
// leaderboard, pays the run's coins, and hands the run to the handlers.

const LEADERBOARD_ID = 'arena_high_scores';

/** Limits a reported run must stay within. They are generous on purpose. */
const LIMITS = {
  maxDurationSeconds: 3600,
  maxKillsPerSecond: 8,
  killAllowance: 20,
  maxScorePerSecond: 2000,
  scoreAllowance: 10000,
  maxCoinsPerKill: 100,
  coinAllowance: 500,
};

interface RunResult {
  runId: string;
  displayName: string;
  score: number;
  kills: number;
  coins: number;
  durationSeconds: number;
  outcome: string;
  configVersion: string;
  seed: number;
  flags: Record<string, string>;
  experiments: Record<string, string>;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && isFinite(value) && value >= 0;
}

function textMap(value: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    Object.keys(source)
      .slice(0, 20)
      .forEach((key) => {
        result[String(key).slice(0, 64)] = String(source[key]).slice(0, 64);
      });
  }
  return result;
}

/**
 * Checks a reported run. Returns the cleaned-up result, or the reason it is
 * refused. Nothing the client sends is trusted: every field is checked for
 * type and for whether a real run could have produced it.
 */
function validateRunResult(raw: unknown): { result?: RunResult; reason?: string } {
  if (!raw || typeof raw !== 'object') {
    return { reason: 'payload must be an object' };
  }
  const input = raw as Record<string, unknown>;
  const runId = typeof input.runId === 'string' ? input.runId : '';
  if (!/^[A-Za-z0-9-]{8,64}$/.test(runId)) {
    return { reason: 'runId must be 8 to 64 letters, digits, or dashes' };
  }
  const { score, kills, coins, durationSeconds } = input;
  if (!isCount(score) || !isCount(kills) || !isCount(coins) || !isCount(durationSeconds)) {
    return { reason: 'score, kills, coins, and durationSeconds must be numbers of 0 or more' };
  }
  if (durationSeconds > LIMITS.maxDurationSeconds) {
    return { reason: 'run is longer than a run can last' };
  }
  if (kills > durationSeconds * LIMITS.maxKillsPerSecond + LIMITS.killAllowance) {
    return { reason: 'more kills than the run was long enough for' };
  }
  if (score > durationSeconds * LIMITS.maxScorePerSecond + LIMITS.scoreAllowance) {
    return { reason: 'score is higher than the run was long enough for' };
  }
  if (coins > kills * LIMITS.maxCoinsPerKill + LIMITS.coinAllowance) {
    return { reason: 'more coins than the kills could have paid' };
  }
  const name = typeof input.displayName === 'string' ? input.displayName : '';
  return {
    result: {
      runId,
      // Letters, digits, spaces, dashes, and underscores only: the name is shown to other players.
      displayName: name.replace(/[^A-Za-z0-9 _-]/g, '').slice(0, 24) || 'Player',
      score: Math.floor(score),
      kills: Math.floor(kills),
      coins: Math.floor(coins),
      durationSeconds,
      outcome: input.outcome === 'survived' ? 'survived' : 'defeated',
      configVersion:
        typeof input.configVersion === 'string' ? input.configVersion.slice(0, 32) : '',
      seed: isCount(input.seed) ? Math.floor(input.seed) : 0,
      flags: textMap(input.flags),
      experiments: textMap(input.experiments),
    },
  };
}

function playerStats(
  nk: nkruntime.Nakama,
  playerId: string,
): { runs: number; kills: number; best_score: number } {
  const row = nk.sqlQuery('SELECT runs, kills, best_score FROM player_stats WHERE player_id = $1', [
    playerId,
  ])[0];
  return {
    runs: Number(row?.runs ?? 0),
    kills: Number(row?.kills ?? 0),
    best_score: Number(row?.best_score ?? 0),
  };
}

interface RunCompleted {
  playerId: string;
  run: RunResult;
  stats: { runs: number; kills: number; best_score: number };
}

/**
 * Handlers for things that happen on the server, by event name. Each runs on
 * its own: one that throws is logged and counted, and the rest still run.
 */
type Handler = (
  nk: nkruntime.Nakama,
  settings: Settings,
  event: RunCompleted,
  rewards: Reward[],
) => void;

const RUN_COMPLETED_HANDLERS: { name: string; run: Handler }[] = [
  { name: 'achievements', run: grantAchievements },
  { name: 'event_scores', run: recordEventScores },
];

function rpcSubmitResult(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string,
): string {
  if (!ctx.userId) {
    return JSON.stringify({ accepted: false, reason: 'sign in first' });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return JSON.stringify({ accepted: false, reason: 'payload is not JSON' });
  }
  const checked = validateRunResult(parsed);
  if (!checked.result) {
    logger.warn('refused run from %s: %s', ctx.userId, checked.reason);
    count(nk, 'arena_runs_submitted', { result: 'refused' });
    return JSON.stringify({ accepted: false, reason: checked.reason });
  }
  const settings = begin(nk, 'submit_result');
  const playerId = ctx.userId;
  const run = checked.result;
  // The run id is the idempotency key: sending the same run twice records it once.
  const inserted = nk.sqlExec(
    `INSERT INTO run_results
       (run_id, player_id, display_name, score, kills, coins, duration_seconds, outcome,
        config_version, seed, flags, experiments)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb)
     ON CONFLICT (run_id) DO NOTHING`,
    [
      run.runId,
      playerId,
      run.displayName,
      run.score,
      run.kills,
      run.coins,
      run.durationSeconds,
      run.outcome,
      run.configVersion,
      run.seed,
      JSON.stringify(run.flags),
      JSON.stringify(run.experiments),
    ],
  );
  const duplicate = inserted.rowsAffected === 0;
  count(nk, 'arena_runs_submitted', { result: duplicate ? 'duplicate' : 'accepted' });
  // "best" keeps the highest score, so a repeat or a worse run changes nothing.
  const record = nk.leaderboardRecordWrite(LEADERBOARD_ID, playerId, run.displayName, run.score);

  // The run's coins. Keyed by the run, so a repeat of the same run pays once.
  let coinsFailed = false;
  if (run.coins > 0) {
    const paid = ledgerApply(nk, settings, {
      transactionId: `run:${run.runId}`,
      playerId,
      amount: run.coins,
      reason: 'run_reward',
      reference: run.runId,
    });
    coinsFailed = !paid.applied;
    if (coinsFailed) {
      count(nk, 'arena_reward_failures', { reason: 'run_reward' });
      logger.error('run %s: coins were not added: %s', run.runId, paid.reason);
    }
  }

  const rewards: Reward[] = [];
  if (!duplicate) {
    nk.sqlExec(
      `INSERT INTO player_stats (player_id, runs, kills, best_score) VALUES ($1, 1, $2, $3)
       ON CONFLICT (player_id) DO UPDATE SET
         runs = player_stats.runs + 1,
         kills = player_stats.kills + EXCLUDED.kills,
         best_score = GREATEST(player_stats.best_score, EXCLUDED.best_score),
         updated_at = now()`,
      [playerId, run.kills, run.score],
    );
  }
  // Handlers also run for a repeated run: each is safe to repeat, and a
  // reward that failed the first time gets another chance.
  const event: RunCompleted = { playerId, run, stats: playerStats(nk, playerId) };
  RUN_COMPLETED_HANDLERS.forEach((handler) => {
    try {
      handler.run(nk, settings, event, rewards);
    } catch (error) {
      count(nk, 'arena_reward_failures', { reason: handler.name });
      logger.error('handler %s failed for run %s: %s', handler.name, run.runId, String(error));
    }
  });
  closeEndedEvents(nk, logger, settings);
  reportRewards(ctx, logger, nk);

  return JSON.stringify({
    accepted: true,
    duplicate,
    best: record.score,
    rank: record.rank,
    balance: balanceOf(nk, playerId),
    coinsSaved: !coinsFailed,
    rewards,
  });
}
