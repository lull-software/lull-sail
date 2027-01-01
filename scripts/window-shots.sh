#!/usr/bin/env bash
# Pictures of the window in every state, drawn without a display, against the stand-in daemon and the made-up data of the Electron app.
# They have the names of `npm --prefix app run screenshots`. Needs Node and `npm ci`.
#
# Usage: scripts/window-shots.sh OUT_DIR
set -euo pipefail

out=$(realpath -m "${1:?usage: window-shots.sh OUT_DIR}")
cd "$(dirname "$0")/.."
mkdir -p "$out"
scripts/boxed.sh node scripts/window-shots.mjs "$out"
