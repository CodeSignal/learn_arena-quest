// The shop: a player's balance, what they own, and spending coins on what the
// game sells. The server decides the price and keeps the list of what is owned.

/**
 * What the base sells and for how much. These are the same numbers as the
 * game's own catalog in packages/game-core; a test fails when the two differ.
 * A weapon is bought once. An upgrade is bought level by level, each level
 * costing more: baseCost times costGrowth to the power of the level owned.
 */
const SHOP: {
  weapons: Record<string, number>;
  upgrades: Record<string, { baseCost: number; costGrowth: number; maxLevel: number }>;
} = {
  weapons: { cleave: 300, dart: 400, orbit: 600 },
  upgrades: {
    vitality: { baseCost: 150, costGrowth: 1.6, maxLevel: 5 },
    might: { baseCost: 180, costGrowth: 1.6, maxLevel: 5 },
    fleet: { baseCost: 150, costGrowth: 1.6, maxLevel: 5 },
    fortune: { baseCost: 220, costGrowth: 1.7, maxLevel: 5 },
  },
};

/** What a player owns: "weapon:dart" to 1, "permanent:vitality" to its level. */
function itemsOf(nk: nkruntime.Nakama, playerId: string): Record<string, number> {
  const items: Record<string, number> = {};
  nk.sqlQuery('SELECT item, level FROM player_items WHERE player_id = $1 ORDER BY item', [
    playerId,
  ]).forEach((row) => {
    items[String(row.item)] = Number(row.level);
  });
  return items;
}

/** The price of the next purchase of an item, or why it cannot be bought. */
function priceOf(item: string, owned: number): { price?: number; reason?: string } {
  const parts = item.split(':');
  const id = parts[1] ?? '';
  if (parts[0] === 'weapon') {
    const price = SHOP.weapons[id];
    if (price === undefined) {
      return { reason: 'not for sale' };
    }
    return owned > 0 ? { reason: 'already owned' } : { price };
  }
  if (parts[0] === 'permanent') {
    const upgrade = SHOP.upgrades[id];
    if (!upgrade) {
      return { reason: 'not for sale' };
    }
    if (owned >= upgrade.maxLevel) {
      return { reason: 'already at its highest level' };
    }
    return { price: Math.round(upgrade.baseCost * Math.pow(upgrade.costGrowth, owned)) };
  }
  return { reason: 'not for sale' };
}

function rpcWallet(
  ctx: nkruntime.Context,
  _logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
): string {
  if (!ctx.userId) {
    return JSON.stringify({ ok: false, reason: 'sign in first' });
  }
  begin(nk, 'wallet');
  const recent = nk
    .sqlQuery(
      `SELECT transaction_id, amount, reason, reference, balance_after,
              ${isoColumn('game_time', 'game_time')}
         FROM coin_ledger WHERE player_id = $1 AND status = 'applied'
        ORDER BY created_at DESC LIMIT 20`,
      [ctx.userId],
    )
    .map((row) => ({
      transactionId: String(row.transaction_id),
      amount: Number(row.amount),
      reason: String(row.reason),
      reference: String(row.reference),
      balanceAfter: Number(row.balance_after),
      at: String(row.game_time),
    }));
  return JSON.stringify({
    ok: true,
    balance: balanceOf(nk, ctx.userId),
    items: itemsOf(nk, ctx.userId),
    recent,
  });
}

/**
 * Buys something at the base. The game says which item and what it expects to
 * pay; the server works out the price itself from what the player owns, and
 * refuses when the two differ, when the balance cannot cover it, or when the
 * item cannot be bought. Each purchase id is applied once.
 */
function rpcSpend(
  ctx: nkruntime.Context,
  _logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string,
): string {
  if (!ctx.userId) {
    return JSON.stringify({ ok: false, reason: 'sign in first' });
  }
  const playerId = ctx.userId;
  const input = parsePayload(payload);
  const purchaseId = input && typeof input.purchaseId === 'string' ? input.purchaseId : '';
  const item = input && typeof input.item === 'string' ? input.item : '';
  if (!/^[A-Za-z0-9-]{8,64}$/.test(purchaseId)) {
    return JSON.stringify({
      ok: false,
      reason: 'purchaseId must be 8 to 64 letters, digits, or dashes',
    });
  }
  if (!/^(weapon|permanent):[a-z0-9_-]{1,40}$/.test(item)) {
    return JSON.stringify({ ok: false, reason: 'item must be weapon:<id> or permanent:<id>' });
  }
  const settings = begin(nk, 'spend');
  const transactionId = `purchase:${playerId}:${purchaseId}`;
  // The same purchase sent again: it was paid for and delivered the first time.
  const earlier = nk.sqlQuery('SELECT status FROM coin_ledger WHERE transaction_id = $1', [
    transactionId,
  ])[0];
  if (earlier && earlier.status === 'applied') {
    return JSON.stringify({
      ok: true,
      duplicate: true,
      balance: balanceOf(nk, playerId),
      items: itemsOf(nk, playerId),
    });
  }
  const items = itemsOf(nk, playerId);
  const priced = priceOf(item, items[item] ?? 0);
  const refuse = (reason: string): string =>
    JSON.stringify({ ok: false, duplicate: false, balance: balanceOf(nk, playerId), reason });
  if (priced.price === undefined) {
    return refuse(priced.reason ?? 'not for sale');
  }
  // What the game expected to pay. A different number means the game and the
  // server disagree about the price or about what the player owns.
  if (input && input.amount !== undefined && input.amount !== priced.price) {
    return refuse(`the price is ${String(priced.price)}`);
  }
  const outcome = ledgerApply(nk, settings, {
    transactionId,
    playerId,
    amount: -priced.price,
    reason: 'purchase',
    reference: item,
  });
  if (!outcome.applied) {
    return refuse(outcome.reason ?? 'the purchase was not applied');
  }
  if (!outcome.duplicate) {
    nk.sqlExec(
      `INSERT INTO player_items (player_id, item, level) VALUES ($1, $2, 1)
       ON CONFLICT (player_id, item) DO UPDATE SET level = player_items.level + 1`,
      [playerId, item],
    );
  }
  return JSON.stringify({
    ok: true,
    duplicate: outcome.duplicate,
    balance: outcome.balance,
    price: priced.price,
    items: itemsOf(nk, playerId),
  });
}
