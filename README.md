# GitHub Watch

**Get pinged the moment your PR is ready to merge or your CI run finishes, right from the GNOME top bar.**

![GNOME Shell 46–50](https://img.shields.io/badge/GNOME%20Shell-46%E2%80%9350-4A86CF?logo=gnome&logoColor=white)
![License: GPL-2.0-or-later](https://img.shields.io/badge/license-GPL--2.0--or--later-blue)
![Requires gh CLI](https://img.shields.io/badge/requires-gh%20CLI-181717?logo=github)

<!-- docs/screenshot.png is a 2x capture of demo data (fake repo acme/rocket-app),
     so it is shown at half its pixel width. -->
<img src="docs/screenshot.png" alt="GitHub Watch panel menu watching a pull request and an Actions run" width="432">

You pushed a fix. CI takes 14 minutes. Your reviewer said "will look after lunch". So you keep a tab open and refresh it every few minutes.

**GitHub Watch does the refreshing for you.** Paste a link, get on with your work, and a desktop notification plus a bell tells you when there's something to do.

<img src="docs/notification.png" alt="GitHub Watch notification: Ready to merge, acme/rocket-app#482" width="529">

## Why you'll like it

- 🔕 **No tab-refreshing.** Paste a PR or Actions run link once and forget about it.
- 🚀 **Alerts only when it matters.** For a PR, you hear about approvals and checks, and then one **Ready to merge** alert once both are done.
- ⏱️ **ETAs for CI runs.** It estimates the finish time from the workflow's recent successful runs.
- 🪶 **Free when idle.** No daemon or background process. When nothing is being watched, nothing runs.

## Features

**Actions runs**
- Alerts you when a run completes: ✅ success, ❌ failure or ⚪ cancelled, along with how long it took.
- Shows elapsed time and an ETA, based on the median of the workflow's last 5 successful runs.

**Pull requests**
- 👍 when it gets its approvals.
- ✅ / ❌ when its checks finish.
- 🚀 **Ready to merge** once both are done. If they happen at the same time, you get just this one alert.
- Tells you when a PR is merged or closed.
- If a new push undoes a milestone, for example the checks start again, it alerts you again when that milestone is met.

**Everywhere**
- Paste nearly any link:
  - `https://github.com/owner/repo/pull/123`
  - `https://github.com/owner/repo/actions/runs/456`, including `/job/…` and `/attempts/N` links
  - `owner/repo#123`
  - GitHub Enterprise links
- Once an item is done, it is **never polled again**.
- Your watch list survives restarts and logouts.

## Quick start

**You need:**
- GNOME Shell 46–50
- the [GitHub CLI (`gh`)](https://cli.github.com), logged in (`gh auth login`)

```bash
git clone https://github.com/CodeSugar/gnome-github-notifications.git
cd gnome-github-notifications
./install.sh                                  # symlinks into ~/.local/share/gnome-shell/extensions
```

Then:
1. Log out and back in. On Wayland the shell only loads a new extension after you log in again.
2. Run `gnome-extensions enable github-watch@gustavo.local`.
3. Copy a PR or run link, click the panel icon (the link is already filled in) and press **Enter**.

The install is a symlink, so `git pull` updates it.

## Using it

**Panel icon:** the number shows how many items are being watched. A green or red dot means something has finished that you haven't looked at yet.

**Each row shows:**
- status, approvals, checks and jobs progress;
- for runs, the elapsed time and the ETA;
- when it was last checked.

**Buttons:**
- **Row buttons:** open in the browser, ↻ watch again (after a re-run or a new push), remove.
- **Footer buttons:** check now, clear finished, mute, settings.

**Settings:**
- desktop notifications on/off;
- bell sound on/off, and the sound to use: Chime, Bell or Alert. A **Test** button lets you hear it.
- check interval, from 1 to 60 minutes. The default is 2.
- path to `gh`, if it isn't found automatically.

## How it compares

|                                      | GitHub Watch | GitHub email / web notifications | GitHub Mobile | `gh run watch` in a terminal | Browser tab + refresh |
|--------------------------------------|:-----:|:-----:|:-----:|:-----:|:-----:|
| Native desktop alert with sound      | ✅ | ❌ | phone only | ❌ | ❌ |
| One "ready to merge" alert for a PR  | ✅ | ❌ | ❌ | ❌ | ❌ |
| Watches Actions runs                 | ✅ | ✅ (failures by default) | ✅ | ✅ | ✅ |
| Watches PRs                          | ✅ | ✅ (every comment and review) | ✅ | ❌ | ✅ |
| No terminal or tab to keep open      | ✅ | ✅ | ✅ | ❌ | ❌ |
| Only the items *you* chose           | ✅ | ❌ | ❌ | ✅ | ✅ |

## Lightweight by design

GitHub Watch runs inside gnome-shell itself. There's no daemon, no Python or Electron process and no systemd timer. It:

- spawns `gh` only on a check, once per *active* item, with at most 3 at a time;
- removes its timer entirely when nothing is being watched;
- shows notifications and plays sounds through the shell's own APIs, with no `notify-send` or `paplay` subprocesses;
- looks up a workflow's typical duration once per run, not on every check.

## Privacy & security

- **It never handles your token.** Every request goes through your existing `gh` login, and the extension doesn't read or store credentials.
- **It talks only to GitHub,** and only through `gh`.
- **Your watch list stays on your machine,** stored in GSettings.
- **No telemetry,** analytics or third-party services.

## FAQ

**Does it work with private repos?**
Yes. If `gh` can see a repo, GitHub Watch can watch it.

**GitHub Enterprise?**
Yes. Paste the Enterprise URL, and make sure `gh` is logged into that host (`gh auth login --hostname your.host`).

**Will it use up my API rate limit?**
Unlikely. It makes one `gh` call per *active* item per interval, and the default interval is 2 minutes. Finished items are never polled again. When a check fails 5 times in a row, it backs off exponentially, up to 30 minutes between checks.

**X11 or Wayland?**
Both work. On Wayland, you need to log out and back in after installing or updating.

**I re-ran a workflow or pushed new commits. Do I need to add the item again?**
No. Click ↻ on the row to start watching it again.

**Why didn't I get an alert as soon as I added a PR?**
That's on purpose. On the first check it doesn't alert you about things that were already true, such as an existing approval. It does still alert you if the item is already finished, for example a run that has completed.

## Troubleshooting

- **"gh not found"**: the shell's PATH can differ from your terminal's. Set the full path in Settings, for example `~/.local/bin/gh`.
- **"Not logged in"**: run `gh auth login`.
- **Logs:** `journalctl -f -o cat /usr/bin/gnome-shell | grep -i "github watch"`

## Uninstall

```bash
gnome-extensions disable github-watch@gustavo.local
rm ~/.local/share/gnome-shell/extensions/github-watch@gustavo.local   # removes the symlink only
dconf reset -f /org/gnome/shell/extensions/github-watch/              # optional: forget settings and the watch list
```

## Development

```bash
gjs -m tests/github.test.js                      # URL parsing + milestone logic, no network
dbus-run-session gnome-shell --devkit --wayland  # nested shell for UI testing
```

## License

[GPL-2.0-or-later](LICENSE)
