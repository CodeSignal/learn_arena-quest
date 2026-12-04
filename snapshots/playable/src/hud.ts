import { Color, type Scene, ScreenElement, vec } from 'excalibur';
import { GAME_WIDTH, PLAYER_MAX_HEALTH, TILE } from './config.js';
import { type GameState, secondsLeft } from './state.js';
import { createText, screenText } from './ui.js';

const BAR_WIDTH = 200;
const BAR_HEIGHT = 16;
const BAR_X = 96;
/** The HUD sits on the top wall. */
const ROW_Y = TILE / 2;

/**
 * Health, time left, score, and coins. The HUD keeps no numbers of its own:
 * `update` copies everything from the game state each frame.
 */
export class Hud {
  private readonly healthFill = new ScreenElement({
    pos: vec(BAR_X, ROW_Y),
    anchor: vec(0, 0.5),
    width: BAR_WIDTH,
    height: BAR_HEIGHT,
    color: Color.fromHex('#FF3254'),
    z: 11,
  });
  private readonly timeText = createText('', 22);
  private readonly scoreText = createText('', 18, Color.fromHex('#FFDC66'));

  constructor(scene: Scene) {
    scene.add(screenText(createText('HP', 18), 60, ROW_Y));
    scene.add(
      new ScreenElement({
        pos: vec(BAR_X - 2, ROW_Y),
        anchor: vec(0, 0.5),
        width: BAR_WIDTH + 4,
        height: BAR_HEIGHT + 4,
        color: Color.fromHex('#1B2440'),
        z: 10,
      }),
    );
    scene.add(this.healthFill);
    scene.add(screenText(this.timeText, GAME_WIDTH / 2, ROW_Y));
    scene.add(screenText(this.scoreText, GAME_WIDTH - 60, ROW_Y, vec(1, 0.5)));
  }

  update(state: GameState): void {
    this.healthFill.scale = vec(state.health / PLAYER_MAX_HEALTH, 1);
    const left = secondsLeft(state);
    const minutes = Math.floor(left / 60);
    const seconds = String(left % 60).padStart(2, '0');
    this.timeText.text = `${String(minutes)}:${seconds}`;
    this.scoreText.text = `Score ${String(state.score)}   Coins ${String(state.coins)}`;
  }
}
