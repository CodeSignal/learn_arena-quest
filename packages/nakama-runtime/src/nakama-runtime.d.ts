// The parts of Nakama's server runtime API that this module uses. Nakama
// provides these objects when it loads the module; see
// https://heroiclabs.com/docs/nakama/server-framework/typescript-runtime/

declare namespace nkruntime {
  interface Context {
    userId?: string;
    username?: string;
    /** Values given to the server with --runtime.env. */
    env?: Record<string, string>;
  }

  interface Logger {
    debug(message: string, ...args: unknown[]): void;
    info(message: string, ...args: unknown[]): void;
    warn(message: string, ...args: unknown[]): void;
    error(message: string, ...args: unknown[]): void;
  }

  interface LeaderboardRecord {
    ownerId: string;
    score: number;
    rank: number;
  }

  interface Nakama {
    leaderboardCreate(
      id: string,
      authoritative: boolean,
      sortOrder: 'ascending' | 'descending',
      operator: 'best' | 'set' | 'increment' | 'decrement',
      resetSchedule?: string | null,
      metadata?: Record<string, unknown> | null,
    ): void;
    leaderboardDelete(id: string): void;
    /** Deletes an account and everything Nakama keeps for it. */
    accountDeleteId(userId: string, recorded?: boolean): void;
    leaderboardRecordWrite(
      id: string,
      ownerId: string,
      username?: string,
      score?: number,
      subscore?: number,
      metadata?: Record<string, unknown>,
    ): LeaderboardRecord;
    leaderboardRecordsList(
      id: string,
      ownerIds?: string[],
      limit?: number,
      cursor?: string,
      overrideExpiry?: number,
    ): { records?: LeaderboardRecord[]; ownerRecords?: LeaderboardRecord[] };
    /** The account's wallet: currency name to amount. */
    accountGetId(userId: string): {
      wallet: Record<string, number> | string;
      devices?: { id: string }[];
    };
    /** Calls another service. Throws when it cannot be reached in time. */
    httpRequest(
      url: string,
      method: 'get' | 'post' | 'put' | 'patch' | 'delete',
      headers?: Record<string, string>,
      body?: string,
      timeoutMs?: number,
    ): { code: number; body: string };
    /** Changes a wallet by the given amounts. Throws when a balance would go below zero. */
    walletUpdate(
      userId: string,
      changeset: Record<string, number>,
      metadata?: Record<string, unknown>,
      updateLedger?: boolean,
    ): { updated: Record<string, number>; previous: Record<string, number> };
    metricsCounterAdd(name: string, tags: Record<string, string>, delta: number): void;
    sqlExec(query: string, parameters?: unknown[]): { rowsAffected: number };
    sqlQuery(query: string, parameters?: unknown[]): Record<string, unknown>[];
  }

  type RpcFunction = (ctx: Context, logger: Logger, nk: Nakama, payload: string) => string;

  interface Initializer {
    registerRpc(id: string, fn: RpcFunction): void;
  }
}
