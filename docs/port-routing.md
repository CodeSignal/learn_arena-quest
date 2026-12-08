# Port routing

Only the front door publishes `0.0.0.0:3000`. Every other process is internal. Every profile serves everything through it. The front door is the NGINX ingress, or, where our programs run in one workspace, `apps/front-door`: the same rules as a Node program (`src/routes.ts`). A change to the routing goes in both, and the same browser tests run against both. The table below started as spike results; `infrastructure/nginx/nginx.conf` is what runs, and `docs/architecture.md` explains how the workspace page shares the root between the admin tools.

## Shared ingress rules

- Listen on 3000.
- `/healthz` returns `200` and `ok`.
- Forward `Host`, `X-Forwarded-Proto`, and `X-Forwarded-For`.
- WebSocket locations set `Upgrade` and `Connection` from `$http_upgrade`.
- Every request gets an id (`X-Request-Id`), passed on to the service that handles it and written in both their logs.
- Logs hold a request's path without its query string. A query string can carry a key.
- `/api/init` and `/growthbook/api/init` are GrowthBook's answer to its pages about where it is. The address in it is replaced with the one the browser is using.
- `X-Server-Key` is removed from requests to the event collector: only the game server, from inside the sandbox, may present it.

Not routed, on purpose: Prometheus (`:9090`), Loki (`:3100`), Nakama's metrics (`:9100`), the event collector's metrics, fault switches, and reset (`:9101`), and the workspace page's switch (`:9102`). The full list of ports is in [single-host.md](single-host.md). They are reachable only from inside the sandbox's network. Grafana is the way to their data.

## Tested routes

| External path                              | Target                                                | Result                                                                        |
| ------------------------------------------ | ----------------------------------------------------- | ----------------------------------------------------------------------------- |
| `/healthz`                                 | NGINX                                                 | Works                                                                         |
| `/`                                        | Static files of the version chosen by `GAME_VERSION`  | Workspace page for `final`; the game itself for `blank`, `player`, `playable` |
| `/versionz`                                | NGINX                                                 | Name of the version being served                                              |
| `/game/`                                   | Game static files in ingress (`base: '/game/'`)       | The final game. Only present when `GAME_VERSION=final`                        |
| `/workspace-api/`                          | `workspace-api:8080` (prefix kept)                    | `/health`, `/version`, `/capabilities`, and `POST /sign-in/nakama`            |
| `/api/nakama/`                             | Nakama HTTP `:7350` (prefix stripped)                 | Device auth and JS RPC                                                        |
| `/api/nakama/ws`                           | Nakama `:7350/ws`                                     | `101` upgrade                                                                 |
| `/nakama-console/`                         | Nakama Console `:7351` (prefix stripped)              | HTML only. Not enough.                                                        |
| `/static/`, `/favicon.ico`, `/v2/console/` | Nakama Console `:7351`                                | Required for Console assets and login API                                     |
| leftover `/`                               | Nakama Console `:7351`                                | Required so `/#/login` and `/#/players` work                                  |
| `/growthbook/`                             | GrowthBook app `:3200/` (prefix stripped)             | HTML. Assets are not under this prefix.                                       |
| `/_next/`, `/api/`, `/logo/`               | GrowthBook app `:3200`                                | Required. `/api/init` is on the app, not the API port.                        |
| `/growthbook-api/`                         | GrowthBook API `:3210/`                               | Features, auth, SDK connections. Its sign-in cookie's path is rewritten       |
| `/growthbook-api/auth/refresh`             | `workspace-api:8080/workspace-api/sign-in/growthbook` | Passed on to GrowthBook; signs the administrator in when there is no session  |
| `/tool-hooks/`                             | Static files in ingress                               | The style sheet and script added to the Nakama Console's page                 |
| leftover `/`                               | GrowthBook app `:3200`                                | Required so `/getstarted` and `/features` refresh                             |
| `/grafana/`                                | Grafana `:3001` (prefix **kept**)                     | Login, session, dashboard deep link                                           |
| `/events-api/`                             | `event-collector:8090` (prefix stripped)              | `POST /events`, `GET /summary`, `GET /health`. Bodies over 256 KiB get `413`  |

## Decisions

### Nakama API: subpath works

Keep `/api/nakama/` in every Nakama profile. Workspace keeps `/`.

### Nakama Console: application-aware proxy

There is no Console base-path setting. A prefix-only `/nakama-console/` loads a blank-or-redirecting shell because assets and the Vue router live at `/`.

A Nakama profile should proxy `/nakama-console/`, `/static/`, `/favicon.ico`, and `/v2/console/` to Console. Hash routes (`/#/players`) deep-link after that, but the app sets pathname to `/`. Exact `/` must remain workspace. If Console and workspace cannot share the leftover root, use a purpose-built UI on the Nakama API.

### GrowthBook: application-aware proxy

No runtime `basePath`.

When a GrowthBook profile is on, proxy:

- `/growthbook/` and `/growthbook-api/`
- `/_next/`, `/api/` (app init), `/logo/`
- leftover non-reserved paths to the app

Keep more specific API prefixes (`/api/nakama/`, `/api/telemetry/`, `/api/game/`, `/workspace-api/`) ahead of `/api/`. Keep exact `/` for workspace.

Set `APP_ORIGIN` and `API_HOST` from the real browser origin at boot. `localhost` and `127.0.0.1` are different origins to the UI.

### Grafana: native subpath works

`root_url` plus `serve_from_sub_path` works. Do not strip `/grafana/` when proxying. Disable plugin preinstall and update checks so the process does not call grafana.com at startup.

## Reserved vs leftover `/`

Several vendor SPAs navigate to root-level paths after load. The working pattern is:

1. Exact `/` and `/healthz` stay platform-owned.
2. Named prefixes stay named (`/game/`, `/grafana/`, `/api/nakama/`).
3. Leftover `/` is assigned to at most one vendor UI in a given profile.

Do not run Nakama Console leftover-`/` and GrowthBook leftover-`/` in the same profile without a later collision test. A profile that runs both will need an explicit path table.

## Reproduction

- Nakama: `spikes/nakama/up.sh postgres` then `spikes/nakama/probe.sh`
- GrowthBook: `spikes/growthbook/up.sh strip` then `spikes/growthbook/probe.sh`
- Grafana: `spikes/grafana/up.sh` then `spikes/grafana/probe.sh`
