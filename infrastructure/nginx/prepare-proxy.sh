#!/bin/sh
# Writes the proxy settings that depend on the environment.
set -eu

# The host a service is on: its own <NAME>_HOST, else SINGLE_HOST, else its name.
host() {
  eval "value=\${$1:-}"
  printf '%s' "${value:-${SINGLE_HOST:-$2}}"
}

# 1. The Nakama server key. Nakama expects it on sign-in requests; the proxy
#    adds it there, so it is never sent to or stored in the browser.
if [ -n "${NAKAMA_SERVER_KEY:-}" ]; then
  basic="$(printf '%s:' "${NAKAMA_SERVER_KEY}" | base64 | tr -d '\n')"
  printf 'proxy_set_header Authorization "Basic %s";\n' "${basic}" >/tmp/nakama-auth.conf
else
  : >/tmp/nakama-auth.conf
fi
chmod 600 /tmp/nakama-auth.conf

# 2. Who may show the admin tools in a frame. 'self' means only pages from this
#    same address. A hosted sandbox that itself sits inside another site's
#    frame must add that site, for example: FRAME_ANCESTORS="'self' https://example.com"
ancestors="${FRAME_ANCESTORS:-'self'}"
case "${ancestors}" in
  *[\"\;\\]*)
    echo "FRAME_ANCESTORS contains characters that are not allowed" >&2
    exit 1
    ;;
esac
printf 'add_header Content-Security-Policy "frame-ancestors %s; default-src '"'self' 'unsafe-inline' 'unsafe-eval' data: blob:"'" always;\n' \
  "${ancestors}" >/tmp/tool-security.conf

# 3. Automatic sign-in to Grafana. Grafana trusts this header (and only when
#    AUTO_SIGN_IN is on, see the Compose file) to say who is signed in. The
#    proxy always sets it, to the administrator or to nothing, so a value sent
#    by a browser never reaches Grafana.
grafana_user=""
if [ "${AUTO_SIGN_IN:-true}" != "false" ]; then
  grafana_user="${GRAFANA_ADMIN_USER:-}"
fi
case "${grafana_user}" in
  *[!A-Za-z0-9._@-]*)
    echo "GRAFANA_ADMIN_USER contains characters that are not allowed" >&2
    exit 1
    ;;
esac
printf 'proxy_set_header X-WEBAUTH-USER "%s";\n' "${grafana_user}" >/tmp/grafana-auth.conf

# 4. With the observability services running, requests are also sent to the
#    log shipper as JSON, over syslog. Nothing is shared between containers
#    but the network.
if [ "${OBSERVABILITY:-false}" = "true" ]; then
  printf 'access_log syslog:server=%s:5140,tag=ingress,nohostname arena_json if=$loggable;\n' \
    "$(host LOG_SHIPPER_HOST log-shipper)" >/tmp/access-log-file.conf
else
  : >/tmp/access-log-file.conf
fi

# 5. The game. By default the built game in this image. When GAME_UPSTREAM
#    names a development server (for example http://127.0.0.1:5173), requests
#    for /game/ go there instead, so the game being edited is the one shown.
case "${GAME_UPSTREAM:-}" in
  '')
    printf 'try_files $uri $uri/ /game/index.html =404;\n' >/tmp/game-location.conf
    ;;
  *[!A-Za-z0-9.:/_-]*)
    echo "GAME_UPSTREAM contains characters that are not allowed" >&2
    exit 1
    ;;
  http://*)
    {
      printf 'proxy_pass %s;\n' "${GAME_UPSTREAM}"
      printf 'include /etc/nginx/snippets/proxy.conf;\n'
    } >/tmp/game-location.conf
    ;;
  *)
    echo "GAME_UPSTREAM must start with http://" >&2
    exit 1
    ;;
esac

# 6. GrowthBook's own idea of its address. It was started with PUBLIC_ORIGIN;
#    the proxy replaces that, in the one answer where GrowthBook tells its
#    pages where it is, with the address the browser is really using.
origin="${PUBLIC_ORIGIN:-http://localhost:3000}"
case "${origin}" in
  *[!A-Za-z0-9.:/_-]*)
    echo "PUBLIC_ORIGIN contains characters that are not allowed" >&2
    exit 1
    ;;
esac
{
  # The answer has to arrive uncompressed to be changed.
  printf 'proxy_set_header Accept-Encoding "";\n'
  printf 'sub_filter_types application/json;\n'
  printf 'sub_filter_once on;\n'
  printf "sub_filter '\"appOrigin\":\"%s/growthbook\"' '\"appOrigin\":\"\$page_origin/growthbook\"';\n" "${origin}"
  printf "sub_filter '\"apiHost\":\"%s/growthbook-api\"' '\"apiHost\":\"\$page_origin/growthbook-api\"';\n" "${origin}"
} >/tmp/growthbook-address.conf

# 7. Where the services are. In Docker Compose each has its own name. Where
#    everything shares one host (SINGLE_HOST=127.0.0.1) they differ only by
#    port. A <NAME>_HOST variable overrides either for one service.
sed \
  -e "s|@INGRESS_PORT@|${INGRESS_PORT:-3000}|g" \
  -e "s|@WORKSPACE_API@|$(host WORKSPACE_API_HOST workspace-api):8080|g" \
  -e "s|@NAKAMA_API@|$(host NAKAMA_HOST nakama):7350|g" \
  -e "s|@NAKAMA_CONSOLE@|$(host NAKAMA_HOST nakama):7351|g" \
  -e "s|@EVENT_COLLECTOR@|$(host EVENT_COLLECTOR_HOST event-collector):8090|g" \
  -e "s|@GROWTHBOOK_APP@|$(host GROWTHBOOK_HOST growthbook):3200|g" \
  -e "s|@GROWTHBOOK_API@|$(host GROWTHBOOK_HOST growthbook):3210|g" \
  -e "s|@GRAFANA@|$(host GRAFANA_HOST grafana):3001|g" \
  /etc/nginx/nginx.conf.template >/etc/nginx/nginx.conf
