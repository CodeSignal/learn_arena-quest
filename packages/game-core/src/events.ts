export const GAMEPLAY_EVENT_TYPES = [
  'session_started',
  'session_ended',
  'enemy_defeated',
  'player_damaged',
  'coin_collected',
  'level_up',
  'upgrade_purchased',
  'feature_exposed',
  'experiment_exposed',
  'tournament_joined',
  'reward_granted',
  'client_error',
] as const;

export type GameplayEventType = (typeof GAMEPLAY_EVENT_TYPES)[number];

export type EventScalar = string | number | boolean;

export interface GameplayEvent {
  eventId: string;
  schemaVersion: 1;
  eventType: GameplayEventType;
  occurredAt: string;
  playerId?: string;
  sessionId?: string;
  source: 'game-core';
  properties: Record<string, EventScalar>;
}

export function eventAt(elapsedSeconds: number): string {
  return new Date(Math.round(elapsedSeconds * 1000)).toISOString();
}
