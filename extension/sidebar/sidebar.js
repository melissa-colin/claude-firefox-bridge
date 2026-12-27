'use strict';

const $ = (id) => document.getElementById(id);
const TOOL_NAMES = {
  tabs_list: 'Regarde les onglets', tab_open: 'Ouvre un onglet', tab_close: 'Ferme un onglet', navigate: 'Change de page',
  read_page: 'Lit la page', click: 'Clique', type: 'Écrit', press_key: 'Appuie sur une touche', select_option: 'Choisit une option',
  scroll: 'Fait défiler', wait_for: 'Attend', set_file: 'Joint un fichier', screenshot: 'Fait une capture',
  read_console: 'Lit la console', login_fill: 'Se connecte avec Bitwarden', read_network: 'Lit les requêtes réseau',
};

let port;
let windowId;
let blocked = [];
let view = { items: [], busy: false };
const rendered = []; // JSON of each item shown, to redraw only what changed

function connect() {
  port = browser.runtime.connect({ name: 'sidebar' });
  port.onMessage.addListener((s) => { view = s; render(); });
  port.onDisconnect.addListener(() => setTimeout(connect, 1000));
}

function draw(item) {
  const el = document.createElement('div');
  if (item.role === 'claude') {
    el.className = 'claude';
    renderMarkdown(el, item.text);
  } else if (item.role === 'tool') {
    el.className = `tool ${item.state}`;
    el.textContent = `${{ running: '…', done: '✓', error: '✗' }[item.state]} ${TOOL_NAMES[item.name] || item.name}`;
    el.title = item.input;
  } else {
    el.className = item.role === 'error' ? 'error-box' : item.role;
    el.textContent = item.text;
  }
  return el;
}

function render() {
  const log = $('log');
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  if (rendered.length > view.items.length || !rendered.length) {
    log.replaceChildren();
    rendered.length = 0;
  }
  view.items.forEach((item, i) => {
    const json = JSON.stringify(item);
    if (rendered[i] === json) return;
    const el = draw(item);
    if (log.children[i]) log.children[i].replaceWith(el);
    else log.append(el);
    rendered[i] = json;
  });
  if (!view.items.length) {
    const p = document.createElement('div');
    p.className = 'empty';
    p.textContent = view.status === 'connected'
      ? 'Claude peut lire l\'onglet actif et agir dessus. Il te demande avant d\'agir sur un nouveau site.'
      : `Pas de connexion au programme local.${view.error ? ` ${view.error}` : ''}`;
    log.replaceChildren(p);
  }
  if (atBottom) log.scrollTop = log.scrollHeight;

  $('dot').className = `dot ${view.status}`;
  $('dot').title = view.status === 'connected' ? 'Connecté' : view.error || 'Non connecté';
  $('send').hidden = view.busy;
  $('stop').hidden = !view.busy;
  $('busy').hidden = !view.busy || !!view.approval;
  $('approval').hidden = !view.approval;
  if (view.approval) {
    $('site').textContent = view.approval.site;
    $('always').hidden = $('loginNote').hidden = true;
    if (view.approval.login) $('loginNote').hidden = false;
    else $('always').hidden = false;
    $('action').textContent = view.approval.action;
  }
}

async function showTab() {
  const { blocked: stored } = await browser.storage.local.get('blocked');
  blocked = stored || Policy.DEFAULT_BLOCKED;
  const [tab] = await browser.tabs.query({ active: true, windowId });
  const web = tab && /^https?:/.test(tab.url || '');
  const usable = web && !Policy.isBlocked(tab.url, blocked);
  $('withTab').disabled = !usable;
  $('tabName').textContent = usable ? `Partager ${Policy.hostOf(tab.url)}` : web ? 'Site bloqué pour Claude' : 'Page non accessible';
}

function submit() {
  const text = $('text').value.trim();
  if (!text || view.busy) return;
  port.postMessage({ op: 'send', text, model: $('model').value, windowId, withTab: $('withTab').checked && !$('withTab').disabled });
  $('text').value = '';
  $('log').scrollTop = $('log').scrollHeight;
}

$('form').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
$('text').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
});
$('stop').addEventListener('click', () => port.postMessage({ op: 'stop' }));
$('reset').addEventListener('click', () => port.postMessage({ op: 'reset' }));
for (const b of document.querySelectorAll('[data-answer]')) {
  b.addEventListener('click', () => {
    if (view.approval) port.postMessage({ op: 'approve', answer: b.dataset.answer, site: view.approval.site });
  });
}
$('model').addEventListener('change', () => browser.storage.local.set({ model: $('model').value }));

(async () => {
  windowId = (await browser.windows.getCurrent()).id;
  $('model').value = (await browser.storage.local.get('model')).model || '';
  connect();
  showTab();
  browser.tabs.onActivated.addListener(showTab);
  browser.tabs.onUpdated.addListener(showTab, { properties: ['status', 'url'] });
  browser.storage.onChanged.addListener(showTab);
})();
