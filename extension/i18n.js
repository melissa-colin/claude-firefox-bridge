'use strict';

// Fills the pages of the extension with the texts of _locales, in Firefox's language.

const t = (key, ...args) => browser.i18n.getMessage(key, args);

document.documentElement.lang = browser.i18n.getUILanguage();
for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
for (const attr of ['title', 'placeholder', 'aria-label']) {
  for (const el of document.querySelectorAll(`[data-i18n-${attr}]`)) el.setAttribute(attr, t(el.getAttribute(`data-i18n-${attr}`)));
}
