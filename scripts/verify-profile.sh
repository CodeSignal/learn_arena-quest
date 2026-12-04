#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "usage: $0 <profile> [extra compose files...]" >&2
  exit 2
fi

profile="$1"
shift

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "${root}"

compose_file="infrastructure/compose/compose.yml"
expected_file="infrastructure/compose/expected-services/${profile}.txt"
# TOPOLOGY=workspace checks the workspace-and-tools arrangement instead.
if [[ "${TOPOLOGY:-compose}" == "workspace" ]]; then
  compose_file="infrastructure/compose/workspace.yml"
  expected_file="infrastructure/compose/expected-services/workspace/${profile}.txt"
fi

if [[ ! -f "${expected_file}" ]]; then
  echo "no expected-services manifest for profile ${profile}: ${expected_file}" >&2
  exit 1
fi

./scripts/bootstrap.sh

compose=(docker compose --env-file .secrets/sandbox.env -f "${compose_file}")
for extra in "$@"; do
  compose+=(-f "${extra}")
done
compose+=(--profile "${profile}")

actual="$("${compose[@]}" config --services | sort | tr -d '\r')"
expected="$(grep -vE '^[[:space:]]*(#|$)' "${expected_file}" | sort | tr -d '\r')"

if [[ "${actual}" != "${expected}" ]]; then
  echo "service graph for profile ${profile} does not match ${expected_file}" >&2
  echo "expected:" >&2
  echo "${expected}" >&2
  echo "actual:" >&2
  echo "${actual}" >&2
  exit 1
fi

"${compose[@]}" config --format json | node --input-type=module -e '
import { readFileSync } from "node:fs";

const cfg = JSON.parse(readFileSync(0, "utf8"));
const extras = [];
let has3000 = false;

for (const [name, svc] of Object.entries(cfg.services ?? {})) {
  const ports = svc && typeof svc === "object" && "ports" in svc ? svc.ports : undefined;
  if (!Array.isArray(ports)) continue;
  for (const port of ports) {
    if (!port || typeof port !== "object") continue;
    const published = "published" in port && port.published != null ? String(port.published) : "";
    if (!published) continue;
    if (published === "3000") {
      has3000 = true;
      continue;
    }
    extras.push(`${name} publishes ${published}`);
  }
}

if (extras.length > 0) {
  console.error(extras.join("\n"));
  process.exit(1);
}
if (!has3000) {
  console.error("no service publishes host port 3000");
  process.exit(1);
}
'

echo "profile ${profile}: services match, only port 3000 is published"
