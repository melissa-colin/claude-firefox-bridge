'use strict';

// Turns a file chosen by the user into what Claude can read: an image, a PDF, or text.

(() => {
  const MAX_TEXT = 400000; // characters
  const MAX_PDF = 20 * 1024 * 1024;
  const MAX_FILE = 60 * 1024 * 1024;
  const MAX_IMAGE = 3.5 * 1024 * 1024;
  const MAX_SIDE = 2000;
  const KEPT = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

  const refuse = (code) => Object.assign(new Error(code), { code });

  const toDataUrl = (blob) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
  const toBase64 = async (blob) => { const url = await toDataUrl(blob); return url.slice(url.indexOf(',') + 1); };

  function resize(bitmap, side, quality) {
    const k = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * k)), Math.max(1, Math.round(bitmap.height * k)));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.convertToBlob({ type: 'image/webp', quality });
  }

  async function readImage(file) {
    let bitmap;
    try { bitmap = await createImageBitmap(file); } catch { throw refuse('err_fileType'); }
    const fits = KEPT.includes(file.type) && file.size <= MAX_IMAGE && Math.max(bitmap.width, bitmap.height) <= MAX_SIDE;
    const sent = fits ? file : await resize(bitmap, MAX_SIDE, 0.9);
    const thumb = await toDataUrl(await resize(bitmap, 240, 0.8));
    bitmap.close();
    return { kind: 'image', mime: sent.type, data: await toBase64(sent), thumb };
  }

  // The files of a zip whose name matches, as text.
  async function unzip(buffer, wanted) {
    const v = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    let end = buffer.byteLength - 22;
    while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw refuse('err_fileType');
    const found = new Map();
    let p = v.getUint32(end + 16, true);
    for (let n = v.getUint16(end + 10, true); n > 0 && v.getUint32(p, true) === 0x02014b50; n--) {
      const nameSize = v.getUint16(p + 28, true);
      const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameSize));
      if (wanted.test(name)) {
        const at = v.getUint32(p + 42, true);
        const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
        const blob = new Blob([bytes.subarray(start, start + v.getUint32(p + 20, true))]);
        const stream = v.getUint16(p + 10, true) === 0 ? blob.stream() : blob.stream().pipeThrough(new DecompressionStream('deflate-raw'));
        found.set(name, await new Response(stream).text());
      }
      p += 46 + nameSize + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return found;
  }

  const xml = (text) => new DOMParser().parseFromString(text, 'application/xml');
  const all = (node, name) => [...node.getElementsByTagNameNS('*', name)];
  const byNumber = (a, b) => Number(/(\d+)\.xml$/.exec(a[0])[1]) - Number(/(\d+)\.xml$/.exec(b[0])[1]);
  const paragraphs = (doc) => all(doc, 'p').map((p) => all(p, 't').map((x) => x.textContent).join('')).filter(Boolean).join('\n');

  function sheet(doc, shared) {
    return all(doc, 'row').map((row) => {
      const cells = [];
      for (const c of all(row, 'c')) {
        const letters = /^[A-Z]+/.exec(c.getAttribute('r') || '');
        const col = letters ? [...letters[0]].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1 : cells.length;
        const value = all(c, 'v')[0];
        const text = c.getAttribute('t') === 's' ? shared[Number(value && value.textContent)] : value ? value.textContent : all(c, 't').map((x) => x.textContent).join('');
        while (cells.length < col) cells.push('');
        cells[col] = String(text || '').replace(/\s+/g, ' ');
      }
      return cells.join('\t');
    }).join('\n');
  }

  const OFFICE = {
    async docx(b) { return paragraphs(xml((await unzip(b, /^word\/document\.xml$/)).get('word/document.xml') || '')); },
    async odt(b) {
      const doc = xml((await unzip(b, /^content\.xml$/)).get('content.xml') || '');
      return [...doc.querySelectorAll('*')].filter((e) => ['p', 'h'].includes(e.localName)).map((e) => e.textContent).filter(Boolean).join('\n');
    },
    async pptx(b) {
      const slides = [...await unzip(b, /^ppt\/slides\/slide\d+\.xml$/)].sort(byNumber);
      return slides.map(([, s], i) => `## Slide ${i + 1}\n${paragraphs(xml(s))}`).join('\n\n');
    },
    async xlsx(b) {
      const parts = await unzip(b, /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/);
      const strings = parts.get('xl/sharedStrings.xml');
      const shared = strings ? all(xml(strings), 'si').map((si) => all(si, 't').map((x) => x.textContent).join('')) : [];
      parts.delete('xl/sharedStrings.xml');
      return [...parts].sort(byNumber).map(([, s], i) => `## Sheet ${i + 1}\n${sheet(xml(s), shared)}`).join('\n\n');
    },
  };

  function asText(text) {
    if (!text.trim()) throw refuse('err_fileEmpty');
    if (text.length > MAX_TEXT) throw refuse('err_fileBig');
    return { kind: 'text', data: text };
  }

  async function readContent(file) {
    if (file.size > MAX_FILE) throw refuse('err_fileBig');
    const ext = (/\.([a-z0-9]+)$/i.exec(file.name) || ['', ''])[1].toLowerCase();
    if (file.type === 'application/pdf' || ext === 'pdf') {
      if (file.size > MAX_PDF) throw refuse('err_fileBig');
      return { kind: 'pdf', data: await toBase64(file) };
    }
    if (Object.hasOwn(OFFICE, ext)) {
      let text;
      try { text = await OFFICE[ext](await file.arrayBuffer()); } catch { throw refuse('err_fileType'); }
      const { data } = asText(text);
      return { kind: 'text', data: `(Text only: pictures and layout are left out.)\n${data}` };
    }
    if (file.type.startsWith('image/') && file.type !== 'image/svg+xml') return readImage(file);
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); } catch { throw refuse('err_fileType'); }
    if (text.includes('\0')) throw refuse('err_fileType');
    return asText(text);
  }

  globalThis.readAttachment = async (file) => ({ name: file.name || 'image.png', ...await readContent(file) });
})();
