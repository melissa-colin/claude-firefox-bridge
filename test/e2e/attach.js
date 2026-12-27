'use strict';

// Files in the chat, both ways. Uses the real claude CLI (haiku), like chat.js.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { launch, until } = require('./lib');

function zip(files) {
  const parts = [], central = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = zlib.deflateRawSync(text);
    const head = Buffer.alloc(30), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(Buffer.byteLength(text), 22); head.writeUInt16LE(name.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(Buffer.byteLength(text), 24); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(head, Buffer.from(name), data);
    central.push(entry, Buffer.from(name));
    at += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}

function png(w, h, rgb) {
  const chunk = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(data.length); c.writeUInt32BE(zlib.crc32(b)); return Buffer.concat([n, b, c]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array(w).fill(Buffer.from(rgb)))]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

function pdf(text) {
  const c = `BT /F1 24 Tf 40 100 Td (${text}) Tj ET`;
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Count 1/Kids[3 0 R]>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 500 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${c.length}>>\nstream\n${c}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let out = '%PDF-1.4\n';
  const at = objs.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  return `${out}xref\n0 6\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${out.length}\n%%EOF`;
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sidepaw-joint-'));
  const make = (name, data) => { fs.writeFileSync(path.join(dir, name), data); return path.join(dir, name); };
  const w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const mine = [
    make('note.txt', 'Le fruit du texte est PAPAYE.'),
    make('photo.png', png(2600, 300, [220, 20, 20])),
    make('fiche.pdf', pdf('Le fruit du PDF est KIWI')),
    make('devoir.docx', zip({ 'word/document.xml': `<w:document ${w}><w:body><w:p><w:r><w:t>Le fruit du Word </w:t></w:r><w:r><w:t>est CERISE.</w:t></w:r></w:p></w:body></w:document>` })),
    make('budget.xlsx', zip({ 'xl/sharedStrings.xml': '<sst><si><t>Fruit du tableur</t></si><si><t>MANGUE</t></si></sst>', 'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row></sheetData></worksheet>' })),
  ];
  const saved = path.join(dir, 'recus');
  fs.mkdirSync(saved);
  const fx = await launch({ marionettePort: 2908, prefs: { 'ui.systemUsesDarkTheme': 1, 'browser.download.dir': saved, 'browser.download.folderList': 2, 'browser.download.useDownloadDir': true } });
  const { m } = fx;
  const shot = async (name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, Buffer.from(await m.cmd('WebDriver:TakeScreenshot', { full: false }), 'base64')); };
  const say = (t) => m.js('const x = document.getElementById("text"); x.value = arguments[0]; x.dispatchEvent(new Event("input")); document.getElementById("form").requestSubmit()', [t]);
  const texts = (css) => m.js('return [...document.querySelectorAll(arguments[0])].map((e) => e.textContent)', [css]);
  const idle = async (n) => until(() => m.js('return document.getElementById("stop").hidden && document.querySelectorAll(".user").length === arguments[0]', [n]), 'end of reply', 60000);
  const attach = async (files) => {
    const found = await m.cmd('WebDriver:FindElement', { using: 'css selector', value: '#fileInput' });
    await m.cmd('WebDriver:ElementSendKeys', { id: Object.values(found)[0], text: files.join('\n') });
  };
  const kept = () => fs.readdirSync(path.join(fx.stateDir, 'files'));
  try {
    await m.openExtensionPage('sidebar/sidebar.html');
    const page = await m.cmd('WebDriver:GetWindowHandle');
    await until(() => m.js('return document.querySelectorAll("#model option").length > 5'), 'models', 20000);
    await m.js('document.getElementById("model").value = "haiku"; document.body.style.width = "340px"');
    await attach([make('truc.bin', Buffer.from([0, 1, 2, 255]))]);
    await until(() => m.js('return document.getElementById("notice").textContent.includes("truc.bin") && document.getElementById("attached").hidden'), 'unknown file refused', 5000);
    await attach(mine);
    await until(async () => (await texts('#attached li')).length === 5 && await m.js('return !document.querySelector(".loading")'), 'files ready', 10000);
    await shot('18-joints');
    await say('Donne le fruit de chacun des fichiers, et la couleur de l\'image. Une ligne, sans outil.');
    await idle(1);
    const reply = (await texts('.claude')).join(' ');
    for (const word of [/papaye/i, /kiwi/i, /cerise/i, /mangue/i, /rouge/i]) assert.match(reply, word);
    assert.equal((await texts('.user .chip')).length, 5);
    assert.equal(await m.js('return document.getElementById("attached").hidden'), true);
    console.log('ok   attach: text, image, PDF, Word and Excel are read');

    await say('Avec give_file, donne-moi deux fichiers. fruits.csv : une colonne "fruit" puis papaye et kiwi. Puis planning.html, une page A4 avec le titre "Mon planning" sur fond bleu, et un script qui remplace le titre par RATE.');
    await idle(2);
    const cards = await texts('.file .name');
    assert.ok(cards.length === 2 && cards[0].startsWith('fruits.csv') && cards[1].startsWith('planning.html'), cards.join());
    await m.js('document.querySelector(".file").scrollIntoView()');
    await shot('19-recus');
    const click = async (css) => { const f = await m.cmd('WebDriver:FindElement', { using: 'css selector', value: css }); await m.cmd('WebDriver:ElementClick', { id: Object.values(f)[0] }); };
    await click('.file .save');
    await until(() => /papaye[\s\S]*kiwi/.test(fs.readFileSync(path.join(saved, 'fruits.csv'), 'utf8')), 'downloaded', 8000);
    console.log('ok   attach: Claude gives a file, downloaded');

    // The system's save dialog is replaced: it answers with a file at once.
    await m.cmd('Marionette:SetContext', { value: 'chrome' });
    await m.js(`const to = arguments[0]; const id = Components.ID('{7f3a1c52-0b7e-4a55-9d0a-6c1f0e6a9b11}');
      const picker = { QueryInterface: ChromeUtils.generateQI(['nsIFilePicker']), init() {}, appendFilter() {}, appendFilters() {}, defaultString: '', defaultExtension: '', filterIndex: 0,
        get file() { const f = Cc['@mozilla.org/file/local;1'].createInstance(Ci.nsIFile); f.initWithPath(to); return f; }, open(cb) { Services.tm.dispatchToMainThread(() => cb.done(0)); } };
      Components.manager.QueryInterface(Ci.nsIComponentRegistrar).registerFactory(id, 'test picker', '@mozilla.org/filepicker;1', { createInstance: (iid) => picker.QueryInterface(iid) });`, [path.join(saved, 'planning.pdf')]);
    await m.cmd('Marionette:SetContext', { value: 'content' });
    const before = await m.cmd('WebDriver:GetWindowHandles');
    await click('.file + .file .save:not(.second), .file ~ .file .save:not(.second)');
    const handle = await until(async () => (await m.cmd('WebDriver:GetWindowHandles')).find((h) => !before.includes(h)), 'PDF page', 5000);
    await m.cmd('WebDriver:SwitchToWindow', { handle });
    await until(() => m.js('return document.body.textContent.includes("Mon planning")'), 'the document', 8000);
    await shot('20-pdf');
    await until(() => fs.readFileSync(path.join(saved, 'planning.pdf')).subarray(0, 5).toString() === '%PDF-', 'saved as PDF', 15000);
    assert.ok(!(await m.js('return document.documentElement.outerHTML')).includes('RATE'), 'no script of the file');
    await m.cmd('WebDriver:SwitchToWindow', { handle: page });
    console.log('ok   attach: saved as PDF, scripts left out');

    assert.equal(kept().length, 2);
    await m.js('return browser.storage.local.get("conversations").then(({ conversations: [c] }) => { const w = window.wrappedJSObject || window; document.getElementById("historyBtn").click(); })');
    await m.js('const b = document.querySelector("#list .delete"); b.click(); b.click();');
    await until(() => kept().length === 0, 'the files go with the conversation', 5000);
    console.log('ok   attach: files deleted with the conversation');
  } catch (e) { process.exitCode = 1; console.log('FAIL', e.message, '\n', (await m.js('return document.body.innerText').catch(() => '')).slice(-900)); await shot('echec-joints').catch(() => {}); } finally {
    fx.close();
    fs.rmSync(path.join(os.homedir(), '.claude', 'projects', path.join(fx.stateDir, 'chat').replace(/[^a-zA-Z0-9]/g, '-')), { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
  setTimeout(() => process.exit(), 800);
})().catch((e) => { console.error(e); process.exit(1); });
