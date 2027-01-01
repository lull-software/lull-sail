#!/usr/bin/env bash
# Installs the pop-up for you alone, under ~/.local: the program, its entry
# in the app launcher, and one that puts its icon in the bar when you log
# in. It needs no root. It builds the program from this checkout first,
# which needs the Fret compiler (scripts/fret.sh).
#
#   scripts/install-popup.sh            install, or update to this checkout
#   scripts/install-popup.sh --remove   take it out again
#
# PREFIX=/somewhere installs under that folder instead of ~/.local. It never
# starts the pop-up.
set -euo pipefail

[ "$(uname -s)" = Linux ] || { echo "install-popup.sh is for Linux" >&2; exit 1; }

root=$(dirname "$(dirname "$(realpath "$0")")")
prefix=${PREFIX:-$HOME/.local}
bin=$prefix/bin/lull-sail-popup
entry=$prefix/share/applications/software.lull.sail.desktop
icon=$prefix/share/icons/hicolor/512x512/apps/software.lull.sail.png
login=${XDG_CONFIG_HOME:-$HOME/.config}/autostart/software.lull.sail.desktop

case "${1:-}" in
"") ;;
--remove)
    rm -f "$bin" "$entry" "$icon" "$login"
    echo "The pop-up is removed. Sail itself is still there."
    exit 0
    ;;
*)
    echo "usage: scripts/install-popup.sh [--remove]" >&2
    exit 2
    ;;
esac

cd "$root"
mkdir -p "$(dirname "$bin")" "$(dirname "$entry")" "$(dirname "$login")"
# Built beside the old one, so a pop-up that runs keeps the file it started with.
scripts/fret.sh build popup.fret -o "$bin.new"
mv -f "$bin.new" "$bin"
install -Dm644 app/resources/icon.png "$icon"
write() {
    printf '%s\n' "[Desktop Entry]" "Type=Application" "Name=Lull Sail" \
        "Comment=The chat and the timers of Sail" "Exec=$bin$2" \
        "Icon=software.lull.sail" "Categories=Utility;" >"$1"
}
write "$entry" ""
write "$login" " --quiet"

echo "Installed $bin. Its icon is in the bar from the next time you log in, or start it now."
