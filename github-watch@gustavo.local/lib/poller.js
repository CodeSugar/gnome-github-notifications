// Scheduler and gh runner. Cost when idle is zero: the timer only exists while
// at least one item is still being watched.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as GH from './github.js';

const MAX_CONCURRENT = 3;
const BACKOFF_AFTER = 5;
const BACKOFF_CAP_S = 30 * 60;
const GH_CANDIDATES = [
    '~/.local/bin/gh', '/usr/bin/gh', '/usr/local/bin/gh', '/snap/bin/gh',
    '/home/linuxbrew/.linuxbrew/bin/gh', '~/.nix-profile/bin/gh', '/run/current-system/sw/bin/gh',
];

export function findGh(configured) {
    const home = GLib.get_home_dir();
    const expand = p => p.replace(/^~(?=\/)/, home);
    if (configured)
        return GLib.file_test(expand(configured), GLib.FileTest.IS_EXECUTABLE) ? expand(configured) : null;
    const inPath = GLib.find_program_in_path('gh');
    if (inPath)
        return inPath;
    for (const c of GH_CANDIDATES) {
        const p = expand(c);
        if (GLib.file_test(p, GLib.FileTest.IS_EXECUTABLE))
            return p;
    }
    return null;
}

export class Poller {
    /**
     * @param {Gio.Settings} settings
     * @param {Alerts} alerts
     * @param {Function} onChanged - called whenever items or their state change
     */
    constructor(settings, alerts, onChanged) {
        this._settings = settings;
        this._alerts = alerts;
        this._onChanged = onChanged;
        this._cancellable = new Gio.Cancellable();
        this._inFlight = new Set();
        this._queue = [];
        this._timerId = 0;
        this._ghPath = undefined;
        this.lastTick = 0;

        try {
            this._items = JSON.parse(settings.get_string('items'));
            if (!Array.isArray(this._items))
                this._items = [];
        } catch {
            this._items = [];
        }

        this._settingsIds = [
            settings.connect('changed::interval-minutes', () => this._arm(true)),
            settings.connect('changed::gh-path', () => {
                this._ghPath = undefined;
                this.refreshNow();
            }),
        ];

        // Catch up straight away after a login or a shell restart.
        if (this.activeCount)
            this.refreshNow();
    }

    get items() {
        return this._items;
    }

    get activeCount() {
        return this._items.filter(i => i.active).length;
    }

    get intervalSecs() {
        return this._settings.get_uint('interval-minutes') * 60;
    }

    get nextTick() {
        return this._timerId ? this.lastTick + this.intervalSecs * 1000 : 0;
    }

    get ghPath() {
        if (this._ghPath === undefined)
            this._ghPath = findGh(this._settings.get_string('gh-path').trim());
        return this._ghPath;
    }

    isBusy(id) {
        return this._inFlight.has(id) || this._queue.includes(id);
    }

    // ---- item management --------------------------------------------------

    /** @returns {{ok: boolean, error?: string, item?: object}} */
    add(text) {
        const parsed = GH.parseRef(text);
        if (!parsed)
            return {ok: false, error: 'Not a PR or Actions run URL'};
        const existing = this._items.find(i => i.id === parsed.id);
        if (existing) {
            if (!existing.active)
                this.rewatch(existing.id);
            return {ok: true, item: existing, duplicate: true};
        }
        this._items.unshift(parsed);
        this._changed();
        this._enqueue(parsed.id);
        this._arm();
        return {ok: true, item: parsed};
    }

    remove(id) {
        this._items = this._items.filter(i => i.id !== id);
        this._queue = this._queue.filter(q => q !== id);
        this._changed();
        this._arm();
    }

    rewatch(id) {
        const it = this._find(id);
        if (!it)
            return;
        Object.assign(it, {
            active: true, approvedNotified: false, checksNotified: false, changesNotified: false,
            unseen: false, failures: 0, nextPollAt: 0, status: 'pending', eta: null, etaTried: false,
            detail: 'checking…',
        });
        this._changed();
        this._enqueue(id);
        this._arm();
    }

    clearFinished() {
        this._items = this._items.filter(i => i.active);
        this._changed();
    }

    markSeen() {
        let any = false;
        for (const i of this._items) {
            if (i.unseen) {
                i.unseen = false;
                any = true;
            }
        }
        if (any)
            this._changed();
    }

    refreshNow() {
        for (const i of this._items) {
            if (i.active) {
                i.nextPollAt = 0;
                this._enqueue(i.id);
            }
        }
        this._arm(true);
    }

    // ---- scheduling ---------------------------------------------------------

    _arm(reset = false) {
        const needed = this.activeCount > 0;
        if (this._timerId && (reset || !needed)) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
        if (needed && !this._timerId) {
            this.lastTick = Date.now();
            this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, this.intervalSecs, () => {
                this._tick();
                return GLib.SOURCE_CONTINUE;
            });
        }
        this._onChanged();
    }

    _tick() {
        this.lastTick = Date.now();
        const now = Date.now();
        for (const i of this._items) {
            if (i.active && (i.nextPollAt ?? 0) <= now)
                this._enqueue(i.id);
        }
    }

    _enqueue(id) {
        if (!this.isBusy(id))
            this._queue.push(id);
        this._pump();
    }

    _pump() {
        while (this._inFlight.size < MAX_CONCURRENT && this._queue.length) {
            const id = this._queue.shift();
            const item = this._find(id);
            if (item?.active)
                this._poll(item);
        }
    }

    _find(id) {
        return this._items.find(i => i.id === id);
    }

    _changed() {
        this._settings.set_string('items', JSON.stringify(this._items));
        this._onChanged();
    }

    // ---- gh -------------------------------------------------------------------

    _gh(args) {
        return new Promise((resolve, reject) => {
            const gh = this.ghPath;
            if (!gh) {
                reject(new Error('gh not found: install it or set its path in Settings'));
                return;
            }
            const launcher = new Gio.SubprocessLauncher({
                flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
            });
            launcher.setenv('GH_PROMPT_DISABLED', '1', true);
            launcher.setenv('GH_NO_UPDATE_NOTIFIER', '1', true);
            launcher.setenv('NO_COLOR', '1', true);
            let proc;
            try {
                proc = launcher.spawnv([gh, ...args]);
            } catch (e) {
                this._ghPath = undefined;
                reject(e);
                return;
            }
            proc.communicate_utf8_async(null, this._cancellable, (p, res) => {
                try {
                    const [, stdout, stderr] = p.communicate_utf8_finish(res);
                    if (p.get_successful())
                        resolve(JSON.parse(stdout));
                    else
                        reject(new Error(GH.friendlyError(stderr)));
                } catch (e) {
                    reject(e);
                }
            });
        });
    }

    async _poll(item) {
        const id = item.id;
        this._inFlight.add(id);
        this._onChanged();
        try {
            const data = await this._gh(GH.viewArgs(item));
            const it = this._find(id);
            if (!it || !it.active)
                return;
            const firstPoll = !it.lastChecked;
            const {patch, events} = item.kind === GH.Kind.PR
                ? GH.evaluatePr(it, data)
                : GH.evaluateRun(it, data);
            Object.assign(it, patch, {lastChecked: Date.now(), failures: 0, nextPollAt: 0});

            // On the very first poll only terminal events are worth a ping:
            // the row already shows the rest.
            const finished = it.active === false;
            if (finished)
                it.unseen = true;
            for (const ev of events) {
                if (firstPoll && !finished)
                    continue;
                this._alerts.notify({...ev, url: it.url});
            }

            if (it.kind === GH.Kind.RUN && it.active && !it.etaTried && it.workflowId)
                this._fetchEta(it);
        } catch (e) {
            if (this._cancellable.is_cancelled())
                return;
            const it = this._find(id);
            if (it) {
                it.failures = (it.failures ?? 0) + 1;
                it.error = e.message.replace(/^Error: /, '');
                if (it.failures >= BACKOFF_AFTER) {
                    const delay = Math.min(this.intervalSecs * 2 ** (it.failures - BACKOFF_AFTER + 1), BACKOFF_CAP_S);
                    it.nextPollAt = Date.now() + delay * 1000;
                }
            }
        } finally {
            this._inFlight.delete(id);
            if (!this._cancellable.is_cancelled()) {
                this._changed();
                this._arm();
                this._pump();
            }
        }
    }

    async _fetchEta(item) {
        item.etaTried = true;
        try {
            const runs = await this._gh(GH.etaArgs(item, item.workflowId));
            const it = this._find(item.id);
            if (it) {
                it.eta = GH.medianDuration(runs);
                this._changed();
            }
        } catch {
            // The ETA is a nice-to-have: ignore errors.
        }
    }

    destroy() {
        this._cancellable.cancel();
        if (this._timerId)
            GLib.source_remove(this._timerId);
        this._timerId = 0;
        for (const sid of this._settingsIds)
            this._settings.disconnect(sid);
        this._settingsIds = [];
        this._queue = [];
    }
}
