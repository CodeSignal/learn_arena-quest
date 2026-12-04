import { Sound } from 'excalibur';

export type MusicTrack = 'title' | 'arena' | 'results' | 'none';
export type EnemySoundKind = 'chaser' | 'swarm' | 'brute' | 'elite';

export class GameAudio {
  muted: boolean;
  musicVolume = 0.45;
  sfxVolume = 0.8;

  private readonly swing = new Sound('/game/sfx/swing.wav');
  private readonly hit = new Sound('/game/sfx/hit.wav');
  private readonly hitBrute = new Sound('/game/sfx/hit-brute.wav');
  private readonly hurt = new Sound('/game/sfx/hurt.wav');
  private readonly death = new Sound('/game/sfx/death.wav');
  private readonly pickup = new Sound('/game/sfx/pickup.wav');
  private readonly levelUp = new Sound('/game/sfx/level-up.wav');
  private readonly upgradeSelect = new Sound('/game/sfx/upgrade-select.wav');
  private readonly waveStart = new Sound('/game/sfx/wave-start.wav');
  private readonly victory = new Sound('/game/sfx/victory.wav');
  private readonly defeat = new Sound('/game/sfx/defeat.wav');
  private readonly pause = new Sound('/game/sfx/pause.wav');
  private readonly shot = new Sound('/game/sfx/shot.wav');
  private readonly dash = new Sound('/game/sfx/dash.wav');
  private readonly enemyDown = new Sound('/game/sfx/enemy-down.wav');
  private readonly eliteAlert = new Sound('/game/sfx/elite-alert.wav');
  private readonly purchase = new Sound('/game/sfx/purchase.wav');
  private readonly arenaClear = new Sound('/game/sfx/arena-clear.wav');

  private readonly bgmTitle = new Sound('/game/music/bgm-title.wav');
  private readonly bgmArena = new Sound('/game/music/bgm-arena.wav');
  private readonly bgmResults = new Sound('/game/music/bgm-results.wav');

  private loaded = false;
  private currentTrack: MusicTrack = 'none';
  private duckTimer: ReturnType<typeof setTimeout> | undefined;

  // Anti-fatigue and concurrency limit state
  private lastHitTime = 0;
  private hitCountInWindow = 0;
  private lastPickupTime = 0;
  private pickupStreak = 0;
  private lastShotTime = 0;
  private lastDownTime = 0;

  constructor(muted = false) {
    this.muted = muted;
  }

  /**
   * Browsers block audio until the player interacts with the page. Call this on
   * the first click or key press so music requested earlier can start.
   */
  unlock(): void {
    const sound = this.getMusicSound(this.currentTrack);
    if (sound && !sound.isPlaying()) {
      this.playCurrentMusic();
    }
  }

  async load(): Promise<void> {
    const all = [
      this.swing,
      this.hit,
      this.hitBrute,
      this.hurt,
      this.death,
      this.pickup,
      this.levelUp,
      this.upgradeSelect,
      this.waveStart,
      this.victory,
      this.defeat,
      this.pause,
      this.shot,
      this.dash,
      this.enemyDown,
      this.eliteAlert,
      this.purchase,
      this.arenaClear,
      this.bgmTitle,
      this.bgmArena,
      this.bgmResults,
    ];
    try {
      await Promise.all(all.map((s) => s.load()));
      this.loaded = true;
    } catch {
      this.loaded = false;
    }
  }

  toggleMuted(): boolean {
    this.muted = !this.muted;
    if (this.muted) {
      this.stopAllMusic();
    } else {
      this.playCurrentMusic();
    }
    return this.muted;
  }

  setMusic(track: MusicTrack): void {
    if (this.currentTrack === track) {
      return;
    }
    this.stopAllMusic();
    this.currentTrack = track;
    if (!this.muted) {
      this.playCurrentMusic();
    }
  }

  playSwing(): void {
    // Subtle pitch jitter (+-8%)
    const jitter = 1.0 + (Math.random() * 0.16 - 0.08);
    this.swing.playbackRate = jitter;
    this.playSfx(this.swing, this.sfxVolume * 0.7);
  }

  /** A bullet leaving the blaster. Rate-limited so fast fire does not smear. */
  playShot(): void {
    const now = performance.now();
    if (now - this.lastShotTime < 70) {
      return;
    }
    this.lastShotTime = now;
    this.shot.playbackRate = 1.0 + (Math.random() * 0.16 - 0.08);
    this.playSfx(this.shot, this.sfxVolume * 0.4);
  }

  playDash(): void {
    this.dash.playbackRate = 1.0;
    this.playSfx(this.dash, this.sfxVolume * 0.7);
  }

  playEnemyDown(kind?: EnemySoundKind): void {
    const now = performance.now();
    if (now - this.lastDownTime < 50) {
      return;
    }
    this.lastDownTime = now;
    this.enemyDown.playbackRate =
      kind === 'brute' || kind === 'elite' ? 0.7 : 1.0 + Math.random() * 0.2;
    this.playSfx(this.enemyDown, this.sfxVolume * 0.75);
  }

  playEliteAlert(): void {
    this.duckMusic(900, 0.35);
    this.eliteAlert.playbackRate = 1.0;
    this.playSfx(this.eliteAlert, this.sfxVolume * 0.9);
  }

  playPurchase(): void {
    this.purchase.playbackRate = 1.0;
    this.playSfx(this.purchase, this.sfxVolume * 0.8);
  }

  /** The spawn window has closed: only the enemies on the field remain. */
  playArenaClear(): void {
    this.duckMusic(700, 0.4);
    this.arenaClear.playbackRate = 1.0;
    this.playSfx(this.arenaClear, this.sfxVolume * 0.85);
  }

  playHit(kind?: EnemySoundKind): void {
    const now = performance.now();
    if (now - this.lastHitTime < 40) {
      this.hitCountInWindow += 1;
      if (this.hitCountInWindow > 3) {
        return; // Voice limit to avoid harsh clipping on big cleaves
      }
    } else {
      this.lastHitTime = now;
      this.hitCountInWindow = 1;
    }

    const target = kind === 'brute' ? this.hitBrute : this.hit;
    const jitter = 1.0 + (Math.random() * 0.14 - 0.07);
    target.playbackRate = jitter;
    this.playSfx(target, this.sfxVolume);
  }

  playPlayerHurt(): void {
    this.playSfx(this.hurt, this.sfxVolume * 0.95);
  }

  playPlayerDeath(): void {
    this.duckMusic(1500, 0.2);
    this.playSfx(this.death, this.sfxVolume);
  }

  playPickup(): void {
    const now = performance.now();
    if (now - this.lastPickupTime < 350) {
      this.pickupStreak = Math.min(this.pickupStreak + 1, 12);
    } else {
      this.pickupStreak = 0;
    }
    this.lastPickupTime = now;

    // Ascend pitch chromatically on consecutive rapid pickups (up to 1 octave)
    const pitch = Math.pow(1.05946, this.pickupStreak);
    this.pickup.playbackRate = pitch;
    this.playSfx(this.pickup, this.sfxVolume * 0.85);
  }

  playLevelUp(): void {
    this.duckMusic(1200, 0.25);
    this.levelUp.playbackRate = 1.0;
    this.playSfx(this.levelUp, this.sfxVolume * 0.95);
  }

  playUpgradeSelect(): void {
    this.upgradeSelect.playbackRate = 1.0;
    this.playSfx(this.upgradeSelect, this.sfxVolume * 0.9);
  }

  playWaveStart(): void {
    this.duckMusic(800, 0.4);
    this.waveStart.playbackRate = 1.0;
    this.playSfx(this.waveStart, this.sfxVolume * 0.85);
  }

  playGameOver(won: boolean): void {
    this.duckMusic(2000, 0.15);
    const target = won ? this.victory : this.defeat;
    target.playbackRate = 1.0;
    this.playSfx(target, this.sfxVolume);
  }

  playPause(): void {
    this.pause.playbackRate = 1.0;
    this.playSfx(this.pause, this.sfxVolume * 0.6);
  }

  private playSfx(sound: Sound, volume: number): void {
    if (this.muted || !this.loaded) {
      return;
    }
    sound.volume = Math.max(0, Math.min(1, volume));
    try {
      void sound.play().catch(() => {});
    } catch {
      // Ignore autoplay errors or audio context initialization rejections
    }
  }

  private playCurrentMusic(): void {
    if (this.muted || !this.loaded) {
      return;
    }
    const sound = this.getMusicSound(this.currentTrack);
    if (!sound) {
      return;
    }
    sound.loop = true;
    sound.volume = this.musicVolume;
    try {
      void sound.play().catch(() => {});
    } catch {
      // Ignore autoplay blocks
    }
  }

  private stopAllMusic(): void {
    if (this.duckTimer) {
      clearTimeout(this.duckTimer);
      this.duckTimer = undefined;
    }
    this.bgmTitle.stop();
    this.bgmArena.stop();
    this.bgmResults.stop();
  }

  private duckMusic(durationMs: number, duckRatio = 0.3): void {
    if (this.muted || !this.loaded) {
      return;
    }
    const sound = this.getMusicSound(this.currentTrack);
    if (!sound) {
      return;
    }
    sound.volume = this.musicVolume * duckRatio;
    if (this.duckTimer) {
      clearTimeout(this.duckTimer);
    }
    this.duckTimer = setTimeout(() => {
      if (!this.muted && this.loaded) {
        sound.volume = this.musicVolume;
      }
      this.duckTimer = undefined;
    }, durationMs);
  }

  private getMusicSound(track: MusicTrack): Sound | undefined {
    switch (track) {
      case 'title':
        return this.bgmTitle;
      case 'arena':
        return this.bgmArena;
      case 'results':
        return this.bgmResults;
      default:
        return undefined;
    }
  }
}
