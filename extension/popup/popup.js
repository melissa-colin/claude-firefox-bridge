'use strict';

const $ = (id) => document.getElementById(id);

const STATUS_TEXT = {
  connected: 'Connecté', connecting: 'Connexion…', 'not-installed': 'Programme local non installé',
  error: 'Non connecté', off: 'Désactivé',
};
let blocked = [];

const send = (cmd, extra) => browser.runtime.sendMessage({ cmd, ...extra });

async function render() {
  const s = await send('getState');
  $('dot').className = `dot ${s.status}`;
  $('status').textContent = STATUS_TEXT[s.status] || s.status;

  let detail = s.error || '';
  if (s.status === 'not-installed') detail = 'Lance « node host/install.js » dans le dossier du projet.';
  else if (s.status === 'connected') detail = `Claude a accès à ${s.tabCount} onglet${s.tabCount > 1 ? 's' : ''}.`;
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
  if (!usable) $('tabInfo').textContent = 'Firefox protège cette page : Claude ne peut pas l\'utiliser.';
  else if (tab.blocked) $('tabInfo').textContent = `${host} est bloqué pour Claude.`;
  else {
    $('tabInfo').textContent = tab.shared ? 'Claude a accès à cet onglet.' : 'Claude n\'a pas accès à cet onglet.';
    $('share').textContent = tab.shared ? 'Ne plus partager' : 'Partager cet onglet';
    $('share').onclick = async () => { await send('shareTab', { tabId: tab.id, value: !tab.shared }); render(); };
    $('block').textContent = 'Bloquer ce site';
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
// Must run directly in the click: Firefox only opens a sidebar on a user action.
$('openChat').addEventListener('click', () => { browser.sidebarAction.open(); window.close(); });
browser.runtime.onMessage.addListener((msg) => { if (msg && msg.cmd === 'stateChanged') render(); });

render();
