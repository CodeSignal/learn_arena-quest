# Releases

A GitHub release carries one source archive per version of the game, so a sandbox can download exactly the version it needs at a pinned tag instead of cloning the repository. It also carries the sandbox's own programs, already built, as one archive.

## What a release contains

| Archive                        | Unpacks to              | Contents                                                                                   |
| ------------------------------ | ----------------------- | ------------------------------------------------------------------------------------------ |
| `arena-quest-blank.tar.gz`     | `arena-quest-blank/`    | `snapshots/blank` plus `pnpm-lock.yaml` and `LICENSE.md`                                   |
| `arena-quest-player.tar.gz`    | `arena-quest-player/`   | `snapshots/player`, likewise                                                               |
| `arena-quest-playable.tar.gz`  | `arena-quest-playable/` | `snapshots/playable`, likewise                                                             |
| `arena-quest-final.tar.gz`     | `arena-quest-final/`    | Every tracked file, with the design system included, so no submodule step is needed        |
| `arena-quest-workspace.tar.gz` | `arena-quest/`          | Every program of ours, built, with all four versions of the game and the simulated players |

The first four archives are source, not builds. The first three need only Node 26 and pnpm: `pnpm install --frozen-lockfile`, then `pnpm dev` serves the game on port 3000 with reload on save. The final archive needs Docker: `make up` serves on port 3000, and `GAME_VERSION` can still select any version from it.

The workspace archive needs neither Docker nor an install: `PROFILE=<name> node start.mjs` runs the front door and the rest of our programs with Node 22 or newer, and the tools run as containers beside it. [single-host.md](single-host.md) has the details.

## Images

A release publishes no container images. The tools a sandbox needs beside a workspace (PostgreSQL, Grafana, MongoDB, GrowthBook) are their makers' own images. The images this repository does build, for Docker Compose and for Prometheus, Loki, and the log shipper, are built where they are used, by `make up`.

To keep them in a registry of your own, build them under its names, push them, and start from them instead of building:

```bash
make images IMAGE_PREFIX=registry.example.com/arena-quest/ IMAGE_TAG=v1
make up PROFILE=full PULL=1 IMAGE_PREFIX=registry.example.com/arena-quest/ IMAGE_TAG=v1
```

## Cutting a release

Every push to `main` is released at once, by `.github/workflows/release.yml`: it builds the five archives and publishes them as the next version, the newest release's last number plus one (`v0.2.1`, then `v0.2.2`). Nothing is tested on the way, so a change is out about a minute after it is pushed.

So what is pushed to `main` has to be right already:

1. Run the checks before pushing: lint, type check, unit tests, and the browser tests for whatever the change touches (see the README and `AGENTS.md`).
2. Push, or merge, to `main`.
3. `.github/workflows/ci.yml` runs the quick checks beside the release: the secret scan, lint, format, type check, unit tests, the profile check, and a build of every archive in which each earlier version is installed, checked, and built on its own. It does not hold the release back; a failure there means the release that just went out needs a fix.

To start a new line of versions, publish one release by hand with the tag it should start from, for example `v1.0.0`; the next push becomes `v1.0.1`.

Download from a fixed tag (`.../releases/download/v0.2.1/arena-quest-player.tar.gz`) where a new release must never change something already in use, and from `.../releases/latest/download/...` where the newest is wanted.

## Building the archives locally

```bash
git submodule update --init
node scripts/build-release-archives.js release
pnpm build && node scripts/pack-workspace.js release
```

`release/` is git-ignored.
