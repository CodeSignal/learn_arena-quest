import { weaponById, type MetaUpgradeDefinition, type WeaponDefinition } from './catalogs.js';
import type { PlayerProfile } from './types.js';

export function purchaseWeapon(
  profile: PlayerProfile,
  weaponId: string,
  weapons: WeaponDefinition[],
): PlayerProfile {
  if (profile.equippedWeapons.includes(weaponId) || profile.unlockedUpgrades.includes(weaponId)) {
    return profile;
  }
  const weapon = weaponById(weapons, weaponId);
  if (!weapon || weapon.coinCost <= 0) {
    return profile;
  }
  if (profile.availableCoins < weapon.coinCost) {
    return profile;
  }
  return {
    ...profile,
    availableCoins: profile.availableCoins - weapon.coinCost,
    unlockedUpgrades: [...profile.unlockedUpgrades, weaponId],
    equippedWeapons: [...profile.equippedWeapons, weaponId],
  };
}

export function metaUpgradeCost(definition: MetaUpgradeDefinition, ownedLevel: number): number {
  return Math.round(definition.baseCost * definition.costGrowth ** ownedLevel);
}

/**
 * Buys the next level of a permanent upgrade. Returns the same profile object
 * when the purchase is not allowed, so callers can detect a rejected spend.
 */
export function purchaseMetaUpgrade(
  profile: PlayerProfile,
  upgradeId: string,
  catalog: MetaUpgradeDefinition[],
): PlayerProfile {
  const definition = catalog.find((row) => row.id === upgradeId);
  if (!definition) {
    return profile;
  }
  const owned = profile.metaUpgrades[upgradeId] ?? 0;
  if (owned >= definition.maxLevel) {
    return profile;
  }
  const cost = metaUpgradeCost(definition, owned);
  if (profile.availableCoins < cost) {
    return profile;
  }
  return {
    ...profile,
    availableCoins: profile.availableCoins - cost,
    metaUpgrades: { ...profile.metaUpgrades, [upgradeId]: owned + 1 },
  };
}
