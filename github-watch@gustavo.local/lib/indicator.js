import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import * as GH from './github.js';
import {openUri} from './alerts.js';

function vbox(params = {}) {
    const b = new St.BoxLayout(params);
    if ('orientation' in b)
        b.orientation = Clutter.Orientation.VERTICAL;
    else
        b.vertical = true;
    return b;
}

function iconButton(gicon, tooltip, onClick, extraClass = '') {
    const btn = new St.Button({
        style_class: `gw-icon-button ${extraClass}`,
        can_focus: true,
        track_hover: true,
        accessible_name: tooltip,
        child: new St.Icon({gicon, icon_size: 16}),
        y_align: Clutter.ActorAlign.CENTER,
    });
    btn.connect('clicked', () => onClick());
    return btn;
}

function themed(name) {
    return new Gio.ThemedIcon({name});
}

export const Indicator = GObject.registerClass(
class GithubWatchIndicator extends PanelMenu.Button {
    _init(ext, alerts) {
        super._init(0.5, 'GitHub Watch');
        this._ext = ext;
        this._alerts = alerts;
        this._settings = ext.getSettings();
        this._poller = null;
        this._rebuildId = 0;
        this._liveId = 0;

        // ---- panel button: icon + active count + unseen-result dot
        const box = new St.BoxLayout({style_class: 'panel-status-menu-box gw-panel'});
        this._panelIcon = new St.Icon({gicon: alerts.icon('github-watch-symbolic'), style_class: 'system-status-icon'});
        this._countLabel = new St.Label({style_class: 'gw-count', y_align: Clutter.ActorAlign.CENTER, visible: false});
        this._dot = new St.Widget({style_class: 'gw-dot', y_align: Clutter.ActorAlign.START, visible: false});
        box.add_child(this._panelIcon);
        box.add_child(this._countLabel);
        box.add_child(this._dot);
        this.add_child(box);

        this._buildMenu();

        this.menu.connect('open-state-changed', (_m, open) => {
            if (open) {
                this._poller?.markSeen();
                this._sniffClipboard();
                this._rebuild();
                this._liveId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 20, () => {
                    this._rebuild();
                    return GLib.SOURCE_CONTINUE;
                });
            } else if (this._liveId) {
                GLib.source_remove(this._liveId);
                this._liveId = 0;
            }
        });
    }

    setPoller(poller) {
        this._poller = poller;
        this.queueRebuild();
    }

    // ---- menu -------------------------------------------------------------------

    _buildMenu() {
        this.menu.box.add_style_class_name('gw-menu');

        // Input row
        const addItem = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false, style_class: 'gw-add-item'});
        const addBox = vbox({x_expand: true});
        const entryRow = new St.BoxLayout({x_expand: true, style_class: 'gw-entry-row'});
        this._entry = new St.Entry({
            style_class: 'gw-entry',
            hint_text: 'Paste a PR or Actions run URL…',
            can_focus: true,
            x_expand: true,
        });
        this._entry.clutter_text.connect('activate', () => this._submit());
        this._entry.clutter_text.connect('text-changed', () => this._setHint(null));
        entryRow.add_child(this._entry);
        entryRow.add_child(iconButton(themed('list-add-symbolic'), 'Watch', () => this._submit(), 'gw-add-button'));
        this._hint = new St.Label({style_class: 'gw-hint', visible: false, x_expand: true});
        this._hint.clutter_text.line_wrap = true;
        addBox.add_child(entryRow);
        addBox.add_child(this._hint);
        addItem.add_child(addBox);
        this.menu.addMenuItem(addItem);

        // Scrollable list
        const listItem = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false, style_class: 'gw-list-item'});
        this._list = vbox({x_expand: true, style_class: 'gw-list'});
        this._scroll = new St.ScrollView({
            style_class: 'gw-scroll',
            x_expand: true,
            overlay_scrollbars: true,
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
        });
        this._scroll.set_child(this._list);
        listItem.add_child(this._scroll);
        this.menu.addMenuItem(listItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        // Footer
        const footer = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false, style_class: 'gw-footer'});
        this._footerLabel = new St.Label({style_class: 'gw-footer-label', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        footer.add_child(this._footerLabel);
        footer.add_child(iconButton(themed('view-refresh-symbolic'), 'Check now', () => this._poller?.refreshNow()));
        this._clearBtn = iconButton(themed('edit-clear-all-symbolic'), 'Clear finished', () => this._poller?.clearFinished());
        footer.add_child(this._clearBtn);
        this._soundBtn = iconButton(themed('audio-volume-high-symbolic'), 'Sound on/off', () =>
            this._settings.set_boolean('sound-enabled', !this._settings.get_boolean('sound-enabled')));
        footer.add_child(this._soundBtn);
        footer.add_child(iconButton(themed('preferences-system-symbolic'), 'Settings', () => {
            this.menu.close();
            this._ext.openPreferences();
        }));
        this.menu.addMenuItem(footer);

        this._soundId = this._settings.connect('changed::sound-enabled', () => this._syncSoundBtn());
        this._syncSoundBtn();
    }

    _syncSoundBtn() {
        const on = this._settings.get_boolean('sound-enabled');
        this._soundBtn.child.gicon = themed(on ? 'audio-volume-high-symbolic' : 'audio-volume-muted-symbolic');
        this._soundBtn.accessible_name = on ? 'Mute sound' : 'Unmute sound';
    }

    _setHint(text, isError = false) {
        this._hint.visible = !!text;
        this._hint.text = text ?? '';
        if (isError)
            this._hint.add_style_class_name('gw-error');
        else
            this._hint.remove_style_class_name('gw-error');
    }

    _submit() {
        const text = this._entry.text.trim();
        if (!text)
            return;
        const res = this._poller.add(text);
        if (!res.ok) {
            this._setHint(`${res.error}. Try …/pull/123, …/actions/runs/456 or owner/repo#123`, true);
            return;
        }
        this._entry.text = '';
        this._setHint(res.duplicate ? 'Already watched' : null);
    }

    _sniffClipboard() {
        if (this._entry.text)
            return;
        St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (_c, text) => {
            const parsed = GH.parseRef(text);
            if (!parsed || this._entry.text)
                return;
            const known = this._poller?.items.find(i => i.id === parsed.id);
            if (known && known.active)
                return;
            this._entry.text = text.trim();
            this._setHint('Copied link detected: press Enter to watch it');
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                this._entry.grab_key_focus();
                this._entry.clutter_text.set_selection(0, -1);
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    // ---- rendering ------------------------------------------------------------

    queueRebuild() {
        if (this._rebuildId)
            return;
        this._rebuildId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._rebuildId = 0;
            this._rebuild();
            return GLib.SOURCE_REMOVE;
        });
    }

    _rebuild() {
        const p = this._poller;
        if (!p)
            return;
        const items = p.items;
        const active = p.activeCount;

        // Panel state
        this._countLabel.text = String(active);
        this._countLabel.visible = active > 0;
        const unseen = items.filter(i => i.unseen);
        this._dot.visible = unseen.length > 0;
        this._dot.remove_style_class_name('gw-dot-failure');
        if (unseen.some(i => i.status === 'failure'))
            this._dot.add_style_class_name('gw-dot-failure');
        if (active)
            this._panelIcon.add_style_class_name('gw-watching');
        else
            this._panelIcon.remove_style_class_name('gw-watching');

        if (!this.menu.isOpen)
            return;

        // List
        this._list.destroy_all_children();
        if (!items.length) {
            const empty = vbox({style_class: 'gw-empty', x_expand: true});
            empty.add_child(new St.Label({text: 'Nothing watched yet', style_class: 'gw-empty-title'}));
            const sub = new St.Label({
                text: 'Copy a pull request or Actions run link and open this menu.\nYou’ll get a ping when it’s ready, so there’s no need to keep checking.',
                style_class: 'gw-empty-sub',
            });
            sub.clutter_text.line_wrap = true;
            empty.add_child(sub);
            this._list.add_child(empty);
        }
        const now = Date.now();
        for (const it of items)
            this._list.add_child(this._row(it, now));

        // Footer
        const finished = items.length - active;
        this._clearBtn.visible = finished > 0;
        let footer;
        if (!p.ghPath)
            footer = '⚠ gh not found: see Settings';
        else if (active) {
            const next = p.nextTick ? Math.max(0, (p.nextTick - now) / 1000) : 0;
            footer = `Watching ${active} · next check in ${GH.formatDuration(next)}`;
        } else {
            footer = items.length ? 'All done: nothing to poll' : 'Idle';
        }
        this._footerLabel.text = footer;
    }

    _statusIcon(it) {
        const busy = this._poller.isBusy(it.id);
        if (it.active && it.error && !busy)
            return ['dialog-warning-symbolic', 'gw-st-warn'];
        if (it.active)
            return it.draft ? ['media-playback-pause-symbolic', 'gw-st-muted'] : ['content-loading-symbolic', 'gw-st-running'];
        switch (it.status) {
        case 'success': return ['object-select-symbolic', 'gw-st-success'];
        case 'failure': return ['dialog-error-symbolic', 'gw-st-failure'];
        case 'merged': return ['gw-merge-symbolic', 'gw-st-merged'];
        default: return ['process-stop-symbolic', 'gw-st-muted'];
        }
    }

    _row(it, now) {
        const row = new St.BoxLayout({style_class: `gw-row${it.active ? '' : ' gw-row-done'}`, x_expand: true});

        const [iconName, cls] = this._statusIcon(it);
        const gicon = iconName.startsWith('gw-') ? this._alerts.icon(iconName) : themed(iconName);

        const main = new St.Button({style_class: 'gw-row-main', x_expand: true, can_focus: true, track_hover: true});
        const mainBox = new St.BoxLayout({x_expand: true});
        mainBox.add_child(new St.Icon({gicon, icon_size: 16, style_class: `gw-status ${cls}`, y_align: Clutter.ActorAlign.START}));

        const text = vbox({x_expand: true, style_class: 'gw-text'});
        const title = new St.Label({text: it.title || GH.shortRef(it), style_class: 'gw-title'});
        title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        const kind = it.kind === GH.Kind.PR ? 'PR' : 'CI';
        const sub = new St.Label({text: `${kind} · ${GH.shortRef(it)}`, style_class: 'gw-sub'});
        sub.clutter_text.ellipsize = Pango.EllipsizeMode.END;

        const parts = [];
        if (it.error && it.active)
            parts.push(it.error);
        else if (it.detail)
            parts.push(it.detail);
        else
            parts.push('checking…');
        const timing = it.kind === GH.Kind.RUN ? GH.runTiming(it, now) : null;
        if (timing)
            parts.push(timing);
        if (it.active)
            parts.push(this._poller.isBusy(it.id) ? 'checking now' : `checked ${GH.formatAgo(it.lastChecked, now)}`);
        const status = new St.Label({text: parts.join(' · '), style_class: `gw-detail${it.error && it.active ? ' gw-error' : ''}`});
        status.clutter_text.ellipsize = Pango.EllipsizeMode.END;

        text.add_child(title);
        text.add_child(sub);
        text.add_child(status);
        mainBox.add_child(text);
        main.set_child(mainBox);
        main.connect('clicked', () => this._open(it.url));
        row.add_child(main);

        const actions = new St.BoxLayout({style_class: 'gw-actions', y_align: Clutter.ActorAlign.CENTER});
        actions.add_child(iconButton(this._alerts.icon('gw-external-symbolic'), 'Open in browser', () => this._open(it.url)));
        if (!it.active)
            actions.add_child(iconButton(themed('view-refresh-symbolic'), 'Watch again', () => this._poller.rewatch(it.id)));
        actions.add_child(iconButton(themed('user-trash-symbolic'), 'Remove', () => this._poller.remove(it.id), 'gw-danger'));
        row.add_child(actions);
        return row;
    }

    _open(url) {
        this.menu.close();
        openUri(url);
    }

    destroy() {
        if (this._rebuildId)
            GLib.source_remove(this._rebuildId);
        if (this._liveId)
            GLib.source_remove(this._liveId);
        this._rebuildId = this._liveId = 0;
        if (this._soundId)
            this._settings.disconnect(this._soundId);
        this._soundId = 0;
        super.destroy();
    }
});
