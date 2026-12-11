import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const SOUND_IDS = ['chime', 'bell', 'alert'];
const SOUND_LABELS = ['Chime', 'Bell', 'Alert'];

function detectGh() {
    const inPath = GLib.find_program_in_path('gh');
    if (inPath)
        return inPath;
    const home = GLib.get_home_dir();
    for (const p of [`${home}/.local/bin/gh`, '/usr/bin/gh', '/usr/local/bin/gh', '/snap/bin/gh',
        '/home/linuxbrew/.linuxbrew/bin/gh', `${home}/.nix-profile/bin/gh`]) {
        if (GLib.file_test(p, GLib.FileTest.IS_EXECUTABLE))
            return p;
    }
    return null;
}

export default class GithubWatchPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(560, 640);

        const page = new Adw.PreferencesPage({title: 'GitHub Watch', icon_name: 'preferences-system-symbolic'});
        window.add(page);

        // ---- Alerts
        const alerts = new Adw.PreferencesGroup({
            title: 'Alerts',
            description: 'How you hear about a finished run or a PR that is ready to merge',
        });
        page.add(alerts);

        const notif = new Adw.SwitchRow({title: 'Desktop notifications', subtitle: 'With an Open button that takes you to GitHub'});
        settings.bind('notifications-enabled', notif, 'active', Gio.SettingsBindFlags.DEFAULT);
        alerts.add(notif);

        const sound = new Adw.SwitchRow({title: 'Bell sound'});
        settings.bind('sound-enabled', sound, 'active', Gio.SettingsBindFlags.DEFAULT);
        alerts.add(sound);

        const choice = new Adw.ComboRow({
            title: 'Sound',
            subtitle: 'Plays a preview when you change it',
            model: Gtk.StringList.new(SOUND_LABELS),
        });
        choice.selected = Math.max(0, SOUND_IDS.indexOf(settings.get_string('sound-choice')));
        choice.connect('notify::selected', () => {
            const id = SOUND_IDS[choice.selected] ?? 'chime';
            if (settings.get_string('sound-choice') !== id)
                settings.set_string('sound-choice', id);
        });
        settings.bind('sound-enabled', choice, 'sensitive', Gio.SettingsBindFlags.GET);
        alerts.add(choice);

        const testRow = new Adw.ActionRow({
            title: 'Test',
            subtitle: 'Shows a sample notification and plays the selected sound',
        });
        const testBtn = new Gtk.Button({label: 'Send test', valign: Gtk.Align.CENTER, css_classes: ['suggested-action']});
        testBtn.connect('clicked', () => settings.set_int64('test-trigger', GLib.get_real_time()));
        testRow.add_suffix(testBtn);
        testRow.activatable_widget = testBtn;
        alerts.add(testRow);

        // ---- Polling
        const polling = new Adw.PreferencesGroup({
            title: 'Checking',
            description: 'gh only runs while something is still being watched. Finished items are never polled again.',
        });
        page.add(polling);

        const interval = Adw.SpinRow.new_with_range(1, 60, 1);
        interval.title = 'Check every';
        interval.subtitle = 'Minutes between checks. Each one costs a single gh call per watched item.';
        settings.bind('interval-minutes', interval, 'value', Gio.SettingsBindFlags.DEFAULT);
        polling.add(interval);

        const detected = detectGh();
        const ghRow = new Adw.EntryRow({
            title: detected ? `gh path (auto-detected: ${detected})` : 'gh path (not found: install gh or enter its path)',
            show_apply_button: true,
        });
        ghRow.text = settings.get_string('gh-path');
        ghRow.connect('apply', () => settings.set_string('gh-path', ghRow.text.trim()));
        polling.add(ghRow);

        const help = new Adw.PreferencesGroup({
            title: 'Tips',
            description: '• Copy a PR or Actions run link, then click the panel icon: it is filled in for you, so just press Enter.\n' +
                '• A PR alerts you once when it is approved and once when its checks finish, and then stops when both are done.\n' +
                '• gh must be logged in: run gh auth login in a terminal.',
        });
        page.add(help);
    }
}
