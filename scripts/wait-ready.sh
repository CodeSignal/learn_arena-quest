#!/usr/bin/env bash
# Waits until a started sandbox is fully set up, not only answering.
#
# `make up` returns once port 3000 answers. Some things take longer: the
# simulated players are loaded, and GrowthBook is given its experiment, by
# one-off jobs that run after the services start. This waits for everything
# the profile includes, asking only through port 3000:
#
#   ./scripts/wait-ready.sh <profile> [base URL]
set -euo pipefail

profile="${1:-game}"
base_url="${2:-http://localhost:3000}"
attempts="${READY_ATTEMPTS:-150}"
delay="${READY_DELAY_SECONDS:-2}"
root="$(cd "$(dirname "$0")/.." && pwd)"
manifest="${root}/infrastructure/datasets/baseline/manifest.json"

case "${profile}" in
  game) needs="" ;;
  backend) needs="nakama" ;;
  analytics) needs="grafana events dataset dashboards" ;;
  experiments) needs="nakama events dataset growthbook" ;;
  operations) needs="nakama grafana events dataset dashboards alerts" ;;
  full) needs="nakama grafana events dataset growthbook dashboards alerts" ;;
  *)
    echo "unknown profile ${profile}" >&2
    exit 2
    ;;
esac

# Grafana's set-up can only be seen signed in. Without the sandbox's settings
# file beside this script, those two checks are left out.
grafana_user=""
grafana_password=""
if [[ -f "${root}/.secrets/sandbox.env" ]]; then
  grafana_user="$(sed -n 's/^GRAFANA_ADMIN_USER=//p' "${root}/.secrets/sandbox.env")"
  grafana_password="$(sed -n 's/^GRAFANA_ADMIN_PASSWORD=//p' "${root}/.secrets/sandbox.env")"
fi

# Whether Grafana, asked as its administrator, has what is at this address.
in_grafana() {
  [[ -z "${grafana_user}" ]] ||
    curl -sf -o /dev/null -u "${grafana_user}:${grafana_password}" "${base_url}/grafana/api/$1"
}

# Prints what is still missing, one word each; nothing when all is ready.
missing() {
  local capabilities summary dashboards=yes alerts=yes
  case " ${needs} " in
    *" dashboards "*) in_grafana dashboards/uid/arena-live || dashboards=no ;;
  esac
  case " ${needs} " in
    *" alerts "*) in_grafana v1/provisioning/alert-rules/arena-rewards-failing || alerts=no ;;
  esac
  capabilities="$(curl -sf "${base_url}/workspace-api/capabilities" || echo '{}')"
  summary="{}"
  case " ${needs} " in
    *" dataset "*) summary="$(curl -sf "${base_url}/events-api/summary" || echo '{}')" ;;
  esac
  NEEDS="${needs}" DASHBOARDS="${dashboards}" ALERTS="${alerts}" CAPABILITIES="${capabilities}" SUMMARY="${summary}" MANIFEST="${manifest}" node -e '
    const fs = require("node:fs");
    const read = (text) => { try { return JSON.parse(text); } catch { return {}; } };
    const capabilities = read(process.env.CAPABILITIES);
    const summary = read(process.env.SUMMARY);
    const up = (id) => (capabilities.services ?? []).some((s) => s.id === id && s.available);
    const checks = {
      nakama: () => up("nakama"),
      grafana: () => up("grafana"),
      events: () => up("events"),
      growthbook: () => up("growthbook") && Boolean(capabilities.growthbook?.clientKey),
      dashboards: () => process.env.DASHBOARDS === "yes",
      alerts: () => process.env.ALERTS === "yes",
      dataset: () =>
        (summary.bySource?.simulator ?? 0) >=
        JSON.parse(fs.readFileSync(process.env.MANIFEST, "utf8")).totals.events,
    };
    const waiting = process.env.NEEDS.split(" ").filter((need) => need && !checks[need]());
    process.stdout.write(waiting.join(" "));
  '
}

for ((i = 1; i <= attempts; i++)); do
  waiting="$(missing)"
  if [[ -z "${waiting}" ]]; then
    echo "ready: ${profile}${needs:+ (${needs})}"
    exit 0
  fi
  sleep "${delay}"
done

echo "timed out waiting for: ${waiting}" >&2
exit 1
