# Agent guide

Guidance for coding agents working on Arena Quest LiveOps Academy.

## Read first

- [README.md](README.md) and [docs/architecture.md](docs/architecture.md) describe what is built. [docs/analytics-data.md](docs/analytics-data.md) describes the event data and the simulated players. [docs/operations.md](docs/operations.md) describes the metrics, logs, alerts, faults, and load. [docs/technology-decisions.md](docs/technology-decisions.md) records why, with pinned versions.
- Product and course planning is kept outside this repository. Don't add specs, roadmaps, or course outlines here; describe only what the code does.
- Build a small working vertical slice before adding breadth. `make up` must stay playable with zero optional services.

## Non-negotiables

- **One external port.** Only the front door (the NGINX ingress, or `apps/front-door` in a workspace) publishes `3000`. Every other container uses `expose` or internal networking. Never publish database, Nakama, GrowthBook, Prometheus, or Loki ports to the host.
- **The standalone game must always work.** `make up PROFILE=game` must stay playable with zero optional services. No change may make an optional backend required.
- **No vendor code outside adapters.** Nakama, GrowthBook, NATS, and observability SDKs are imported only in `packages/adapters-*` and wired in the composition root (`apps/game/src/bootstrap` and its server counterpart). `packages/contracts` and `packages/game-core` never import vendor SDKs. Gameplay code uses the `LiveOpsServices` ports only; no `if (growthbookEnabled)` checks scattered through the game.
- **Disabled is not mock.** Disabled adapters do nothing and report an explicit unavailable state. Mock adapters simulate behavior and must be visibly labeled. Currency mutations must never silently succeed in disabled mode.
- **Everything runs on one host too.** Each service listens on a port no other uses, finds the others through `<NAME>_HOST` or `SINGLE_HOST`, shares nothing with them but the network (no volumes), waits for what it needs instead of relying on start order, and is configured by its environment alone: no start command, no file put into a container. `make up PROFILE=full TOPOLOGY=single-host` and `make up PROFILE=full TOPOLOGY=workspace` must keep passing the browser tests. See `docs/single-host.md`.
- **Two front doors, one set of rules.** `infrastructure/nginx/nginx.conf` and `apps/front-door/src/routes.ts` route the same addresses the same way. A routing change goes in both, with the browser tests run against both.
- **Vendor tools run as published.** A tool that can be set up through its own API (Grafana, GrowthBook) uses its maker's image and a setup job that creates only what is missing. An image of ours around a vendor's tool is for a tool that reads its configuration from a file and has no other way.
- **Profiles start only what they need.** A profile must not start unrelated services. Verify with `scripts/verify-profile.sh` whenever you touch Compose files or profiles.
- **No secrets in the repo, browser bundles, or logs.** Secrets are generated per sandbox at `make up` into gitignored files. Never hard-code credentials, admin keys, or database URLs, and never send server or admin keys to the browser. Automatic sign-in to an admin tool gives the browser that tool's own session, never a password, and `AUTO_SIGN_IN=false` must keep turning it off.
- **No runtime internet dependency.** Nothing may call SaaS or vendor cloud APIs during normal sandbox operation.

## Versions and vendor behavior

- Pin exact versions or image digests. Don't invent version numbers; check upstream.
- Don't assume vendor behavior (subpath support, supported databases, community-edition features). When a decision depends on it, build the smallest proof of concept, then record the outcome, version, license, and limitations in `docs/technology-decisions.md`.
- Don't claim an integration works without a passing end-to-end test through port 3000.

## Versions

- The repo holds the game at four points: `snapshots/blank`, `snapshots/player`, `snapshots/playable`, and the final game in `apps/` and `packages/`. `GAME_VERSION` picks which one is served at `/`; nothing is served under per-version paths.
- The three earlier versions are code to read and build on: plain Excalibur, small files, engine-free logic in tested pure functions, and no mechanic beyond what that version needs.
- Keep each one self-contained. No imports from `apps/` or `packages/`, exact dependency versions, its own `tsconfig.json`, and its own copy of the sprite sheet (a test checks it matches the final game's).
- A change to the final game does not need mirroring into the earlier versions, and they must not grow to match it.
- The design system is a git submodule at `design-system/`. Never edit it or commit a copy of it; change the pointer through a reviewed bump.

## Code conventions

- TypeScript throughout, in a pnpm workspace.
- Gameplay must be deterministic: use the seeded RNG, and drive mechanics by elapsed time, not frame count.
- Clamp all gameplay config to the ranges in `packages/game-core/src/config.ts`, and validate every remote payload (flags, events, manifests) against a schema before use.
- All stored timestamps are UTC ISO 8601.
- Reward and score operations take idempotency keys; never trust client-submitted rewards.
- Sanitize user-entered text (aliases, event properties) to prevent stored XSS.
- No player or session IDs as Prometheus label values.
- In the server module, game rules that depend on the time use the sandbox clock (`readSettings(nk).now`), never `Date.now()`, and every change to a player's coins goes through `ledgerApply` with a transaction id. The module is plain script files joined in name order: no imports or exports.
- An RPC for whoever runs the sandbox is named `admin_...` and starts with `adminOnly(ctx)`. Metrics, fault switches, and anything else for the sandbox itself are served on a port the ingress has no route to.
- The baseline dataset in `infrastructure/datasets/baseline/` is generated from the game rules. A change to `packages/game-core` or `apps/simulator` that changes simulated rounds makes it stale, and a test fails saying so. Rebuild it as described in `docs/analytics-data.md` and commit the three files together.

## Releasing

- Every push to `main` is released within about a minute, untested, and anything that downloads the latest release gets it at once. Run lint, type check, the unit tests, and the browser tests for what you changed before pushing to `main`. CI runs only the quick checks, and only beside the release.

## Definition of done

Every change that completes a piece of work should have:

- Tests: unit tests for logic, the shared contract tests for any adapter, and integration or Playwright tests for new routes and profiles.
- An outage test for any new optional provider showing the game stays playable.
- Updated docs: `docs/architecture.md`, `docs/capability-matrix.md`, `docs/port-routing.md`, and `docs/technology-decisions.md` as relevant.
- Measured peak memory for any new or changed profile.

## Out of scope

- OneUptime: a separate future path. Keep the `IncidentManagementPort` in contracts, but don't start or integrate OneUptime.
- Real-money payments, ads, real multiplayer, Kubernetes, and production HA.
- Lesson, task, and course-planning content. This repo holds the game and its earlier versions, nothing else.
