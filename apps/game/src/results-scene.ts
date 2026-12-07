import { Engine, Keys, Scene } from 'excalibur';
import { currentLeaderboard, startRound, type GameShell } from './shell.js';

export class ResultsScene extends Scene {
  constructor(private readonly shell: GameShell) {
    super();
  }

  override onInitialize(engine: Engine): void {
    document.getElementById('restart-button')?.addEventListener('click', () => {
      void startRound(this.shell, engine);
    });
    document.getElementById('base-button')?.addEventListener('click', () => {
      void engine.goToScene('title');
    });
  }

  override onActivate(): void {
    this.shell.audio.setMusic('results');
    const world = this.shell.lastWorld;
    if (!world) {
      void this.engine.goToScene('arena');
      return;
    }
    this.shell.overlay.renderResults(
      world,
      currentLeaderboard(this.shell),
      this.shell.lastRunWasBest,
    );
    this.shell.overlay.show('results');
    this.showServerSave();
  }

  /** Says whether the run reached the server. Hidden when the sandbox has no backend. */
  private showServerSave(): void {
    const { overlay, services } = this.shell;
    const pending = this.shell.pendingSave;
    if (!pending || services.backend.state().status === 'unavailable') {
      overlay.renderServerSave(null);
      overlay.renderRewards([]);
      return;
    }
    overlay.renderRewards([]);
    overlay.renderServerSave('Saving to the server...');
    void pending.then((outcome) => {
      // A newer run may have started while this one was being sent.
      if (this.shell.pendingSave !== pending) {
        return;
      }
      overlay.renderServerSave(
        outcome.saved
          ? `Saved to the server. Your best there: ${String(outcome.best ?? 0)}.${
              outcome.retry ? ' Its coins are still on their way.' : ''
            }`
          : `Not saved to the server. ${outcome.reason ?? ''} Your progress is kept in this browser${
              outcome.retry ? ', and the run will be sent again' : ''
            }.`,
        outcome.saved,
      );
      overlay.renderRewards(outcome.rewards ?? []);
      if (outcome.saved && this.shell.lastWorld) {
        overlay.renderResults(
          this.shell.lastWorld,
          currentLeaderboard(this.shell),
          this.shell.lastRunWasBest,
        );
      }
    });
  }

  override onPreUpdate(engine: Engine): void {
    if (engine.input.keyboard.wasPressed(Keys.Enter)) {
      void startRound(this.shell, engine);
    } else if (engine.input.keyboard.wasPressed(Keys.B)) {
      void engine.goToScene('title');
    }
  }
}
