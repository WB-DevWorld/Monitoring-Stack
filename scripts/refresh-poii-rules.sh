#!/bin/sh
# Copies POII's Prometheus rule files into this repository, beside general.yml (Prometheus loads every *.yml there):
#   monitoring/prometheus/rules/poii-alerts.yml   from POII's infra/monitoring/poii-alerts.yml (alerts on POII's metrics)
#   monitoring/prometheus/rules/poii-targets.yml  from POII's infra/monitoring/poii-targets.yml (the ADR-0015 speed and
#                                                 error targets as 7-day figures, and the alerts on them)
#
#   scripts/refresh-poii-rules.sh <path to a POII checkout> [<git ref, default HEAD>]
#
# Both files come from the same POII commit, named in each copy's header. Run it whenever either file changes in POII
# (with a fetched checkout, the ref origin/main), then scripts/validate.sh <same path> [<same ref>], commit, and
# redeploy the monitoring service in Dokploy. POII's own unit tests for the rules (poii-alerts.test.yml,
# poii-targets.test.yml) stay in POII; validate.sh runs them against these copies, taken from the commit each copy
# names.
set -eu
[ $# -ge 1 ] || { echo "usage: $0 <path to a POII checkout> [<git ref>]" >&2; exit 2; }
poii=$1
ref=${2:-HEAD}
here=$(cd "$(dirname "$0")/.." && pwd)
names="poii-alerts poii-targets"
commit=$(git -C "$poii" rev-parse "$ref^{commit}")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# Read both first, so that a missing file leaves the copies as they were.
for name in $names; do
  git -C "$poii" show "$commit:infra/monitoring/$name.yml" > "$work/$name.yml" \
    || { echo "POII $commit has no infra/monitoring/$name.yml" >&2; exit 1; }
done
for name in $names; do
  target="$here/monitoring/prometheus/rules/$name.yml"
  {
    echo "# COPIED FILE - do not edit here. Source: WB-DevWorld/POII, infra/monitoring/$name.yml at commit"
    echo "# $commit (copied on $(date -u +%Y-%m-%d))."
    echo "# Refresh it whenever POII's version changes: scripts/refresh-poii-rules.sh <path to a POII checkout> [<git ref>]."
    echo "# Everything below this block is POII's file, byte for byte."
    echo "#"
    cat "$work/$name.yml"
  } > "$target"
  echo "Wrote $target from POII $commit"
done
