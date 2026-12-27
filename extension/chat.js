'use strict';

// Sidebar chat, background side: keeps the conversation, talks to the bridge
// program, and asks the user before Claude acts on a new site.

const APPROVAL_TIMEOUT_MS = 75000; // shorter than the bridge's request timeout
const LOGIN_APPROVAL_TIMEOUT_MS = 45000; // a login still needs time after the answer
const MAX_CONVERSATIONS = 200;
// id is also the session id of Claude Code, which keeps Claude's own memory of the conversation.
// started: Claude Code knows this session, so the next message resumes it.
const newConversation = () => ({ id: crypto.randomUUID(), title: '', started: false, items: [] });
const chat = { ...newConversation(), busy: false, approval: null };
const sidebars = new Set();
const approvedSites = new Set();
let models = [];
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
    approval: chat.approval && { site: chat.approval.site, action: chat.approval.action, login: chat.approval.login },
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
  const { id, title, started } = chat;
  const items = structuredClone(chat.items);
  return inOrder(async () => {
    await browser.storage.local.set({ [`conversation:${id}`]: { id, title, started, items } });
    const list = [{ id, title, updated: Date.now() }, ...(await readHistory()).filter((c) => c.id !== id)];
    const dropped = list.splice(MAX_CONVERSATIONS).map((c) => c.id);
    if (dropped.length) await forget(dropped);
    await writeHistory(list);
  });
}

async function forget(ids) {
  await browser.storage.local.remove(ids.map((id) => `conversation:${id}`));
  if (port) port.postMessage({ type: 'chat', op: 'forget', sessions: ids });
}

// Leaves the current conversation, which is already saved.
function switchTo(conversation) {
  if (chat.busy) onChatEvent({ kind: 'done' });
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
  if (saved) switchTo(saved);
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
  if (e.session && e.session !== chat.id) return; // late event of a conversation that was left
  const last = chat.items[chat.items.length - 1];
  if (e.kind === 'textStart') chat.items.push({ role: 'claude', text: '' });
  else if (e.kind === 'text') {
    if (last && last.role === 'claude') last.text += e.text;
    else chat.items.push({ role: 'claude', text: e.text });
  } else if (e.kind === 'tool') chat.items.push({ role: 'tool', id: e.id, name: e.name, input: e.input, state: 'running' });
  else if (e.kind === 'toolDone') {
    const item = chat.items.find((i) => i.role === 'tool' && i.id === e.id);
    if (item) item.state = e.error ? 'error' : 'done';
  } else if (e.kind === 'started') {
    chat.started = true;
  } else if (e.kind === 'done') {
    chat.busy = false;
    if (chat.approval && chat.approval.source === 'chat') answerApproval('no');
    for (const i of chat.items) if (i.role === 'tool' && i.state === 'running') i.state = 'error';
    if (e.error || e.code) chat.items.push({ role: 'error', text: e.error || '', code: e.code });
    if (e.code === 'err_sessionLost') chat.started = false;
    saveConversation();
  }
  chatChanged();
}

function chatHostGone() {
  answerApproval('no');
  if (chat.busy) onChatEvent({ kind: 'done', code: 'err_hostGone' });
  approvedSites.clear();
}

async function sendChat({ text, model, windowId, withTab }) {
  if (chat.busy || !String(text || '').trim()) return;
  chat.items.push({ role: 'user', text });
  if (!chat.title) chat.title = Policy.clip(text.replace(/\s+/g, ' ').trim(), 80);
  if (!port || state.status !== 'connected') {
    onChatEvent({ kind: 'done', code: 'err_noHost' });
    return;
  }
  const { id } = chat;
  chat.busy = true;
  saveConversation();
  chatChanged();
  let prefix = '';
  if (withTab) {
    const [tab] = await browser.tabs.query({ active: true, windowId });
    if (tab && /^https?:/.test(tab.url) && !isBlocked(tab.url)) {
      await addClaudeTab(tab);
      // Only the site name: the title is written by the page, so it stays out of the user's message.
      prefix = `[Firefox: active tab tabId=${tab.id} on ${Policy.hostOf(tab.url)}]\n`;
    }
  }
  if (chat.id !== id || !chat.busy) return; // left meanwhile
  if (!port) { onChatEvent({ kind: 'done', code: 'err_hostGone' }); return; }
  port.postMessage({ type: 'chat', op: 'send', text: prefix + text, model, session: id, resume: chat.started });
}

browser.runtime.onConnect.addListener((p) => {
  if (p.name !== 'sidebar' || p.sender.id !== browser.runtime.id || !p.sender.url.startsWith(browser.runtime.getURL('sidebar/'))) {
    p.disconnect();
    return;
  }
  sidebars.add(p);
  p.onDisconnect.addListener(() => sidebars.delete(p));
  p.onMessage.addListener((msg) => {
    if (msg.op === 'send') sendChat(msg);
    else if (msg.op === 'stop') {
      answerApproval('no');
      if (port) port.postMessage({ type: 'chat', op: 'stop' });
    } else if (msg.op === 'reset') switchTo(newConversation());
    else if (msg.op === 'open') openConversation(msg.id);
    else if (msg.op === 'delete') deleteConversations([msg.id]);
    else if (msg.op === 'deleteAll') deleteConversations(null);
    else if (msg.op === 'approve' && chat.approval && msg.site === chat.approval.site) answerApproval(msg.answer);
  });
  (async () => {
    if (!models.length) models = (await browser.storage.local.get('models')).models || [];
    p.postMessage({ view: chatState(), models, history: await readHistory() });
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

function askApproval(site, action, { login = false, source = 'chat' } = {}) {
  const deadline = Date.now() + (login ? LOGIN_APPROVAL_TIMEOUT_MS : APPROVAL_TIMEOUT_MS);
  const ask = () => {
    if (!login && approvedSites.has(site)) return 'always';
    if ((source === 'chat' && !chat.busy) || Date.now() > deadline) return 'no';
    return new Promise((resolve) => {
      const approval = { site, action, login, source, resolve, timer: setTimeout(() => answerApproval('no'), deadline - Date.now()) };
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
