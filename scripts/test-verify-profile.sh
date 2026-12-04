#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "${root}"

for profile in game backend analytics experiments operations full; do
  ./scripts/verify-profile.sh "${profile}"
done

# The same profiles as one workspace with the tools beside it.
for profile in game backend analytics experiments operations full; do
  TOPOLOGY=workspace ./scripts/verify-profile.sh "${profile}"
done

if ./scripts/verify-profile.sh game infrastructure/compose/fixtures/extra-port.yml; then
  echo "verify-profile.sh should fail when a second port is published" >&2
  exit 1
fi

echo "verify-profile.sh passed for every profile; extra-port fixture failed as expected"
