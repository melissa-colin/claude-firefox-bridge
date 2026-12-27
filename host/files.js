'use strict';

// Files in the sidebar chat: those the user attaches, and those Claude gives back.

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { SESSION: ID } = require('./sessions');

const MAX_FILES = 10;
const MAX_ATTACHED_CHARS = 40 * 1024 * 1024;
const MAX_GIVEN_BYTES = 25 * 1024 * 1024;
const IMAGES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

const store = (stateDir) => path.join(stateDir, 'files');

// A plain file name: no folder, no control character, not hidden.
function cleanName(name) {
  return String(name || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').replace(/^[.\s]+/, '').slice(0, 120) || 'file.txt';
}

// The message for Claude: the attached files, then the text.
function toContent(files, text) {
  const list = Array.isArray(files) ? files : [];
  if (list.length > MAX_FILES) throw new Error(`At most ${MAX_FILES} files.`);
  if (list.reduce((n, f) => n + String(f.data).length, 0) > MAX_ATTACHED_CHARS) throw new Error('The attached files are too large.');
  const content = [];
  for (const { name, kind, mime, data } of list) {
    const label = `[Attached file: ${cleanName(name)}]`;
    if (kind === 'image' && IMAGES.includes(mime)) content.push({ type: 'text', text: label }, { type: 'image', source: { type: 'base64', media_type: mime, data } });
    else if (kind === 'pdf') content.push({ type: 'text', text: label }, { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } });
    else if (kind === 'text') content.push({ type: 'text', text: `${label}\n${data}\n[End of ${cleanName(name)}]` });
    else throw new Error(`This file cannot be attached: ${cleanName(name)}`);
  }
  if (String(text).trim() || !content.length) content.push({ type: 'text', text: String(text) });
  return content;
}

// Keeps a copy of what Claude gives, until the conversation is deleted.
// folder: the only place Claude may take a file from, or null.
function give({ name, content, path: from }, { stateDir, folder }) {
  let data;
  if (from !== undefined) {
    if (!folder) throw new Error('No folder is open: use name and content.');
    const root = fs.realpathSync(folder);
    let real;
    try { real = fs.realpathSync(path.resolve(root, String(from))); } catch { throw new Error(`File not found: ${from}`); }
    const rel = path.relative(root, real);
    if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error('Only files of the open folder can be given.');
    const st = fs.statSync(real);
    if (!st.isFile()) throw new Error(`${from} is not a file.`);
    if (st.size > MAX_GIVEN_BYTES) throw new Error(`The file is too large. The limit is ${MAX_GIVEN_BYTES / 1024 / 1024} MB.`);
    data = fs.readFileSync(real);
    name = name || path.basename(real);
  } else {
    if (typeof content !== 'string' || !name) throw new Error('Give name and content, or path.');
    data = Buffer.from(content, 'utf8');
    if (data.length > MAX_GIVEN_BYTES) throw new Error('The file is too large.');
  }
  const id = randomUUID();
  fs.mkdirSync(store(stateDir), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(store(stateDir), id), data, { mode: 0o600 });
  return { id, name: cleanName(name), size: data.length };
}

async function read({ id }, stateDir) {
  if (!ID.test(id)) throw new Error('Bad file id.');
  return { data: (await fs.promises.readFile(path.join(store(stateDir), id))).toString('base64') };
}

function forget(ids, stateDir) {
  for (const id of ids || []) if (ID.test(id)) fs.rmSync(path.join(store(stateDir), id), { force: true });
}

module.exports = { toContent, give, read, forget, cleanName };
