'use strict';

const $ = (id) => document.getElementById(id);

let blocked = [];

const send = (cmd, extra) => browser.runtime.sendMessage({ cmd, ...extra });

async function render() {
  const s = await send('getState');
  $('dot').className = `dot ${s.status}`;
  $('status').textContent = t(`st_${s.status.replace('-', '_')}`);

  let detail = s.error || '';
  if (s.status === 'not-installed') detail = t('installHint');
  else if (s.status === 'connected') detail = t('tabCount', String(s.tabCount));
  $('detail').textContent = detail;
  $('detail').hidden = !detail;
  $('reconnect').hidden = !(s.settings.enabled && (s.status === 'error' || s.status === 'not-installed'));

  $('enabled').checked = s.settings.enabled;
  $('allTabs').checked = s.settings.allTabs;
  $('realInput').checked = s.settings.realInput;
  $('bitwarden').checked = s.settings.bitwarden;
  blocked = s.settings.blocked;
  if (document.activeElement !== $('blocked')) $('blocked').value = blocked.join('\n');

  const tab = s.currentTab;
  const usable = tab && /^(https?|file):/.test(tab.url || '');
  const host = usable ? Policy.hostOf(tab.url) : '';
  $('share').hidden = !usable || tab.blocked;
  $('block').hidden = !host || tab.blocked;
  if (!usable) $('tabInfo').textContent = t('tabProtected');
  else if (tab.blocked) $('tabInfo').textContent = t('tabBlocked', host);
  else {
    $('tabInfo').textContent = t(tab.shared ? 'tabShared' : 'tabNotShared');
    $('share').textContent = t(tab.shared ? 'unshare' : 'share');
    $('share').onclick = async () => { await send('shareTab', { tabId: tab.id, value: !tab.shared }); render(); };
    $('block').textContent = t('block');
    $('block').onclick = async () => {
      await send('shareTab', { tabId: tab.id, value: false });
      await send('setBlocked', { value: [...blocked, host.replace(/^www\./, '')].join('\n') });
      render();
    };
  }
}

for (const [id, cmd] of [['enabled', 'setEnabled'], ['allTabs', 'setAllTabs'], ['realInput', 'setRealInput'], ['bitwarden', 'setBitwarden']]) {
  $(id).addEventListener('change', async (e) => { await send(cmd, { value: e.target.checked }); render(); });
}
$('saveBlocked').addEventListener('click', async () => { await send('setBlocked', { value: $('blocked').value }); $('saveBlocked').focus(); render(); });
$('reconnect').addEventListener('click', () => send('reconnect'));
$('openCourses').addEventListener('click', async () => { await send('openCourses'); window.close(); });
// Must run directly in the click: Firefox only opens a sidebar on a user action.
$('openChat').addEventListener('click', () => { browser.sidebarAction.open(); window.close(); });
browser.runtime.onMessage.addListener((msg) => { if (msg && msg.cmd === 'stateChanged') render(); });

render();
