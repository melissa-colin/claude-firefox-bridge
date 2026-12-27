'use strict';

const assert = require('assert');
const { execFileSync } = require('child_process');
const { launch, serve, until } = require('./lib');

const PAGES = {
  '/': (port) => `<title>Principale</title><h1>Accueil</h1><p>IBAN FR76 3000 6000 0112 3456 7890 189</p>
<button id="b" onclick="document.title = event.isTrusted ? 'VRAI' : 'SIMULE'">Tester</button>
<input type="checkbox" id="c" aria-label="Case" onclick="document.title = 'case ' + event.isTrusted">
<div id="d" onclick="1" style="cursor:pointer">Pas focalisable</div>
<iframe src="http://localhost:${port}/cadre" width="400" height="150"></iframe>
<iframe srcdoc="<p>Contenu srcdoc</p>" width="300" height="60"></iframe>
<iframe src="http://bloque.localhost:${port}/secret" width="300" height="60"></iframe>
<iframe src="http://localhost:${port}/cadre?cache" style="display:none"></iframe>
<script>console.log('bonjour', {a: 1}, 'Bearer abcdefgh12345'); console.error(new TypeError('casse'));
fetch('/api?token=SECRET123&q=ok'); fetch('/absent'); setTimeout(() => { throw new Error('oups') }, 50);
Promise.reject(new Error('promesse'))</script>`,
  '/cadre': `<h2>Dans le cadre</h2><input id="i" aria-label="Nom"><button id="fb" onclick="this.textContent = 'fait ' + event.isTrusted + ' ' + i.value">Valider</button>
<script>var first = console.warn; console.warn('depuis le cadre')</script>`,
  '/secret': 'SOLDE 1234', '/api': 'ok',
};

(async () => {
  const server = await serve(PAGES);
  const port = server.address().port;
  const fx = await launch({ marionettePort: 2901 });
  const { call, m } = fx;
  let n = 0;
  const check = async (name, fn) => {
    const t = Date.now();
    try { await fn(); n++; console.log(`ok   ${name} (${Date.now() - t} ms)`); } catch (e) { process.exitCode = 1; console.log(`FAIL ${name}: ${e.message}`); }
  };
  try {
    // Block a site from the extension's own page, as the popup does.
    await m.openExtensionPage('popup/popup.html');
    await until(() => m.js('return document.getElementById("blocked").value.includes("paypal.com")'), 'default blocked list');
    await m.js('document.getElementById("blocked").value = "bloque.localhost"; document.getElementById("saveBlocked").click()');
    await new Promise((r) => setTimeout(r, 300));
    const tab = await call('tab_open', { url: `http://127.0.0.1:${port}/` });
    const tabId = tab.tabId;
    const title = async () => (await call('tabs_list')).tabs.find((t) => t.tabId === tabId).title;
    const button = async (q) => /\[((?:f\d+:)?e\d+)\]/.exec((await call('read_page', { tabId })).split('\n').find((l) => l.includes(q)))[1];
    let page;
    await check('read_page reads iframes, hides IBAN and blocked frames', async () => {
      page = await until(async () => { const p = await call('read_page', { tabId }); return /Valider/.test(p) && p; }, 'iframe text');
      assert.match(page, /\[f\d+:e\d+\] textbox "Nom"/);
      assert.match(page, /Contenu srcdoc/);
      assert.match(page, /IBAN masqué/);
      assert.match(page, /blocked site/);
      assert.ok(!page.includes('SOLDE') && !page.includes('3000 6000'));
      assert.equal(page.split('Dans le cadre').length, 2, 'hidden iframe must be skipped');
    });
    await check('type and click inside a cross-origin iframe', async () => {
      await call('type', { tabId, ref: await button('"Nom"'), text: 'Zoé' });
      await call('click', { tabId, ref: await button('"Valider"') });
      assert.match(await call('read_page', { tabId }), /fait false Zoé/);
      const frame = (await button('"Nom"')).split(':')[0];
      assert.match(await call('read_page', { tabId, frame }), /Dans le cadre/);
      assert.equal((await call('wait_for', { tabId, frame, text: 'fait' })).done, true);
    });
    await check('read_console: logs, errors, iframe, secrets hidden', async () => {
      const c = await until(async () => { const x = await call('read_console', { tabId }); return /promesse/.test(x) && /oups/.test(x) && /cadre/.test(x) && x; }, 'console', 4000).catch(async (e) => { throw new Error(`${e.message}\n${await call('read_console', { tabId })}`); });
      assert.match(c, /\[log\] bonjour \{"a":1\} Bearer \[masqué\]/);
      assert.match(c, /\[error\] TypeError: casse/);
      assert.match(c, /\[warn\] \(f\d+\) depuis le cadre/);
      // Another tab of the user: nothing recorded, console put back.
      await m.openExtensionPage('popup/popup.html');
      await m.cmd('WebDriver:Navigate', { url: `http://127.0.0.1:${port}/cadre` });
      await until(() => m.js('return location.pathname === "/cadre" && window.first && window.first !== window.console.warn'), 'console restored', 3000);
      assert.ok(!(await call('read_console', { tabId, query: 'depuis le cadre' })).split('\n').some((l) => !/\(f\d+\)/.test(l)));
      const errors = await call('read_console', { tabId, level: 'error' });
      assert.ok(!errors.includes('bonjour'));
    });
    await check('read_network: status, filter, token hidden, blocked frame absent', async () => {
      const all = await call('read_network', { tabId });
      assert.match(all, /GET 200 \S+\/api\?token=HIDDEN&q=ok/);
      assert.ok(!all.includes('SECRET123') && !all.includes('/secret'));
      const failed = await call('read_network', { tabId, failed: true });
      assert.match(failed, /404 \S+\/absent/);
      assert.ok(!failed.includes('/api'));
    });
    await check('simulated click still works', async () => {
      await call('click', { tabId, selector: '#b' });
      assert.equal(await title(), 'SIMULE');
    });
    await check('real click is trusted (button, checkbox, iframe)', async () => {
      const wins = execFileSync('xdotool', ['search', '--onlyvisible', '--class', 'firefox'], { env: fx.env }).toString().trim().split('\n');
      execFileSync('xdotool', ['windowfocus', wins[wins.length - 1]], { env: fx.env });
      await call('click', { tabId, selector: '#b', real: true });
      assert.equal(await title(), 'VRAI');
      await call('click', { tabId, selector: '#c', real: true });
      assert.equal(await title(), 'case true');
      await call('click', { tabId, ref: await button('"fait false'), real: true });
      assert.match(await call('read_page', { tabId }), /fait true Zoé/);
    });
    await check('real click refuses what cannot take the focus', async () => {
      await assert.rejects(call('click', { tabId, selector: '#d', real: true }), /cannot take the keyboard focus/);
      await assert.rejects(call('press_key', { tabId, key: 'a', real: true }), /only support/);
    });
    await check('blocked sites cannot be opened, nor read after a redirect', async () => {
      await assert.rejects(call('tab_open', { url: `http://bloque.localhost:${port}/secret` }), /blocked this site/);
      await assert.rejects(call('navigate', { tabId, url: `bloque.localhost:${port}/secret` }), /blocked|Only http/);
      const before = await m.cmd('WebDriver:GetWindowHandles');
      const t2 = await call('tab_open', { url: `http://127.0.0.1:${port}/api` });
      const handles = await m.cmd('WebDriver:GetWindowHandles');
      await m.cmd('WebDriver:SwitchToWindow', { handle: handles.find((h) => !before.includes(h)) });
      await m.cmd('WebDriver:Navigate', { url: `http://bloque.localhost:${port}/secret` });
      for (const tool of ['read_page', 'screenshot', 'read_console', 'read_network']) await assert.rejects(call(tool, { tabId: t2.tabId }), /blocked this site/);
      assert.ok(!JSON.stringify(await call('tabs_list')).includes('bloque.localhost'));
    });
    await check('screenshot', async () => { assert.ok((await call('screenshot', { tabId })).data.length > 1000); });
  } finally { fx.close(); server.close(); }
  console.log(`${n} passed`);
  setTimeout(() => process.exit(), 800);
})().catch((e) => { console.error(e); process.exit(1); });
