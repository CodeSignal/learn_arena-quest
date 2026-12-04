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
COPY packages packages
COPY apps/game apps/game
COPY apps/workspace apps/workspace
COPY design-system design-system
COPY scripts/vendor-design-system.js scripts/vendor-design-system.js
COPY snapshots snapshots
RUN pnpm --filter @arena-quest/game --filter @arena-quest/workspace build
# Earlier versions of the game. Each is a standalone project, built on its own.
RUN pnpm --filter arena-quest-blank --filter arena-quest-player --filter arena-quest-playable build

FROM nginx:1.30.6-alpine@sha256:583b7f2fce1cdb8da5ad5c39ebd3c33b98b87d493190e548bdee1fa8c619c311
# Every version is in the image. GAME_VERSION picks the one served at / when
# the container starts (see select-version.sh), so switching needs no rebuild.
RUN rm -rf /usr/share/nginx/html
COPY --from=build /app/apps/workspace/dist /usr/share/nginx/versions/final
COPY --from=build /app/apps/game/dist /usr/share/nginx/versions/final/game
COPY --from=build /app/snapshots/blank/dist /usr/share/nginx/versions/blank
COPY --from=build /app/snapshots/player/dist /usr/share/nginx/versions/player
COPY --from=build /app/snapshots/playable/dist /usr/share/nginx/versions/playable
COPY --chmod=755 infrastructure/nginx/select-version.sh /docker-entrypoint.d/15-select-version.sh
COPY --chmod=755 infrastructure/nginx/prepare-proxy.sh /docker-entrypoint.d/20-prepare-proxy.sh
COPY infrastructure/nginx/snippets /etc/nginx/snippets
COPY infrastructure/nginx/tool-hooks /usr/share/nginx/tool-hooks
COPY infrastructure/nginx/nginx.conf /etc/nginx/nginx.conf.template
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=3s --retries=20 --start-period=5s \
  CMD wget -qO- "http://127.0.0.1:${INGRESS_PORT:-3000}/healthz" | grep -q ok
