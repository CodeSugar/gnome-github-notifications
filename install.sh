#!/usr/bin/env bash
# Install GitHub Watch for the current user by symlinking it, so a `git pull` updates it.
set -euo pipefail
UUID="github-watch@gustavo.local"
SRC="$(cd "$(dirname "$0")" && pwd)/$UUID"
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"

glib-compile-schemas --strict "$SRC/schemas"
mkdir -p "$(dirname "$DEST")"
if [ -e "$DEST" ] && [ ! -L "$DEST" ]; then
  echo "Refusing to overwrite a non-symlink at $DEST" >&2
  exit 1
fi
ln -sfn "$SRC" "$DEST"
echo "Installed: $DEST -> $SRC"

if command -v gh >/dev/null 2>&1; then
  echo "gh found: $(command -v gh)"
else
  echo "Note: gh is not on PATH. Install it (https://cli.github.com) or set its path in the extension's Settings."
fi

cat <<MSG

Next steps:
  1. Log out and back in (Wayland needs this the first time a new extension is installed).
  2. gnome-extensions enable $UUID
  3. Make sure gh is logged in: gh auth status

Try it in a nested shell without logging out:
  dbus-run-session gnome-shell --devkit --wayland
MSG
