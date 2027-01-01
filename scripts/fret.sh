#!/usr/bin/env bash
# Runs the Fret compiler: the one FRET names, else the one on the PATH, else
# the one a checkout of Fret builds.
#
# Usage: scripts/fret.sh ARGS...
set -euo pipefail

fret=${FRET:-$(command -v fret || true)}
[ -n "$fret" ] || fret=$HOME/.cache/fret/home/fret
[ -x "$fret" ] || {
    echo "no Fret compiler: build one with build.sh in a checkout of trueferret-labs/fret" >&2
    exit 1
}
exec "$fret" "$@"
