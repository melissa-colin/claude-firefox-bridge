'use strict';

// A small Markdown renderer. Builds DOM nodes with textContent only, never HTML,
// and never loads images, so a reply cannot inject code or call a remote server.

(() => {
  const INLINE = /(`[^`\n]+`)|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>)\]]+)/g;

  function make(tag, text) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function link(text, href) {
    const a = make('a', text);
    a.href = href;
    a.title = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }

  function inline(parent, text) {
    let last = 0;
    for (const m of text.matchAll(INLINE)) {
      parent.append(text.slice(last, m.index));
      if (m[1]) parent.append(make('code', m[1].slice(1, -1)));
      else if (m[2]) parent.append(make('strong', m[2]));
      else if (m[4]) parent.append(link(m[3], m[4]));
      else parent.append(link(m[5], m[5]));
      last = m.index + m[0].length;
    }
    parent.append(text.slice(last));
  }

  const DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
  const cells = (line) => line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

  function table(rows) {
    const [head, ...body] = rows.map(cells);
    const row = (tag, texts) => {
      const tr = make('tr');
      for (let i = 0; i < head.length; i++) {
        const cell = make(tag);
        inline(cell, texts[i] || '');
        tr.append(cell);
      }
      return tr;
    };
    const el = make('table');
    el.append(make('thead'), make('tbody'));
    el.tHead.append(row('th', head));
    el.tBodies[0].append(...body.map((r) => row('td', r)));
    const box = make('div');
    box.className = 'table';
    box.append(el);
    return box;
  }

  globalThis.renderMarkdown = (parent, source) => {
    const lines = source.split('\n');
    let list = null;
    let para = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*```/.test(line)) {
        const code = [];
        while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]);
        const pre = make('pre');
        pre.append(make('code', code.join('\n')));
        parent.append(pre);
        list = para = null;
        continue;
      }
      const next = lines[i + 1] || '';
      if (line.includes('|') && next.includes('|') && DIVIDER.test(next) && cells(line).length === cells(next).length) {
        const rows = [line];
        for (i += 2; i < lines.length && lines[i].includes('|'); i++) rows.push(lines[i]);
        i--;
        parent.append(table(rows));
        list = para = null;
        continue;
      }
      const heading = /^#{1,6}\s+(.*)/.exec(line);
      const item = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)/.exec(line);
      if (heading) {
        const h = make('h4');
        inline(h, heading[1]);
        parent.append(h);
        list = para = null;
      } else if (item) {
        const tag = item[1] ? 'ul' : 'ol';
        if (!list || list.localName !== tag) {
          list = make(tag);
          if (item[2]) list.start = Number(item[2]);
          parent.append(list);
        }
        const li = make('li');
        inline(li, item[3]);
        list.append(li);
        para = null;
      } else if (!line.trim()) {
        para = null;
      } else {
        if (para) para.append(make('br'));
        else { para = make('p'); parent.append(para); }
        inline(para, line);
        list = null;
      }
    }
  };
})();
