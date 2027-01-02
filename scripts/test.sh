#!/usr/bin/env bash
# Runs the tests in Fret: offline, without a display or a session bus, in a
# home of its own (scripts/boxed.sh). The files run side by side.
#
# Usage: scripts/test.sh [FILES...]     without files, every test
set -euo pipefail
cd "$(dirname "$0")/.."
[ $# -gt 0 ] || set -- tests/*.fret
scripts/boxed.sh scripts/fret.sh test "$@"
