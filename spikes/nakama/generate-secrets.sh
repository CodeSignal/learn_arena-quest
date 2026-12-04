#!/usr/bin/env bash
set -euo pipefail

dir="$(cd "$(dirname "$0")" && pwd)"
secrets_dir="${dir}/.secrets"
env_file="${secrets_dir}/spike.env"

mkdir -p "${secrets_dir}"
chmod 700 "${secrets_dir}"

if [[ ! -f "${env_file}" ]]; then
  umask 077
  cat > "${env_file}" <<EOF
NAKAMA_CONSOLE_USERNAME=admin
NAKAMA_CONSOLE_PASSWORD=$(openssl rand -base64 24 | tr -d '/+=\n' | head -c 24)
NAKAMA_SOCKET_SERVER_KEY=$(openssl rand -hex 16)
POSTGRES_USER=nakama
POSTGRES_PASSWORD=$(openssl rand -hex 16)
POSTGRES_DB=nakama
EOF
  echo "wrote ${env_file}"
else
  echo "using existing secrets at ${env_file}"
fi

append_missing() {
  local key="$1"
  local value="$2"
  if ! grep -q "^${key}=" "${env_file}"; then
    printf '%s=%s\n' "${key}" "${value}" >> "${env_file}"
  fi
}

append_missing NAKAMA_SESSION_ENCRYPTION_KEY "$(openssl rand -hex 16)"
append_missing NAKAMA_SESSION_REFRESH_ENCRYPTION_KEY "$(openssl rand -hex 16)"
append_missing NAKAMA_RUNTIME_HTTP_KEY "$(openssl rand -hex 16)"
