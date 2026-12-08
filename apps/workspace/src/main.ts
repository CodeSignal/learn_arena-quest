import {
  availableTools,
  chooseTool,
  clampSplit,
  parseServices,
  parseShowGame,
  type ServiceStatus,
  type Tool,
} from './layout.js';

/** The design system's split panel, loaded at run time from /design-system/. */
interface SplitPanel {
  getLeftPanel(): HTMLElement;
  getRightPanel(): HTMLElement;
}
type SplitPanelClass = new (
  container: HTMLElement,
  options: {
    initialSplit: number;
    minLeft: number;
    minRight: number;
    dividerLabel: string;
    onChange: (percent: number) => void;
  },
) => SplitPanel;

const SPLIT_KEY = 'arena-quest.workspace.split';
const TOOL_KEY = 'arena-quest.workspace.tool';

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`missing #${id}`);
  }
  return node as T;
}

function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable; the page still works for this visit.
  }
}

function recall(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

interface Answer {
  services: ServiceStatus[];
  showGame: boolean;
}

/** What the sandbox says is running. With no answer, nothing is, and the game shows. */
async function fetchAnswer(): Promise<Answer> {
  try {
    const response = await fetch('/workspace-api/capabilities', { cache: 'no-store' });
    if (response.ok) {
      const raw: unknown = await response.json();
      return { services: parseServices(raw), showGame: parseShowGame(raw) };
    }
  } catch {
    // Not there yet; the next look may find it.
  }
  return { services: [], showGame: true };
}

function frame(title: string, testId: string): HTMLIFrameElement {
  const node = document.createElement('iframe');
  node.title = title;
  node.dataset.testid = testId;
  return node;
}

/**
 * GrowthBook and the Nakama Console each need the root paths nobody else
 * claims. This cookie tells the proxy which of the two has them right now.
 * Inside another site's frame a cookie must be marked for that, which needs
 * HTTPS.
 */
function giveRootTo(toolId: string): void {
  const embedded = window.location.protocol === 'https:';
  const scope = embedded ? '; SameSite=None; Secure; Partitioned' : '; SameSite=Lax';
  document.cookie = `aq_tool=${encodeURIComponent(toolId)}; path=/${scope}`;
}

/** How often the page asks which tools are up: often at first, then now and then. */
const QUICK_CHECK_MS = 3000;
const SLOW_CHECK_MS = 15_000;
const QUICK_CHECKS_FOR_MS = 180_000;

async function start(): Promise<void> {
  const stage = element('stage');
  const nav = element('tools');
  const waiting = element('waiting');
  const first = await fetchAnswer();
  const game = frame('Arena Quest', 'game-frame');
  // SHOW_GAME=false: the tools have the page and the game is never loaded.
  let gameShown = first.showGame;
  if (gameShown) {
    game.src = '/game/';
  }
  const toolFrame = frame('Admin tool', 'tool-frame');

  // The game on the left, room for one tool's screen on the right. The room
  // is made now and kept hidden until a tool is there: a frame that is moved
  // later starts again, and that would end a round being played.
  const moduleUrl = '/design-system/components/split-panel/split-panel.js';
  const { default: Split } = (await import(/* @vite-ignore */ moduleUrl)) as {
    default: SplitPanelClass;
  };
  const split = new Split(stage, {
    initialSplit: clampSplit(recall(SPLIT_KEY)),
    minLeft: 20,
    minRight: 20,
    dividerLabel: 'Resize the game and the admin tool',
    onChange: (percent) => {
      remember(SPLIT_KEY, String(Math.round(percent)));
    },
  });
  split.getLeftPanel().append(game);
  split.getRightPanel().append(toolFrame);
  // With no admin tools running, the game has the page to itself. Without
  // the game either, a line says the tools are on their way.
  stage.classList.add(gameShown ? 'game-alone' : 'tool-waiting');
  waiting.hidden = gameShown;

  const buttons = new Map<string, HTMLButtonElement>();
  const order: string[] = [];
  let current: Tool | undefined;
  let chosenByHand = false;

  const show = (tool: Tool): void => {
    if (current?.id === tool.id) {
      return;
    }
    current = tool;
    if (tool.ownsRoot) {
      giveRootTo(tool.id);
    }
    for (const [id, button] of buttons) {
      const selected = id === tool.id;
      button.setAttribute('aria-pressed', String(selected));
      button.className = selected
        ? 'button button-primary button-xsmall'
        : 'button button-tertiary button-xsmall';
    }
    toolFrame.title = tool.label;
    toolFrame.src = tool.path;
  };

  /**
   * Adds a tab for every tool that has come up since the last look. A tool
   * that starts after the page was opened gets its tab without a reload.
   * Tabs are only ever added: a tool that stops answering keeps its tab.
   */
  const update = async (answer?: Answer): Promise<void> => {
    const { services, showGame } = answer ?? (await fetchAnswer());
    if (gameShown !== showGame) {
      // The switch was changed while the page was open.
      gameShown = showGame;
      if (showGame) {
        game.src = '/game/';
      } else {
        game.removeAttribute('src');
      }
      const toolUp = buttons.size > 0;
      stage.classList.toggle('game-alone', showGame && !toolUp);
      stage.classList.toggle('tool-waiting', !showGame && !toolUp);
      stage.classList.toggle('tool-alone', !showGame && toolUp);
      waiting.hidden = showGame || toolUp;
      window.dispatchEvent(new Event('resize'));
    }
    const all = availableTools(services);
    const added = all.filter((tool) => !buttons.has(tool.id));
    if (added.length === 0) {
      return;
    }
    if (buttons.size === 0) {
      stage.classList.remove('game-alone', 'tool-waiting');
      waiting.hidden = true;
      if (!gameShown) {
        stage.classList.add('tool-alone');
      }
      // The split works out its sizes again now that both sides show.
      window.dispatchEvent(new Event('resize'));
    }
    for (const tool of added) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.tool = tool.id;
      button.textContent = tool.label;
      button.className = 'button button-tertiary button-xsmall';
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => {
        chosenByHand = true;
        remember(TOOL_KEY, tool.id);
        show(tool);
      });
      buttons.set(tool.id, button);
      // Tabs keep the order the sandbox lists its tools in, whenever each came up.
      const position = all.findIndex((item) => item.id === tool.id);
      const after = order.find((id) => all.findIndex((item) => item.id === id) > position);
      nav.insertBefore(button, after ? (buttons.get(after) ?? null) : null);
      order.push(tool.id);
    }
    // The remembered tool is shown as soon as it is there, unless a tab has
    // been picked by hand since the page opened.
    const known = all.filter((tool) => buttons.has(tool.id));
    const wanted = chooseTool(known, recall(TOOL_KEY));
    if (wanted && (!current || (!chosenByHand && wanted.id === recall(TOOL_KEY)))) {
      show(wanted);
    }
  };

  await update(first);
  const opened = Date.now();
  const again = (): void => {
    const delay = Date.now() - opened < QUICK_CHECKS_FOR_MS ? QUICK_CHECK_MS : SLOW_CHECK_MS;
    window.setTimeout(() => {
      void update().finally(again);
    }, delay);
  };
  again();
}

void start();
