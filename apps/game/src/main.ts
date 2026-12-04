import { VIEWPORT_HEIGHT, VIEWPORT_WIDTH } from '@arena-quest/game-core';
import { Color, DisplayMode, Engine, PointerScope, SolverStrategy, vec } from 'excalibur';
import { ArenaScene } from './arena-scene.js';
import { ResultsScene } from './results-scene.js';
import { createServices } from './bootstrap/services.js';
import { bindSoundToggle, createShell, startLiveOps } from './shell.js';
import { loadSprites } from './sprites.js';
import { TitleScene } from './title-scene.js';

const shell = createShell(await createServices());
bindSoundToggle(shell);

const engine = new Engine({
  width: VIEWPORT_WIDTH,
  height: VIEWPORT_HEIGHT,
  canvasElementId: 'game-canvas',
  displayMode: DisplayMode.FitContainerAndFill,
  backgroundColor: Color.fromHex('#060C1C'),
  suppressPlayButton: true,
  suppressConsoleBootMessage: true,
  pointerScope: PointerScope.Canvas,
  fixedUpdateFps: 60,
  physics: {
    gravity: vec(0, 0),
    solver: SolverStrategy.Arcade,
  },
});

engine.addScene('title', new TitleScene(shell));
engine.addScene('arena', new ArenaScene(shell));
engine.addScene('results', new ResultsScene(shell));

// A closing or hidden page sends the events it still holds. Without this a
// round that is abandoned would lose its last few seconds.
window.addEventListener('pagehide', () => {
  void shell.services.analytics.flush({ final: true });
});

void (async () => {
  await Promise.all([shell.audio.load(), loadSprites(), startLiveOps(shell)]);
  await engine.start('title');
  window.__arena = { ready: true };
})();
