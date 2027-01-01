#!/usr/bin/env bash
# Pictures of the pop-up in every state, drawn without a display.
#
# Usage: scripts/popup-shots.sh OUT_DIR [PART OF A NAME]
set -euo pipefail

out=$(realpath -m "${1:?usage: popup-shots.sh OUT_DIR [PART OF A NAME]}")
cd "$(dirname "$0")/.."
mkdir -p "$out"
SHOTS="$out" scripts/boxed.sh scripts/fret.sh test scripts/popup_shots.fret ${2:+-t "$2"}
