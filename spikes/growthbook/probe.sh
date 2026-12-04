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

ui_code="$(curl -sS -o /tmp/gb-ui.html -w '%{http_code}' "${base}/growthbook/")"
require_http growthbook_ui "${ui_code}"

asset_path="$(grep -oE '/_next/static/[^"]+' /tmp/gb-ui.html | head -n 1 || true)"
if [[ -z "${asset_path}" ]]; then
  echo "growthbook html has no /_next/ asset" >&2
  exit 1
fi
asset_code="$(curl -sS -o /dev/null -w '%{http_code}' "${base}${asset_path}")"
require_http next_asset "${asset_code}"

init_code="$(curl -sS -o /tmp/gb-init.json -w '%{http_code}' "${base}/api/init")"
require_http api_init "${init_code}"
node --input-type=module - <<'EOF'
import { readFileSync } from 'node:fs';
const body = JSON.parse(readFileSync('/tmp/gb-init.json', 'utf8'));
if (body.telemetry !== 'disable' || body.cloud !== false) {
  console.error(`api_init_body=${JSON.stringify(body)}`);
  process.exit(1);
}
console.log('telemetry=disable cloud=false');
EOF

export GB_EMAIL GB_PASSWORD GB_NAME GB_COMPANY
node --input-type=module - <<'EOF'
const api = 'http://127.0.0.1:3000/growthbook-api';
const email = process.env.GB_EMAIL;
const password = process.env.GB_PASSWORD;
const name = process.env.GB_NAME;
const companyname = process.env.GB_COMPANY;

async function read(res) {
  const text = await res.text();
  let body = text;
  try { body = JSON.parse(text); } catch { /* keep text */ }
  return { ok: res.ok, status: res.status, body };
}

async function post(path, payload, headers = {}) {
  return read(await fetch(`${api}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(payload),
  }));
}

async function get(path, headers = {}) {
  return read(await fetch(`${api}${path}`, { headers }));
}

const orgs = await get('/auth/hasorgs');
if (!orgs.ok) {
  console.error(`hasorgs=${orgs.status} ${JSON.stringify(orgs.body)}`);
  process.exit(1);
}

let auth;
if (orgs.body.hasOrganizations) {
  auth = await post('/auth/login', { email, password });
} else {
  auth = await post('/auth/firsttime', { email, name, password, companyname });
}
if (!auth.ok || !auth.body.token) {
  console.error(`auth=${auth.status} ${JSON.stringify(auth.body)}`);
  process.exit(1);
}
const token = auth.body.token;
console.log('auth=ok');

const userRes = await get('/user', { Authorization: `Bearer ${token}` });
const orgId = userRes.body?.organizations?.[0]?.id;
if (!userRes.ok || !orgId) {
  console.error(`user=${userRes.status} ${JSON.stringify(userRes.body).slice(0, 400)}`);
  process.exit(1);
}
const headers = {
  Authorization: `Bearer ${token}`,
  'X-Organization': orgId,
};
console.log('organization=ok');

const existing = await get('/feature/arena.double_coins', headers);
if (!existing.ok) {
  const created = await post('/feature', {
    id: 'arena.double_coins',
    valueType: 'boolean',
    defaultValue: 'true',
    environmentSettings: { production: { enabled: true, rules: [] } },
  }, headers);
  if (!created.ok) {
    console.error(`feature=${created.status} ${JSON.stringify(created.body)}`);
    process.exit(1);
  }
}
console.log('feature=arena.double_coins');

const sdks = await get('/sdk-connections', headers);
const list = sdks.body?.connections || sdks.body?.sdkConnections || [];
let sdkKey = list.find((c) => c.name === 'spike-js')?.key;
if (!sdkKey) {
  const created = await post('/sdk-connections', {
    name: 'spike-js',
    environment: 'production',
    languages: ['javascript'],
    projects: [],
  }, headers);
  sdkKey = created.body?.connection?.key;
  if (!created.ok || !sdkKey) {
    console.error(`sdk=${created.status} ${JSON.stringify(created.body)}`);
    process.exit(1);
  }
}
console.log(`sdk=${sdkKey}`);

const features = await get(`/api/features/${sdkKey}`);
const flag = features.body?.features?.['arena.double_coins'];
if (!features.ok || flag?.defaultValue !== true) {
  console.error(`eval=${features.status} ${JSON.stringify(features.body).slice(0, 400)}`);
  process.exit(1);
}
console.log('flag_eval=true');
EOF
