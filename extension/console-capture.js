'use strict';

// Copies console messages and uncaught errors to the background page. The page's
// console still works. Runs only while Claude has tabs. It must start before the
// page's own scripts, so it cannot know yet which tab it is in: it asks, sends
// nothing meanwhile, and removes itself if the tab is not one of Claude's.

(() => {
  if (globalThis.claudeBridgeConsole) return;
  globalThis.claudeBridgeConsole = true;

  const page = window.wrappedJSObject;
  if (!page || !page.console) return;
  const MAX_PER_SECOND = 50;
  let queue = [];
  let timer = null;
  let windowStart = 0;
  let count = 0;
  let allowed = false;
  let removed = false;
  const undo = [];

  function record(level, text, where) {
    if (removed) return;
    const now = Date.now();
    if (now - windowStart > 1000) { windowStart = now; count = 0; }
    if (++count > MAX_PER_SECOND) return;
    queue.push({ level, text: String(text).slice(0, 2000), where, time: now });
    if (allowed && !timer) timer = setTimeout(flush, 100);
  }

  function flush() {
    timer = null;
    const entries = queue;
    queue = [];
    browser.runtime.sendMessage({ cmd: 'console', entries }).catch(() => {});
  }

  function show(v) {
    try {
      if (typeof v === 'string') return v;
      if (v === null || typeof v !== 'object') return typeof v === 'function' ? '[function]' : String(v);
      if (Object.prototype.toString.call(v) === '[object Error]') return `${v.name}: ${v.message}`;
      if (typeof v.nodeName === 'string') return `<${v.nodeName.toLowerCase()}>`;
      const json = page.JSON.stringify(v);
      return typeof json === 'string' ? json.slice(0, 1000) : '[object]';
    } catch {
      return '[object]';
    }
  }

  for (const level of ['debug', 'log', 'info', 'warn', 'error']) {
    const original = page.console[level];
    if (typeof original !== 'function') continue;
    exportFunction((...args) => {
      try { record(level, args.map(show).join(' ')); } catch { /* never break the page */ }
      return Reflect.apply(original, page.console, args);
    }, page.console, { defineAs: level });
    const wrapper = page.console[level]; // as the page sees it
    undo.push(() => { if (page.console[level] === wrapper) page.console[level] = original; });
  }

  window.addEventListener('error', (e) => {
    if (e.message) record('error', `Uncaught ${e.message}`, e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : undefined);
  }, true);
  window.addEventListener('unhandledrejection', (e) => {
    let reason;
    try { reason = show(e.wrappedJSObject.reason); } catch { reason = '[object]'; }
    record('error', `Unhandled promise rejection: ${reason}`);
  });

  browser.runtime.sendMessage({ cmd: 'consoleStart' }).catch(() => false).then((yes) => {
    if (yes === true) {
      allowed = true;
      if (queue.length) flush();
      return;
    }
    removed = true;
    queue = [];
    for (const f of undo) f();
    globalThis.claudeBridgeConsole = false; // the tab may be shared later
  });
})();
