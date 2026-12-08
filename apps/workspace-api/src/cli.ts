/**
 * The sandbox's controls, run inside the workspace-api container:
 *
 *   node dist/cli.js clock                    show the game server's clock
 *   node dist/cli.js clock advance 1d         move it forward (90s, 15m, 6h, 1d, 2w)
 *   node dist/cli.js clock reset              back to the real time
 *   node dist/cli.js event <id> <duration> [min-runs] [name...]
 *   node dist/cli.js fault                    show what is switched on
 *   node dist/cli.js fault set game_rpc_delay_ms=800 collector_error_rate=0.5
 *   node dist/cli.js fault clear
 *   node dist/cli.js page                     show whether the workspace page shows the game
 *   node dist/cli.js page game off            leave the game out: the admin tool has the page
 *   node dist/cli.js page game on
 *   node dist/cli.js reset                    no players, no played events, no faults
 *   node dist/cli.js state                    the game server's state, as JSON
 *
 * `make clock`, `make event`, `make fault`, `make page`, `make reset`, and `make state`
 * call these.
 */
import {
  collectorFaults,
  collectorReset,
  gameServer,
  pageSwitch,
  parseAssignments,
  parseDuration,
  readLabSettings,
  splitFaults,
  type Answer,
} from './lab.js';

const settings = readLabSettings(process.env);
const [command, ...rest] = process.argv.slice(2);

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

function stop(line: string): never {
  process.stderr.write(`${line}\n`);
  process.exit(1);
}

function show(service: string, answer: Answer): boolean {
  if (!answer.reached) {
    say(`${service}: not running in this profile`);
    return false;
  }
  if (answer.body.ok === false) {
    say(`${service}: refused: ${String(answer.body.reason ?? 'no reason given')}`);
    return false;
  }
  return true;
}

async function clock(): Promise<void> {
  const [action, amount] = rest;
  let body: Record<string, unknown> = {};
  if (action === 'advance') {
    const seconds = parseDuration(amount ?? '');
    if (seconds === undefined) {
      stop('clock advance needs a length of time, such as 90s, 15m, 6h, 1d, or 2w');
    }
    body = { advanceSeconds: seconds };
  } else if (action === 'reset') {
    body = { reset: true };
  } else if (action !== undefined) {
    stop('usage: clock [advance <duration> | reset]');
  }
  const answer = await gameServer(settings, 'admin_clock', body);
  if (!show('game server', answer)) {
    process.exit(1);
  }
  const offset = Number(answer.body.offsetSeconds ?? 0);
  say(`game server clock: ${String(answer.body.now)}`);
  say(offset === 0 ? 'that is the real time' : `${String(offset)} seconds ahead of the real time`);
  const closed = Array.isArray(answer.body.closedEvents) ? answer.body.closedEvents : [];
  if (closed.length > 0) {
    say(`events that ended and paid their prizes: ${closed.join(', ')}`);
  }
}

async function event(): Promise<void> {
  const [eventId, duration, minRuns, ...name] = rest;
  const seconds = parseDuration(duration ?? '');
  if (!eventId || seconds === undefined) {
    stop('usage: event <id> <duration> [min-runs] [name...]   for example: event friday-cup 10m');
  }
  const answer = await gameServer(settings, 'admin_event', {
    eventId,
    durationSeconds: seconds,
    minRuns: Number(minRuns ?? 0) || 0,
    ...(name.length > 0 ? { name: name.join(' ') } : {}),
  });
  if (!show('game server', answer)) {
    process.exit(1);
  }
  say(`event ${eventId} is open for ${String(seconds)} seconds of the game server's clock`);
}

function list(service: string, prefix: string, answer: Answer): void {
  if (!show(service, answer)) {
    return;
  }
  if (!answer.body.available || typeof answer.body.available !== 'object') {
    say(`${service}: sent an answer that could not be read`);
    return;
  }
  const on = (answer.body.faults ?? {}) as Record<string, unknown>;
  const available = answer.body.available as Record<string, unknown>;
  for (const name of Object.keys(available)) {
    const value = on[name];
    say(
      `  ${prefix}${name} = ${value === undefined ? 'off' : String(value)}   (up to ${String(available[name])})`,
    );
  }
}

async function fault(): Promise<void> {
  const [action, ...words] = rest;
  let game: Record<string, unknown> = {};
  let collector: Record<string, unknown> = {};
  if (action === 'clear') {
    game = { clear: true };
    collector = { clear: true };
  } else if (action === 'set') {
    const assignments = parseAssignments(words);
    if (!assignments || words.length === 0) {
      stop('fault set needs name=value pairs, such as game_rpc_delay_ms=800');
    }
    const split = splitFaults(assignments);
    if (split.unknown.length > 0) {
      stop(`not a fault: ${split.unknown.join(', ')}. Names start with game_ or collector_`);
    }
    game = { set: split.game };
    collector = { set: split.collector };
  } else if (action !== undefined) {
    stop('usage: fault [set name=value ... | clear]');
  }
  const [fromGame, fromCollector] = await Promise.all([
    gameServer(settings, 'admin_faults', game),
    collectorFaults(settings, collector),
  ]);
  say('game server:');
  list('game server', 'game_', fromGame);
  say('event collector:');
  list('event collector', 'collector_', fromCollector);
  if (
    (fromGame.reached && fromGame.body.ok === false) ||
    (fromCollector.reached && fromCollector.body.ok === false)
  ) {
    process.exit(1);
  }
}

async function page(): Promise<void> {
  const [what, to] = rest;
  let body: Record<string, unknown> = {};
  if (what === 'game' && (to === 'on' || to === 'off')) {
    body = { showGame: to === 'on' };
  } else if (what !== undefined) {
    stop('usage: page [game on | game off]');
  }
  const answer = await pageSwitch(settings, body);
  if (!answer.reached) {
    stop('workspace-api: not reached');
  }
  if (answer.body.ok !== true) {
    stop(`workspace-api: refused: ${String(answer.body.reason ?? 'no reason given')}`);
  }
  say(
    answer.body.showGame === false
      ? 'workspace page: the admin tool alone, without the game'
      : 'workspace page: the game, with the admin tool beside it',
  );
}

async function reset(): Promise<void> {
  const [game, collector] = await Promise.all([
    gameServer(settings, 'admin_reset', {}),
    collectorReset(settings),
  ]);
  if (show('game server', game)) {
    say(`game server: reset, ${String(game.body.playersRemoved ?? 0)} players removed`);
  }
  if (show('event collector', collector)) {
    say(`event collector: ${String(collector.body.eventsRemoved ?? 0)} played events removed`);
  }
  if (
    (game.reached && game.body.ok === false) ||
    (collector.reached && collector.body.ok === false)
  ) {
    process.exit(1);
  }
}

/**
 * Prints the game server's state as JSON, keys in a fixed order. It holds no
 * times and no random ids, so the same reset, seed, and actions print the
 * same text on any sandbox.
 */
async function state(): Promise<void> {
  const answer = await gameServer(settings, 'admin_state', {});
  if (!show('game server', answer)) {
    process.exit(1);
  }
  const report = { ...answer.body };
  delete report.ok;
  say(JSON.stringify(report, null, 2));
}

const commands: Record<string, () => Promise<void>> = { clock, event, fault, page, reset, state };
const run = commands[command ?? ''];
if (!run) {
  stop(
    'usage: clock | event | fault | page | reset | state   (see the top of apps/workspace-api/src/cli.ts)',
  );
}
await run();
