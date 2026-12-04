// Arena Quest's server code. Nakama loads this file and calls InitModule.
//
// Nakama's JavaScript runtime wants one plain script with global functions, so
// the files in this folder have no imports or exports. `tsc` compiles each, and
// the build joins them in the order of their names into the one file Nakama
// loads. This file is last: it registers what the others define.
//
// What it does:
//
// - Runs. A player's game reports the result of a run through `submit_result`.
//   The server checks that the result is possible, records it once, and
//   updates the leaderboard. The game never writes scores itself.
// - Coins. The server keeps every player's balance in their Nakama wallet and
//   every change to it in the `coin_ledger` table. Coins are only ever added
//   by the server: for an accepted run, a reward, or an event prize.
// - Rewards. A daily reward, achievements, and event prizes, each granted once.
// - Live events. Time-limited competitions with their own leaderboard.
// - The sandbox clock. The server's idea of "now" can be moved forward, so a
//   week-long event or tomorrow's daily reward can be tried without waiting.
// - Faults. Switches that make this code slow or failing on purpose.
// - Reporting. Every reward is also sent to the event collector, so the
//   analytics data has the coins the server gave out, not only what the game
//   says it earned.

/**
 * A new sandbox starts with two events: a short one to try out, and a
 * week-long one that needs the clock moved to see its end.
 */
function createStartingEvents(nk: nkruntime.Nakama): void {
  const now = readSettings(nk).now;
  createEvent(nk, {
    eventId: 'sprint',
    name: 'Ten-minute sprint',
    startsAt: now,
    endsAt: new Date(now.getTime() + 10 * 60 * 1000),
    minRuns: 0,
    prizes: { ranks: [100, 60, 40], participation: 10 },
  });
  createEvent(nk, {
    eventId: 'weekly-arena',
    name: 'Weekly arena',
    startsAt: now,
    endsAt: new Date(now.getTime() + 7 * 86400 * 1000),
    minRuns: 1,
    prizes: { ranks: [500, 300, 200], participation: 50 },
  });
}

// Nakama calls this once at start-up. It finds the function by its name.
function InitModule(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  initializer: nkruntime.Initializer,
): void {
  nk.sqlExec(
    `CREATE TABLE IF NOT EXISTS run_results (
       run_id           text PRIMARY KEY,
       player_id        text NOT NULL,
       display_name     text NOT NULL,
       score            integer NOT NULL,
       kills            integer NOT NULL,
       coins            integer NOT NULL,
       duration_seconds real NOT NULL,
       outcome          text NOT NULL,
       config_version   text NOT NULL,
       seed             bigint NOT NULL,
       flags            jsonb NOT NULL DEFAULT '{}',
       experiments      jsonb NOT NULL DEFAULT '{}',
       created_at       timestamptz NOT NULL DEFAULT now()
     )`,
  );
  nk.sqlExec('CREATE INDEX IF NOT EXISTS run_results_created_at ON run_results (created_at)');
  // Only the server may write scores (authoritative), highest first, best score kept.
  nk.leaderboardCreate(LEADERBOARD_ID, true, 'descending', 'best');

  nk.sqlExec(
    `CREATE TABLE IF NOT EXISTS sandbox_settings (
       name  text PRIMARY KEY,
       value text NOT NULL
     )`,
  );
  // Every change to a player's coins. transaction_id is the idempotency key.
  // created_at is the real time; game_time is the sandbox clock's. reported
  // says whether a reward has been sent to the event collector.
  nk.sqlExec(
    `CREATE TABLE IF NOT EXISTS coin_ledger (
       transaction_id text PRIMARY KEY,
       player_id      text NOT NULL,
       amount         integer NOT NULL,
       reason         text NOT NULL,
       reference      text NOT NULL DEFAULT '',
       status         text NOT NULL DEFAULT 'pending',
       balance_after  bigint,
       created_at     timestamptz NOT NULL DEFAULT now(),
       game_time      timestamptz NOT NULL DEFAULT now(),
       reported       boolean NOT NULL DEFAULT false
     )`,
  );
  nk.sqlExec(
    'ALTER TABLE coin_ledger ADD COLUMN IF NOT EXISTS reported boolean NOT NULL DEFAULT false',
  );
  nk.sqlExec(
    'CREATE INDEX IF NOT EXISTS coin_ledger_player ON coin_ledger (player_id, created_at)',
  );
  nk.sqlExec(
    `CREATE TABLE IF NOT EXISTS player_stats (
       player_id  text PRIMARY KEY,
       runs       integer NOT NULL DEFAULT 0,
       kills      bigint NOT NULL DEFAULT 0,
       best_score integer NOT NULL DEFAULT 0,
       updated_at timestamptz NOT NULL DEFAULT now()
     )`,
  );
  nk.sqlExec(
    `CREATE TABLE IF NOT EXISTS live_events (
       event_id  text PRIMARY KEY,
       name      text NOT NULL,
       starts_at timestamptz NOT NULL,
       ends_at   timestamptz NOT NULL,
       min_runs  integer NOT NULL DEFAULT 0,
       prizes    jsonb NOT NULL DEFAULT '{}',
       closed_at timestamptz
     )`,
  );
  nk.sqlExec(
    `CREATE TABLE IF NOT EXISTS event_entries (
       event_id  text NOT NULL,
       player_id text NOT NULL,
       joined_at timestamptz NOT NULL,
       PRIMARY KEY (event_id, player_id)
     )`,
  );
  nk.sqlExec(
    `CREATE TABLE IF NOT EXISTS player_items (
       player_id text NOT NULL,
       item      text NOT NULL,
       level     integer NOT NULL DEFAULT 1,
       PRIMARY KEY (player_id, item)
     )`,
  );
  createStartingEvents(nk);

  initializer.registerRpc('submit_result', rpcSubmitResult);
  initializer.registerRpc('wallet', rpcWallet);
  initializer.registerRpc('spend', rpcSpend);
  initializer.registerRpc('claim_daily_reward', rpcClaimDailyReward);
  initializer.registerRpc('list_events', rpcListEvents);
  initializer.registerRpc('join_event', rpcJoinEvent);
  initializer.registerRpc('admin_clock', rpcAdminClock);
  initializer.registerRpc('admin_faults', rpcAdminFaults);
  initializer.registerRpc('admin_event', rpcAdminEvent);
  initializer.registerRpc('admin_grant', rpcAdminGrant);
  initializer.registerRpc('admin_tick', rpcAdminTick);
  initializer.registerRpc('admin_reset', rpcAdminReset);
  initializer.registerRpc('admin_state', rpcAdminState);
  logger.info('arena quest module loaded');
}
