#!/usr/bin/env bash
set -euo pipefail

dir="$(cd "$(dirname "$0")" && pwd)"
env_file="${dir}/.secrets/spike.env"
base="http://127.0.0.1:3000"

if [[ ! -f "${env_file}" ]]; then
  echo "missing ${env_file}; run up.sh first" >&2
  exit 1
fi

# shellcheck disable=SC1090
source "${env_file}"

require_http() {
  local label="$1"
  local code="$2"
  if [[ "${code}" != "200" ]]; then
    echo "${label} failed: http=${code}" >&2
    exit 1
  fi
  echo "${label}=ok"
}

health="$(curl -fsS "${base}/healthz")"
if [[ "${health}" != "ok" ]]; then
  echo "healthz failed: ${health}" >&2
  exit 1
fi
echo "healthz=ok"

login_page="$(curl -sS -o /tmp/grafana-login.html -w '%{http_code}' "${base}/grafana/login")"
require_http login_page "${login_page}"

deep="$(curl -sS -o /tmp/grafana-deep.html -w '%{http_code}' "${base}/grafana/d/spike-kpi/spike-kpi")"
if [[ "${deep}" != "200" && "${deep}" != "302" ]]; then
  echo "deep_link failed: http=${deep}" >&2
  exit 1
fi
echo "deep_link_http=${deep}"

login_code="$(curl -sS -o /tmp/grafana-login.json -w '%{http_code}' -X POST "${base}/grafana/login" \
  -H 'Content-Type: application/json' \
  -d "{\"user\":\"${GF_SECURITY_ADMIN_USER}\",\"password\":\"${GF_SECURITY_ADMIN_PASSWORD}\"}" \
  -c /tmp/grafana-cookies.txt)"
require_http login "${login_code}"
node --input-type=module - <<'EOF'
import { readFileSync } from 'node:fs';
const body = JSON.parse(readFileSync('/tmp/grafana-login.json', 'utf8'));
if (body.message !== 'Logged in') {
  console.error(`login_body=${JSON.stringify(body)}`);
  process.exit(1);
}
console.log('login_message=Logged in');
EOF

authed_deep="$(curl -sS -b /tmp/grafana-cookies.txt -o /tmp/grafana-deep-authed.html -w '%{http_code}' \
  "${base}/grafana/d/spike-kpi/spike-kpi")"
require_http deep_link_authed "${authed_deep}"

dash="$(curl -sS -b /tmp/grafana-cookies.txt -o /tmp/grafana-dash.json -w '%{http_code}' \
  "${base}/grafana/api/dashboards/uid/spike-kpi")"
require_http dashboard_api "${dash}"

query_code="$(curl -sS -b /tmp/grafana-cookies.txt -o /tmp/grafana-query.json -w '%{http_code}' \
  -X POST "${base}/grafana/api/ds/query" \
  -H 'Content-Type: application/json' \
  -d '{"from":"now-6h","to":"now","queries":[{"refId":"A","datasource":{"type":"grafana-postgresql-datasource","uid":"telemetry-pg"},"rawSql":"SELECT value FROM spike_kpi WHERE name = '"'"'dau'"'"'","format":"table"}]}')"
require_http dau_query "${query_code}"
node --input-type=module - <<'EOF'
import { readFileSync } from 'node:fs';
const body = JSON.parse(readFileSync('/tmp/grafana-query.json', 'utf8'));
const frame = body.results?.A?.frames?.[0];
const values = frame?.data?.values?.[0] ?? [];
if (!values.includes(42) && !values.includes('42')) {
  console.error(`dau_query_body=${JSON.stringify(body).slice(0, 400)}`);
  process.exit(1);
}
console.log('seeded_dau=42');
EOF
