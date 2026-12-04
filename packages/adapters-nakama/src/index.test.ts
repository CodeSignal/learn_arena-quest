import {
  backendContract,
  economyContract,
  eventsContract,
  SAMPLE_RUN,
} from '@arena-quest/test-utils';
import { expect, test } from 'vitest';
import { createNakamaBackend, createNakamaServices } from './index.js';

/** A session token shaped like Nakama's: a JWT whose payload names the user. */
function tokenFor(uid: string): string {
  return `x.${btoa(JSON.stringify({ uid }))}.y`;
}

interface Call {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

/** A stand-in for Nakama behind the proxy, good enough to exercise the adapter. */
function fakeNakama(
  overrides: {
    expireOnce?: boolean;
    refuse?: string;
    balance?: number;
    answer?: Record<string, unknown>;
  } = {},
) {
  const calls: Call[] = [];
  let stored: string | undefined;
  let expired = overrides.expireOnce === true;
  let balance = overrides.balance ?? 150;
  let claimed = false;
  const purchases = new Set<string>();
  const joined = new Set<string>();
  const reply = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status });

  const fetchFake: typeof fetch = (input, init) => {
    const path = String(input).replace('/api/nakama', '');
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init?.method ?? 'GET', path, headers, body });

    if (path.startsWith('/v2/account/authenticate/device')) {
      return Promise.resolve(reply(200, { token: tokenFor('user-1') }));
    }
    if (headers.Authorization !== `Bearer ${tokenFor('user-1')}`) {
      return Promise.resolve(reply(401, {}));
    }
    if (expired) {
      expired = false;
      return Promise.resolve(reply(401, {}));
    }
    if (path === '/v2/storage' && init?.method === 'PUT') {
      stored = (body as { objects: { value: string }[] }).objects[0]?.value;
      return Promise.resolve(reply(200, {}));
    }
    if (path === '/v2/storage') {
      return Promise.resolve(reply(200, { objects: stored ? [{ value: stored }] : [] }));
    }
    if (path.startsWith('/v2/rpc/submit_result')) {
      const result = overrides.refuse
        ? { accepted: false, reason: overrides.refuse }
        : {
            accepted: true,
            duplicate: false,
            best: (body as { score: number }).score,
            ...overrides.answer,
          };
      // As Nakama answers a request made with "unwrap": the RPC's JSON itself.
      return Promise.resolve(reply(200, result));
    }
    if (path.startsWith('/v2/rpc/wallet')) {
      return Promise.resolve(
        reply(200, {
          ok: true,
          balance,
          items: { 'weapon:dart': purchases.size > 0 ? 1 : 0, 'permanent:vitality': 2, bad: 'x' },
          recent: [],
        }),
      );
    }
    if (path.startsWith('/v2/rpc/spend')) {
      const request = body as { purchaseId: string; amount: number };
      if (!purchases.has(request.purchaseId)) {
        if (request.amount > balance) {
          return Promise.resolve(
            reply(200, { ok: false, duplicate: false, balance, reason: 'not enough coins' }),
          );
        }
        purchases.add(request.purchaseId);
        balance -= request.amount;
      }
      return Promise.resolve(reply(200, { ok: true, duplicate: false, balance }));
    }
    if (path.startsWith('/v2/rpc/claim_daily_reward')) {
      const granted = !claimed;
      claimed = true;
      balance += granted ? 100 : 0;
      return Promise.resolve(
        reply(200, {
          ok: true,
          granted,
          coins: 100,
          balance,
          nextClaimAt: '2026-12-05T00:00:00.000Z',
        }),
      );
    }
    if (path.startsWith('/v2/rpc/list_events')) {
      return Promise.resolve(
        reply(200, {
          ok: true,
          now: '2026-12-04T12:00:00.000Z',
          events: [
            {
              eventId: 'sprint',
              name: 'Ten-minute sprint',
              startsAt: '2026-12-04T11:55:00.000Z',
              endsAt: '2026-12-04T12:05:00.000Z',
              status: 'active',
              minRuns: 0,
              eligible: true,
              prizes: { ranks: [100, 60, 40], participation: 10 },
              players: 3,
              joined: joined.has('sprint'),
              ...(joined.has('sprint') ? { rank: 2, score: 900 } : {}),
            },
            { eventId: 'broken', status: 'sideways' },
          ],
        }),
      );
    }
    if (path.startsWith('/v2/rpc/join_event')) {
      const id = (body as { eventId: string }).eventId;
      if (id !== 'sprint') {
        return Promise.resolve(reply(200, { ok: false, reason: 'no such event' }));
      }
      joined.add(id);
      return Promise.resolve(reply(200, { ok: true, alreadyJoined: false }));
    }
    if (path.startsWith('/v2/leaderboard/')) {
      return Promise.resolve(
        reply(200, {
          records: [
            { owner_id: 'user-2', username: 'Rival', score: '5000', rank: '1' },
            { owner_id: 'user-1', username: 'Hunter', score: '1200', rank: '2' },
          ],
        }),
      );
    }
    return Promise.resolve(reply(404, {}));
  };
  return { fetchFake, calls };
}

const dead: typeof fetch = () => Promise.reject(new TypeError('network down'));
const broken: typeof fetch = () => Promise.resolve(new Response('oops', { status: 503 }));

backendContract('nakama, reachable', () =>
  createNakamaBackend({ baseUrl: '/api/nakama', fetch: fakeNakama().fetchFake }),
);
// The outage tests: the game must be able to carry on whatever the server does.
backendContract('nakama, network down', () =>
  createNakamaBackend({ baseUrl: '/api/nakama', fetch: dead, retries: 1 }),
);
backendContract('nakama, answering 503', () =>
  createNakamaBackend({ baseUrl: '/api/nakama', fetch: broken, retries: 1 }),
);

test('signing in sends no server key and learns the player id', async () => {
  const { fetchFake, calls } = fakeNakama();
  const backend = createNakamaBackend({ baseUrl: '/api/nakama', fetch: fetchFake });
  expect(await backend.connect('device-0123456789')).toBe(true);
  expect(backend.playerId()).toBe('user-1');
  expect(calls[0]?.path).toBe('/v2/account/authenticate/device?create=true');
  expect(calls[0]?.headers.Authorization).toBeUndefined();
  expect(backend.state().status).toBe('ok');
});

test('a profile is saved for its owner only and read back', async () => {
  const { fetchFake, calls } = fakeNakama();
  const backend = createNakamaBackend({ baseUrl: '/api/nakama', fetch: fetchFake });
  await backend.connect('device-0123456789');
  expect(await backend.loadProfile()).toBeNull();
  expect(await backend.saveProfile({ coins: 42 })).toBe(true);
  expect(await backend.loadProfile()).toEqual({ coins: 42 });
  const write = calls.find((call) => call.method === 'PUT');
  expect(write?.body).toMatchObject({ objects: [{ permission_read: 1, permission_write: 1 }] });
});

test('an accepted run is saved and a refused one says why', async () => {
  const accepted = createNakamaBackend({ baseUrl: '/api/nakama', fetch: fakeNakama().fetchFake });
  await accepted.connect('device-0123456789');
  expect(await accepted.submitRun(SAMPLE_RUN)).toEqual({ saved: true, best: 1200 });

  const refusing = createNakamaBackend({
    baseUrl: '/api/nakama',
    fetch: fakeNakama({ refuse: 'score is too high' }).fetchFake,
  });
  await refusing.connect('device-0123456789');
  const outcome = await refusing.submitRun(SAMPLE_RUN);
  expect(outcome.saved).toBe(false);
  expect(outcome.reason).toContain('score is too high');
});

test('an expired session is renewed once and the call repeated', async () => {
  const { fetchFake, calls } = fakeNakama({ expireOnce: true });
  const backend = createNakamaBackend({ baseUrl: '/api/nakama', fetch: fetchFake });
  await backend.connect('device-0123456789');
  expect(await backend.saveProfile({ coins: 1 })).toBe(true);
  const signIns = calls.filter((call) => call.path.startsWith('/v2/account/authenticate'));
  expect(signIns).toHaveLength(2);
});

test('scores come back as numbers, highest first', async () => {
  const backend = createNakamaBackend({ baseUrl: '/api/nakama', fetch: fakeNakama().fetchFake });
  await backend.connect('device-0123456789');
  expect(await backend.topScores(10)).toEqual([
    { playerId: 'user-2', displayName: 'Rival', score: 5000, rank: 1 },
    { playerId: 'user-1', displayName: 'Hunter', score: 1200, rank: 2 },
  ]);
});

test('with the network down, requests are retried a bounded number of times', async () => {
  let attempts = 0;
  const counting: typeof fetch = () => {
    attempts += 1;
    return Promise.reject(new TypeError('network down'));
  };
  const backend = createNakamaBackend({ baseUrl: '/api/nakama', fetch: counting, retries: 2 });
  expect(await backend.connect('device-0123456789')).toBe(false);
  expect(attempts).toBe(3);
  expect(backend.state()).toMatchObject({ provider: 'nakama', status: 'degraded' });
  expect(backend.state().detail).toMatch(/cannot be reached/);
});

test('an RPC answer wrapped in a payload field is read too, and nonsense is not taken as success', async () => {
  const wrapping: typeof fetch = (input) => {
    const path = String(input);
    if (path.includes('authenticate')) {
      return Promise.resolve(new Response(JSON.stringify({ token: tokenFor('user-1') })));
    }
    return Promise.resolve(
      new Response(JSON.stringify({ payload: JSON.stringify({ accepted: true, best: 77 }) })),
    );
  };
  const wrapped = createNakamaBackend({ baseUrl: '/api/nakama', fetch: wrapping });
  await wrapped.connect('device-0123456789');
  expect(await wrapped.submitRun(SAMPLE_RUN)).toEqual({ saved: true, best: 77 });

  const nonsense: typeof fetch = (input) =>
    Promise.resolve(
      new Response(
        JSON.stringify(String(input).includes('authenticate') ? { token: tokenFor('u') } : {}),
      ),
    );
  const confused = createNakamaBackend({ baseUrl: '/api/nakama', fetch: nonsense });
  await confused.connect('device-0123456789');
  const outcome = await confused.submitRun(SAMPLE_RUN);
  expect(outcome.saved).toBe(false);
  expect(outcome.reason).toMatch(/could not be read/);
});

// ---- Coins and live events ----

async function connected(fetchFake: typeof fetch) {
  const services = createNakamaServices({ baseUrl: '/api/nakama', fetch: fetchFake, retries: 1 });
  await services.backend.connect('device-0123456789');
  return services;
}

economyContract('nakama, reachable', async () => (await connected(fakeNakama().fetchFake)).economy);
economyContract('nakama, network down', async () => (await connected(dead)).economy);
economyContract('nakama, answering 503', async () => (await connected(broken)).economy);
eventsContract('nakama, reachable', async () => (await connected(fakeNakama().fetchFake)).events);
eventsContract('nakama, network down', async () => (await connected(dead)).events);
eventsContract('nakama, answering 503', async () => (await connected(broken)).events);

test("the server's answer for a run carries the balance and any rewards", async () => {
  const { backend } = await connected(
    fakeNakama({
      answer: {
        balance: 350,
        coinsSaved: true,
        rewards: [{ id: 'first_10_kills', title: 'First ten kills', coins: 50 }, { nonsense: 1 }],
      },
    }).fetchFake,
  );
  expect(await backend.submitRun(SAMPLE_RUN)).toEqual({
    saved: true,
    best: 1200,
    balance: 350,
    rewards: [{ id: 'first_10_kills', title: 'First ten kills', coins: 50 }],
  });
});

test('a run is worth sending again when the server was unreachable or kept the run but not its coins', async () => {
  const unreachable = await connected(dead);
  expect(await unreachable.backend.submitRun(SAMPLE_RUN)).toMatchObject({
    saved: false,
    retry: true,
  });

  const halfSaved = await connected(
    fakeNakama({ answer: { coinsSaved: false, balance: 0 } }).fetchFake,
  );
  expect(await halfSaved.backend.submitRun(SAMPLE_RUN)).toMatchObject({ saved: true, retry: true });

  // A refusal is final: the same run will be refused again.
  const refusing = await connected(fakeNakama({ refuse: 'score is too high' }).fetchFake);
  expect((await refusing.backend.submitRun(SAMPLE_RUN)).retry).toBeUndefined();
});

test('coins are spent on the server, once per purchase, and a refusal changes nothing', async () => {
  const { economy } = await connected(fakeNakama({ balance: 150 }).fetchFake);
  expect(await economy.account()).toEqual({ balance: 150, items: { 'permanent:vitality': 2 } });
  const purchase = { purchaseId: 'purchase-0001', amount: 100, item: 'weapon:dart' };
  expect(await economy.spend(purchase)).toEqual({ status: 'ok', balance: 50 });
  expect(await economy.spend(purchase)).toEqual({ status: 'ok', balance: 50 });
  expect(await economy.spend({ ...purchase, purchaseId: 'purchase-0002' })).toEqual({
    status: 'refused',
    reason: 'not enough coins',
  });
  expect(await economy.account()).toEqual({
    balance: 50,
    items: { 'weapon:dart': 1, 'permanent:vitality': 2 },
  });
});

test('with the server unreachable a spend fails, and is never reported as done or as local', async () => {
  const { economy } = await connected(dead);
  const outcome = await economy.spend({ purchaseId: 'purchase-0001', amount: 10, item: 'x' });
  expect(outcome.status).toBe('failed');
  expect(await economy.account()).toBeNull();
  expect(await economy.claimDailyReward()).toBeNull();
  expect(economy.state().status).toBe('degraded');
});

test('the daily reward says whether it was granted this time', async () => {
  const { economy } = await connected(fakeNakama({ balance: 0 }).fetchFake);
  expect(await economy.claimDailyReward()).toEqual({
    granted: true,
    coins: 100,
    balance: 100,
    nextClaimAt: '2026-12-05T00:00:00.000Z',
  });
  expect((await economy.claimDailyReward())?.granted).toBe(false);
});

test("events are listed with the server's time, malformed ones are dropped, and joining shows a rank", async () => {
  const { events } = await connected(fakeNakama().fetchFake);
  const before = await events.list();
  expect(before?.now).toBe('2026-12-04T12:00:00.000Z');
  expect(before?.events.map((event) => event.eventId)).toEqual(['sprint']);
  expect(before?.events[0]).toMatchObject({ status: 'active', joined: false, players: 3 });
  expect(before?.events[0]?.rank).toBeUndefined();

  expect(await events.join('nope')).toEqual({ joined: false, reason: 'no such event' });
  expect(await events.join('sprint')).toEqual({ joined: true });
  expect((await events.list())?.events[0]).toMatchObject({ joined: true, rank: 2, score: 900 });
});
