#!/usr/bin/env bash
# Run every test in the kit: the extensions, the config generator and the tuner.
#   ./test.sh
set -uo pipefail
cd "$(dirname "$0")"
failed=0
for t in extensions/*.test.mts config/*.test.mts tune/*.test.mts; do
  if out="$(node --experimental-strip-types --no-warnings "$t" 2>&1)"; then
    printf '  ok    %-40s %s\n' "$t" "$(tail -1 <<<"$out")"
  else
    failed=1
    printf '  FAIL  %s\n%s\n' "$t" "$out"
  fi
done
exit $failed
