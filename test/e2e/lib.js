'use strict';

// Runs a separate Firefox (FIREFOX_BIN) on a virtual screen, with its own profile.

const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const BRIDGE = path.join(ROOT, 'host', 'bridge.js');
const ID = 'claude-firefox-bridge@melissa-colin.github.io';
const UUID = '11111111-2222-4333-8444-555555555555';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, what, ms = 15000) {
  const start = Date.now();
  for (;;) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    if (Date.now() - start > ms) throw new Error(`Timed out: ${what}`);
    await sleep(100);
  }
}

class Marionette {
  static async connect(port) {
    const m = new Marionette();
    m.waiting = new Map();
    m.id = 0;
    let buf = Buffer.alloc(0);
    await until(() => new Promise((res, rej) => { m.s = net.connect(port, '127.0.0.1', () => res(true)); m.s.on('error', rej); }), 'marionette', 30000);
    m.s.on('data', (c) => {
      buf = Buffer.concat([buf, c]);
      for (;;) {
        const i = buf.indexOf(':');
        if (i < 0) return;
        const n = Number(buf.subarray(0, i));
        if (buf.length < i + 1 + n) return;
        const msg = JSON.parse(buf.subarray(i + 1, i + 1 + n));
        buf = buf.subarray(i + 1 + n);
        if (Array.isArray(msg)) {
          const w = m.waiting.get(msg[1]);
          msg[2] ? w.rej(new Error(msg[2].message)) : w.res(msg[3] && 'value' in msg[3] ? msg[3].value : msg[3]);
        }
      }
    });
    await m.cmd('WebDriver:NewSession', {});
    return m;
  }
  cmd(name, params = {}) {
    const id = ++this.id;
    const body = JSON.stringify([0, id, name, params]);
    this.s.write(`${Buffer.byteLength(body)}:${body}`);
    return new Promise((res, rej) => this.waiting.set(id, { res, rej }));
  }
  // Opens a page of the extension in the current window, and switches to it.
  async openExtensionPage(page) {
    const before = await this.cmd('WebDriver:GetWindowHandles');
    await this.cmd('Marionette:SetContext', { value: 'chrome' });
    await this.js(`gBrowser.selectedTab = gBrowser.addTab(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`, [`moz-extension://${UUID}/${page}`]);
    await this.cmd('Marionette:SetContext', { value: 'content' });
    const handle = await until(async () => (await this.cmd('WebDriver:GetWindowHandles')).find((h) => !before.includes(h)), 'extension page');
    await this.cmd('WebDriver:SwitchToWindow', { handle });
    await until(() => this.js('return document.readyState === "complete" && document.scripts.length > 0'), 'extension page load');
  }
  js(script, args = []) { return this.cmd('WebDriver:ExecuteScript', { script, args }); }
}

function serve(pages) {
  const server = http.createServer((req, res) => {
    const page = pages[req.url.split('?')[0]];
    res.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    res.end(typeof page === 'function' ? page(server.address().port) : page || 'not found');
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

function mcp(stateDir) {
  const proc = spawn(process.execPath, [BRIDGE, 'mcp'], { env: { ...process.env, CLAUDE_FIREFOX_BRIDGE_DIR: stateDir } });
  const waiting = new Map();
  let buf = '';
  let id = 0;
  proc.stdout.on('data', (c) => {
    buf += c;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiting.get(m.id)(m); }
  });
  return {
    proc,
    async call(name, args = {}) {
      const my = ++id;
      const p = new Promise((r) => waiting.set(my, r));
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: my, method: 'tools/call', params: { name, arguments: args } }) + '\n');
      const { result, error } = await p;
      if (error) throw new Error(error.message);
      if (result.isError) throw new Error(result.content[0].text);
      if (result.content[0].type === 'image') return result.content[0];
      try { return JSON.parse(result.content[0].text); } catch { return result.content[0].text; }
    },
  };
}

async function launch({ marionettePort, prefs = {}, addons = [] }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfb-e2e-'));
  const home = path.join(dir, 'home');
  const stateDir = path.join(dir, 'state');
  const profile = path.join(dir, 'profile');
  const hosts = path.join(home, '.mozilla', 'native-messaging-hosts');
  for (const d of [stateDir, profile, hosts]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  // The bridge keeps the real HOME, so that the chat finds the user's claude login.
  const wrapper = path.join(dir, 'host.sh');
  fs.writeFileSync(wrapper, `#!/bin/sh\nHOME='${os.homedir()}' CLAUDE_FIREFOX_BRIDGE_DIR='${stateDir}' exec '${process.execPath}' '${BRIDGE}' native-host 2>>'${dir}/host.log'\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(hosts, 'claude_firefox_bridge.json'), JSON.stringify({ name: 'claude_firefox_bridge', description: 't', path: wrapper, type: 'stdio', allowed_extensions: [ID] }));
  const all = {
    'marionette.port': marionettePort, 'extensions.webextensions.uuids': JSON.stringify({ [ID]: UUID }),
    'browser.shell.checkDefaultBrowser': false, 'datareporting.policy.dataSubmissionEnabled': false, 'app.update.enabled': false,
    'browser.aboutwelcome.enabled': false, 'browser.startup.page': 0, 'toolkit.telemetry.enabled': false, ...prefs,
  };
  fs.writeFileSync(path.join(profile, 'user.js'), Object.entries(all).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));

  // Virtual screen: the real desktop is never touched.
  const xvfb = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1280x900x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
  const display = `:${(await new Promise((r) => xvfb.stdio[3].once('data', r))).toString().trim()}`;
  const env = { ...process.env, HOME: home, DISPLAY: display, GDK_BACKEND: 'x11', MOZ_ENABLE_WAYLAND: '0', MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1', DBUS_SESSION_BUS_ADDRESS: 'disabled:' };
  delete env.WAYLAND_DISPLAY;
  delete env.XAUTHORITY;
  const fx = spawn(process.env.FIREFOX_BIN, ['--marionette', '--no-remote', '--profile', profile, '--width', '1200', '--height', '850'], { env, stdio: 'ignore' });
  const m = await Marionette.connect(marionettePort);
  await m.cmd('Addon:Install', { path: path.join(ROOT, 'extension'), temporary: true });
  for (const a of addons) await m.cmd('Addon:Install', { path: a, temporary: true });
  await until(() => fs.existsSync(path.join(stateDir, 'bridge.sock')), 'bridge socket');
  const client = mcp(stateDir);
  return {
    m, dir, stateDir, display, env, call: client.call,
    close() {
      client.proc.kill(); fx.kill('SIGKILL'); xvfb.kill();
      if (!process.env.KEEP) setTimeout(() => fs.rmSync(dir, { recursive: true, force: true }), 500);
    },
  };
}

module.exports = { launch, serve, until, sleep, UUID };
