'use strict';

// Console and network logs of the tabs that Claude may use. In memory only.

const Capture = (() => {
  const MAX = 300;
  const logs = new Map(); // tabId -> { console: [], network: [] }
  const running = new Map(); // requestId -> entry
  let blocked = () => false;

  function push(list, entry) {
    list.push(entry);
    if (list.length > MAX) list.shift();
  }

  // Registered for new pages only while Claude has tabs. See console-capture.js.
  let registration = null;

  function register() {
    if (!registration) {
      registration = browser.contentScripts.register({
        matches: ['<all_urls>'], js: [{ file: '/console-capture.js' }], runAt: 'document_start', allFrames: true, matchAboutBlank: true,
      });
    }
    return registration;
  }

  async function start(tabId) {
    if (logs.has(tabId)) return;
    logs.set(tabId, { console: [], network: [], paused: false });
    await register();
    // For the page that is already open.
    browser.tabs.executeScript(tabId, { file: '/console-capture.js', runAt: 'document_start', matchAboutBlank: true, allFrames: true }).catch(() => {});
  }

  function stop(tabId) {
    logs.delete(tabId);
    for (const [id, r] of running) if (r.tabId === tabId) running.delete(id);
    if (!logs.size && registration) {
      registration.then((r) => r.unregister());
      registration = null;
    }
  }

  browser.webNavigation.onCommitted.addListener((d) => {
    const log = logs.get(d.tabId);
    if (!log || blocked(d.url)) return;
    if (d.frameId === 0) log.paused = false;
    if (d.frameId === 0) push(log.console, { level: 'navigation', text: Policy.redactUrl(d.url), time: d.timeStamp });
  });

  const all = { urls: ['<all_urls>'] };
  browser.webRequest.onBeforeRequest.addListener((d) => {
    const log = logs.get(d.tabId);
    if (!log || blocked(d.url) || blocked(d.documentUrl || '')) return;
    const entry = { tabId: d.tabId, method: d.method, url: Policy.redactUrl(d.url), type: d.type, start: d.timeStamp, state: 'pending' };
    running.set(d.requestId, entry);
    push(log.network, entry);
  }, all);
  const finish = (state) => (d) => {
    const entry = running.get(d.requestId);
    if (!entry) return;
    running.delete(d.requestId);
    entry.state = state;
    entry.status = d.statusCode;
    entry.ms = Math.round(d.timeStamp - entry.start);
    if (d.responseSize) entry.size = d.responseSize;
    if (d.fromCache) entry.cached = true;
    if (d.error) entry.error = d.error;
  };
  browser.webRequest.onBeforeRedirect.addListener(finish('redirect'), all);
  browser.webRequest.onCompleted.addListener(finish('done'), all);
  browser.webRequest.onErrorOccurred.addListener(finish('failed'), all);

  const watches = (sender) => !!sender.tab && logs.has(sender.tab.id) && !blocked(sender.url) && !blocked(sender.tab.url);

  function onConsole(sender, entries) {
    if (!watches(sender) || !Array.isArray(entries)) return;
    const log = logs.get(sender.tab.id);
    if (log.paused) return;
    for (const e of entries) {
      push(log.console, {
        level: String(e.level), text: Policy.redactLog(e.text), time: Number(e.time),
        where: e.where ? Policy.redactUrl(e.where) : undefined, frame: sender.frameId ? `f${sender.frameId}` : undefined,
      });
    }
  }

  // During a login, a page could log the password: nothing is kept until the next page.
  function pauseConsole(tabId) {
    const log = logs.get(tabId);
    if (log) log.paused = true;
  }

  const clock = (t) => new Date(t).toTimeString().slice(0, 8);
  const newest = (list, limit) => list.slice(-Math.min(Math.max(Math.floor(Number(limit)) || 50, 1), MAX));

  function readConsole(tabId, { level = 'all', query, limit, clear }) {
    const log = logs.get(tabId);
    const wanted = { warn: ['warn', 'error'], error: ['error'] }[level];
    const q = query && String(query).toLowerCase();
    const found = log.console.filter((e) => (!wanted || wanted.includes(e.level)) && (!q || e.text.toLowerCase().includes(q)));
    if (clear) log.console = [];
    if (log.paused && !found.length) return 'Console recording is paused because of a login. It starts again on the next page load.';
    if (!found.length) return 'No console messages recorded. Recording starts when the tab is opened or shared: reload to see startup messages.';
    return newest(found, limit).map((e) =>
      `${clock(e.time)} [${e.level}]${e.frame ? ` (${e.frame})` : ''} ${e.text}${e.where ? ` @ ${e.where}` : ''}`).join('\n');
  }

  function readNetwork(tabId, { query, type, failed, limit, clear }) {
    const log = logs.get(tabId);
    const q = query && String(query).toLowerCase();
    const found = log.network.filter((e) => (!q || e.url.toLowerCase().includes(q)) && (!type || e.type === type) &&
      (!failed || e.state === 'failed' || e.status >= 400));
    if (clear) log.network = [];
    if (!found.length) return 'No network requests recorded. Recording starts when the tab is opened or shared: reload to see page load requests.';
    return newest(found, limit).map((e) => {
      const result = e.state === 'pending' ? 'pending' : e.state === 'failed' ? `FAILED ${e.error || ''}` : `${e.status}`;
      const extra = [e.type, e.ms !== undefined && `${e.ms} ms`, e.size && `${e.size} B`, e.cached && 'cache'].filter(Boolean).join(', ');
      return `${clock(e.start)} ${e.method} ${result} ${e.url} (${extra})`;
    }).join('\n');
  }

  return { start, stop, watches, pauseConsole, onConsole, readConsole, readNetwork, setBlocked: (fn) => { blocked = fn; } };
})();
