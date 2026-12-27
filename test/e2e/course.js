'use strict';

// The course page, with a page that behaves like ElevenReader (paragraphs far from the screen are
// not in the page, slow start, marker on the paragraph being read) and the real claude CLI (haiku).

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, serve, until, sleep, UUID } = require('./lib');

const QUIZ = process.argv[2] === 'quiz'; // the second half of the tests, to run beside the first

const READER = `<!DOCTYPE html><title>Faux lecteur</title><style>body{margin:0;font:16px sans-serif}#bar{position:fixed;bottom:0;background:#fff}p{margin:0;height:60px}</style>
<div id="top"><button aria-label="Import">Import</button><div id="cards"></div></div>
<div id="dialog" role="dialog" hidden><input type="file"><button id="up" disabled>Upload</button></div>
<div id="text" style="position:relative"></div><div id="bar"></div>
<script>
const $ = (i) => document.getElementById(i); let paras = [], at = 0, on = false, timer;
document.querySelector('[aria-label=Import]').onclick = () => { $('dialog').hidden = false; };
document.querySelector('input').onchange = async (e) => { window.txt = await e.target.files[0].text(); $('up').disabled = false; };
$('up').onclick = () => setTimeout(() => { localStorage.book = window.txt; localStorage.pos = 0; localStorage.imports = Number(localStorage.imports || 0) + 1; $('dialog').hidden = true; cards(); }, 400);
function cards() { $('cards').innerHTML = ''; const add = (title, line, open) => { const d = document.createElement('div'); d.innerHTML = '<div><h3></h3><p></p></div><button aria-label="Play">Play</button>'; d.querySelector('h3').textContent = title; d.querySelector('p').textContent = line; d.querySelector('h3').onclick = open; $('cards').append(d); };
  add('Cours...', 'Cours tout autre.', () => { throw 1; }); if (localStorage.book) { const l = localStorage.book.split('\\n')[0]; add(l.slice(0, 8) + '...', l, () => { history.pushState(0, '', '/reader/library/u:neuf'); setTimeout(book, 500); }); } }
const CHUNK = 8, H = 60;
function draw() {
  const first = Math.max(0, Math.floor((scrollY - 600) / (H * CHUNK))), last = Math.ceil((scrollY + innerHeight + 600) / (H * CHUNK));
  $('text').innerHTML = '';
  const own = window.begun ? Math.floor(at / CHUNK) : -1; // the real site always keeps the part being read
  for (let c = 0; c * CHUNK < paras.length; c++) {
    if ((c < first || c >= last) && c !== own) continue;
    const d = document.createElement('div'); d.dataset.index = c; d.style = 'position:absolute;top:' + c * CHUNK * H + 'px';
    paras.slice(c * CHUNK, (c + 1) * CHUNK).forEach((t, k) => { const i = c * CHUNK + k, p = document.createElement('p');
      if (i === at && window.begun) p.className = 'x-active-y';
      for (const w of t.split(' ')) { const s = document.createElement('span'); s.textContent = w; p.append(s, ' '); }
      p.onclick = () => { clearTimeout(timer); setTimeout(() => { at = i; localStorage.pos = i; begin(); }, 700); }; d.append(p); });
    $('text').append(d);
  }
}
function begin() { on = true; window.begun = true; bar(); draw(); clearTimeout(timer); timer = setTimeout(step, 350); }
function step() { if (!on) return; if (at < paras.length - 1) { at++; localStorage.pos = at; if (!document.hidden) scrollTo(0, at * H - 300); draw(); timer = setTimeout(step, 350); } else { on = false; bar(); } }
function bar() { $('bar').innerHTML = ''; const b = document.createElement('button'); b.ariaLabel = on ? 'Pause' : 'Play'; b.textContent = '>'; b.onclick = () => { if (on) { on = false; clearTimeout(timer); bar(); } else begin(); }; $('bar').append(b); }
function book() { $('top').hidden = $('dialog').hidden = true; $('top').style.display = $('dialog').style.display = 'none'; paras = localStorage.book.trim().split('\\n\\n'); at = Number(localStorage.pos); $('text').style.height = paras.length * H + 'px'; bar(); draw(); onscroll = draw; }
$('dialog').hidden = true; if (location.pathname.endsWith('u:neuf')) setTimeout(book, 6000); else if (location.pathname.endsWith('u:vieux')) { localStorage.setItem('x', 1); paras = ['Rien', 'à', 'voir']; bar(); draw(); } else setTimeout(cards, 1500);
</script>`;

// A plain PDF with one empty page per slide, each of its own colour.
function pdf(n) {
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Count ${n}/Kids[${Array.from({ length: n }, (_, i) => `${3 + 2 * i} 0 R`).join(' ')}]>>`];
  for (let i = 0; i < n; i++) {
    const c = `${(i % 5) / 5} 0.4 0.6 rg 0 0 160 90 re f`;
    objs.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 160 90]/Contents ${4 + 2 * i} 0 R>>`, `<</Length ${c.length}>>\nstream\n${c}\nendstream`);
  }
  let out = '%PDF-1.4\n';
  const at = objs.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const x = out.length;
  return `${out}xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sidepaw-cours-'));
  const N = 60;
  const course = path.join(dir, 'essai');
  fs.mkdirSync(path.join(course, 'sources'), { recursive: true });
  const slides = Array.from({ length: N }, (_, i) => ({
    slide: i + 1, titre: `sujet ${i + 1}`, chapitre: i < 30 ? 'Partie A' : 'Partie B',
    morceaux: [{ type: 'voix', texte: `Passe à la slide ${i + 1} : sujet ${i + 1}.\n\nExplication numéro ${i + 1}.\n\nEt voilà.` },
      ...(QUIZ && i === 4 ? [{ type: 'voix', texte: 'On a fini. Mets en pause, et redis tout de mémoire. Puis reprends.' }] : []),
      ...(i === 2 ? [...(QUIZ ? [{ type: 'voix', texte: 'Bien. Quelle est la capitale de l\'Australie ?' }, { type: 'pause', texte: 'Réponds à voix haute.' }, { type: 'voix', texte: 'Réponse : c\'est Canberra, et non Sydney.' }] : [{ type: 'pause', texte: 'Dessine un chat.' }, { type: 'voix', texte: 'Bravo pour le chat.' }])] : [])],
  }));
  fs.writeFileSync(path.join(course, 'cours.json'), JSON.stringify({ version: 1, slug: 'essai', titre: 'Cours essai', produit: '2026-12-20T10:00:00+01:00', publie: '2026-12-27', minutes: 75, slides }));
  fs.writeFileSync(path.join(course, 'slides.pdf'), pdf(N));
  fs.writeFileSync(path.join(course, 'contexte.md'), '# Cours essai\n\n## Sources\nsources/note.txt');
  fs.writeFileSync(path.join(course, 'sources', 'note.txt'), 'Le code du laboratoire est MIRTILLE-42.');
  process.env.SIDEPAW_COURSES = dir;
  // Published the same day, made on other dates.
  const other = (slug, titre, produit) => { fs.mkdirSync(path.join(dir, slug)); fs.writeFileSync(path.join(dir, slug, 'cours.json'), JSON.stringify({ titre, produit, publie: '2026-12-27', minutes: 5, slides: slides.slice(0, 2) })); };
  other('ancien', 'Ancien', '2026-11-02T10:00:00+01:00');
  other('milieu', 'Milieu', '2026-12-01T10:00:00+01');

  const server = await serve({ '/reader/library': READER, '/reader/library/u:neuf': READER, '/reader/library/u:vieux': READER });
  const base = `http://localhost:${server.address().port}`;
  const fx = await launch({ marionettePort: QUIZ ? 2906 : 2905, prefs: { 'media.autoplay.default': 0, 'ui.systemUsesDarkTheme': 1 } });
  const { m } = fx;
  const shot = async (name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, Buffer.from(await m.cmd('WebDriver:TakeScreenshot', { full: false }), 'base64')); };
  const get = (id) => m.js('return document.getElementById(arguments[0]).textContent', [id]);
  const visible = (id) => m.js('return !document.getElementById(arguments[0]).hidden', [id]);
  const click = (id) => m.js('document.getElementById(arguments[0]).click()', [id]);
  const slide = async () => Number(/\d+/.exec(await get('where'))[0]);
  const isPlaying = () => m.js('return document.getElementById("play").title === "Pause"');
  try {
    await m.openExtensionPage('course/course.html');
    await m.js('return browser.storage.local.set({ readerUrl: arguments[0], model: "haiku" })', [base]);
    await m.cmd('WebDriver:Refresh');
    await until(() => m.js('return document.querySelectorAll("#list .course").length === 3'), 'library', 6000);
    assert.match(await get('list'), /^Cours essai.*Start.*December 20, 2026.*60 slides, 1 h 15.*Milieu.*Ancien/);
    const page = await m.cmd('WebDriver:GetWindowHandle');
    await m.js('document.querySelector("#list .course").click()');
    await until(() => m.js('const i = document.getElementById("slide"); return i.naturalWidth === 1920'), 'first slide', 8000);
    assert.equal(await slide(), 1);
    console.log('ok   course: library, slide image');

    await click('play');
    await until(() => m.js('return !document.getElementById("messageBtn").hidden && !document.getElementById("message").hidden'), 'import offer', 15000);
    await shot('7-import');
    await click('messageBtn');
    await until(isPlaying, 'voice after import', 25000);
    await m.cmd('WebDriver:SwitchToWindow', { handle: page });
    await until(async () => (await slide()) === 2, 'slide 2 with the voice', 8000);
    await until(() => visible('yourTurn'), 'pause of the course', 8000);
    if (QUIZ) {
      const chat = (script, args = []) => m.js(`const d = document.getElementById('chat').contentDocument; ${script}`, args);
      assert.equal(await get('question'), 'Quelle est la capitale de l\'Australie ?');
      assert.ok(!(await get('yourTurn')).includes('Canberra'));
      assert.match(await get('script'), /Explication numéro 3/);
      assert.ok(!(await get('script')).includes('Canberra'), 'the text must not give the answer');
      assert.equal(await m.js('return document.querySelector("#script [aria-current]").textContent'), 'Réponds à voix haute.');
      await until(() => chat('return d.querySelectorAll("#model option").length > 5'), 'chat', 20000);
      const say = async (text) => {
        await chat('d.getElementById("model").value = "haiku"; const x = d.getElementById("text"); x.value = arguments[0]; x.dispatchEvent(new Event("input")); d.getElementById("form").requestSubmit()', [text]);
        await sleep(400);
        await until(() => chat('return !d.getElementById("send").hidden'), 'answer', 40000);
        return chat('return [...d.querySelectorAll(".claude, .error-box")].pop().textContent');
      };
      const help = await say('je sais pas, tu peux me donner un indice ?');
      assert.ok(!/Canberra/i.test(help), help);
      assert.equal(await get('turnTitle'), 'Your turn');
      await say('c sydney');
      assert.equal(await get('turnTitle'), 'Not quite');
      await shot('13-faux');
      await sleep(6500);
      assert.ok(!await isPlaying() && await visible('yourTurn'), 'waits after a wrong answer');
      console.log('ok   quiz: hint, wrong answer explained, voice waits');
      await say('ah oui canbera');
      assert.equal(await get('turnTitle'), 'That\'s right!');
      await until(() => visible('stay'), 'countdown', 3000);
      await shot('14-juste');
      await click('stay');
      await sleep(6500);
      assert.ok(await visible('yourTurn') && !await isPlaying(), 'can stay paused');
      await say('la capitale est Canberra');
      await until(async () => (await slide()) === 4 && !await visible('yourTurn'), 'goes on by itself', 25000);
      console.log('ok   quiz: right answer, the voice goes on by itself');
      await until(() => visible('yourTurn'), 'pause asked inside a paragraph', 15000);
      assert.equal(await get('task'), 'Redis tout de mémoire.');
      await sleep(1500);
      assert.equal(await slide(), 5, 'the next slide waits');
      assert.ok(!await isPlaying());
      await click('done');
      await until(async () => (await slide()) === 6 && await isPlaying(), 'goes on with the next slide', 15000);
      await until(async () => (await slide()) === 7, 'and further', 12000);
      console.log('ok   quiz: pause asked inside a paragraph');
      return;
    }
    assert.equal(await get('task'), 'Dessine un chat.');
    assert.equal(await visible('question'), false);
    assert.equal(await slide(), 3);
    await until(async () => !await isPlaying(), 'voice stopped', 3000);
    await sleep(1200);
    assert.equal(await slide(), 3, 'stays there');
    await shot('8-a-toi');
    await click('done');
    await until(async () => (await slide()) === 4, 'goes on', 8000);
    assert.equal(await visible('yourTurn'), false);
    console.log('ok   course: import, slides follow the voice, stops and goes on');

    await m.js('const c = document.getElementById("chapter"); c.value = "31"; c.dispatchEvent(new Event("change"))');
    await until(async () => (await slide()) === 32 && await isPlaying(), 'far jump then next slide', 15000);
    // Back to a slide far behind the voice, then forward again.
    for (const [to, name] of [['1', 'back'], ['31', 'forward']]) {
      await until(() => m.js('return !document.getElementById("play").disabled'), 'ready', 15000);
      await m.js('const c = document.getElementById("chapter"); c.value = arguments[0]; c.dispatchEvent(new Event("change"))', [to]);
      await until(async () => (await slide()) === Number(to) + 1 && await isPlaying(), `far jump ${name}`, 15000);
    }
    // The reported bug: the page is still at the top, the voice is far below, and the wanted slide is between.
    await click('play');
    await until(async () => !await isPlaying(), 'pause', 3000);
    await m.js('return browser.tabs.query({ url: "http://localhost/*" }).then((l) => browser.tabs.executeScript(l[0].id, { code: "scrollTo(0, 0); window.dispatchEvent(new Event(\\"scroll\\"))" }))');
    await sleep(1500);
    const from = await slide();
    for (let i = 0; i < 14; i++) await click('prev');
    assert.equal(await slide(), from - 14);
    await click('play');
    await until(async () => (await slide()) === from - 13 && await isPlaying(), 'slide between the screen and the voice', 15000);
    // The text on the slide: follows the voice, and a click reads from there.
    await until(() => m.js('return !document.getElementById("play").disabled'), 'ready', 15000);
    await click('play');
    await until(async () => !await isPlaying(), 'pause', 3000);
    const n = await slide();
    assert.match(await get('script'), new RegExp(`^Sujet ${n}\\.Explication numéro ${n}\\.Et voilà\\.$`));
    await m.js('document.querySelectorAll("#script button")[1].click()');
    assert.equal(await m.js('return document.querySelector("#script [aria-current]").textContent'), `Explication numéro ${n}.`);
    await shot('15-texte');
    await click('play');
    await until(async () => (await slide()) === n + 1 && await isPlaying(), 'read from there', 12000);
    await click('skip');
    const skipped = await slide();
    assert.ok(skipped >= n + 1 && skipped <= n + 3);
    await until(async () => (await slide()) === skipped + 1, 'voice follows the skip', 10000);
    await click('play');
    await until(async () => !await isPlaying(), 'pause button', 3000);
    const left = await slide();
    console.log('ok   course: chapter jump, skip, pause');

    await m.cmd('WebDriver:Refresh');
    await until(async () => (await slide()) === left, 'same slide after reload', 8000);
    await click('back');
    await until(async () => (await get('list')).includes(`Resume at slide ${left}`), 'resume label', 6000);
    await shot('9-cours');
    await m.js('document.querySelector("#list .rename").click()');
    await shot('12-renommer');
    await m.js('document.querySelector("#list input").value = "Mon cours à moi"; document.querySelector("#list form").requestSubmit()');
    await until(async () => (await get('list')).startsWith('Mon cours à moi'), 'renamed, same place', 5000);
    console.log('ok   course: sorted by date, renamed');
    const count = () => m.js('return document.querySelectorAll("#list .course").length');
    await m.js('document.querySelector("#list .delete").click()');
    await sleep(300);
    assert.ok(fs.existsSync(course) && await count() === 3, 'one click must not delete');
    await shot('11-supprimer');
    await m.js('document.querySelector("#list .delete").click()');
    await until(async () => await count() === 2 && await visible('undo'), 'deleted', 5000);
    assert.ok(!fs.existsSync(course));
    assert.equal(fs.readdirSync(path.join(dir, '.corbeille')).length, 1);
    await click('undoBtn');
    await until(async () => (await get('list')).includes(`Resume at slide ${left}`), 'restored with its place', 5000);
    assert.ok(fs.existsSync(path.join(course, 'sources', 'note.txt')));
    console.log('ok   course: delete asks first, and can be undone');
    await m.js('document.querySelector("#list .course").click()');
    await until(async () => (await slide()) === left, 'reopened', 6000);
    await until(async () => (await get('courseTitle')) === 'Mon cours à moi' && !await visible('message'), 'new name shown', 5000);
    await click('play');
    await until(async () => (await slide()) === left + 1, 'voice resumes there', 15000);
    // The reported bug: reader tab closed, slow page, then no saved address at all.
    const closeReader = () => m.js('return browser.tabs.query({ url: "http://localhost/*" }).then((l) => browser.tabs.remove(l.map((x) => x.id)))');
    for (const forget of [false, true]) {
      await until(() => m.js('return !document.getElementById("play").disabled'), 'ready', 15000);
      await closeReader();
      if (forget) await m.js('return browser.storage.local.get("courseProgress").then(({ courseProgress: p }) => { delete p.essai.url; return browser.storage.local.set({ courseProgress: p }); })');
      await until(async () => !await isPlaying(), 'stopped', 3000);
      await sleep(300);
      await click('play');
      await until(async () => await isPlaying() || await visible('messageBtn') && await visible('message'), 'found again', 30000);
      assert.ok(await isPlaying(), await get('message'));
    }
    assert.equal(await m.js('return browser.tabs.query({ url: "http://localhost/*" }).then((l) => l.length)'), 1);
    console.log('ok   course: finds its book again, by address then by title');
    console.log('ok   course: resumes where it stopped');

    const chat = (script, args = []) => m.js(`const d = document.getElementById('chat').contentDocument; ${script}`, args);
    await until(() => chat('return d.querySelectorAll("#model option").length > 5'), 'chat', 20000);
    await chat('const x = d.getElementById("text"); x.value = "?"; x.dispatchEvent(new Event("input"))');
    await until(async () => !await isPlaying(), 'writing stops the voice', 3000);
    const now = await slide();
    await chat('d.getElementById("model").value = "haiku"; d.getElementById("text").value = arguments[0]; d.getElementById("form").requestSubmit()',
      ['Quel est le numéro de cette slide, et quel est le code du laboratoire selon les sources ?']);
    await sleep(300);
    await until(() => chat('return !d.getElementById("send").hidden && d.querySelectorAll(".claude").length > 0'), 'answer', 45000);
    const reply = await chat('return [...d.querySelectorAll(".claude")].map((e) => e.textContent).join(" ")');
    assert.match(reply, /MIRTILLE-42/);
    assert.match(reply, new RegExp(`\\b${now}\\b`));
    assert.equal(await chat('return d.getElementById("approval").hidden'), true);
    await shot('10-question');
    console.log('ok   course: question about the slide, answered from the sources');
    await m.cmd('WebDriver:Refresh');
    await until(() => m.js('const d = document.getElementById("chat").contentDocument; return d && d.body && d.body.textContent.includes("MIRTILLE-42")'), 'conversation of the course kept', 8000);
    console.log('ok   course: its conversation comes back');

    // The reported bug: a new conversation in the sidebar, next to another page, was still about the course.
    const show = (part) => m.js('return browser.tabs.query({}).then((l) => browser.tabs.update(l.find((x) => x.url.includes(arguments[0])).id, { active: true })).then(() => true)', [part]);
    const about = () => m.js('return document.body.dataset.course');
    await m.openExtensionPage('sidebar/sidebar.html');
    const side = await m.cmd('WebDriver:GetWindowHandle');
    await until(async () => await about() === 'true', 'the sidebar shows the last conversation', 5000);
    assert.equal(await visible('tabRow'), true, 'Claude can be told about the page, also in the conversation of a course');
    await click('reset');
    await until(async () => await about() === 'false', 'a new conversation in the sidebar is not about the course', 3000);
    assert.equal(await visible('tabRow'), true);
    assert.equal(await visible('withTab'), true);
    await show('course.html');
    await m.cmd('WebDriver:SwitchToWindow', { handle: page });
    await until(() => chat('return d.body.dataset.course === "true" && d.body.textContent.includes("MIRTILLE-42")'), 'the course takes its conversation back', 5000);
    await chat('d.getElementById("reset").click()');
    await until(() => chat('return !d.getElementById("empty").hidden'), 'new conversation in the course', 3000);
    assert.equal(await chat('return d.body.dataset.course'), 'true');
    // A reply in progress elsewhere is not cut when the course comes back on screen.
    await show('sidebar.html');
    await m.cmd('WebDriver:SwitchToWindow', { handle: side });
    await click('reset');
    await until(async () => await about() === 'false', 'general conversation', 3000);
    await m.js('document.getElementById("model").value = "haiku"; document.getElementById("text").value = "Réponds seulement le mot PAPAYE."; document.getElementById("form").requestSubmit()');
    await until(() => visible('stop'), 'reply in progress', 3000);
    await show('course.html');
    await until(async () => await about() === 'true', 'the course waits for the end of the reply', 40000);
    const saved = await m.js('return browser.storage.local.get().then((s) => Object.values(s).find((c) => c && c.items && !c.course && c.items.some((i) => i.role === "claude" && /PAPAYE/.test(i.text))) ? true : false)');
    assert.ok(saved, 'the reply is complete and saved');
    console.log('ok   course: a new conversation elsewhere is not about the course');
  } catch (e) { process.exitCode = 1; console.log('FAIL', e.stack.split('\n').slice(0, 1).join(), '\n', (await m.js('return document.body.innerText').catch(() => '')).slice(-500)); await shot('echec-cours').catch(() => {}); } finally {
    fx.close();
    server.close();
    setTimeout(() => process.exit(), 2500);
    for (const d of [course, path.join(fx.stateDir, 'chat')]) fs.rmSync(path.join(os.homedir(), '.claude', 'projects', d.replace(/[^a-zA-Z0-9]/g, '-')), { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
  setTimeout(() => process.exit(), 800);
})().catch((e) => { console.error(e); process.exit(1); });
