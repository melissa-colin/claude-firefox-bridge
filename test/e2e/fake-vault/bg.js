'use strict';
// Stands in for Bitwarden: same shortcut, same kind of filling. "/verrouille" acts as a locked vault.
browser.commands.onCommand.addListener(async () => {
  const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab.url.includes('/verrouille')) return;
  browser.tabs.executeScript(tab.id, { code: `
    for (const [q, v] of [['[autocomplete=username]', 'melissa'], ['[type=password]', 'Tr3s-Secret!']]) {
      const el = document.querySelector(q);
      if (el) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
    }` });
});
