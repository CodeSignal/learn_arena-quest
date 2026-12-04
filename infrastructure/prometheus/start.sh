#!/bin/sh
# Fills in where the services are, then starts Prometheus.
set -eu

# The host a service is on: its own <NAME>_HOST, else SINGLE_HOST, else its name.
host() {
  eval "value=\${$1:-}"
  printf '%s' "${value:-${SINGLE_HOST:-$2}}"
}

sed \
  -e "s|@NAKAMA@|$(host NAKAMA_HOST nakama)|g" \
  -e "s|@EVENT_COLLECTOR@|$(host EVENT_COLLECTOR_HOST event-collector)|g" \
  /etc/prometheus/prometheus.yml.template >/tmp/prometheus.yml

# A day of history is far more than a sandbox lives.
exec /bin/prometheus \
  --config.file=/tmp/prometheus.yml \
  --storage.tsdb.path=/prometheus \
  --storage.tsdb.retention.time=1d \
  --log.level=warn
