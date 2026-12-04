import { defineBackendTests } from './backend-shared.js';

// The game server's coins, rewards, live events, clock, and faults, with
// everything else running.
defineBackendTests({ alerts: true, collector: true });
