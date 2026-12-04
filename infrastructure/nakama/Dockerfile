# Nakama with Arena Quest's server module compiled in.
FROM node:26.13.0-alpine@sha256:8996bb5821d62a8fd9bb27c1cb07462f3fdce6e47d640c6a881ead0b064ce216 AS build
WORKDIR /app
RUN npm install -g typescript@7.0.2
COPY packages/nakama-runtime/tsconfig.json ./
COPY packages/nakama-runtime/src src
# Each file compiles on its own. Nakama loads one file, so they are joined in
# the order of their names.
RUN tsc -p . && cat build/[0-9]*.js > build/index.js

FROM heroiclabs/nakama:3.42.0
COPY --from=build /app/build/index.js /nakama/data/modules/index.js
COPY --chmod=755 infrastructure/nakama/start.sh /nakama/start.sh
ENTRYPOINT ["/nakama/start.sh"]
