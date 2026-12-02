#!/bin/sh
# Start script of the write gateway: writes nginx's configuration with the agents' basic-auth credentials from the
# environment, then starts nginx in the foreground.
set -eu
. /etc/write-gateway/config-lib.sh

require_host GRAFANA_HOST
require REMOTE_WRITE_USERNAME
require_secret REMOTE_WRITE_PASSWORD 24
case "$REMOTE_WRITE_USERNAME" in
  *[!A-Za-z0-9_.-]*) die "REMOTE_WRITE_USERNAME may hold only letters, digits, '.', '-' and '_'" ;;
esac

REMOTE_WRITE_BASIC_CREDENTIALS=$(printf '%s:%s' "$REMOTE_WRITE_USERNAME" "$REMOTE_WRITE_PASSWORD" | base64 | tr -d '\n')
export REMOTE_WRITE_BASIC_CREDENTIALS
mkdir -p /tmp/rendered
(umask 077 && render /etc/write-gateway/nginx.conf.tmpl /tmp/rendered/nginx.conf)

if [ "${1:-}" = "check-config" ]; then
  exec nginx -t -c /tmp/rendered/nginx.conf
fi
exec nginx -c /tmp/rendered/nginx.conf -g 'daemon off;'
