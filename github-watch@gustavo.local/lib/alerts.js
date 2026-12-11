// Desktop notifications and sounds, using only in-process Shell APIs
// (no notify-send and no audio player subprocess).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

const SOUND_DIR = '/usr/share/sounds/freedesktop/stereo';
export const SOUNDS = {
    chime: {file: 'complete.oga', theme: 'complete'},
    bell: {file: 'bell.oga', theme: 'bell'},
    alert: {file: 'dialog-warning.oga', theme: 'dialog-warning'},
};

export function openUri(uri) {
    try {
        Gio.AppInfo.launch_default_for_uri(uri, global.create_app_launch_context(0, -1));
    } catch (e) {
        logError(e, `GitHub Watch: cannot open ${uri}`);
    }
}

export class Alerts {
    constructor(settings, iconDir) {
        this._settings = settings;
        this._iconDir = iconDir;
        this._source = null;
    }

    icon(name) {
        return Gio.FileIcon.new(this._iconDir.get_child(`${name}.svg`));
    }

    _getSource() {
        if (!this._source) {
            this._source = new MessageTray.Source({
                title: 'GitHub Watch',
                icon: this.icon('github-watch-symbolic'),
            });
            this._source.connect('destroy', () => {
                this._source = null;
            });
            Main.messageTray.add(this._source);
        }
        return this._source;
    }

    /**
     * Send one alert, as a notification and/or a sound depending on the settings.
     *
     * @param {object} ev - {title, body, url}
     * @param {object} [opts] - {force: true} ignores the on/off switches (used by Test)
     */
    notify(ev, opts = {}) {
        const wantNotif = opts.force || this._settings.get_boolean('notifications-enabled');
        const wantSound = opts.force || this._settings.get_boolean('sound-enabled');

        if (wantNotif) {
            const source = this._getSource();
            const n = new MessageTray.Notification({
                source,
                title: ev.title,
                body: ev.body ?? '',
                gicon: this.icon('github-watch-symbolic'),
                urgency: MessageTray.Urgency.NORMAL,
            });
            if (ev.url) {
                n.addAction('Open', () => openUri(ev.url));
                n.connect('activated', () => openUri(ev.url));
            }
            source.addNotification(n);
        }
        if (wantSound)
            this.playSound();
    }

    playSound(choice = this._settings.get_string('sound-choice')) {
        const s = SOUNDS[choice] ?? SOUNDS.chime;
        try {
            const player = global.display.get_sound_player();
            const path = GLib.build_filenamev([SOUND_DIR, s.file]);
            if (GLib.file_test(path, GLib.FileTest.EXISTS))
                player.play_from_file(Gio.File.new_for_path(path), 'GitHub Watch', null);
            else
                player.play_from_theme(s.theme, 'GitHub Watch', null);
        } catch (e) {
            logError(e, 'GitHub Watch: cannot play sound');
        }
    }

    test() {
        this.notify({
            title: '🚀 Ready to merge: octo/repo#42',
            body: 'This is a test alert from GitHub Watch.\nReal alerts look like this.',
        }, {force: true});
    }

    destroy() {
        this._source?.destroy();
        this._source = null;
    }
}
