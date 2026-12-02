#!/bin/sh
# Start script of the agent: writes its configuration, the remote-write password, the scrape tokens and the target
# lists from the environment, then starts Prometheus in agent mode with the flags from compose.yaml.
set -eu
. /etc/prometheus/config-lib.sh

require AGENT_SERVER_NAME REMOTE_WRITE_URL REMOTE_WRITE_USERNAME
require_secret REMOTE_WRITE_PASSWORD 24
case "$AGENT_SERVER_NAME" in
  *[!A-Za-z0-9_.-]*) die "AGENT_SERVER_NAME may hold only letters, digits, '.', '-' and '_' (for example hetzner-app)" ;;
esac
case "$REMOTE_WRITE_URL" in
  https://*/api/v1/write) ;;
  http://*/api/v1/write) echo "config: warning: REMOTE_WRITE_URL is not https; only for a local test" >&2 ;;
  *) die "REMOTE_WRITE_URL must look like https://ops.example.com/api/v1/write" ;;
esac

mkdir -p /tmp/rendered/tokens /tmp/rendered/targets
secret_file REMOTE_WRITE_PASSWORD /tmp/rendered/remote-write-password
render /etc/prometheus/prometheus.yml.tmpl /tmp/rendered/prometheus.yml

# Every variable named *_METRICS_TOKEN becomes /tmp/rendered/tokens/<its name>, for a scrape job's
# credentials_file. A job whose variable is unset gets an empty file (and is not scraped unless its profile is on,
# which requires the variable, see below).
for name in $(env | sed -n 's/^\([A-Z][A-Z0-9_]*_METRICS_TOKEN\)=.*/\1/p'); do
  secret_file "$name" "/tmp/rendered/tokens/$name"
done
for scrape_file in /etc/prometheus/scrape.d/*.yml; do
  for name in $(sed -n 's|.*/tmp/rendered/tokens/\([A-Z][A-Z0-9_]*\).*|\1|p' "$scrape_file"); do
    [ -e "/tmp/rendered/tokens/$name" ] || : > "/tmp/rendered/tokens/$name"
  done
done

# targets/<profile>.json is scraped only while the Compose profile <profile> runs; <profile>.requires lists the
# settings it then needs.
for targets in /etc/prometheus/targets/*.json; do
  profile=$(basename "$targets" .json)
  if has_profile "$profile"; then
    if [ -f "/etc/prometheus/targets/$profile.requires" ]; then
      for name in $(grep -v '^#' "/etc/prometheus/targets/$profile.requires"); do
        require "$name"
      done
    fi
    cp "$targets" "/tmp/rendered/targets/$profile.json"
    echo "config: scraping the targets of profile $profile" >&2
  else
    echo '[]' > "/tmp/rendered/targets/$profile.json"
  fi
done

if [ "${1:-}" = "check-config" ]; then
  exec /bin/promtool check config --agent /tmp/rendered/prometheus.yml
fi
exec /bin/prometheus "$@"
