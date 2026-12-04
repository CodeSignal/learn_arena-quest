#!/usr/bin/env bash
set -euo pipefail

base_url="${1:-http://localhost:3000}"
attempts="${HEALTH_ATTEMPTS:-45}"
delay="${HEALTH_DELAY_SECONDS:-2}"
version="${GAME_VERSION:-final}"

check() {
  curl -sf "${base_url}/healthz" | grep -q ok
  curl -sf "${base_url}/versionz" | grep -qx "${version}"
  curl -sf "${base_url}/" | grep -q "Arena Quest"
  if [[ "${version}" == "final" ]]; then
    curl -sf "${base_url}/game/" | grep -q "Arena Quest"
  fi
  curl -sf "${base_url}/workspace-api/health" | grep -q ok
  curl -sf "${base_url}/workspace-api/version" | grep -q workspace-api
}

for ((i = 1; i <= attempts; i++)); do
  if check >/dev/null 2>&1; then
    check
    echo "healthy: ${base_url} (version ${version})"
    exit 0
  fi
  sleep "${delay}"
done

echo "timed out waiting for ${base_url} (version ${version})" >&2
check
exit 1
