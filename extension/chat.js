'use strict';

// Sidebar chat, background side: keeps the conversation, talks to the bridge
// program, and asks the user before Claude acts on a new site.

const APPROVAL_TIMEOUT_MS = 75000; // shorter than the bridge's request timeout
const LOGIN_APPROVAL_TIMEOUT_MS = 45000; // a login still needs time after the answer
const chat = { items: [], busy: false, approval: null };
const sidebars = new Set();
const approvedSites = new Set();
let dirty = null;

function chatChanged() {
  if (dirty) return;
  dirty = setTimeout(() => {
    dirty = null;
    for (const s of sidebars) s.postMessage(chatState());
  }, 40);
}

function chatState() {
  return {
    items: chat.items, busy: chat.busy, status: state.status, error: state.error,
    approval: chat.approval && { site: chat.approval.site, action: chat.approval.action, login: chat.approval.login },
  };
}

function onChatEvent(e) {
  const last = chat.items[chat.items.length - 1];
  if (e.kind === 'textStart') chat.items.push({ role: 'claude', text: '' });
  else if (e.kind === 'text') {
    if (last && last.role === 'claude') last.text += e.text;
    else chat.items.push({ role: 'claude', text: e.text });
  } else if (e.kind === 'tool') chat.items.push({ role: 'tool', id: e.id, name: e.name, input: e.input, state: 'running' });
  else if (e.kind === 'toolDone') {
    const item = chat.items.find((i) => i.role === 'tool' && i.id === e.id);
    if (item) item.state = e.error ? 'error' : 'done';
  } else if (e.kind === 'done') {
    chat.busy = false;
    if (chat.approval && chat.approval.source === 'chat') answerApproval('no');
    for (const i of chat.items) if (i.role === 'tool' && i.state === 'running') i.state = 'error';
    if (e.error) chat.items.push({ role: 'error', text: e.error });
    if (e.ended) chat.items.push({ role: 'note', text: 'Claude a redémarré : il a oublié ce qui précède.' });
  }
  chatChanged();
}

function chatHostGone() {
  answerApproval('no');
  if (chat.busy) onChatEvent({ kind: 'done', error: 'Le programme local s\'est arrêté.', ended: true });
  else if (chat.items.length) onChatEvent({ kind: 'done', ended: true });
  approvedSites.clear();
}

async function sendChat({ text, model, windowId, withTab }) {
  if (chat.busy || !String(text || '').trim()) return;
  if (!port || state.status !== 'connected') {
    onChatEvent({ kind: 'done', error: 'Pas de connexion au programme local. Ouvre le bouton de l\'extension pour voir pourquoi.' });
    return;
  }
  chat.busy = true;
  chat.items.push({ role: 'user', text });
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
  if (!port) { onChatEvent({ kind: 'done', error: 'Le programme local s\'est arrêté.' }); return; }
  port.postMessage({ type: 'chat', op: 'send', text: prefix + text, model });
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
    } else if (msg.op === 'reset') {
      answerApproval('no');
      if (port) port.postMessage({ type: 'chat', op: 'reset' });
      Object.assign(chat, { items: [], busy: false });
      approvedSites.clear();
      chatChanged();
    } else if (msg.op === 'approve' && chat.approval && msg.site === chat.approval.site) answerApproval(msg.answer);
  });
  p.postMessage(chatState());
});

// ---------------------------------------------------------------------------
// Approval of sites
// ---------------------------------------------------------------------------

const ACTIONS = {
  click: 'cliquer', type: 'écrire', press_key: 'appuyer sur une touche', select_option: 'choisir une option',
  set_file: 'envoyer un fichier', tab_close: 'fermer l\'onglet', tab_open: 'ouvrir une page', navigate: 'ouvrir une page',
};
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
const askLogin = (site, source) => askApproval(site, 'se connecter avec Bitwarden', { login: true, source });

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
  if (Object.prototype.hasOwnProperty.call(ACTIONS, method)) {
    const site = await siteOfRequest(method, params);
    if (site && !approvedSites.has(site)) {
      const answer = await askApproval(site, ACTIONS[method]);
      if (answer === 'always') approvedSites.add(site);
      else if (answer !== 'once') throw new Error(`The user did not allow this on ${site}. Do not try another way.`);
      if ((await siteOfRequest(method, params)) !== site) throw new Error('The page changed while waiting for the user. Read it again.');
    }
  }
  return handleRequest(method, params, 'chat');
}
