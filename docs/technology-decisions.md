# Technology decisions

Pinned versions, licenses, edition limits, and routing verdicts. Reproduce a spike from [spikes/README.md](../spikes/README.md). Memory numbers are idle RSS from Docker Desktop on an Apple Silicon host with an 11 GB VM.

Do not invent versions. If a version needs a bump, re-run the matching spike through port 3000 and update this file.

## Toolchain

`tsc` is TypeScript 7.0.2. `apps/game` typechecks and Vite-builds with Excalibur 0.32 (`Engine`, `Scene`, `Actor`, `DisplayMode.FitContainerAndFill`).

TypeScript 7.0 has no programmatic API. typescript-eslint 8.72.1 refuses to load it. Microsoft's side-by-side setup:

- `@typescript/native` is `npm:typescript@7.0.2` (`tsc` 7.0.2)
- `typescript` is `npm:@typescript/typescript6@6.0.2` (`tsc6` 6.0.3, the API eslint imports)

Node 26 alpine images do not ship `corepack`. Dockerfiles install pnpm with `npm install -g pnpm@12.16.1`.

| Component         | Pin                                                             | License      | Notes                                                                                                                                                                                                                                                                      |
| ----------------- | --------------------------------------------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js           | 26.13.0 (Active LTS, Lithium)                                   | MIT          | Image `node:26.13.0-alpine@sha256:8996bb5821d62a8fd9bb27c1cb07462f3fdce6e47d640c6a881ead0b064ce216`. `engines` is `>=26 <27`.                                                                                                                                              |
| pnpm              | 12.16.1                                                         | MIT          |                                                                                                                                                                                                                                                                            |
| TypeScript        | 7.0.2 (`tsc`) plus `@typescript/typescript6` 6.0.2 (eslint API) | Apache-2.0   | Vite 8.3.6 and Excalibur 0.32.0 compile on 7.0.2.                                                                                                                                                                                                                          |
| Vite              | 8.3.6                                                           | MIT          | Production builds with `base: '/game/'`.                                                                                                                                                                                                                                   |
| Vitest            | 5.1.0                                                           | MIT          | Matches Vite.                                                                                                                                                                                                                                                              |
| Playwright        | 1.65.0                                                          | Apache-2.0   | Browser smoke through port 3000.                                                                                                                                                                                                                                           |
| Excalibur.js      | 0.32.0                                                          | BSD-2-Clause | Newest stable. 0.33 is alpha. Importing the ESM build in Node throws (`window is not defined`); keep Excalibur off the Vitest path. Viewport 960×540 with `DisplayMode.FitContainerAndFill`. Arcade physics on (`SolverStrategy.Arcade`, gravity 0, `fixedUpdateFps: 60`). |
| ESLint            | 10.14.0                                                         | MIT          | `@eslint/js` 10.0.1 is the latest 10.x of that package.                                                                                                                                                                                                                    |
| typescript-eslint | 8.72.1                                                          | MIT          |                                                                                                                                                                                                                                                                            |
| Prettier          | 3.9.10                                                          | MIT          |                                                                                                                                                                                                                                                                            |
| Gitleaks          | 8.30.1                                                          | MIT          | Image `ghcr.io/gitleaks/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f`.                                                                                                                                                         |

## Attack mechanic

**Decision: the default attack is bullets from the `blaster`, aimed with the mouse. The melee cleave, a heavy dart, and an orbiting shard are catalog rows bought between rounds.**

The game first shipped nearest-enemy melee, then a facing-cone cleave. Playtesting feedback asked for a ranged attack whose direction is always visible, so the primary weapon is now a projectile: `attackDamage` and `attackCooldown` are its stats, `attackProjectiles` and `attackSpreadDegrees` set how many bullets a shot fires and how far apart, and the `volley` level-up adds a bullet. A wedge in front of the avatar shows the firing direction and the current spread and turns with the mouse; a reticle marks the pointer. Each bullet is a Passive Excalibur actor with a velocity that reports `collisionstart`, which is also a simpler first example of engine collisions than the composite cleave hurtbox.

`syncPrimaryWeapon` copies the attack fields onto whichever weapon is first in `startingWeapons`, so a config that sets `startingWeapons: ['cleave']` still gets the old melee game. The cleave keeps its geometry: every enemy inside its range and cone takes damage and knockback, the cone is measured from the player center, and overlapping bodies always count as a hit. Movement is WASD or the arrow keys and aim is the mouse; the Excalibur Arcade solver integrates `vel`. `game-core` still takes `moveX/moveY` and optional aim as intent, stays free of Excalibur imports, and does not integrate those bodies when `physicsOwner` is `'engine'`.

Projectiles are not a second engine. They are catalog rows (`kind: projectile | orbit`) unlocked or equipped as data. Invalid catalog payloads fall back to the cleave default. The LiveOps surface is those catalogs (waves, weapons, upgrades), not new combat code paths.

## Game depth: replay value and LiveOps levers

**Decision: every mechanic added for fun is also something a live game tunes, measures, or operates.**

| Mechanic                                                                                                                                                                                     | Where it lives                                                                                                                                                                | Lever for                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| WASD movement, mouse aim with a visible aim wedge, bullets that fire on their own when an enemy is in reach, dash on Space or Shift                                                          | `SimInput.autoAttack` / `dash`, `playerVelocity`                                                                                                                              | Remote config (dash speed, duration, cooldown)                    |
| Combo: quick kills multiply score, never coins                                                                                                                                               | `comboMultiplier`, `comboWindowSeconds`, `comboStep`, `comboMaxMultiplier`                                                                                                    | Tournaments and leaderboards                                      |
| Elites with a health bar, spawned by a wave's `elites` count                                                                                                                                 | `WaveDefinition.elites`, `archetypes.elite`                                                                                                                                   | Live events, wave tuning                                          |
| Difficulty curve: enemy health and speed grow per minute                                                                                                                                     | `enemyHealthGrowthPerMinute`, `enemySpeedGrowthPerMinute`                                                                                                                     | The difficulty experiment and segment targeting                   |
| Level-up offers three of seven upgrades as icon cards                                                                                                                                        | `World.upgradeChoices`, `choiceRng`                                                                                                                                           | Experiments on the upgrade pool                                   |
| Per-archetype rewards                                                                                                                                                                        | `EnemyArchetype.rewardMultiplier`                                                                                                                                             | Economy sources                                                   |
| Permanent upgrades and weapon unlocks bought at the base                                                                                                                                     | `metaUpgrades` catalog, `purchaseMetaUpgrade`, `PlayerProfile.metaUpgrades`                                                                                                   | Economy sinks, retention                                          |
| Round shape: endless by default, with a surge that starts at 2:30 and ends most runs near three minutes. A fixed spawn window with a clear-the-arena win and a speed bonus remains as a mode | `roundDurationSeconds` (0 = endless), `isEndless`, `surgeMinutes`, `surgeStartSeconds`, the five `surge*` rates, `maxActiveEnemies`, `clearParSeconds`, `clearBonusPerSecond` | Session length, difficulty experiments, event pacing, tournaments |
| Six arena layouts, chosen by the round seed or fixed by config                                                                                                                               | `arenaLayout`, `arenaWallTiles`, `pickArenaLayout`, `World.layout`                                                                                                            | Live events (a featured arena), remote config                     |
| Leaderboard of simulated rivals                                                                                                                                                              | `rivalLeaderboard`, `rankLeaderboard`                                                                                                                                         | Stand-in for the Nakama leaderboard adapter                       |

Constraints kept:

- Level-up choices draw from `choiceRng`, a second seeded stream, so the spawn schedule for a seed is unchanged by the upgrade pool. A test asserts this.
- Combo changes score only. Coins come from kills at a fixed rate per archetype, so score-chasing cannot inflate the economy.
- `applyUpgrade` rejects an upgrade that was not offered, and the purchase functions return the same profile object when a spend is refused. Both are the validation a server would do.
- Rivals are generated from a fixed season seed and marked `simulated: true`; the UI labels them. Scores are calibrated against scripted rounds: a player who never moves scores about 12,000 to 25,000, wobbling aim about 15,000 to 35,000, and a strong run about 50,000 to 140,000.
- `balance.test.ts` runs scripted players: one that never moves must be defeated after the opening seconds and before 150 seconds, and one that keeps its distance must reach the surge and fall within about two minutes of it.

Coin scale after this pass: a run earns roughly 250 to 700 coins when it ends before the surge and 2,000 to 5,000 when it lasts into it. Weapons cost 300, 400, and 600; a permanent upgrade costs 150 to 220 at level 1 and grows 1.6x to 1.7x per level, about 11,500 coins to buy everything. Scripted players on the default round: one that never moves is defeated at 78 to 97 seconds, one with wobbling aim at 96 to 159 seconds (median about 125), and one that keeps its distance at 159 to 255 seconds (median about 208). A typical player sits between the last two, which puts the usual run near three minutes. This is a first-pass balance and has only been checked with scripted players, not human playtests.

Session events now carry `playerId` and `sessionId` when the round is created with them, and `session_started.configVersion` reports `CONFIG_VERSION` (it previously reported the round duration).

## Design system

**Decision: use the CodeSignal bespoke design system for every HTML surface, as a git submodule pinned to a commit.**

| Field                 | Value                                                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Source                | `CodeSignal/learn_bespoke-design-system`, a git submodule at `design-system/`. The submodule pointer is the pinned version    |
| License               | Elastic License 2.0, the same as this repository                                                                              |
| Served at             | `/design-system/`, from the workspace app's public folder, so the game at `/game/` and the workspace at `/` share one copy    |
| Copied into the build | `colors`, `spacing`, `typography`, the `button`, `boxes`, `input`, and `tags` components, and three font files (about 600 kB) |
| Updates               | Dependabot (`.github/dependabot.yml`) opens a pull request when the design system moves; CI runs before it merges             |

- `scripts/vendor-design-system.js` copies those files from the submodule into `apps/workspace/public/design-system/` when the workspace is built or run. The copy is generated and git-ignored. `make up` initialises the submodule if it is empty; after a plain `git clone`, run `git submodule update --init`.
- A submodule does not follow its upstream on its own. Building against the newest design system at every release was rejected: a design-system change could then alter the game with nobody reviewing it.
- The design system switches to dark tokens only through `prefers-color-scheme`. The game is always dark, so the script also writes `_force-dark.css`, which repeats every dark block unconditionally. Without it a player on a light-mode system, and every headless test, would get light surfaces.
- Work Sans is documented as loaded from a font CDN. The repository ships the variable font, so `_force-dark.css` declares it from the vendored file and nothing is fetched at run time.
- `apps/game/public/game.css` holds the game-specific layout (HUD, panels, shop rows, upgrade cards). It uses only design-system tokens for colour, spacing, radius, and type.
- Canvas drawing cannot read CSS variables cheaply, so the aim arc, bullets, cleave effects, reticle, particles, and health bar use the same base palette as literal values.
- The system's icon set is product icons. Upgrade, weapon, and stat icons are original line icons in `apps/game/src/icons.ts`, tinted with its accent colours.

## Endless rounds and the surge

**Decision: the default round has no end. Difficulty is shaped so that it ends itself near three minutes.**

A hard stop at 180 seconds made every strong run the same length. Removing it needs something else to end the run, so after `surgeStartSeconds` (150) four pressures grow linearly per minute: spawn rate (+120%), and the health (+150%), speed (+30%), and contact damage (+50%) of newly spawned enemies. An elite also arrives every 30 seconds.

- Speed is the term that guarantees an end. Without it a scripted player that only runs away survived indefinitely once the enemy cap was reached; with it, new enemies outrun the player a few minutes into the surge.
- `maxActiveEnemies` (140) bounds the actor count so a long run cannot stall the browser. Spawns beyond the cap are skipped without consuming random numbers.
- The surge applies only in endless mode. Window mode (`roundDurationSeconds` above zero, used by `?test=1` and `?duration=`) is unchanged, so short deterministic rounds remain available for tests and for graded tasks.
- Every enemy now carries a health bar sized to its body. With surge health growth an enemy can take many hits, and without the bar it is not clear that shots are landing.
- The HUD shows elapsed time as `m:ss` and switches its label to "Surge". The results heading reads "Overrun at m:ss", since an endless run always ends in defeat and the time is the achievement.

## Arena layouts and enemy steering

Interior walls are data from `game-core` (`arenaWallTiles`), not hard-coded in the scene. Enemies still chase in a straight line; with longer walls an enemy pressed flat against one would stop. The scene watches for an enemy that covers less than 35% of its expected distance in a frame and steers it sideways for 0.6 seconds, each enemy keeping to one side. This is deliberately not pathfinding. Layouts keep walls to short segments so sliding is enough, and `arenaWallTiles` fills any unreachable pocket.

Each browser round draws a fresh seed unless the URL pins one, so players see different arenas and spawn patterns. The seed and layout are recorded on `session_started`, so any round can be replayed.

## Excalibur physics and the teaching loop

**Decision: Arcade solver owns runtime movement and combat collision. `game-core` does not import Excalibur.**

- `Engine` physics: `SolverStrategy.Arcade`, gravity `(0, 0)`, `fixedUpdateFps: 60`.
- `CollisionType.Active` player and enemies, `Fixed` solid tilemap tiles, `Passive` cleave hurtbox, gems, darts, and orbit shards.
- The swing collider is a composite of a circle (avatar radius) and a polygon sector from `cleaveSectorPoints`, matching `inCleave`.
- Knockback is velocity on the body, not a write to `World` x/y.
- Vitest keeps `physicsOwner: 'sim'` so cone geometry, catalogs, and spawn seeds stay unit-testable in Node (`window` is not defined if Excalibur is imported).
- Same seed still means the same spawn schedule and kinds. Pixel paths after collision are engine-owned.
- Viewport stays 960×540. World is a 40×24 tilemap of 48 px tiles (1920×1152) with `camera.strategy.lockToActor` plus `limitCameraBounds` and shake on hit.

The game uses Engine/scenes/camera/tilemap, PNG sprite sheets (`ImageSource` + `SpriteSheet.fromImageSource`), CollisionType, then HTML HUD plus `ScreenElement` floaters, particles, and muted `Sound`. The sheet is `apps/game/public/sprites/arena-quest.png`, not a runtime canvas.

## Audio and sound effects

**Decision: Excalibur `Sound` with synthesized retro PCM assets and zero runtime internet dependencies.**

- Built-in `Sound` abstraction supports multi-instance overlapping playback, looping BGM, volume attenuation, and dynamic `playbackRate`.
- Assets are offline 16-bit mono 16000 Hz PCM WAV files synthesized deterministically via `scripts/generate-audio.js`.
- Sound is on by default and starts with the player's first click or key press, which browsers require. The toggle on the base screen and in the HUD mutes it, and the choice is stored in `localStorage`. Test mode (`?test=1`) starts muted for headless stability.
- Effects added with the bullet and round changes: `shot`, `dash`, `enemy-down`, `elite-alert`, `purchase`, and `arena-clear` (the spawn window closing). Shots and defeats are rate-limited so rapid fire does not smear.
- `node scripts/generate-audio.js shot.wav dash.wav` regenerates only the named files. Generators that use noise are not byte-stable, so the full set is regenerated only on purpose.
- "Juice" features:
  - Repetitive combat sounds (`swing`, `hit`) feature pitch jitter (±8%) to prevent audio fatigue.
  - Pickup sound scales pitch chromatically with streak speed up to an octave.
  - Voice limiting prevents audio distortion / clipping on multi-target cleaves.
  - Temporary audio ducking lets fanfare cues (level-up, wave alert, victory, defeat) cleanly cut through the mix.

## Nakama

**Decision: go, with PostgreSQL as the teaching database and JavaScript runtime.**

| Field             | Value                                                                                                                 |
| ----------------- | --------------------------------------------------------------------------------------------------------------------- |
| Image             | `heroiclabs/nakama:3.42.0` (`sha256:009bfadc8264e4c4e82f1c1bd8b800a74e4dfeb03be59e0faab79117d394cfb8`)                |
| License           | Apache-2.0                                                                                                            |
| Official database | CockroachDB v20+                                                                                                      |
| Teaching database | PostgreSQL 16.15 (`postgres:16.15-alpine`, `sha256:e0e53cfa0884f3cc216a621033e4f38dceb49e52218ac77facc8e48f02973093`) |
| Runtime           | JavaScript. The entrypoint file must be `index.js` in the modules directory. Other `.js` filenames are ignored.       |
| Companions        | One database.                                                                                                         |

### Database comparison (idle RSS)

| Stack                                                           |  nginx | nakama | database |    Total |
| --------------------------------------------------------------- | -----: | -----: | -------: | -------: |
| CockroachDB v25.4.10 (`--cache=256MiB --max-sql-memory=256MiB`) | 10 MiB | 32 MiB |  640 MiB | ~682 MiB |
| PostgreSQL 16.15                                                | 10 MiB | 25 MiB |   28 MiB |  ~63 MiB |

Both stacks migrated, authenticated a device through `/api/nakama/`, ran the `hello` RPC, and upgraded a WebSocket through `/api/nakama/ws`.

CockroachDB is the official backend and fits the 2 GB `game-nakama` target by itself. PostgreSQL is unofficial and documented for development only. We pin PostgreSQL because:

1. The spike proved 3.42.0 migrations and the JS runtime against it.
2. Telemetry needs PostgreSQL. One engine, two databases, is simpler than Cockroach plus Postgres.
3. GrowthBook idle is about 1.3 GB. Profiles that combine Nakama and GrowthBook cannot also afford 640 MiB of Cockroach.

Keep the Cockroach compose file in `spikes/nakama/` as the official-path evidence.

### Console routing

The Console Vue app has no base-path setting. Serving only `/nakama-console/` returns HTML, but scripts and styles request `/static/…` and the app then navigates to `/#/login`.

What works through port 3000:

- Prefix-strip `/nakama-console/` to Console port 7351
- Also proxy `/static/`, `/favicon.ico`, and `/v2/console/`
- Also proxy leftover `/` to Console so `/#/login` and `/#/players` stay on the same origin

Login, logout API, Players deep-link refresh, and the realtime dashboard all worked with that set. The Console login page also fetches Heroic Labs blog cards and mentions Segment in the HTML (`CONSOLE_CONFIG.nt` is `"false"`). Treat those as optional browser calls.

**Product implication:** Console cannot live under `/nakama-console/` alone. It needs several root paths. That conflicts with workspace at `/`. A Nakama profile should keep the game API at `/api/nakama/` (workspace keeps `/`) and pick one Console strategy:

1. Application-aware proxy: exact `/` stays workspace; leftover Console-owned paths (`/static/`, `/v2/console/`, `/#/…` via `/`) go to Console when the Nakama profile is on. Hash routes help, but the app rewrites pathname to `/`.
2. Purpose-built UI on the Nakama HTTP API if Console and workspace cannot share `/`.

### Other limits

- Console password, socket key, session encryption keys, and runtime HTTP key are generated per run.
- Never echo Nakama flags in an `sh -x` entrypoint; that prints the console password into container logs.
- The Console HTML preconnects `cdn.segment.com`.

## GrowthBook

**Decision: go for flags and experiments via the JS SDK. Vendor UI needs an application-aware proxy.**

| Field      | Value                                                                                                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Image      | `growthbook/growthbook:5.2.0` (`sha256:74844e961f4fb65785ddb351bb2417a33a9cbcf0b1aa73774709aee986324afb`)                                                                             |
| License    | MIT for community code; some repo directories use a commercial GrowthBook Enterprise License. We use the published community image only.                                              |
| JS SDK     | `@growthbook/growthbook@2.0.0` (MIT)                                                                                                                                                  |
| Companions | MongoDB 7.0.19 (`mongo:7.0.19`, `sha256:e5aa36b2b88d39499567ee93a5accc6add94ddc2efd6bb2a5d51b8a84da63e98`). One container serves the Next.js app on 3000 and the Express API on 3100. |
| Idle RSS   | At first start, with nothing set up: GrowthBook 1016 MiB + Mongo 307 MiB + nginx 10 MiB ≈ **1.33 GB**. In use it is higher; see Profile memory                                        |

### Edition features (community 5.2.0)

The signed-in UI exposes Feature Flags, Experiments, Bandits, SQL Explorer, Product Analytics Explore, Data Sources, and SDK Connections. Billing and Upgrade are visible; treat those as commercial upsells. SQL Explorer is present. A GrowthBook profile should keep our own PostgreSQL KPI views as the source of truth.

Used here and free in 5.2.0: SQL data sources, fact tables, mean and ratio metrics, experiments linked to a flag, an exposure dimension, and Bayesian results. Refused without a paid plan, by checks in the image's own code: retention, quantile, and funnel metric types, and metric slices. The results screen shows CUPED as disabled.

`DISABLE_TELEMETRY=1` makes `/api/init` report `"telemetry":"disable"` and `"cloud":false`. The game SDK can evaluate flags from the local features endpoint with no vendor host.

The browser UI requested `https://cdn.growthbook.io/api/features/…` for GrowthBook's own in-app flags. That is a browser call. Block it at the sandbox edge if the platform forbids WAN; the local features API works.

### Routing

Next.js has no runtime base path ([growthbook#2176](https://github.com/growthbook/growthbook/issues/2176)). Native `/growthbook/` returns HTML whose assets are `/_next/…`.

Working application-aware proxy through port 3000:

- `/growthbook/` → app `:3000/`
- `/growthbook-api/` → API `:3100/`
- `/_next/`, `/api/` (for `/api/init`), `/logo/` → app
- Leftover `/` → app, so post-login routes (`/getstarted`, `/features`) refresh

`APP_ORIGIN` and `API_HOST` must match the browser origin. `127.0.0.1` vs `localhost` is a failed fetch.

Signup, login, Feature Flags, and deep-link refresh of `/features` worked. Created `arena.double_coins` and evaluated it from `GET /growthbook-api/api/features/<sdk-key>` as `{ defaultValue: true }`.

**Product implication:** reserve exact `/` for workspace. Give GrowthBook the prefixes above plus leftover non-reserved paths when a GrowthBook profile is on. `/api/nakama/`, `/api/telemetry/`, and `/api/game/` stay more specific than `/api/`.

FerretDB untested. Mongo at 307 MiB is acceptable next to GrowthBook's own 1 GB. Revisit FerretDB only if Mongo's SSPL becomes a license blocker.

## Grafana

**Decision: go. Official subpath works.**

| Field    | Value                                                                                                                        |
| -------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Image    | `grafana/grafana:13.3.0` (`sha256:488984b716c0862639f91a698adbe2862677a5a07bad42da5f03f3030883b205`)                         |
| License  | AGPLv3 (OSS). `grafana/grafana-oss` is no longer updated after 12.4.0; Grafana documents `grafana/grafana` as the OSS image. |
| Subpath  | `GF_SERVER_ROOT_URL=http://localhost:3000/grafana/` and `GF_SERVER_SERVE_FROM_SUB_PATH=true`                                 |
| Idle RSS | Grafana 346 MiB + Postgres 24 MiB + nginx 10 MiB ≈ **380 MiB**                                                               |

Login at `/grafana/login`, session cookie, and deep link `/grafana/d/spike-kpi/spike-kpi` displayed the provisioned PostgreSQL stat panel (seeded DAU = 42).

Required offline settings:

- `GF_PLUGINS_PREINSTALL_DISABLED=true`
- `GF_PLUGINS_PLUGIN_ADMIN_ENABLED=false`
- `GF_ANALYTICS_REPORTING_ENABLED=false`
- `GF_ANALYTICS_CHECK_FOR_UPDATES=false`

Without those, 13.3.0 downloads plugin updates from the internet at startup (Loki explore, Tempo, CloudWatch, Jaeger). The home page also renders a Grafana Labs blog feed in the browser. Disable news/feed if the sandbox has no WAN.

Proxy `/grafana/` to `http://grafana:3000` **without** stripping the prefix. Grafana expects the `/grafana/` path when `serve_from_sub_path` is true.

## Other components (docs-only pins)

Not spiked in containers. Versions checked upstream on 2026-11-05. Prometheus and Loki are now in use: see "Operations stack".

| Component      | Pin                                                                                           | License            | Status                                  |
| -------------- | --------------------------------------------------------------------------------------------- | ------------------ | --------------------------------------- |
| NGINX          | `nginx:1.30.6-alpine@sha256:583b7f2fce1cdb8da5ad5c39ebd3c33b98b87d493190e548bdee1fa8c619c311` | BSD-2-Clause       | Only published host port: 3000.         |
| PostgreSQL     | 16.15 (see Nakama / Grafana)                                                                  | PostgreSQL License | Telemetry store and Nakama teaching DB. |
| NATS JetStream | 2.15.2                                                                                        | Apache-2.0         | Optional automation profile only.       |
| OneUptime      | none                                                                                          | —                  | Deferred. No version promise.           |

## Sandbox constraints

| Question                       | Assumption until the platform answers                                                                                                                                        |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RAM / CPU per sandbox          | Unknown. Target under 2 GB for `game` and `game-nakama`. GrowthBook-on profiles will need more; measure on the real quota.                                                   |
| Browser IDE                    | Source is edited in a sandbox editor. Not validated.                                                                                                                         |
| Runtime egress                 | Forbidden. Images and npm packages are fetch-at-build. Several vendor UIs make optional browser calls (blogs, plugin catalogs, `cdn.growthbook.io`). Disable or block those. |
| Upstream TLS / `X-Forwarded-*` | HTTPS terminates upstream. Trust forwarded headers only from the platform ingress.                                                                                           |
| Sandbox authentication         | Not available. Whoever can open the sandbox's address is signed in to every admin tool unless `AUTO_SIGN_IN=false`.                                                          |

## Admin tools on one address

Measured 2026-12-03 with GrowthBook 5.2.0, Nakama 3.42.0, and Grafana 13.3.0 behind the ingress.

| Finding                              | Detail                                                                                                                                                                                                          |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Both tools forbid framing by default | GrowthBook: `X-Frame-Options: deny` and `Content-Security-Policy: frame-ancestors 'none'`. Nakama Console: `X-Frame-Options: deny`                                                                              |
| The ingress replaces those headers   | `frame-ancestors` from `FRAME_ANCESTORS` (default `'self'`), plus `default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:`                                                                                |
| Grafana                              | Runs under `/grafana/` and has its own setting, `GF_SECURITY_ALLOW_EMBEDDING`                                                                                                                                   |
| Both tools then work in a frame      | Sign-in, navigation, and reloads, tested in Chromium                                                                                                                                                            |
| They cannot own the root at once     | GrowthBook needs unclaimed root paths; the Console sends itself to exactly `/`. A cookie toggles which has them, live                                                                                           |
| Outbound calls                       | Without the policy the tools' pages try `cdn.growthbook.io`, `cdn.segment.com`, and a Heroic Labs news feed. With it the browser makes no request outside the sandbox's address; a Playwright test asserts that |

- GrowthBook's server-side telemetry is switched off with its documented `DISABLE_TELEMETRY` setting, and Grafana's reporting, update checks, news feed, and plugin installs with its own settings.
- Nothing in the tools' licences (GrowthBook's MIT-licensed core, Nakama's Apache-2.0, Grafana's AGPLv3) requires those calls to be allowed. This is a reading of the licences, not legal advice.
- **A sandbox shown inside another site's frame** must add that site to `FRAME_ANCESTORS`, and the toggle cookie is then a third-party cookie. The page marks it `SameSite=None; Secure; Partitioned` on HTTPS. This arrangement has not been tested.
- `PUBLIC_ORIGIN` must be the address people open the sandbox at: GrowthBook and Grafana are told their own URL when they start.
- **The Nakama Console's sign-in page has a news panel** on frames 1,024 pixels or wider. It loads `heroiclabs.com/heroic-news-recent-rss.xml`, which the policy above blocks, so it only ever said "Failed to load RSS feed". Nakama 3.42.0 has no setting for it. The ingress adds a style sheet to the console's page that hides the panel; a browser test first loads the page without the style sheet to prove the panel is there, then with it.

### Automatic sign-in

Measured 2026-12-04 through port 3000, in Chromium. On by default; `AUTO_SIGN_IN=false` turns it off.

| Tool           | Mechanism                                                                                                                                     | Why this one                                                                                                                                                                 |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GrowthBook     | `POST /growthbook-api/auth/refresh` is answered by `workspace-api`: passed on, and replaced by a server-side sign-in when it finds no session | GrowthBook's pages make exactly this call on every load and accept a sign-in's answer in its place. Nothing is added to its pages                                            |
| Nakama Console | A script added to the console's page asks `workspace-api` for a session and stores it under the console's own `SESSION_TOKENS` key            | The console keeps its session in the browser's storage and has no cookie or header sign-in. The storage key and shape are the console's internals, so this is tied to 3.42.0 |
| Grafana        | `GF_AUTH_PROXY_ENABLED`; the ingress sets `X-WEBAUTH-USER` on every request, to the administrator or to nothing                               | Grafana's own, documented way to trust a proxy. Only the ingress can reach Grafana                                                                                           |

- The administrators' passwords are read by `workspace-api` and never sent to a browser. The Grafana password is not used at all.
- With it off: GrowthBook's call answers "show the sign-in page", the Nakama call answers 404, and Grafana answers 401 even to a request that brings its own `X-WEBAUTH-USER` header.
- **A defect this fixed.** GrowthBook scopes its 30-day sign-in cookie to `/auth`. Behind the ingress those calls are under `/growthbook-api/auth`, so the browser never sent the cookie back and a manual sign-in was lost on the first reload after 30 minutes. The ingress now rewrites the cookie's path.
- **A defect this exposed.** Nakama signs console sessions with `console.signing_key`, which was left at its built-in default. Anyone could have made a valid administrator session without the password, and a session from an earlier sandbox on the same address was still accepted. Each sandbox now generates its own key (`NAKAMA_CONSOLE_SIGNING_KEY`).
- The script on the console's page makes its one call synchronously, because the console reads its session the moment its own code starts. Chromium allows that and logs a deprecation notice.
- Inside another site's frame the tools' cookies are third-party cookies and may be blocked. GrowthBook and the Nakama Console then still open signed in, because each page load fetches a fresh session; this has not been tested.

## Nakama integration

- The adapter calls Nakama's HTTP API directly instead of using `@heroiclabs/nakama-js`. The API is served under `/api/nakama/`, which the client library has no setting for, and the adapter needs only five calls.
- The server key is added to sign-in requests by the ingress, so it is in neither the browser bundle nor the page.
- The server module is one TypeScript file compiled to a plain script, the form Nakama's JavaScript runtime loads. Its tests compile it the same way and run it against a stand-in for Nakama's API.
- Measured through port 3000: device sign-in, the `submit_result` RPC accepting a plausible run and refusing an impossible one, the same run id recorded once, and the leaderboard listing.

## GrowthBook integration

- GrowthBook's SDK (`@growthbook/growthbook` 2.0.0, MIT) evaluates the flags, so targeting and A/B assignment match what its screens describe. The adapter fetches the flag definitions itself so the request has a timeout, is never cached, and goes only to the sandbox's address.
- `infrastructure/growthbook/setup.mjs` creates the first account, a data source, three fact tables, six metrics, one experiment, three flags, and the game's client key. It uses the API GrowthBook's own screens use, not the documented REST API, because only that one can create a data source. That API is not a published contract: the script is tied to 5.2.0, and a browser test fails if a later version stops accepting it.
- **The data source** is the analytics database, read with the `analytics_reader` role: `SELECT` only, 30 seconds per query. GrowthBook stores the role's password encrypted and does not send it back to the browser; a browser test checks both that and that a `DELETE` through GrowthBook's SQL screen is refused.
- **The A/B test is a real experiment**, `coin-reward-test`, and the rule on `arena.coin_multiplier` refers to it. The game's SDK payload is unchanged in what matters: the same experiment key, and groups `0` and `1`.
- **The experiment is "running", from the day of the first exposure in the database** (2026-11-01 for the baseline). A running experiment is analysed up to now, which is what lets rounds played in the sandbox join it. The cost is that GrowthBook says it has been running since November 2026 however much later the sandbox is opened.
- **Retention is a ratio metric over our own view**, `sum(day7_returned) / sum(day7_known)` from `player_retention`. GrowthBook's own retention metric type needs a paid plan in 5.2.0 (creating one answers "Retention metrics are a premium feature"), and it would also count every simulated player who started in the last week of November as lost once the real date passes their day 7. The view decides what is known from the data itself, so the result does not drift with the clock.
- **Minimum total for the retention metrics is 50, not the default 150.** GrowthBook shows no result for a metric until each group's total reaches it, and about a hundred players per group come back on day 7.
- **Results are worked out inside the GrowthBook container** (its Python statistics package is in the image). Nothing leaves the sandbox. The first results are requested by the setup job and took about 5 seconds; GrowthBook refreshes a running experiment on its own schedule after that, every 6 hours by default.
- Measured through port 3000 on 2026-12-04: GrowthBook's results equal the dataset's manifest. Group `0`: 501 players, day-7 retention 101 of 404, day-1 234 of 482, 4,951 coins per finished round. Group `1`: 499 players, 102 of 378, 251 of 485, 7,327. No player in two groups, no unknown groups, and its sample-ratio check passes (p = 0.95).
- Changing a flag's value through the API creates a draft revision. The setup job publishes the one rule it adds by asking for that in the same call; publishing other drafts through the API was not worked out. Changing flags in the admin screen is the supported path.

## Game server economy, rewards, and events

Measured 2026-12-04 through port 3000 with Nakama 3.42.0.

- **Coins live in Nakama's wallet**, and every change is also a row in our own `coin_ledger` table. The wallet makes the balance visible and editable in the Nakama Console, and it refuses a change that would take a balance below zero. The table adds what the wallet's own ledger lacks: an idempotency key, a reason, and the balance afterwards.
- **A ledger entry is claimed before the wallet changes** (`INSERT ... ON CONFLICT DO NOTHING`), and released if the wallet refuses. Two identical requests therefore change the wallet once. A crash between the two steps would leave an entry marked pending and its coins not added; that has not been made to happen.
- **The server has its own copy of the price list.** The server module is plain scripts and cannot import the catalogs in `packages/game-core`, so `60-shop.ts` repeats the weapons' prices and the upgrades' cost rules, and a reference test fails when the copy and the original differ. Prices changed through remote configuration are not known to the server and are refused: the server is the authority.
- **The module is eight script files, joined in name order.** One file per concern keeps each small enough to replace on its own. They share one global scope, as Nakama's runtime requires.
- **A scheduler outside Nakama.** The JavaScript runtime has no timer, so `workspace-api` calls `admin_tick` every 15 seconds.
- **Live events use Nakama leaderboards and our own schedule.** Nakama's tournaments run on the real clock and a cron schedule, which a sandbox clock cannot move. Each event therefore has a plain authoritative leaderboard, and the module decides when it starts, ends, and pays.
- **The clock is an offset in the game server's database**, read once per RPC. Only rewards and events use it. Gameplay events, metrics, and logs stay in real time, because the collector refuses events from the future and Prometheus and Loki have no notion of another clock.
- **Admin RPCs check for the absence of a player session.** Nakama gives an RPC no user id when it is called with the runtime HTTP key or from the Console's API Explorer without one. A browser test confirms that a player's session is refused and that a call with no key or a wrong key gets 401.
- **Rewards are reported to the event collector by the server** with `nk.httpRequest` and a shared key, using the ledger as an outbox. The collector stores an event as `server` only when the key matches, and the ingress removes that header from anything a browser sends.
- Three things Nakama does that the module had to allow for, each found by running it: the wallet arrives as an object, not JSON text; timestamp and JSON columns need casting to text in `sqlQuery`; and the rank Nakama reports for a record just written can be 0, so a player's place in an event is counted from the top of the board.

## Running on one host

Measured 2026-12-04. The target is any place that runs containers on one shared host: each reached at `127.0.0.1`, each with its own filesystem, only port 3000 public, and only published images.

- **Every service got its own port.** Grafana moved to 3001, GrowthBook to 3200 and 3210 (it has `PORT` for its screens and `BACKEND_PORT` for its API), the event collector to 8090 and 9101. The same ports are used in Docker Compose, so there is one layout to reason about.
- **Hosts come from the environment** (`<NAME>_HOST`, then `SINGLE_HOST`, then the Compose name). NGINX's and Prometheus's configurations are templates filled in at start; Fluent Bit's configuration reads the environment directly, and the Grafana setup job builds each data source's address from it.
- **No volumes.** The game's GrowthBook client key was a file in a shared volume; `workspace-api` now asks GrowthBook for it by name. Logs were files in a shared volume; they now travel as UDP packets and syslog. That trades a guarantee (a file is not lost) for independence: a line sent while the log shipper is down is gone.
- **No start order.** Each service waits for what it needs. `single-host.yml` removes every `depends_on` to keep that honest.
- **No images are published.** A release at first pushed the ten images this repository builds to the GitHub registry; that was removed on 2026-12-04, and a release now carries archives only. Grafana is no longer one of them: it is the vendor's image, with a setup job of ours beside it.
- **The game server can run from the workspace.** A container's module cannot be changed without rebuilding its image, so `scripts/run-game-server.sh` runs Nakama's own release binary with a module built from the folder. Nakama publishes `linux-amd64` and `linux-arm64` builds; the script was run in a `node:26.13.0-bookworm` container.
- **Not known for any given host:** whether it restarts a container that exits (hence `KEEP_RUNNING`), and how long the first pull of the images takes there.

## One workspace, with the tools beside it

Measured 2026-12-04. The target is a place where a sandbox is one workspace that can run programs, and other containers run beside it on the same host: public images, given environment variables and nothing else. No start command, no files, no image built for the occasion.

- **Our own programs moved into one archive.** `scripts/pack-workspace.js` packs what was five images (ingress, `workspace-api`, `event-collector`, `simulator`, `growthbook-setup`) plus the Grafana setup and the game server's module into `arena-quest-workspace.tar.gz`: 5.2 MiB, no `node_modules`, started with `node start.mjs`. The collector and the simulator were already built into one file each; the others have no dependencies.
- **The front door was written again in Node** (`apps/front-door`, no dependencies), because a workspace cannot be assumed to have NGINX. It follows `infrastructure/nginx/nginx.conf` rule for rule: the same precedence, the same header changes, the same page changes for the Nakama Console, the same answer of 404 for a service that is not there. Both are kept: Docker Compose still uses NGINX. Two implementations of one set of rules can drift, so the same browser tests run against both, and `docs/port-routing.md` says a change goes in both.
- **The archive is built with Node 26 and runs on Node 22.** The stand-in workspace is `node:22.13.1-bookworm`, older than what the code is built with, to leave room for whatever a host provides. Nothing needed changing for it.
- **The game server runs in the workspace.** Nakama's published image cannot be given the server module or its start-up flags through the environment, so `start.mjs` downloads Nakama's own release (23 MiB, `linux-amd64` or `linux-arm64`) on first start and runs it with the module from the archive, using the same `start.sh` as the image. The download is the one thing a first start needs from the internet beyond the archive itself.
- **Grafana is the published image, set up over its API.** Grafana's file provisioning needs files inside the container. `infrastructure/grafana/setup.mjs` creates the same three data sources, three dashboards, and eight alert rules through Grafana 13.3.0's HTTP API instead: `/api/datasources`, `/api/dashboards/db`, `/api/folders`, and `/api/v1/provisioning/folder/<uid>/rule-groups/<group>`. Docker Compose uses the same job, so there is one way Grafana gets its content. Two differences from file provisioning, both wanted: what the job creates can be edited and saved in Grafana (the alert rules are sent with `X-Disable-Provenance`), and the job creates only what is missing, so a second run keeps every edit.
- **Prometheus, Loki, and Fluent Bit stay as images of ours.** Each reads a configuration file and has no environment setting that replaces it. Their published images, given settings alone, would scrape nothing, report usage statistics to their maker, and have no inputs. They are the only images of ours that the workspace arrangement uses, and only in the `operations` and `full` profiles. Since no image is published, those two profiles cannot run where only public images are allowed. Running Prometheus and Loki in the workspace from their makers' release files, as the game server is, would remove that limit; it is not built.
- **Not done:** sending logs from our programs straight to Loki, which would remove the log shipper.

## Operations stack

| Item       | Pin                                                                                                   | License    |
| ---------- | ----------------------------------------------------------------------------------------------------- | ---------- |
| Prometheus | `prom/prometheus:v3.16.0` (`sha256:e04987641b57704f408e31f6373ba4138ecf27cb4a165d24aabb6c38fddd0f06`) | Apache-2.0 |
| Loki       | `grafana/loki:3.7.11` (`sha256:4c86f2ad5003304c8da84d29da2279b04eb999d716f8089c88e4fa4a44b0781e`)     | AGPLv3     |
| Fluent Bit | `fluent/fluent-bit:5.2.1` (`sha256:8db4e4fc1009fd6dabac7e6a3366ad006ca0c3a140ea938db79044d52964943d`) | Apache-2.0 |

Versions read from the images themselves on 2026-12-04 (`--version`).

- **Logs are sent over the network, not collected from Docker.** The usual way to collect container logs needs the Docker socket, which a sandbox must not hand to a container, and a shared log folder needs a volume, which one host's containers do not have. The ingress sends syslog; the game server and the collector send one JSON line per UDP packet.
- **Fluent Bit, not Grafana Alloy or Promtail.** Promtail has reached the end of life Grafana announced for it. Alloy does the same job and is a much larger program; it was not measured. Fluent Bit measured 14 MiB here.
- **The collector's metrics are written by hand** (`apps/event-collector/src/metrics.ts`): the text format is a few lines, and no observability SDK enters the codebase. Each metric keeps at most 200 label combinations.
- **Metrics and fault switches are on a second port** (9101) that the ingress has no route to. An earlier idea, blocking two paths at the ingress, would have failed open the first time a route changed.
- **Nakama reports counters every 5 seconds** (`--metrics.reporting_freq_sec 5`); at its default of 60 a counter reads 0 for up to a minute. Its latency values read as seconds although some metric names end in `_ms`: `submit_result` read between 0.004 and 0.06 under load, which is plausible only as seconds. This was not checked against a known delay.
- **Grafana's services dashboard and alerts are created only with `OBSERVABILITY=true`**, which `make` sets for `operations` and `full`. Starting those profiles with `docker compose` directly leaves them, and log shipping, off.
- **Alerts are Grafana-managed rules over Prometheus**, created by the Grafana setup job from `infrastructure/grafana/alerts.json`. They need no Alertmanager and no contact point.
- Loki's usage reporting to Grafana Labs is switched off (`analytics.reporting_enabled: false`).
- Measured: a collector fault with `make load` running takes "Event collector is failing" to firing in under a minute; a game-server reward fault does the same for its alert, and clearing the fault returns it to normal. A browser test does the second on every run.

## MongoDB or FerretDB for GrowthBook

GrowthBook stores its own settings only in a MongoDB-compatible database. Two options were run on 2026-12-03:

|                                                  | MongoDB 7.0.19       | FerretDB 2.7.0 on `postgres-documentdb` 17-0.107.0                                                              |
| ------------------------------------------------ | -------------------- | --------------------------------------------------------------------------------------------------------------- |
| License                                          | SSPL-1.0             | Apache-2.0 (FerretDB), MIT (DocumentDB extension)                                                               |
| Sign-up, sign-in, flags, client key, SDK payload | Work                 | Work                                                                                                            |
| First start                                      | Clean                | GrowthBook logged four "deadlock detected" errors while creating indexes. A restart created them without errors |
| Idle memory                                      | about 330 to 350 MiB | about 210 MiB (PostgreSQL 186 MiB, FerretDB 26 MiB)                                                             |

**Decision: MongoDB for now**, because it is what GrowthBook targets and it starts clean in a sandbox that only ever starts once. FerretDB is a working fallback if the SSPL is not acceptable; it needs the first-start index errors resolved first, for example with a pre-initialised database image. FerretDB needs its own PostgreSQL build with the DocumentDB extension, so it does not remove a database server.

The SSPL's extra obligation applies to offering MongoDB itself to third parties as a service. Here MongoDB only stores GrowthBook's settings and nobody outside the sandbox can reach it. Legal review should still confirm.

## Event collector and simulated players

- **A small service of our own, not a vendor's.** The collector is about 300 lines over Node's HTTP server. It exists to check events and write them to PostgreSQL; nothing here needs a streaming platform.
- **PostgreSQL client:** `postgres` 4.2.0 (Unlicense, no dependencies). In version 4 the server decides each parameter's type. A batch is sent as one JSON text parameter and unpacked with `jsonb_to_recordset`, so an insert is one statement whatever the batch size, and no value depends on how the client encodes it.
- **One file per service.** The collector and the simulator are built with Vite's server build with every import bundled, so their images hold one JavaScript file and no `node_modules`.
- **A separate database, two roles.** Events live in the `analytics` database, apart from Nakama's tables. Dashboards and `make sql` use a role that can only read; a test runs a `DELETE` through Grafana and expects it refused.
- **The dataset is an artifact, not a start-up step.** Generating the baseline plays about 8,000 rounds with the real rules and takes about 2.5 minutes on one core. It is committed (3 MiB compressed) and loaded in about 6 seconds. A unit test regenerates a small scenario and checks it is identical each time; `make verify-dataset` checks the loaded baseline against its manifest.
- **Simulated history is written straight to the database.** The collector refuses events more than a day old, so backdated events cannot arrive over HTTP. Only the simulator, holding the writer role, can write history, and its events are marked `source = 'simulator'`.
- **Combat events are off by default.** With an event for every kill, pickup, and hit, a sample of 30 players over 10 days had 46,701 events instead of 1,970, about 24 times as many. At that rate the baseline would be close to 5 million events instead of 200,000. A round's totals are on its `session_ended` event either way. `make simulate COMBAT=1` keeps them for a smaller set of players.
- **A/B groups are balanced by player type.** Assigned by chance, a thousand players split unevenly enough between the groups (a few more of the most active in one) to hide the test's effect. The generator alternates groups within each player type instead. A real test cannot do this; it is a property of this dataset, stated here and in `docs/analytics-data.md`.

Measured through port 3000 in the `analytics` and `full` profiles: a played round's events stored; the same batch sent twice stored once; backdated, mislabelled, and unknown events refused; a 300 KiB body refused with `413`; the game playable with the collector unreachable; every dashboard panel's query answered.

## Profile memory

Sampled 2026-12-04 with `docker stats`, each profile started on its own from nothing, after its browser tests unless noted.

| Container       |             Memory | Note                                                                 |
| --------------- | -----------------: | -------------------------------------------------------------------- |
| ingress         |             10 MiB |                                                                      |
| workspace-api   |       19 to 37 MiB |                                                                      |
| postgres        |      63 to 327 MiB | 63 MiB with Nakama alone; more with the baseline loaded and queried  |
| nakama          |       34 to 60 MiB |                                                                      |
| event-collector |       21 to 31 MiB |                                                                      |
| grafana         |     340 to 475 MiB | Grows over its first minutes                                         |
| mongo           |     189 to 326 MiB | Grows over its first minutes                                         |
| growthbook      | 1,015 to 1,820 MiB | Varies between starts; highest right after it has worked out results |
| prometheus      |       43 to 92 MiB |                                                                      |
| loki            |      45 to 148 MiB | Grows with the logs it holds                                         |
| log-shipper     |       13 to 34 MiB | Fluent Bit                                                           |

GrowthBook is three processes: its web front end (1,064 MiB when sampled), its API (590 MiB), and the statistics worker that works out experiment results (126 MiB).

| Profile       |          Total | How it was measured                                                                                                                |
| ------------- | -------------: | ---------------------------------------------------------------------------------------------------------------------------------- |
| `game`        |   about 30 MiB |                                                                                                                                    |
| `backend`     |  about 165 MiB | After its browser tests                                                                                                            |
| `analytics`   | 540 to 780 MiB | After its browser tests; the higher figure once Grafana and PostgreSQL warm up                                                     |
| `operations`  |  about 980 MiB | After its browser tests, which include a firing alert                                                                              |
| `experiments` | 2.2 to 2.4 GiB | 2.15 GiB right after the setup job; 2.2 to 2.35 GiB after its browser tests                                                        |
| `full`        | 2.2 to 2.9 GiB | 2.54 GiB right after the setup job; 2.2 to 2.4 GiB after its tests. 2.9 GiB is with GrowthBook at the most it has been seen to use |

Where our programs run in one workspace (`TOPOLOGY=workspace`), they share one container. It used 64 MiB for `game`, 68 MiB for `analytics`, 150 MiB for `backend`, 170 MiB for `experiments`, 196 MiB for `operations`, and 241 MiB for `full`, the game server included, after each profile's browser tests. The tools beside it use what the first table lists, so each profile's total is within the range above.

## Unresolved risks

1. GrowthBook is by far the largest part: between 1.0 and 1.8 GiB, varying from start to start. The `experiments` profile needs about 2.4 GiB and `full` up to 2.9 GiB before any load. Its statistics workers are limited by `GB_STATS_ENGINE_POOL_SIZE` (4 by default), which has not been tried here.
2. The workspace page's handling of admin tools is tested only in Chromium and only when opened directly. A sandbox shown inside another site's frame needs `FRAME_ANCESTORS` set and relies on a partitioned third-party cookie; neither is tested.
3. MongoDB SSPL: legal review should confirm before we ship Mongo in a hosted product.
4. Revisit dropping `@typescript/typescript6` when TypeScript 7.1 or typescript-eslint supports the 7.0 API.
5. Official Nakama + Cockroach path remains valid if it is needed later and RAM allows.
6. The event collector takes events from any browser that can reach the sandbox, without sign-in, like most analytics endpoints. Its limits bound the damage; they do not identify the sender.
7. The game's prices were set for a short demo. Simulated players earn about twenty times the coins they can spend over a month, so the baseline's economy is inflationary as it stands.
8. Automatic sign-in makes anyone who can open the sandbox's address an administrator of Nakama, GrowthBook, and Grafana. That is the intent for a one-person sandbox. A sandbox whose address is shared or guessable should run with `AUTO_SIGN_IN=false`.
9. GrowthBook is set up through the API its own screens use, and the Nakama Console is signed in through the browser storage key its own code uses. Neither is a published contract. Both are pinned to the versions above and covered by browser tests, and both will need rework on an upgrade.
10. The experiment in GrowthBook has been "running" since 2026-11-01 whatever the real date. The retention metrics are built not to drift with the clock; the per-player totals are not affected. GrowthBook's own running time and its "days left" estimates are.
11. A fault switched on in the game server stays on until it is cleared, across restarts of everything but the database. `make fault` with no arguments shows what is on.
12. Players made by `make load` are stored like real ones: in the analytics data as `game`, and on the leaderboard. They report no A/B group, so they are not in the GrowthBook experiment. Their ids start with `load-`.
13. Never run on a real single-host platform. Everything in "Running on one host" and "One workspace, with the tools beside it" was proven with Docker Compose imitating one; the first real one may still show something this did not. In particular, which version of Node a real workspace has is not known; the archive is tested on Node 22.13.1.
14. Where settings are fixed in a platform's configuration instead of generated by `make up`, every sandbox made from it has the same passwords and keys. With automatic sign-in that adds little, but the game server's HTTP key then lets anyone who has read that configuration call the admin RPCs of any sandbox whose address they know.
15. The front door exists twice: NGINX for Docker Compose, a Node program for a workspace. The same browser tests run against both, but a rule changed in one and not the other is only caught by a test that covers it.
16. GrowthBook is started with an address (`APP_ORIGIN`, `API_HOST`) and its pages use it to reach its API. Where a sandbox's address is not known beforehand, the front door corrects it in GrowthBook's `/api/init` answer, from the address of the page that asked. That answer's shape is not a published contract; it is pinned to GrowthBook 5.2.0 and covered by a browser test that starts GrowthBook with an address nobody can open. Links that GrowthBook builds on its server from the configured address (in emails, which are off) would still be wrong.
17. A workspace's first start with a game server downloads Nakama from GitHub. A place with no internet access at that moment has no game server.
