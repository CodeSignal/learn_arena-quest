import {
  DEFAULT_CONFIG,
  TEST_CONFIG,
  parseGameplayConfig,
  type GameplayConfig,
} from '@arena-quest/game-core';

function optionalNumber(raw: string | null): number | undefined {
  if (raw === null || raw === '') {
    return undefined;
  }
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

/** True when the URL pins the seed, so every round should replay the same one. */
export function seedIsPinned(search: string): boolean {
  const params = new URLSearchParams(search);
  return params.get('test') === '1' || optionalNumber(params.get('seed')) !== undefined;
}

export function configFromLocation(search: string): GameplayConfig {
  const params = new URLSearchParams(search);
  const testMode = params.get('test') === '1';
  const base = testMode ? TEST_CONFIG : DEFAULT_CONFIG;
  const seed = optionalNumber(params.get('seed'));
  const duration = optionalNumber(params.get('duration'));
  return parseGameplayConfig({
    ...base,
    ...(seed === undefined ? {} : { seed }),
    ...(duration === undefined ? {} : { roundDurationSeconds: duration }),
  });
}
