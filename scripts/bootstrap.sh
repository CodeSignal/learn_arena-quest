#!/usr/bin/env bash
# Prepares a sandbox: fetches the design system and generates per-sandbox
# secrets into .secrets/sandbox.env (git-ignored). Safe to run repeatedly:
# existing values are kept, missing ones are added.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
secrets_dir="${root}/.secrets"
file="${secrets_dir}/sandbox.env"

# The design system is a git submodule. Fetch it on first use.
if [[ ! -f "${root}/design-system/colors/colors.css" ]]; then
  git -C "${root}" submodule update --init design-system
fi

mkdir -p "${secrets_dir}"
chmod 700 "${secrets_dir}"
umask 077
touch "${file}"

hex() {
  openssl rand -hex "$1"
}

add() {
  local key="$1"
  local value="$2"
  if ! grep -q "^${key}=" "${file}"; then
    printf '%s=%s\n' "${key}" "${value}" >>"${file}"
  fi
}

add WORKSPACE_SESSION_SECRET "$(hex 32)"

# PostgreSQL's administrator, and the database Nakama keeps its data in.
add POSTGRES_USER arena
add POSTGRES_PASSWORD "$(hex 16)"
add POSTGRES_DB arena

# The analytics database: one role writes gameplay events, the other may only read.
add ANALYTICS_DB analytics
add ANALYTICS_WRITER_USER analytics_writer
add ANALYTICS_WRITER_PASSWORD "$(hex 16)"
add ANALYTICS_READER_USER analytics_reader
add ANALYTICS_READER_PASSWORD "$(hex 16)"

# The game server sends this to the event collector with the events it reports.
add COLLECTOR_SERVER_KEY "$(hex 24)"

# Nakama
add NAKAMA_CONSOLE_USERNAME admin
add NAKAMA_CONSOLE_PASSWORD "$(hex 12)"
# Signs console sessions. With Nakama's built-in default, anyone could make one.
add NAKAMA_CONSOLE_SIGNING_KEY "$(hex 32)"
add NAKAMA_SERVER_KEY "$(hex 16)"
add NAKAMA_SESSION_ENCRYPTION_KEY "$(hex 16)"
add NAKAMA_SESSION_REFRESH_ENCRYPTION_KEY "$(hex 16)"
add NAKAMA_RUNTIME_HTTP_KEY "$(hex 16)"

# GrowthBook and its MongoDB
add GROWTHBOOK_MONGO_USER growthbook
add GROWTHBOOK_MONGO_PASSWORD "$(hex 16)"
add GROWTHBOOK_JWT_SECRET "$(hex 32)"
add GROWTHBOOK_ENCRYPTION_KEY "$(hex 32)"
add GROWTHBOOK_ADMIN_EMAIL admin@arena-quest.test
add GROWTHBOOK_ADMIN_PASSWORD "$(hex 12)"

# Grafana
add GRAFANA_ADMIN_USER admin
add GRAFANA_ADMIN_PASSWORD "$(hex 12)"
