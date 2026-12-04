import { WORKSPACE_TITLE } from './copy.js';
import {
  availableTools,
  chooseTool,
  clampSplit,
  parseServices,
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

async function fetchServices(): Promise<ServiceStatus[]> {
  try {
    const response = await fetch('/workspace-api/capabilities', { cache: 'no-store' });
    return response.ok ? parseServices(await response.json()) : [];
  } catch {
    return [];
  }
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

async function start(): Promise<void> {
  element('title').textContent = WORKSPACE_TITLE;
  const stage = element('stage');
  const game = frame('Arena Quest', 'game-frame');
  game.src = '/game/';

  const tools = availableTools(await fetchServices());

  // With no admin tools running, the game has the page to itself.
  if (tools.length === 0) {
    stage.append(game);
    return;
  }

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
  const toolFrame = frame('Admin tool', 'tool-frame');
  split.getLeftPanel().append(game);
  split.getRightPanel().append(toolFrame);

  const nav = element('tools');
  const buttons = new Map<string, HTMLButtonElement>();
  let current: Tool | undefined;

  const show = (tool: Tool): void => {
    if (current?.id === tool.id) {
      return;
    }
    current = tool;
    if (tool.ownsRoot) {
      giveRootTo(tool.id);
    }
    remember(TOOL_KEY, tool.id);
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

  for (const tool of tools) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.tool = tool.id;
    button.textContent = tool.label;
    button.addEventListener('click', () => {
      show(tool);
    });
    buttons.set(tool.id, button);
    nav.append(button);
  }

  const first = chooseTool(tools, recall(TOOL_KEY));
  if (first) {
    show(first);
  }
}

void start();
