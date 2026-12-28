#!/usr/bin/env bash
# Checks everything here that can be checked without the servers, with the pinned images themselves (needs Docker
# and nothing else; works in Git Bash on Windows):
#   - both Compose files, with test settings, with and without the optional profiles;
#   - builds every image, then runs each start script in its check mode: promtool check config (monitoring
#     Prometheus with its rules, and the agent with --agent), amtool check-config, nginx -t (gateway and relay), and
#     the settings checks of Umami, its clean-up and the backup watcher;
#   - promtool check rules for every file in monitoring/prometheus/rules/ (what Prometheus loads), and promtool test
#     rules for rules/general.yml, app-alarms.yml, outages.yml, backups.yml and matlao.yml;
#   - the backup watcher's own tests, against a stand-in for Backblaze;
#   - with a POII checkout as argument, POII's own rule tests (infra/monitoring/poii-alerts.test.yml and
#     poii-targets.test.yml) against the copies in monitoring/prometheus/rules/, each test file taken from the POII
#     commit its copy names; and a note when a copy differs from POII's <git ref> (default HEAD);
#   - that the dashboards are valid JSON (when python3 or python is available).
#
#   scripts/validate.sh [<path to a POII checkout> [<git ref, default HEAD>]]
#
# It starts no service and calls no server. The images it builds are removed at the end.
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1 # Git Bash: leave container paths alone
root=$(pwd -W 2>/dev/null || pwd)
work=$(mktemp -d)
# Paths handed to Docker: Windows form under Git Bash, unchanged elsewhere.
host_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -w "$1"; else echo "$1"; fi; }
menv=$(host_path "$work/monitoring.env")
aenv=$(host_path "$work/agent.env")
benv=$(host_path "$work/agent-base.env")
project=msvalidate
cleanup() {
  docker compose -p "$project-m" --env-file "$menv" -f monitoring/compose.yaml --profile visits --profile backups down --rmi local >/dev/null 2>&1 || true
  docker compose -p "$project-a" --env-file "$aenv" -f agent/compose.yaml down --rmi local >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
prometheus_image=prom/prometheus:v3.16.0@sha256:e04987641b57704f408e31f6373ba4138ecf27cb4a165d24aabb6c38fddd0f06
secret=validate0123456789abcdef0123456789abcdef
failed=0
step() { printf '\n== %s\n' "$*"; }
fail() { echo "FAILED: $*"; failed=1; }

# The check-mode runs below use plain `docker run --env-file`, which knows nothing of the Compose defaults
# (${SMTP_PORT:-587} and so on), so the test settings spell those out too.
cat > "$work/monitoring.env" <<EOF
GRAFANA_HOST=ops.example.test
GRAFANA_ADMIN_PASSWORD=$secret
GRAFANA_SECRET_KEY=$secret
REMOTE_WRITE_USERNAME=agent
REMOTE_WRITE_PASSWORD=$secret
PROBE_URLS=https://one.example.test/health/ready,https://two.example.test/health/ready
ALARM_URLS=https://one.example.test/health/alerts
SMTP_HOST=smtp.example.test
SMTP_PORT=587
ALERT_EMAIL_FROM=monitoring@example.test
ALERT_EMAIL_TO=owner@example.test
HEARTBEAT_URL=https://heartbeat.example.test/ping
ERRORS_HOST=errors.example.test
GLITCHTIP_SECRET_KEY=$secret
GLITCHTIP_DB_PASSWORD=$secret
VISITS_HOST=visits.example.test
UMAMI_APP_SECRET=$secret
APP_SECRET=$secret
UMAMI_DB_PASSWORD=$secret
UMAMI_ADMIN_PASSWORD=$secret
UMAMI_RETENTION_MONTHS=25
BACKUP_WATCH=Example hourly|example-bucket|hourly/|3; Example daily|example-bucket|daily/|26
BACKUP_WATCHER_KEY_ID=example
BACKUP_WATCHER_APPLICATION_KEY=example
WATCH=Example hourly|example-bucket|hourly/|3; Example daily|example-bucket|daily/|26
B2_KEY_ID=example
B2_APPLICATION_KEY=example
EOF
cat > "$work/agent.env" <<EOF
AGENT_SERVER_NAME=validate
REMOTE_WRITE_URL=https://ops.example.test/api/v1/write
REMOTE_WRITE_USERNAME=agent
REMOTE_WRITE_PASSWORD=$secret
COMPOSE_PROFILES=poii-staging,poii-production,poii-staging-db,poii-production-db,matlao-production,matlao-production-db
POII_STAGING_NETWORK=validate-staging_backend
POII_PRODUCTION_NETWORK=validate-production_backend
POII_STAGING_METRICS_TOKEN=$secret
POII_PRODUCTION_METRICS_TOKEN=$secret
POII_STAGING_POSTGRES_DSN=postgresql://poii_monitor:$secret@poii-db-internal:5432/poii?sslmode=disable
POII_PRODUCTION_POSTGRES_DSN=postgresql://poii_monitor:$secret@poii-db-internal:5432/poii?sslmode=disable
MATLAO_PRODUCTION_NETWORK=validate-matlao_internal
MATLAO_PRODUCTION_METRICS_TOKEN=$secret
MATLAO_PRODUCTION_POSTGRES_DSN=postgresql://matlao_monitor:$secret@postgres:5432/matlao?sslmode=require
EOF
grep -v -E '^(COMPOSE_PROFILES|POII_|MATLAO_)' "$work/agent.env" > "$work/agent-base.env"

step "docker compose config"
docker compose -p "$project-m" --env-file "$menv" -f monitoring/compose.yaml config -q && echo "monitoring: ok" || fail "monitoring/compose.yaml"
docker compose -p "$project-m" --env-file "$menv" -f monitoring/compose.yaml --profile errors config -q && echo "monitoring, errors profile: ok" || fail "monitoring/compose.yaml (errors profile)"
docker compose -p "$project-m" --env-file "$menv" -f monitoring/compose.yaml --profile errors --profile visits --profile backups config -q && echo "monitoring, all profiles: ok" || fail "monitoring/compose.yaml (all profiles)"
docker compose -p "$project-a" --env-file "$aenv" -f agent/compose.yaml config -q && echo "agent, all profiles: ok" || fail "agent/compose.yaml (all profiles)"
docker compose -p "$project-a" --env-file "$benv" -f agent/compose.yaml config -q && echo "agent, no profiles: ok" || fail "agent/compose.yaml (no profiles)"
docker compose -p "$project-a" --env-file "$benv" -f agent/compose.fixed-networks.yaml config -q && echo "agent, fixed networks: ok" || fail "agent/compose.fixed-networks.yaml"

step "build the images"
docker compose -p "$project-m" --env-file "$menv" -f monitoring/compose.yaml --profile visits --profile backups build --quiet || fail "monitoring images"
docker compose -p "$project-a" --env-file "$aenv" -f agent/compose.yaml build --quiet || fail "agent images"

step "start scripts in check mode"
check() { # image env-file [extra docker args...]
  local image=$1 envfile=$2
  shift 2
  if docker run --rm --read-only --tmpfs /tmp --env-file "$envfile" "$@" "$image" check-config; then
    echo "$image: ok"
  else
    fail "$image check-config"
  fi
}
for service in prometheus alertmanager write-gateway umami umami-cleanup backup-watcher; do
  check "$project-m-$service" "$menv"
done
check "$project-m-prometheus" "$menv" -e "ENABLED_PROFILES=errors,visits,backups"
check "$project-a-agent" "$aenv" -e "ENABLED_PROFILES=poii-staging,poii-production,poii-staging-db,poii-production-db,matlao-production,matlao-production-db"
check "$project-a-agent" "$benv"
check "$project-a-poii-staging-relay" "$aenv" -e RELAY_UPSTREAM=poii-api-internal:3001 -e RELAY_PATH=/metrics
check "$project-a-matlao-production-relay" "$aenv" -e RELAY_UPSTREAM=api:3001 -e RELAY_PATH=/api/metrics

step "backup watcher"
docker run --rm --read-only --entrypoint python -e PYTHONDONTWRITEBYTECODE=1 -e PYTHONPATH=/opt/backup-watcher \
  -v "$root/monitoring/backup-watcher/test_watcher.py:/test/test_watcher.py:ro" "$project-m-backup-watcher" \
  /test/test_watcher.py || fail "test_watcher.py"

step "alert rules"
# Every rule file Prometheus loads (prometheus.yml: /etc/prometheus/rules/*.yml).
rule_files=()
for f in monitoring/prometheus/rules/*.yml; do rule_files+=("rules/${f##*/}"); done
docker run --rm --entrypoint promtool -v "$root/monitoring/prometheus:/p:ro" -w /p "$prometheus_image" \
  check rules "${rule_files[@]}" || fail "promtool check rules"
docker run --rm --entrypoint promtool -v "$root/monitoring/prometheus:/p:ro" -w /p "$prometheus_image" \
  test rules tests/general.test.yml tests/app-alarms.test.yml tests/outages.test.yml tests/backups.test.yml tests/matlao.test.yml || fail "promtool test rules (general, app-alarms, outages, backups, matlao)"
# POII's rule files, copied here by scripts/refresh-poii-rules.sh; their tests stay in POII.
if [ $# -ge 1 ]; then
  poii=$(host_path "$1")
  ref=${2:-HEAD}
  for name in poii-alerts poii-targets; do
    copy=monitoring/prometheus/rules/$name.yml
    if [ ! -f "$copy" ]; then
      fail "$copy is missing; run scripts/refresh-poii-rules.sh $1 $ref"
      continue
    fi
    # The tests of the very commit the copy came from (line 2 of its header), so copy and tests always match.
    commit=$(sed -n '2s/^# \([0-9a-f]\{40\}\) .*/\1/p' "$copy")
    if [ -z "$commit" ] || ! git -C "$poii" cat-file -e "$commit:infra/monitoring/$name.test.yml" 2>/dev/null; then
      fail "$copy: no POII commit with infra/monitoring/$name.test.yml named in its header (fetch POII, or refresh)"
      continue
    fi
    dir="$work/poii-rules-$name"
    mkdir -p "$dir"
    cp "$copy" "$dir/$name.yml"
    git -C "$poii" show "$commit:infra/monitoring/$name.test.yml" > "$dir/$name.test.yml"
    if docker run --rm --entrypoint promtool -v "$(host_path "$dir"):/p:ro" -w /p "$prometheus_image" \
      test rules "$name.test.yml"; then
      echo "POII's own tests for $name.yml (POII ${commit:0:7}) against the copy: ok"
    else
      fail "POII's own tests for $name.yml against the copy"
    fi
    if ! diff -q <(git -C "$poii" show "$ref:infra/monitoring/$name.yml" 2>/dev/null) <(sed '1,5d' "$copy") >/dev/null; then
      echo "NOTE: $copy differs from POII's $ref; run scripts/refresh-poii-rules.sh $1 $ref"
    fi
  done
else
  echo "(no POII checkout given: POII's own rule tests skipped)"
fi

step "dashboards"
py=$(command -v python3 || command -v python || true)
if [ -n "$py" ]; then
  for f in monitoring/grafana/dashboards/*.json; do
    "$py" -c 'import json,sys; d=json.load(open(sys.argv[1],encoding="utf-8")); assert d["uid"] and d["panels"]' "$f" \
      && echo "$f: ok" || fail "$f"
  done
else
  echo "(no python: dashboard JSON not checked)"
fi

echo
if [ "$failed" -ne 0 ]; then
  echo "Some checks FAILED (see above)."
  exit 1
fi
echo "All checks passed."
