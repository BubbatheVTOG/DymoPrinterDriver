#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

BLOOD="${BLOOD:-blood}"
if command -v "$BLOOD" >/dev/null 2>&1; then
  "$BLOOD" check
  "$BLOOD" test
else
  echo "blood not found on PATH; skipping Blood check/test" >&2
fi

for f in web/*.js; do
  node --check "$f"
done
node --test web/*.test.mjs

if [ "${1:-}" = "--ui" ]; then
  node scripts/ui-smoke.mjs
fi
