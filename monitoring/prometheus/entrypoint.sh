#!/bin/sh
# Start script of Prometheus on the monitoring server: writes the lists of public addresses to read, then starts
# Prometheus with the flags from compose.yaml.
set -eu
. /etc/prometheus/config-lib.sh

require_host GRAFANA_HOST
mkdir -p /tmp/rendered

# write_targets <setting name> <file> <addresses separated by commas or spaces>
write_targets() {
  json=""
  for url in $(printf '%s' "$3" | tr ',' ' '); do
    case "$url" in
      https://*) ;;
      *) die "$1: '$url' must start with https:// (the probe also checks the certificate)" ;;
    esac
    case "$url" in
      *'"'* | *'\'*) die "$1: '$url' contains a quote or a backslash" ;;
    esac
    json="${json:+$json,}{\"targets\":[\"$url\"]}"
  done
  printf '[%s]\n' "$json" > "$2.tmp"
  mv "$2.tmp" "$2"
}

# PROBE_URLS: the public https addresses to check. Grafana's own health page is always added, so the certificate the
# agents send through is watched too. ALARM_URLS: the pages where an app reports its alarm state (may be empty).
write_targets PROBE_URLS /tmp/rendered/probes.json "https://${GRAFANA_HOST}/api/health ${PROBE_URLS:-}"
write_targets ALARM_URLS /tmp/rendered/alarms.json "${ALARM_URLS:-}"

# The backup watcher runs only with the Compose profile "backups"; without it there is nothing to read.
if has_profile backups; then
  echo '[{"targets":["backup-watcher:9100"]}]' > /tmp/rendered/backups.json
else
  echo '[]' > /tmp/rendered/backups.json
fi

# `check-config` (used by scripts/validate.sh): check the configuration and rules instead of starting.
if [ "${1:-}" = "check-config" ]; then
  exec /bin/promtool check config /etc/prometheus/prometheus.yml
fi
exec /bin/prometheus "$@"
