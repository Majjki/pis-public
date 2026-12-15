#!/usr/bin/env bash
# new-run: copy start/ into a new folder as a git repo, ready for one run of the experiment.
#
#   ./new-run.sh ~/demo/neon-claude
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
DIR="${1:?usage: ./new-run.sh <new folder>}"
if [[ -e "$DIR" ]]; then echo "$DIR already exists. Pick a new folder."; exit 1; fi

mkdir -p "$DIR"
cp "$HERE/start/index.html" "$HERE/start/SPEC.md" "$HERE/start/check.mjs" "$DIR/"
cd "$DIR"
git init -q
git add -A
git -c user.name=demo -c user.email=demo@localhost commit -qm "start: single-player Neon Flap and SPEC.md"
echo "ready: $DIR"
