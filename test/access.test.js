'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const A = require('../host/access.js');
const { listSessions, readSession, deleteSession } = require('../host/sessions.js');

const tmp = (t) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cfb-access-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const withConfig = (t, dir) => {
  const old = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = dir;
  t.after(() => { if (old === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = old; });
};

test('wide and sensitive folders are refused, also through a link', (t) => {
  const d = tmp(t);
  assert.equal(A.checkFolder(d), d);
  fs.symlinkSync(os.homedir(), path.join(d, 'link'));
  for (const f of ['/', '/etc', os.homedir(), path.dirname(os.homedir()), path.join(d, 'link'), path.join(d, 'missing'), 'relative']) assert.throws(() => A.checkFolder(f), f);
  if (fs.existsSync(path.join(os.homedir(), '.claude'))) assert.throws(() => A.checkFolder(path.join(os.homedir(), '.claude')));
});

test('"all changes" covers plain files of the folder only', (t) => {
  const d = tmp(t);
  fs.mkdirSync(path.join(d, 'sub'));
  fs.symlinkSync(os.homedir(), path.join(d, 'out'));
  assert.ok(A.isPlainEdit('Write', { file_path: path.join(d, 'sub', 'a.txt') }, d));
  for (const f of ['../x', '.git/hooks/pre-commit', 'out/x', '/etc/passwd', '.env', 'missing/a']) assert.ok(!A.isPlainEdit('Write', { file_path: path.resolve(d, f) }, d), f);
  assert.ok(!A.isPlainEdit('Bash', { command: 'ls' }, d));
});

test('the whole action is shown, with invisible characters visible', () => {
  assert.equal(A.describeTool('Bash', { command: 'ls\u202e #\nrm -rf x', description: 'Lists files' }), 'ls\\u202e #\nrm -rf x');
  assert.equal(A.describeTool('Edit', { file_path: 'a', old_string: 'x', new_string: 'y\nz' }), 'a\n\n- x\n+ y\n+ z');
});

test('user hooks, ask and deny rules apply, allow rules do not', (t) => {
  const d = tmp(t);
  withConfig(t, d);
  assert.ok(A.accessSettings().permissions.ask.includes('Bash'));
  fs.writeFileSync(path.join(d, 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash'], deny: ['Bash(rm *)'], defaultMode: 'auto' }, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [] }], Stop: [] } }));
  const s = A.accessSettings();
  assert.deepEqual(s.permissions.deny, ['Bash(rm *)']);
  assert.ok(!s.permissions.allow && !s.permissions.defaultMode && s.hooks.PreToolUse && !s.hooks.Stop);
  fs.writeFileSync(path.join(d, 'settings.json'), '{broken');
  assert.throws(() => A.accessSettings());
});

test('Claude Code conversations are listed and read', (t) => {
  const d = tmp(t);
  withConfig(t, d);
  const id = '11111111-2222-4333-8444-555555555555';
  const dir = path.join(d, 'projects', '-p');
  fs.mkdirSync(dir, { recursive: true });
  const lines = [
    { type: 'user', cwd: '/p', isMeta: true, message: { content: 'hidden' } },
    { type: 'user', cwd: '/p', message: { content: [{ type: 'text', text: '<system-reminder>x</system-reminder>Bonjour' }] } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Salut' }, { type: 'tool_use', id: 't', name: 'Bash', input: { command: 'ls' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'a' }] } },
    { type: 'ai-title', aiTitle: 'Mon titre' },
  ];
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n') + '\n{"cut');
  const [s] = listSessions('/state/chat');
  assert.deepEqual([s.id, s.title, s.cwd, s.usable], [id, 'Mon titre', '/p', false]);
  assert.deepEqual(readSession(id, () => 'd').map((i) => [i.role, i.text || i.name]), [['user', 'Bonjour'], ['claude', 'Salut'], ['tool', 'Bash']]);
  assert.throws(() => readSession('../../etc/passwd', () => ''));
  deleteSession('../-p');
  assert.ok(fs.existsSync(dir));
});
