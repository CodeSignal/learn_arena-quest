# Running on one host

Docker Compose gives every service its own name and network address. Some places do not: containers that share one host, as in a single Kubernetes pod or a hosted sandbox, reach each other at `127.0.0.1`, each with its own filesystem, often started together and only from published images. This page is what the services need to run that way.

`make up TOPOLOGY=single-host` makes Docker Compose behave the same way, to prove it locally: one network for every container, no start order, and only port 3000 open.

## The rules it follows

- **One port each.** No two services listen on the same port, so they can share a host.
- **Found by environment.** A service looks for another at `<NAME>_HOST`, or at `SINGLE_HOST` when that is set, or at its Docker Compose name. On one host, `SINGLE_HOST=127.0.0.1` on every container is all it takes.
- **Nothing shared but the network.** No volumes. Logs travel over UDP; the game's flag key is asked for over HTTP.
- **Any start order.** Each service waits for what it needs. The game server retries the database, the dataset loader waits for the collector's tables, and the GrowthBook setup waits for GrowthBook and for the data.
- **Public images.** Every image is either a vendor's own or published from this repository by a release.

## Ports

| Port                   | Service                                                         | Reached by                                      |
| ---------------------- | --------------------------------------------------------------- | ----------------------------------------------- |
| 3000                   | `ingress`: the only public port                                 | Browsers                                        |
| 5173                   | A game development server, when `GAME_UPSTREAM` names one       | `ingress`                                       |
| 8080                   | `workspace-api`                                                 | `ingress`                                       |
| 8090                   | `event-collector`: events                                       | `ingress`, the game server                      |
| 9101                   | `event-collector`: metrics, fault switches, reset               | Prometheus, `workspace-api`                     |
| 7350, 7351             | `nakama`: API and console                                       | `ingress`, `workspace-api`                      |
| 9100                   | `nakama`: metrics                                               | Prometheus                                      |
| 5432                   | `postgres`                                                      | The game server, collector, Grafana, GrowthBook |
| 3001                   | `grafana`                                                       | `ingress`                                       |
| 3200, 3210             | `growthbook`: screens and API                                   | `ingress`, `workspace-api`                      |
| 27017                  | `mongo`                                                         | GrowthBook                                      |
| 9090                   | `prometheus`                                                    | Grafana                                         |
| 3100                   | `loki`                                                          | Grafana, the log shipper                        |
| 5140, 5141, 5142 (UDP) | `log-shipper`: from the ingress, the game server, the collector | Those three                                     |

## Images

A release publishes these to `ghcr.io/<owner>/<repository>/<name>:<tag>` (see [releases.md](releases.md)). The other three are the vendors' own.

| Image                         | What it is                                                        | Needs                               |
| ----------------------------- | ----------------------------------------------------------------- | ----------------------------------- |
| `ingress`                     | NGINX with all four versions of the game                          | `workspace-api`                     |
| `workspace-api`               | Service discovery, automatic sign-in, the scheduler, the controls | nothing                             |
| `nakama`                      | Nakama 3.42.0 with the server module built in                     | `postgres`                          |
| `event-collector`             | Stores gameplay events; creates the analytics database            | `postgres`                          |
| `simulator`                   | Loads the simulated players, then exits                           | `event-collector` to have started   |
| `grafana`                     | Grafana 13.3.0 with data sources, dashboards, and alerts          | `postgres`                          |
| `growthbook-setup`            | Sets GrowthBook up, then exits                                    | `growthbook`, the simulated players |
| `prometheus`                  | Prometheus 3.16.0 with its scrape configuration                   | nothing                             |
| `loki`                        | Loki 3.7.11 with its configuration                                | nothing                             |
| `log-shipper`                 | Fluent Bit 5.2.1: log lines in, Loki out                          | `loki`                              |
| `postgres:16.15-alpine`       | PostgreSQL, as published                                          | nothing                             |
| `mongo:7.0.19`                | MongoDB, as published                                             | nothing                             |
| `growthbook/growthbook:5.2.0` | GrowthBook, as published                                          | `mongo`                             |

## Settings

Every container on one host gets `SINGLE_HOST=127.0.0.1`. `log-shipper` has no shell to work that out with and takes `LOKI_HOST=127.0.0.1` instead. Beyond that:

| Image              | Settings                                                                                                                                                                                                                                                                                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ingress`          | `GAME_VERSION`, `NAKAMA_SERVER_KEY`, `GRAFANA_ADMIN_USER`, `AUTO_SIGN_IN`, `OBSERVABILITY`, `FRAME_ANCESTORS`, and `GAME_UPSTREAM` when the game is being edited                                                                                                                                           |
| `workspace-api`    | `AUTO_SIGN_IN`, `GROWTHBOOK_ADMIN_EMAIL`, `GROWTHBOOK_ADMIN_PASSWORD`, `NAKAMA_CONSOLE_USERNAME`, `NAKAMA_CONSOLE_PASSWORD`, `NAKAMA_RUNTIME_HTTP_KEY`, `TICK_SECONDS`                                                                                                                                     |
| `nakama`           | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `NAKAMA_CONSOLE_USERNAME`, `NAKAMA_CONSOLE_PASSWORD`, `NAKAMA_CONSOLE_SIGNING_KEY`, `NAKAMA_SERVER_KEY`, `NAKAMA_SESSION_ENCRYPTION_KEY`, `NAKAMA_SESSION_REFRESH_ENCRYPTION_KEY`, `NAKAMA_RUNTIME_HTTP_KEY`, `COLLECTOR_SERVER_KEY`, `OBSERVABILITY` |
| `event-collector`  | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `ANALYTICS_DB`, `ANALYTICS_WRITER_USER`, `ANALYTICS_WRITER_PASSWORD`, `ANALYTICS_READER_USER`, `ANALYTICS_READER_PASSWORD`, `COLLECTOR_SERVER_KEY`, `OBSERVABILITY`                                                                                   |
| `simulator`        | `ANALYTICS_DB`, `ANALYTICS_WRITER_USER`, `ANALYTICS_WRITER_PASSWORD`, `KEEP_RUNNING`                                                                                                                                                                                                                       |
| `grafana`          | `ANALYTICS_DB`, `ANALYTICS_READER_USER`, `ANALYTICS_READER_PASSWORD`, `OBSERVABILITY`, and the `GF_...` settings in the Compose file                                                                                                                                                                       |
| `growthbook-setup` | `GROWTHBOOK_ADMIN_EMAIL`, `GROWTHBOOK_ADMIN_PASSWORD`, `ANALYTICS_DB`, `ANALYTICS_READER_USER`, `ANALYTICS_READER_PASSWORD`, `KEEP_RUNNING`                                                                                                                                                                |
| `postgres`         | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`                                                                                                                                                                                                                                                        |
| `mongo`            | `MONGO_INITDB_ROOT_USERNAME`, `MONGO_INITDB_ROOT_PASSWORD`                                                                                                                                                                                                                                                 |
| `growthbook`       | `PORT=3200`, `BACKEND_PORT=3210`, `APP_ORIGIN`, `API_HOST`, `MONGODB_URI`, `JWT_SECRET`, `ENCRYPTION_KEY`, `NODE_ENV=production`, `DISABLE_TELEMETRY=true`                                                                                                                                                 |

`infrastructure/compose/compose.yml` is the reference for every value. Three need care:

- **`OBSERVABILITY=true`** on the ingress, the game server, the collector, and Grafana, only where Prometheus, Loki, and the log shipper run. It switches on log shipping and Grafana's services dashboard and alerts.
- **`KEEP_RUNNING=true`** on the two one-off jobs where a container that exits is started again. They then stay up, idle, once done.
- **The address people open** goes in `PUBLIC_ORIGIN`-derived settings: Grafana's `GF_SERVER_ROOT_URL` and GrowthBook's `APP_ORIGIN` and `API_HOST`.

The values `make up` generates into `.secrets/sandbox.env` are passwords and keys for one sandbox. Where settings are fixed in a configuration instead, they are the same for every sandbox made from it: treat that configuration as a secret, and do not reuse its values anywhere that matters.

## Working on the game or the game server

The images carry a built game and a built server module. To show what is being edited instead, where a folder with this repository's files and Node sits beside the containers:

- **The game.** Run its development server in the workspace (`pnpm --filter @arena-quest/game dev --host 127.0.0.1 --port 5173`) and give the ingress `GAME_UPSTREAM=http://127.0.0.1:5173`. `/game/` then shows the development server, with reload on save.
- **The game server.** Leave the `nakama` image out and run `./scripts/run-game-server.sh` in the workspace. It downloads Nakama's own release once, builds the server module from `packages/nakama-runtime` (a quarter of a second), and starts Nakama with the same start script and settings as the image. After a change to the module, stop it and run it again.

## A known state, every time

```bash
make reset    # no players, no runs, no coins, no played events, no faults: about a second
make seed     # a fixed cast of players: the same every time after a reset
make state    # the game server's state as JSON, with no times and no random ids
```

`make reset` then `make seed` then `make state` prints the same text on any sandbox. That is the basis for checking a change by its outcome: reset, seed, do the thing, print the state.

## What was measured

On 2026-12-04, Docker on an Apple-silicon Mac, images already built:

- The `full` profile on one host, started unordered: port 3000 answers after 8 seconds; the simulated players are loaded and GrowthBook's experiment has results after 29.
- All 50 of the `full` profile's browser tests pass that way.
- With only `postgres`, `ingress`, and `workspace-api` as containers, and the game's development server and the game server run from a workspace container, the `backend` profile's 21 browser tests pass. Installing the workspace's dependencies took 7.5 seconds.

Not measured: any hosted single-host environment, and how long a first pull of the images takes.
