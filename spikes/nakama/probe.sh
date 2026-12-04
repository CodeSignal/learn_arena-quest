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

health="$(curl -fsS "${base}/healthz")"
if [[ "${health}" != "ok" ]]; then
  echo "healthz failed: ${health}" >&2
  exit 1
fi
echo "healthz=ok"

basic="$(printf '%s:' "${NAKAMA_SOCKET_SERVER_KEY}" | base64 | tr -d '\n')"
auth_json="$(curl -fsS -X POST "${base}/api/nakama/v2/account/authenticate/device" \
  -H "Authorization: Basic ${basic}" \
  -H "Content-Type: application/json" \
  -d '{"id":"spike-device-001"}')"

token="$(node -e 'const j=JSON.parse(process.argv[1]); if(!j.token) process.exit(2); process.stdout.write(j.token)' "${auth_json}")"
echo "authenticate=ok"

rpc_json="$(curl -fsS -X POST "${base}/api/nakama/v2/rpc/hello?unwrap" \
  -H "Authorization: Bearer ${token}" \
  -H "Content-Type: application/json" \
  -d '{}')"
echo "rpc=${rpc_json}"

node --input-type=module - "${token}" <<'EOF'
const token = process.argv[2];
const url = `ws://127.0.0.1:3000/api/nakama/ws?lang=en&status=true&token=${encodeURIComponent(token)}`;
const ws = new WebSocket(url);
const timer = setTimeout(() => {
  console.error('websocket=timeout');
  process.exit(1);
}, 5000);
ws.addEventListener('open', () => {
  clearTimeout(timer);
  console.log('websocket=ok');
  ws.close();
  process.exit(0);
});
ws.addEventListener('error', (event) => {
  clearTimeout(timer);
  console.error('websocket=error', event.message ?? event);
  process.exit(1);
});
EOF

console_status="$(curl -sS -o /tmp/nakama-console.html -w '%{http_code}' "${base}/nakama-console/")"
echo "console_http=${console_status}"
if grep -q -i 'nakama' /tmp/nakama-console.html; then
  echo "console_body_contains=nakama"
else
  echo "console_body_contains=missing"
fi
title="$(grep -o '<title>[^<]*</title>' /tmp/nakama-console.html || true)"
echo "console_title=${title:-none}"
