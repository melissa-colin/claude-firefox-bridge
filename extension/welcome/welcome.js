'use strict';

const $ = (id) => document.getElementById(id);
const send = (cmd) => browser.runtime.sendMessage({ cmd });

async function render() {
  const { status, error } = await send('getState');
  $('ready').hidden = status !== 'connected';
  $('waiting').hidden = status === 'connected';
  $('error').textContent = status === 'connected' || status === 'not-installed' ? '' : error || '';
}

$('copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('commands').textContent);
  $('copy').textContent = t('wCopied');
  setTimeout(() => { $('copy').textContent = t('wCopy'); }, 2000);
});
$('check').addEventListener('click', async () => { await send('reconnect'); setTimeout(render, 1200); });
// Must run directly in the click: Firefox only opens a sidebar on a user action.
$('openChat').addEventListener('click', () => browser.sidebarAction.open());
$('openCourses').addEventListener('click', () => send('openCourses'));
browser.runtime.onMessage.addListener((msg) => { if (msg && msg.cmd === 'stateChanged') render(); });

render();
