import { Color, DefaultLoader, DisplayMode, Engine } from 'excalibur';
import { ArenaScene } from './arena-scene.js';
import { GAME_HEIGHT, GAME_WIDTH } from './config.js';
import { ResultsScene } from './results-scene.js';
import { sheetImage } from './sprites.js';
import { TitleScene } from './title-scene.js';

const engine = new Engine({
  canvasElementId: 'game-canvas',
  width: GAME_WIDTH,
  height: GAME_HEIGHT,
  // Scale the canvas to fit the window while keeping its shape.
  displayMode: DisplayMode.FitScreen,
  backgroundColor: Color.fromHex('#060C1C'),
  scenes: { title: TitleScene, arena: ArenaScene, results: ResultsScene },
});

// Images must finish loading before a scene draws them.
const loader = new DefaultLoader({ loadables: [sheetImage] });

void engine.start('title', { loader });

// Lets you inspect the running game from the browser console, as `game`.
Object.assign(window, { game: engine });
