# Architecture

A playable standalone game. `PROFILE=game` runs two Compose services. Excalibur owns the viewport, tilemap, Arcade physics, and collision; `packages/game-core` owns catalogs, HP/XP/score, events, and the seeded spawn schedule. Game and workspace are Vite production builds copied into the ingress image.

```text
browser :3000
  -> ingress (nginx)
       /                 the version chosen by GAME_VERSION; for `final`, the workspace page
       /game/            the final game (Vite base /game/)
       /workspace-api/   workspace-api :8080
       /api/nakama/      Nakama's game API            (profiles with Nakama)
       /nakama-console/  Nakama Console               (profiles with Nakama)
       /growthbook/      GrowthBook's admin screens   (profiles with GrowthBook)
       /growthbook-api/  GrowthBook's API             (profiles with GrowthBook)
       /grafana/         Grafana                      (profiles with Grafana)
       /events-api/      the event collector          (profiles with the collector)
       /healthz          200 ok
```

## Profiles

Start exactly one with `make up PROFILE=<name>`. Only `ingress` ever publishes a port.

| Profile          | Services                                                                                                              | What it adds                                        |
| ---------------- | --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `game` (default) | `ingress`, `workspace-api`                                                                                            | The game on its own                                 |
| `backend`        | + `postgres`, `nakama`                                                                                                | Accounts, coins kept by the server, rewards, events |
| `analytics`      | + `postgres`, `event-collector`, `dataset`, `grafana`, `grafana-setup`                                                | Gameplay events, simulated players, dashboards      |
| `experiments`    | + `postgres`, `nakama`, `event-collector`, `dataset`, `mongo`, `growthbook`, `growthbook-setup`                       | Feature flags, remote configuration, an A/B test    |
| `operations`     | + `postgres`, `nakama`, `event-collector`, `dataset`, `grafana`, `grafana-setup`, `prometheus`, `loki`, `log-shipper` | Metrics, logs, alerts, faults, and load             |
| `full`           | all of the above                                                                                                      | Everything at once                                  |

`scripts/verify-profile.sh <profile>` checks that Compose renders exactly the services in `infrastructure/compose/expected-services/<profile>.txt` and that the only published host port is 3000.

The ingress looks optional services up per request, so it starts whether or not they are running; a path that belongs to a service that is not there answers 404. Secrets for every service are generated into `.secrets/sandbox.env` by `scripts/bootstrap.sh` and passed to Compose with `--env-file`. `make down` stops everything, whichever profile started it, and removes its data, so the next `make up` starts clean.

Every service has a port of its own and finds the others by environment, containers share nothing but the network, each waits for what it needs, and none needs a start command or a file put into it. So the same sandbox runs where all containers share one host and start together, and where our own programs run in one workspace from the release's workspace archive with only the tools as containers; see [single-host.md](single-host.md).

Grafana and GrowthBook are the images their makers publish. Each is given what the sandbox needs (data sources, dashboards, alerts; metrics, an experiment, flags) by a one-off job that uses the tool's own API: `infrastructure/grafana/setup.mjs` and `infrastructure/growthbook/setup.mjs`. Each creates only what is missing, so running it again changes nothing that was edited since.

## The workspace page

For `GAME_VERSION=final`, `/` is the workspace page (`apps/workspace`). It asks `/workspace-api/capabilities` which services are up and then:

- with none, shows the game filling the page;
- otherwise shows the game on the left and one admin tool on the right, in the design system's split panel. The divider can be dragged or moved with the arrow keys, and its position is remembered. Tabs switch between the Nakama Console, GrowthBook, and Grafana without restarting anything or reloading the game.

`SHOW_GAME=false` (for example `make up PROFILE=analytics SHOW_GAME=false`) leaves the game out of the page, for work that is done in a tool alone. The tool then has the whole page, and the game is not loaded. Until a tool is up the page says the tools are starting, so the setting is for profiles that have a tool. The game is still served at `/game/`.

The same can be switched while the sandbox runs: `make page PROFILE=analytics GAME=off` (or `./sandbox.sh page game off` in a workspace), and `GAME=on` to bring the game back. An open page follows within a few seconds, without a reload. `workspace-api` keeps the switch in memory, on a second listener (port 9102) the ingress has no route to.

Three things in `infrastructure/nginx/nginx.conf` make that work on a single address:

- **Framing.** GrowthBook and the Nakama Console send headers that forbid being framed at all. The ingress replaces them with a rule allowing only pages from the sandbox's own address (`FRAME_ANCESTORS`, default `'self'`), and the same rule stops those pages loading or calling anything outside it.
- **The live toggle.** GrowthBook needs the root paths nobody else claims, and the Nakama Console sends itself to exactly `/`. Only one can have them at a time. The page sets a cookie, `aq_tool`, when the tab changes, and the ingress routes unclaimed root paths by it. Grafana runs under `/grafana/` and needs none of this.
- **Two meanings of `/`.** Opened as a page it is the workspace; requested by a frame on the same address it goes to the selected tool. The ingress tells them apart by the browser's `Sec-Fetch-Dest` and `Sec-Fetch-Site` headers.

### Automatic sign-in

A sandbox has one user, so each admin tool opens already signed in as its administrator. The passwords stay on the server; the browser is given what a manual sign-in would have given it, the tool's own session.

| Tool           | How                                                                                                                                                                                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GrowthBook     | Its pages ask "am I still signed in?" whenever they load. The ingress sends that one call to `workspace-api`, which passes it on and, when there is no session, signs the administrator in and returns that answer (`apps/workspace-api/src/sign-in.ts`) |
| Nakama Console | The ingress adds a small script to the console's page. It asks `workspace-api` for a console session and puts it where the console keeps its own (`infrastructure/nginx/tool-hooks/`)                                                                    |
| Grafana        | Grafana's proxy sign-in: the ingress names the administrator in a header. It sets that header on every request, so one sent by a browser never reaches Grafana                                                                                           |

`AUTO_SIGN_IN=false` (for example `make up PROFILE=full AUTO_SIGN_IN=false`) turns all three off; each tool then asks for the values in `.secrets/sandbox.env`. With it on, anyone who can open the sandbox's address is an administrator of every tool.

The same folder of page additions holds a style sheet that hides the news panel on the Nakama Console's sign-in page. The panel loads a feed from the internet, which a sandbox cannot reach.

## Live services in the game

The game talks to live services only through the ports in `packages/contracts` (`BackendPort`, `FlagsPort`, `AnalyticsPort`). `apps/game/src/bootstrap/services.ts` is the one place that names vendors: it reads `/workspace-api/capabilities` and gives each port its implementation, or a disabled one that does nothing and says so.

| Port             | With the service                                                                                                               | Without it                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| `BackendPort`    | `packages/adapters-nakama`: signs the device in, saves and loads the profile, submits each finished run, reads the leaderboard | Nothing is sent; the profile stays in the browser as before |
| `FlagsPort`      | `packages/adapters-growthbook`: loads flags, evaluates them with GrowthBook's SDK, records A/B exposures                       | Every flag reads as its default                             |
| `AnalyticsPort`  | `packages/adapters-collector`: queues gameplay events and posts them to the event collector in batches                         | Events go nowhere                                           |
| `EconomyPort`    | `packages/adapters-nakama`: reads the balance, asks the server to take coins for a purchase, claims the daily reward           | A spend answers "unavailable"; the game uses its own count  |
| `LiveEventsPort` | `packages/adapters-nakama`: lists live events with the server's time, joins one                                                | No events are shown                                         |

- **Nothing can stop a round.** No adapter call rejects; requests have timeouts and a bounded number of retries. If a service is configured but failing, the base screen says so ("Server: Nakama unreachable") and the game plays on with local saves and default flags. The results screen says whether the run reached the server.
- **The server decides.** A finished run goes to the `submit_result` RPC in `packages/nakama-runtime`, which checks that the result is possible, records it once (the run id is the idempotency key) in the `run_results` table, and updates an authoritative leaderboard. The game cannot write scores itself.
- **No keys in the browser.** Nakama's server key is added to sign-in requests by the ingress. GrowthBook's client key is public by design and comes from `/workspace-api/capabilities`. Automatic sign-in to the admin tools hands over a session, never a password.
- **Flags are clamped.** `arena.double_coins`, `arena.coin_multiplier` (whose value comes from the `coin-reward-test` experiment), and `arena.config` (remote configuration) all pass through `parseGameplayConfig`, so a bad remote value cannot break a round. Each run is stored with the flag values and A/B group it was played under.
- **Flags are read again when a round starts**, and every ten seconds while the base screen is showing. A flag changed in GrowthBook is in the very next round without reloading the game, and a GrowthBook that finishes starting after the game loaded is found the same way. A flag service that is slow or down delays the start of a round by one second at most.
- **Events never wait on the network.** `track` only adds to a queue; batches go out every two seconds, when a round ends, and when the page closes. If the collector cannot be reached, the batch is kept and retried with a growing pause, and the queue holds at most 2,000 events, dropping the oldest. The collector skips events it already has, so a batch sent twice is stored once.
- **The server keeps the coins, the prices, and what each player owns.** See the next section.

## Coins, rewards, and live events

With Nakama, `packages/nakama-runtime` is the authority on coins. The game shows the server's balance and never adds to it.

- **One way in.** Every change goes through `ledgerApply`: a row in the `coin_ledger` table with a transaction id, the player, the amount, a reason, and the balance afterwards, and the same change to the player's Nakama wallet. The transaction id is the idempotency key, so the same change sent twice is applied once.
- **Coins are only added by the server.** For an accepted run (`run:<run id>`), a reward, or an event prize. A purchase is a negative amount (`purchase:<player>:<purchase id>`), refused when the balance is too low.
- **The server sets the price and keeps the inventory.** `spend` names an item (`weapon:dart`, `permanent:vitality`). The server works out the price from its own catalog and from what the player owns (`player_items`), and refuses when the game expected a different price. Its catalog is a copy of the game's; `tests/reference/server-shop.test.ts` fails when they differ.
- **Three reward policies**, as data at the top of the module: a daily reward once per day of the sandbox clock, achievements granted once when a player's lifetime totals reach a threshold, and prizes by rank when a live event ends.
- **Handlers.** An accepted run is passed to a list of handlers (achievements, event scores). Each runs on its own: one that fails is logged and counted and the others still run. They run again when the same run is sent again, and each is safe to repeat, so a reward that failed arrives on a later try.
- **Live events** are rows in `live_events`: an id, a name, a start and an end, the runs a player needs before joining, and the prizes. Each has its own Nakama leaderboard, written only by the server. A joined player's best score while the event runs is their entry. When the clock passes the end, the next call pays each prize once and closes the event.
- **A scheduler ticks.** Nakama's JavaScript runtime has no timer. `workspace-api` calls `admin_tick` every 15 seconds (`TICK_SECONDS`), which closes ended events and reports rewards without waiting for a player.
- **The game** takes its balance and its inventory from the server at start, its balance after every run and purchase, sends a run again when the server did not confirm it (`apps/game/src/storage.ts` keeps up to twenty), and refuses a purchase the server did not take the coins for.
- **Rewards reach the analytics data from the server**, not from the game: the module posts a `reward_granted` event for each to the event collector, with a key that marks it as the server's. The ledger is the outbox, so rewards granted while the collector was down are sent later.

### The sandbox clock

The game server has its own idea of "now": the real time plus an offset kept in its database. The daily reward and the live events use it; nothing else does. `make clock ADVANCE=1d` moves it forward, which is how a week-long event or tomorrow's reward is tried without waiting. It only moves forward, because time that has passed has paid out rewards and closed events. The game counts events down by the server's time, never its own.

### Who may call what

RPCs whose names start with `admin_` (the clock, new events, faults, grants, the tick, reset, state) answer only to a caller with no player session: the Nakama Console's API Explorer, or a call from inside the sandbox with the runtime HTTP key, which is what `make clock`, `make event`, `make fault`, `make reset`, and `make state` do. A player's game always has a session and is refused.

### A known state

`make reset` puts the game server back to a new sandbox's state in about a second and removes the played events from the analytics database; the simulated players and GrowthBook stay. `make seed` adds a fixed cast of players through the public API, one after another, with every id worked out from the seed. `make state` prints the game server's state with no times and no random ids. Reset, seed, state prints the same text every time.

## Operations

See [operations.md](operations.md) for the metrics, logs, dashboard, alerts, faults, and load.

## Gameplay events

```text
game (browser) --POST /events-api/events--> event-collector --> PostgreSQL, database `analytics`
simulator (one-off job) ---------------------------------------^        ^
Grafana, `make sql` -------------- read-only role ----------------------'
```

- **One event shape.** `AnalyticsEvent` in `packages/contracts` is what the game sends, what the simulator generates, and what is stored. `parseAnalyticsEvent` in the same file is the only validator; the collector runs it on every event, and the simulator runs it on every event it writes.
- **The collector trusts nothing.** `apps/event-collector` accepts batches of at most 200 events and 256 KiB. Each event is judged on its own: an unknown type, a malformed field, a time more than five minutes ahead or a day behind, or more than 3,000 events a minute from one player is refused with its position and reason, and the rest of the batch is stored. Whatever a browser claims, its events are stored with `source = 'game'`.
- **Its own database.** At start the collector creates the `analytics` database beside the game backend's, with two roles: one that writes (the collector and the simulator), one that can only read (Grafana and `make sql`, with a 30-second limit per query). The backend's database is closed to both.
- **Simulated players.** `apps/simulator` plays every round with the rules in `packages/game-core` and a scripted player, so simulated rounds have the same events and the same economy as played ones. The baseline (1,000 players, 30 days, seed 42) is stored ready-made in `infrastructure/datasets/baseline/` and loaded when the stack starts; generating it takes minutes, loading it takes seconds. `make simulate` generates and loads another.
- **Checked end to end.** Each dataset has a manifest of its headline numbers, worked out from its events in TypeScript. `make verify-dataset` works the same numbers out with SQL on the loaded table and compares all of them.

See [analytics-data.md](analytics-data.md) for the tables, views, and the simulation model.

## The experiment in GrowthBook

In the `experiments` and `full` profiles, `infrastructure/growthbook/setup.mjs` runs once at start, after the simulated players are loaded, and leaves GrowthBook with:

- **A data source**, "Arena Quest analytics": the analytics database, read with the role that cannot change anything. GrowthBook finds who is in which A/B group from the `experiment_exposures` view.
- **Three fact tables** (rounds, purchases, player retention) and **six metrics** over the views in [analytics-data.md](analytics-data.md).
- **The `coin-reward-test` experiment**, running since the day its first player was put in it, with day-7 retention as its goal.
- **The flags.** `arena.coin_multiplier` has one rule, which is the experiment: GrowthBook's SDK in the game puts each player in a group and the game reports that as an `experiment_exposed` event. So a round played in the sandbox shows up in the experiment's results the next time they are updated.
- **A first set of results**, worked out from the simulated players. They equal the numbers in the dataset's manifest, and a browser test checks that.

Everything is created through the API GrowthBook's own screens use, so each piece can be opened, changed, and deleted in those screens.

## Apps and packages

| Path                                                       | Role                                                                                                                   |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `apps/workspace`                                           | The page at `/`: the game beside one admin tool                                                                        |
| `apps/game`                                                | Excalibur UI at `/game/`: title, arena, HTML HUD, pause, upgrades, results, localStorage                               |
| `apps/workspace-api`                                       | Which services are up (`/capabilities`), automatic sign-in, and the `make clock/event/fault` commands                  |
| `apps/front-door`                                          | The front door as a Node program, for a workspace without NGINX: the same routing as `infrastructure/nginx/nginx.conf` |
| `infrastructure/workspace`                                 | The start program and controls that the workspace archive carries; `scripts/pack-workspace.js` packs it                |
| `packages/game-core`                                       | Seeded RNG, clamped config, catalogs, scoring, sim-or-engine physics owner. No Excalibur import                        |
| `packages/contracts`                                       | The vendor-neutral ports the game uses, and disabled implementations                                                   |
| `packages/adapters-nakama`, `packages/adapters-growthbook` | The only code that knows those vendors                                                                                 |
| `packages/adapters-collector`                              | Sends gameplay events to the event collector                                                                           |
| `apps/event-collector`                                     | Receives events, checks them, stores them in PostgreSQL. Counts what it does; has fault switches                       |
| `apps/simulator`                                           | Simulated players: a dataset made with the real game rules, and live load (`make load`)                                |
| `packages/nakama-runtime`                                  | Nakama's server module, one file per concern: runs, coins, rewards, events, shop, admin                                |
| `packages/test-utils`                                      | Contract tests every adapter must pass                                                                                 |

Vendor SDKs stay out of `packages/contracts` and `packages/game-core`. Excalibur belongs in `apps/game`.

At runtime the Excalibur scene is the physics world: Active player/enemies, Fixed tilemap walls, Passive cleave/gems/darts. After each physics step it copies positions back into `World` for HUD and events. Course 1 default attack is a facing-cone melee hurtbox. Waves, enemy archetypes, weapons, and upgrades are catalogs in `game-core`; see `docs/technology-decisions.md`. The viewport is 960×540; the tilemap world is 1920×1152 with a follow camera.

Original sprites live in `apps/game/public/sprites/arena-quest.png` (384×240, 48 px frames). `apps/game` loads that file with Excalibur `ImageSource` before `engine.start`. A designer can replace the PNG in place; grid notes are in that folder.

`?test=1` selects a 30-second round for Playwright. `?seed=` and `?duration=` override config after clamping.

## Versions

The repository holds the game at four points in its construction. `GAME_VERSION` chooses which one the stack serves at `/`:

| `GAME_VERSION`    | Source               | What is served at `/`                                                    |
| ----------------- | -------------------- | ------------------------------------------------------------------------ |
| `blank`           | `snapshots/blank`    | An empty Vite and Excalibur project. Nothing runs yet                    |
| `player`          | `snapshots/player`   | An animated player moving around the arena with the keyboard             |
| `playable`        | `snapshots/playable` | The first playable round: enemies, an attack, coins, a HUD, win and loss |
| `final` (default) | `apps/`, `packages/` | The workspace page, with the final game at `/game/`                      |

The ingress image contains a build of all four under `/usr/share/nginx/versions/`. When the container starts, `infrastructure/nginx/select-version.sh` points NGINX's root at the chosen one and writes its name to `/versionz`; an unknown value stops the container with a message listing the valid ones. Switching versions restarts one container and rebuilds nothing.

The three earlier versions are plain Excalibur and share no code with `apps/game` or `packages/game-core`: each is a standalone Vite project with its own dependencies, tests, and copy of the sprite sheet, so its folder can be handed out on its own. They are pnpm workspace packages, so the repository's lint, type check, and unit tests cover them.

`tests/reference/` holds behaviour checks of the final game and of the versions' self-containment. `tests/e2e/` holds browser tests; Playwright runs the common ones plus those for the `GAME_VERSION` it is given.

## Boot

`make up PROFILE=game` generates `.secrets/sandbox.env` if missing, starts Compose, waits until `/`, `/game/`, `/healthz`, and `/workspace-api/health` respond, then prints `http://localhost:3000`.
