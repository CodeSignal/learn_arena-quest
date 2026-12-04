#!/usr/bin/env bash
set -euo pipefail

dir="$(cd "$(dirname "$0")" && pwd)"
secrets_dir="${dir}/.secrets"
env_file="${secrets_dir}/spike.env"

mkdir -p "${secrets_dir}"
chmod 700 "${secrets_dir}"

if [[ ! -f "${env_file}" ]]; then
  mongo_user="growthbook"
  mongo_password="$(openssl rand -hex 16)"
  mongo_db="growthbook"
  umask 077
  cat > "${env_file}" <<EOF
MONGO_INITDB_ROOT_USERNAME=${mongo_user}
MONGO_INITDB_ROOT_PASSWORD=${mongo_password}
MONGODB_URI=mongodb://${mongo_user}:${mongo_password}@mongo:27017/${mongo_db}?authSource=admin
JWT_SECRET=$(openssl rand -hex 32)
ENCRYPTION_KEY=$(openssl rand -hex 32)
DISABLE_TELEMETRY=1
NODE_ENV=production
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

append_missing GB_EMAIL spike@localhost.local
append_missing GB_PASSWORD "$(openssl rand -base64 18 | tr -d '/+=\n' | head -c 20)"
append_missing GB_NAME SpikeAdmin
append_missing GB_COMPANY ArenaQuest
