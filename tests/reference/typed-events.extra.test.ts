import { expect, test } from 'vitest';
import { applyUpgrade, createWorld, parseGameplayConfig } from '@arena-quest/game-core';

test('upgrade_purchased includes upgradeId', () => {
  const world = createWorld(parseGameplayConfig({}));
  world.awaitingUpgrade = true;
  world.upgradeChoices = ['hardy'];
  applyUpgrade(world, 'hardy');
  const event = world.events.find((item) => item.eventType === 'upgrade_purchased');
  expect(event?.properties.upgradeId).toBe('hardy');
});
