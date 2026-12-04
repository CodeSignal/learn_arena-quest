#!/bin/sh
# Chooses which version of the game this container serves at /.
# GAME_VERSION is one of the folders under /usr/share/nginx/versions:
# blank, player, playable, or final (the default).
set -eu

version="${GAME_VERSION:-final}"
versions="/usr/share/nginx/versions"

case "${version}" in
  *[!a-z0-9-]* | '')
    echo "GAME_VERSION='${version}' is not a valid version name" >&2
    exit 1
    ;;
esac
if [ ! -d "${versions}/${version}" ]; then
  echo "GAME_VERSION='${version}' is unknown. Choose one of: $(ls "${versions}" | tr '\n' ' ')" >&2
  exit 1
fi

ln -sfn "${versions}/${version}" /usr/share/nginx/html
printf '%s\n' "${version}" >/tmp/game-version
echo "serving game version: ${version}"
