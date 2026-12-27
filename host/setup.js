'use strict';

// Helpers of the installer: settings, the /teacher skill, and what is missing on this computer.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { configDir } = require('./access');

const SKILL = path.join(__dirname, '..', 'skills', 'teacher');
const MARK = '.sidepaw';

// Keeps the settings that are already there, such as the course folder.
function saveSettings(stateDir, change) {
  const file = path.join(stateDir, 'config.json');
  let now = {};
  try { now = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first time */ }
  fs.writeFileSync(file, `${JSON.stringify({ ...now, ...change }, null, 2)}\n`);
}

function fingerprint(dir) {
  const hash = crypto.createHash('sha256');
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const file = path.join(d, e.name);
      if (e.isDirectory()) walk(file);
      else if (e.name !== MARK) hash.update(`${path.relative(dir, file)}\0`).update(fs.readFileSync(file)).update('\0');
    }
  };
  walk(dir);
  return hash.digest('hex');
}

const teacherDir = () => path.join(configDir(), 'skills', 'teacher');

// Ours means: we installed it and nobody has changed it since. Anything else is the user's own work.
function teacherState() {
  const dir = teacherDir();
  if (!fs.existsSync(dir)) return 'none';
  try { return fs.readFileSync(path.join(dir, MARK), 'utf8').trim() === fingerprint(dir) ? 'ours' : 'changed'; } catch { return 'other'; }
}

function installTeacher() {
  const state = teacherState();
  if (state === 'changed' || state === 'other') return state;
  const dir = teacherDir();
  if (state === 'ours') fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.cpSync(SKILL, dir, { recursive: true });
  fs.writeFileSync(path.join(dir, MARK), `${fingerprint(dir)}\n`);
  return 'installed';
}

function removeTeacher() {
  if (teacherState() !== 'ours') return false;
  fs.rmSync(teacherDir(), { recursive: true, force: true });
  return true;
}

const has = (cmd) => spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { stdio: 'ignore' }).status === 0;
const hasTex = (file) => spawnSync('kpsewhich', [file], { stdio: 'ignore' }).status === 0;

// What each feature needs, and the packages that bring it.
function missing() {
  const linux = process.platform === 'linux';
  const list = [
    { ok: has('claude'), what: 'Claude Code', for: 'everything', how: 'https://claude.com/claude-code' },
    { ok: has('pdftoppm') && has('pdftotext'), what: 'poppler', for: 'Courses', apt: 'poppler-utils', dnf: 'poppler-utils', brew: 'poppler' },
    { ok: has('pdflatex') && ['beamer.cls', 'tcolorbox.sty', 'FiraSans.sty', 'fontawesome5.sty', 'pgfplots.sty'].every(hasTex), what: 'LaTeX, with its packages', for: '/teacher',
      apt: 'texlive-latex-extra texlive-fonts-extra texlive-pictures texlive-lang-french', dnf: 'texlive-scheme-medium texlive-fira texlive-fontawesome5', brew: '--cask mactex' },
    { ok: has('python3'), what: 'Python 3', for: '/teacher', apt: 'python3', dnf: 'python3', brew: 'python' },
  ];
  if (linux) {
    list.push({ ok: has('xdotool'), what: 'xdotool', for: 'Bitwarden sign-in and real key presses', apt: 'xdotool', dnf: 'xdotool' });
    list.push({ ok: has('zenity'), what: 'zenity', for: 'choosing a folder in the chat', apt: 'zenity', dnf: 'zenity' });
  }
  return list;
}

function reportMissing(log = console.log) {
  const list = missing();
  log('\nOn this computer:');
  for (const n of list) log(`  ${n.ok ? 'ok      ' : 'MISSING '} ${n.what} (for ${n.for})${n.ok || !n.how ? '' : `: ${n.how}`}`);
  const manager = process.platform === 'darwin' ? 'brew' : has('apt-get') ? 'apt' : has('dnf') ? 'dnf' : null;
  const packages = manager ? list.filter((n) => !n.ok && n[manager]).map((n) => n[manager]) : [];
  if (packages.length) {
    log('\nTo add what is missing (each one is optional):');
    if (manager === 'brew') for (const p of packages) log(`  brew install ${p}`);
    else log(`  sudo ${manager} install ${packages.join(' ')}`);
  }
}

module.exports = { saveSettings, installTeacher, removeTeacher, teacherState, teacherDir, reportMissing, fingerprint };
