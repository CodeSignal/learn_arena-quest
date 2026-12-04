#!/bin/bash
# Brings the database schema up to date, then starts Nakama. Every setting
# comes from the environment; nothing secret is baked into the image.
set -eu

# The host a service is on: its own <NAME>_HOST, else SINGLE_HOST, else its name.
host() {
  eval "value=\${$1:-}"
  printf '%s' "${value:-${SINGLE_HOST:-$2}}"
}

# Where Nakama and its module are. The image's own places unless told otherwise:
# scripts/run-game-server.sh runs this same file outside the image.
NAKAMA_BIN="${NAKAMA_BIN:-/nakama/nakama}"
NAKAMA_MODULES="${NAKAMA_MODULES:-/nakama/data/modules}"

# The database address can be given whole, or is put together from its parts.
if [ -z "${DATABASE_ADDRESS:-}" ]; then
  DATABASE_ADDRESS="${POSTGRES_USER}:${POSTGRES_PASSWORD}@$(host POSTGRES_HOST postgres):5432/${POSTGRES_DB}?sslmode=disable"
fi

# The database may still be starting: nothing orders the services where they
# all start at once. Keep trying for two minutes.
attempt=0
until "${NAKAMA_BIN}" migrate up --database.address "${DATABASE_ADDRESS}" >/tmp/migrate.log 2>&1; do
  attempt=$((attempt + 1))
  if [ "${attempt}" -ge 60 ]; then
    cat /tmp/migrate.log >&2
    echo "the database did not become ready" >&2
    exit 1
  fi
  sleep 2
done

run() {
  exec "${NAKAMA_BIN}" \
    --name nakama1 \
    --runtime.path "${NAKAMA_MODULES}" \
    --database.address "${DATABASE_ADDRESS}" \
    --logger.level INFO \
    --session.token_expiry_sec 7200 \
    --runtime.js_entrypoint index.js \
    --console.username "${NAKAMA_CONSOLE_USERNAME}" \
    --console.password "${NAKAMA_CONSOLE_PASSWORD}" \
    --console.signing_key "${NAKAMA_CONSOLE_SIGNING_KEY}" \
    --socket.server_key "${NAKAMA_SERVER_KEY}" \
    --session.encryption_key "${NAKAMA_SESSION_ENCRYPTION_KEY}" \
    --session.refresh_encryption_key "${NAKAMA_SESSION_REFRESH_ENCRYPTION_KEY}" \
    --runtime.http_key "${NAKAMA_RUNTIME_HTTP_KEY}" \
    --runtime.env "COLLECTOR_URL=http://$(host EVENT_COLLECTOR_HOST event-collector):8090/events" \
    --runtime.env "COLLECTOR_SERVER_KEY=${COLLECTOR_SERVER_KEY:-}" \
    --metrics.prometheus_port 9100 \
    --metrics.reporting_freq_sec 5
}

# With the observability services running, every log line is also sent to the
# log shipper, one UDP packet a line. Nothing is shared with it but the
# network. Standard output still gets every line.
if [ "${OBSERVABILITY:-false}" = "true" ]; then
  shipper="$(host LOG_SHIPPER_HOST log-shipper)"
  run 2>&1 | while IFS= read -r line; do
    printf '%s\n' "${line}"
    printf '%s\n' "${line}" >"/dev/udp/${shipper}/5141" 2>/dev/null || true
  done
else
  run
fi
