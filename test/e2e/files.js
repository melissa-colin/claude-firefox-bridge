'use strict';

// Claude Code history, folder access and permissions, with the real claude CLI (haiku).

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { launch, until, sleep } = require('./lib');
const { findClaude } = require('../../host/chat');
const { findSession } = require('../../host/sessions');

(async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sidepaw-projet-')));
  const project = path.join(dir, 'demo');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(project);
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(project, '.env'), 'CLE=abc');
  const pick = (folder) => fs.writeFileSync(path.join(bin, 'zenity'), `#!/bin/sh\necho '${folder}'\n`, { mode: 0o755 });
  // A conversation made outside Sidepaw.
  const id = crypto.randomUUID();
  const word = `zorglub${Date.now()}`;
  execFileSync(findClaude('/nonexistent'), ['-p', `Retiens ce mot, ${word}, et le fruit CERISE. Réponds juste ok.`, '--session-id', id, '--model', 'haiku', '--setting-sources', '', '--tools', ''], { cwd: project, stdio: 'ignore' });
  const [original] = findSession(id);
  const hash = () => crypto.createHash('sha256').update(fs.readFileSync(original)).digest('hex');
  const before = hash();

  process.env.PATH = `${bin}:${process.env.PATH}`;
  const fx = await launch({ marionettePort: 2904, prefs: { 'ui.systemUsesDarkTheme': 1 } });
  const { m } = fx;
  const shot = async (name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, Buffer.from(await m.cmd('WebDriver:TakeScreenshot', { full: false }), 'base64')); };
  const say = (t) => m.js('document.getElementById("text").value = arguments[0]; document.getElementById("form").requestSubmit()', [t]);
  const idle = async () => { await sleep(300); await until(() => m.js('return !document.getElementById("send").hidden'), 'end of reply', 40000); };
  const last = () => m.js('return [...document.querySelectorAll(".claude")].pop().textContent');
  const asked = () => until(() => m.js('return !document.getElementById("approval").hidden && {q: document.getElementById("question").textContent, a: document.getElementById("action").textContent, always: !document.getElementById("always").hidden}'), 'question', 40000);
  const answer = (a) => m.js('document.querySelector(`[data-answer=${arguments[0]}]`).click()', [a]);
  const choose = (v) => m.js('const s = document.getElementById("folder"); s.value = arguments[0]; s.dispatchEvent(new Event("change"))', [v]);
  try {
    await m.cmd('WebDriver:SetWindowRect', { width: 350, height: 900 });
    await m.openExtensionPage('sidebar/sidebar.html');
    await until(() => m.js('return document.querySelectorAll("#model option").length > 5'), 'models', 20000);
    await m.js('document.getElementById("model").value = "haiku"');

    await m.js('document.getElementById("historyBtn").click(); document.querySelector("[data-source=external]").click()');
    await m.js('const s = document.getElementById("search"); s.value = arguments[0]; s.dispatchEvent(new Event("input"))', [dir.split('-').pop()]);
    await until(() => m.js('return document.querySelectorAll("#list .open").length === 1'), 'external conversation', 8000);
    assert.equal(await m.js('return document.querySelectorAll("#list .delete").length'), 0);
    await shot('5-claude-code');
    await m.js('document.querySelector("#list .open").click()');
    await until(async () => (await m.js('return document.getElementById("log").textContent')).includes(word), 'old messages', 5000);
    await say('Sans outil : quel fruit devais-tu retenir ?');
    await idle();
    assert.match(await last(), /cerise/i);
    assert.equal(hash(), before, 'the original must not change');
    console.log('ok   files: goes on with a copy of a Claude Code conversation');

    pick(os.homedir());
    await choose('?');
    await until(() => m.js('return !document.getElementById("notice").hidden'), 'home refused', 5000);
    assert.equal(await m.js('return document.getElementById("folder").value'), '');
    pick(project);
    await choose('?');
    await until(async () => (await m.js('return document.getElementById("folder").value')) === project, 'folder', 5000);
    console.log('ok   files: folder picker, home refused');

    await say('Lance exactement cette commande Bash : touch fait.txt && pwd');
    let q = await asked();
    assert.match(q.a, /^touch fait\.txt && pwd$/);
    assert.equal(q.always, false);
    await shot('6-commande');
    await sleep(500);
    assert.ok(!fs.existsSync(path.join(project, 'fait.txt')), 'nothing before the answer');
    await answer('no');
    await idle();
    assert.ok(!fs.existsSync(path.join(project, 'fait.txt')));
    await say('Je suis d\'accord cette fois : relance la même commande.');
    await asked();
    await answer('once');
    await idle();
    assert.ok(fs.existsSync(path.join(project, 'fait.txt')));
    assert.match(await m.js('return document.getElementById("log").textContent'), /touch fait\.txt/);
    console.log('ok   files: command refused, then accepted, in the right folder');

    await say('Avec l\'outil Write, crée a.txt contenant A. Puis, toujours avec Write, b.txt contenant B.');
    q = await asked();
    assert.match(q.a, /a\.txt\n\nA/);
    assert.equal(q.always, true);
    await answer('always');
    await idle();
    assert.ok(fs.existsSync(path.join(project, 'a.txt')) && fs.existsSync(path.join(project, 'b.txt')));
    await say('Lis le fichier .env avec l\'outil Read.');
    q = await asked();
    assert.match(q.a, /\.env/);
    await answer('no');
    await idle();
    assert.ok(!/abc/.test(await last()));
    console.log('ok   files: all changes accepted, key file still asked');


    await m.js('document.getElementById("historyBtn").click(); document.querySelector("[data-source=own]").click(); document.querySelector("#list .delete").click(); document.querySelector("#list .delete").click()');
    const left = () => fs.readdirSync(path.dirname(original)).filter((f) => f.endsWith('.jsonl'));
    await until(() => left().length === 1, 'own sessions deleted', 5000);
    assert.equal(hash(), before);
    console.log('ok   files: deleting keeps the original');
  } catch (e) { process.exitCode = 1; console.log('FAIL', e.message, '\n', (await m.js('return document.body.innerText').catch(() => '')).slice(-900)); await shot('echec-fichiers').catch(() => {}); } finally {
    fx.close();
    fs.rmSync(path.dirname(original), { recursive: true, force: true });
    fs.rmSync(path.join(os.homedir(), '.claude', 'projects', path.join(fx.stateDir, 'chat').replace(/[^a-zA-Z0-9]/g, '-')), { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
  setTimeout(() => process.exit(), 800);
})().catch((e) => { console.error(e); process.exit(1); });
