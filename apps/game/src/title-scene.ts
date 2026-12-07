import { purchaseMetaUpgrade, purchaseWeapon } from '@arena-quest/game-core';
import { Engine, Scene } from 'excalibur';
import { newId } from './ids.js';
import { eventJoinedEvent, eventRow, purchaseEvent, statusTag } from './liveops.js';
import { sanitizeDisplayName } from './sanitize.js';
import {
  applyServerBalance,
  currentLeaderboard,
  refreshFlags,
  refreshLiveEvents,
  startRound,
  type GameShell,
} from './shell.js';
import { saveProfile } from './storage.js';

/** How often the base screen reads the flags again. */
const FLAG_REFRESH_MS = 10_000;

/** The player's base: alias, coin balance, the shop, and the leaderboard. */
export class TitleScene extends Scene {
  constructor(private readonly shell: GameShell) {
    super();
  }

  override onInitialize(engine: Engine): void {
    document.getElementById('title-form')?.addEventListener('submit', (event) => {
      event.preventDefault();
      this.readAlias();
      void startRound(this.shell, engine);
    });
    this.shell.overlay.aliasInput.addEventListener('change', () => {
      this.readAlias();
      this.render();
    });
    document.getElementById('hub-shop')?.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target.closest('button') : null;
      const key = target?.dataset.shop;
      if (!key) {
        return;
      }
      void this.buy(key);
    });
    document.getElementById('hub-daily')?.addEventListener('click', () => {
      void this.claimDaily();
    });
    document.getElementById('hub-events')?.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target.closest('button') : null;
      const eventId = target?.dataset.join;
      if (eventId) {
        void this.join(eventId);
      }
    });
  }

  override onActivate(): void {
    this.shell.audio.setMusic('title');
    this.render();
    this.shell.overlay.show('title');
    this.shell.overlay.aliasInput.focus();
    void this.refreshEvents();
    void this.rereadFlags();
    this.flagTimer = window.setInterval(() => void this.rereadFlags(), FLAG_REFRESH_MS);
  }

  override onDeactivate(): void {
    window.clearInterval(this.flagTimer);
  }

  private flagTimer: number | undefined;

  /** While the base is on screen, so a change made in the flag tool is in the next round. */
  private async rereadFlags(): Promise<void> {
    await refreshFlags(this.shell);
    this.render();
  }

  /** One server request at a time from this screen, so a double click cannot spend twice. */
  private busy = false;

  private say(message: string | null): void {
    this.shell.hubMessage = message;
    this.render();
  }

  private async refreshEvents(): Promise<void> {
    await refreshLiveEvents(this.shell);
    this.render();
  }

  private readAlias(): void {
    this.shell.displayName = sanitizeDisplayName(this.shell.overlay.aliasInput.value);
    this.shell.profile.displayName = this.shell.displayName;
  }

  private async buy(key: string): Promise<void> {
    const [kind, id] = key.split(':');
    if (!id || this.busy) {
      return;
    }
    const before = this.shell.profile;
    const config = this.shell.baseConfig;
    // The game's own rules say what is for sale, to whom, and for how much.
    const after =
      kind === 'weapon'
        ? purchaseWeapon(before, id, config.weapons)
        : purchaseMetaUpgrade(before, id, config.metaUpgrades);
    if (after === before) {
      return;
    }
    const cost = before.availableCoins - after.availableCoins;
    const purchaseId = newId();
    this.busy = true;
    const outcome = await this.shell.services.economy.spend({
      purchaseId,
      amount: cost,
      item: `${kind === 'weapon' ? 'weapon' : 'permanent'}:${id}`,
    });
    this.busy = false;
    if (outcome.status === 'refused' || outcome.status === 'failed') {
      // The server keeps the coins and did not take them: nothing is bought.
      this.say(`Not bought. ${outcome.reason}`);
      return;
    }
    // "ok": the server took the coins. "unavailable": no server keeps coins,
    // so the game's own count, already reduced above, is the one that counts.
    this.shell.profile = after;
    saveProfile(after);
    if (outcome.status === 'ok') {
      applyServerBalance(this.shell, outcome.balance);
    }
    this.shell.services.analytics.track(
      purchaseEvent(
        {
          id,
          kind: kind === 'weapon' ? 'weapon' : 'permanent',
          cost,
          balanceAfter: this.shell.profile.availableCoins,
        },
        purchaseId,
        { playerId: after.playerId, at: new Date() },
      ),
    );
    this.shell.audio.playPurchase();
    this.say(null);
  }

  private async claimDaily(): Promise<void> {
    if (this.busy) {
      return;
    }
    this.busy = true;
    const reward = await this.shell.services.economy.claimDailyReward();
    this.busy = false;
    if (!reward) {
      this.say('The daily reward could not be claimed. Try again in a moment.');
      return;
    }
    applyServerBalance(this.shell, reward.balance);
    if (!reward.granted) {
      this.say("Today's reward is already claimed. The next one is at 00:00 UTC.");
      return;
    }
    // The server reports its own rewards to the event collector. The game
    // does not, or each would be counted twice.
    this.shell.audio.playPurchase();
    this.say(`Daily reward: +${String(reward.coins)} coins.`);
  }

  private async join(eventId: string): Promise<void> {
    if (this.busy) {
      return;
    }
    this.busy = true;
    const outcome = await this.shell.services.events.join(eventId);
    this.busy = false;
    if (outcome.joined) {
      this.shell.services.analytics.track(
        eventJoinedEvent(eventId, { playerId: this.shell.profile.playerId, at: new Date() }),
      );
      this.shell.hubMessage = 'Joined. Your best score while the event runs counts.';
    } else {
      this.shell.hubMessage = `Not joined: ${outcome.reason ?? 'no reason given'}.`;
    }
    await this.refreshEvents();
  }

  private render(): void {
    const { backend, flags, analytics } = this.shell.services;
    this.shell.overlay.renderStatus([
      statusTag('Server', backend.state()),
      statusTag('Flags', flags.state()),
      statusTag('Events', analytics.state()),
    ]);
    this.shell.overlay.renderHub(
      this.shell.profile,
      this.shell.baseConfig,
      currentLeaderboard(this.shell),
    );
    this.shell.overlay.renderHubMessage(this.shell.hubMessage);
    const { economy, events } = this.shell.services;
    const live = this.shell.liveEvents;
    this.shell.overlay.renderLive({
      daily: economy.state().status !== 'unavailable',
      events:
        events.state().status === 'unavailable' || !live
          ? null
          : live.events
              .filter((event) => event.status !== 'ended' || event.joined)
              // The server's time when the list was read, plus the time since.
              .map((event) =>
                eventRow(event, new Date(live.now.getTime() + (Date.now() - live.readAt))),
              ),
    });
  }
}
