import { type Engine, Keys, Scene, type ScreenElement, vec } from 'excalibur';
import { Attack } from './attack.js';
import { Coin } from './coin.js';
import {
  ATTACK_DAMAGE,
  ATTACK_REACH,
  GAME_HEIGHT,
  GAME_WIDTH,
  PLAYER_RADIUS,
  SEED,
  SPAWN_INTERVAL_SECONDS,
} from './config.js';
import { Enemy } from './enemy.js';
import { createFloor } from './floor.js';
import { Hud } from './hud.js';
import { clampToArena } from './movement.js';
import { Player } from './player.js';
import { createRng, type Rng } from './rng.js';
import { spawnPoint } from './spawner.js';
import {
  advanceTime,
  collectCoin,
  createState,
  type GameState,
  recordKill,
  tryAttack,
} from './state.js';
import { createText, screenText } from './ui.js';

/** One round: spawn enemies, fight, collect coins, until time or health runs out. */
export class ArenaScene extends Scene {
  private state: GameState = createState();
  private rng: Rng = createRng(SEED);
  private player: Player | undefined;
  private hud: Hud | undefined;
  private pausedNote: ScreenElement | undefined;
  private secondsSinceSpawn = 0;
  private paused = false;

  /** Runs every time the game switches to this scene, so every round starts fresh. */
  override onActivate(): void {
    this.state = createState();
    this.rng = createRng(SEED);
    this.secondsSinceSpawn = 0;
    this.paused = false;

    this.add(createFloor());
    this.player = new Player(GAME_WIDTH / 2, GAME_HEIGHT / 2, this.state);
    this.add(this.player);
    this.hud = new Hud(this);
    this.hud.update(this.state);
  }

  /** Runs when the game leaves this scene. Nothing from this round is kept. */
  override onDeactivate(): void {
    this.engine.timescale = 1;
    this.clear(false);
    this.player = undefined;
    this.hud = undefined;
    this.pausedNote = undefined;
  }

  override onPreUpdate(engine: Engine, elapsedMs: number): void {
    const keyboard = engine.input.keyboard;
    if (keyboard.wasPressed(Keys.P)) {
      this.setPaused(!this.paused);
    }
    if (this.paused || !this.player || !this.hud) {
      return;
    }

    const seconds = elapsedMs / 1000;
    advanceTime(this.state, seconds);

    // Spawning counts elapsed time, not frames, so it is the same on any device.
    this.secondsSinceSpawn += seconds;
    while (this.secondsSinceSpawn >= SPAWN_INTERVAL_SECONDS) {
      this.secondsSinceSpawn -= SPAWN_INTERVAL_SECONDS;
      this.spawnEnemy(this.player);
    }

    if (keyboard.isHeld(Keys.Space) && tryAttack(this.state)) {
      this.attack(this.player);
    }

    this.hud.update(this.state);

    if (this.state.outcome !== 'playing') {
      void engine.goToScene('results', { sceneActivationData: { ...this.state } });
    }
  }

  /**
   * Runs after every actor has moved and collisions are resolved. Enemies can
   * push the player, so this is where the player is put back inside the walls.
   */
  override onPostUpdate(): void {
    if (!this.player) {
      return;
    }
    const inside = clampToArena(this.player.pos.x, this.player.pos.y, PLAYER_RADIUS);
    this.player.pos = vec(inside.x, inside.y);
  }

  private spawnEnemy(player: Player): void {
    const point = spawnPoint(this.rng, player.pos.x, player.pos.y);
    this.add(new Enemy(point.x, point.y, player));
  }

  private attack(player: Player): void {
    const x = player.pos.x + player.facing.x * ATTACK_REACH;
    const y = player.pos.y + player.facing.y * ATTACK_REACH;
    this.add(
      new Attack(x, y, (enemy) => {
        // An enemy that is already defeated cannot be hit again.
        if (enemy.isKilled() || !enemy.takeDamage(ATTACK_DAMAGE)) {
          return;
        }
        recordKill(this.state);
        this.add(
          new Coin(enemy.pos.x, enemy.pos.y, () => {
            collectCoin(this.state);
          }),
        );
        enemy.kill();
      }),
    );
  }

  private setPaused(paused: boolean): void {
    this.paused = paused;
    // A timescale of 0 stops every actor. Input still works, so P can resume.
    this.engine.timescale = paused ? 0 : 1;
    if (paused) {
      this.pausedNote = screenText(createText('Paused', 48), GAME_WIDTH / 2, GAME_HEIGHT / 2);
      this.add(this.pausedNote);
    } else {
      this.pausedNote?.kill();
      this.pausedNote = undefined;
    }
  }
}
