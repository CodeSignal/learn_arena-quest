# One-off job that prepares Grafana for the sandbox. See setup.mjs.
FROM node:26.13.0-alpine@sha256:8996bb5821d62a8fd9bb27c1cb07462f3fdce6e47d640c6a881ead0b064ce216
WORKDIR /setup
COPY infrastructure/grafana/setup.mjs ./setup.mjs
COPY infrastructure/grafana/alerts.json ./alerts.json
COPY infrastructure/grafana/dashboards ./dashboards
USER node
CMD ["node", "setup.mjs"]
