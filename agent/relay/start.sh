#!/bin/sh
# Start script of a relay: writes nginx's configuration for RELAY_UPSTREAM and RELAY_PATH, then starts nginx.
set -eu
. /etc/relay/config-lib.sh

require RELAY_UPSTREAM RELAY_PATH
upstream_host=${RELAY_UPSTREAM%:*}
upstream_port=${RELAY_UPSTREAM##*:}
case "$upstream_host" in
  "" | "$RELAY_UPSTREAM" | *[!A-Za-z0-9_.-]*) die "RELAY_UPSTREAM must be host:port, such as poii-api-internal:3001" ;;
esac
case "$upstream_port" in
  "" | *[!0-9]*) die "RELAY_UPSTREAM must be host:port, such as poii-api-internal:3001" ;;
esac
case "$RELAY_PATH" in
  /*) ;;
  *) die "RELAY_PATH must start with /" ;;
esac
case "$RELAY_PATH" in
  *[!A-Za-z0-9/_.-]*) die "RELAY_PATH may hold only letters, digits, '/', '_', '.' and '-'" ;;
esac

mkdir -p /tmp/rendered
render /etc/relay/nginx.conf.tmpl /tmp/rendered/nginx.conf
if [ "${1:-}" = "check-config" ]; then
  exec nginx -t -c /tmp/rendered/nginx.conf
fi
exec nginx -c /tmp/rendered/nginx.conf -g 'daemon off;'
