#!/usr/bin/env bash
set -euo pipefail

dir="$(cd "$(dirname "$0")" && pwd)"
variant="${1:-cockroach}"

case "${variant}" in
  cockroach) compose="${dir}/compose.cockroach.yml" ;;
  postgres)  compose="${dir}/compose.postgres.yml" ;;
  *)
    echo "usage: $0 [cockroach|postgres]" >&2
    exit 2
    ;;
esac

docker compose -f "${compose}" down -v
