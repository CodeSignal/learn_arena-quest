import { expect, test } from 'vitest';
import { availableTools, chooseTool, clampSplit, parseServices, parseShowGame } from './layout.js';

const response = {
  services: [
    {
      id: 'nakama',
      name: 'Nakama',
      available: true,
      tool: { label: 'Nakama Console', path: '/nakama-console/', ownsRoot: true },
    },
    {
      id: 'growthbook',
      name: 'GrowthBook',
      available: false,
      tool: { label: 'GrowthBook', path: '/growthbook/', ownsRoot: true },
    },
    {
      id: 'grafana',
      name: 'Grafana',
      available: true,
      tool: { label: 'Grafana', path: '/grafana/', ownsRoot: false },
    },
  ],
};

test('only running services with an admin screen become tools', () => {
  const tools = availableTools(parseServices(response));
  expect(tools.map((tool) => tool.id)).toEqual(['nakama', 'grafana']);
});

test('malformed responses give no services', () => {
  expect(parseServices(null)).toEqual([]);
  expect(parseServices({ services: 'nope' })).toEqual([]);
  expect(parseServices({ services: [{ id: 1 }, null] })).toEqual([]);
});

test('a tool path that points off this address is dropped', () => {
  const services = parseServices({
    services: [
      {
        id: 'evil',
        name: 'Evil',
        available: true,
        tool: { label: 'Evil', path: 'https://example.com/', ownsRoot: false },
      },
    ],
  });
  expect(services[0]?.tool).toBeUndefined();
  expect(availableTools(services)).toEqual([]);
});

test('the remembered tool is chosen while it is available', () => {
  const tools = availableTools(parseServices(response));
  expect(chooseTool(tools, 'grafana')?.id).toBe('grafana');
  expect(chooseTool(tools, 'growthbook')?.id).toBe('nakama');
  expect(chooseTool(tools, null)?.id).toBe('nakama');
  expect(chooseTool([], 'nakama')).toBeUndefined();
});

test('a saved split is clamped, and nonsense falls back', () => {
  expect(clampSplit('40')).toBe(40);
  expect(clampSplit('5')).toBe(20);
  expect(clampSplit('99')).toBe(80);
  expect(clampSplit('abc')).toBe(55);
  expect(clampSplit(null)).toBe(55);
});

test('the game is left out only when the sandbox says so', () => {
  expect(parseShowGame({ services: [], showGame: false })).toBe(false);
  expect(parseShowGame({ services: [], showGame: true })).toBe(true);
  expect(parseShowGame({ services: [] })).toBe(true);
  expect(parseShowGame({ showGame: 'false' })).toBe(true);
  expect(parseShowGame(null)).toBe(true);
});
