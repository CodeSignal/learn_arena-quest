#!/usr/bin/env bash
set -euo pipefail

dir="$(cd "$(dirname "$0")" && pwd)"
docker compose -f "${dir}/compose.yml" down -v
