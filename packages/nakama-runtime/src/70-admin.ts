// RPCs for whoever runs the sandbox.
//
// These answer only to a call with no player session: the Nakama Console's API
// Explorer, or a server-to-server call with the runtime HTTP key. A player's
// game always has a session, so it can never call them.

function adminOnly(ctx: nkruntime.Context): string | undefined {
  return ctx.userId ? JSON.stringify({ ok: false, reason: 'not available to players' }) : undefined;
}

/** Reads the sandbox clock, moves it forward, or puts it back to the real time. */
function rpcAdminClock(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string,
): string {
  const refused = adminOnly(ctx);
  if (refused) {
    return refused;
  }
  const input = parsePayload(payload) ?? {};
  const before = readSettings(nk);
  if (input.reset === true) {
    writeSetting(nk, CLOCK_SETTING, 0);
  } else if (input.advanceSeconds !== undefined) {
    const by = input.advanceSeconds;
    // Forward only, and at most a year at a time: time that has passed has
    // paid out rewards and closed events, which cannot be taken back.
    if (typeof by !== 'number' || !isFinite(by) || by <= 0 || by > 366 * 86400) {
      return JSON.stringify({ ok: false, reason: 'advanceSeconds must be between 1 and 31622400' });
    }
    writeSetting(nk, CLOCK_SETTING, before.offsetSeconds + Math.floor(by));
  }
  const settings = readSettings(nk);
  const closed = closeEndedEvents(nk, logger, settings);
  reportRewards(ctx, logger, nk);
  if (settings.offsetSeconds !== before.offsetSeconds) {
    logger.info(
      'sandbox clock is now %s (offset %d s)',
      settings.now.toISOString(),
      settings.offsetSeconds,
    );
  }
  return JSON.stringify({
    ok: true,
    now: settings.now.toISOString(),
    offsetSeconds: settings.offsetSeconds,
    closedEvents: closed,
  });
}

/** Reads the fault switches, sets some, or clears them all. */
function rpcAdminFaults(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string,
): string {
  const refused = adminOnly(ctx);
  if (refused) {
    return refused;
  }
  const input = parsePayload(payload) ?? {};
  if (input.clear === true) {
    nk.sqlExec("DELETE FROM sandbox_settings WHERE name LIKE 'fault.%'");
    logger.warn('all faults cleared');
  }
  const set =
    input.set && typeof input.set === 'object' ? (input.set as Record<string, unknown>) : {};
  let problem: string | undefined;
  Object.keys(set).forEach((name) => {
    const limit = FAULTS[name];
    const value = set[name];
    if (
      limit === undefined ||
      typeof value !== 'number' ||
      !isFinite(value) ||
      value < 0 ||
      value > limit
    ) {
      problem = `${name}: not a fault, or its value is out of range`;
      return;
    }
    writeSetting(nk, `fault.${name}`, value);
    logger.warn('fault %s set to %s', name, String(value));
  });
  if (problem) {
    return JSON.stringify({ ok: false, reason: problem, available: FAULTS });
  }
  return JSON.stringify({ ok: true, faults: readSettings(nk).faults, available: FAULTS });
}

/** Creates a live event that starts and ends relative to the sandbox clock. */
function rpcAdminEvent(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string,
): string {
  const refused = adminOnly(ctx);
  if (refused) {
    return refused;
  }
  const input = parsePayload(payload) ?? {};
  const eventId = typeof input.eventId === 'string' ? input.eventId : '';
  if (!/^[a-z0-9-]{3,40}$/.test(eventId)) {
    return JSON.stringify({
      ok: false,
      reason: 'eventId must be 3 to 40 lower-case letters, digits, or dashes',
    });
  }
  const seconds = (value: unknown, fallback: number, max: number): number =>
    typeof value === 'number' && isFinite(value) && value >= 0
      ? Math.min(max, Math.floor(value))
      : fallback;
  const startsIn = seconds(input.startsInSeconds, 0, 366 * 86400);
  const duration = Math.max(60, seconds(input.durationSeconds, 600, 366 * 86400));
  const settings = readSettings(nk);
  const startsAt = new Date(settings.now.getTime() + startsIn * 1000);
  const created = createEvent(nk, {
    eventId,
    name:
      (typeof input.name === 'string' ? input.name : eventId)
        .replace(/[^A-Za-z0-9 _-]/g, '')
        .slice(0, 40) || eventId,
    startsAt,
    endsAt: new Date(startsAt.getTime() + duration * 1000),
    minRuns: seconds(input.minRuns, 0, 1000),
    prizes: parsePrizes(input.prizes ?? { ranks: [100, 60, 40], participation: 10 }),
  });
  if (created) {
    logger.info('event %s created', eventId);
  }
  return JSON.stringify(
    created ? { ok: true, eventId } : { ok: false, reason: 'an event with that id exists' },
  );
}

/** Gives a player coins, or takes them, with a reason. Applied once per transaction id. */
function rpcAdminGrant(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string,
): string {
  const refused = adminOnly(ctx);
  if (refused) {
    return refused;
  }
  const input = parsePayload(payload) ?? {};
  const playerId = typeof input.playerId === 'string' ? input.playerId : '';
  const transactionId = typeof input.transactionId === 'string' ? input.transactionId : '';
  if (!/^[0-9a-f-]{36}$/.test(playerId) || !/^[A-Za-z0-9-]{8,64}$/.test(transactionId)) {
    return JSON.stringify({
      ok: false,
      reason: 'playerId (a Nakama user id) and transactionId (8 to 64 characters) are required',
    });
  }
  if (typeof input.amount !== 'number') {
    return JSON.stringify({ ok: false, reason: 'amount must be a number' });
  }
  const outcome = ledgerApply(nk, readSettings(nk), {
    transactionId: `admin:${transactionId}`,
    playerId,
    amount: input.amount,
    reason: 'admin_grant',
    reference: (typeof input.note === 'string' ? input.note : '')
      .replace(/[^A-Za-z0-9 _-]/g, '')
      .slice(0, 60),
  });
  reportRewards(ctx, logger, nk);
  logger.info(
    'admin grant %s for %s: applied=%s',
    transactionId,
    playerId,
    String(outcome.applied),
  );
  return JSON.stringify({
    ok: outcome.applied,
    duplicate: outcome.duplicate,
    balance: outcome.balance,
    reason: outcome.reason,
  });
}

/**
 * What a scheduler calls every few seconds: closes the events that have ended
 * and reports the rewards that have not been reported. Without it both would
 * wait for the next player to call something.
 */
function rpcAdminTick(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
): string {
  const refused = adminOnly(ctx);
  if (refused) {
    return refused;
  }
  const settings = readSettings(nk);
  const closed = closeEndedEvents(nk, logger, settings);
  reportRewards(ctx, logger, nk);
  return JSON.stringify({ ok: true, now: settings.now.toISOString(), closedEvents: closed });
}

/** Every table this module keeps. */
const MODULE_TABLES = [
  'coin_ledger',
  'player_stats',
  'player_items',
  'event_entries',
  'live_events',
  'run_results',
  'sandbox_settings',
];

/**
 * Puts the game server back to how a new sandbox starts: no players, no runs,
 * no coins, the clock at the real time, no faults, and the two starting events.
 */
function rpcAdminReset(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
): string {
  const refused = adminOnly(ctx);
  if (refused) {
    return refused;
  }
  const boards = nk
    .sqlQuery('SELECT event_id FROM live_events')
    .map((row) => eventBoard(String(row.event_id)));
  boards.concat([LEADERBOARD_ID]).forEach((board) => {
    try {
      nk.leaderboardDelete(board);
    } catch (error) {
      logger.warn('leaderboard %s was not deleted: %s', board, String(error));
    }
  });
  // Every account but Nakama's own system user.
  const players = nk.sqlQuery(
    "SELECT id FROM users WHERE id <> '00000000-0000-0000-0000-000000000000'",
  );
  players.forEach((row) => {
    nk.accountDeleteId(String(row.id), false);
  });
  nk.sqlExec(`TRUNCATE ${MODULE_TABLES.join(', ')}`);
  nk.leaderboardCreate(LEADERBOARD_ID, true, 'descending', 'best');
  createStartingEvents(nk);
  logger.warn('the game server was reset: %d players removed', players.length);
  return JSON.stringify({ ok: true, playersRemoved: players.length });
}

/**
 * The game server's state in a form that reads the same on every sandbox:
 * players by the id their game signed in with, never by Nakama's own random
 * ids, and no times. After the same reset, seed, and actions, two sandboxes
 * give the same answer.
 */
function rpcAdminState(
  ctx: nkruntime.Context,
  _logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
): string {
  const refused = adminOnly(ctx);
  if (refused) {
    return refused;
  }
  const settings = readSettings(nk);
  // The id a player's game signed in with.
  const device: Record<string, string> = {};
  nk.sqlQuery('SELECT user_id, id FROM user_device ORDER BY id').forEach((row) => {
    device[String(row.user_id)] = String(row.id);
  });
  const name = (userId: string): string => device[userId] ?? userId;
  const players = Object.keys(device)
    .map((userId) => {
      const stats = playerStats(nk, userId);
      return {
        player: name(userId),
        coins: balanceOf(nk, userId),
        runs: stats.runs,
        kills: stats.kills,
        bestScore: stats.best_score,
        items: itemsOf(nk, userId),
      };
    })
    .sort((a, b) => (a.player < b.player ? -1 : 1))
    .slice(0, 500);
  const ledger: Record<string, { entries: number; coins: number }> = {};
  nk.sqlQuery(
    `SELECT reason, count(*) AS entries, sum(amount) AS coins FROM coin_ledger
      WHERE status = 'applied' GROUP BY reason ORDER BY reason`,
  ).forEach((row) => {
    ledger[String(row.reason)] = { entries: Number(row.entries), coins: Number(row.coins) };
  });
  const nowMs = settings.now.getTime();
  const events = nk
    .sqlQuery(
      `SELECT event_id, name, min_runs, (closed_at IS NOT NULL) AS closed,
              ${isoColumn('starts_at', 'starts_at')}, ${isoColumn('ends_at', 'ends_at')}
         FROM live_events ORDER BY event_id`,
    )
    .map((row) => {
      const eventId = String(row.event_id);
      const records = nk.leaderboardRecordsList(eventBoard(eventId), [], 100).records || [];
      return {
        eventId,
        name: String(row.name),
        status:
          nowMs < new Date(String(row.starts_at)).getTime()
            ? 'upcoming'
            : nowMs < new Date(String(row.ends_at)).getTime()
              ? 'active'
              : 'ended',
        closed: row.closed === true,
        joined: nk
          .sqlQuery('SELECT player_id FROM event_entries WHERE event_id = $1', [eventId])
          .map((entry) => name(String(entry.player_id)))
          .sort(),
        ranking: records.map((record, index) => ({
          rank: index + 1,
          player: name(record.ownerId),
          score: record.score,
        })),
      };
    });
  return JSON.stringify({
    ok: true,
    clockOffsetSeconds: settings.offsetSeconds,
    faults: settings.faults,
    players,
    ledger,
    events,
  });
}
