#!/usr/bin/env bash
set -euo pipefail

dir="$(cd "$(dirname "$0")" && pwd)"
secrets_dir="${dir}/.secrets"
env_file="${secrets_dir}/spike.env"
ds_file="${secrets_dir}/datasources.yml"

mkdir -p "${secrets_dir}"
chmod 700 "${secrets_dir}"

if [[ -f "${env_file}" ]]; then
  echo "using existing secrets at ${env_file}"
else
  pg_password="$(openssl rand -hex 16)"
  admin_password="$(openssl rand -base64 18 | tr -d '/+=\n' | head -c 20)"
  umask 077
  cat > "${env_file}" <<EOF
POSTGRES_USER=grafana
POSTGRES_PASSWORD=${pg_password}
POSTGRES_DB=telemetry
GF_SECURITY_ADMIN_USER=admin
GF_SECURITY_ADMIN_PASSWORD=${admin_password}
GF_SERVER_ROOT_URL=http://localhost:3000/grafana/
GF_SERVER_SERVE_FROM_SUB_PATH=true
GF_USERS_ALLOW_SIGN_UP=false
GF_ANALYTICS_REPORTING_ENABLED=false
GF_ANALYTICS_CHECK_FOR_UPDATES=false
GF_ANALYTICS_FEEDBACK_LINKS_ENABLED=false
GF_PLUGINS_PREINSTALL_DISABLED=true
GF_PLUGINS_PLUGIN_ADMIN_ENABLED=false
EOF
  echo "wrote ${env_file}"
fi

# Rewrite the datasource to match the current password.
# shellcheck disable=SC1090
source "${env_file}"
umask 077
cat > "${ds_file}" <<EOF
apiVersion: 1
datasources:
  - name: Telemetry
    uid: telemetry-pg
    type: postgres
    access: proxy
    isDefault: true
    url: postgres:5432
    user: ${POSTGRES_USER}
    secureJsonData:
      password: ${POSTGRES_PASSWORD}
    jsonData:
      database: ${POSTGRES_DB}
      sslmode: disable
      postgresVersion: 1600
EOF
echo "wrote ${ds_file}"
