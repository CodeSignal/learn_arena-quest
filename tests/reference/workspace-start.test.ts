import { describe, expect, it } from 'vitest';
// @ts-expect-error A plain script with no types: it runs as it is, with Node alone.
import { plan, PROFILES } from '../../infrastructure/workspace/start.mjs';

interface Program {
  name: string;
  command: string[];
}
interface Plan {
  services: Program[];
  jobs: Program[];
  env: Record<string, string>;
}

const planFor = (profile: string, env: Record<string, string> = {}): Plan =>
  plan(profile, env) as Plan;
const names = (programs: Program[]): string[] => programs.map((program) => program.name);

describe('what the workspace start program runs', () => {
  it('runs only the front door and the API for the game alone', () => {
    const game = planFor('game');
    expect(names(game.services)).toEqual(['workspace-api', 'front-door']);
    expect(game.jobs).toEqual([]);
  });

  it('adds what each profile needs, and nothing else', () => {
    expect(names(planFor('backend').services)).toEqual([
      'workspace-api',
      'game-server',
      'front-door',
    ]);
    const analytics = planFor('analytics');
    expect(names(analytics.services)).toEqual(['workspace-api', 'event-collector', 'front-door']);
    expect(names(analytics.jobs)).toEqual(['dataset', 'grafana-setup']);
    expect(names(planFor('experiments').jobs)).toEqual(['dataset', 'growthbook-setup']);
    const full = planFor('full');
    expect(names(full.services)).toEqual([
      'workspace-api',
      'event-collector',
      'game-server',
      'front-door',
    ]);
    expect(names(full.jobs)).toEqual(['dataset', 'grafana-setup', 'growthbook-setup']);
  });

  it('leaves the game server out when it runs elsewhere', () => {
    expect(names(planFor('backend', { GAME_SERVER: 'elsewhere' }).services)).toEqual([
      'workspace-api',
      'front-door',
    ]);
  });

  it('finds every service on this host, and ships logs only where they are collected', () => {
    expect(planFor('analytics').env).toEqual({ SINGLE_HOST: '127.0.0.1', OBSERVABILITY: 'false' });
    expect(planFor('operations').env.OBSERVABILITY).toBe('true');
    expect(planFor('full', { OBSERVABILITY: 'false' }).env.OBSERVABILITY).toBe('false');
  });

  it('refuses a profile it does not know', () => {
    expect(() => planFor('everything')).toThrow(/unknown/);
    expect(PROFILES).toHaveLength(6);
  });
});
