#!/bin/sh
# Once a day: deletes visit records older than UMAMI_RETENTION_MONTHS from Umami's database.
#   cleanup.sh               run now and then every 24 hours
#   cleanup.sh once          run now and stop
#   cleanup.sh check-config  check the settings only
set -eu
. /opt/visits/config-lib.sh

require_secret UMAMI_DB_PASSWORD 24
require UMAMI_RETENTION_MONTHS
case "$UMAMI_RETENTION_MONTHS" in
  *[!0-9]* | 0*) die "UMAMI_RETENTION_MONTHS must be a whole number of months, 1 or more" ;;
esac

if [ "${1:-}" = "check-config" ]; then
  echo "Visit clean-up settings: ok"
  exit 0
fi

export PGPASSWORD="$UMAMI_DB_PASSWORD"
clean() {
  psql -X -q -v ON_ERROR_STOP=1 -v months="$UMAMI_RETENTION_MONTHS" \
    -h umami-db -U umami -d umami -f /opt/visits/cleanup.sql
}

if [ "${1:-}" = "once" ]; then
  clean
  exit 0
fi

# Stop at once when Docker asks, instead of after its ten seconds.
trap 'exit 0' TERM INT
while :; do
  if clean; then
    echo "Visit records older than $UMAMI_RETENTION_MONTHS months are deleted."
    touch /tmp/last-success
  else
    echo "The clean-up failed; it runs again tomorrow." >&2
  fi
  sleep 86400 &
  wait $!
done
