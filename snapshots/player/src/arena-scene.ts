import { Scene } from 'excalibur';
import { GAME_HEIGHT, GAME_WIDTH } from './config.js';
import { createFloor } from './floor.js';
import { Player } from './player.js';

/** The arena: a floor and the player, who starts in the middle. */
export class ArenaScene extends Scene {
  override onInitialize(): void {
    this.add(createFloor());
    this.add(new Player(GAME_WIDTH / 2, GAME_HEIGHT / 2));
  }
}
