'use strict';

// Shows an HTML file given by Claude, and saves it as a PDF where the user chooses.
// The file is parsed as data: its scripts never run, and the page's policy blocks the rest.

const UNWANTED = 'script, meta, base, link, iframe, frame, object, embed, form, portal';

(async () => {
  const [id, name] = location.hash.slice(1).split('/').map(decodeURIComponent);
  const { data } = await browser.runtime.sendMessage({ cmd: 'readFile', id });
  const text = new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
  const file = new DOMParser().parseFromString(text, 'text/html');
  for (const el of file.querySelectorAll(UNWANTED)) el.remove();
  for (const el of file.querySelectorAll('*')) {
    for (const a of [...el.attributes]) if (/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value)) el.removeAttribute(a.name);
  }
  document.title = name.replace(/\.html?$/i, '');
  document.head.append(...[...file.querySelectorAll('head style')].map((s) => document.adoptNode(s)));
  for (const a of file.body.attributes) document.body.setAttribute(a.name, a.value);
  document.documentElement.lang = file.documentElement.lang;
  document.body.append(...[...file.body.childNodes].map((n) => document.adoptNode(n)));
  await document.fonts.ready;
  const footer = { footerLeft: '', footerCenter: '', footerRight: '', headerLeft: '', headerCenter: '', headerRight: '' };
  const status = await browser.tabs.saveAsPDF({ ...footer, showBackgroundColors: true, toFileName: `${document.title}.pdf` });
  document.documentElement.dataset.saved = status;
})().catch((e) => { document.body.textContent = e.message; });
