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

"${dir}/generate-secrets.sh"
docker compose -f "${compose}" up -d --wait

cat <<EOF
Nakama spike (${variant}) is up.
  health:  http://localhost:3000/healthz
  api:     http://localhost:3000/api/nakama/
  console: http://localhost:3000/nakama-console/
Console credentials are in ${dir}/.secrets/spike.env
Run: ${dir}/probe.sh
EOF
