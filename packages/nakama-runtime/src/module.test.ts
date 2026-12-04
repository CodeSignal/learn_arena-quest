import { readdirSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { expect, test } from 'vitest';

// The module is plain scripts with global functions, the form Nakama loads.
// To test it, join the files in the order of their names and compile them the
// way the image build does, run the result in a fresh context, then call its
// functions.
const folder = new URL('.', import.meta.url);
const source = readdirSync(folder)
  .filter((name) => /^\d\d-.*\.ts$/.test(name))
  .sort()
  .map((name) => readFileSync(new URL(name, folder), 'utf8'))
  .join('\n');
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2015, module: ts.ModuleKind.None },
}).outputText;

interface Checked {
  result?: Record<string, unknown>;
  reason?: string;
}
type Rpc = (ctx: unknown, logger: unknown, nk: unknown, payload: string) => string;

interface Module {
  validateRunResult(raw: unknown): Checked;
  rpcSubmitResult: Rpc;
  rpcWallet: Rpc;
  rpcSpend: Rpc;
  rpcClaimDailyReward: Rpc;
  rpcListEvents: Rpc;
  rpcJoinEvent: Rpc;
  rpcAdminClock: Rpc;
  rpcAdminFaults: Rpc;
  rpcAdminEvent: Rpc;
  rpcAdminGrant: Rpc;
  rpcAdminTick: Rpc;
  rpcAdminReset: Rpc;
  rpcAdminState: Rpc;
  SHOP: {
    weapons: Record<string, number>;
    upgrades: Record<string, { baseCost: number; costGrowth: number; maxLevel: number }>;
  };
  InitModule(ctx: unknown, logger: unknown, nk: unknown, initializer: unknown): void;
}

const EXPORTED = [
  'validateRunResult',
  'rpcSubmitResult',
  'rpcWallet',
  'rpcSpend',
  'rpcClaimDailyReward',
  'rpcListEvents',
  'rpcJoinEvent',
  'rpcAdminClock',
  'rpcAdminFaults',
  'rpcAdminEvent',
  'rpcAdminGrant',
  'rpcAdminTick',
  'rpcAdminReset',
  'rpcAdminState',
  'SHOP',
  'InitModule',
];

function load(): Module {
  // Math.random is pinned so a fault's rate of 1 always fires and 0 never does.
  const context: Record<string, unknown> = { Date, Math: { ...mathWith(0.5) } };
  runInNewContext(
    `${compiled}\n${EXPORTED.map((name) => `this.${name} = ${name};`).join(' ')}`,
    context,
  );
  return context as unknown as Module;
}

function mathWith(random: number): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const key of Object.getOwnPropertyNames(Math)) {
    copy[key] = (Math as unknown as Record<string, unknown>)[key];
  }
  copy.random = () => random;
  return copy;
}

const good = {
  runId: 'run-0123456789',
  displayName: 'Hunter',
  score: 1200,
  kills: 30,
  coins: 150,
  durationSeconds: 60,
  outcome: 'defeated',
  configVersion: '3.0.0',
  seed: 1,
  flags: { 'arena.double_coins': 'false' },
  experiments: { 'coin-reward-test': '1' },
};

const logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

interface LedgerRow {
  transaction_id: string;
  player_id: string;
  amount: number;
  reason: string;
  reference: string;
  status: string;
  balance_after: number | null;
  game_time: string;
  reported: boolean;
}
interface EventRow {
  event_id: string;
  name: string;
  starts_at: string;
  ends_at: string;
  min_runs: number;
  prizes: string;
  closed_at: string | null;
}

/**
 * A stand-in for Nakama's API that remembers what was written. It knows the
 * statements this module sends, by the table and verb each one starts with.
 */
function fakeNakama() {
  const rows = new Map<string, unknown[]>();
  const boards = new Map<string, Map<string, { name: string; score: number }>>();
  const statements: string[] = [];
  const settings = new Map<string, string>();
  const wallets = new Map<string, number>();
  const ledger = new Map<string, LedgerRow>();
  const stats = new Map<string, { runs: number; kills: number; best_score: number }>();
  const events = new Map<string, EventRow>();
  const entries = new Set<string>();
  const counters = new Map<string, number>();
  const items = new Map<string, number>();
  const users = new Set<string>();
  /** The event collector, as the server module sees it. */
  const collector = {
    down: false,
    posts: [] as { url: string; headers: Record<string, string>; events: unknown[] }[],
  };

  const board = (id: string): Map<string, { name: string; score: number }> => {
    let found = boards.get(id);
    if (!found) {
      found = new Map();
      boards.set(id, found);
    }
    return found;
  };
  const ranked = (id: string): { ownerId: string; score: number; rank: number }[] =>
    [...board(id).entries()]
      .sort((a, b) => b[1].score - a[1].score)
      .map(([ownerId, record], index) => ({ ownerId, score: record.score, rank: index + 1 }));
  const has = (query: string, ...parts: string[]): boolean =>
    parts.every((part) => query.includes(part));

  const nk = {
    sqlExec(query: string, p: unknown[] = []): { rowsAffected: number } {
      statements.push(query);
      if (has(query, 'INSERT INTO player_items')) {
        const key = `${String(p[0])}|${String(p[1])}`;
        items.set(key, (items.get(key) ?? 0) + 1);
        return { rowsAffected: 1 };
      }
      if (has(query, 'TRUNCATE')) {
        rows.clear();
        ledger.clear();
        stats.clear();
        events.clear();
        entries.clear();
        items.clear();
        settings.clear();
        return { rowsAffected: 0 };
      }
      if (has(query, 'INSERT INTO run_results')) {
        const id = String(p[0]);
        if (rows.has(id)) {
          return { rowsAffected: 0 };
        }
        rows.set(id, p);
        return { rowsAffected: 1 };
      }
      if (has(query, 'INSERT INTO sandbox_settings')) {
        settings.set(String(p[0]), String(p[1]));
        return { rowsAffected: 1 };
      }
      if (has(query, 'DELETE FROM sandbox_settings')) {
        for (const name of [...settings.keys()]) {
          if (name.startsWith('fault.')) {
            settings.delete(name);
          }
        }
        return { rowsAffected: 1 };
      }
      if (has(query, 'INSERT INTO coin_ledger')) {
        const id = String(p[0]);
        if (ledger.has(id)) {
          return { rowsAffected: 0 };
        }
        ledger.set(id, {
          transaction_id: id,
          player_id: String(p[1]),
          amount: Number(p[2]),
          reason: String(p[3]),
          reference: String(p[4]),
          status: 'pending',
          balance_after: null,
          game_time: String(p[5]),
          reported: false,
        });
        return { rowsAffected: 1 };
      }
      if (has(query, 'UPDATE coin_ledger SET reported')) {
        const ids = JSON.parse(String(p[0])) as string[];
        for (const id of ids) {
          const row = ledger.get(id);
          if (row) {
            row.reported = true;
          }
        }
        return { rowsAffected: ids.length };
      }
      if (has(query, 'UPDATE coin_ledger')) {
        const row = ledger.get(String(p[0]));
        if (row) {
          row.status = 'applied';
          row.balance_after = Number(p[1]);
        }
        return { rowsAffected: row ? 1 : 0 };
      }
      if (has(query, 'DELETE FROM coin_ledger')) {
        const row = ledger.get(String(p[0]));
        if (row?.status === 'pending') {
          ledger.delete(String(p[0]));
          return { rowsAffected: 1 };
        }
        return { rowsAffected: 0 };
      }
      if (has(query, 'INSERT INTO player_stats')) {
        const id = String(p[0]);
        const before = stats.get(id) ?? { runs: 0, kills: 0, best_score: 0 };
        stats.set(id, {
          runs: before.runs + 1,
          kills: before.kills + Number(p[1]),
          best_score: Math.max(before.best_score, Number(p[2])),
        });
        return { rowsAffected: 1 };
      }
      if (has(query, 'INSERT INTO live_events')) {
        const id = String(p[0]);
        if (events.has(id)) {
          return { rowsAffected: 0 };
        }
        events.set(id, {
          event_id: id,
          name: String(p[1]),
          starts_at: String(p[2]),
          ends_at: String(p[3]),
          min_runs: Number(p[4]),
          prizes: String(p[5]),
          closed_at: null,
        });
        return { rowsAffected: 1 };
      }
      if (has(query, 'UPDATE live_events')) {
        const row = events.get(String(p[0]));
        if (row) {
          row.closed_at = String(p[1]);
        }
        return { rowsAffected: row ? 1 : 0 };
      }
      if (has(query, 'INSERT INTO event_entries')) {
        const key = `${String(p[0])}|${String(p[1])}`;
        if (entries.has(key)) {
          return { rowsAffected: 0 };
        }
        entries.add(key);
        return { rowsAffected: 1 };
      }
      return { rowsAffected: 0 };
    },
    sqlQuery(query: string, p: unknown[] = []): Record<string, unknown>[] {
      statements.push(query);
      if (has(query, 'FROM player_items')) {
        return [...items.entries()]
          .filter(([key]) => key.startsWith(`${String(p[0])}|`))
          .map(([key, level]) => ({ item: key.split('|')[1], level }))
          .sort((a, b) => String(a.item).localeCompare(String(b.item)));
      }
      if (has(query, 'FROM users')) {
        return [...users].map((id) => ({ id }));
      }
      if (has(query, 'FROM user_device')) {
        return [...users].sort().map((id) => ({ user_id: id, id: `device-of-${id}` }));
      }
      if (has(query, 'SELECT event_id FROM live_events')) {
        return [...events.values()].map((row) => ({ event_id: row.event_id }));
      }
      if (has(query, 'FROM live_events ORDER BY event_id')) {
        return [...events.values()]
          .sort((a, b) => a.event_id.localeCompare(b.event_id))
          .map((row) => ({ ...row, closed: row.closed_at !== null }));
      }
      if (has(query, 'SELECT player_id FROM event_entries')) {
        return [...entries]
          .filter((key) => key.startsWith(`${String(p[0])}|`))
          .map((key) => ({ player_id: key.split('|')[1] }));
      }
      if (has(query, 'GROUP BY reason')) {
        const totals = new Map<string, { entries: number; coins: number }>();
        for (const row of ledger.values()) {
          if (row.status !== 'applied') {
            continue;
          }
          const total = totals.get(row.reason) ?? { entries: 0, coins: 0 };
          total.entries += 1;
          total.coins += row.amount;
          totals.set(row.reason, total);
        }
        return [...totals.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([reason, total]) => ({ reason, ...total }));
      }
      if (has(query, 'FROM sandbox_settings')) {
        return [...settings.entries()].map(([name, value]) => ({ name, value }));
      }
      if (has(query, 'pg_sleep')) {
        return [];
      }
      if (has(query, 'FROM coin_ledger', 'reported = false')) {
        return [...ledger.values()]
          .filter(
            (row) =>
              row.status === 'applied' &&
              !row.reported &&
              row.amount > 0 &&
              ['achievement', 'daily_reward', 'event_prize', 'admin_grant'].includes(row.reason),
          )
          .map((row) => ({ ...row, created_at: '2026-12-04T12:00:00.000Z' }));
      }
      if (has(query, 'SELECT status FROM coin_ledger')) {
        const row = ledger.get(String(p[0]));
        return row ? [{ status: row.status }] : [];
      }
      if (has(query, 'FROM coin_ledger')) {
        return [...ledger.values()]
          .filter((row) => row.player_id === p[0] && row.status === 'applied')
          .reverse() as unknown as Record<string, unknown>[];
      }
      if (has(query, 'FROM player_stats')) {
        const row = stats.get(String(p[0]));
        return row ? [row] : [];
      }
      if (
        has(
          query,
          'JOIN event_entries j ON j.event_id = e.event_id AND j.player_id = $1',
          'WHERE e.starts_at <=',
        )
      ) {
        const now = Date.parse(String(p[1]));
        return [...events.values()].filter(
          (row) =>
            entries.has(`${row.event_id}|${String(p[0])}`) &&
            Date.parse(row.starts_at) <= now &&
            Date.parse(row.ends_at) > now &&
            row.closed_at === null,
        ) as unknown as Record<string, unknown>[];
      }
      if (has(query, 'FROM live_events WHERE ends_at <=')) {
        const now = Date.parse(String(p[0]));
        return [...events.values()].filter(
          (row) => Date.parse(row.ends_at) <= now && row.closed_at === null,
        ) as unknown as Record<string, unknown>[];
      }
      if (has(query, 'FROM live_events WHERE event_id')) {
        const row = events.get(String(p[0]));
        return row ? [row as unknown as Record<string, unknown>] : [];
      }
      if (has(query, 'FROM live_events e', 'LEFT JOIN event_entries')) {
        return [...events.values()].map((row) => ({
          ...row,
          joined: entries.has(`${row.event_id}|${String(p[0])}`),
          players: [...entries].filter((key) => key.startsWith(`${row.event_id}|`)).length,
        }));
      }
      return [];
    },
    leaderboardCreate: () => undefined,
    leaderboardDelete(id: string) {
      boards.delete(id);
    },
    accountDeleteId(userId: string) {
      users.delete(userId);
      wallets.delete(userId);
    },
    leaderboardRecordWrite(id: string, owner: string, name: string, score: number) {
      const best = Math.max(board(id).get(owner)?.score ?? 0, score);
      board(id).set(owner, { name, score: best });
      return ranked(id).find((record) => record.ownerId === owner);
    },
    leaderboardRecordsList(id: string, owners: string[] = [], limit = 100) {
      const all = ranked(id);
      return {
        records: all.slice(0, limit),
        ownerRecords: all.filter((record) => owners.includes(record.ownerId)),
      };
    },
    accountGetId(userId: string) {
      // As Nakama does: an object, not JSON text.
      return {
        wallet: { coins: wallets.get(userId) ?? 0 },
        devices: [{ id: `device-of-${userId}` }],
      };
    },
    httpRequest(url: string, _method: string, headers: Record<string, string>, body: string) {
      if (collector.down) {
        throw new Error('dial tcp: lookup event-collector: no such host');
      }
      collector.posts.push({
        url,
        headers,
        events: (JSON.parse(body) as { events: unknown[] }).events,
      });
      return { code: 200, body: '{}' };
    },
    walletUpdate(userId: string, change: Record<string, number>) {
      users.add(userId);
      const previous = wallets.get(userId) ?? 0;
      const updated = previous + (change.coins ?? 0);
      if (updated < 0) {
        throw new Error('wallet update rejected negative value');
      }
      wallets.set(userId, updated);
      return { updated: { coins: updated }, previous: { coins: previous } };
    },
    metricsCounterAdd(name: string, tags: Record<string, string>, delta: number) {
      const key = `${name}${JSON.stringify(tags)}`;
      counters.set(key, (counters.get(key) ?? 0) + delta);
    },
  };
  /** The top leaderboard's best scores by player, as the older tests read them. */
  const scores = {
    get: (owner: string): number | undefined => board('arena_high_scores').get(owner)?.score,
    get size(): number {
      return board('arena_high_scores').size;
    },
  };
  return {
    rows,
    scores,
    statements,
    settings,
    wallets,
    ledger,
    events,
    counters,
    collector,
    items,
    users,
    nk,
  };
}

function call<T>(rpc: Rpc, nk: unknown, userId: string | undefined, payload: unknown = ''): T {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return JSON.parse(rpc(userId ? { userId } : {}, logger, nk, text)) as T;
}

test('a plausible run is accepted and cleaned up', () => {
  const checked = load().validateRunResult({ ...good, displayName: '<b>Ada</b> Lovelace!!' });
  expect(checked.reason).toBeUndefined();
  expect(checked.result).toMatchObject({ score: 1200, kills: 30, displayName: 'bAdab Lovelace' });
});

test('impossible runs are refused with a reason', () => {
  const { validateRunResult } = load();
  const refused = (change: Record<string, unknown>): string | undefined =>
    validateRunResult({ ...good, ...change }).reason;
  expect(refused({ score: 99_999_999 })).toMatch(/score/);
  expect(refused({ kills: 5000 })).toMatch(/kills/);
  expect(refused({ coins: 1_000_000 })).toMatch(/coins/);
  expect(refused({ durationSeconds: 999_999 })).toMatch(/longer/);
  expect(refused({ score: -1 })).toMatch(/numbers/);
  expect(refused({ score: '1200' })).toMatch(/numbers/);
  expect(refused({ runId: 'x' })).toMatch(/runId/);
  expect(validateRunResult(null).reason).toMatch(/object/);
});

test('the same run sent twice is recorded once, and the best score is kept', () => {
  const module = load();
  const { nk, rows, scores } = fakeNakama();
  const ctx = { userId: 'user-1' };
  const first = JSON.parse(module.rpcSubmitResult(ctx, logger, nk, JSON.stringify(good))) as {
    accepted: boolean;
    duplicate: boolean;
    best: number;
  };
  const again = JSON.parse(module.rpcSubmitResult(ctx, logger, nk, JSON.stringify(good))) as {
    duplicate: boolean;
  };
  expect(first).toMatchObject({ accepted: true, duplicate: false, best: 1200 });
  expect(again.duplicate).toBe(true);
  expect(rows.size).toBe(1);

  const worse = { ...good, runId: 'run-9876543210', score: 300 };
  const later = JSON.parse(module.rpcSubmitResult(ctx, logger, nk, JSON.stringify(worse))) as {
    best: number;
  };
  expect(later.best).toBe(1200);
  expect(scores.get('user-1')).toBe(1200);
});

test('a refused run writes nothing, and a signed-out caller is turned away', () => {
  const module = load();
  const { nk, rows, scores } = fakeNakama();
  const cheat = JSON.stringify({ ...good, score: 99_999_999 });
  const refused = JSON.parse(module.rpcSubmitResult({ userId: 'user-1' }, logger, nk, cheat)) as {
    accepted: boolean;
  };
  expect(refused.accepted).toBe(false);
  expect(rows.size).toBe(0);
  expect(scores.size).toBe(0);

  const anonymous = JSON.parse(module.rpcSubmitResult({}, logger, nk, JSON.stringify(good))) as {
    accepted: boolean;
  };
  expect(anonymous.accepted).toBe(false);
  expect(
    (
      JSON.parse(module.rpcSubmitResult({ userId: 'u' }, logger, nk, 'not json')) as {
        reason: string;
      }
    ).reason,
  ).toMatch(/JSON/);
});

test('start-up creates the table and leaderboard and registers the RPC', () => {
  const module = load();
  const { nk, statements } = fakeNakama();
  const registered: string[] = [];
  module.InitModule({}, logger, nk, { registerRpc: (id: string) => registered.push(id) });
  expect(statements.some((sql) => sql.includes('CREATE TABLE IF NOT EXISTS run_results'))).toBe(
    true,
  );
  expect(registered).toEqual([
    'submit_result',
    'wallet',
    'spend',
    'claim_daily_reward',
    'list_events',
    'join_event',
    'admin_clock',
    'admin_faults',
    'admin_event',
    'admin_grant',
    'admin_tick',
    'admin_reset',
    'admin_state',
  ]);
  for (const table of [
    'coin_ledger',
    'player_stats',
    'live_events',
    'event_entries',
    'player_items',
    'sandbox_settings',
  ]) {
    expect(statements.some((sql) => sql.includes(`CREATE TABLE IF NOT EXISTS ${table}`))).toBe(
      true,
    );
  }
});

// ---- Coins ----

interface Submitted {
  accepted: boolean;
  duplicate: boolean;
  balance: number;
  coinsSaved: boolean;
  rewards: { id: string; coins: number }[];
}
interface Spent {
  ok: boolean;
  duplicate?: boolean;
  balance: number;
  reason?: string;
}

const PLAYER = 'user-1';
const run = (id: string, change: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...good,
  runId: `run-${id.padStart(10, '0')}`,
  ...change,
});

test("a run's coins are added once, however often the run is sent", () => {
  const module = load();
  const { nk, wallets, ledger } = fakeNakama();
  const quiet = run('1', { kills: 3, coins: 150 });
  const first = call<Submitted>(module.rpcSubmitResult, nk, PLAYER, quiet);
  expect(first).toMatchObject({ accepted: true, duplicate: false, balance: 150, coinsSaved: true });
  const again = call<Submitted>(module.rpcSubmitResult, nk, PLAYER, quiet);
  expect(again).toMatchObject({ duplicate: true, balance: 150 });
  expect(wallets.get(PLAYER)).toBe(150);
  expect(ledger.get('run:run-0000000001')).toMatchObject({
    amount: 150,
    reason: 'run_reward',
    status: 'applied',
    balance_after: 150,
  });
});

/** Gives a player coins the way whoever runs the sandbox can. */
function grant(module: Module, nk: unknown, playerId: string, amount: number): void {
  call(module.rpcAdminGrant, nk, undefined, {
    playerId,
    transactionId: `grant-${String(Math.random()).slice(2, 12)}`,
    amount,
  });
}
const USER_1 = '00000000-0000-0000-0000-000000000001';
const USER_2 = '00000000-0000-0000-0000-000000000002';

test('a purchase is paid for and delivered once, at the price the server works out', () => {
  const module = load();
  const { nk, wallets } = fakeNakama();
  grant(module, nk, USER_1, 500);
  const purchase = { purchaseId: 'purchase-0001', item: 'weapon:dart', amount: 400 };
  expect(call<Spent>(module.rpcSpend, nk, USER_1, purchase)).toMatchObject({
    ok: true,
    duplicate: false,
    balance: 100,
    price: 400,
    items: { 'weapon:dart': 1 },
  });
  // The same purchase again: still fine, and nothing more is taken or given.
  expect(call<Spent>(module.rpcSpend, nk, USER_1, purchase)).toMatchObject({
    ok: true,
    duplicate: true,
    balance: 100,
    items: { 'weapon:dart': 1 },
  });
  // A weapon is bought once.
  expect(
    call<Spent>(module.rpcSpend, nk, USER_1, { ...purchase, purchaseId: 'purchase-0002' }),
  ).toMatchObject({ ok: false, reason: 'already owned', balance: 100 });
  expect(wallets.get(USER_1)).toBe(100);
});

test('the server refuses a price it does not agree with, a balance too low, and anything not for sale', () => {
  const module = load();
  const { nk, wallets } = fakeNakama();
  grant(module, nk, USER_1, 350);
  const buy = (change: Record<string, unknown>): Spent =>
    call<Spent>(module.rpcSpend, nk, USER_1, {
      purchaseId: `purchase-${String(Math.random()).slice(2, 12)}`,
      item: 'weapon:dart',
      ...change,
    });
  // A game that names its own price is told the real one, and nothing is sold.
  expect(buy({ amount: 1 })).toMatchObject({ ok: false, reason: 'the price is 400' });
  expect(buy({ amount: -400 })).toMatchObject({ ok: false, reason: 'the price is 400' });
  // The right price, or none named, but not enough coins.
  expect(buy({ amount: 400 })).toMatchObject({ ok: false, reason: 'not enough coins' });
  expect(buy({})).toMatchObject({ ok: false, reason: 'not enough coins' });
  for (const item of ['weapon:excalibur', 'permanent:luck', 'coins:1000', 'weapon', '']) {
    expect(buy({ item }).ok, item).toBe(false);
  }
  expect(buy({ purchaseId: 'short' }).ok).toBe(false);
  expect(wallets.get(USER_1)).toBe(350);
  // A cheaper thing the balance does cover.
  expect(buy({ item: 'weapon:cleave', amount: 300 })).toMatchObject({ ok: true, balance: 50 });
});

test('each level of an upgrade costs more, up to its highest level', () => {
  const module = load();
  const { nk } = fakeNakama();
  grant(module, nk, USER_1, 100_000);
  const paid: number[] = [];
  for (let level = 0; level < 5; level += 1) {
    const bought = call<Spent & { price: number }>(module.rpcSpend, nk, USER_1, {
      purchaseId: `purchase-level-${String(level)}`,
      item: 'permanent:vitality',
    });
    expect(bought.ok).toBe(true);
    paid.push(bought.price);
  }
  // 150 times 1.6 to the power of the level owned, rounded.
  expect(paid).toEqual([150, 240, 384, 614, 983]);
  expect(
    call<Spent>(module.rpcSpend, nk, USER_1, {
      purchaseId: 'purchase-level-5',
      item: 'permanent:vitality',
    }),
  ).toMatchObject({ ok: false, reason: 'already at its highest level' });
  interface Account {
    balance: number;
    items: Record<string, number>;
  }
  expect(call<Account>(module.rpcWallet, nk, USER_1)).toMatchObject({
    balance: 100_000 - 2371,
    items: { 'permanent:vitality': 5 },
  });
});

test("one player's purchase id does nothing to another player's purchase", () => {
  const module = load();
  const { nk } = fakeNakama();
  grant(module, nk, USER_1, 400);
  grant(module, nk, USER_2, 400);
  const purchase = { purchaseId: 'purchase-0001', item: 'weapon:cleave' };
  call(module.rpcSpend, nk, USER_1, purchase);
  expect(call<Spent>(module.rpcSpend, nk, USER_2, purchase)).toMatchObject({
    ok: true,
    duplicate: false,
    balance: 100,
  });
});

// ---- Rewards ----

test('the first-ten-kills achievement is granted once', () => {
  const module = load();
  const { nk, wallets } = fakeNakama();
  const short = call<Submitted>(
    module.rpcSubmitResult,
    nk,
    PLAYER,
    run('1', { kills: 6, coins: 0 }),
  );
  expect(short.rewards).toEqual([]);
  const reached = run('2', { kills: 6, coins: 0 });
  const second = call<Submitted>(module.rpcSubmitResult, nk, PLAYER, reached);
  expect(second.rewards).toEqual([{ id: 'first_10_kills', title: 'First ten kills', coins: 50 }]);
  // The same run delivered twice, and later runs, grant nothing more.
  expect(call<Submitted>(module.rpcSubmitResult, nk, PLAYER, reached).rewards).toEqual([]);
  expect(
    call<Submitted>(module.rpcSubmitResult, nk, PLAYER, run('3', { kills: 30, coins: 0 })).rewards,
  ).toEqual([]);
  expect(wallets.get(PLAYER)).toBe(50);
});

test('the daily reward is granted once per day of the sandbox clock', () => {
  const module = load();
  const { nk, wallets } = fakeNakama();
  interface Daily {
    granted: boolean;
    balance: number;
    nextClaimAt: string;
  }
  const first = call<Daily>(module.rpcClaimDailyReward, nk, PLAYER);
  expect(first).toMatchObject({ granted: true, balance: 100 });
  expect(call<Daily>(module.rpcClaimDailyReward, nk, PLAYER)).toMatchObject({
    granted: false,
    balance: 100,
  });
  // Tomorrow, by the sandbox clock.
  call(module.rpcAdminClock, nk, undefined, { advanceSeconds: 86400 });
  expect(call<Daily>(module.rpcClaimDailyReward, nk, PLAYER)).toMatchObject({
    granted: true,
    balance: 200,
  });
  expect(wallets.get(PLAYER)).toBe(200);
});

// ---- Live events ----

interface Listed {
  now: string;
  events: {
    eventId: string;
    status: string;
    joined: boolean;
    eligible: boolean;
    rank?: number;
    score?: number;
  }[];
}

test('an event ranks the players who joined, and pays its prizes once when it ends', () => {
  const module = load();
  const { nk, wallets, events } = fakeNakama();
  const created = call<{ ok: boolean }>(module.rpcAdminEvent, nk, undefined, {
    eventId: 'test-cup',
    name: 'Test cup',
    durationSeconds: 600,
    prizes: { ranks: [100, 60], participation: 10 },
  });
  expect(created.ok).toBe(true);
  expect(
    call<{ ok: boolean }>(module.rpcAdminEvent, nk, undefined, { eventId: 'test-cup' }).ok,
  ).toBe(false);

  const scores: Record<string, number> = { 'user-1': 900, 'user-2': 1500, 'user-3': 300 };
  for (const [player, score] of Object.entries(scores)) {
    expect(call<{ ok: boolean }>(module.rpcJoinEvent, nk, player, { eventId: 'test-cup' }).ok).toBe(
      true,
    );
    call(module.rpcSubmitResult, nk, player, run(player.slice(-1), { score, kills: 1, coins: 0 }));
  }
  // Someone who did not join plays too; their score is not in the event.
  call(module.rpcSubmitResult, nk, 'user-4', run('4', { score: 4000, kills: 1, coins: 0 }));

  const during = call<Listed>(module.rpcListEvents, nk, 'user-1').events.find(
    (event) => event.eventId === 'test-cup',
  );
  expect(during).toMatchObject({ status: 'active', joined: true, rank: 2, score: 900 });

  // Past the end: listing the events closes it and pays out.
  const moved = call<{ closedEvents: string[] }>(module.rpcAdminClock, nk, undefined, {
    advanceSeconds: 601,
  });
  expect(moved.closedEvents).toEqual(['test-cup']);
  expect(events.get('test-cup')?.closed_at).not.toBeNull();
  expect([wallets.get('user-2'), wallets.get('user-1'), wallets.get('user-3')]).toEqual([
    100, 60, 10,
  ]);
  expect(wallets.get('user-4') ?? 0).toBe(0);

  // Closing again, by any route, pays nothing more.
  call(module.rpcListEvents, nk, 'user-1');
  call(module.rpcAdminClock, nk, undefined, { advanceSeconds: 60 });
  expect(wallets.get('user-2')).toBe(100);
  const after = call<Listed>(module.rpcListEvents, nk, 'user-1').events.find(
    (event) => event.eventId === 'test-cup',
  );
  expect(after?.status).toBe('ended');
  expect(
    call<{ ok: boolean; reason: string }>(module.rpcJoinEvent, nk, 'user-4', {
      eventId: 'test-cup',
    }),
  ).toMatchObject({
    ok: false,
    reason: 'the event has ended',
  });
});

test('an event can require runs played before it can be joined', () => {
  const module = load();
  const { nk } = fakeNakama();
  call(module.rpcAdminEvent, nk, undefined, { eventId: 'veterans', minRuns: 1 });
  expect(
    call<{ ok: boolean; reason: string }>(module.rpcJoinEvent, nk, PLAYER, { eventId: 'veterans' }),
  ).toMatchObject({
    ok: false,
    reason: 'play 1 run first',
  });
  call(module.rpcSubmitResult, nk, PLAYER, run('1', { kills: 1, coins: 0 }));
  expect(call<{ ok: boolean }>(module.rpcJoinEvent, nk, PLAYER, { eventId: 'veterans' }).ok).toBe(
    true,
  );
});

// ---- The clock, faults, and who may call what ----

test('the clock only moves forward, and can be put back to the real time', () => {
  const module = load();
  const { nk } = fakeNakama();
  interface Clock {
    ok: boolean;
    now: string;
    offsetSeconds: number;
  }
  const start = call<Clock>(module.rpcAdminClock, nk, undefined);
  expect(start.offsetSeconds).toBe(0);
  const later = call<Clock>(module.rpcAdminClock, nk, undefined, { advanceSeconds: 3600 });
  expect(later.offsetSeconds).toBe(3600);
  expect(Date.parse(later.now) - Date.parse(start.now)).toBeGreaterThanOrEqual(3_599_000);
  expect(call<Clock>(module.rpcAdminClock, nk, undefined, { advanceSeconds: -5 }).ok).toBe(false);
  expect(call<Clock>(module.rpcAdminClock, nk, undefined, { reset: true }).offsetSeconds).toBe(0);
});

test('a player can call none of the admin RPCs', () => {
  const module = load();
  const { nk, settings, wallets, events } = fakeNakama();
  for (const rpc of [
    module.rpcAdminClock,
    module.rpcAdminFaults,
    module.rpcAdminEvent,
    module.rpcAdminGrant,
  ]) {
    expect(
      call<{ ok: boolean; reason: string }>(rpc, nk, PLAYER, {
        advanceSeconds: 60,
        set: { rpc_error_rate: 1 },
        eventId: 'mine',
        playerId: '00000000-0000-0000-0000-000000000001',
        transactionId: 'grant-0001',
        amount: 1000,
      }),
    ).toEqual({ ok: false, reason: 'not available to players' });
  }
  expect(settings.size).toBe(0);
  expect(wallets.size).toBe(0);
  expect(events.size).toBe(0);
});

test('with reward writes failing, a run is still recorded and its coins arrive on a later try', () => {
  const module = load();
  const { nk, wallets, ledger, counters } = fakeNakama();
  expect(
    call<{ ok: boolean }>(module.rpcAdminFaults, nk, undefined, { set: { reward_failure_rate: 1 } })
      .ok,
  ).toBe(true);
  const attempt = run('1', { kills: 12, coins: 150 });
  const failed = call<Submitted>(module.rpcSubmitResult, nk, PLAYER, attempt);
  expect(failed).toMatchObject({ accepted: true, coinsSaved: false, balance: 0, rewards: [] });
  expect(ledger.size).toBe(0);
  expect(counters.get('arena_reward_failures{"reason":"run_reward"}')).toBe(1);

  call(module.rpcAdminFaults, nk, undefined, { clear: true });
  // The game sends the same run again. Coins and the achievement arrive once.
  const retried = call<Submitted>(module.rpcSubmitResult, nk, PLAYER, attempt);
  expect(retried).toMatchObject({ duplicate: true, coinsSaved: true, balance: 200 });
  expect(retried.rewards.map((reward) => reward.id)).toEqual(['first_10_kills']);
  call(module.rpcSubmitResult, nk, PLAYER, attempt);
  expect(wallets.get(PLAYER)).toBe(200);
});

test('faults are checked against the list, and an RPC error fault fails the call', () => {
  const module = load();
  const { nk } = fakeNakama();
  const bad = call<{ ok: boolean }>(module.rpcAdminFaults, nk, undefined, { set: { made_up: 1 } });
  expect(bad.ok).toBe(false);
  expect(
    call<{ ok: boolean }>(module.rpcAdminFaults, nk, undefined, { set: { rpc_error_rate: 2 } }).ok,
  ).toBe(false);
  call(module.rpcAdminFaults, nk, undefined, { set: { rpc_error_rate: 1 } });
  expect(() => module.rpcWallet({ userId: PLAYER }, logger, nk, '')).toThrow(/injected fault/);
  call(module.rpcAdminFaults, nk, undefined, { clear: true });
  expect(call<{ ok: boolean; balance: number }>(module.rpcWallet, nk, PLAYER)).toMatchObject({
    ok: true,
    balance: 0,
  });
});

test('an admin grant is applied once per transaction id', () => {
  const module = load();
  const { nk, wallets } = fakeNakama();
  const grant = {
    playerId: '00000000-0000-0000-0000-000000000001',
    transactionId: 'compensation-1',
    amount: 250,
    note: 'outage on the 14th',
  };
  expect(call<{ ok: boolean }>(module.rpcAdminGrant, nk, undefined, grant).ok).toBe(true);
  expect(call<{ duplicate: boolean }>(module.rpcAdminGrant, nk, undefined, grant).duplicate).toBe(
    true,
  );
  expect(wallets.get(grant.playerId)).toBe(250);
});

// ---- Reporting rewards to the event collector ----

const ENV = {
  COLLECTOR_URL: 'http://event-collector:8080/events',
  COLLECTOR_SERVER_KEY: 'test-only-key',
};

test("each reward is reported to the event collector once, as the server, under the game's player id", () => {
  const module = load();
  const { nk, collector, ledger } = fakeNakama();
  const ctx = { userId: PLAYER, env: ENV };
  module.rpcClaimDailyReward(ctx, logger, nk, '');
  module.rpcSubmitResult(ctx, logger, nk, JSON.stringify(run('1', { kills: 12, coins: 150 })));
  // Nothing new to report: no further call is made.
  module.rpcClaimDailyReward(ctx, logger, nk, '');

  expect(collector.posts).toHaveLength(2);
  expect(collector.posts[0]?.url).toBe(ENV.COLLECTOR_URL);
  expect(collector.posts[0]?.headers['x-server-key']).toBe('test-only-key');
  const reported = collector.posts.flatMap((post) => post.events) as {
    eventId: string;
    eventType: string;
    playerId: string;
    source: string;
    properties: Record<string, unknown>;
  }[];
  expect(reported.map((event) => event.properties)).toEqual([
    {
      rewardId: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as string,
      reason: 'daily_reward',
      coins: 100,
    },
    { rewardId: 'first_10_kills', reason: 'achievement', coins: 50 },
  ]);
  for (const event of reported) {
    expect(event).toMatchObject({
      eventType: 'reward_granted',
      source: 'server',
      playerId: 'device-of-user-1',
    });
    expect(event.eventId).toMatch(/^reward:(daily|achievement):/);
  }
  // A run's own coins are in the round's events, and are not reported again.
  expect(ledger.get('run:run-0000000001')?.reported).toBe(false);
  expect([...ledger.values()].filter((row) => row.reported)).toHaveLength(2);
});

test('rewards granted while the collector is down are reported when it is back', () => {
  const module = load();
  const { nk, collector, wallets } = fakeNakama();
  const ctx = { userId: PLAYER, env: ENV };
  collector.down = true;
  const claimed = JSON.parse(module.rpcClaimDailyReward(ctx, logger, nk, '')) as {
    granted: boolean;
  };
  // The reward itself does not depend on the collector.
  expect(claimed.granted).toBe(true);
  expect(wallets.get(PLAYER)).toBe(100);
  expect(collector.posts).toHaveLength(0);

  collector.down = false;
  module.rpcSubmitResult(ctx, logger, nk, JSON.stringify(run('1', { kills: 12, coins: 0 })));
  expect(collector.posts).toHaveLength(1);
  expect(collector.posts[0]?.events).toHaveLength(2);
});

test('without a collector address or key, nothing is sent', () => {
  const module = load();
  const { nk, collector } = fakeNakama();
  module.rpcClaimDailyReward({ userId: PLAYER }, logger, nk, '');
  module.rpcClaimDailyReward(
    { userId: 'user-2', env: { COLLECTOR_URL: ENV.COLLECTOR_URL } },
    logger,
    nk,
    '',
  );
  expect(collector.posts).toHaveLength(0);
});

// ---- The scheduler's tick, the reset, and the state report ----

test('the tick closes ended events and reports rewards without any player calling', () => {
  const module = load();
  const { nk, wallets, collector } = fakeNakama();
  const env = { COLLECTOR_URL: 'http://event-collector:8090/events', COLLECTOR_SERVER_KEY: 'k' };
  call(module.rpcAdminEvent, nk, undefined, {
    eventId: 'tick-cup',
    durationSeconds: 60,
    prizes: { ranks: [100], participation: 0 },
  });
  call(module.rpcJoinEvent, nk, USER_1, { eventId: 'tick-cup' });
  call(module.rpcSubmitResult, nk, USER_1, run('1', { score: 500, kills: 1, coins: 0 }));
  // The event's time runs out. Nobody plays.
  nk.sqlExec('INSERT INTO sandbox_settings (name, value) VALUES ($1, $2)', [
    'clock_offset_seconds',
    '120',
  ]);
  const ticked = JSON.parse(module.rpcAdminTick({ env }, logger, nk, '')) as {
    closedEvents: string[];
  };
  expect(ticked.closedEvents).toEqual(['tick-cup']);
  expect(wallets.get(USER_1)).toBe(100);
  expect(collector.posts.flatMap((post) => post.events)).toHaveLength(1);
  // The next tick has nothing to do.
  expect(
    (JSON.parse(module.rpcAdminTick({ env }, logger, nk, '')) as { closedEvents: string[] })
      .closedEvents,
  ).toEqual([]);
  expect(call(module.rpcAdminTick, nk, USER_1)).toEqual({
    ok: false,
    reason: 'not available to players',
  });
});

test('a reset removes every player and all they did, and leaves the two starting events', () => {
  const module = load();
  const { nk, wallets, ledger, rows, items, users, settings, events } = fakeNakama();
  grant(module, nk, USER_1, 1000);
  call(module.rpcSpend, nk, USER_1, { purchaseId: 'purchase-0001', item: 'weapon:dart' });
  call(module.rpcSubmitResult, nk, USER_1, run('1'));
  call(module.rpcAdminClock, nk, undefined, { advanceSeconds: 3600 });
  call(module.rpcAdminFaults, nk, undefined, { set: { rpc_delay_ms: 100 } });
  call(module.rpcAdminEvent, nk, undefined, { eventId: 'extra-cup' });

  expect(call(module.rpcAdminReset, nk, USER_1)).toEqual({
    ok: false,
    reason: 'not available to players',
  });
  expect(users.size).toBe(1);

  expect(call(module.rpcAdminReset, nk, undefined)).toEqual({ ok: true, playersRemoved: 1 });
  expect([users.size, wallets.size, ledger.size, rows.size, items.size, settings.size]).toEqual([
    0, 0, 0, 0, 0, 0,
  ]);
  expect([...events.keys()].sort()).toEqual(['sprint', 'weekly-arena']);
});

test('the state report names players by the id their game signed in with, and holds no times', () => {
  const module = load();
  const { nk } = fakeNakama();
  grant(module, nk, USER_2, 500);
  call(module.rpcSpend, nk, USER_2, { purchaseId: 'purchase-0001', item: 'weapon:cleave' });
  call(module.rpcJoinEvent, nk, USER_1, { eventId: 'no-such-event' });
  call(module.rpcAdminEvent, nk, undefined, { eventId: 'state-cup' });
  call(module.rpcJoinEvent, nk, USER_1, { eventId: 'state-cup' });
  call(module.rpcSubmitResult, nk, USER_1, run('1', { score: 700, kills: 12, coins: 150 }));

  const text = module.rpcAdminState({}, logger, nk, '');
  const state = JSON.parse(text) as Record<string, unknown>;
  expect(state).toMatchObject({
    ok: true,
    clockOffsetSeconds: 0,
    faults: {},
    players: [
      {
        player: `device-of-${USER_1}`,
        coins: 200,
        runs: 1,
        kills: 12,
        bestScore: 700,
        items: {},
      },
      { player: `device-of-${USER_2}`, coins: 200, runs: 0, items: { 'weapon:cleave': 1 } },
    ],
    ledger: {
      achievement: { entries: 1, coins: 50 },
      admin_grant: { entries: 1, coins: 500 },
      purchase: { entries: 1, coins: -300 },
      run_reward: { entries: 1, coins: 150 },
    },
    events: [
      {
        eventId: 'state-cup',
        status: 'active',
        closed: false,
        joined: [`device-of-${USER_1}`],
        ranking: [{ rank: 1, player: `device-of-${USER_1}`, score: 700 }],
      },
    ],
  });
  // Nothing that differs from one sandbox to the next: no dates, no Nakama ids.
  expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  expect(text).not.toContain(`"${USER_1}"`);
  expect(call(module.rpcAdminState, nk, USER_1)).toEqual({
    ok: false,
    reason: 'not available to players',
  });
});
