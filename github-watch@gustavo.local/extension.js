import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Alerts} from './lib/alerts.js';
import {Indicator} from './lib/indicator.js';
import {Poller} from './lib/poller.js';

export default class GithubWatchExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._alerts = new Alerts(this._settings, this.dir.get_child('icons'));
        this._indicator = new Indicator(this, this._alerts);
        this._poller = new Poller(this._settings, this._alerts, () => this._indicator?.queueRebuild());
        this._indicator.setPoller(this._poller);
        Main.panel.addToStatusArea(this.uuid, this._indicator);

        this._settingsIds = [
            // The preferences window lives in another process, so its Test
            // button bumps this key and the real alert is fired from here.
            this._settings.connect('changed::test-trigger', () => this._alerts.test()),
            // Preview the sound when one is picked in the preferences.
            this._settings.connect('changed::sound-choice', () => this._alerts.playSound()),
        ];
    }

    disable() {
        for (const id of this._settingsIds ?? [])
            this._settings.disconnect(id);
        this._settingsIds = null;
        this._poller?.destroy();
        this._poller = null;
        this._indicator?.destroy();
        this._indicator = null;
        this._alerts?.destroy();
        this._alerts = null;
        this._settings = null;
    }
}
