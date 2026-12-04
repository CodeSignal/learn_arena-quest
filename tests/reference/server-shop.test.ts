import { DEFAULT_CONFIG, metaUpgradeCost } from '@arena-quest/game-core';
import { readdirSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { expect, test } from 'vitest';

// The game server works out prices itself, from its own copy of what the base
// sells: the server module is plain scripts and cannot import the game's
// catalog. These checks fail when the two copies differ.

const folder = new URL('../../packages/nakama-runtime/src/', import.meta.url);
const source = readdirSync(folder)
  .filter((name) => /^\d\d-.*\.ts$/.test(name))
  .sort()
  .map((name) => readFileSync(new URL(name, folder), 'utf8'))
  .join('\n');
const context: Record<string, unknown> = {};
runInNewContext(
  `${
    ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2015, module: ts.ModuleKind.None },
    }).outputText
  }\nthis.SHOP = SHOP; this.priceOf = priceOf;`,
  context,
);
const shop = context.SHOP as {
  weapons: Record<string, number>;
  upgrades: Record<string, { baseCost: number; costGrowth: number; maxLevel: number }>;
};
const priceOf = context.priceOf as (item: string, owned: number) => { price?: number };

test("the server sells the game's weapons at the game's prices", () => {
  const forSale = Object.fromEntries(
    DEFAULT_CONFIG.weapons
      .filter((weapon) => weapon.coinCost > 0)
      .map((weapon) => [weapon.id, weapon.coinCost]),
  );
  expect(shop.weapons).toEqual(forSale);
});

test("the server sells the game's upgrades, level by level, at the game's prices", () => {
  expect(Object.keys(shop.upgrades).sort()).toEqual(
    DEFAULT_CONFIG.metaUpgrades.map((upgrade) => upgrade.id).sort(),
  );
  for (const upgrade of DEFAULT_CONFIG.metaUpgrades) {
    expect(shop.upgrades[upgrade.id]).toEqual({
      baseCost: upgrade.baseCost,
      costGrowth: upgrade.costGrowth,
      maxLevel: upgrade.maxLevel,
    });
    for (let owned = 0; owned < upgrade.maxLevel; owned += 1) {
      expect(
        priceOf(`permanent:${upgrade.id}`, owned).price,
        `${upgrade.id} level ${String(owned)}`,
      ).toBe(metaUpgradeCost(upgrade, owned));
    }
    expect(priceOf(`permanent:${upgrade.id}`, upgrade.maxLevel).price).toBeUndefined();
  }
});
