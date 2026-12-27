'use strict';

// Injected into the user's ElevenReader tab by the course page. Uses the site's own buttons, as the
// user would: play, pause, click on a paragraph, import a file. Never touches the audio itself.

(() => {
  if (globalThis.sidepawReader) return;
  globalThis.sidepawReader = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const LABELS = { play: /^(play|lecture|lire|écouter)$/i, pause: /^(pause|mettre en pause)$/i, import: /^(import|importer)$/i, upload: /^(upload|importer|téléverser|envoyer)$/i };
  const nameOf = (b) => (b.getAttribute('aria-label') || b.textContent || '').trim();
  let locate = null;
  let timer = null;
  let last = '';

  // The player bar is the last one in the page: the library has one "Play" per book.
  function button(kind, root = document) {
    return [...root.querySelectorAll('button')].filter((b) => LABELS[kind].test(nameOf(b))).pop() || null;
  }

  const paragraphs = () => [...document.querySelectorAll('[data-index] p, [data-index] h1, [data-index] h2, [data-index] h3, [data-index] li')]
    .filter((p) => Units.norm(p.textContent));

  function current(list = paragraphs()) {
    const marked = [...document.querySelectorAll('[data-index] [class*="active"]')].find((e) => Units.norm(e.textContent));
    if (!marked || !locate) return -1;
    const at = list.findIndex((p) => p === marked || p.contains(marked) || marked.contains(p));
    return at < 0 ? -1 : locate(list.map((p) => Units.norm(p.textContent)), at);
  }

  function status() {
    return { url: location.href, onBook: /^\/reader\/library\/./.test(location.pathname), playing: !!button('pause'), unit: current() };
  }

  function report() {
    const s = status();
    const json = JSON.stringify(s);
    if (json === last) return;
    last = json;
    browser.runtime.sendMessage({ cmd: 'reader', status: s }).catch(() => {});
  }

  // Is this book the course? Some of the paragraphs on screen must be in it.
  async function matches() {
    for (let i = 0; i < 40; i++) {
      const keys = paragraphs().map((p) => Units.norm(p.textContent));
      if (keys.length > 2) return keys.filter((_, at) => locate(keys, at) >= 0).length >= keys.length / 2;
      await sleep(250);
    }
    return false;
  }

  // The page only holds the paragraphs near the screen: scroll towards the wanted one.
  async function seek(unit) {
    // While it reads, the site keeps scrolling back to the current paragraph.
    if (button('pause')) { await press('pause'); await sleep(200); }
    let low = 0;
    let high = Infinity;
    for (let tries = 0; tries < 60; tries++) {
      const list = paragraphs();
      const keys = list.map((p) => Units.norm(p.textContent));
      const units = keys.map((_, at) => locate(keys, at));
      const at = units.indexOf(unit);
      if (at >= 0) {
        list[at].scrollIntoView({ block: 'center', behavior: 'instant' });
        await sleep(80);
        const target = list[at].isConnected ? list[at] : paragraphs().find((p) => Units.norm(p.textContent) === keys[at]);
        const word = target.querySelector('span') || target;
        word.click();
        return true;
      }
      if (document.hidden) return 'far'; // Firefox hardly scrolls a hidden tab
      const known = units.filter((u) => u >= 0);
      const page = document.scrollingElement;
      const y = page.scrollTop;
      let next;
      if (!known.length) next = y + innerHeight;
      else if (unit > Math.max(...known)) {
        low = Math.max(low, y);
        const far = unit - Math.max(...known);
        next = high < Infinity ? (y + high) / 2 : y + Math.max(innerHeight * 0.8, far * 60);
      } else {
        high = Math.min(high, y);
        next = (low + y) / 2;
      }
      if (Math.abs(next - y) < 5) next = y + (unit > Math.max(...known) ? 200 : -200);
      page.scrollTo({ top: next, behavior: 'instant' });
      await sleep(120);
    }
    return false;
  }

  async function press(kind) {
    if (kind === 'play' ? button('pause') : button('play') && !button('pause')) return true;
    const b = button(kind);
    if (!b) return false;
    b.click();
    return true;
  }

  async function wait(fn, ms) {
    const start = Date.now();
    while (Date.now() - start < ms) {
      const v = fn();
      if (v) return v;
      await sleep(150);
    }
    return null;
  }

  const books = () => [...document.querySelectorAll('a[href*="/reader/library/"]')].map((a) => a.href);

  // Fills in the site's import form with the text of the course.
  async function importText({ name, text }) {
    const before = new Set(books());
    const open = await wait(() => button('import'), 15000);
    if (!open) return { ok: false };
    let input = document.querySelector('input[type=file]');
    if (!input) {
      open.click();
      input = await wait(() => document.querySelector('input[type=file]'), 8000);
    }
    if (!input) return { ok: false };
    const data = new DataTransfer();
    data.items.add(new File([text], name, { type: 'text/plain' }));
    input.files = data.files;
    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    const start = location.href;
    let sent = false;
    const url = await wait(() => {
      if (/^\/reader\/library\/./.test(location.pathname) && location.href !== start) return location.href;
      const root = input.closest('[role=dialog]') || document;
      const go = sent ? null : button('upload', root);
      if (go && !go.disabled) { go.click(); sent = true; }
      return books().find((h) => !before.has(h));
    }, 60000);
    return { ok: !!url, url };
  }

  const commands = {
    async start({ keys }) {
      locate = Units.makeIndex(keys);
      if (!timer) timer = setInterval(report, 200);
      last = '';
      return { ...status(), matches: status().onBook && await matches() };
    },
    seek: ({ unit }) => seek(unit),
    play: () => press('play'),
    pause: () => press('pause'),
    importText,
  };

  browser.runtime.onMessage.addListener((msg, sender) => {
    if (!msg || !msg.sidepawReader || sender.id !== browser.runtime.id) return undefined;
    return Promise.resolve(commands[msg.sidepawReader](msg.args || {}));
  });
})();
