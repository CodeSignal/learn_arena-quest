#!/usr/bin/env bash
set -euo pipefail

dir="$(cd "$(dirname "$0")" && pwd)"
mode="${1:-strip}"

case "${mode}" in
  native)
    export NGINX_CONF="./nginx.native.conf"
    export APP_ORIGIN="http://localhost:3000/growthbook"
    export API_HOST="http://localhost:3000/growthbook-api"
    ;;
  strip)
    export NGINX_CONF="./nginx.strip.conf"
    export APP_ORIGIN="http://localhost:3000/growthbook"
    export API_HOST="http://localhost:3000/growthbook-api"
    ;;
  root)
    export NGINX_CONF="./nginx.root.conf"
    export APP_ORIGIN="http://localhost:3000"
    export API_HOST="http://localhost:3000/growthbook-api"
    ;;
  *)
    echo "usage: $0 [native|strip|root]" >&2
    exit 2
    ;;
esac

"${dir}/generate-secrets.sh"
docker compose -f "${dir}/compose.yml" up -d --wait

cat <<EOF
GrowthBook spike (${mode}) is up.
  health: http://localhost:3000/healthz
  ui:     http://localhost:3000/growthbook/
  api:    http://localhost:3000/growthbook-api/
Run: ${dir}/probe.sh
EOF
