// Coins. The server keeps every player's balance in their Nakama wallet, and
// every change to it in the coin_ledger table.

const COIN = 'coins';

const MAX_TRANSACTION = 1000000;

interface LedgerOutcome {
  /** True when the change is in the wallet, now or from an earlier identical request. */
  applied: boolean;
  /** True when this transaction id had been seen before. Nothing was changed again. */
  duplicate: boolean;
  balance: number;
  reason?: string;
}

function balanceOf(nk: nkruntime.Nakama, playerId: string): number {
  try {
    // Nakama hands the wallet over as an object; older versions as JSON text.
    const raw: unknown = nk.accountGetId(playerId).wallet;
    const wallet: unknown = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw;
    const coins =
      wallet && typeof wallet === 'object' ? (wallet as Record<string, unknown>)[COIN] : 0;
    return typeof coins === 'number' ? coins : 0;
  } catch {
    return 0;
  }
}

/**
 * The only way coins change. The transaction id is the idempotency key: the
 * row is claimed first, so the same id sent twice changes the wallet once.
 * A negative amount is a spend, and is refused when the balance is too low.
 */
function ledgerApply(
  nk: nkruntime.Nakama,
  settings: Settings,
  entry: {
    transactionId: string;
    playerId: string;
    amount: number;
    reason: string;
    reference: string;
  },
): LedgerOutcome {
  const amount = Math.trunc(entry.amount);
  if (!isFinite(amount) || amount === 0 || Math.abs(amount) > MAX_TRANSACTION) {
    return {
      applied: false,
      duplicate: false,
      balance: balanceOf(nk, entry.playerId),
      reason: 'amount is out of range',
    };
  }
  const claimed = nk.sqlExec(
    `INSERT INTO coin_ledger (transaction_id, player_id, amount, reason, reference, status, game_time)
     VALUES ($1, $2, $3, $4, $5, 'pending', $6::timestamptz)
     ON CONFLICT (transaction_id) DO NOTHING`,
    [
      entry.transactionId,
      entry.playerId,
      amount,
      entry.reason,
      entry.reference,
      settings.now.toISOString(),
    ],
  );
  if (claimed.rowsAffected === 0) {
    const rows = nk.sqlQuery('SELECT status FROM coin_ledger WHERE transaction_id = $1', [
      entry.transactionId,
    ]);
    return {
      applied: rows.length > 0 && rows[0]?.status === 'applied',
      duplicate: true,
      balance: balanceOf(nk, entry.playerId),
    };
  }
  try {
    if (Math.random() < (settings.faults.reward_failure_rate ?? 0)) {
      throw new Error('injected fault: reward_failure_rate');
    }
    const change: Record<string, number> = {};
    change[COIN] = amount;
    const result = nk.walletUpdate(
      entry.playerId,
      change,
      { transactionId: entry.transactionId, reason: entry.reason },
      true,
    );
    const balance = result.updated[COIN] ?? 0;
    nk.sqlExec(
      "UPDATE coin_ledger SET status = 'applied', balance_after = $2 WHERE transaction_id = $1",
      [entry.transactionId, balance],
    );
    count(
      nk,
      amount > 0 ? 'arena_coins_credited' : 'arena_coins_spent',
      { reason: entry.reason },
      Math.abs(amount),
    );
    return { applied: true, duplicate: false, balance };
  } catch (error) {
    // Released, not kept as refused: the same request may succeed later.
    nk.sqlExec("DELETE FROM coin_ledger WHERE transaction_id = $1 AND status = 'pending'", [
      entry.transactionId,
    ]);
    count(nk, 'arena_ledger_failures', { reason: entry.reason });
    return {
      applied: false,
      duplicate: false,
      balance: balanceOf(nk, entry.playerId),
      // Nakama refuses a change that would take a wallet below zero. Anything
      // else is a failure to save, and its details stay on the server.
      reason:
        amount < 0 && String(error).indexOf('negative') >= 0
          ? 'not enough coins'
          : 'the change could not be saved',
    };
  }
}
