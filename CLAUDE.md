# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

GitHub Watch is a GNOME Shell extension (ESM, GNOME 46–50). It watches GitHub PRs and Actions runs by running the `gh` CLI. When a run finishes, or a PR gets its approvals or its checks finish, it shows a desktop notification and plays a sound. Once an item is done it is never polled again. The extension lives in `github-watch@gustavo.local/`.

Keeping it lightweight is a design goal:
- No daemon or helper process.
- Notifications use `MessageTray`, and sounds use `global.display.get_sound_player()`. No `notify-send` or audio subprocesses.
- `gh` runs only on a poll tick, once per active item.


## Commands

```bash
./install.sh                                   # compile schemas + symlink into ~/.local/share/gnome-shell/extensions
gnome-extensions enable github-watch@gustavo.local
gjs -m tests/github.test.js                    # unit tests for lib/github.js (pure logic, no network)
glib-compile-schemas --strict --dry-run github-watch@gustavo.local/schemas/
journalctl -f -o cat /usr/bin/gnome-shell      # runtime errors
gnome-extensions prefs github-watch@gustavo.local
```

The tests are a single script of `eq(...)` assertions with no test runner. To check one case, comment out the others or copy the case into a scratch script that imports `lib/github.js`.

**Reloading after changes:**
- On Wayland, the shell only picks up a new extension or changed code after you log out and back in.
- For a faster loop, use a nested shell: `dbus-run-session gnome-shell --devkit --wayland`.
- For headless verification that doesn't touch the user's settings:
  - Run `gnome-shell --headless --wayland --no-x11 --virtual-monitor 1280x800` inside `dbus-run-session`.
  - Use `GSETTINGS_BACKEND=keyfile`, and point `XDG_CONFIG_HOME` and `XDG_DATA_HOME` at scratch directories. Pre-enable the extension in that keyfile.
  - Query its state with `gdbus call ... org.gnome.Shell.Extensions.GetExtensionInfo` / `GetExtensionErrors`.

Shell-importing modules (`extension.js`, `lib/indicator.js`, `lib/alerts.js`, `lib/poller.js`, `prefs.js`) can't be run with plain `gjs`, because `resource:///org/gnome/shell/...` doesn't resolve outside the shell. Only `lib/github.js` is unit-testable.

## Architecture

The data flow is: `Indicator` (UI) → `Poller` (state + scheduling) → `gh` subprocess → `github.js` evaluators → `Alerts`.

### `lib/github.js`: pure logic, no Shell imports
- URL parsing (`parseRef`) and `gh` argv builders.
- `evaluatePr` / `evaluateRun` take `(item, ghJson)` and return `{patch, events}`. The patch is merged into the item, and each event becomes one notification.
- All milestone and notification decisions live here. Keep the module Shell-free so it stays testable.

### PR milestone semantics
- Two milestones: **approved** and **checks done**.
  - Approved means `reviewDecision == APPROVED`, or at least one APPROVED entry in `latestReviews` when `reviewDecision` is empty.
  - Checks done means no pending entries in `statusCheckRollup`.
- Each milestone notifies once. The `approvedNotified` / `checksNotified` flags are reset if a milestone regresses, for example after a new push.
- When both milestones are met, the PR is done (`active: false`). MERGED or CLOSED is also terminal.

### Actions runs
A run is done when `status == completed`.

### `lib/poller.js`: owns the item list
- **Persistence:** items are stored as JSON in the GSettings key `items`. `_changed()` persists them and calls the UI callback.
- **Scheduling:**
  - A single `GLib.timeout_add_seconds` timer exists *only while some item is active*. `_arm()` creates and removes it.
  - The queue runs at most 3 `gh` processes at once.
  - All subprocesses share one `Gio.Cancellable`, which is cancelled in `destroy()`.
- **First poll:** non-terminal events are suppressed on an item's first poll, so adding a PR doesn't immediately ping about state that's already true.
- **Backoff:** after 5 consecutive failures, polling backs off exponentially.
- **ETA:** for runs, one extra `gh run list` call computes the median duration. It is made once per item (`etaTried`).
- **Finding `gh`:** the `gh-path` setting comes first, then PATH, then common install locations. The shell's PATH often differs from the terminal's.

### `lib/indicator.js`
- `PanelMenu.Button` built from plain St widgets. List rows are deliberately *not* `PopupMenuItem`s, so that nested buttons work.
- Rebuilds go through `queueRebuild()`, which is idle-debounced. The list only renders while the menu is open, with a 20 s refresh for relative times.
- When the menu opens, it pre-fills the entry from the clipboard if the clipboard holds a recognised URL.

### `prefs.js`
- Runs in a separate process (Adw/GTK), so it can't call Shell APIs.
- Its **Test** button writes a timestamp to the `test-trigger` key. `extension.js` listens for that key and fires the real alert.
- Changing `sound-choice` likewise triggers a sound preview in the shell.

### API compatibility
The code targets GNOME 46+ APIs:
- `MessageTray.Source` / `Notification` with constructor params
- `add_child` / `set_child` instead of `add_actor`
- `St.BoxLayout` orientation set through the `vbox()` helper, because `vertical` is deprecated in 48+

When adding a new GSettings key, edit `schemas/*.gschema.xml` and re-run `./install.sh`, which recompiles the schemas.
