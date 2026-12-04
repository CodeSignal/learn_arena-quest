# Releases

A GitHub release carries one source archive per version of the game, so a sandbox can download exactly the version it needs at a pinned tag instead of cloning the repository.

## What a release contains

| Archive                       | Unpacks to              | Contents                                                                            |
| ----------------------------- | ----------------------- | ----------------------------------------------------------------------------------- |
| `arena-quest-blank.tar.gz`    | `arena-quest-blank/`    | `snapshots/blank` plus `pnpm-lock.yaml` and `LICENSE.md`                            |
| `arena-quest-player.tar.gz`   | `arena-quest-player/`   | `snapshots/player`, likewise                                                        |
| `arena-quest-playable.tar.gz` | `arena-quest-playable/` | `snapshots/playable`, likewise                                                      |
| `arena-quest-final.tar.gz`    | `arena-quest-final/`    | Every tracked file, with the design system included, so no submodule step is needed |

The archives are source, not builds. The first three need only Node 26 and pnpm: `pnpm install --frozen-lockfile`, then `pnpm dev` serves the game on port 3000 with reload on save. The final archive needs Docker: `make up` serves on port 3000, and `GAME_VERSION` can still select any version from it.

## Images

The same release publishes every container image the Compose file builds, tagged with the release's tag:

```text
ghcr.io/<owner>/<repository>/ingress:v1
ghcr.io/<owner>/<repository>/workspace-api:v1
ghcr.io/<owner>/<repository>/nakama:v1
ghcr.io/<owner>/<repository>/event-collector:v1
ghcr.io/<owner>/<repository>/simulator:v1
ghcr.io/<owner>/<repository>/grafana:v1
ghcr.io/<owner>/<repository>/growthbook-setup:v1
ghcr.io/<owner>/<repository>/prometheus:v1
ghcr.io/<owner>/<repository>/loki:v1
ghcr.io/<owner>/<repository>/log-shipper:v1
```

A sandbox that cannot build images runs these, with PostgreSQL, MongoDB, and GrowthBook from their own publishers. [single-host.md](single-host.md) lists what each needs. To run a release's images locally instead of building:

```bash
make up PROFILE=full PULL=1 IMAGE_PREFIX=ghcr.io/<owner>/<repository>/ IMAGE_TAG=v1
```

The images are built for `linux/amd64`. A registry makes a new package private until someone makes it public; after the first release, check each of the ten.

## Cutting a release

1. Merge to `main` with CI green.
2. Publish a GitHub release with a new tag, for example `v1`.
3. `.github/workflows/release.yml` runs lint, type check, and unit tests, builds the four archives and attaches them to the release, and builds and publishes the images.

For each of the first three versions the workflow installs it from its own lockfile outside the workspace, runs `pnpm check`, and builds it before packing. A version that does not stand on its own fails the release.

Download from a fixed tag (`.../releases/download/v1/arena-quest-player.tar.gz`), not from `latest`, so a new release never changes something already in use.

## Building the archives locally

```bash
git submodule update --init
node scripts/build-release-archives.js release
```

`release/` is git-ignored.
