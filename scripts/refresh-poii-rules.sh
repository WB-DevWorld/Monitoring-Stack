#!/bin/sh
# Copies POII's alert rules into this repository: monitoring/prometheus/rules/poii-alerts.yml.
#
#   scripts/refresh-poii-rules.sh <path to a POII checkout> [<git ref, default HEAD>]
#
# Run it whenever infra/monitoring/poii-alerts.yml changes in POII, then scripts/validate.sh, commit, and redeploy
# the monitoring service in Dokploy. POII's own unit tests for the rules (poii-alerts.test.yml) stay in POII;
# validate.sh runs them against this copy when it is given the same checkout.
set -eu
[ $# -ge 1 ] || { echo "usage: $0 <path to a POII checkout> [<git ref>]" >&2; exit 2; }
poii=$1
ref=${2:-HEAD}
here=$(cd "$(dirname "$0")/.." && pwd)
target="$here/monitoring/prometheus/rules/poii-alerts.yml"
commit=$(git -C "$poii" rev-parse "$ref^{commit}")
body=$(mktemp)
trap 'rm -f "$body"' EXIT
git -C "$poii" show "$commit:infra/monitoring/poii-alerts.yml" > "$body"
{
  echo "# COPIED FILE - do not edit here. Source: WB-DevWorld/POII, infra/monitoring/poii-alerts.yml at commit"
  echo "# $commit (copied on $(date -u +%Y-%m-%d))."
  echo "# Refresh it whenever POII's version changes: scripts/refresh-poii-rules.sh <path to a POII checkout> [<git ref>]."
  echo "# Everything below this block is POII's file, byte for byte."
  echo "#"
  cat "$body"
} > "$target"
echo "Wrote $target from POII $commit"
