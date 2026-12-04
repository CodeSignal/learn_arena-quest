import { CollisionGroup, CollisionGroupManager } from 'excalibur';

export const playerGroup = CollisionGroupManager.create('player');
export const enemyGroup = CollisionGroupManager.create('enemy');
export const pickupGroup = CollisionGroup.collidesWith([playerGroup]);
export const sensorGroup = CollisionGroup.collidesWith([enemyGroup]);
export const shotGroup = CollisionGroup.collidesWith([enemyGroup, CollisionGroup.All]);
