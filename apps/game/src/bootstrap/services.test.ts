import { expect, test } from 'vitest';
import { buildServices, discover, parseCapabilities } from './services.js';

const full = {
  services: [
    { id: 'nakama', available: true },
    { id: 'growthbook', available: true },
    { id: 'events', available: true },
  ],
  growthbook: { clientKey: 'sdk-abc123' },
};

test('nothing running means both services are disabled, not faked', () => {
  const services = buildServices(parseCapabilities({ services: [], growthbook: null }));
  expect(services.backend.state()).toMatchObject({ provider: 'none', status: 'unavailable' });
  expect(services.flags.state()).toMatchObject({ provider: 'none', status: 'unavailable' });
  expect(services.analytics.state()).toMatchObject({ provider: 'none', status: 'unavailable' });
});

test('running services get their adapters', () => {
  const services = buildServices(parseCapabilities(full));
  expect(services.backend.state().provider).toBe('nakama');
  expect(services.flags.state().provider).toBe('growthbook');
  expect(services.analytics.state().provider).toBe('event-collector');
});

test('the event collector is used only when the sandbox says it is running', () => {
  const stopped = { ...full, services: [{ id: 'events', available: false }] };
  expect(parseCapabilities(stopped).events).toBe(false);
  expect(buildServices(parseCapabilities(stopped)).analytics.state().status).toBe('unavailable');
});

test('GrowthBook without a usable client key stays disabled', () => {
  expect(parseCapabilities({ ...full, growthbook: null }).growthbookClientKey).toBeUndefined();
  expect(
    parseCapabilities({ ...full, growthbook: { clientKey: '<bad>' } }).growthbookClientKey,
  ).toBeUndefined();
  const stopped = { ...full, services: [{ id: 'growthbook', available: false }] };
  expect(parseCapabilities(stopped).growthbookClientKey).toBeUndefined();
});

test('a sandbox that cannot be asked is treated as having no services', async () => {
  const dead: typeof fetch = () => Promise.reject(new TypeError('down'));
  expect(await discover(dead)).toEqual({
    nakama: false,
    growthbookClientKey: undefined,
    events: false,
  });
  const broken: typeof fetch = () => Promise.resolve(new Response('nope', { status: 500 }));
  expect(await discover(broken)).toEqual({
    nakama: false,
    growthbookClientKey: undefined,
    events: false,
  });
  expect(parseCapabilities('garbage')).toEqual({
    nakama: false,
    growthbookClientKey: undefined,
    events: false,
  });
});
