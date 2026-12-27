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

  // The page holds the paragraphs around the screen, and also the part being read, wherever it is.
  const onScreen = (p) => { const r = p.getBoundingClientRect(); return r.bottom > -innerHeight && r.top < 2 * innerHeight; };

  function current(list = paragraphs()) {
    const marked = [...document.querySelectorAll('[data-index] [class*="active"]')].find((e) => Units.norm(e.textContent));
    if (!marked || !locate) return -1;
    const at = list.findIndex((p) => p === marked || p.contains(marked) || marked.contains(p));
    if (at < 0) return -1;
    // Neighbours in the same part first: the next part in the page may come from far away.
    const part = list[at].closest('[data-index]');
    const near = list.filter((p) => part.contains(p));
    const found = locate(near.map((p) => Units.norm(p.textContent)), near.indexOf(list[at]));
    return found >= 0 ? found : locate(list.map((p) => Units.norm(p.textContent)), at);
  }

  function status() {
    return { url: location.href, playing: !!button('pause'), unit: current() };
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
    // In a tab in the background, a book takes about ten seconds to appear.
    for (const start = Date.now(); Date.now() - start < 40000;) {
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
        // Scrolling may have redrawn the page: find the paragraph again, by its place and not only its text.
        const now = paragraphs();
        const nowKeys = now.map((p) => Units.norm(p.textContent));
        const target = now.find((_, k) => locate(nowKeys, k) === unit);
        if (!target) continue;
        const word = target.querySelector('span') || target;
        word.click();
        return true;
      }
      if (document.hidden) return 'far'; // Firefox hardly scrolls a hidden tab
      const known = units.filter((u, k) => u >= 0 && onScreen(list[k]));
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

  const onBook = () => /^\/reader\/library\/./.test(location.pathname);

  // In the library, a book is a card without a link: its shortened title, then the first line of the
  // text, which is the full title of the course. A click on the title opens it.
  function cards(title) {
    const wanted = Units.norm(title);
    return [...document.querySelectorAll('h2, h3, h4')].filter((h) => {
      const start = Units.norm(h.textContent);
      if (start.length < 3 || !wanted.startsWith(start)) return false;
      if (start === wanted) return true;
      for (let box = h.parentElement, n = 0; box && n < 5; box = box.parentElement, n++) {
        if (box.querySelectorAll('h2, h3, h4').length > 1) return false;
        if ([...box.querySelectorAll('p, span, div')].some((e) => !e.children.length && Units.norm(e.textContent) === wanted)) return true;
      }
      return false;
    });
  }

  async function openCard(card) {
    card.click();
    return !!await wait(onBook, 15000);
  }

  // The library only holds the cards near the screen: the site's own filter brings the others.
  async function openBook({ title }) {
    if (!await wait(() => document.querySelector('h3'), 25000)) return false;
    let [card] = cards(title);
    if (!card) {
      const filter = [...document.querySelectorAll('input')].find((e) => /filter|filtrer/i.test(`${e.placeholder} ${e.getAttribute('aria-label')}`));
      if (filter) {
        filter.value = title.slice(0, 20);
        filter.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        card = await wait(() => cards(title)[0], 6000);
        if (!card) {
          filter.value = '';
          filter.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        }
      }
    }
    return card ? openCard(card) : false;
  }

  // Fills in the site's import form with the text of the course, then opens the new book.
  async function importText({ name, text, title }) {
    const open = await wait(() => button('import'), 25000);
    if (!open) return false;
    const before = cards(title).length;
    if (!document.querySelector('input[type=file]')) open.click();
    const input = await wait(() => document.querySelector('input[type=file]'), 10000);
    if (!input) return false;
    const data = new DataTransfer();
    data.items.add(new File([text], name, { type: 'text/plain' }));
    input.files = data.files;
    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    let sent = false;
    const card = await wait(() => {
      if (onBook()) return true;
      const go = sent ? null : button('upload', input.closest('[role=dialog]') || document);
      if (go && !go.disabled) { go.click(); sent = true; }
      return cards(title).length > before && cards(title)[0];
    }, 60000);
    if (!card) return false;
    return onBook() || openCard(card);
  }

  const commands = {
    async start({ keys }) {
      locate = Units.makeIndex(keys);
      if (!timer) timer = setInterval(report, 200);
      last = '';
      return { ...status(), matches: onBook() && await matches() };
    },
    seek: ({ unit }) => seek(unit),
    play: () => press('play'),
    pause: () => press('pause'),
    openBook,
    importText,
  };

  browser.runtime.onMessage.addListener((msg, sender) => {
    if (!msg || !msg.sidepawReader || sender.id !== browser.runtime.id) return undefined;
    return Promise.resolve(commands[msg.sidepawReader](msg.args || {}));
  });
})();
