#!/usr/bin/env bash
# Checks that the baseline dataset loaded in the running stack gives, through
# SQL, exactly the numbers its manifest lists. Needs a profile with the event
# collector running: analytics, experiments, or full.
set -euo pipefail

profile="${1:-analytics}"
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "${root}"

manifest="infrastructure/datasets/baseline/manifest.json"
actual="$(make -s sql PROFILE="${profile}" FILE=scripts/verify-dataset.sql)"
node scripts/compare-dataset.js "${manifest}" <<<"${actual}"
