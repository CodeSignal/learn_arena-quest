# Stage 0 feasibility spikes

Throwaway Compose stacks that retire routing, license, and memory unknowns. Only NGINX publishes host port **3000**. Durable conclusions live in [docs/technology-decisions.md](../docs/technology-decisions.md) and [docs/port-routing.md](../docs/port-routing.md).

## Prerequisites

- Docker and Docker Compose
- `openssl` (for per-run secrets)
- `curl` and Node 26+ (for the Nakama and GrowthBook probes)

## Shared rules

- Generate secrets with each spike's `generate-secrets.sh`. Files land in a gitignored `.secrets/` directory.
- Never add `ports` on anything except the `nginx` service.
- Pin image tags. After a successful run, record the image digest in the decision doc.

## Commands

```bash
# Nakama (CockroachDB, then PostgreSQL)
spikes/nakama/up.sh cockroach
spikes/measure-memory.sh spike-nakama-crdb
spikes/nakama/probe.sh
spikes/nakama/down.sh cockroach

spikes/nakama/up.sh postgres
spikes/measure-memory.sh spike-nakama-pg
spikes/nakama/probe.sh
spikes/nakama/down.sh postgres

# GrowthBook (strip is the working proxy)
spikes/growthbook/up.sh strip
spikes/measure-memory.sh spike-growthbook
spikes/growthbook/probe.sh
spikes/growthbook/down.sh

# Grafana
spikes/grafana/up.sh
spikes/measure-memory.sh spike-grafana
spikes/grafana/probe.sh
spikes/grafana/down.sh
```

Each `up.sh` prints `http://localhost:3000` and the paths to try in a browser.

GrowthBook routing variants: `spikes/growthbook/up.sh native|strip|root`. The working variant is `strip` (application-aware proxy plus leftover `/`).

## Outcomes (2026-11-05)

| Spike | Verdict | Idle RSS (Docker Desktop, ~11 GB VM) |
|---|---|---|
| Nakama + CockroachDB | API/WS work. Console needs leftover `/`. | ~682 MiB |
| Nakama + PostgreSQL | Same behavior. Teaching DB pin. | ~63 MiB |
| GrowthBook + Mongo | Native subpath fails. Strip + leftover `/` works. | ~1.33 GB |
| Grafana + PostgreSQL | Official subpath works. | ~380 MiB |

JS runtime for Nakama requires `modules/index.js`. Do not commit `.secrets/`.
