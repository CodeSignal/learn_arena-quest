#!/bin/sh
# Works out where the other services are, then starts Grafana as its image does.
set -eu

# The host a service is on: its own <NAME>_HOST, else SINGLE_HOST, else its name.
host() {
  eval "value=\${$1:-}"
  printf '%s' "${value:-${SINGLE_HOST:-$2}}"
}

# Read by the provisioned data sources.
ANALYTICS_HOST="$(host POSTGRES_HOST postgres)"
PROMETHEUS_HOST="$(host PROMETHEUS_HOST prometheus)"
LOKI_HOST="$(host LOKI_HOST loki)"
export ANALYTICS_HOST PROMETHEUS_HOST LOKI_HOST

# OBSERVABILITY=true adds the Prometheus and Loki data sources, the services
# dashboard, and the alerts.
if [ "${OBSERVABILITY:-false}" = "true" ]; then
  export GF_PATHS_PROVISIONING=/etc/grafana/provisioning-operations
fi

exec /run.sh "$@"
