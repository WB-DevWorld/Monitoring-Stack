#!/bin/sh
# Start script of Alertmanager: writes its configuration from the environment, then starts it with the flags from
# compose.yaml.
set -eu
. /etc/alertmanager/config-lib.sh

require_host GRAFANA_HOST
require SMTP_HOST SMTP_PORT ALERT_EMAIL_FROM ALERT_EMAIL_TO
case "${HEARTBEAT_URL:-}" in
  https://*) ;;
  http://*) echo "config: warning: HEARTBEAT_URL is not https; only for a local test" >&2 ;;
  "") echo "config: warning: HEARTBEAT_URL is not set, so nobody hears it if this server stops (README.md, step 7)" >&2 ;;
  *) die "HEARTBEAT_URL must be the https ping URL of the heartbeat check" ;;
esac

mkdir -p /tmp/rendered/templates
secret_file SMTP_PASSWORD /tmp/rendered/smtp-password
secret_file HEARTBEAT_URL /tmp/rendered/heartbeat-url
render /etc/alertmanager/alertmanager.yml.tmpl /tmp/rendered/alertmanager.yml
if [ -z "${HEARTBEAT_URL:-}" ]; then
  sed -i '/# heartbeat-webhook-begin/,/# heartbeat-webhook-end/d' /tmp/rendered/alertmanager.yml
fi
for template in /etc/alertmanager/templates/*.tmpl; do
  render "$template" "/tmp/rendered/templates/$(basename "$template")"
done

# `check-config` (used by scripts/validate.sh): check the written configuration instead of starting.
if [ "${1:-}" = "check-config" ]; then
  exec /bin/amtool check-config /tmp/rendered/alertmanager.yml
fi
exec /bin/alertmanager "$@"
