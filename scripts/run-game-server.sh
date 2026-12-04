#!/usr/bin/env bash
# Runs the game server from this folder instead of from its image.
#
# The image has the server module built in, so a change to the module needs
# the image rebuilt. Where that cannot be done, this does the same job with
# what is in the folder: it downloads Nakama's own release once, builds the
# module from packages/nakama-runtime, and starts Nakama with it, using the
# same start script and settings as the image.
#
#   ./scripts/run-game-server.sh            build the module and start
#   ./scripts/run-game-server.sh build      only build the module
#
# Needs: Node with pnpm (dependencies installed), bash, curl, tar, and a
# PostgreSQL to connect to. Settings come from the environment, as for the
# image: POSTGRES_*, NAKAMA_*, COLLECTOR_SERVER_KEY, and SINGLE_HOST or
# POSTGRES_HOST for where the database is.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
version="3.42.0"
cache="${NAKAMA_CACHE:-${root}/.cache/nakama}"
modules="${cache}/modules"

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) platform="linux-amd64" ;;
  Linux-aarch64 | Linux-arm64) platform="linux-arm64" ;;
  Darwin-x86_64) platform="darwin-amd64" ;;
  Darwin-arm64) platform="darwin-arm64" ;;
  *)
    echo "no Nakama release for $(uname -s) $(uname -m)" >&2
    exit 1
    ;;
esac

mkdir -p "${cache}" "${modules}"
if [[ ! -x "${cache}/nakama" ]]; then
  echo "downloading Nakama ${version} (${platform})"
  curl -fsSL "https://github.com/heroiclabs/nakama/releases/download/v${version}/nakama-${version}-${platform}.tar.gz" |
    tar -xz -C "${cache}" nakama
fi

(cd "${root}" && pnpm --silent --filter @arena-quest/nakama-runtime build >/dev/null)
cp "${root}/packages/nakama-runtime/build/index.js" "${modules}/index.js"
echo "server module built: ${modules}/index.js"
if [[ "${1:-}" == "build" ]]; then
  exit 0
fi

cd "${cache}"
NAKAMA_BIN="${cache}/nakama" NAKAMA_MODULES="${modules}" exec "${root}/infrastructure/nakama/start.sh"
