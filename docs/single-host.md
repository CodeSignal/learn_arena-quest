# Running on one host

Docker Compose gives every service its own name and network address. Some places do not: containers that share one host, as in a single Kubernetes pod or a hosted sandbox, reach each other at `127.0.0.1`, each with its own filesystem, often started together and only from published images. This page is what the sandbox needs to run that way.

There are two arrangements, and both are proven locally by making Docker Compose behave like such a host: one network for every container, no start order, and only port 3000 open.

| Arrangement                             | Try it with                    | What runs where                                                                                                                                        |
| --------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| One workspace, with the tools beside it | `make up TOPOLOGY=workspace`   | Every program of ours runs in one workspace, from one archive. PostgreSQL, Grafana, GrowthBook and the other tools are containers given settings only. |
| Every service in a container of its own | `make up TOPOLOGY=single-host` | The same thirteen containers as in Docker Compose, all on one host.                                                                                    |

Use the first where a sandbox is a workspace that can run programs but cannot build or start images of its own, and where the containers beside it can be given environment variables but no start command and no files.

## The rules both follow

- **One port each.** No two services listen on the same port, so they can share a host.
- **Found by environment.** A service looks for another at `<NAME>_HOST`, or at `SINGLE_HOST` when that is set, or at its Docker Compose name. On one host, `SINGLE_HOST=127.0.0.1` is all it takes.
- **Nothing shared but the network.** No volumes. Logs travel over UDP; the game's flag key is asked for over HTTP.
- **Any start order.** Each service waits for what it needs. The game server retries the database, the dataset loader waits for the collector's tables, and the GrowthBook and Grafana setups wait for their tools.
- **Settings only.** No container needs a start command or a file put into it. Whatever a tool needs beyond its environment is given to it over its own API after it starts.
- **Vendors' images where they will do.** PostgreSQL, Grafana, MongoDB, and GrowthBook are their makers' own. The images built from this repository are not published anywhere; see [releases.md](releases.md) for keeping them in a registry of your own.

## Ports

| Port                   | Service                                                            | Reached by                                      |
| ---------------------- | ------------------------------------------------------------------ | ----------------------------------------------- |
| 3000                   | The front door: the only public port                               | Browsers                                        |
| 5173                   | A game development server, when `GAME_UPSTREAM` names one          | The front door                                  |
| 8080                   | `workspace-api`                                                    | The front door                                  |
| 8090                   | `event-collector`: events                                          | The front door, the game server                 |
| 9101                   | `event-collector`: metrics, fault switches, reset                  | Prometheus, `workspace-api`                     |
| 9102                   | `workspace-api`: the workspace page's switch                       | `workspace-api`'s own controls                  |
| 7350, 7351             | Nakama: API and console                                            | The front door, `workspace-api`                 |
| 7348, 7349             | Nakama: its own internal listeners                                 | Nothing of ours                                 |
| 9100                   | Nakama: metrics                                                    | Prometheus                                      |
| 5432                   | `postgres`                                                         | The game server, collector, Grafana, GrowthBook |
| 3001                   | `grafana`                                                          | The front door, the Grafana setup               |
| 3200, 3210             | `growthbook`: screens and API                                      | The front door, `workspace-api`                 |
| 27017                  | `mongo`                                                            | GrowthBook                                      |
| 9090                   | `prometheus`                                                       | Grafana                                         |
| 3100                   | `loki`                                                             | Grafana, the log shipper                        |
| 5140, 5141, 5142 (UDP) | `log-shipper`: from the front door, the game server, the collector | Those three                                     |

## One workspace, with the tools beside it

A release carries `arena-quest-workspace.tar.gz` (see [releases.md](releases.md)). It holds every program of ours, already built: a few plain JavaScript files per program, the built game in all four versions, the game server's module, and the simulated players. It has no `node_modules`. The workspace needs Node 22 or newer, and `bash` and `tar` for the game server.

```bash
wget https://github.com/<owner>/<repository>/releases/download/<tag>/arena-quest-workspace.tar.gz
tar -xzf arena-quest-workspace.tar.gz
cd arena-quest
PROFILE=analytics node start.mjs
```

`start.mjs` stays in the foreground, prints every program's output with its name in front, and starts a program again if it stops. `PROFILE` decides what it runs:

| Profile       | Programs in the workspace                                   | One-off jobs                             | Containers beside it                                       |
| ------------- | ----------------------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------- |
| `game`        | front door, `workspace-api`                                 |                                          | none                                                       |
| `backend`     | + the game server                                           |                                          | `postgres`                                                 |
| `analytics`   | front door, `workspace-api`, `event-collector`              | dataset, Grafana setup                   | `postgres`, `grafana`                                      |
| `experiments` | front door, `workspace-api`, `event-collector`, game server | dataset, GrowthBook setup                | `postgres`, `mongo`, `growthbook`                          |
| `operations`  | front door, `workspace-api`, `event-collector`, game server | dataset, Grafana setup                   | `postgres`, `grafana`, `prometheus`, `loki`, `log-shipper` |
| `full`        | all four                                                    | dataset, Grafana setup, GrowthBook setup | all seven                                                  |

- **The front door** is `apps/front-door`: the same routing as the NGINX ingress, as a Node program with no dependencies.
- **The game server** is Nakama's own release, downloaded once on first start (23 MiB, from Nakama's GitHub releases) and started with the module from the archive. Set `GAME_SERVER=elsewhere` to leave it out, when a Nakama container runs beside the workspace or the game server is run from its source.
- **The one-off jobs** each wait for what they need, run once, and are tried again if they fail.

The containers beside the workspace, and everything each is given:

| Image                                      | Settings                                                                                                                                                   |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `postgres:16.15-alpine`                    | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`                                                                                                        |
| `grafana/grafana:13.3.0`                   | `GF_SERVER_HTTP_PORT=3001`, `GF_SERVER_ROOT_URL`, `GF_SECURITY_ADMIN_USER`, `GF_SECURITY_ADMIN_PASSWORD`, and the other `GF_...` lines in the Compose file |
| `mongo:7.0.19`                             | `MONGO_INITDB_ROOT_USERNAME`, `MONGO_INITDB_ROOT_PASSWORD`                                                                                                 |
| `growthbook/growthbook:5.2.0`              | `PORT=3200`, `BACKEND_PORT=3210`, `APP_ORIGIN`, `API_HOST`, `MONGODB_URI`, `JWT_SECRET`, `ENCRYPTION_KEY`, `NODE_ENV=production`, `DISABLE_TELEMETRY=true` |
| `prometheus` (built from this repository)  | `SINGLE_HOST=127.0.0.1`                                                                                                                                    |
| `loki` (built from this repository)        | none                                                                                                                                                       |
| `log-shipper` (built from this repository) | `LOKI_HOST=127.0.0.1`                                                                                                                                      |

The first four are the vendors' own images. Prometheus, Loki, and the log shipper each read a configuration file and have no setting that could replace it, so those three are built from this repository with the file inside. They are not published: a place that can only run public images has to be given them from a registry of its own, or do without the `operations` and `full` profiles. The other four profiles need no image of ours.

The workspace itself is given the sandbox's settings: every name `scripts/bootstrap.sh` writes into `.secrets/sandbox.env`, with the same values the containers were given, plus `PROFILE` and whichever of `GAME_VERSION`, `GAME_UPSTREAM`, `AUTO_SIGN_IN`, `SHOW_GAME`, and `FRAME_ANCESTORS` apply. They can be in the environment, or in a file of `KEY=value` lines named by `ENV_FILE`. `infrastructure/compose/workspace.yml` is the reference for every value.

The controls that `make` offers come with the archive as `./sandbox.sh`: `clock`, `event`, `fault`, `reset`, `seed`, `state`, and `load`, with the same meaning.

## Every service in a container of its own

The first ten are built from this repository (`make images`; see [releases.md](releases.md)). The other four are the vendors' own.

| Image                         | What it is                                                        | Needs                               |
| ----------------------------- | ----------------------------------------------------------------- | ----------------------------------- |
| `ingress`                     | NGINX with all four versions of the game                          | `workspace-api`                     |
| `workspace-api`               | Service discovery, automatic sign-in, the scheduler, the controls | nothing                             |
| `nakama`                      | Nakama 3.42.0 with the server module built in                     | `postgres`                          |
| `event-collector`             | Stores gameplay events; creates the analytics database            | `postgres`                          |
| `simulator`                   | Loads the simulated players, then exits                           | `event-collector` to have started   |
| `grafana-setup`               | Sets Grafana up, then exits                                       | `grafana`                           |
| `growthbook-setup`            | Sets GrowthBook up, then exits                                    | `growthbook`, the simulated players |
| `prometheus`                  | Prometheus 3.16.0 with its scrape configuration                   | nothing                             |
| `loki`                        | Loki 3.7.11 with its configuration                                | nothing                             |
| `log-shipper`                 | Fluent Bit 5.2.1: log lines in, Loki out                          | `loki`                              |
| `postgres:16.15-alpine`       | PostgreSQL, as published                                          | nothing                             |
| `grafana/grafana:13.3.0`      | Grafana, as published                                             | nothing                             |
| `mongo:7.0.19`                | MongoDB, as published                                             | nothing                             |
| `growthbook/growthbook:5.2.0` | GrowthBook, as published                                          | `mongo`                             |

Every container on one host gets `SINGLE_HOST=127.0.0.1`. `log-shipper` has no shell to work that out with and takes `LOKI_HOST=127.0.0.1` instead. Beyond that, and beyond the vendors' images listed above:

| Image              | Settings                                                                                                                                                                                                                                                                                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ingress`          | `GAME_VERSION`, `NAKAMA_SERVER_KEY`, `GRAFANA_ADMIN_USER`, `AUTO_SIGN_IN`, `OBSERVABILITY`, `FRAME_ANCESTORS`, and `GAME_UPSTREAM` when the game is being edited                                                                                                                                           |
| `workspace-api`    | `AUTO_SIGN_IN`, `SHOW_GAME`, `GROWTHBOOK_ADMIN_EMAIL`, `GROWTHBOOK_ADMIN_PASSWORD`, `NAKAMA_CONSOLE_USERNAME`, `NAKAMA_CONSOLE_PASSWORD`, `NAKAMA_RUNTIME_HTTP_KEY`, `TICK_SECONDS`                                                                                                                        |
| `nakama`           | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `NAKAMA_CONSOLE_USERNAME`, `NAKAMA_CONSOLE_PASSWORD`, `NAKAMA_CONSOLE_SIGNING_KEY`, `NAKAMA_SERVER_KEY`, `NAKAMA_SESSION_ENCRYPTION_KEY`, `NAKAMA_SESSION_REFRESH_ENCRYPTION_KEY`, `NAKAMA_RUNTIME_HTTP_KEY`, `COLLECTOR_SERVER_KEY`, `OBSERVABILITY` |
| `event-collector`  | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `ANALYTICS_DB`, `ANALYTICS_WRITER_USER`, `ANALYTICS_WRITER_PASSWORD`, `ANALYTICS_READER_USER`, `ANALYTICS_READER_PASSWORD`, `COLLECTOR_SERVER_KEY`, `OBSERVABILITY`                                                                                   |
| `simulator`        | `ANALYTICS_DB`, `ANALYTICS_WRITER_USER`, `ANALYTICS_WRITER_PASSWORD`, `KEEP_RUNNING`                                                                                                                                                                                                                       |
| `grafana-setup`    | `GRAFANA_ADMIN_USER`, `GRAFANA_ADMIN_PASSWORD`, `ANALYTICS_DB`, `ANALYTICS_READER_USER`, `ANALYTICS_READER_PASSWORD`, `OBSERVABILITY`, `KEEP_RUNNING`                                                                                                                                                      |
| `growthbook-setup` | `GROWTHBOOK_ADMIN_EMAIL`, `GROWTHBOOK_ADMIN_PASSWORD`, `ANALYTICS_DB`, `ANALYTICS_READER_USER`, `ANALYTICS_READER_PASSWORD`, `KEEP_RUNNING`                                                                                                                                                                |

`infrastructure/compose/compose.yml` is the reference for every value.

## Settings that need care

- **`OBSERVABILITY=true`** on the front door, the game server, the collector, and the Grafana setup, only where Prometheus, Loki, and the log shipper run. It switches on log shipping and gives Grafana the services dashboard and the alerts. `start.mjs` sets it by itself for the `operations` and `full` profiles.
- **`KEEP_RUNNING=true`** on the one-off jobs' containers where a container that exits is started again. They then stay up, idle, once done. Jobs run by `start.mjs` do not need it.
- **The address people open** does not have to be known beforehand. GrowthBook is started with one (`APP_ORIGIN`, `API_HOST`), and tells its pages to use it; the front door replaces it, in that one answer, with the address the browser is really using. So any value will do, as long as the front door is given the same one in `PUBLIC_ORIGIN` where NGINX is the front door. Grafana's `GF_SERVER_ROOT_URL` needs only its `/grafana/` part to be right.
- **A sandbox shown inside another site's frame** needs that site in `FRAME_ANCESTORS`, for example `FRAME_ANCESTORS="'self' https://example.com"`. Without it the browser refuses to show the Nakama Console and GrowthBook. `FRAME_ANCESTORS="*"` allows any site, which is reasonable only where the sandbox's address cannot be guessed.

The values `make up` generates into `.secrets/sandbox.env` are passwords and keys for one sandbox. Where settings are fixed in a configuration instead, they are the same for every sandbox made from it: treat that configuration as a secret, and do not reuse its values anywhere that matters.

## Working on the game or the game server

To show what is being edited instead of what was built, where a folder with this repository's files and Node sits beside the containers:

- **The game.** Run its development server in the workspace (`pnpm --filter @arena-quest/game dev --host 127.0.0.1 --port 5173`) and give the front door `GAME_UPSTREAM=http://127.0.0.1:5173`. `/game/` then shows the development server, with reload on save.
- **The game server.** Run `./scripts/run-game-server.sh` in the workspace, with `GAME_SERVER=elsewhere` given to `start.mjs` (or the `nakama` image left out) so that only one runs. It downloads Nakama's own release once, builds the server module from `packages/nakama-runtime` (a quarter of a second), and starts Nakama with the same start script and settings as the image. After a change to the module, stop it and run it again.

## A known state, every time

```bash
make reset    # no players, no runs, no coins, no played events, no faults: about a second
make seed     # a fixed cast of players: the same every time after a reset
make state    # the game server's state as JSON, with no times and no random ids
```

`make reset` then `make seed` then `make state` prints the same text on any sandbox. That is the basis for checking a change by its outcome: reset, seed, do the thing, print the state. In a workspace the same three are `./sandbox.sh reset`, `seed`, and `state`.

## Waiting until it is ready

Port 3000 answers within seconds, before the one-off jobs have finished. `./scripts/wait-ready.sh <profile> [address]` waits until everything the profile includes is set up: the services found, the simulated players loaded, GrowthBook given its experiment, Grafana given its dashboards and alerts. `make up` runs it before it returns.

## What was measured

On 2026-12-04, Docker on an Apple-silicon Mac, images already built, each profile started on its own from nothing.

One workspace, with the tools beside it. The workspace was `node:22.13.1-bookworm` with only the archive unpacked in it:

| Profile       | Fully set up after | Browser tests | Workspace memory | Whole sandbox |
| ------------- | -----------------: | ------------: | ---------------: | ------------: |
| `game`        |          5 seconds |      8 passed |           64 MiB |        64 MiB |
| `backend`     |         17 seconds |     21 passed |          150 MiB |       190 MiB |
| `analytics`   |         27 seconds |     18 passed |           68 MiB |       750 MiB |
| `experiments` |         31 seconds |     26 passed |          170 MiB |       2.2 GiB |
| `operations`  |         15 seconds |     39 passed |          196 MiB |       1.0 GiB |
| `full`        |         33 seconds |     50 passed |          241 MiB |       2.4 GiB |

- "Fully set up" is when `wait-ready.sh` returns: every service found, the simulated players loaded, Grafana and GrowthBook given their content. The times include downloading Nakama where the profile has a game server.
- Memory was sampled after the browser tests. The workspace's share is every program of ours together, the game server included.
- The other three versions of the game (`GAME_VERSION=blank`, `player`, `playable`) pass their 6 browser tests each behind the Node front door.
- The loaded data matches the dataset's manifest in every profile that has it (154 values).

Every service in a container of its own (`TOPOLOGY=single-host`):

- The `full` profile, started unordered, is fully set up after 23 seconds.
- All 50 of the `full` profile's browser tests pass that way, and the loaded data matches the manifest.

Not measured: any hosted single-host environment, how long a first pull of the images takes there, and which version of Node such a workspace has.
