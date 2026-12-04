// Live events: time-limited competitions with their own leaderboard and prizes.

interface Prizes {
  /** Coins for first place, second place, and so on. */
  ranks: number[];
  /** Coins for everyone else who posted a score. */
  participation: number;
}

function eventBoard(eventId: string): string {
  return `event_${eventId}`;
}

function parsePrizes(raw: unknown): Prizes {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      value = null;
    }
  }
  const source = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const amount = (input: unknown): number =>
    typeof input === 'number' && isFinite(input)
      ? Math.min(100000, Math.max(0, Math.floor(input)))
      : 0;
  return {
    ranks: Array.isArray(source.ranks) ? source.ranks.slice(0, 10).map(amount) : [],
    participation: amount(source.participation),
  };
}

function createEvent(
  nk: nkruntime.Nakama,
  event: {
    eventId: string;
    name: string;
    startsAt: Date;
    endsAt: Date;
    minRuns: number;
    prizes: Prizes;
  },
): boolean {
  const created = nk.sqlExec(
    `INSERT INTO live_events (event_id, name, starts_at, ends_at, min_runs, prizes)
     VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5, $6::jsonb)
     ON CONFLICT (event_id) DO NOTHING`,
    [
      event.eventId,
      event.name,
      event.startsAt.toISOString(),
      event.endsAt.toISOString(),
      event.minRuns,
      JSON.stringify(event.prizes),
    ],
  );
  // Only the server may write scores; a player's best score in the event counts.
  nk.leaderboardCreate(eventBoard(event.eventId), true, 'descending', 'best');
  return created.rowsAffected > 0;
}

/**
 * Pays out every event that has ended and not been closed yet. Ranks come
 * from the event's leaderboard; each prize is one ledger entry keyed by event
 * and player, so closing twice pays once.
 */
function closeEndedEvents(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  settings: Settings,
): string[] {
  const closed: string[] = [];
  nk.sqlQuery(
    'SELECT event_id, prizes::text AS prizes FROM live_events WHERE ends_at <= $1::timestamptz AND closed_at IS NULL ORDER BY ends_at',
    [settings.now.toISOString()],
  ).forEach((row) => {
    const eventId = String(row.event_id);
    const prizes = parsePrizes(row.prizes);
    const records = nk.leaderboardRecordsList(eventBoard(eventId), [], 100).records || [];
    let failed = false;
    records.forEach((record, index) => {
      const coins = index < prizes.ranks.length ? (prizes.ranks[index] ?? 0) : prizes.participation;
      if (coins <= 0) {
        return;
      }
      const outcome = ledgerApply(nk, settings, {
        transactionId: `event:${eventId}:${record.ownerId}`,
        playerId: record.ownerId,
        amount: coins,
        reason: 'event_prize',
        reference: `${eventId}#${String(index + 1)}`,
      });
      if (outcome.applied && !outcome.duplicate) {
        count(nk, 'arena_rewards_granted', { reason: 'event_prize' });
      } else if (!outcome.applied) {
        failed = true;
        count(nk, 'arena_reward_failures', { reason: 'event_prize' });
        logger.error(
          'event %s: prize for %s was not paid: %s',
          eventId,
          record.ownerId,
          outcome.reason,
        );
      }
    });
    // An event with an unpaid prize stays open, and is tried again next time.
    if (!failed) {
      nk.sqlExec('UPDATE live_events SET closed_at = $2::timestamptz WHERE event_id = $1', [
        eventId,
        settings.now.toISOString(),
      ]);
      closed.push(eventId);
      logger.info('event %s closed, %d players ranked', eventId, records.length);
    }
  });
  return closed;
}

function recordEventScores(nk: nkruntime.Nakama, settings: Settings, event: RunCompleted): void {
  nk.sqlQuery(
    `SELECT e.event_id FROM live_events e
       JOIN event_entries j ON j.event_id = e.event_id AND j.player_id = $1
      WHERE e.starts_at <= $2::timestamptz AND e.ends_at > $2::timestamptz AND e.closed_at IS NULL`,
    [event.playerId, settings.now.toISOString()],
  ).forEach((row) => {
    nk.leaderboardRecordWrite(
      eventBoard(String(row.event_id)),
      event.playerId,
      event.run.displayName,
      event.run.score,
    );
  });
}

function rpcListEvents(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
): string {
  if (!ctx.userId) {
    return JSON.stringify({ ok: false, reason: 'sign in first' });
  }
  const playerId = ctx.userId;
  const settings = begin(nk, 'list_events');
  if (closeEndedEvents(nk, logger, settings).length > 0) {
    reportRewards(ctx, logger, nk);
  }
  const stats = playerStats(nk, playerId);
  const nowMs = settings.now.getTime();
  const events = nk
    .sqlQuery(
      `SELECT e.event_id, e.name, e.min_runs, e.prizes::text AS prizes,
              ${isoColumn('e.starts_at', 'starts_at')}, ${isoColumn('e.ends_at', 'ends_at')},
              (j.player_id IS NOT NULL) AS joined,
              (SELECT count(*) FROM event_entries x WHERE x.event_id = e.event_id) AS players
         FROM live_events e
         LEFT JOIN event_entries j ON j.event_id = e.event_id AND j.player_id = $1
        WHERE e.ends_at > $2::timestamptz - interval '7 days'
        ORDER BY e.ends_at`,
      [playerId, settings.now.toISOString()],
    )
    .map((row) => {
      const eventId = String(row.event_id);
      const startsAt = new Date(String(row.starts_at));
      const endsAt = new Date(String(row.ends_at));
      const joined = row.joined === true;
      let rank: number | undefined;
      let score: number | undefined;
      if (joined) {
        // The place is counted from the top of the board: the rank Nakama
        // reports for a record just written can still be 0.
        const board = nk.leaderboardRecordsList(eventBoard(eventId), [playerId], 100);
        const place = (board.records || []).map((record) => record.ownerId).indexOf(playerId);
        const own = place >= 0 ? (board.records || [])[place] : (board.ownerRecords || [])[0];
        if (own) {
          score = own.score;
          if (place >= 0) {
            rank = place + 1;
          } else if (own.rank > 0) {
            rank = own.rank;
          }
        }
      }
      const minRuns = Number(row.min_runs);
      return {
        eventId,
        name: String(row.name),
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        status:
          nowMs < startsAt.getTime() ? 'upcoming' : nowMs < endsAt.getTime() ? 'active' : 'ended',
        minRuns,
        eligible: stats.runs >= minRuns,
        prizes: parsePrizes(row.prizes),
        players: Number(row.players),
        joined,
        ...(rank === undefined ? {} : { rank }),
        ...(score === undefined ? {} : { score }),
      };
    });
  return JSON.stringify({ ok: true, now: settings.now.toISOString(), events });
}

function rpcJoinEvent(
  ctx: nkruntime.Context,
  _logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string,
): string {
  if (!ctx.userId) {
    return JSON.stringify({ ok: false, reason: 'sign in first' });
  }
  const input = parsePayload(payload);
  const eventId = input && typeof input.eventId === 'string' ? input.eventId : '';
  const settings = begin(nk, 'join_event');
  const row = nk.sqlQuery(
    `SELECT ${isoColumn('starts_at', 'starts_at')}, ${isoColumn('ends_at', 'ends_at')}, min_runs
       FROM live_events WHERE event_id = $1`,
    [eventId],
  )[0];
  if (!row) {
    return JSON.stringify({ ok: false, reason: 'no such event' });
  }
  const nowMs = settings.now.getTime();
  if (nowMs >= new Date(String(row.ends_at)).getTime()) {
    return JSON.stringify({ ok: false, reason: 'the event has ended' });
  }
  if (nowMs < new Date(String(row.starts_at)).getTime()) {
    return JSON.stringify({ ok: false, reason: 'the event has not started' });
  }
  const minRuns = Number(row.min_runs);
  if (playerStats(nk, ctx.userId).runs < minRuns) {
    return JSON.stringify({
      ok: false,
      reason: `play ${String(minRuns)} run${minRuns === 1 ? '' : 's'} first`,
    });
  }
  const joined = nk.sqlExec(
    `INSERT INTO event_entries (event_id, player_id, joined_at) VALUES ($1, $2, $3::timestamptz)
     ON CONFLICT (event_id, player_id) DO NOTHING`,
    [eventId, ctx.userId, settings.now.toISOString()],
  );
  if (joined.rowsAffected > 0) {
    count(nk, 'arena_event_joins', {});
  }
  return JSON.stringify({ ok: true, alreadyJoined: joined.rowsAffected === 0 });
}
