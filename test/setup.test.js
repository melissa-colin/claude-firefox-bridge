'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const INSTALL = path.join(__dirname, '..', 'host', 'install.js');

test('the installer adds /teacher, and never replaces one that the user changed', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cfb-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CLAUDE_FIREFOX_BRIDGE_DIR: path.join(home, 'state') };
  delete env.SIDEPAW_COURSES;
  const run = (...args) => execFileSync(process.execPath, [INSTALL, ...args], { env, encoding: 'utf8' });
  const skill = path.join(home, '.claude', 'skills', 'teacher');
  const main = path.join(skill, 'SKILL.md');

  run('--check');
  assert.ok(!fs.existsSync(path.join(home, 'state')) && !fs.existsSync(skill), '--check changes nothing');
  assert.match(run('--no-claude', '--courses', path.join(home, 'cours')), /Skill \/teacher installed/);
  assert.ok(fs.existsSync(path.join(skill, 'template', 'publish.py')));
  assert.ok(fs.existsSync(path.join(home, '.mozilla', 'native-messaging-hosts', 'claude_firefox_bridge.json')) || process.platform !== 'linux');

  assert.match(run('--no-claude'), /Skill \/teacher installed/, 'updates its own copy');
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'state', 'config.json'), 'utf8')).courses, path.join(home, 'cours'), 'keeps the course folder');
  assert.match(run('--check'), /cours \(0 courses\)[\s\S]*Skill \/teacher: installed\n/);

  fs.appendFileSync(main, 'mine');
  assert.match(run('--no-claude'), /left as it is/);
  assert.match(fs.readFileSync(main, 'utf8'), /mine$/);
  run('--uninstall');
  assert.ok(fs.existsSync(main), 'uninstalling keeps it too');

  fs.rmSync(skill, { recursive: true });
  fs.mkdirSync(skill);
  fs.writeFileSync(main, 'own skill');
  run('--no-claude');
  assert.equal(fs.readFileSync(main, 'utf8'), 'own skill');
});

test('the skill has nothing personal in it', () => {
  const dir = path.join(__dirname, '..', 'skills');
  for (const f of fs.readdirSync(dir, { recursive: true })) {
    const file = path.join(dir, f);
    if (fs.statSync(file).isFile()) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /\/home\/|gdrive|conda|tdah|adhd|@[a-z-]+\.(?:fr|com)/i, f);
  }
});
