#!/usr/bin/env bash
set -euo pipefail

base_url="${1:-http://localhost:3000}"
attempts="${HEALTH_ATTEMPTS:-45}"
delay="${HEALTH_DELAY_SECONDS:-2}"
version="${GAME_VERSION:-final}"

# Whether an address answers with the expected text. The answer is read in
# full before it is searched: piping curl into `grep -q` lets grep stop early,
# and curl then fails on the closed pipe now and then.
has() {
  local body
  body="$(curl -sf "${base_url}$1")" || return 1
  grep -q${3:-} -- "$2" <<<"${body}"
}

# Every line must hold. They are joined with && because a function called in
# an `if` does not stop at its first failure by itself.
check() {
  has /healthz ok &&
    has /versionz "${version}" x &&
    has / "Arena Quest" &&
    { [[ "${version}" != "final" ]] || has /game/ "Arena Quest"; } &&
    has /workspace-api/health ok &&
    has /workspace-api/version workspace-api
}

for ((i = 1; i <= attempts; i++)); do
  if check; then
    echo "healthy: ${base_url} (version ${version})"
    exit 0
  fi
  sleep "${delay}"
done

echo "timed out waiting for ${base_url} (version ${version})" >&2
exit 1
