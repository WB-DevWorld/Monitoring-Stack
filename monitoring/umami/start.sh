#!/bin/sh
# Start script of Umami: checks the settings, brings the database up to date, replaces the first admin's well-known
# password, then hands over to Umami's own start script (which repeats the database check in a second or two).
set -eu
. /opt/visits/config-lib.sh

require_host VISITS_HOST
require_secret UMAMI_DB_PASSWORD 24
require_secret UMAMI_ADMIN_PASSWORD 24
require_secret APP_SECRET 32

if [ "${1:-}" = "check-config" ]; then
  echo "Umami settings: ok"
  exit 0
fi

export DATABASE_URL="postgresql://umami:${UMAMI_DB_PASSWORD}@umami-db:5432/umami"
cd /app
PATH="$PWD/node_modules/.bin:$PATH" node scripts/check-db.js
node scripts/first-password.mjs
unset UMAMI_ADMIN_PASSWORD UMAMI_DB_PASSWORD
exec sh scripts/start-docker.sh
