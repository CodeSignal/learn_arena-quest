import { Color, type Engine, Keys, Scene } from 'excalibur';
import { GAME_HEIGHT, GAME_WIDTH, ROUND_SECONDS } from './config.js';
import { createFloor } from './floor.js';
import { createText, screenText } from './ui.js';

export class TitleScene extends Scene {
  override onInitialize(): void {
    const centerX = GAME_WIDTH / 2;
    const muted = Color.fromHex('#A9B4D0');
    this.add(createFloor());
    this.add(screenText(createText('Arena Quest', 64), centerX, GAME_HEIGHT * 0.3));
    this.add(
      screenText(
        createText(`Survive for ${String(ROUND_SECONDS)} seconds`, 22, muted),
        centerX,
        GAME_HEIGHT * 0.45,
      ),
    );
    this.add(
      screenText(
        createText('WASD or arrows: move     Space: attack     P: pause', 18, muted),
        centerX,
        GAME_HEIGHT * 0.56,
      ),
    );
    this.add(
      screenText(
        createText('Press Enter to start', 26, Color.fromHex('#FFDC66')),
        centerX,
        GAME_HEIGHT * 0.72,
      ),
    );
  }

  override onPreUpdate(engine: Engine): void {
    if (engine.input.keyboard.wasPressed(Keys.Enter)) {
      void engine.goToScene('arena');
    }
  }
}
