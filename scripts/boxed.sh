#!/usr/bin/env bash
# Runs a command offline, without a display or a session bus, in a home of
# its own. Nothing it starts can reach an account, the desktop or the user's
# files. Empty folders cover the desktop's sockets (D-Bus, PipeWire and
# Wayland in /run/user, X in /tmp/.X11-unix), so a program that names one by
# its path finds nothing either.
#
# Usage: scripts/boxed.sh COMMAND [ARGS...]
set -euo pipefail

# shellcheck disable=SC2016 # the sh inside the namespace expands these
offline=(unshare --user --map-root-user --net --mount sh -c '
    for dir in /run/user /tmp/.X11-unix; do
        [ ! -d "$dir" ] || mount -t tmpfs none "$dir" || exit
    done
    ip link set lo up && exec "$@"' sh)
if ! "${offline[@]}" true; then
    printf '%s\n' "this system refuses the tests a user namespace without a network.
On Ubuntu: sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0" >&2
    exit 1
fi

box=$(mktemp -d /tmp/lull-sail-test.XXXXXX)
trap 'rm -rf "$box"' EXIT
mkdir -p "$box/home" "$box/config" "$box/data" "$box/cache" "$box/state" "$box/tmp"
env -u DISPLAY -u WAYLAND_DISPLAY -u WAYLAND_SOCKET -u SWAYSOCK -u HYPRLAND_INSTANCE_SIGNATURE \
    FRET="${FRET:-$(command -v fret || echo "$HOME/.cache/fret/home/fret")}" \
    HOME="$box/home" TMPDIR="$box/tmp" DBUS_SESSION_BUS_ADDRESS="unix:path=$box/no-session-bus" \
    XDG_RUNTIME_DIR="$box" XDG_CONFIG_HOME="$box/config" XDG_DATA_HOME="$box/data" \
    XDG_CACHE_HOME="$box/cache" XDG_STATE_HOME="$box/state" \
    "${offline[@]}" "$@"
