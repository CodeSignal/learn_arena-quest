import { gameServer, type LabSettings, type Send } from './lab.js';

/**
 * The game server's scheduler. Nakama's JavaScript runtime has no timer of
 * its own, so something outside has to tell it that time has passed: every
 * few seconds this calls the server's `admin_tick`, which closes the events
 * that have ended and reports the rewards that have not been reported yet.
 * Without it both would wait for the next player to call something.
 *
 * A tick that fails is not retried: the next one does the same work. Where
 * there is no game server, every tick fails quietly.
 */
export interface Tick {
  /** False when the game server did not answer. */
  reached: boolean;
  closedEvents: string[];
}

export async function tick(settings: LabSettings, send: Send = fetch): Promise<Tick> {
  const answer = await gameServer(settings, 'admin_tick', {}, send);
  const closed = answer.body.closedEvents;
  return {
    reached: answer.reached && answer.body.ok === true,
    closedEvents: Array.isArray(closed) ? closed.map(String) : [],
  };
}

/** Starts ticking. Returns the function that stops it. */
export function startScheduler(
  settings: LabSettings,
  everySeconds: number,
  log: (line: string) => void,
  send: Send = fetch,
): () => void {
  if (!settings.nakamaHttpKey || !(everySeconds > 0)) {
    return () => undefined;
  }
  let running = false;
  const timer = setInterval(() => {
    // A slow tick is never overlapped by the next one.
    if (running) {
      return;
    }
    running = true;
    void tick(settings, send)
      .then((result) => {
        if (result.closedEvents.length > 0) {
          log(`scheduler: closed ${result.closedEvents.join(', ')}`);
        }
      })
      .finally(() => {
        running = false;
      });
  }, everySeconds * 1000);
  timer.unref();
  return () => {
    clearInterval(timer);
  };
}
