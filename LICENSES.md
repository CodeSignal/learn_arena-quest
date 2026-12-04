# Third-party licenses

Licenses of software we pin or plan to pin. The Arena Quest LiveOps Academy source is Elastic License 2.0. See [LICENSE.md](LICENSE.md).

Versions and image digests live in [docs/technology-decisions.md](docs/technology-decisions.md).

## Runtime and build

| Component | License | Source |
|---|---|---|
| Node.js | MIT | https://github.com/nodejs/node |
| pnpm | MIT | https://github.com/pnpm/pnpm |
| TypeScript | Apache-2.0 | https://github.com/microsoft/TypeScript |
| Vite | MIT | https://github.com/vitejs/vite |
| Vitest | MIT | https://github.com/vitest-dev/vitest |
| Playwright | Apache-2.0 | https://github.com/microsoft/playwright |
| Excalibur.js | BSD-2-Clause | https://github.com/excaliburjs/Excalibur |
| ESLint | MIT | https://github.com/eslint/eslint |
| typescript-eslint | MIT | https://github.com/typescript-eslint/typescript-eslint |
| Prettier | MIT | https://github.com/prettier/prettier |
| Gitleaks | MIT | https://github.com/gitleaks/gitleaks |
| `@growthbook/growthbook` | MIT | https://github.com/growthbook/growthbook |
| `postgres` (Postgres.js) | Unlicense | https://github.com/porsager/postgres |

## Vendor images used in feasibility spikes

| Component | License | Notes |
|---|---|---|
| NGINX | BSD-2-Clause | https://nginx.org/LICENSE |
| Nakama | Apache-2.0 | https://github.com/heroiclabs/nakama |
| PostgreSQL | PostgreSQL License | Permissive, similar to BSD/MIT |
| CockroachDB | BSL 1.1 (core), CCL (enterprise) | BSL until the change date; teaching use is allowed. Spike evidence only. |
| GrowthBook (community image) | MIT | Some repo directories use a commercial GrowthBook Enterprise License. We use the community image only. |
| MongoDB | SSPL-1.0 | Offering Mongo as a hosted service to third parties has source-disclosure terms. Legal review should confirm before shipping Mongo in a hosted product. |
| Grafana OSS | AGPLv3 | Image `grafana/grafana` (OSS). AGPL network-use terms apply if we modify and serve Grafana. |
| Prometheus | Apache-2.0 | https://github.com/prometheus/prometheus |
| Loki | AGPLv3 | Image `grafana/loki`. Run unmodified; the same AGPL note as Grafana applies. |
| Fluent Bit | Apache-2.0 | https://github.com/fluent/fluent-bit. Reads the services' log files and sends them to Loki. |

## Images not yet used or spiked

| Component | License | Notes |
|---|---|---|
| NATS JetStream | Apache-2.0 | |
| OneUptime | — | Deferred. No license or version recorded. |

## Redistribution

Images are pulled at `make up` / spike time. npm licenses for the workspace are in `pnpm-lock.yaml`.

## Vendored

| Component | Version | License | Notes |
| --- | --- | --- | --- |
| CodeSignal bespoke design system | git submodule at `design-system/` | Elastic License 2.0 | Not copied into this repository. `scripts/vendor-design-system.js` copies the tokens, four components, and three font files in use into the build. |
