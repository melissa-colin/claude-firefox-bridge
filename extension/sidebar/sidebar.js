'use strict';

const $ = (id) => document.getElementById(id);

let port;
let windowId;
let blocked = [];
let view = { items: [], busy: false };
let history = [];
let external = []; // conversations of Claude Code itself
let source = 'own';
let shown = null; // id of the conversation on screen
const rendered = []; // JSON of each item shown, to redraw only what changed

function connect() {
  port = browser.runtime.connect({ name: 'sidebar' });
  port.onMessage.addListener((m) => {
    if (m.history) { history = m.history; renderHistory(); }
    if (m.external) { external = m.external; renderHistory(); renderFolders(); }
    if (m.notice) showNotice(m.notice);
    if (m.returned) { $('text').value = [$('text').value.trim(), m.returned].filter(Boolean).join('\n\n'); grow(); }
    if (m.models) renderModels(m.models);
    if (m.view) { view = m.view; render(); }
  });
  port.onDisconnect.addListener(() => setTimeout(connect, 1000));
}

function make(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

// ---------------------------------------------------------------------------
// Conversation
// ---------------------------------------------------------------------------

function copyButton(text) {
  const b = make('button', 'copy');
  b.type = 'button';
  const label = (key) => { b.title = t(key); b.setAttribute('aria-label', t(key)); };
  label('copy');
  b.addEventListener('click', async () => {
    await navigator.clipboard.writeText(text);
    b.classList.add('copied');
    label('copied');
    setTimeout(() => { b.classList.remove('copied'); label('copy'); }, 1500);
  });
  return b;
}

function draw(item) {
  if (item.role === 'claude') {
    const el = make('div', 'claude');
    renderMarkdown(el, item.text);
    el.append(copyButton(item.text));
    return el;
  }
  if (item.role === 'user') {
    const el = make('div', 'user', item.text);
    el.append(copyButton(item.text));
    return el;
  }
  if (item.role === 'tool') {
    const el = make('div', `tool ${item.state}`, t(`tool_${item.name}`) || item.name);
    if (item.detail) el.append(make('span', '', item.detail));
    el.title = item.detail || item.input;
    return el;
  }
  return make('div', item.role === 'error' ? 'error-box' : item.role, (item.code && t(item.code)) || item.text);
}

function render() {
  const log = $('log');
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  if (shown !== view.id || rendered.length > view.items.length) {
    log.replaceChildren();
    rendered.length = 0;
    shown = view.id;
  }
  log.querySelector('.working')?.remove();
  view.items.forEach((item, i) => {
    const json = JSON.stringify(item);
    if (rendered[i] === json) return;
    const el = draw(item);
    if (log.children[i]) log.children[i].replaceWith(el);
    else log.append(el);
    rendered[i] = json;
  });
  if (view.busy && !view.approval) log.append(make('div', 'working', t('working')));
  $('empty').hidden = view.items.length > 0;
  log.hidden = !view.items.length;
  if (atBottom) log.scrollTop = log.scrollHeight;

  $('title').textContent = view.title || 'Sidepaw';
  $('title').title = view.title || '';
  $('offline').hidden = view.status === 'connected' || view.status === 'connecting';
  $('offline').textContent = `${t('notConnected')}${view.error ? ` ${view.error}` : ''}`;
  renderFolders();
  renderCourse();
  showSend();
  const queueKey = JSON.stringify(view.queue || []);
  if ($('queue').dataset.key !== queueKey) { $('queue').dataset.key = queueKey; renderQueue(); }
  $('stop').hidden = !view.busy;
  $('approval').hidden = !view.approval;
  if (view.approval) {
    showHistory(false);
    const { tool } = view.approval;
    $('action').hidden = !tool;
    $('action').textContent = tool ? tool.text : '';
    $('always').hidden = view.approval.login || (tool && !tool.canAlways);
    $('always').textContent = t(tool ? 'alwaysEdits' : 'always');
    $('loginNote').hidden = !view.approval.login;
    if (tool) $('question').textContent = t(`ask_${tool.name}`) || t('ask_other', tool.name);
    else $('question').textContent = view.approval.login
      ? t('approveLogin', view.approval.site) : t('approve', t(`act_${view.approval.action}`), view.approval.site);
  }
}

const baseName = (p) => p.split(/[\\/]/).filter(Boolean).pop() || p;

function showNotice({ text, code }) {
  $('notice').textContent = (code && t(code)) || text;
  $('notice').hidden = false;
  setTimeout(() => { $('notice').hidden = true; }, 8000);
}

// "No files", the folders used lately with Claude Code, and the system's folder picker.
function renderFolders() {
  const select = $('folder');
  const recent = [...new Set([view.folder, ...external.filter((s) => s.usable).map((s) => s.cwd)].filter(Boolean))].slice(0, 12);
  const key = JSON.stringify([view.folder, recent]);
  if (select.dataset.key !== key) {
    select.dataset.key = key;
    const option = (value, text, title) => { const o = make('option', '', text); o.value = value; if (title) o.title = title; return o; };
    const names = recent.map(baseName);
    select.replaceChildren(option('', t('noFiles')),
      ...recent.map((p, i) => option(p, names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? names[i] : p, p)),
      option('?', t('otherFolder')));
  }
  if (document.activeElement !== select || view.busy) select.value = view.folder || '';
  select.disabled = view.busy;
  select.title = view.folder || '';
  $('folderRow').className = view.folder ? 'on' : '';
  $('folderNote').hidden = !view.folder || view.items.length > 0;
}

// Next to a course, the chat is about the slide on screen.
function renderCourse() {
  const on = !!view.course;
  if (document.body.dataset.course === String(on)) return;
  document.body.dataset.course = String(on);
  const ideas = document.querySelectorAll('#ideas button');
  ideas.forEach((b, i) => { b.textContent = t(`${on ? 'courseIdea' : 'idea'}${i + 1}`); });
  $('folderRow').hidden = on;
  $('tabRow').hidden = on;
  $('courses').hidden = on && window.parent !== window;
  document.querySelector('#empty h2').textContent = t(on ? 'courseEmptyTitle' : 'emptyTitle');
  document.querySelector('#empty p').textContent = t(on ? 'courseEmpty' : 'empty');
}

// The list comes from the user's own Claude Code.
function renderModels(models) {
  const select = $('model');
  const wanted = select.dataset.wanted || '';
  const option = (m) => {
    const o = make('option', '', m.name);
    o.value = m.value;
    o.title = m.description;
    return o;
  };
  const first = make('option', '', t('modelDefault'));
  first.value = '';
  select.replaceChildren(first, ...models.filter((m) => !m.old).map(option));
  const old = models.filter((m) => m.old);
  if (old.length) {
    const group = make('optgroup');
    group.label = t('olderModels');
    group.append(...old.map(option));
    select.append(group);
  }
  select.value = models.some((m) => m.value === wanted) ? wanted : '';
}

async function showTab() {
  const { blocked: stored } = await browser.storage.local.get('blocked');
  blocked = stored || Policy.DEFAULT_BLOCKED;
  const [tab] = await browser.tabs.query({ active: true, windowId });
  const web = tab && /^https?:/.test(tab.url || '');
  const usable = web && !Policy.isBlocked(tab.url, blocked);
  const host = web ? Policy.hostOf(tab.url).replace(/^www\./, '') : '';
  $('withTab').disabled = !usable;
  $('tabName').textContent = usable ? host : t(web ? 'blockedForClaude' : 'pageUnavailable');
  $('tabRow').title = usable ? t('shareHost', host) : '';
}

function send(text) {
  if (!text.trim()) return;
  port.postMessage({ op: 'send', text: text.trim(), model: $('model').value, windowId, withTab: $('withTab').checked && !$('withTab').disabled && !view.course });
  $('log').scrollTop = $('log').scrollHeight;
}

function submit() {
  send($('text').value);
  $('text').value = '';
  grow();
}

// During a reply, a message can be sent too: it waits for its turn.
function showSend() {
  $('send').hidden = view.busy && !$('text').value.trim();
  const label = t(view.busy ? 'sendLater' : 'send');
  $('send').title = label;
  $('send').setAttribute('aria-label', label);
}

function renderQueue() {
  const waiting = view.queue || [];
  $('queue').hidden = !waiting.length;
  $('queueList').replaceChildren(...waiting.map(({ id, text }) => {
    const row = make('li');
    const line = make('span', '', text);
    line.title = text;
    const del = make('button', '', '×');
    del.type = 'button';
    del.title = t('unqueue');
    del.setAttribute('aria-label', `${t('unqueue')} : ${text}`);
    del.addEventListener('click', () => port.postMessage({ op: 'unqueue', id }));
    row.append(line, del);
    return row;
  }));
}

function grow() {
  const el = $('text');
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
  showSend();
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

function showHistory(on) {
  $('history').hidden = !on;
  $('chat').hidden = on;
  $('historyBtn').setAttribute('aria-expanded', String(on));
  if (on) { port.postMessage({ op: 'sessions' }); $('search').value = ''; renderHistory(); $('search').focus(); }
}

function dayOf(time) {
  const midnight = new Date().setHours(0, 0, 0, 0);
  if (time >= midnight) return t('today');
  if (time >= midnight - 86400000) return t('yesterday');
  return new Date(time).toLocaleDateString(browser.i18n.getUILanguage(), { day: 'numeric', month: 'long', year: 'numeric' });
}

// Deleting cannot be undone: the first click only asks.
function confirmButton(button, label, action) {
  let timer = null;
  const before = [...button.childNodes];
  button.addEventListener('click', () => {
    if (timer) { clearTimeout(timer); timer = null; button.classList.remove('confirm'); button.replaceChildren(...before); action(); return; }
    button.classList.add('confirm');
    button.textContent = label;
    timer = setTimeout(() => { timer = null; button.classList.remove('confirm'); button.replaceChildren(...before); }, 3000);
  });
}

function trashIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13');
  svg.append(path);
  return svg;
}

function renderHistory() {
  if ($('history').hidden) return;
  const q = $('search').value.trim().toLowerCase();
  const mine = new Set(history.flatMap((c) => c.sessions || []));
  const all = source === 'own' ? history : external.filter((c) => !mine.has(c.id));
  const found = all.filter((c) => `${c.title} ${c.cwd || ''}`.toLowerCase().includes(q));
  const nodes = [];
  let day = null;
  for (const c of found) {
    if (dayOf(c.updated) !== day) { day = dayOf(c.updated); nodes.push(make('h3', '', day)); }
    const row = make('div', c.id === view.id ? 'row current' : 'row');
    const open = make('button', 'open', c.title);
    open.title = c.title;
    open.addEventListener('click', () => { port.postMessage({ op: source === 'own' ? 'open' : 'openExternal', id: c.id }); showHistory(false); });
    if (c.cwd) {
      open.append(make('small', '', baseName(c.cwd)));
      open.title = `${c.title}\n${c.cwd}`;
      row.append(open);
      nodes.push(row);
      continue; // Claude Code's own conversations are never deleted from here
    }
    const del = make('button', 'delete');
    del.append(trashIcon());
    del.title = t('delete');
    del.setAttribute('aria-label', `${t('delete')} : ${c.title}`);
    confirmButton(del, t('deleteConfirm'), () => port.postMessage({ op: 'delete', id: c.id }));
    row.append(open, del);
    nodes.push(row);
  }
  if (!found.length) nodes.push(make('p', '', t(all.length ? 'noMatch' : source === 'own' ? 'noHistory' : 'noExternal')));
  $('list').replaceChildren(...nodes);
  $('clearAll').hidden = source !== 'own' || !history.length;
}

// ---------------------------------------------------------------------------

$('form').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
$('text').addEventListener('input', grow);
$('text').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
});
for (const b of document.querySelectorAll('#ideas button')) b.addEventListener('click', () => send(b.textContent));
$('stop').addEventListener('click', () => port.postMessage({ op: 'stop' }));
$('reset').addEventListener('click', () => { port.postMessage({ op: 'reset', inCourse: window.parent !== window }); showHistory(false); $('text').focus(); });
$('courses').addEventListener('click', () => port.postMessage({ op: 'courses' }));
$('historyBtn').addEventListener('click', () => showHistory($('history').hidden));
$('search').addEventListener('input', renderHistory);
for (const b of document.querySelectorAll('#sources button')) {
  b.addEventListener('click', () => {
    source = b.dataset.source;
    for (const o of document.querySelectorAll('#sources button')) o.setAttribute('aria-pressed', String(o === b));
    renderHistory();
  });
}
$('folder').addEventListener('change', () => {
  const { value } = $('folder');
  $('folder').blur();
  if (value === '?') { $('folder').value = view.folder || ''; port.postMessage({ op: 'pickFolder' }); } else port.postMessage({ op: 'folder', folder: value });
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('history').hidden) showHistory(false); });
confirmButton($('clearAll'), t('deleteAllConfirm'), () => port.postMessage({ op: 'deleteAll' }));
for (const b of document.querySelectorAll('[data-answer]')) {
  b.addEventListener('click', () => {
    if (view.approval) port.postMessage({ op: 'approve', answer: b.dataset.answer, site: view.approval.site });
  });
}
$('model').addEventListener('change', () => {
  $('model').dataset.wanted = $('model').value;
  browser.storage.local.set({ model: $('model').value });
});

(async () => {
  windowId = (await browser.windows.getCurrent()).id;
  $('model').dataset.wanted = (await browser.storage.local.get('model')).model || '';
  connect();
  showTab();
  browser.tabs.onActivated.addListener(showTab);
  browser.tabs.onUpdated.addListener(showTab, { properties: ['status', 'url'] });
  browser.storage.onChanged.addListener((c) => { if (c.blocked) showTab(); });
})();
