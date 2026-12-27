'use strict';

// Bitwarden logins, with a fake vault extension that has the same shortcut.

const assert = require('assert');
const path = require('path');
const { execFileSync } = require('child_process');
const { launch, serve, until, sleep } = require('./lib');

const SECRET = 'Tr3s-Secret!';
const form = (action) => `<title>Connexion</title><form action="${action}"><input name="user" autocomplete="username" aria-label="Identifiant">
<input type="password" name="password" id="p" aria-label="Mot de passe"><button>Entrer</button></form>
<button id="show" type="button" onclick="p.type = p.type === 'text' ? 'password' : 'text'">Afficher</button>
<button id="echo" type="button" onclick="out.textContent = 'Echo ' + p.value">Répéter</button><p id="out"></p>
<script>p.addEventListener('change', () => console.log('fuite ' + p.value))</script>`;
const PAGES = {
  '/': form('/ok'), '/verrouille': form('/ok'), '/rien': '<p>Pas de formulaire</p>', '/ok': '<title>Bienvenue</title><p>Connecté</p><script>console.log("apres")</script>',
};

(async () => {
  const server = await serve(PAGES);
  const base = `http://127.0.0.1:${server.address().port}`;
  const fx = await launch({ marionettePort: 2903, addons: [path.join(__dirname, 'fake-vault')] });
  const { call, m } = fx;
  const seen = []; // everything the tools returned
  const use = async (...a) => { try { const r = await call(...a); seen.push(JSON.stringify(r)); return r; } catch (e) { seen.push(e.message); throw e; } };
  let n = 0;
  const check = async (name, fn) => { try { await fn(); n++; console.log(`ok   ${name}`); } catch (e) { process.exitCode = 1; console.log(`FAIL ${name}: ${e.message}`); } };
  const focus = () => {
    const wins = execFileSync('xdotool', ['search', '--onlyvisible', '--class', 'firefox'], { env: fx.env }).toString().trim().split('\n');
    for (const w of wins) try { execFileSync('xdotool', ['windowfocus', w], { env: fx.env, stdio: 'ignore' }); } catch { /* closed */ }
  };
  // Answers in the separate window.
  const answer = async (id) => {
    const main = await m.cmd('WebDriver:GetWindowHandle');
    await until(async () => {
      for (const h of await m.cmd('WebDriver:GetWindowHandles')) {
        await m.cmd('WebDriver:SwitchToWindow', { handle: h, focus: false });
        if (await m.js('return location.pathname === "/approve/approve.html" && document.getElementById("question").textContent !== ""')) return true;
      }
      return false;
    }, 'approve window', 8000);
    assert.equal(await m.js('return document.getElementById("question").textContent'), 'Allow Claude to sign in to 127.0.0.1 with Bitwarden?');
    if (process.env.SHOTS) require('fs').writeFileSync(`${process.env.SHOTS}/approbation.png`, Buffer.from(await m.cmd('WebDriver:TakeScreenshot', { full: false }), 'base64'));
    assert.equal(await m.js('return document.activeElement === document.body'), true, 'no button may have the focus');
    await until(() => m.js('return !document.getElementById("yes").disabled'), 'yes enabled');
    await m.js('const b = document.getElementById(arguments[0]); setTimeout(() => b.click(), 50)', [id]);
    await m.cmd('WebDriver:SwitchToWindow', { handle: main, focus: false });
    await sleep(500);
    focus();
  };
  try {
    const { tabId } = await use('tab_open', { url: `${base}/` });
    await check('refusal fills nothing', async () => {
      const r = use('login_fill', { tabId });
      r.catch(() => {});
      await answer('no');
      await assert.rejects(r, /did not allow a login/);
      assert.ok(!/value=/.test(await use('read_page', { tabId })));
    });
    await check('fill without submit: the password stays hidden everywhere', async () => {
      const r = use('login_fill', { tabId, submit: false });
      r.catch(() => {});
      await answer('yes');
      assert.deepEqual((await r).filled, { username: true, password: true });
      assert.match(await use('read_page', { tabId }), /value="melissa"[\s\S]*value=\(hidden\)/);
      assert.ok((await call('screenshot', { tabId })).data);
      await use('click', { tabId, selector: '#show' });
      assert.match(await use('read_page', { tabId }), /"Mot de passe" value=\(hidden\)/);
      await assert.rejects(use('screenshot', { tabId }), /shown in clear/);
      await use('click', { tabId, selector: '#show' });
      await use('click', { tabId, selector: '#echo' });
      assert.match(await use('read_page', { tabId }), /Echo \(hidden\)/);
      await assert.rejects(use('screenshot', { tabId }), /shown in clear/);
      assert.match(await use('read_console', { tabId, level: 'all', query: 'fuite' }), /paused/);
    });
    await check('no login field, and Bitwarden shortcut refused by press_key', async () => {
      await use('navigate', { tabId, url: `${base}/rien` });
      await assert.rejects(use('login_fill', { tabId }), /no login field/);
      await assert.rejects(use('press_key', { tabId, key: 'BitwardenFill', real: true }), /only support/);
    });
    await check('locked vault gives a clear message', async () => {
      await use('navigate', { tabId, url: `${base}/verrouille` });
      const r = use('login_fill', { tabId });
      r.catch(() => {});
      await answer('yes');
      await assert.rejects(r, /unlock Bitwarden/);
    });
    await check('login from the sidebar question: signs in, console starts again', async () => {
      await use('navigate', { tabId, url: `${base}/` });
      await m.openExtensionPage('sidebar/sidebar.html');
      const r = use('login_fill', { tabId });
      r.catch(() => {});
      await until(() => m.js('return !document.getElementById("approval").hidden'), 'sidebar question');
      assert.equal(await m.js('return document.getElementById("always").hidden'), true);
      await m.js('document.querySelector("[data-answer=once]").click()');
      await sleep(300);
      focus();
      assert.equal((await r).tab.title, 'Bienvenue');
      await until(async () => /apres/.test(await use('read_console', { tabId })), 'console', 3000);
      assert.match(await use('read_network', { tabId, query: '/ok' }), /password=HIDDEN/);
    });
    await check('the password never left the page through a tool', async () => {
      // Without the last character, which URLs encode in several ways.
      const leaks = seen.filter((s) => s.includes(SECRET.slice(0, -1)));
      assert.deepEqual(leaks, []);
    });
  } finally { fx.close(); server.close(); }
  console.log(`${n} passed`);
  setTimeout(() => process.exit(), 800);
})().catch((e) => { console.error(e); process.exit(1); });
