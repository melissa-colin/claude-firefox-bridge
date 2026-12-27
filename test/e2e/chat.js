'use strict';

// Uses the real claude CLI (haiku), so it needs a login and costs a few tokens.

const assert = require('assert');
const fs = require('fs');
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
    await m.cmd('WebDriver:SetWindowRect', { width: 460, height: 800 });
    await m.openExtensionPage('sidebar/sidebar.html');
    await until(() => m.js('return document.getElementById("dot").classList.contains("connected")'), 'connected');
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
    assert.match(t, /✓ Clicks/);
    console.log('ok   chat: approval, page reading, click');

    await say('Ouvre http://localhost:' + port + '/ dans un nouvel onglet.');
    await until(() => m.js('return !document.getElementById("approval").hidden'), 'second approval', 40000);
    await m.js('document.querySelector("[data-answer=no]").click()');
    await idle();
    assert.match(await text(), /✗ Opens a tab/);
    console.log('ok   chat: refusal');

    await say('Sans réfléchir ni utiliser d\'outil, compte de 1 à 600, un nombre par ligne.');
    await until(() => m.js('const c = document.querySelectorAll(".claude"); return c[c.length - 1].innerText.length > 300 && !document.getElementById("stop").hidden'), 'streaming', 40000);
    await m.js('document.getElementById("stop").click()');
    const start = Date.now();
    await idle();
    assert.ok(Date.now() - start < 4000);
    assert.ok(!/restarted/.test(await text()));
    console.log('ok   chat: stop');
    await m.js('document.getElementById("reset").click()');
    await until(async () => !(await text()).includes('MIRABELLE'), 'reset');
    console.log('ok   chat: new conversation');
  } catch (e) { process.exitCode = 1; console.log('FAIL', e.message, '\n', await text().catch(() => '')); await shot('echec').catch(() => {}); } finally { fx.close(); server.close(); }
  setTimeout(() => process.exit(), 800);
})().catch((e) => { console.error(e); process.exit(1); });
