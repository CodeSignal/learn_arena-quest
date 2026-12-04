import { Color, type Engine, Keys, Scene, type SceneActivationContext } from 'excalibur';
import { GAME_HEIGHT, GAME_WIDTH } from './config.js';
import type { GameState } from './state.js';
import { createText, screenText } from './ui.js';

/** Shows how the round went. The arena scene passes the final state in. */
export class ResultsScene extends Scene<GameState> {
  override onActivate(context: SceneActivationContext<GameState>): void {
    const state = context.data;
    if (!state) {
      return;
    }
    const centerX = GAME_WIDTH / 2;
    const won = state.outcome === 'survived';
    this.add(
      screenText(
        createText(
          won ? 'You survived!' : 'Defeated',
          56,
          won ? Color.fromHex('#4DD99B') : Color.fromHex('#FF5F78'),
        ),
        centerX,
        GAME_HEIGHT * 0.3,
      ),
    );
    this.add(
      screenText(
        createText(
          `Score ${String(state.score)}     Kills ${String(state.kills)}     Coins ${String(state.coins)}`,
          24,
        ),
        centerX,
        GAME_HEIGHT * 0.48,
      ),
    );
    this.add(
      screenText(
        createText('Enter: play again     Esc: title', 22, Color.fromHex('#FFDC66')),
        centerX,
        GAME_HEIGHT * 0.66,
      ),
    );
  }

  override onDeactivate(): void {
    // Remove this round's text so the next visit starts empty.
    this.clear(false);
  }

  override onPreUpdate(engine: Engine): void {
    if (engine.input.keyboard.wasPressed(Keys.Enter)) {
      void engine.goToScene('arena');
    } else if (engine.input.keyboard.wasPressed(Keys.Escape)) {
      void engine.goToScene('title');
    }
  }
}
