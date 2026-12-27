'use strict';

// Reads the conversations that Claude Code keeps on this computer (terminal, VS Code). Never changes them.

const fs = require('fs');
const path = require('path');
const { configDir, checkFolder } = require('./access');

const SESSION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MAX_LIST = 200;
const MAX_ITEMS = 300;
const MAX_CHARS = 500000; // a native message holds 1 MB

const projects = () => path.join(configDir(), 'projects');

function folders() {
  try {
    return fs.readdirSync(projects(), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(projects(), d.name));
  } catch { return []; }
}

function parse(text) {
  const out = [];
  for (const line of text.split('\n')) {
    try { out.push(JSON.parse(line)); } catch { /* cut or empty line */ }
  }
  return out;
}

// The start and the end of a file, which may be very large.
function edges(file, size) {
  const N = 128 * 1024;
  const fd = fs.openSync(file, 'r');
  try {
    const read = (from, length) => { const b = Buffer.alloc(length); return b.subarray(0, fs.readSync(fd, b, 0, length, from)).toString('utf8'); };
    return size <= 2 * N ? parse(read(0, size)) : [...parse(read(0, N)), ...parse(read(size - N, N))];
  } finally { fs.closeSync(fd); }
}

// What the user typed, without the blocks that Claude Code adds.
function userText(m) {
  if (m.type !== 'user' || m.isMeta || m.isSidechain || !m.message) return '';
  const c = m.message.content;
  const parts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((b) => b.type === 'text').map((b) => b.text) : [];
  return parts.map((t) => String(t).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim())
    .filter((t) => t && !/^<[a-z-]+>|^\[Request interrupted/.test(t)).join('\n\n');
}

function usable(folder) {
  try { checkFolder(folder); return true; } catch { return false; }
}

function listSessions(ownDir) {
  const own = path.join(projects(), ownDir.replace(/[^a-zA-Z0-9]/g, '-'));
  const files = [];
  for (const dir of folders()) {
    if (dir === own) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.jsonl') || !SESSION.test(f.slice(0, -6))) continue;
      const file = path.join(dir, f);
      try { const st = fs.statSync(file); files.push({ file, id: f.slice(0, -6), updated: st.mtimeMs, size: st.size }); } catch { /* gone */ }
    }
  }
  files.sort((a, b) => b.updated - a.updated);
  const list = [];
  for (const { file, id, updated, size } of files.slice(0, MAX_LIST)) {
    let messages;
    try { messages = edges(file, size); } catch { continue; }
    const named = messages.filter((m) => m.type === 'custom-title').pop() || messages.filter((m) => m.type === 'ai-title').pop();
    const title = (named && (named.customTitle || named.aiTitle)) || messages.map(userText).find(Boolean);
    const cwd = (messages.find((m) => m.cwd) || {}).cwd;
    if (title && cwd) list.push({ id, title: String(title).replace(/\s+/g, ' ').slice(0, 100), cwd, updated, usable: usable(cwd) });
  }
  return list;
}

function findSession(id) {
  if (!SESSION.test(id)) return [];
  return folders().map((d) => path.join(d, `${id}.jsonl`)).filter((f) => fs.existsSync(f));
}

function readSession(id, toolDetail) {
  const [file] = findSession(id);
  if (!file) throw Object.assign(new Error('Conversation not found.'), { chatCode: 'err_sessionLost' });
  const items = [];
  for (const m of parse(fs.readFileSync(file, 'utf8'))) {
    const typed = userText(m);
    if (typed) items.push({ role: 'user', text: typed.slice(0, 20000) });
    else if (m.type === 'assistant' && !m.isSidechain && m.message && Array.isArray(m.message.content)) {
      for (const b of m.message.content) {
        if (b.type === 'text' && b.text.trim()) items.push({ role: 'claude', text: b.text.slice(0, 20000) });
        else if (b.type === 'tool_use') items.push({ role: 'tool', id: b.id, name: b.name, detail: toolDetail(b.name, b.input), input: '', state: 'done' });
      }
    }
  }
  let chars = 0;
  const kept = [];
  for (const item of items.reverse()) {
    chars += JSON.stringify(item).length;
    if (kept.length >= MAX_ITEMS || chars > MAX_CHARS) { kept.push({ role: 'note', text: '', code: 'olderHidden' }); break; }
    kept.push(item);
  }
  return kept.reverse();
}

// Only for sessions that Sidepaw created: the extension gives their ids.
function deleteSession(id) {
  for (const file of findSession(id)) {
    fs.rmSync(file, { force: true });
    fs.rmSync(file.slice(0, -6), { recursive: true, force: true });
  }
}

module.exports = { SESSION, listSessions, readSession, deleteSession, findSession };
