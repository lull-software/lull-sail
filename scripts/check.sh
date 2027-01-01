#!/usr/bin/env bash
# Everything a change to the code in Fret has to pass, quickest first.
#
# Usage: scripts/check.sh
set -euo pipefail
cd "$(dirname "$0")/.."

step() { printf '\n== %s\n' "$1" >&2; }

step boundaries
# The core does no I/O and reads no clock: what it needs, it is given.
found=$(grep -rnE '^use (files|web|line|bus|system|sound|data|window|time|secret)\b|^use /(engine|parts|screens)|^rust ' core 2>/dev/null || true)
[ -z "$found" ] || { printf 'the core does I/O or uses what is around it:\n%s\n' "$found" >&2; exit 1; }

step code
# A program only reaches the files it uses, so the folders are checked as well.
shopt -s globstar nullglob
scripts/fret.sh check {cli,client,core,demo,engine,parts,screens,scripts,window}/**/*.fret *.fret
scripts/fret.sh tidy --check

step tests
scripts/test.sh
