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

1. Merge to `main` with CI green.
2. Publish a GitHub release with a new tag, for example `v1`.
3. `.github/workflows/release.yml` runs lint, type check, and unit tests, builds the five archives, and attaches them to the release.

For each of the first three versions the workflow installs it from its own lockfile outside the workspace, runs `pnpm check`, and builds it before packing. A version that does not stand on its own fails the release.

Download from a fixed tag (`.../releases/download/v1/arena-quest-player.tar.gz`), not from `latest`, so a new release never changes something already in use.

## Building the archives locally

```bash
git submodule update --init
node scripts/build-release-archives.js release
pnpm build && node scripts/pack-workspace.js release
```

`release/` is git-ignored.
