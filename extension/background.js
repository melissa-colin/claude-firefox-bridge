'use strict';

const HOST_NAME = 'claude_firefox_bridge';
const LOAD_TIMEOUT_MS = 30000;

let port = null;
let reconnectTimer = null;
let reconnectDelay = 2000;
const state = { status: 'off', error: null, hostVersion: null };
const settings = { enabled: true, allTabs: false, realInput: true, bitwarden: true, blocked: Policy.DEFAULT_BLOCKED };
const isBlocked = (url) => Policy.isBlocked(url, settings.blocked);
Capture.setBlocked(isBlocked);

// Tabs Claude may use: the ones it opened, and the ones the user shared.
const claudeTabs = new Set();
const groupByWindow = new Map();

// ---------------------------------------------------------------------------
// Connection to the native host
// ---------------------------------------------------------------------------

function setState(status, error = null) {
  state.status = status;
  state.error = error;
  browser.runtime.sendMessage({ cmd: 'stateChanged' }).catch(() => {});
}

function connect() {
  clearTimeout(reconnectTimer);
  if (port || !settings.enabled) return;
  setState('connecting');
  let p;
  try {
    p = browser.runtime.connectNative(HOST_NAME);
  } catch (e) {
    setState('error', e.message);
    scheduleReconnect();
    return;
  }
  port = p;
  p.onMessage.addListener((msg) => onHostMessage(p, msg));
  p.onDisconnect.addListener(() => {
    const err = p.error && p.error.message;
    if (port === p) port = null;
    hostGone();
    if (!settings.enabled) {
      setState('off');
      return;
    }
    if (state.status !== 'error' || err) {
      setState(err && /No such native application/i.test(err) ? 'not-installed' : 'error', err || state.error);
    }
    scheduleReconnect();
  });
}

function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  if (!settings.enabled) return;
  reconnectTimer = setTimeout(connect, reconnectDelay);
  reconnectDelay = Math.min(reconnectDelay * 2, 60000);
}

function disconnect() {
  clearTimeout(reconnectTimer);
  if (port) {
    const p = port;
    port = null;
    p.disconnect();
    hostGone();
  }
  setState('off');
}

function onHostMessage(p, msg) {
  if (msg.type === 'hello') {
    reconnectDelay = 2000;
    state.hostVersion = msg.version;
    setState('connected');
    chatChanged();
    p.postMessage({ type: 'chat', op: 'models' });
  } else if (msg.type === 'status' && msg.error) {
    setState('error', msg.error);
  } else if (msg.type === 'chat') {
    onChatEvent(msg.event);
  } else if (msg.type === 'course') {
    onCourseMessage(msg);
  } else if (msg.type === 'realKeyDone') {
    const waiting = realKeys.get(msg.id);
    realKeys.delete(msg.id);
    if (waiting) msg.error ? waiting.reject(new Error(msg.error)) : waiting.resolve();
  } else if (msg.type === 'request') {
    const run = msg.source === 'chat' ? handleChatRequest : handleRequest;
    run(msg.method, msg.params || {}).then(
      (result) => p.postMessage({ type: 'response', id: msg.id, result }),
      (e) => p.postMessage({ type: 'response', id: msg.id, error: e.message || String(e) })
    );
  }
}

// Real key presses, made by the bridge program.
const realKeys = new Map();
let nextRealKey = 1;

function sendRealKey(key) {
  if (!port) return Promise.reject(new Error('The bridge program is not connected.'));
  return new Promise((resolve, reject) => {
    const id = nextRealKey++;
    realKeys.set(id, { resolve, reject });
    port.postMessage({ type: 'realKey', id, key });
  });
}

function hostGone() {
  for (const p of realKeys.values()) p.reject(new Error('The bridge program stopped.'));
  realKeys.clear();
  chatHostGone();
  courseHostGone();
}

// ---------------------------------------------------------------------------
// Tabs Claude may use
// ---------------------------------------------------------------------------

async function addClaudeTab(tab) {
  claudeTabs.add(tab.id);
  await Capture.start(tab.id);
  await markTab(tab.id);
}

async function removeClaudeTab(id) {
  claudeTabs.delete(id);
  Capture.stop(id);
  await browser.browserAction.setBadgeText({ tabId: id, text: null }).catch(() => {});
}

async function markTab(id) {
  await browser.browserAction.setBadgeText({ tabId: id, text: 'on' }).catch(() => {});
  await browser.browserAction.setBadgeBackgroundColor({ tabId: id, color: '#c96442' }).catch(() => {});
}

const GROUP_TITLE = 'Sidepaw';

// A "Sidepaw" group that is already open in the window, for example from before the extension restarted.
async function findClaudeGroup(windowId) {
  if (!browser.tabGroups || !browser.tabGroups.query) return undefined;
  try {
    const [group] = await browser.tabGroups.query({ windowId, title: GROUP_TITLE });
    return group ? group.id : undefined;
  } catch {
    return undefined;
  }
}

async function addToGroup(tab) {
  if (!browser.tabs.group) return;
  try {
    let existing = groupByWindow.get(tab.windowId);
    if (existing === undefined) existing = await findClaudeGroup(tab.windowId);
    if (existing !== undefined) {
      try {
        await browser.tabs.group({ tabIds: [tab.id], groupId: existing });
        groupByWindow.set(tab.windowId, existing);
        return;
      } catch {
        groupByWindow.delete(tab.windowId);
      }
    }
    const groupId = await browser.tabs.group({ tabIds: [tab.id], createProperties: { windowId: tab.windowId } });
    groupByWindow.set(tab.windowId, groupId);
    if (browser.tabGroups && browser.tabGroups.update) {
      await browser.tabGroups.update(groupId, { title: GROUP_TITLE, color: 'orange' });
    }
  } catch (e) {
    console.warn('Could not group tab', e);
  }
}

browser.tabs.onRemoved.addListener((id) => { claudeTabs.delete(id); Capture.stop(id); });
browser.tabs.onUpdated.addListener((id, change) => {
  // Firefox clears per-tab badges on navigation.
  if (change.status && claudeTabs.has(id)) markTab(id);
});
if (browser.tabGroups && browser.tabGroups.onRemoved) {
  browser.tabGroups.onRemoved.addListener((group) => {
    for (const [w, g] of groupByWindow) if (g === group.id) groupByWindow.delete(w);
  });
}

async function getTab(tabId) {
  if (!Number.isInteger(tabId)) throw new Error('tabId is required. Get one from tabs_list or tab_open.');
  if (!settings.allTabs && !claudeTabs.has(tabId)) {
    throw new Error(
      `Tab ${tabId} is not shared with Claude. Open a new tab with tab_open, ` +
      'or ask the user to share the tab from the Browser Bridge toolbar button.'
    );
  }
  let tab;
  try {
    tab = await browser.tabs.get(tabId);
  } catch {
    claudeTabs.delete(tabId);
    throw new Error(`Tab ${tabId} does not exist any more.`);
  }
  if (isBlocked(tab.url)) throw new Error(BLOCKED_MESSAGE);
  await Capture.start(tabId);
  return tab;
}

const BLOCKED_MESSAGE = 'The user has blocked this site for Claude. Do not try another way to reach it.';

function describeTab(t) {
  if (isBlocked(t.url)) return { tabId: t.id, title: '(blocked site)', url: '(hidden)', active: t.active, blocked: true };
  return { tabId: t.id, title: t.title, url: Policy.hidePasswords(t.url), active: t.active, windowId: t.windowId, loading: t.status === 'loading' };
}

function normalizeUrl(url) {
  if (!url || url === 'about:blank') return 'about:blank';
  let u = String(url).trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
  const parsed = new URL(u);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are allowed.');
  }
  if (isBlocked(parsed.href)) throw new Error(BLOCKED_MESSAGE);
  return parsed.href;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForLoad(tabId, timeout = LOAD_TIMEOUT_MS) {
  const start = Date.now();
  await sleep(150);
  while (Date.now() - start < timeout) {
    const t = await browser.tabs.get(tabId);
    if (t.status === 'complete') return { ...describeTab(t), timedOut: false };
    await sleep(200);
  }
  const t = await browser.tabs.get(tabId);
  return { ...describeTab(t), timedOut: true };
}

// ---------------------------------------------------------------------------
// Page actions (run by content.js inside the page)
// ---------------------------------------------------------------------------

// Refs look like "e3" in the main page and "f12:e3" in the iframe whose Firefox id is 12.
function frameOf(args) {
  const m = /^\[?f(\d+):/.exec(args.ref || '') || /^f(\d+)$/.exec(args.frame || '');
  if (args.frame && !m) throw new Error(`Unknown frame ${args.frame}. Use a frame id from read_page, for example "f12".`);
  return m ? Number(m[1]) : 0;
}

async function inPage(tab, cmd, args, frameId = frameOf(args)) {
  if (frameId) {
    const frame = await browser.webNavigation.getFrame({ tabId: tab.id, frameId }).catch(() => null);
    if (!frame) throw new Error(`Frame f${frameId} is gone. Call read_page again.`);
    if (isBlocked(frame.url)) throw new Error(BLOCKED_MESSAGE);
  }
  try {
    const where = { frameId, matchAboutBlank: true, runAt: 'document_end' };
    await browser.tabs.executeScript(tab.id, { file: '/policy.js', ...where });
    await browser.tabs.executeScript(tab.id, { file: '/content.js', ...where });
  } catch (e) {
    throw new Error(
      `Cannot access this page (${Policy.hidePasswords(tab.url)}). Firefox does not let extensions use about: pages, ` +
      `addons.mozilla.org and some other protected pages. Details: ${e.message}`
    );
  }
  let res;
  try {
    res = await browser.tabs.sendMessage(tab.id, { claudeBridge: true, cmd, args, frame: frameId ? `f${frameId}:` : '' }, { frameId });
  } catch (e) {
    throw new Error(`The page did not answer, possibly because it navigated away. Details: ${e.message}`);
  }
  if (!res) throw new Error('The page did not answer.');
  if (!res.ok) throw new Error(res.error);
  return res.result;
}

const MAX_FRAMES = 15;

// The main page, then each visible iframe under its own heading.
async function readAll(tab, args) {
  const limit = Math.max(1000, Number(args.maxChars) || 20000);
  let out = await inPage(tab, 'read', args);
  if (args.frame || args.selector) return out;
  const frames = (await browser.webNavigation.getAllFrames({ tabId: tab.id })).filter((f) => f.frameId !== 0);
  for (const f of frames.slice(0, MAX_FRAMES)) {
    const room = limit - out.length;
    if (room < 200) return `${out}\n… (more iframes not shown: read them with frame, for example "f${f.frameId}")`;
    if (isBlocked(f.url)) { out += `\n\n--- iframe f${f.frameId}: blocked site ---`; continue; }
    const text = await inPage(tab, 'read', { ...args, maxChars: room, inFrame: true }, f.frameId).catch(() => null);
    if (text) out += `\n\n--- iframe f${f.frameId}: ${Policy.redactUrl(f.url)} ---\n${text}`;
  }
  return out;
}

// Presses a real key on an element, after checking that the focus is on it.
async function realPress(tab, args, key) {
  if (!settings.realInput) throw new Error('The user has switched off real key presses in the Browser Bridge popup.');
  await browser.tabs.update(tab.id, { active: true });
  await browser.windows.update(tab.windowId, { focused: true });
  const ready = await inPage(tab, 'focusForReal', { ...args, key });
  await getTab(tab.id);
  await sendRealKey(ready.key);
  return { result: `pressed a real ${ready.key === ' ' ? 'Space' : ready.key} key on ${ready.element}` };
}

// Signs in with Bitwarden: checks the page, asks the user, then presses Bitwarden's own
// shortcut. The password goes from Bitwarden to the page, never through this extension's messages.
async function loginFill(args, source) {
  if (!settings.bitwarden) throw new Error('The user has switched off Bitwarden logins in the Browser Bridge popup.');
  const tab = await getTab(args.tabId);
  const url = new URL(tab.url);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error('Logins are only allowed on https pages.');
  }
  const frame = { frame: args.frame };
  await inPage(tab, 'findLogin', frame);
  if (await askLogin(url.hostname, source) !== 'once') throw new Error(`The user did not allow a login on ${url.hostname}. Do not try another way.`);

  await browser.tabs.update(tab.id, { active: true });
  await browser.windows.update(tab.windowId, { focused: true });
  await inPage(tab, 'focusLogin', frame);
  const now = await getTab(tab.id);
  if (new URL(now.url).origin !== url.origin || !now.active) throw new Error('The page changed before the login. Nothing was filled.');
  Capture.pauseConsole(tab.id);
  await sendRealKey('BitwardenFill');
  const filled = await inPage(tab, 'waitForLogin', frame);
  if (!filled.username && !filled.password) {
    throw new Error('Bitwarden did not fill anything. Ask the user to unlock Bitwarden, or to check that it has a login for this site.');
  }
  if (args.submit === false) return { filled };
  const submit = await inPage(tab, 'submitLogin', frame);
  return { filled, submit, tab: await settle(tab.id) };
}

// A password that a page shows in clear must not end up in a screenshot.
async function checkNoVisibleSecret(tab) {
  const frames = await browser.webNavigation.getAllFrames({ tabId: tab.id });
  for (const f of frames) {
    if (isBlocked(f.url)) continue;
    const visible = await inPage(tab, 'secretVisible', {}, f.frameId).catch((e) => {
      if (f.frameId === 0) throw e;
      return false;
    });
    if (visible) throw new Error('No screenshot: a password is shown in clear on this page. Ask the user to hide it.');
  }
}

// After a click or Enter, the page may start loading a new URL.
async function settle(tabId) {
  await sleep(400);
  const t = await browser.tabs.get(tabId);
  if (t.status === 'loading') return waitForLoad(tabId, 15000);
  return describeTab(t);
}

// ---------------------------------------------------------------------------
// Tool handlers
// ---------------------------------------------------------------------------

const handlers = {
  async tabs_list() {
    const tabs = settings.allTabs
      ? await browser.tabs.query({})
      : (await Promise.all([...claudeTabs].map((id) => browser.tabs.get(id).catch(() => null)))).filter(Boolean);
    const list = tabs.map(describeTab);
    if (!list.length) {
      return 'No tabs are shared with you. Use tab_open to open one, or ask the user to share a tab ' +
        'from the Browser Bridge toolbar button.';
    }
    return { tabs: list, allTabsAllowed: settings.allTabs };
  },

  async tab_open({ url, active = true }) {
    const href = normalizeUrl(url);
    // Blank first, so that recording is ready before the page loads.
    const tab = await browser.tabs.create({ url: 'about:blank', active });
    await addClaudeTab(tab);
    await addToGroup(tab);
    if (href === 'about:blank') return describeTab(await browser.tabs.get(tab.id));
    await browser.tabs.update(tab.id, { url: href });
    return waitForLoad(tab.id);
  },

  async tab_close({ tabId }) {
    await getTab(tabId);
    await browser.tabs.remove(tabId);
    claudeTabs.delete(tabId);
    return `Closed tab ${tabId}.`;
  },

  async navigate({ tabId, url }) {
    await getTab(tabId);
    if (url === 'back') await browser.tabs.goBack(tabId);
    else if (url === 'forward') await browser.tabs.goForward(tabId);
    else if (url === 'reload') await browser.tabs.reload(tabId);
    else await browser.tabs.update(tabId, { url: normalizeUrl(url) });
    return waitForLoad(tabId);
  },

  async read_page(args) {
    return readAll(await getTab(args.tabId), args);
  },

  async click(args) {
    const tab = await getTab(args.tabId);
    const result = args.real ? await realPress(tab, args) : await inPage(tab, 'click', args);
    return { ...result, tab: await settle(tab.id) };
  },

  async type(args) {
    const tab = await getTab(args.tabId);
    const result = await inPage(tab, 'type', args);
    return args.submit ? { ...result, tab: await settle(tab.id) } : result;
  },

  async press_key(args) {
    const tab = await getTab(args.tabId);
    const result = args.real ? await realPress(tab, args, String(args.key)) : await inPage(tab, 'key', args);
    return { ...result, tab: await settle(tab.id) };
  },

  async select_option(args) {
    return inPage(await getTab(args.tabId), 'select', args);
  },

  async scroll(args) {
    return inPage(await getTab(args.tabId), 'scroll', args);
  },

  async wait_for(args) {
    const tab = await getTab(args.tabId);
    const timeoutMs = Math.min(Math.max(Number(args.timeoutMs) || 10000, 0), 60000);
    return inPage(tab, 'waitFor', { ...args, timeoutMs });
  },

  async set_file(args) {
    const f = args.file;
    if (!f || typeof f.data !== 'string' || typeof f.name !== 'string') throw new Error('No file was sent.');
    return inPage(await getTab(args.tabId), 'setFile', args);
  },

  login_fill: loginFill,

  give_file({ id, name, size }, source) {
    if (source !== 'chat' || !chat.busy) throw new Error('Only for the chat.');
    chat.items.push({ role: 'file', id, name, size });
    chatChanged();
    return 'The user sees the file, with a download button.';
  },

  answer_graded(args, source) {
    if (source !== 'chat') throw new Error('Only for the chat.');
    return answerGraded(args);
  },

  async read_console(args) {
    const tab = await getTab(args.tabId);
    return Capture.readConsole(tab.id, args);
  },

  async read_network(args) {
    const tab = await getTab(args.tabId);
    return Capture.readNetwork(tab.id, args);
  },

  async screenshot({ tabId }) {
    const tab = await getTab(tabId);
    // Remove our own highlight boxes so they do not cover the page.
    await inPage(tab, 'clearFlashes', {}, 0).catch(() => {});
    await checkNoVisibleSecret(tab);
    let dataUrl;
    try {
      dataUrl = await browser.tabs.captureTab(tab.id, { format: 'jpeg', quality: 80, scale: 1 });
    } catch (e) {
      throw new Error(`Could not take a screenshot: ${e.message}. Make the tab visible and try again.`);
    }
    return { image: dataUrl.slice(dataUrl.indexOf(',') + 1), mimeType: 'image/jpeg', tabId: tab.id, url: Policy.hidePasswords(tab.url) };
  },
};

async function handleRequest(method, params, source = 'code') {
  const handler = Object.prototype.hasOwnProperty.call(handlers, method) && handlers[method];
  if (!handler) throw new Error(`Unknown command: ${method}`);
  return handler(params, source);
}

// ---------------------------------------------------------------------------
// Popup
// ---------------------------------------------------------------------------

browser.runtime.onMessage.addListener(async (msg, sender) => {
  if (sender.id === browser.runtime.id && msg.cmd === 'consoleStart') return Capture.watches(sender);
  if (sender.id === browser.runtime.id && sender.tab && msg.cmd === 'console') {
    Capture.onConsole(sender, msg.entries);
    return undefined;
  }
  if (sender.id === browser.runtime.id && String(sender.url).startsWith(browser.runtime.getURL('approve/'))) return onApproveWindow(msg);
  if (sender.id === browser.runtime.id && String(sender.url).startsWith(browser.runtime.getURL('print/')) && msg.cmd === 'readFile') return askCourse('file', { id: msg.id });
  // Only our own popup may talk to the background page. Content scripts
  // answer requests but never send commands.
  if (sender.id !== browser.runtime.id || !['popup/', 'welcome/'].some((p) => String(sender.url).startsWith(browser.runtime.getURL(p)))) return undefined;
  switch (msg.cmd) {
    case 'getState': {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      return {
        ...state,
        settings,
        tabCount: claudeTabs.size,
        currentTab: tab ? { id: tab.id, url: tab.url, shared: claudeTabs.has(tab.id), blocked: isBlocked(tab.url) } : null,
      };
    }
    case 'setEnabled':
      settings.enabled = !!msg.value;
      await browser.storage.local.set({ enabled: settings.enabled });
      if (settings.enabled) { reconnectDelay = 2000; connect(); } else disconnect();
      return true;
    case 'setAllTabs':
      settings.allTabs = !!msg.value;
      await browser.storage.local.set({ allTabs: settings.allTabs });
      return true;
    case 'setRealInput':
      settings.realInput = !!msg.value;
      await browser.storage.local.set({ realInput: settings.realInput });
      return true;
    case 'setBitwarden':
      settings.bitwarden = !!msg.value;
      await browser.storage.local.set({ bitwarden: settings.bitwarden });
      return true;
    case 'setBlocked':
      settings.blocked = Policy.parseList(msg.value);
      await browser.storage.local.set({ blocked: settings.blocked });
      return true;
    case 'shareTab': {
      const tab = await browser.tabs.get(msg.tabId);
      if (msg.value) await addClaudeTab(tab);
      else await removeClaudeTab(tab.id);
      return true;
    }
    case 'openCourses':
      openCoursePage();
      return true;
    case 'reconnect':
      reconnectDelay = 2000;
      if (port) { port.disconnect(); port = null; }
      connect();
      return true;
  }
  return undefined;
});

// Content scripts can only add console messages, never send commands. Neither can
// other extensions: there is no runtime.onMessageExternal listener.

browser.runtime.onInstalled.addListener(({ reason, temporary }) => {
  if (reason === 'install' && !temporary) browser.tabs.create({ url: '/welcome/welcome.html' });
});

(async () => {
  const stored = await browser.storage.local.get(['enabled', 'allTabs', 'realInput', 'bitwarden', 'blocked']);
  if (typeof stored.enabled === 'boolean') settings.enabled = stored.enabled;
  if (typeof stored.allTabs === 'boolean') settings.allTabs = stored.allTabs;
  if (typeof stored.realInput === 'boolean') settings.realInput = stored.realInput;
  if (typeof stored.bitwarden === 'boolean') settings.bitwarden = stored.bitwarden;
  if (Array.isArray(stored.blocked)) settings.blocked = stored.blocked;
  if (settings.enabled) connect();
})();
