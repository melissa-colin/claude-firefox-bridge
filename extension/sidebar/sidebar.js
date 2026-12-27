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
    if (m.returned) {
      $('text').value = [$('text').value.trim(), m.returned.text].filter(Boolean).join('\n\n');
      attached.push(...m.returned.files);
      renderAttached();
      grow();
    }
    if (m.file) {
      const waiting = wantedFiles.get(m.file.id);
      wantedFiles.delete(m.file.id);
      if (waiting) m.file.data === undefined ? waiting.reject(new Error('gone')) : waiting.resolve(m.file.data);
    }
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

// ---------------------------------------------------------------------------
// Files: attached by the user, or given by Claude
// ---------------------------------------------------------------------------

const MAX_ATTACHED = 10;
const attached = []; // { name, kind, mime, data, thumb }, or { name, loading: true }
const wantedFiles = new Map(); // id -> { resolve, reject, promise }
let sendWhenRead = false;

async function attach(list) {
  for (const file of list) {
    if (attached.length >= MAX_ATTACHED) { showNotice({ text: t('err_fileMany', String(MAX_ATTACHED)) }); break; }
    const slot = { name: file.name, loading: true };
    attached.push(slot);
    readAttachment(file).then(
      (read) => { if (attached.includes(slot)) attached[attached.indexOf(slot)] = read; },
      (e) => {
        if (attached.includes(slot)) attached.splice(attached.indexOf(slot), 1);
        sendWhenRead = false;
        showNotice({ text: t(e.code || 'err_fileType', file.name) });
      }
    ).then(() => {
      renderAttached();
      if (sendWhenRead && !attached.some((f) => f.loading)) submit();
    });
  }
  renderAttached();
}

function fileChip({ name, thumb, loading }) {
  const chip = make('span', loading ? 'chip loading' : 'chip');
  if (thumb) { const img = make('img'); img.src = thumb; img.alt = ''; chip.append(img); }
  chip.append(make('span', '', name));
  chip.title = name;
  return chip;
}

function renderAttached() {
  $('attached').hidden = !attached.length;
  $('attached').replaceChildren(...attached.map((f) => {
    const row = make('li');
    const del = make('button', '', '×');
    del.type = 'button';
    del.title = t('unqueue');
    del.setAttribute('aria-label', `${t('unqueue')} : ${f.name}`);
    del.addEventListener('click', () => { attached.splice(attached.indexOf(f), 1); renderAttached(); $('text').focus(); });
    row.append(fileChip(f), del);
    return row;
  }));
  showSend();
}

function fetchFile(id) {
  if (!wantedFiles.has(id)) {
    const waiting = {};
    waiting.promise = new Promise((resolve, reject) => Object.assign(waiting, { resolve, reject }));
    wantedFiles.set(id, waiting);
    port.postMessage({ op: 'file', id });
  }
  return wantedFiles.get(id).promise;
}

const toBlob = (base64, type) => new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type });
const PREVIEWS = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };

function sizeOf(bytes) {
  const [n, unit] = bytes < 1000 ? [bytes, 'byte'] : bytes < 1e6 ? [bytes / 1000, 'kilobyte'] : [bytes / 1e6, 'megabyte'];
  return new Intl.NumberFormat(browser.i18n.getUILanguage(), { style: 'unit', unit, maximumFractionDigits: n < 10 ? 1 : 0 }).format(n);
}

function drawFile({ id, name, size }) {
  const el = make('div', 'file');
  const type = PREVIEWS[name.split('.').pop().toLowerCase()];
  if (type && size < 5e6) {
    const img = make('img'); // an image element runs no script, also for SVG
    img.alt = name;
    fetchFile(id).then((data) => {
      img.src = URL.createObjectURL(toBlob(data, type));
      img.addEventListener('load', () => URL.revokeObjectURL(img.src), { once: true });
    }, () => img.remove());
    el.append(img);
  }
  const label = make('span', 'name', name);
  label.title = name;
  label.append(make('small', '', sizeOf(size)));
  const save = make('button', 'save', t('download'));
  save.type = 'button';
  save.addEventListener('click', async () => {
    let data;
    try { data = await fetchFile(id); } catch { showNotice({ text: t('err_fileGone') }); return; }
    const a = make('a');
    a.href = URL.createObjectURL(toBlob(data, 'application/octet-stream'));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  });
  el.append(label, save);
  if (/\.html?$/i.test(name)) {
    const pdf = make('button', 'save', 'PDF');
    pdf.type = 'button';
    pdf.title = t('savePdf');
    pdf.addEventListener('click', () => browser.tabs.create({ url: `/print/print.html#${id}/${encodeURIComponent(name)}`, windowId }));
    save.className = 'save second';
    el.append(pdf);
  }
  return el;
}

function draw(item) {
  if (item.role === 'file') return drawFile(item);
  if (item.role === 'claude') {
    const el = make('div', 'claude');
    renderMarkdown(el, item.text);
    el.append(copyButton(item.text));
    return el;
  }
  if (item.role === 'user') {
    const el = make('div', 'user');
    if (item.files) { const row = make('div', 'chips'); row.append(...item.files.map(fileChip)); el.append(row); }
    if (item.text) el.append(item.text, copyButton(item.text));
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
  $('tabRow').hidden = window.parent !== window;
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

function send(text, files = []) {
  if (!text.trim() && !files.length) return;
  port.postMessage({ op: 'send', text: text.trim(), files, model: $('model').value, windowId, withTab: $('withTab').checked && !$('withTab').disabled && window.parent === window });
  $('log').scrollTop = $('log').scrollHeight;
}

function submit() {
  sendWhenRead = attached.some((f) => f.loading);
  if (sendWhenRead) return;
  send($('text').value, attached.splice(0));
  renderAttached();
  $('text').value = '';
  grow();
}

// During a reply, a message can be sent too: it waits for its turn.
function showSend() {
  $('send').hidden = view.busy && !$('text').value.trim() && !attached.length;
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
$('attach').addEventListener('click', () => $('fileInput').click());
$('fileInput').addEventListener('change', () => { attach([...$('fileInput').files]); $('fileInput').value = ''; $('text').focus(); });
$('text').addEventListener('paste', (e) => {
  if (!e.clipboardData.files.length || e.clipboardData.getData('text/plain')) return; // Word also adds a picture of the text
  e.preventDefault();
  attach([...e.clipboardData.files]);
});
const hasFiles = (e) => e.dataTransfer && e.dataTransfer.types.includes('Files');
document.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); document.body.classList.add('dropping'); } });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
document.addEventListener('drop', (e) => {
  document.body.classList.remove('dropping');
  if (hasFiles(e)) { e.preventDefault(); showHistory(false); attach([...e.dataTransfer.files]); }
});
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
