// Rewards: the daily reward, achievements, and reporting every reward to the
// event collector. Event prizes are paid in 50-events.ts.

/** The three reward policies. Change the numbers here to rebalance them. */
const REWARDS = {
  /** Once per day of the sandbox clock (UTC). */
  daily: { coins: 100 },
  /** Once per player, when their lifetime totals first reach the threshold. */
  achievements: [
    { id: 'first_10_kills', title: 'First ten kills', stat: 'kills', threshold: 10, coins: 50 },
    { id: 'five_runs', title: 'Five runs played', stat: 'runs', threshold: 5, coins: 100 },
    {
      id: 'score_5000',
      title: 'A score of 5,000',
      stat: 'best_score',
      threshold: 5000,
      coins: 150,
    },
  ],
  /** Event prizes are part of each event: see `live_events.prizes`. */
};

interface Reward {
  id: string;
  title: string;
  coins: number;
}

function grantAchievements(
  nk: nkruntime.Nakama,
  settings: Settings,
  event: RunCompleted,
  rewards: Reward[],
): void {
  REWARDS.achievements.forEach((achievement) => {
    const reached = (event.stats as Record<string, number>)[achievement.stat] ?? 0;
    if (reached < achievement.threshold) {
      return;
    }
    const outcome = ledgerApply(nk, settings, {
      transactionId: `achievement:${achievement.id}:${event.playerId}`,
      playerId: event.playerId,
      amount: achievement.coins,
      reason: 'achievement',
      reference: achievement.id,
    });
    if (outcome.applied && !outcome.duplicate) {
      rewards.push({ id: achievement.id, title: achievement.title, coins: achievement.coins });
      count(nk, 'arena_rewards_granted', { reason: 'achievement' });
    } else if (!outcome.applied && !outcome.duplicate) {
      throw new Error(`achievement ${achievement.id} was not granted: ${outcome.reason ?? ''}`);
    }
  });
}

function rpcClaimDailyReward(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
): string {
  if (!ctx.userId) {
    return JSON.stringify({ ok: false, reason: 'sign in first' });
  }
  const settings = begin(nk, 'claim_daily_reward');
  const day = settings.now.toISOString().slice(0, 10);
  const outcome = ledgerApply(nk, settings, {
    transactionId: `daily:${ctx.userId}:${day}`,
    playerId: ctx.userId,
    amount: REWARDS.daily.coins,
    reason: 'daily_reward',
    reference: day,
  });
  if (outcome.applied && !outcome.duplicate) {
    count(nk, 'arena_rewards_granted', { reason: 'daily_reward' });
  } else if (!outcome.applied) {
    count(nk, 'arena_reward_failures', { reason: 'daily_reward' });
  }
  reportRewards(ctx, logger, nk);
  const next = new Date(`${day}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return JSON.stringify({
    ok: outcome.applied,
    // False when today's reward had already been claimed.
    granted: outcome.applied && !outcome.duplicate,
    coins: REWARDS.daily.coins,
    balance: outcome.balance,
    nextClaimAt: next.toISOString(),
    ...(outcome.applied ? {} : { reason: outcome.reason }),
  });
}

/** Ledger entries with these reasons are rewards. A run's own coins are in the round's events. */
const REPORTED_REASONS = "'achievement', 'daily_reward', 'event_prize', 'admin_grant'";

/**
 * Sends the rewards that have not been reported yet to the event collector,
 * as `reward_granted` events. The ledger is the outbox: an entry is marked
 * reported only once the collector has answered, so a collector that was
 * down gets the events on a later call. It may then get one twice, which is
 * harmless: the event id is the ledger's transaction id, and the collector
 * stores each id once.
 *
 * Without an event collector in the sandbox the call fails and nothing is
 * marked, which costs a few milliseconds and changes nothing else.
 */
function reportRewards(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
): void {
  const url = ctx.env ? ctx.env.COLLECTOR_URL : undefined;
  const key = ctx.env ? ctx.env.COLLECTOR_SERVER_KEY : undefined;
  if (!url || !key) {
    return;
  }
  try {
    const rows = nk.sqlQuery(
      `SELECT transaction_id, player_id, amount, reason, reference,
              ${isoColumn('created_at', 'created_at')}
         FROM coin_ledger
        WHERE status = 'applied' AND reported = false AND amount > 0
          AND reason IN (${REPORTED_REASONS})
        ORDER BY created_at LIMIT 100`,
    );
    if (rows.length === 0) {
      return;
    }
    const devices: Record<string, string> = {};
    const events = rows.map((row) => {
      const userId = String(row.player_id);
      // The analytics data knows a player by the id their game signed in
      // with, which is the account's device id.
      if (devices[userId] === undefined) {
        const account = nk.accountGetId(userId);
        const device = account.devices && account.devices[0] ? account.devices[0].id : '';
        devices[userId] = /^[A-Za-z0-9_-]{4,64}$/.test(device) ? device : userId;
      }
      return {
        eventId: `reward:${String(row.transaction_id)}`.slice(0, 96),
        schemaVersion: 1,
        eventType: 'reward_granted',
        // The real time, as for every other event. The sandbox clock's time
        // is in the ledger.
        occurredAt: String(row.created_at),
        playerId: devices[userId],
        source: 'server',
        properties: {
          rewardId: String(row.reference || row.reason),
          reason: String(row.reason),
          coins: Number(row.amount),
        },
      };
    });
    const response = nk.httpRequest(
      url,
      'post',
      { 'content-type': 'application/json', 'x-server-key': key },
      JSON.stringify({ events }),
      1500,
    );
    if (response.code !== 200) {
      logger.warn('rewards were not reported: the event collector answered %d', response.code);
      return;
    }
    nk.sqlExec(
      `UPDATE coin_ledger SET reported = true
        WHERE transaction_id IN (SELECT jsonb_array_elements_text($1::jsonb))`,
      [JSON.stringify(rows.map((row) => String(row.transaction_id)))],
    );
    count(nk, 'arena_rewards_reported', {}, rows.length);
  } catch (error) {
    // No collector in this sandbox, or it is not answering. Tried again next time.
    logger.debug('rewards not reported yet: %s', String(error));
  }
}
