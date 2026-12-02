#!/bin/sh
# Start script of Prometheus on the monitoring server: writes the list of public addresses to probe, then starts
# Prometheus with the flags from compose.yaml.
set -eu
. /etc/prometheus/config-lib.sh

require_host GRAFANA_HOST
mkdir -p /tmp/rendered

# PROBE_URLS: the public https addresses to check, separated by commas or spaces. Grafana's own health page is
# always added, so the certificate the agents send through is watched too.
urls="https://${GRAFANA_HOST}/api/health $(printf '%s' "${PROBE_URLS:-}" | tr ',' ' ')"
json=""
for url in $urls; do
  case "$url" in
    https://*) ;;
    *) die "PROBE_URLS: '$url' must start with https:// (the probe also checks the certificate)" ;;
  esac
  case "$url" in
    *'"'* | *'\'*) die "PROBE_URLS: '$url' contains a quote or a backslash" ;;
  esac
  json="${json:+$json,}{\"targets\":[\"$url\"]}"
done
printf '[%s]\n' "$json" > /tmp/rendered/probes.json.tmp
mv /tmp/rendered/probes.json.tmp /tmp/rendered/probes.json

# `check-config` (used by scripts/validate.sh): check the configuration and rules instead of starting.
if [ "${1:-}" = "check-config" ]; then
  exec /bin/promtool check config /etc/prometheus/prometheus.yml
fi
exec /bin/prometheus "$@"
