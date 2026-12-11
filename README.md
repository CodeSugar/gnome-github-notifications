# GitHub Watch: a GNOME Shell extension

Stop refreshing GitHub. Paste a pull request or Actions run link, and get a desktop notification and a bell sound when it's ready:

- **Actions run:** you're alerted when the run completes (✅ success, ❌ failure, ⚪ cancelled), with its duration.
- **Pull request:** you're alerted for each milestone.
  - 👍 when it gets its approvals, and ✅/❌ when its checks finish.
  - 🚀 **Ready to merge** once both are done. If both happen together, you get this one alert only.
  - Merges and closes are reported too.

Once an item is done, it is **never polled again**.

## Why a GNOME Shell extension?

It's the lightest option. There's no daemon, no Python/Electron process and no systemd timer. The extension runs inside gnome-shell and:

- spawns `gh` only on a check, and only once per *active* item;
- removes its timer entirely when nothing is being watched, so it costs nothing when idle;
- plays sounds and shows notifications through the shell's own APIs, with no `notify-send` or `paplay` subprocesses;
- looks up a workflow's typical duration once, to show an ETA. It doesn't repeat that lookup on every poll.

## Install

```bash
./install.sh                                  # symlinks into ~/.local/share/gnome-shell/extensions
# log out and back in (Wayland), then:
gnome-extensions enable github-watch@gustavo.local
gh auth status                                # gh must be installed and logged in
```

GNOME Shell 46–50 is supported.

## Use

1. Copy a link, for example:
   - `https://github.com/owner/repo/pull/123`
   - `https://github.com/owner/repo/actions/runs/456`, including `/job/…` and `/attempts/N` links
   - `owner/repo#123`
   - GitHub Enterprise links
2. Click the panel icon. The copied link is already filled in, so press **Enter**.
3. Get on with something else.

**Panel icon:** the number shows how many items are being watched. A green or red dot means something has finished that you haven't looked at yet.

**Each row shows:**
- status, approvals, checks and jobs progress;
- for runs, the elapsed time and an ETA, based on the median of the workflow's last 5 successful runs;
- when it was last checked.

**Buttons:**
- **Row buttons:** open in the browser, ↻ watch again (after a re-run or a new push), remove.
- **Footer buttons:** check now, clear finished, mute, settings.

**Settings:**
- desktop notifications on/off
- bell sound on/off
- sound choice: Chime, Bell or Alert
- **Test** button
- check interval (1–60 min)
- path to `gh`, if it isn't found automatically

## Troubleshooting

- **"gh not found"**: the shell's PATH can differ from your terminal's. Set the full path in Settings, for example `~/.local/bin/gh`.
- **"Not logged in"**: run `gh auth login`.
- **Logs:** `journalctl -f -o cat /usr/bin/gnome-shell | grep -i "github watch"`

## Development

```bash
gjs -m tests/github.test.js                   # URL parsing + milestone logic, no network
dbus-run-session gnome-shell --devkit --wayland  # nested shell for UI testing
```
