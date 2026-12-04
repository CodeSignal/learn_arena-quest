#!/usr/bin/env bash
set -euo pipefail

dir="$(cd "$(dirname "$0")" && pwd)"
"${dir}/generate-secrets.sh"
docker compose -f "${dir}/compose.yml" up -d --wait

cat <<EOF
Grafana spike is up.
  health:    http://localhost:3000/healthz
  ui:        http://localhost:3000/grafana/
  deep link: http://localhost:3000/grafana/d/spike-kpi/spike-kpi
Admin credentials are in ${dir}/.secrets/spike.env
Run: ${dir}/probe.sh
EOF
