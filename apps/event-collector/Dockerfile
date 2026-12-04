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
COPY apps/event-collector apps/event-collector
RUN pnpm --filter @arena-quest/event-collector build

# The build is one file with everything in it, so nothing else is copied.
FROM node:26.13.0-alpine@sha256:8996bb5821d62a8fd9bb27c1cb07462f3fdce6e47d640c6a881ead0b064ce216
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8090
COPY --from=build /app/apps/event-collector/dist ./dist
USER node
# 8090: events. 9101: metrics and fault switches, for the sandbox itself.
EXPOSE 8090 9101
HEALTHCHECK --interval=5s --timeout=3s --retries=20 --start-period=5s \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8090) + '/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
