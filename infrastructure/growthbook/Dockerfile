# One-off job that prepares GrowthBook for the game. See setup.mjs.
FROM node:26.13.0-alpine@sha256:8996bb5821d62a8fd9bb27c1cb07462f3fdce6e47d640c6a881ead0b064ce216
WORKDIR /setup
COPY infrastructure/growthbook/setup.mjs ./setup.mjs
CMD ["node", "setup.mjs"]
