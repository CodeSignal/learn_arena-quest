# A stand-in for a workspace that can only run programs.
#
# Some places give a sandbox one workspace with Node in it and run the tools
# (PostgreSQL, Grafana, GrowthBook and so on) as containers beside it. There,
# the sandbox's own programs come as one archive that the workspace downloads
# and starts. This image does the same on a plain Node image, so
# `make up TOPOLOGY=workspace` proves the archive works (docs/single-host.md).

# Builds everything and packs the archive, exactly as a release does.
FROM node:26.13.0-alpine@sha256:8996bb5821d62a8fd9bb27c1cb07462f3fdce6e47d640c6a881ead0b064ce216 AS pack
WORKDIR /app
RUN npm install -g pnpm@12.16.1
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm build && node scripts/pack-workspace.js /release

# The workspace: an older Node than the one the code is built with, and
# nothing of ours installed. Only the archive goes in.
FROM node:22.13.1-bookworm
COPY --from=pack /release/arena-quest-workspace.tar.gz /tmp/
RUN mkdir /workspace && tar -xzf /tmp/arena-quest-workspace.tar.gz -C /workspace && \
    chown -R node:node /workspace && rm /tmp/arena-quest-workspace.tar.gz
USER node
WORKDIR /workspace/arena-quest
EXPOSE 3000
CMD ["node", "start.mjs"]
