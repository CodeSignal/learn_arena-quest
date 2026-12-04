import type { Reward } from '@arena-quest/contracts';
import type { EventRow, StatusTag } from './liveops.js';
import {
  ARENA_LAYOUT_NAMES,
  UPGRADE_HINTS,
  WEAPON_HINTS,
  comboMultiplier,
  currentWave,
  dashReadiness,
  isEndless,
  isSpawning,
  leaderboardWindow,
  metaUpgradeCost,
  remainingSeconds,
  surgeMinutes,
  xpProgress,
  type GameplayConfig,
  type PlayerProfile,
  type RankedEntry,
  type World,
} from '@arena-quest/game-core';
import { hydrateIcons, iconElement, iconFor } from './icons.js';

export type OverlayScreen = 'title' | 'hud' | 'pause' | 'upgrade' | 'results' | 'none';

function must(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`missing #${id}`);
  }
  return node;
}

function fillBar(id: string, ratio: number): void {
  must(id).style.width = `${String(Math.max(0, Math.min(1, ratio)) * 100)}%`;
}

export function suppressOverlaySpaceKey(event: KeyboardEvent): void {
  if (event.code !== 'Space') {
    return;
  }
  const target = event.target as { closest?: (selector: string) => unknown } | null;
  if (!target || typeof target.closest !== 'function' || !target.closest('.overlay')) {
    return;
  }
  event.preventDefault();
}

function renderBoard(listId: string, ranked: RankedEntry[]): void {
  const list = must(listId);
  list.replaceChildren();
  let previousRank = 0;
  for (const entry of leaderboardWindow(ranked)) {
    if (entry.rank > previousRank + 1) {
      const gap = document.createElement('li');
      gap.className = 'gap';
      gap.textContent = '···';
      list.append(gap);
    }
    previousRank = entry.rank;
    const row = document.createElement('li');
    if (entry.isPlayer) {
      row.className = 'me';
      row.dataset.testid = 'board-me';
    }
    for (const text of [`#${String(entry.rank)}`, entry.displayName, String(entry.score)]) {
      const cell = document.createElement('span');
      cell.textContent = text;
      row.append(cell);
    }
    list.append(row);
  }
}

function badge(id: string): HTMLSpanElement {
  const { icon } = iconFor(id);
  const wrap = document.createElement('span');
  wrap.className = 'badge-icon';
  wrap.append(iconElement(icon));
  return wrap;
}

function shopButton(item: {
  key: string;
  id: string;
  label: string;
  hint: string;
  price: string;
  enabled: boolean;
  level?: number;
  maxLevel?: number;
}): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'box shop-item';
  button.dataset.shop = item.key;
  button.disabled = !item.enabled;
  button.style.setProperty('--tint', iconFor(item.id).tint);
  const info = document.createElement('span');
  info.className = 'info';
  const name = document.createElement('span');
  name.textContent = item.label;
  if (item.maxLevel !== undefined) {
    const pips = document.createElement('span');
    pips.className = 'pips';
    pips.setAttribute('aria-label', `level ${String(item.level ?? 0)} of ${String(item.maxLevel)}`);
    for (let index = 0; index < item.maxLevel; index += 1) {
      const pip = document.createElement('i');
      if (index < (item.level ?? 0)) {
        pip.className = 'on';
      }
      pips.append(pip);
    }
    name.append(pips);
  }
  const hint = document.createElement('small');
  hint.textContent = item.hint;
  info.append(name, hint);
  const cost = document.createElement('span');
  cost.className = 'cost';
  if (/^\d+$/.test(item.price)) {
    cost.append(iconElement('coin'));
  }
  cost.append(item.price);
  button.append(badge(item.id), info, cost);
  return button;
}

/** Seconds as m:ss. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(whole / 60))}:${String(whole % 60).padStart(2, '0')}`;
}

function flashHurt(): void {
  const node = must('hurt-flash');
  node.classList.remove('pulse');
  void node.offsetWidth;
  node.classList.add('pulse');
}

export function bindOverlay(): {
  show(screen: OverlayScreen): void;
  renderHud(world: World): void;
  renderLoadout(world: World): void;
  renderHub(profile: PlayerProfile, config: GameplayConfig, ranked: RankedEntry[]): void;
  renderUpgradeChoices(world: World): void;
  renderResults(world: World, ranked: RankedEntry[], newBest: boolean): void;
  /** One short line per live service on the base screen. */
  renderStatus(tags: readonly StatusTag[]): void;
  /** What happened to the last run on the server. Null hides the line. */
  renderServerSave(text: string | null, saved?: boolean): void;
  /** Rewards the server granted for the run. An empty list hides them. */
  renderRewards(rewards: readonly Reward[]): void;
  /** One line about the last purchase or claim. Null hides it. */
  renderHubMessage(text: string | null): void;
  /** The daily reward button and the live events. Null events hide the list. */
  renderLive(view: { daily: boolean; events: readonly EventRow[] | null }): void;
  aliasInput: HTMLInputElement;
} {
  const title = must('screen-title');
  const hud = must('hud');
  const pause = must('screen-pause');
  const upgrade = must('screen-upgrade');
  const results = must('screen-results');
  const aliasInput = must('alias-input') as HTMLInputElement;
  let lastHealth: number | undefined;

  const screens: Record<Exclude<OverlayScreen, 'none' | 'hud'>, HTMLElement> = {
    title,
    pause,
    upgrade,
    results,
  };

  hydrateIcons();
  document.addEventListener('keydown', suppressOverlaySpaceKey, true);

  function confirmOnEnter(overlay: HTMLElement, buttonId: string): void {
    overlay.addEventListener('keydown', (event) => {
      if (event.code !== 'Enter') {
        return;
      }
      const target = event.target;
      if (target instanceof HTMLButtonElement && target.id !== buttonId) {
        return;
      }
      const button = document.getElementById(buttonId);
      if (!(button instanceof HTMLButtonElement) || button.disabled) {
        return;
      }
      event.preventDefault();
      button.click();
    });
  }
  confirmOnEnter(pause, 'resume-button');
  confirmOnEnter(results, 'restart-button');

  return {
    aliasInput,
    show(screen) {
      for (const node of Object.values(screens)) {
        node.hidden = true;
      }
      hud.hidden = screen !== 'hud' && screen !== 'pause' && screen !== 'upgrade';
      const pauseButton = document.getElementById('hud-pause');
      if (pauseButton) {
        pauseButton.hidden = screen !== 'hud';
      }
      const soundButton = document.getElementById('hud-sound');
      if (soundButton) {
        soundButton.hidden = screen !== 'hud';
      }
      if (screen === 'hud' || screen === 'none') {
        return;
      }
      screens[screen].hidden = false;
      if (screen === 'title') {
        return;
      }
      screens[screen].querySelector<HTMLElement>('.panel')?.focus();
    },
    renderLoadout(world) {
      const box = must('hud-loadout');
      box.replaceChildren();
      for (const id of world.equippedWeapons) {
        const chip = badge(id);
        chip.dataset.weapon = id;
        chip.style.setProperty('--tint', iconFor(id).tint);
        chip.title = id;
        box.append(chip);
      }
      must('hud-arena').textContent = ARENA_LAYOUT_NAMES[world.layout];
    },
    renderHud(world) {
      for (const chip of must('hud-loadout').children) {
        const id = (chip as HTMLElement).dataset.weapon ?? '';
        chip.classList.toggle(
          'cooling',
          world.elapsedSeconds < (world.player.weaponReadyAt[id] ?? 0),
        );
      }
      const health = Math.max(0, world.player.health);
      if (lastHealth !== undefined && health < lastHealth) {
        flashHurt();
      }
      lastHealth = health;
      must('hud-health').textContent = String(Math.ceil(health));
      fillBar('hud-health-bar', health / Math.max(1, world.player.maxHealth));
      const xp = xpProgress(
        world.xp,
        world.config.xpRequiredForFirstLevel,
        world.config.xpThresholdGrowth,
      );
      must('hud-xp').textContent = `${String(xp.into)}/${String(xp.needed)}`;
      fillBar('hud-xp-bar', xp.needed === 0 ? 1 : xp.into / xp.needed);
      must('hud-score').textContent = String(world.score);
      const combo = comboMultiplier(world);
      const comboWrap = must('hud-combo-wrap');
      comboWrap.hidden = combo <= 1;
      const comboText = `x${combo.toFixed(1)}`;
      if (must('hud-combo').textContent !== comboText) {
        must('hud-combo').textContent = comboText;
        comboWrap.classList.remove('bump');
        void comboWrap.offsetWidth;
        comboWrap.classList.add('bump');
      }
      must('game-stage').classList.toggle(
        'low-health',
        health > 0 && health / Math.max(1, world.player.maxHealth) < 0.3,
      );
      fillBar('hud-dash-bar', dashReadiness(world));
      must('hud-coins').textContent = String(world.coins);
      must('hud-level').textContent = String(world.level);
      const center = must('hud-center');
      const waveIndex = world.config.waves.findIndex(
        (wave) => wave.atSecond === currentWave(world).atSecond,
      );
      const waveLabel = `Wave ${String(Math.max(1, waveIndex + 1))}`;
      if (isEndless(world)) {
        const surging = surgeMinutes(world) > 0;
        must('hud-time').textContent = clock(world.elapsedSeconds);
        must('hud-phase').textContent = surging ? 'Surge' : waveLabel;
        center.classList.toggle('clear', surging);
      } else if (isSpawning(world)) {
        must('hud-time').textContent = String(Math.ceil(remainingSeconds(world)));
        must('hud-phase').textContent = waveLabel;
        center.classList.remove('clear');
      } else {
        must('hud-time').textContent = String(world.enemies.length);
        must('hud-phase').textContent = 'Enemies left';
        center.classList.add('clear');
      }
    },
    renderStatus(tags) {
      const host = must('hub-status');
      host.replaceChildren();
      for (const tag of tags) {
        const node = document.createElement('span');
        node.dataset.tone = tag.tone;
        node.textContent = tag.text;
        node.title = tag.detail;
        host.append(node);
      }
    },
    renderServerSave(text, saved) {
      const line = must('results-server');
      line.hidden = text === null;
      line.textContent = text ?? '';
      line.dataset.saved = saved === undefined ? 'pending' : String(saved);
    },
    renderRewards(rewards) {
      const list = must('results-rewards');
      list.hidden = rewards.length === 0;
      list.replaceChildren();
      for (const reward of rewards) {
        const row = document.createElement('li');
        row.textContent = `${reward.title}: +${String(reward.coins)} coins`;
        list.append(row);
      }
    },
    renderHubMessage(text) {
      const line = must('hub-message');
      line.hidden = text === null;
      line.textContent = text ?? '';
    },
    renderLive(view) {
      must('hub-daily').hidden = !view.daily;
      must('hub-events-block').hidden = view.events === null;
      const list = must('hub-events');
      list.replaceChildren();
      if (view.events?.length === 0) {
        const none = document.createElement('li');
        none.className = 'none body-xsmall';
        none.textContent = 'No events right now.';
        list.append(none);
      }
      for (const event of view.events ?? []) {
        const row = document.createElement('li');
        row.dataset.event = event.eventId;
        const name = document.createElement('span');
        name.className = 'name body-small';
        name.textContent = event.name;
        const detail = document.createElement('small');
        detail.className = 'body-xsmall';
        detail.textContent = event.standing ? `${event.detail} · ${event.standing}` : event.detail;
        row.append(name, detail);
        if (event.canJoin) {
          const join = document.createElement('button');
          join.type = 'button';
          join.className = 'button button-secondary button-xsmall';
          join.dataset.join = event.eventId;
          join.textContent = 'Join';
          row.append(join);
        }
        list.append(row);
      }
    },
    renderHub(profile, config, ranked) {
      must('hub-coins').textContent = String(profile.availableCoins);
      must('hub-best').textContent = String(profile.highestScore);
      must('hub-runs').textContent = String(profile.totalSessions);
      const shop = must('hub-shop');
      shop.replaceChildren();
      for (const weapon of config.weapons) {
        if (weapon.coinCost <= 0) {
          continue;
        }
        const owned = profile.equippedWeapons.includes(weapon.id);
        shop.append(
          shopButton({
            key: `weapon:${weapon.id}`,
            id: weapon.id,
            label: weapon.id.charAt(0).toUpperCase() + weapon.id.slice(1),
            hint: WEAPON_HINTS[weapon.id] ?? 'Weapon',
            price: owned ? 'Owned' : String(weapon.coinCost),
            enabled: !owned && profile.availableCoins >= weapon.coinCost,
          }),
        );
      }
      for (const upgrade of config.metaUpgrades) {
        const level = profile.metaUpgrades[upgrade.id] ?? 0;
        const maxed = level >= upgrade.maxLevel;
        const cost = metaUpgradeCost(upgrade, level);
        shop.append(
          shopButton({
            key: `meta:${upgrade.id}`,
            id: upgrade.id,
            label: upgrade.label,
            hint: upgrade.hint,
            price: maxed ? 'Max' : String(cost),
            enabled: !maxed && profile.availableCoins >= cost,
            level,
            maxLevel: upgrade.maxLevel,
          }),
        );
      }
      renderBoard('hub-board', ranked);
    },
    renderUpgradeChoices(world) {
      const box = must('upgrade-choices');
      box.replaceChildren();
      world.upgradeChoices.forEach((id, index) => {
        const definition = world.config.upgrades.find((upgrade) => upgrade.id === id);
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'box emphasized upgrade-card';
        card.dataset.choice = String(index);
        card.style.setProperty('--tint', iconFor(id).tint);
        const key = document.createElement('kbd');
        key.textContent = String(index + 1);
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = definition?.label ?? id;
        const hint = document.createElement('small');
        hint.textContent = UPGRADE_HINTS[id];
        card.append(key, badge(id), name, hint);
        box.append(card);
      });
    },
    renderResults(world, ranked, newBest) {
      must('results-outcome').textContent =
        world.phase === 'survived'
          ? 'Arena cleared'
          : isEndless(world)
            ? `Overrun at ${clock(world.elapsedSeconds)}`
            : 'Defeated';
      must('results-outcome').dataset.outcome = world.phase;
      must('results-score').textContent = String(world.score);
      must('results-kills').textContent = String(world.kills);
      must('results-coins').textContent = String(world.coins);
      must('results-time').textContent = clock(world.elapsedSeconds);
      must('results-kills-by-type').textContent =
        `Chaser ${String(world.killsByKind.chaser)} · Swarm ${String(world.killsByKind.swarm)} · Brute ${String(world.killsByKind.brute)} · Elite ${String(world.killsByKind.elite)}`;
      must('results-combo').textContent = String(world.bestCombo);
      must('results-upgrades').textContent =
        world.upgradesTaken.length > 0 ? world.upgradesTaken.join(', ') : 'None';
      must('results-arena').textContent = ARENA_LAYOUT_NAMES[world.layout];
      must('results-bonus-row').hidden = isEndless(world);
      must('results-bonus').textContent = `+${String(world.clearBonus)}`;
      must('results-best').hidden = !newBest;
      renderBoard('results-board', ranked);
    },
  };
}

/** Maps the 1–3 keys to the index of an offered level-up choice. */
export function choiceIndexFromKey(key: string): number | undefined {
  if (key === 'Digit1' || key === 'Numpad1') {
    return 0;
  }
  if (key === 'Digit2' || key === 'Numpad2') {
    return 1;
  }
  if (key === 'Digit3' || key === 'Numpad3') {
    return 2;
  }
  return undefined;
}
