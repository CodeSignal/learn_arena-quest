import { CollisionGroup, CollisionGroupManager } from 'excalibur';

// Collision groups decide which actors can touch at all. A named group
// collides with every other group, but not with itself, so enemies walk
// through each other.
export const playerGroup = CollisionGroupManager.create('player');
export const enemyGroup = CollisionGroupManager.create('enemy');

/** Coins only notice the player. */
export const coinGroup = CollisionGroup.collidesWith([playerGroup]);
/** The attack only notices enemies. */
export const attackGroup = CollisionGroup.collidesWith([enemyGroup]);
