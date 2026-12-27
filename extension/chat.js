'use strict';

// Sidebar chat, background side: keeps the conversation, talks to the bridge
// program, and asks the user before Claude acts on a new site.

const APPROVAL_TIMEOUT_MS = 75000; // shorter than the bridge's request timeout
const LOGIN_APPROVAL_TIMEOUT_MS = 45000; // a login still needs time after the answer
const TOOL_APPROVAL_TIMEOUT_MS = 600000; // Claude Code waits for these
const MAX_CONVERSATIONS = 200;
// session: the Claude Code session that holds Claude's memory of the conversation, and the folder it
// ran in. sessions: all those made for it, to delete them with it. from: a Claude Code conversation
// that this one goes on with, as a copy. folder: what Claude may use on the computer, or null.
const newConversation = () => ({ id: crypto.randomUUID(), title: '', items: [], session: null, sessions: [], from: null, folder: null, course: null });
const chat = { ...newConversation(), busy: false, approval: null };
let queue = []; // messages written during a reply: { id, text, model, prefix, from }, from being the sidebar
const sidebars = new Set();
const approvedSites = new Set();
let models = [];
let external = []; // conversations of Claude Code itself
let current = null; // { id, folder } of the session in use
let dirty = null;

function tellSidebars(msg) {
  for (const s of sidebars) s.postMessage(msg);
}

function chatChanged() {
  if (dirty) return;
  dirty = setTimeout(() => {
    dirty = null;
    tellSidebars({ view: chatState() });
  }, 40);
}

function chatState() {
  return {
    id: chat.id, title: chat.title, items: chat.items, busy: chat.busy, status: state.status, error: state.error,
    folder: chat.folder, course: chat.course, queue: queue.map(({ id, text, files }) => ({ id, text: [text, ...files.map((f) => f.name)].filter(Boolean).join(' · ') })),
    approval: chat.approval && {
      site: chat.approval.site, action: chat.approval.action, login: chat.approval.login, tool: chat.approval.tool,
    },
  };
}

// ---------------------------------------------------------------------------
// History, kept in the extension's local storage: one list, and one entry per conversation
// ---------------------------------------------------------------------------

let historyQueue = Promise.resolve();
const inOrder = (fn) => { historyQueue = historyQueue.then(fn).catch((e) => console.error(e)); return historyQueue; };
const readHistory = async () => (await browser.storage.local.get('conversations')).conversations || [];

async function writeHistory(list) {
  await browser.storage.local.set({ conversations: list });
  tellSidebars({ history: list });
}

function saveConversation() {
  if (!chat.items.length) return historyQueue;
  const { id, title, session, sessions, from, folder, course } = chat;
  const items = structuredClone(chat.items);
  return inOrder(async () => {
    await browser.storage.local.set({ [`conversation:${id}`]: { id, title, session, sessions: [...sessions], from, folder, course, items } });
    const list = [{ id, title, sessions: [...sessions], folder, course, updated: Date.now() }, ...(await readHistory()).filter((c) => c.id !== id)];
    const dropped = list.splice(MAX_CONVERSATIONS).map((c) => c.id);
    if (dropped.length) await forget(dropped);
    await writeHistory(list);
  });
}

async function forget(ids) {
  const keys = ids.map((id) => `conversation:${id}`);
  const saved = Object.values(await browser.storage.local.get(keys)).map(migrate);
  const sessions = saved.flatMap((c) => c.sessions);
  const files = saved.flatMap((c) => c.items.filter((i) => i.role === 'file').map((i) => i.id));
  await browser.storage.local.remove(keys);
  if (port && (sessions.length || files.length)) port.postMessage({ type: 'chat', op: 'forget', sessions, files });
}

// Version 0.5.0 used one id for the conversation and its session.
function migrate({ started, ...c }) {
  const session = c.session || (started ? { id: c.id, folder: null } : null);
  return { ...newConversation(), ...c, session, sessions: c.sessions || (session ? [session.id] : []) };
}

// Leaves the current conversation, which is already saved.
function switchTo(conversation) {
  returnQueue();
  if (chat.busy) onChatEvent({ kind: 'done' });
  if (chat.approval && chat.approval.tool) answerApproval('no');
  current = null;
  if (port) port.postMessage({ type: 'chat', op: 'reset' });
  approvedSites.clear();
  Object.assign(chat, conversation, { busy: false });
  chatChanged();
}

async function openConversation(id) {
  if (id === chat.id) return;
  await historyQueue;
  const key = `conversation:${id}`;
  const saved = (await browser.storage.local.get(key))[key];
  if (saved) switchTo(migrate(saved));
}

function deleteConversations(ids) {
  return inOrder(async () => {
    const list = await readHistory();
    const gone = ids || list.map((c) => c.id);
    if (gone.includes(chat.id)) switchTo(newConversation());
    await forget(gone);
    await writeHistory(list.filter((c) => !gone.includes(c.id)));
  });
}

// ---------------------------------------------------------------------------

function onChatEvent(e) {
  if (e.kind === 'models') {
    models = e.models;
    tellSidebars({ models });
    browser.storage.local.set({ models });
    return;
  }
  if (e.kind === 'sessions') {
    external = e.list;
    tellSidebars({ external });
    return;
  }
  if (e.kind === 'external') {
    const found = external.find((s) => s.id === e.id);
    if (found) switchTo({ ...newConversation(), title: found.title, items: e.items, from: e.id });
    return;
  }
  if (e.kind === 'folder') {
    if (e.folder) setFolder(e.folder);
    else chatChanged();
    return;
  }
  if (e.kind === 'notice') { // not about the reply in progress
    tellSidebars({ notice: { text: e.error, code: e.code } });
    chatChanged();
    return;
  }
  if (e.session && (!current || e.session !== current.id)) return; // late event of a conversation that was left
  const last = chat.items[chat.items.length - 1];
  if (e.kind === 'textStart') chat.items.push({ role: 'claude', text: '' });
  else if (e.kind === 'text') {
    if (last && last.role === 'claude') last.text += e.text;
    else chat.items.push({ role: 'claude', text: e.text });
  } else if (e.kind === 'tool') chat.items.push({ role: 'tool', id: e.id, name: e.name, detail: e.detail, input: e.input, state: 'running' });
  else if (e.kind === 'toolDone') {
    const item = chat.items.find((i) => i.role === 'tool' && i.id === e.id);
    if (item) item.state = e.error ? 'error' : 'done';
  } else if (e.kind === 'started') {
    chat.session = { ...current };
    if (!chat.sessions.includes(current.id)) chat.sessions.push(current.id);
  } else if (e.kind === 'permission') {
    askTool(e);
  } else if (e.kind === 'permissionGone') {
    if (chat.approval && chat.approval.site === e.id) answerApproval('no');
  } else if (e.kind === 'done') {
    chat.busy = false;
    if (chat.approval && chat.approval.source === 'chat') answerApproval('no');
    for (const i of chat.items) if (i.role === 'tool' && i.state === 'running') i.state = 'error';
    if (e.error || e.code) chat.items.push({ role: 'error', text: e.error || '', code: e.code });
    if (e.error || e.code) returnQueue();
    if (!queue.length) tellCourse({ event: 'replied', failed: !!(e.error || e.code) });
    if (e.code === 'err_sessionLost') Object.assign(chat, { session: null, from: null });
    saveConversation();
    if (queue.length) sendChat(queue.shift());
    else if (wantedCourse) openCourseChat(wantedCourse);
  }
  chatChanged();
}

function chatHostGone() {
  answerApproval('no');
  if (chat.busy) onChatEvent({ kind: 'done', code: 'err_hostGone' });
  approvedSites.clear();
}

// What Claude is told about the page, or the slide, on screen when the message is written.
async function screenPrefix({ windowId, withTab }) {
  const course = wantedCourse ? coursePrefix() : ''; // only while the course is on screen
  if (!withTab) return course; // in the course page, or the user unticked the tab
  const [tab] = await browser.tabs.query({ active: true, windowId });
  if (!tab || !/^https?:/.test(tab.url) || isBlocked(tab.url)) return course;
  await addClaudeTab(tab);
  // Only the site name: the title is written by the page, so it stays out of the user's message.
  return `[Firefox: active tab tabId=${tab.id} on ${Policy.hostOf(tab.url)}]\n`;
}

function hostHasFiles() {
  const [major, minor] = String(state.hostVersion || '0.9').split('.').map(Number);
  return major > 0 || minor >= 9;
}

// Sent now, or after the reply in progress.
function writeChat({ text = '', files = [], model, windowId, withTab }, from) { // next to another page, that page counts, not the slide
  if (!text.trim() && !files.length) return;
  if (files.length && !hostHasFiles()) { // the extension was updated, not the program
    from.postMessage({ returned: { text, files }, notice: { code: 'err_hostOld' } });
    return;
  }
  const message = { id: crypto.randomUUID(), text, files, model, prefix: screenPrefix({ windowId, withTab }), from };
  message.prefix.catch(() => {}); // seen when it is sent
  if (!chat.busy) { sendChat(message); return; }
  queue.push(message);
  chatChanged();
}

// Waiting messages are not lost when the reply is stopped, fails or is left: back to where they were written.
function returnQueue() {
  const waiting = queue;
  queue = [];
  for (const { text, files, from } of waiting) {
    const to = sidebars.has(from) ? from : [...sidebars][0];
    if (to) to.postMessage({ returned: { text, files } });
  }
}

async function sendChat({ text, files, model, prefix: screen }) {
  // The files themselves are kept by Claude Code, with its session.
  chat.items.push({ role: 'user', text, ...(files.length && { files: files.map(({ name, thumb }) => ({ name, thumb })) }) });
  if (!chat.title) chat.title = Policy.clip((text || files[0].name).replace(/\s+/g, ' ').trim(), 80);
  if (!port || state.status !== 'connected') {
    onChatEvent({ kind: 'done', code: 'err_noHost' });
    return;
  }
  const { id } = chat;
  chat.busy = true;
  saveConversation();
  chatChanged();
  const prefix = await screen.catch(() => ''); // the tab was closed meanwhile
  if (chat.id !== id || !chat.busy) return; // left meanwhile
  if (!port) { onChatEvent({ kind: 'done', code: 'err_hostGone' }); return; }
  // Same folder: go on with the session. Another folder: go on with a copy of it there.
  const { session, folder, course } = chat;
  const place = course ? `course:${course}` : folder;
  const same = session && session.folder === place;
  current = { id: same ? session.id : crypto.randomUUID(), folder: place };
  port.postMessage({ type: 'chat', op: 'send', text: prefix + text, files: files.map(({ name, kind, mime, data }) => ({ name, kind, mime, data })), model, session: current.id, from: session ? session.id : chat.from, folder, course });
}

function setFolder(folder) {
  if (chat.busy) return;
  chat.folder = folder || null;
  if (chat.items.length) saveConversation();
  chatChanged();
}

// A command or a change on the computer. The answer goes back to Claude Code.
async function askTool({ id, tool, text, canAlways }) {
  const answer = await askApproval(id, tool, { tool: { name: tool, text, canAlways } });
  if (port) port.postMessage({ type: 'chat', op: 'answer', id, allow: answer === 'once' || answer === 'always', always: answer === 'always' && canAlways });
}

browser.runtime.onConnect.addListener((p) => {
  if (p.name === 'course') return; // see courses.js
  if (p.name !== 'sidebar' || p.sender.id !== browser.runtime.id || !p.sender.url.startsWith(browser.runtime.getURL('sidebar/'))) {
    p.disconnect();
    return;
  }
  sidebars.add(p);
  p.onDisconnect.addListener(() => sidebars.delete(p));
  p.onMessage.addListener((msg) => {
    if (msg.op === 'send') writeChat(msg, p);
    else if (msg.op === 'unqueue') {
      queue = queue.filter((q) => q.id !== msg.id);
      chatChanged();
    } else if (msg.op === 'stop') {
      returnQueue();
      chatChanged();
      answerApproval('no');
      if (port) port.postMessage({ type: 'chat', op: 'stop' });
    } else if (msg.op === 'reset') switchTo({ ...newConversation(), course: msg.inCourse && courseNow ? courseNow.slug : null });
    else if (msg.op === 'file') {
      askCourse('file', { id: msg.id }).then(({ data }) => p.postMessage({ file: { id: msg.id, data } }), () => p.postMessage({ file: { id: msg.id } })).catch(() => {});
    } else if (msg.op === 'courses') openCoursePage();
    else if (msg.op === 'open') openConversation(msg.id);
    else if (msg.op === 'folder' && !msg.folder) setFolder(null);
    else if (msg.op === 'folder' && port) port.postMessage({ type: 'chat', op: 'chooseFolder', folder: msg.folder });
    else if (['pickFolder', 'sessions'].includes(msg.op) && port) port.postMessage({ type: 'chat', op: msg.op });
    else if (msg.op === 'openExternal' && port) port.postMessage({ type: 'chat', op: 'readSession', id: msg.id });
    else if (msg.op === 'delete') deleteConversations([msg.id]);
    else if (msg.op === 'deleteAll') deleteConversations(null);
    else if (msg.op === 'approve' && chat.approval && msg.site === chat.approval.site) answerApproval(msg.answer);
  });
  (async () => {
    if (!models.length) models = (await browser.storage.local.get('models')).models || [];
    p.postMessage({ view: chatState(), models, external, history: await readHistory() });
    if (port) port.postMessage({ type: 'chat', op: 'sessions' });
  })();
});

// ---------------------------------------------------------------------------
// Approval of sites
// ---------------------------------------------------------------------------

// Tools that need an approved site. Each has a text act_<name> in _locales.
const ACTIONS = new Set(['click', 'type', 'press_key', 'select_option', 'set_file', 'tab_close', 'tab_open', 'navigate']);
let approvalQueue = Promise.resolve();

function answerApproval(answer) {
  const a = chat.approval;
  if (!a) return;
  chat.approval = null;
  clearTimeout(a.timer);
  if (a.windowId) browser.windows.remove(a.windowId).catch(() => {});
  a.resolve(answer);
  chatChanged();
}

function askApproval(site, action, { login = false, tool = null, source = 'chat' } = {}) {
  const deadline = Date.now() + (tool ? TOOL_APPROVAL_TIMEOUT_MS : login ? LOGIN_APPROVAL_TIMEOUT_MS : APPROVAL_TIMEOUT_MS);
  const ask = () => {
    if (!login && !tool && approvedSites.has(site)) return 'always';
    if ((source === 'chat' && !chat.busy) || Date.now() > deadline) return 'no';
    return new Promise((resolve) => {
      const approval = { site, action, login, tool, source, resolve, timer: setTimeout(() => answerApproval('no'), deadline - Date.now()) };
      chat.approval = approval;
      chatChanged();
      if (login && !sidebars.size) openApproveWindow(approval);
    });
  };
  const result = approvalQueue.then(ask);
  approvalQueue = result.catch(() => {});
  return result;
}

// Every login is confirmed, also for Claude Code in a terminal: its own permission
// mode may accept tools without asking.
const askLogin = (site, source) => askApproval(site, 'login', { login: true, source });

async function openApproveWindow(approval) {
  try {
    const w = await browser.windows.create({ url: '/approve/approve.html', type: 'popup', width: 460, height: 260 });
    if (chat.approval === approval) approval.windowId = w.id;
    else browser.windows.remove(w.id).catch(() => {});
  } catch {
    if (chat.approval === approval) answerApproval('no');
  }
}

browser.windows.onRemoved.addListener((id) => {
  if (chat.approval && chat.approval.windowId === id) answerApproval('no');
});

function onApproveWindow(msg) {
  const a = chat.approval;
  if (!a || !a.login) return null;
  if (msg.cmd === 'getApproval') return a.site;
  if (msg.cmd === 'answerApproval' && msg.site === a.site) answerApproval(msg.answer === 'once' ? 'once' : 'no');
  return null;
}

async function siteOfRequest(method, params) {
  if (method === 'tab_open' || method === 'navigate') {
    if (!params.url || ['back', 'forward', 'reload'].includes(params.url)) return '';
    return Policy.hostOf(normalizeUrl(params.url));
  }
  const tab = await getTab(params.tabId);
  return Policy.hostOf(tab.url) || (tab.url === 'about:blank' ? '' : tab.url);
}

// Requests from the sidebar chat. Claude Code in a terminal has its own permission prompts.
async function handleChatRequest(method, params) {
  if (ACTIONS.has(method)) {
    const site = await siteOfRequest(method, params);
    if (site && !approvedSites.has(site)) {
      const answer = await askApproval(site, method);
      if (answer === 'always') approvedSites.add(site);
      else if (answer !== 'once') throw new Error(`The user did not allow this on ${site}. Do not try another way.`);
      if ((await siteOfRequest(method, params)) !== site) throw new Error('The page changed while waiting for the user. Read it again.');
    }
  }
  return handleRequest(method, params, 'chat');
}
