#!/usr/bin/env node
'use strict';

// Sets up the bridge on this computer:
//  1. registers the native messaging host, so the Firefox extension can start it
//  2. registers the MCP server with Claude Code (if the `claude` CLI is on PATH)
//
//   node host/install.js               install
//   node host/install.js --uninstall   remove everything this script added
//   node host/install.js --no-claude   skip the Claude Code step
//   node host/install.js --no-teacher  skip the /teacher skill
//   node host/install.js --courses <folder>   where the courses are
//   node host/install.js --check       show what is installed, change nothing

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { stateDir } = require('./bridge');
const { findClaude } = require('./chat');
const setup = require('./setup');
const { listCourses } = require('./courses');

const HOST_NAME = 'claude_firefox_bridge';
const EXTENSION_ID = 'claude-firefox-bridge@melissa-colin.github.io';
const MCP_NAME = 'firefox';
const BRIDGE = path.resolve(__dirname, 'bridge.js');
const NODE = process.execPath;
const isWin = process.platform === 'win32';
const REG_KEY = `HKCU\\Software\\Mozilla\\NativeMessagingHosts\\${HOST_NAME}`;

function manifestDir() {
  switch (process.platform) {
    case 'linux': return path.join(os.homedir(), '.mozilla', 'native-messaging-hosts');
    case 'darwin': return path.join(os.homedir(), 'Library', 'Application Support', 'Mozilla', 'NativeMessagingHosts');
    case 'win32': return stateDir();
    default: throw new Error(`Unsupported platform: ${process.platform}`);
  }
}

const manifestPath = path.join(manifestDir(), `${HOST_NAME}.json`);
const wrapperPath = path.join(stateDir(), isWin ? 'native-host.bat' : 'native-host.sh');

function hasClaude() {
  return spawnSync(isWin ? 'where' : 'which', ['claude'], { stdio: 'ignore' }).status === 0;
}

// On Windows claude is a .cmd script, so it runs through the shell: quote what has spaces
// (C:\Program Files\nodejs\node.exe).
function claude(args) {
  const quoted = isWin ? args.map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)) : args;
  return spawnSync('claude', quoted, { stdio: 'pipe', encoding: 'utf8', shell: isWin });
}

// Whether Claude Code has an MCP server with this name, and whether it is this bridge.
function existingServer() {
  const r = claude(['mcp', 'get', MCP_NAME]);
  if (r.status !== 0) return 'none';
  // Also count an entry from an older copy of this folder as ours, so that
  // running the installer again after a move fixes the path.
  return /host[\\/]bridge\.js"? mcp\b/.test(r.stdout || '') ? 'ours' : 'other';
}

function install(registerClaude) {
  fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 });

  // Firefox starts this wrapper. It uses absolute paths, because Firefox
  // may not have the same PATH as your shell (for example with nvm).
  if (isWin) {
    fs.writeFileSync(wrapperPath, `@echo off\r\n"${NODE}" "${BRIDGE}" native-host %*\r\n`);
  } else {
    fs.writeFileSync(wrapperPath, `#!/bin/sh\nexec "${NODE}" "${BRIDGE}" native-host "$@"\n`, { mode: 0o755 });
    fs.chmodSync(wrapperPath, 0o755);
  }

  // The sidebar chat needs to find claude again: Firefox does not have your shell's PATH.
  const onPath = spawnSync(isWin ? 'where' : 'which', ['claude'], { encoding: 'utf8' });
  const claudeBin = (onPath.status === 0 && onPath.stdout.split(/\r?\n/)[0]) || findClaude(stateDir());
  if (claudeBin) setup.saveSettings(stateDir(), { claude: claudeBin });
  else console.log('claude was not found: the sidebar chat will not work until you run this script again.');

  fs.mkdirSync(manifestDir(), { recursive: true });
  const manifest = {
    name: HOST_NAME,
    description: 'Browser Bridge for Claude Code',
    path: wrapperPath,
    type: 'stdio',
    allowed_extensions: [EXTENSION_ID],
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  if (isWin) execFileSync('reg', ['add', REG_KEY, '/ve', '/t', 'REG_SZ', '/d', manifestPath, '/f'], { stdio: 'ignore' });
  console.log(`Native messaging host registered: ${manifestPath}`);

  const mcpArgs = [NODE, BRIDGE, 'mcp'];
  const existing = registerClaude && hasClaude() ? existingServer() : 'none';
  if (existing === 'other') {
    console.log(`Claude Code already has an MCP server named "${MCP_NAME}" that isn't this bridge; it was left as it is.`);
    registerClaude = false;
  } else if (registerClaude && hasClaude()) {
    if (existing === 'ours') claude(['mcp', 'remove', MCP_NAME, '--scope', 'user']);
    const r = claude(['mcp', 'add', '--scope', 'user', MCP_NAME, '--', ...mcpArgs]);
    if (r.status === 0) {
      console.log(`Claude Code MCP server "${MCP_NAME}" registered for your user. Restart Claude Code to load it.`);
    } else {
      console.log(`Could not register with Claude Code:\n${r.stderr || r.stdout}`);
      registerClaude = false;
    }
  } else {
    registerClaude = false;
  }
  if (!registerClaude) {
    console.log('\nTo use it from Claude Code, run:');
    console.log(`  claude mcp add --scope user ${MCP_NAME} -- "${NODE}" "${BRIDGE}" mcp`);
    console.log(`(with another name instead of "${MCP_NAME}" if you already have one by that name)`);
  }

  if (!args.includes('--no-teacher')) {
    const done = setup.installTeacher();
    console.log(done === 'installed' ? 'Skill /teacher installed: type /teacher in Claude Code to make a course.'
      : `You have your own /teacher skill in ${setup.teacherDir()}: it was left as it is.`);
  }
  setup.reportMissing();

  console.log('\nNow restart Firefox and Claude Code.');
  console.log('If you move this folder or change your Node.js install, run this script again.');
  if (process.platform === 'linux') {
    console.log('Firefox from Snap or Flatpak asks once for permission to start the bridge. Choose Allow.');
  }
}

function uninstall() {
  for (const f of [manifestPath, wrapperPath, path.join(stateDir(), 'config.json')]) {
    try { fs.unlinkSync(f); console.log(`Removed ${f}`); } catch { /* not there */ }
  }
  if (setup.removeTeacher()) console.log('Removed the /teacher skill');
  if (isWin) spawnSync('reg', ['delete', REG_KEY, '/f'], { stdio: 'ignore' });
  if (hasClaude() && existingServer() === 'ours') {
    const r = claude(['mcp', 'remove', MCP_NAME, '--scope', 'user']);
    if (r.status === 0) console.log(`Removed Claude Code MCP server "${MCP_NAME}"`);
  }
}

const args = process.argv.slice(2);
const at = args.indexOf('--courses');

async function check() {
  console.log(`Program for Firefox: ${fs.existsSync(manifestPath) ? 'installed' : 'NOT installed'}`);
  const { root, courses } = await listCourses();
  console.log(`Course folder: ${root} (${courses ? `${courses.length} courses` : 'cannot be read'})`);
  console.log(`Skill /teacher: ${{ none: 'not installed', ours: 'installed', changed: 'installed, with your changes', other: 'your own version' }[setup.teacherState()]}`);
  setup.reportMissing();
}

if (Number(process.versions.node.split('.')[0]) < 20) {
  console.error(`Sidepaw needs Node.js 20 or later. This is ${process.versions.node}.`);
  process.exit(1);
}
if (at >= 0) {
  const folder = args[at + 1];
  if (!folder || folder.startsWith('--')) { console.error('Give a folder: --courses <folder>'); process.exit(1); }
  fs.mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.resolve(folder), { recursive: true });
  setup.saveSettings(stateDir(), { courses: path.resolve(folder) });
  console.log(`Course folder: ${path.resolve(folder)}`);
}
if (args.includes('--uninstall')) uninstall();
else if (args.includes('--check')) check();
else install(!args.includes('--no-claude'));
