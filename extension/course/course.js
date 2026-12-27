'use strict';

const $ = (id) => document.getElementById(id);
const PLAY = 'M8 5l11 7-11 7z';
const PAUSE = 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z';

let port;
let nextId = 1;
const waiting = new Map();
let readerUrl = 'https://elevenreader.io';

// The course being followed.
let slug = null;
let course = null;
let units = [];
let unit = 0; // where the voice is, or will start
let shownSlide = 0;
let tabId = null; // the ElevenReader tab
let playing = false;
let wanted = null; // unit asked for: older reports of the voice are ignored until it gets there
let wantedUntil = 0;
let passed = -1; // "On reprend" that the user has already accepted
let busy = false;
const images = new Map();

// The question at a pause of the course.
let quiz = null;
let verdictNow = null;
let counter = null;
let quizUnit = -1;
let afterStop = null; // where to go on after a pause asked inside a paragraph

// ---------------------------------------------------------------------------
// Links with the background page and the storage
// ---------------------------------------------------------------------------

function connect() {
  port = browser.runtime.connect({ name: 'course' });
  port.onMessage.addListener(({ id, result, error, event, verdict, failed }) => {
    if (event === 'graded') { graded(verdict); return; }
    if (event === 'replied') { if (verdictNow === 'right' && !failed) countDown(); return; }
    const w = waiting.get(id);
    waiting.delete(id);
    if (w) error ? w.reject(new Error(error)) : w.resolve(result);
  });
}

function ask(op, args = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    port.postMessage({ id, op, args });
  });
}

const allProgress = async () => (await browser.storage.local.get('courseProgress')).courseProgress || {};
let saving = Promise.resolve();
function save(change) {
  const key = slug;
  saving = saving.then(async () => {
    const all = await allProgress();
    all[key] = { ...all[key], ...change, updated: Date.now() };
    await browser.storage.local.set({ courseProgress: all });
  });
  return saving;
}

function say(text, label, action) {
  $('message').hidden = !text;
  $('messageText').textContent = text || '';
  $('messageBtn').hidden = !label;
  $('messageBtn').textContent = label || '';
  $('messageBtn').onclick = action || null;
}

// ---------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------

function icon(d) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const line = document.createElementNS(ns, 'path');
  line.setAttribute('d', d);
  svg.append(line);
  return svg;
}

function renameButton(c) {
  const b = document.createElement('button');
  b.className = 'rename';
  b.append(icon('M4 20h4L19 9l-4-4L4 16zM13 7l4 4'));
  b.title = t('renameCourse');
  b.setAttribute('aria-label', `${t('renameCourse')} : ${c.title}`);
  b.addEventListener('click', () => {
    const form = document.createElement('form');
    const input = document.createElement('input');
    input.value = c.title;
    input.maxLength = 120;
    input.setAttribute('aria-label', t('renameCourse'));
    const ok = document.createElement('button');
    ok.className = 'primary';
    ok.textContent = t('save');
    form.append(input, ok);
    input.addEventListener('keydown', (e) => { if (e.key === 'Escape') showLibrary(); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      ok.disabled = true;
      let error = '';
      try { await ask('rename', { slug: c.slug, name: input.value }); } catch (x) { error = x.message; }
      await showLibrary();
      if (error) $('libraryNote').textContent = error;
    });
    b.closest('li').replaceChildren(form);
    input.select();
  });
  return b;
}

function trashButton(c) {
  const b = document.createElement('button');
  b.className = 'delete';
  const svg = icon('M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13');
  b.append(svg);
  b.title = t('deleteCourse');
  b.setAttribute('aria-label', `${t('deleteCourse')} : ${c.title}`);
  let timer = null;
  b.addEventListener('click', () => {
    if (!timer) { // the first click only asks
      b.classList.add('sure');
      b.textContent = t('deleteConfirm');
      timer = setTimeout(() => { timer = null; b.classList.remove('sure'); b.replaceChildren(svg); }, 4000);
      return;
    }
    clearTimeout(timer);
    b.disabled = true;
    deleteCourse(c);
  });
  return b;
}

async function deleteCourse(c) {
  let gone;
  try { gone = await ask('trash', { slug: c.slug }); } catch (e) { await showLibrary(); $('libraryNote').textContent = e.message; return; }
  await saving;
  const all = await allProgress();
  const mine = all[c.slug];
  delete all[c.slug];
  await browser.storage.local.set({ courseProgress: all });
  await showLibrary();
  $('undoText').textContent = t('courseDeleted', c.title);
  $('undo').hidden = false;
  $('undoBtn').onclick = async () => {
    $('undo').hidden = true;
    try { await ask('restore', { name: gone.name }); } catch (e) { $('libraryNote').textContent = e.message; return; }
    if (mine) await browser.storage.local.set({ courseProgress: { ...await allProgress(), [c.slug]: mine } });
    showLibrary();
  };
}

async function showLibrary() {
  $('undo').hidden = true;
  if (playing) await reader('pause').catch(() => {});
  closeQuiz();
  slug = null;
  wantChat();
  document.title = `${t('courses')} · Sidepaw`;
  window.history.replaceState(null, '', location.pathname);
  $('player').hidden = true;
  $('library').hidden = false;
  $('libraryNote').textContent = t('loading');
  let found;
  try { found = await ask('list'); } catch (e) { $('libraryNote').textContent = e.message; return; }
  const { root, courses } = found;
  $('libraryNote').textContent = courses ? '' : t('noCourseFolder', root);
  $('howTo').hidden = !!(courses && courses.length > 2);
  await saving;
  const progress = await allProgress();
  // Newest course first, by the date it was made.
  const made = (c) => Date.parse(String(c.date).replace(/([+-]\d\d)$/, '$1:00')) || 0;
  const items = (courses || []).sort((a, b) => made(b) - made(a) || a.title.localeCompare(b.title)).map((c) => {
    const p = progress[c.slug];
    const make = (tag, text, className) => { const e = document.createElement(tag); e.textContent = text; if (className) e.className = className; return e; };
    const li = document.createElement('li');
    const b = document.createElement('button');
    const hours = c.minutes >= 60 ? `${Math.floor(c.minutes / 60)} h ${String(c.minutes % 60).padStart(2, '0')}` : `${c.minutes} min`;
    b.append(make('b', c.title),
      make('span', p && p.done ? t('finished') : p && p.slide > 1 ? t('resumeAt', String(p.slide)) : t('startCourse'), 'go'),
      make('small', `${made(c) ? `${new Date(made(c)).toLocaleDateString(browser.i18n.getUILanguage(), { day: 'numeric', month: 'long', year: 'numeric' })} · ` : ''}${c.slides} slides, ${hours}`));
    if (p && (p.done || p.slide > 1)) {
      const bar = document.createElement('progress');
      bar.max = c.slides;
      bar.value = p.done ? c.slides : p.slide;
      b.append(bar);
    }
    b.className = 'course';
    b.dataset.slug = c.slug;
    b.addEventListener('click', () => openCourse(c.slug));
    li.append(b, renameButton(c), trashButton(c));
    return li;
  });
  $('list').replaceChildren(...items);
}

// ---------------------------------------------------------------------------
// Slides
// ---------------------------------------------------------------------------

function image(n) {
  if (!images.has(n)) {
    images.set(n, ask('slide', { slug, slide: n }));
    images.get(n).catch(() => images.delete(n));
    if (images.size > 12) images.delete(images.keys().next().value);
  }
  return images.get(n);
}

// The chat is shared with the sidebar: the course takes it back when it is on screen again.
function wantChat() {
  port.postMessage({ op: 'chat', slug: document.hidden ? null : slug });
}
document.addEventListener('visibilitychange', wantChat);

// Tells the chat what is on screen, and the question that waits for an answer.
function tellWhere() {
  const s = course.slides[shownSlide - 1];
  port.postMessage({ op: 'where', where: {
    slug, slide: shownSlide, total: course.slides.length, title: s.titre, quiz,
    text: units.filter((u) => u.slide === shownSlide).map((u) => u.text).join('\n'),
  } });
}

// What the voice says on this slide. Stops at the next question: what follows may be the answer.
function drawScript() {
  const box = $('script');
  const first = units.findIndex((u) => u.slide === shownSlide && u.kind !== 'title');
  const lines = [];
  for (let i = first; i >= 0 && i < units.length && units[i].slide === shownSlide; i++) {
    if (units[i].kind !== 'resume') lines.push(i);
    if ((units[i].kind === 'pause' || units[i].kind === 'stop') && i + 1 >= unit && passed !== i + 1) break;
  }
  const key = `${slug} ${lines[0]} ${lines.length}`;
  if (box.dataset.key !== key) {
    box.dataset.key = key;
    box.replaceChildren(...lines.map((i) => {
      const b = document.createElement('button');
      b.textContent = units[i].task || units[i].text;
      b.title = t('readFromHere');
      b.addEventListener('click', () => { b.blur(); jumpTo(i); });
      return b;
    }));
    box.scrollTop = 0;
  }
  const here = units[unit].kind === 'resume' ? unit - 1 : unit;
  [...box.children].forEach((b, k) => {
    if (lines[k] !== here) { b.removeAttribute('aria-current'); return; }
    if (b.hasAttribute('aria-current')) return;
    b.setAttribute('aria-current', 'true');
    box.scrollTop = b.offsetTop - box.offsetTop - 30;
  });
}

async function showSlide(n) {
  if (n === shownSlide) return;
  shownSlide = n;
  const s = course.slides[n - 1];
  $('where').textContent = t('slideOf', String(n), String(course.slides.length));
  $('progress').value = n / course.slides.length;
  const chapters = [...$('chapter').options].filter((o) => Number(o.value) <= n);
  if (chapters.length) $('chapter').value = chapters.pop().value;
  tellWhere();
  const mine = slug;
  try {
    const data = await image(n);
    if (shownSlide !== n || slug !== mine) return;
    $('slide').src = data;
    $('slide').alt = s.titre;
    if (n < course.slides.length) image(n + 1).catch(() => {});
  } catch (e) { if (shownSlide === n) say(e.message); }
}

function goTo(u) {
  unit = u;
  showSlide(units[u].slide);
  drawScript();
  save({ unit: u, text: Units.norm(units[u].text), slide: units[u].slide, done: false });
}

async function openCourse(name) {
  slug = name;
  $('library').hidden = true;
  $('player').hidden = false;
  say(t('loading'));
  $('slide').removeAttribute('src');
  try { course = await ask('open', { slug }); } catch (e) { say(e.message); return; }
  if (slug !== name) return;
  say('');
  window.history.replaceState(null, '', `#${name}`);
  document.title = course.nom || course.titre;
  $('courseTitle').textContent = course.nom || course.titre;
  units = Units.toUnits(course);
  images.clear();
  shownSlide = 0;
  tabId = null;
  playing = false;
  wanted = null;
  passed = -1;
  closeQuiz();
  const chapters = [];
  for (const s of course.slides) if (s.chapitre && (!chapters.length || chapters[chapters.length - 1].name !== s.chapitre)) chapters.push({ name: s.chapitre, slide: s.slide });
  $('chapter').replaceChildren(...chapters.map((c) => { const o = document.createElement('option'); o.value = c.slide; o.textContent = c.name; return o; }));
  $('chapter').hidden = !chapters.length;
  await saving;
  const p = (await allProgress())[slug] || {};
  // The course may have been changed since: trust the text, then the slide number.
  let start = p.unit < units.length && Units.norm(units[p.unit].text) === p.text ? p.unit : -1;
  if (start < 0 && p.slide) start = Units.firstOf(units, Math.min(p.slide, course.slides.length));
  unit = p.done ? 0 : Math.max(start, 0);
  showSlide(units[unit].slide);
  drawScript();
  wantChat();
  if (!$('chat').src) $('chat').src = '../sidebar/sidebar.html';
  drawPlay();
}

// ---------------------------------------------------------------------------
// The voice: the user's own ElevenReader tab
// ---------------------------------------------------------------------------

const reader = (command, args) => browser.tabs.sendMessage(tabId, { sidepawReader: command, args });

// A paragraph far away is only found while the ElevenReader tab is on screen: show it for a moment.
async function seek(u) {
  const found = await reader('seek', { unit: u });
  if (found !== 'far') return found;
  const here = await browser.tabs.getCurrent();
  await browser.tabs.update(tabId, { active: true });
  try {
    await new Promise((r) => setTimeout(r, 150));
    return await reader('seek', { unit: u }) === true;
  } finally { await browser.tabs.update(here.id, { active: true }); }
}

async function attach(id) {
  tabId = id;
  for (let i = 0; i < 75; i++) {
    const tab = await browser.tabs.get(id);
    if (tab.status === 'complete' && tab.url.startsWith(readerUrl)) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  await browser.tabs.executeScript(id, { file: '/course/units.js' });
  await browser.tabs.executeScript(id, { file: '/course/reader.js' });
  return reader('start', { keys: units.map((u) => Units.norm(u.text)) });
}

// Finds the course in ElevenReader: in the known tab, in an open one, at its saved address, or imports it.
async function findVoice() {
  if (tabId !== null) {
    try { if ((await attach(tabId)).matches) return true; } catch { /* closed */ }
    tabId = null;
  }
  const open = await browser.tabs.query({ url: `${new URL(readerUrl).protocol}//${new URL(readerUrl).hostname}/*` });
  for (const tab of open.filter((o) => /\/reader\/library\/./.test(o.url))) {
    try {
      tabId = tab.id;
      if (await adopt()) return true;
    } catch { /* protected or closed */ }
  }
  // At its saved address, else by its title in the library.
  const { url } = (await allProgress())[slug] || {};
  const known = url && url.startsWith(`${readerUrl}/`);
  const tab = await browser.tabs.create({ url: known ? url : `${readerUrl}/reader/library`, active: false });
  if (known) {
    if ((await attach(tab.id)).matches) return true;
    await browser.tabs.update(tab.id, { url: `${readerUrl}/reader/library` });
    await new Promise((r) => setTimeout(r, 500));
  }
  await attach(tab.id);
  if (await reader('openBook', { title: units[0].text }) && await adopt()) return true;
  await browser.tabs.remove(tab.id).catch(() => {});
  tabId = null;
  return false;
}

// Keeps the address of the book that is open in the ElevenReader tab, if it is this course.
async function adopt() {
  if (!(await attach(tabId)).matches) return false;
  await save({ url: (await browser.tabs.get(tabId)).url });
  return true;
}

async function importCourse() {
  say(t('importing'));
  const tab = await browser.tabs.create({ url: `${readerUrl}/reader/library`, active: false });
  try {
    await attach(tab.id);
    if (await reader('importText', { name: `${slug}.txt`, text: Units.toText(units), title: units[0].text }) && await adopt()) return true;
  } catch { /* closed, or the site has changed */ }
  tabId = null;
  say(t('importFailed'), t('downloadText'), downloadText);
  await browser.tabs.update(tab.id, { active: true });
  return false;
}

async function downloadText() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([Units.toText(units)], { type: 'text/plain' }));
  a.download = `${slug}.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

function drawPlay() {
  $('playIcon').setAttribute('d', playing ? PAUSE : PLAY);
  const label = t(playing ? 'pauseVoice' : 'playVoice');
  $('play').title = label;
  $('play').setAttribute('aria-label', label);
  $('play').disabled = busy;
}

async function play() {
  if (busy) return;
  busy = true;
  drawPlay();
  const mine = slug;
  try {
    say(t('preparing'));
    wanted = unit; // ignore where ElevenReader was left
    wantedUntil = Infinity;
    if (!await findVoice()) {
      if (slug !== mine) return;
      busy = false;
      say(t('needImport', String(Math.round(Units.toText(units).length / 1000))), t('importNow'), async () => { if (await importCourse()) play(); });
      return;
    }
    if (slug !== mine) return;
    const again = afterStop !== null; // the next paragraph had begun: read it from its start
    if (again) {
      passed = afterStop;
      goTo(afterStop);
      wanted = unit;
    }
    closeQuiz();
    if (units[unit].kind === 'resume') { passed = unit; drawScript(); }
    const now = await reader('start', { keys: units.map((u) => Units.norm(u.text)) });
    if (now.unit === unit && !again) await reader('play');
    else {
      wanted = unit;
      wantedUntil = Date.now() + 20000;
      if (!await seek(unit)) { wanted = null; say(t('seekFailed')); return; }
    }
    // Firefox may refuse sound in a tab the user never clicked in.
    const start = Date.now();
    while (!playing && tabId !== null && Date.now() - start < 12000) await new Promise((r) => setTimeout(r, 200));
    if (playing || tabId === null) say('');
    else say(t('voiceBlocked'), t('showVoice'), showVoice);
  } catch (e) { say(e.message); } finally { busy = false; drawPlay(); }
}

async function pause() {
  if (tabId !== null && playing) await reader('pause').catch(() => {});
}

async function showVoice() {
  if (tabId === null && !await findVoice()) { play(); return; }
  await browser.tabs.update(tabId, { active: true });
}

function onReader(s) {
  playing = s.playing;
  if (playing && $('message').hidden === false && !busy) say('');
  drawPlay();
  if (s.unit < 0) return;
  if (wanted !== null) {
    if (s.unit === wanted) wanted = null;
    else if (Date.now() < wantedUntil) return;
    else wanted = null;
  }
  // The voice may begin a paragraph or two more before it stops. Further away, the user went on in ElevenReader.
  if (quiz && s.unit > quizUnit && s.unit <= quizUnit + 3) return;
  if (quiz) closeQuiz();
  if (s.unit === unit + 1 && units[unit].kind === 'stop' && passed !== s.unit && playing) {
    reader('pause').catch(() => {});
    openQuiz(unit);
    afterStop = s.unit;
    return;
  }
  if (s.unit === unit && units[unit].kind !== 'resume') return;
  if (s.unit !== unit) goTo(s.unit);
  if (units[s.unit].kind === 'resume' && passed !== s.unit && playing) {
    reader('pause').catch(() => {});
    openQuiz(s.unit - 1);
  }
  if (s.unit === units.length - 1) save({ done: true });
}

browser.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.cmd === 'reader' && slug && sender.id === browser.runtime.id && sender.tab && sender.tab.id === tabId) onReader(msg.status);
  return undefined;
});
browser.tabs.onRemoved.addListener((id) => { if (id === tabId) { tabId = null; playing = false; drawPlay(); } });

// ---------------------------------------------------------------------------
// Questions: the answer goes to the chat, where Claude corrects it
// ---------------------------------------------------------------------------

const chatText = () => $('chat').contentDocument && $('chat').contentDocument.getElementById('text');

function openQuiz(at) {
  quiz = Units.quizAt(units, at);
  quizUnit = at;
  verdictNow = null;
  stopCount();
  $('question').textContent = quiz.question;
  $('question').hidden = !quiz.question;
  $('question').className = quiz.question.length > 260 ? 'long' : '';
  $('question').scrollTop = 0;
  $('task').textContent = quiz.task;
  $('turnTitle').textContent = t('yourTurn');
  $('hint').textContent = t('answerInChat');
  $('yourTurn').className = '';
  $('yourTurn').hidden = false;
  if ($('chat').hidden) $('chatBtn').click();
  tellWhere();
  const text = chatText();
  if (text) { $('chat').contentWindow.focus(); text.focus(); }
}

function closeQuiz() {
  stopCount();
  afterStop = null;
  $('yourTurn').hidden = true;
  if (!quiz) return;
  quiz = null;
  verdictNow = null;
  if (slug && shownSlide) tellWhere();
}

function graded(verdict) {
  if (!quiz) return;
  verdictNow = verdict;
  const known = { right: 'answerRight', partly: 'answerPartly', wrong: 'answerWrong' }[verdict];
  $('turnTitle').textContent = t(known || 'yourTurn');
  $('yourTurn').className = verdict === 'right' ? 'right' : '';
  $('hint').textContent = verdict === 'right' ? '' : t(known ? 'readThenGoOn' : 'answerInChat');
}

// Right answer: time to read the reply, then the voice goes on.
function countDown() {
  stopCount();
  let left = 5;
  const tick = () => {
    if (!quiz) { stopCount(); return; }
    $('hint').textContent = t('goesOnIn', String(left));
    if (left-- > 0) return;
    stopCount();
    play();
  };
  $('stay').hidden = false;
  counter = setInterval(tick, 1000);
  tick();
}

function stopCount() {
  clearInterval(counter);
  counter = null;
  $('stay').hidden = true;
}

function stay() {
  if (counter === null) return;
  stopCount();
  $('hint').textContent = t('readThenGoOn');
}
$('stay').addEventListener('click', stay);

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

function jump(slide) {
  if (slide >= 1 && slide <= course.slides.length) jumpTo(Units.firstOf(units, slide));
}

async function jumpTo(u) {
  if (busy) return;
  const go = playing;
  closeQuiz();
  wanted = u;
  wantedUntil = Date.now() + 20000;
  goTo(wanted);
  if (go) {
    if (!await seek(unit).catch(() => false)) say(t('seekFailed'));
  } else wantedUntil = Infinity; // nothing to hear until the user presses play
}

const toggle = () => (playing ? pause() : play());
$('play').addEventListener('click', toggle);
$('done').addEventListener('click', play);
$('skip').addEventListener('click', () => jump(shownSlide + 1));
$('prev').addEventListener('click', () => jump(shownSlide - 1));
$('chapter').addEventListener('change', () => { jump(Number($('chapter').value)); $('chapter').blur(); });
$('back').addEventListener('click', showLibrary);
$('voice').addEventListener('click', showVoice);
$('chatBtn').addEventListener('click', () => {
  $('chat').hidden = !$('chat').hidden;
  $('chatBtn').setAttribute('aria-pressed', String(!$('chat').hidden));
});
$('textBtn').addEventListener('click', () => {
  $('script').hidden = !$('script').hidden;
  $('textBtn').setAttribute('aria-pressed', String(!$('script').hidden));
  browser.storage.local.set({ courseTextHidden: $('script').hidden });
});
// Writing a question stops the voice.
$('chat').addEventListener('load', () => {
  const text = $('chat').contentDocument && $('chat').contentDocument.getElementById('text');
  if (text) text.addEventListener('input', () => { stay(); pause(); });
});
document.addEventListener('keydown', (e) => {
  if (!slug || e.ctrlKey || e.altKey || e.metaKey || e.target.closest('select')) return;
  if (e.key === ' ' && !e.target.closest('button')) { e.preventDefault(); toggle(); }
  else if (e.key === 'ArrowRight') jump(shownSlide + 1);
  else if (e.key === 'ArrowLeft') jump(shownSlide - 1);
});

(async () => {
  const stored = await browser.storage.local.get(['readerUrl', 'courseTextHidden']);
  readerUrl = stored.readerUrl || readerUrl;
  $('script').hidden = !!stored.courseTextHidden;
  $('textBtn').setAttribute('aria-pressed', String(!$('script').hidden));
  connect();
  const name = decodeURIComponent(location.hash.slice(1));
  if (/^[a-z0-9][a-z0-9-]*$/.test(name)) openCourse(name);
  else showLibrary();
})();
