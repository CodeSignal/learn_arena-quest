import { expect, type Page } from '@playwright/test';

/** Collects page errors and console errors, so a test can assert there were none. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => {
    errors.push(error.message);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  return errors;
}

/** The blank, player, and playable versions expose their engine as `window.game`. */
export interface Probe {
  scene: string;
  player: { x: number; y: number; flipped: boolean } | null;
  enemies: { x: number; y: number }[];
  state: { health: number; score: number; outcome: string; elapsedSeconds: number } | null;
}

export async function probe(page: Page): Promise<Probe> {
  return page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const game = (window as any).game;
    const scene = game.currentScene;
    const player = scene.actors.find((actor: any) => actor.name === 'player');
    return {
      scene: game.currentSceneName as string,
      player: player
        ? { x: player.pos.x, y: player.pos.y, flipped: player.graphics.flipHorizontal }
        : null,
      enemies: scene.actors
        .filter((actor: any) => actor.name === 'enemy')
        .map((actor: any) => ({ x: actor.pos.x, y: actor.pos.y })),
      state: scene.state
        ? {
            health: scene.state.health,
            score: scene.state.score,
            outcome: scene.state.outcome,
            elapsedSeconds: scene.state.elapsedSeconds,
          }
        : null,
    };
    /* eslint-enable @typescript-eslint/no-explicit-any */
  });
}

export async function waitForScene(page: Page, name: string, timeout = 10_000): Promise<void> {
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const game = (window as unknown as { game?: { currentSceneName: string } }).game;
          return game?.currentSceneName ?? '';
        }),
      { timeout },
    )
    .toBe(name);
}
