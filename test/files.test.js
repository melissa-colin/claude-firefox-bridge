'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const F = require('../host/files.js');

test('attached files come before the text, and unknown kinds are refused', () => {
  const c = F.toContent([{ name: 'a.png', kind: 'image', mime: 'image/png', data: 'AA' }, { name: 'b.pdf', kind: 'pdf', data: 'BB' }, { name: 'c.txt', kind: 'text', data: 'hey' }], 'Hi');
  assert.deepEqual(c.map((b) => b.type), ['text', 'image', 'text', 'document', 'text', 'text']);
  assert.equal(c[5].text, 'Hi');
  assert.deepEqual(F.toContent(undefined, 'Hi'), [{ type: 'text', text: 'Hi' }]);
  assert.equal(F.toContent([{ name: 'c.txt', kind: 'text', data: 'hey' }], '').length, 1);
  assert.throws(() => F.toContent([{ name: 'x', kind: 'image', mime: 'image/svg+xml', data: '' }], ''));
  assert.throws(() => F.toContent(Array(11).fill({ name: 'x', kind: 'text', data: 'x' }), ''));
});

test('a given file is kept, read, forgotten, and only taken from the open folder', async (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfb-files-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const folder = path.join(stateDir, 'project');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'in.bin'), Buffer.from([0, 255]));
  fs.writeFileSync(path.join(stateDir, 'out.txt'), 'secret');
  fs.symlinkSync(path.join(stateDir, 'out.txt'), path.join(folder, 'link.txt'));
  const place = { stateDir, folder };
  const a = F.give({ name: '../../.été/liste.csv', content: 'é' }, place);
  assert.equal(a.name, 'liste.csv');
  assert.equal(a.size, 2);
  assert.equal(Buffer.from((await F.read(a, stateDir)).data, 'base64').toString(), 'é');
  const b = F.give({ path: 'in.bin' }, place);
  assert.equal((await F.read(b, stateDir)).data, 'AP8=');
  for (const p of ['../out.txt', path.join(stateDir, 'out.txt'), 'link.txt', '.', 'missing']) assert.throws(() => F.give({ path: p }, place), p);
  assert.throws(() => F.give({ path: path.join(folder, 'in.bin') }, { stateDir, folder: null }));
  await assert.rejects(F.read({ id: '../out.txt' }, stateDir));
  F.forget([a.id, '../project/in.bin'], stateDir);
  await assert.rejects(F.read(a, stateDir));
  assert.ok(fs.existsSync(path.join(folder, 'in.bin')));
});
