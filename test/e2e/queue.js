'use strict';

// Messages written during a reply. Uses the real claude CLI (haiku), like chat.js.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, until } = require('./lib');

(async () => {
  const fx = await launch({ marionettePort: 2907, prefs: { 'ui.systemUsesDarkTheme': 1 } });
  const { m } = fx;
  const say = (t) => m.js('const x = document.getElementById("text"); x.value = arguments[0]; x.dispatchEvent(new Event("input")); document.getElementById("form").requestSubmit()', [t]);
  const texts = (css) => m.js('return [...document.querySelectorAll(arguments[0])].map((e) => e.textContent)', [css]);
  const visible = (id) => m.js('return !document.getElementById(arguments[0]).hidden', [id]);
  const idle = () => until(async () => !await visible('stop'), 'end of replies', 45000);
  const streaming = () => until(() => m.js('const c = [...document.querySelectorAll(".claude")].pop(); return c && c.innerText.length > 100'), 'streaming', 30000);
  const count = 'Sans réfléchir ni utiliser d\'outil, compte de 1 à 150, un nombre par ligne.';
  try {
    await m.openExtensionPage('sidebar/sidebar.html');
    await until(() => m.js('return document.querySelectorAll("#model option").length > 5'), 'models', 20000);
    await m.js('document.getElementById("model").value = "haiku"');
    await say(count);
    await streaming();
    assert.equal(await visible('send'), false);
    for (const word of ['PAPAYE', 'RETIRE', 'KIWI']) await say(`Réponds seulement le mot ${word}.`);
    await until(async () => (await texts('#queueList span')).length === 3, 'three waiting messages', 2000);
    assert.equal((await texts('.user')).length, 1);
    if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/17-attente.png`, Buffer.from(await m.cmd('WebDriver:TakeScreenshot', { full: false }), 'base64'));
    await m.js('document.querySelectorAll("#queueList button")[1].click()');
    await until(async () => (await texts('#queueList span')).length === 2, 'one removed', 2000);
    await until(async () => (await texts('.user')).length === 3, 'sent one after the other', 45000);
    await idle();
    assert.equal(await visible('queue'), false);
    const log = await m.js('return [...document.querySelectorAll("#log > .user, #log > .claude, #log > .error-box")].map((e) => e.className + ":" + e.textContent)');
    assert.equal(log.length, 6, JSON.stringify(log.map((l) => l.slice(0, 80))));
    assert.match(log[1], /150/, 'the first reply is not cut');
    assert.match(log[2], /^user:.*PAPAYE/);
    assert.match(log[3], /^claude:.*PAPAYE/);
    assert.match(log[4], /^user:.*KIWI/);
    assert.match(log[5], /^claude:.*KIWI/);
    console.log('ok   queue: sent in order after the reply, one removed');

    await m.js('document.getElementById("reset").click()');
    await until(() => visible('empty'), 'new conversation', 3000);
    await say(count);
    await streaming();
    await say('Un.');
    await say('Deux.');
    await until(async () => (await texts('#queueList span')).length === 2, 'two waiting', 2000);
    await m.js('document.getElementById("stop").click()');
    await idle();
    assert.equal(await m.js('return document.getElementById("text").value'), 'Un.\n\nDeux.');
    assert.equal((await texts('.user')).length, 1);
    assert.equal(await visible('send'), true);
    console.log('ok   queue: stop gives the waiting messages back');
  } catch (e) { process.exitCode = 1; console.log('FAIL', e.message, '\n', (await m.js('return document.body.innerText').catch(() => '')).slice(-500)); } finally {
    fx.close();
    fs.rmSync(path.join(os.homedir(), '.claude', 'projects', path.join(fx.stateDir, 'chat').replace(/[^a-zA-Z0-9]/g, '-')), { recursive: true, force: true });
  }
  setTimeout(() => process.exit(), 800);
})().catch((e) => { console.error(e); process.exit(1); });
