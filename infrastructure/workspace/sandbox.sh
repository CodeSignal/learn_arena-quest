#!/usr/bin/env bash
# The sandbox's controls, from the folder the workspace archive unpacks to.
#
#   ./sandbox.sh clock                  show the game server's clock
#   ./sandbox.sh clock advance 1d       move it forward
#   ./sandbox.sh event friday-cup 10m   a new live event
#   ./sandbox.sh fault set game_rpc_delay_ms=800
#   ./sandbox.sh fault clear
#   ./sandbox.sh page game off          the admin tool alone, without the game
#   ./sandbox.sh reset                  a new sandbox's state
#   ./sandbox.sh seed [players] [seed]  a fixed cast of players
#   ./sandbox.sh state                  the game server's state as JSON
#   ./sandbox.sh load [players] [seconds]   players playing right now
#
# Needs the same settings in the environment as start.mjs was given.
set -euo pipefail

cd "$(dirname "$0")"
export SINGLE_HOST="${SINGLE_HOST:-127.0.0.1}"
front_door="http://${INGRESS_HOST:-${SINGLE_HOST}}:3000"
command="${1:-}"
[[ $# -gt 0 ]] && shift

case "${command}" in
  clock | event | fault | page | reset | state)
    exec node workspace-api/cli.js "${command}" "$@"
    ;;
  seed)
    exec node simulator/cli.js seed --url "${front_door}" --players "${1:-20}" --seed "${2:-42}"
    ;;
  load)
    exec node simulator/cli.js play --url "${front_door}" --players "${1:-10}" --seconds "${2:-60}"
    ;;
  *)
    sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
