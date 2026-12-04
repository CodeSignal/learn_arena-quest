#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "usage: $0 <compose-project-name>" >&2
  exit 2
fi

project="$1"
ids="$(docker ps --filter "label=com.docker.compose.project=${project}" --format '{{.ID}}')"
if [[ -z "${ids}" ]]; then
  echo "no running containers for project ${project}" >&2
  exit 1
fi

# Settle time before sampling.
sleep 8

echo "project=${project}"
echo "sampled_at_utc=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}\t{{.MemPerc}}' ${ids}

echo
echo "published_ports (must be 3000 only):"
docker ps --filter "label=com.docker.compose.project=${project}" --format '{{.Names}} {{.Ports}}'
