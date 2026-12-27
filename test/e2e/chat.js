'use strict';

// Uses the real claude CLI (haiku), so it needs a login and costs a few tokens.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, serve, until } = require('./lib');

(async () => {
  const server = await serve({ '/': '<title>Boutique</title><h1>Boutique</h1><p>Le mot du jour est MIRABELLE.</p><button onclick="document.body.append(\' BRAVO\')">Gagner</button>' });
  const port = server.address().port;
  const fx = await launch({ marionettePort: 2902 });
  const { m } = fx;
  const text = () => m.js('return document.body.innerText');
  const shot = async (name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, Buffer.from(await m.cmd('WebDriver:TakeScreenshot', { full: false }), 'base64')); };
  const say = (t) => m.js('document.getElementById("text").value = arguments[0]; document.getElementById("form").requestSubmit()', [t]);
  const idle = () => until(() => m.js('return document.getElementById("send").hidden === false && document.querySelectorAll(".claude, .error-box").length > 0'), 'end of reply', 60000);
  try {
    await m.cmd('WebDriver:SetWindowRect', { width: 350, height: 900 });
    await m.openExtensionPage('sidebar/sidebar.html');
    await until(() => m.js('return document.querySelectorAll("#model option").length > 5'), 'models', 20000);
    assert.ok(await m.js('return [...document.querySelectorAll("#model optgroup option")].some((o) => /Opus 4/.test(o.textContent))'), 'older versions');
    assert.equal(await m.js('return document.getElementById("offline").hidden'), true);
    await shot('1-vide');
    await m.js('document.getElementById("model").value = "haiku"');
    await say(`Ouvre http://127.0.0.1:${port}/ dans un nouvel onglet avec active=false, lis la page, donne-moi le mot du jour, puis clique sur le bouton Gagner.`);
    await until(() => m.js('return !document.getElementById("approval").hidden'), 'approval', 40000);
    assert.match(await text(), /Allow Claude to open a page on 127\.0\.0\.1\?/);
    await shot('2-autorisation');
    await m.js('document.querySelector("[data-answer=always]").click()');
    await idle();
    await shot('3-reponse');
    const t = await text();
    assert.match(t, /MIRABELLE/);
    assert.match(t, /Clicks/);
    console.log('ok   chat: approval, page reading, click');

    await say('Ouvre http://localhost:' + port + '/ dans un nouvel onglet.');
    await until(() => m.js('return !document.getElementById("approval").hidden'), 'second approval', 40000);
    await m.js('document.querySelector("[data-answer=no]").click()');
    await idle();
    assert.equal(await m.js('return [...document.querySelectorAll(".tool.error")].pop().textContent'), 'Opens a tab');
    console.log('ok   chat: refusal');

    await say('Sans réfléchir ni utiliser d\'outil, compte de 1 à 600, un nombre par ligne.');
    await until(() => m.js('const c = document.querySelectorAll(".claude"); return c[c.length - 1].innerText.length > 300 && !document.getElementById("stop").hidden'), 'streaming', 40000);
    await m.js('document.getElementById("stop").click()');
    const start = Date.now();
    await idle();
    assert.ok(Date.now() - start < 4000);
    console.log('ok   chat: stop');
    const table = await m.js(`const d = document.createElement('div');
      (window.wrappedJSObject || window).renderMarkdown(d, arguments[0]); return d.innerHTML;`, ['Avant\n| Besoin | **Actif** |\n|:---|---|\n| Peau <b> | a \\| b |\n| Seul |\n\nAprès | rien']);
    assert.equal(table, '<p>Avant</p><div class="table"><table><thead><tr><th>Besoin</th><th><strong>Actif</strong></th></tr></thead><tbody><tr><td>Peau &lt;b&gt;</td><td>a | b</td></tr><tr><td>Seul</td><td></td></tr></tbody></table></div><p>Après | rien</p>');
    console.log('ok   chat: tables');
    // A real click: Firefox only lets a page write to the clipboard after one.
    const found = await m.cmd('WebDriver:FindElement', { using: 'css selector', value: '.user .copy' });
    await m.cmd('WebDriver:ElementClick', { id: Object.values(found)[0] });
    await until(() => m.js('return !!document.querySelector(".user .copy.copied")'), 'copied', 3000);
    await m.cmd('Marionette:SetContext', { value: 'chrome' });
    const pasted = await m.js(`const tr = Cc['@mozilla.org/widget/transferable;1'].createInstance(Ci.nsITransferable); tr.init(null); tr.addDataFlavor('text/plain');
      Services.clipboard.getData(tr, Services.clipboard.kGlobalClipboard); const o = {}; tr.getTransferData('text/plain', o); return o.value.QueryInterface(Ci.nsISupportsString).data;`);
    await m.cmd('Marionette:SetContext', { value: 'content' });
    assert.equal(pasted, await m.js('return document.querySelector(".user").textContent'));
    if (process.env.SHOTS) {
      await m.js(`const el = [...document.querySelectorAll('.claude')].pop(); const d = document.createElement('div'); el.prepend(d);
        (window.wrappedJSObject || window).renderMarkdown(d, arguments[0]); document.body.style.width = '330px'; d.scrollIntoView();`, ['| Ton besoin | Actif prouvé | À éviter |\n|---|---|---|\n| Peau très sèche | **Glycérine**, urée 5 % | Huiles essentielles |\n| Pores visibles | Acide salicylique | Gommages à grains |']);
      fs.writeFileSync(`${process.env.SHOTS}/16-tableau.png`, Buffer.from(await m.cmd('WebDriver:TakeScreenshot', { full: false }), 'base64'));
      await m.js('document.body.style.width = ""');
    }
    console.log('ok   chat: copy a message');
    await m.js('document.getElementById("reset").click()');
    await until(async () => !(await text()).includes('MIRABELLE'), 'reset');
    console.log('ok   chat: new conversation');

    const sessions = path.join(os.homedir(), '.claude', 'projects', path.join(fx.stateDir, 'chat').replace(/[^a-zA-Z0-9]/g, '-'));
    assert.equal(fs.readdirSync(sessions).filter((f) => f.endsWith('.jsonl')).length, 1);
    await m.js('document.getElementById("historyBtn").click()');
    await until(() => m.js('return document.querySelectorAll("#list .open").length === 1'), 'history list', 3000);
    await shot('4-historique');
    await m.js('document.querySelector("#list .open").click()');
    await until(async () => (await text()).includes('MIRABELLE'), 'conversation back', 3000);
    await m.js('document.getElementById("model").value = "sonnet"');
    const before = await m.js('return document.querySelectorAll(".claude").length');
    await say('Sans utiliser d\'outil : quel était le mot du jour, en minuscules ?');
    await until(() => m.js('return document.querySelectorAll(".claude").length > arguments[0] && !document.getElementById("send").hidden', [before]), 'reply after resume', 40000);
    assert.match(await m.js('return [...document.querySelectorAll(".claude")].pop().textContent'), /mirabelle/);
    console.log('ok   chat: resume from history with another model');
    await m.js('document.getElementById("historyBtn").click(); document.querySelector("#list .delete").click()');
    assert.equal(await m.js('return document.querySelectorAll("#list .open").length'), 1, 'one click must not delete');
    await m.js('document.querySelector("#list .delete").click()');
    await until(() => m.js('return document.querySelectorAll("#list .open").length === 0'), 'deleted', 3000);
    await until(() => !fs.readdirSync(sessions).some((f) => f.endsWith('.jsonl')), 'session file deleted', 3000);
    fs.rmSync(sessions, { recursive: true, force: true });
    console.log('ok   chat: delete');
  } catch (e) { process.exitCode = 1; console.log('FAIL', e.message, '\n', await text().catch(() => '')); await shot('echec').catch(() => {}); } finally { fx.close(); server.close(); }
  setTimeout(() => process.exit(), 800);
})().catch((e) => { console.error(e); process.exit(1); });
