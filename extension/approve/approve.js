'use strict';

// Asks before a Bitwarden login when no chat sidebar is open. No button has the
// focus, and "yes" starts disabled, so that a key press meant for a page cannot accept.

(async () => {
  const site = await browser.runtime.sendMessage({ cmd: 'getApproval' });
  if (!site) { window.close(); return; }
  document.getElementById('question').textContent = t('approveLogin', site);
  const answer = (value) => browser.runtime.sendMessage({ cmd: 'answerApproval', site, answer: value });
  document.getElementById('yes').addEventListener('click', () => answer('once'));
  document.getElementById('no').addEventListener('click', () => answer('no'));
  setTimeout(() => { document.getElementById('yes').disabled = false; }, 700);
})();
