'use strict';

// Real key presses, made by the system and not by the page (event.isTrusted is
// true). Uses xdotool, which GNOME on Wayland also accepts through Xwayland.
// Only a few keys, never text: the extension checks the focus just before.

const { execFile } = require('child_process');

const KEYS = {
  Enter: 'Return', ' ': 'space', Tab: 'Tab', Escape: 'Escape',
  BitwardenFill: 'ctrl+shift+l', // only sent by login_fill, never by press_key
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
};

function pressRealKey(key) {
  return new Promise((resolve, reject) => {
    if (!Object.prototype.hasOwnProperty.call(KEYS, key)) { reject(new Error(`Key not allowed for real input: ${key}`)); return; }
    if (process.platform !== 'linux') { reject(new Error('Real input only works on Linux for now.')); return; }
    const env = { ...process.env, DISPLAY: process.env.DISPLAY || ':0' };
    execFile('xdotool', ['key', KEYS[key]], { env, timeout: 5000 }, (e, _out, err) => {
      if (!e) resolve(true);
      else reject(new Error(e.code === 'ENOENT' ? 'xdotool is not installed.' : `xdotool failed: ${(err || e.message).trim()}`));
    });
  });
}

module.exports = { pressRealKey, KEYS };
