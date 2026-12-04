import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { grafanaSignIn } from './events-shared.js';
import { join } from 'node:path';

// Checks for any profile that runs Nakama: coins kept by the server, rewards,
// live events, the sandbox clock, and the fault switches. Each such profile's
// spec file calls these.
//
// These tests move the game server's clock and switch faults on, which every
// player in the sandbox feels. They run one after another, and nothing else
// in the test suite depends on the clock or on coins.

const API = '/api/nakama';

/** The key for server-to-server calls, generated at `make up`. Never logged. */
function httpKey(): string | undefined {
  try {
    const text = readFileSync(join(process.cwd(), '.secrets/sandbox.env'), 'utf8');
    return /^NAKAMA_RUNTIME_HTTP_KEY=(.+)$/m.exec(text)?.[1]?.trim() || undefined;
  } catch {
    return undefined;
  }
}

interface Player {
  token: string;
  userId: string;
}

let counter = 0;
function unique(prefix: string): string {
  counter += 1;
  return `${prefix}-${String(Date.now())}-${String(counter)}-${String(Math.floor(Math.random() * 1e6))}`;
}

async function signIn(
  request: APIRequestContext,
  deviceId = unique('e2e-device'),
): Promise<Player> {
  const response = await request.post(`${API}/v2/account/authenticate/device?create=true`, {
    data: { id: deviceId },
  });
  expect(response.status()).toBe(200);
  const { token } = (await response.json()) as { token: string };
  const claims = JSON.parse(
    Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'),
  ) as { uid: string };
  return { token, userId: claims.uid };
}

async function rpc<T>(
  request: APIRequestContext,
  player: Player,
  name: string,
  body: unknown = {},
): Promise<T> {
  const response = await request.post(`${API}/v2/rpc/${name}?unwrap`, {
    headers: { authorization: `Bearer ${player.token}` },
    data: body,
  });
  expect(response.status(), `${name}: ${await response.text()}`).toBe(200);
  return (await response.json()) as T;
}

async function admin<T>(request: APIRequestContext, name: string, body: unknown = {}): Promise<T> {
  const response = await request.post(
    `${API}/v2/rpc/${name}?unwrap&http_key=${encodeURIComponent(httpKey() ?? '')}`,
    { data: body },
  );
  expect(response.status(), name).toBe(200);
  return (await response.json()) as T;
}

function run(change: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    runId: unique('e2e-run'),
    displayName: 'Tester',
    score: 1200,
    kills: 3,
    coins: 150,
    durationSeconds: 60,
    outcome: 'defeated',
    configVersion: '3.0.0',
    seed: 1,
    flags: {},
    experiments: {},
    ...change,
  };
}

interface Submitted {
  accepted: boolean;
  duplicate: boolean;
  balance: number;
  coinsSaved: boolean;
  rewards: { id: string; coins: number }[];
}
interface Wallet {
  balance: number;
  recent: { transactionId: string; amount: number; reason: string; balanceAfter: number }[];
}
interface Listed {
  now: string;
  events: {
    eventId: string;
    status: string;
    joined: boolean;
    players: number;
    rank?: number;
    score?: number;
  }[];
}

async function waitForGame(page: Page): Promise<void> {
  await page.waitForFunction(
    () => (window as unknown as { __arena?: { ready?: boolean } }).__arena?.ready === true,
  );
}

/** One alert rule's state, as Grafana reports it: inactive, pending, or firing. */
async function alertState(request: APIRequestContext, title: string): Promise<string | undefined> {
  const signIn = grafanaSignIn();
  const response = await request.get('/grafana/api/prometheus/grafana/api/v1/rules', {
    headers: signIn
      ? {
          authorization: `Basic ${Buffer.from(`${signIn.user}:${signIn.password}`).toString('base64')}`,
        }
      : {},
  });
  expect(response.status()).toBe(200);
  const body = (await response.json()) as {
    data: { groups: { rules: { name: string; state: string }[] }[] };
  };
  return body.data.groups.flatMap((group) => group.rules).find((rule) => rule.name === title)
    ?.state;
}

/**
 * `alerts`: also check that a fault makes its alert fire. For profiles that
 * run Prometheus and Grafana beside the game server.
 * `collector`: also check that rewards reach the event collector. For
 * profiles that run it.
 */
export function defineBackendTests(options: { alerts?: boolean; collector?: boolean } = {}): void {
  test.describe('coins, rewards, live events, the clock, and faults', () => {
    test.describe.configure({ mode: 'serial' });
    test.skip(() => !httpKey(), 'no .secrets/sandbox.env beside the tests');

    test("a run's coins are added by the server, once, however often the run is sent", async ({
      request,
    }) => {
      const player = await signIn(request);
      const report = run();
      const first = await rpc<Submitted>(request, player, 'submit_result', report);
      expect(first).toMatchObject({
        accepted: true,
        duplicate: false,
        balance: 150,
        coinsSaved: true,
      });
      const again = await rpc<Submitted>(request, player, 'submit_result', report);
      expect(again).toMatchObject({ duplicate: true, balance: 150 });
      const wallet = await rpc<Wallet>(request, player, 'wallet');
      expect(wallet.balance).toBe(150);
      expect(wallet.recent).toHaveLength(1);
      expect(wallet.recent[0]).toMatchObject({
        amount: 150,
        reason: 'run_reward',
        balanceAfter: 150,
      });
    });

    test('a purchase is paid for once, at the price the server works out', async ({ request }) => {
      const player = await signIn(request);
      await admin(request, 'admin_grant', {
        playerId: player.userId,
        transactionId: unique('e2e-grant'),
        amount: 500,
      });
      const purchase = { purchaseId: unique('e2e-buy'), item: 'weapon:dart', amount: 400 };
      expect(await rpc(request, player, 'spend', purchase)).toMatchObject({
        ok: true,
        duplicate: false,
        balance: 100,
        price: 400,
        items: { 'weapon:dart': 1 },
      });
      // The same purchase again: nothing more is taken or given.
      expect(await rpc(request, player, 'spend', purchase)).toMatchObject({
        ok: true,
        duplicate: true,
        balance: 100,
      });
      // A weapon is bought once; the balance does not cover the next one.
      expect(
        await rpc(request, player, 'spend', { purchaseId: unique('e2e-buy'), item: 'weapon:dart' }),
      ).toMatchObject({ ok: false, reason: 'already owned' });
      expect(
        await rpc(request, player, 'spend', {
          purchaseId: unique('e2e-buy'),
          item: 'weapon:orbit',
        }),
      ).toMatchObject({ ok: false, reason: 'not enough coins', balance: 100 });
      const account = await rpc<Wallet & { items: Record<string, number> }>(
        request,
        player,
        'wallet',
      );
      expect(account.balance).toBe(100);
      expect(account.items).toEqual({ 'weapon:dart': 1 });
    });

    test('a game cannot name its own price or buy what is not for sale', async ({ request }) => {
      const player = await signIn(request);
      await admin(request, 'admin_grant', {
        playerId: player.userId,
        transactionId: unique('e2e-grant'),
        amount: 1000,
      });
      const buy = (change: Record<string, unknown>): Promise<Record<string, unknown>> =>
        rpc(request, player, 'spend', { purchaseId: unique('e2e-buy'), ...change });
      // The price the game expected is not the server's: nothing is sold.
      for (const amount of [1, 0, -400, 399]) {
        expect(await buy({ item: 'weapon:dart', amount })).toMatchObject({
          ok: false,
          reason: 'the price is 400',
        });
      }
      for (const item of ['weapon:excalibur', 'permanent:luck', 'coins:1000', '']) {
        expect(await buy({ item })).toMatchObject({ ok: false });
      }
      expect((await rpc<Wallet>(request, player, 'wallet')).balance).toBe(1000);
      // An upgrade costs more with each level: 150, then 240.
      expect(await buy({ item: 'permanent:vitality' })).toMatchObject({ ok: true, price: 150 });
      expect(await buy({ item: 'permanent:vitality', amount: 150 })).toMatchObject({
        ok: false,
        reason: 'the price is 240',
      });
      expect(await buy({ item: 'permanent:vitality', amount: 240 })).toMatchObject({
        ok: true,
        price: 240,
        balance: 610,
        items: { 'permanent:vitality': 2 },
      });
    });

    test('the first-ten-kills achievement is granted once', async ({ request }) => {
      const player = await signIn(request);
      const few = await rpc<Submitted>(
        request,
        player,
        'submit_result',
        run({ kills: 6, coins: 0 }),
      );
      expect(few.rewards).toEqual([]);
      const reaching = run({ kills: 6, coins: 0 });
      const reached = await rpc<Submitted>(request, player, 'submit_result', reaching);
      expect(reached.rewards).toEqual([
        { id: 'first_10_kills', title: 'First ten kills', coins: 50 },
      ]);
      // The same run delivered again, and a later run, grant nothing more.
      expect((await rpc<Submitted>(request, player, 'submit_result', reaching)).rewards).toEqual(
        [],
      );
      const later = await rpc<Submitted>(
        request,
        player,
        'submit_result',
        run({ kills: 9, coins: 0 }),
      );
      expect(later.rewards).toEqual([]);
      expect(later.balance).toBe(50);
    });

    test('a player can call none of the admin RPCs, and nobody can without the key', async ({
      request,
    }) => {
      const player = await signIn(request);
      for (const name of ['admin_clock', 'admin_faults', 'admin_event', 'admin_grant']) {
        expect(
          await rpc(request, player, name, {
            advanceSeconds: 86_400,
            set: { rpc_error_rate: 1 },
            eventId: 'e2e-forbidden',
            playerId: player.userId,
            transactionId: unique('e2e-grant'),
            amount: 1000,
          }),
        ).toEqual({ ok: false, reason: 'not available to players' });
        expect((await request.post(`${API}/v2/rpc/${name}?unwrap`, { data: {} })).status()).toBe(
          401,
        );
        expect(
          (
            await request.post(`${API}/v2/rpc/${name}?unwrap&http_key=wrong`, { data: {} })
          ).status(),
        ).toBe(401);
      }
      expect((await rpc<Wallet>(request, player, 'wallet')).balance).toBe(0);
    });

    test('the daily reward is granted once per day of the sandbox clock', async ({ request }) => {
      const player = await signIn(request);
      interface Daily {
        granted: boolean;
        balance: number;
      }
      expect(await rpc<Daily>(request, player, 'claim_daily_reward')).toMatchObject({
        granted: true,
        balance: 100,
      });
      expect(await rpc<Daily>(request, player, 'claim_daily_reward')).toMatchObject({
        granted: false,
        balance: 100,
      });
      const before = await admin<{ now: string }>(request, 'admin_clock');
      const after = await admin<{ now: string; offsetSeconds: number }>(request, 'admin_clock', {
        advanceSeconds: 86_400,
      });
      expect(Date.parse(after.now) - Date.parse(before.now)).toBeGreaterThanOrEqual(86_399_000);
      expect(await rpc<Daily>(request, player, 'claim_daily_reward')).toMatchObject({
        granted: true,
        balance: 200,
      });
    });

    test('a live event ranks the players who joined and pays its prizes once when it ends', async ({
      request,
    }) => {
      const eventId = unique('e2e-cup').toLowerCase().slice(0, 40);
      expect(
        await admin(request, 'admin_event', {
          eventId,
          name: 'Test cup',
          durationSeconds: 3600,
          prizes: { ranks: [100, 60], participation: 10 },
        }),
      ).toMatchObject({ ok: true });

      const scores = [900, 1500, 300];
      const players: Player[] = [];
      for (const score of scores) {
        const player = await signIn(request);
        players.push(player);
        expect(await rpc(request, player, 'join_event', { eventId })).toMatchObject({ ok: true });
        await rpc(request, player, 'submit_result', run({ score, coins: 0 }));
      }
      // Someone who did not join plays too. Their score is not in the event.
      const outsider = await signIn(request);
      await rpc(request, outsider, 'submit_result', run({ score: 4000, coins: 0 }));

      const during = (await rpc<Listed>(request, players[0] as Player, 'list_events')).events.find(
        (event) => event.eventId === eventId,
      );
      expect(during).toMatchObject({
        status: 'active',
        joined: true,
        players: 3,
        rank: 2,
        score: 900,
      });

      // Move the clock past the end. The event closes and pays out.
      const moved = await admin<{ closedEvents: string[] }>(request, 'admin_clock', {
        advanceSeconds: 3601,
      });
      expect(moved.closedEvents).toContain(eventId);
      const balances = async (): Promise<number[]> =>
        Promise.all(
          [...players, outsider].map(
            async (player) => (await rpc<Wallet>(request, player, 'wallet')).balance,
          ),
        );
      expect(await balances()).toEqual([60, 100, 10, 0]);

      // Listing again and moving the clock again pay nothing more.
      const ended = (await rpc<Listed>(request, players[0] as Player, 'list_events')).events.find(
        (event) => event.eventId === eventId,
      );
      expect(ended?.status).toBe('ended');
      await admin(request, 'admin_clock', { advanceSeconds: 60 });
      expect(await balances()).toEqual([60, 100, 10, 0]);
      expect(await rpc(request, outsider, 'join_event', { eventId })).toEqual({
        ok: false,
        reason: 'the event has ended',
      });
    });

    test('with reward writes failing, a run is still recorded and its coins arrive on a later try', async ({
      request,
    }) => {
      const player = await signIn(request);
      const report = run({ kills: 12 });
      try {
        expect(
          await admin(request, 'admin_faults', { set: { reward_failure_rate: 1 } }),
        ).toMatchObject({ ok: true, faults: { reward_failure_rate: 1 } });
        const failed = await rpc<Submitted>(request, player, 'submit_result', report);
        expect(failed).toMatchObject({
          accepted: true,
          coinsSaved: false,
          balance: 0,
          rewards: [],
        });
      } finally {
        await admin(request, 'admin_faults', { clear: true });
      }
      // The game sends the same run again: the coins and the achievement arrive once.
      const retried = await rpc<Submitted>(request, player, 'submit_result', report);
      expect(retried).toMatchObject({ duplicate: true, coinsSaved: true, balance: 200 });
      expect(retried.rewards.map((reward) => reward.id)).toEqual(['first_10_kills']);
      await rpc(request, player, 'submit_result', report);
      expect((await rpc<Wallet>(request, player, 'wallet')).balance).toBe(200);
    });

    test('a slow or failing game server is felt by its callers, and clearing the faults ends it', async ({
      request,
    }) => {
      const player = await signIn(request);
      try {
        await admin(request, 'admin_faults', { set: { rpc_delay_ms: 700 } });
        const started = Date.now();
        await rpc(request, player, 'wallet');
        expect(Date.now() - started).toBeGreaterThanOrEqual(650);

        await admin(request, 'admin_faults', { clear: true, set: { rpc_error_rate: 1 } });
        const failing = await request.post(`${API}/v2/rpc/wallet?unwrap`, {
          headers: { authorization: `Bearer ${player.token}` },
          data: {},
        });
        expect(failing.status()).toBe(500);
        // A fault that does not exist, or a value out of range, is refused.
        expect(await admin(request, 'admin_faults', { set: { made_up: 1 } })).toMatchObject({
          ok: false,
        });
        expect(await admin(request, 'admin_faults', { set: { rpc_error_rate: 2 } })).toMatchObject({
          ok: false,
        });
      } finally {
        expect(await admin(request, 'admin_faults', { clear: true })).toMatchObject({
          ok: true,
          faults: {},
        });
      }
      expect(await rpc(request, player, 'wallet')).toMatchObject({ ok: true, balance: 0 });
    });

    test('in the game: the daily reward, a purchase paid for on the server, and joining an event', async ({
      page,
      request,
    }) => {
      test.setTimeout(90_000);
      const eventId = unique('e2e-open').toLowerCase().slice(0, 40);
      await admin(request, 'admin_event', {
        eventId,
        name: 'Open house',
        durationSeconds: 30 * 86_400,
      });

      await page.goto('/game/?test=1&seed=1');
      await waitForGame(page);
      const coins = page.getByTestId('hub-coins');
      await expect(coins).toHaveText('0');

      // The daily reward: coins from the server, once.
      await page.getByTestId('hub-daily').click();
      await expect(coins).toHaveText('100');
      await expect(page.getByTestId('hub-message')).toContainText('Daily reward: +100 coins');
      await page.getByTestId('hub-daily').click();
      await expect(page.getByTestId('hub-message')).toContainText('already claimed');
      await expect(coins).toHaveText('100');

      // The game signs in with the id it keeps in this browser. Signing in
      // with the same id finds the same player on the server.
      const deviceId = await page.evaluate(
        () =>
          (JSON.parse(localStorage.getItem('arena-quest.profile') ?? '{}') as { playerId: string })
            .playerId,
      );
      const player = await signIn(request, deviceId);
      expect((await rpc<Wallet>(request, player, 'wallet')).balance).toBe(100);

      // A grant from whoever runs the sandbox shows up after a reload.
      await admin(request, 'admin_grant', {
        playerId: player.userId,
        transactionId: unique('e2e-grant'),
        amount: 400,
        note: 'browser test',
      });
      await page.reload();
      await waitForGame(page);
      await expect(coins).toHaveText('500');

      // Buying the Cleave (300 coins): the server takes the coins.
      await page
        .getByTestId('hub-shop')
        .getByRole('button', { name: /Cleave/ })
        .click();
      await expect(coins).toHaveText('200');
      const wallet = await rpc<Wallet>(request, player, 'wallet');
      expect(wallet.balance).toBe(200);
      expect(wallet.recent[0]).toMatchObject({
        amount: -300,
        reason: 'purchase',
        balanceAfter: 200,
      });

      // Joining the event.
      const row = page.locator(`[data-event="${eventId}"]`);
      await expect(row).toContainText('Open house');
      await row.getByRole('button', { name: 'Join' }).click();
      await expect(row).toContainText('Joined. Play a run to post a score');
      await expect(row.getByRole('button', { name: 'Join' })).toHaveCount(0);
      const listed = (await rpc<Listed>(request, player, 'list_events')).events.find(
        (event) => event.eventId === eventId,
      );
      expect(listed).toMatchObject({ joined: true, players: 1 });
    });

    test('when the server cannot take the coins, nothing is bought', async ({ page, request }) => {
      test.setTimeout(60_000);
      await page.goto('/game/?test=1&seed=1');
      await waitForGame(page);
      const deviceId = await page.evaluate(
        () =>
          (JSON.parse(localStorage.getItem('arena-quest.profile') ?? '{}') as { playerId: string })
            .playerId,
      );
      const player = await signIn(request, deviceId);
      await admin(request, 'admin_grant', {
        playerId: player.userId,
        transactionId: unique('e2e-grant'),
        amount: 400,
      });
      await page.reload();
      await waitForGame(page);
      await expect(page.getByTestId('hub-coins')).toHaveText('400');

      // The spend call fails on its way to the server.
      await page.route('**/api/nakama/v2/rpc/spend**', (route) => route.abort());
      const cleave = page.getByTestId('hub-shop').getByRole('button', { name: /Cleave/ });
      await cleave.click();
      await expect(page.getByTestId('hub-message')).toContainText('Not bought');
      await expect(page.getByTestId('hub-coins')).toHaveText('400');
      await expect(cleave).toContainText('300');
      expect((await rpc<Wallet>(request, player, 'wallet')).balance).toBe(400);
    });

    test('an event that ends is closed and paid by the scheduler, with nobody playing', async ({
      request,
    }) => {
      test.setTimeout(180_000);
      const eventId = unique('e2e-timed').toLowerCase().slice(0, 40);
      // The shortest event there is: one minute.
      await admin(request, 'admin_event', {
        eventId,
        durationSeconds: 60,
        prizes: { ranks: [100], participation: 0 },
      });
      const player = await signIn(request);
      expect(await rpc(request, player, 'join_event', { eventId })).toMatchObject({ ok: true });
      await rpc(request, player, 'submit_result', run({ score: 900, coins: 0 }));
      expect((await rpc<Wallet>(request, player, 'wallet')).balance).toBe(0);
      // Nothing is called that closes events: reading a wallet does not. The
      // prize arrives once the minute is up and the scheduler has ticked.
      await expect
        .poll(async () => (await rpc<Wallet>(request, player, 'wallet')).balance, {
          timeout: 120_000,
          intervals: [5000],
        })
        .toBe(100);
    });

    test('the game server reports the rewards it grants to the event collector, once each', async ({
      request,
    }) => {
      test.skip(!options.collector, 'this profile has no event collector');
      test.setTimeout(60_000);
      interface Summary {
        bySource: Record<string, number>;
        byType: Record<string, number>;
      }
      const summary = async (): Promise<Summary> =>
        (await (await request.get('/events-api/summary')).json()) as Summary;
      const before = await summary();
      const player = await signIn(request);
      // A daily reward and an achievement: two rewards, reported by the server.
      await rpc(request, player, 'claim_daily_reward');
      await rpc(request, player, 'submit_result', run({ kills: 12, coins: 0 }));
      await expect
        .poll(async () => (await summary()).byType.reward_granted ?? 0, { timeout: 30_000 })
        .toBe((before.byType.reward_granted ?? 0) + 2);
      expect((await summary()).bySource.server ?? 0).toBe((before.bySource.server ?? 0) + 2);
      // Claiming again and sending more runs reports nothing twice.
      await rpc(request, player, 'claim_daily_reward');
      await rpc(request, player, 'submit_result', run({ kills: 1, coins: 0 }));
      expect((await summary()).byType.reward_granted ?? 0).toBe(
        (before.byType.reward_granted ?? 0) + 2,
      );

      // A browser cannot pass its events off as the server's: the key it
      // offers never reaches the collector, and what it sends is stored as a game's.
      const forged = await request.post('/events-api/events', {
        headers: { 'x-server-key': 'guessed' },
        data: {
          events: [
            {
              eventId: unique('e2e-forged'),
              schemaVersion: 1,
              eventType: 'reward_granted',
              occurredAt: new Date().toISOString(),
              playerId: 'e2e-forger',
              source: 'server',
              properties: { rewardId: 'made_up', reason: 'achievement', coins: 1_000_000 },
            },
          ],
        },
      });
      expect(await forged.json()).toMatchObject({ accepted: 1 });
      expect((await summary()).bySource.server ?? 0).toBe((before.bySource.server ?? 0) + 2);
    });

    test('a fault in the game server makes its alert fire, and clearing it ends the alert', async ({
      request,
    }) => {
      test.skip(!options.alerts, 'this profile has no Prometheus or Grafana');
      test.setTimeout(480_000);
      const title = 'Coins and rewards are not being saved';
      // An earlier test made reward writes fail for a moment, which trips this
      // same alert. Start once it has gone quiet again.
      await expect
        .poll(() => alertState(request, title), { timeout: 180_000, intervals: [5000] })
        .toBe('inactive');
      const player = await signIn(request);
      try {
        await admin(request, 'admin_faults', { set: { reward_failure_rate: 1 } });
        // Runs keep arriving, as they would from players, and every one's
        // coins fail to save. The alert needs the failures to last.
        await expect
          .poll(
            async () => {
              await rpc(request, player, 'submit_result', run());
              return alertState(request, title);
            },
            { timeout: 180_000, intervals: [2000] },
          )
          .toBe('firing');
      } finally {
        await admin(request, 'admin_faults', { clear: true });
      }
      // With the fault gone, new runs save their coins and the alert stops.
      await expect
        .poll(
          async () => {
            await rpc(request, player, 'submit_result', run());
            return alertState(request, title);
          },
          { timeout: 180_000, intervals: [3000] },
        )
        .toBe('inactive');
    });
  });
}
