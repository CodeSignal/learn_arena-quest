#!/usr/bin/env bash
# The sandbox's controls, without Docker.
#
# `make clock`, `make reset`, and the rest run inside containers, which needs
# Docker on the machine. Where the services are simply there, on one host, and
# this folder has its dependencies installed, this script does the same from
# here:
#
#   ./scripts/sandbox.sh clock                  show the game server's clock
#   ./scripts/sandbox.sh clock advance 1d       move it forward
#   ./scripts/sandbox.sh event friday-cup 10m   a new live event
#   ./scripts/sandbox.sh fault set game_rpc_delay_ms=800
#   ./scripts/sandbox.sh fault clear
#   ./scripts/sandbox.sh reset                  a new sandbox's state
#   ./scripts/sandbox.sh seed [players] [seed]  a fixed cast of players
#   ./scripts/sandbox.sh state                  the game server's state as JSON
#   ./scripts/sandbox.sh load [players] [seconds]   players playing right now
#
# Needs: Node with pnpm, SINGLE_HOST (or the <NAME>_HOST settings) saying where
# the services are, and NAKAMA_RUNTIME_HTTP_KEY for the game server's controls.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "${root}"
command="${1:-}"
[[ $# -gt 0 ]] && shift

# Built once, and again whenever the source is newer than the build.
build() {
  local package="$1" entry="$2"
  if [[ ! -f "${entry}" ]] || [[ -n "$(find "$(dirname "$(dirname "${entry}")")/src" -newer "${entry}" -name '*.ts' -print -quit)" ]]; then
    pnpm --silent --filter "${package}" build >/dev/null
  fi
}

front_door="http://${INGRESS_HOST:-${SINGLE_HOST:-127.0.0.1}}:3000"

case "${command}" in
  clock | event | fault | page | reset | state)
    build @arena-quest/workspace-api apps/workspace-api/dist/cli.js
    exec node apps/workspace-api/dist/cli.js "${command}" "$@"
    ;;
  seed)
    build @arena-quest/simulator apps/simulator/dist/cli.js
    exec node apps/simulator/dist/cli.js seed --url "${front_door}" --players "${1:-20}" --seed "${2:-42}"
    ;;
  load)
    build @arena-quest/simulator apps/simulator/dist/cli.js
    exec node apps/simulator/dist/cli.js play --url "${front_door}" --players "${1:-10}" --seconds "${2:-60}"
    ;;
  *)
    sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
