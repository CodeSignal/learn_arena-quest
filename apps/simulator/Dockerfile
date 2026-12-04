# Only the files pnpm needs to resolve dependencies, so the install below is
# reused until a package.json or the lockfile changes.
FROM node:26.13.0-alpine@sha256:8996bb5821d62a8fd9bb27c1cb07462f3fdce6e47d640c6a881ead0b064ce216 AS manifests
WORKDIR /src
COPY . .
RUN mkdir /manifests && \
    cp package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc /manifests/ && \
    find apps packages snapshots -name package.json -not -path '*/node_modules/*' \
      -exec sh -c 'mkdir -p "/manifests/$(dirname "$1")" && cp "$1" "/manifests/$1"' _ {} \;

FROM node:26.13.0-alpine@sha256:8996bb5821d62a8fd9bb27c1cb07462f3fdce6e47d640c6a881ead0b064ce216 AS build
WORKDIR /app
RUN npm install -g pnpm@12.16.1
COPY --from=manifests /manifests ./
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages/contracts packages/contracts
COPY packages/game-core packages/game-core
COPY apps/simulator apps/simulator
RUN pnpm --filter @arena-quest/simulator build

# The command is one file with everything in it. The baseline dataset is
# copied in ready-made: generating it takes minutes, loading it takes seconds.
FROM node:26.13.0-alpine@sha256:8996bb5821d62a8fd9bb27c1cb07462f3fdce6e47d640c6a881ead0b064ce216
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/apps/simulator/dist ./dist
COPY infrastructure/datasets/baseline /data/baseline
USER node
ENTRYPOINT ["node", "dist/cli.js"]
CMD ["load", "--from", "/data/baseline"]
