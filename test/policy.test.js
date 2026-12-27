'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const P = require('../extension/policy.js');
const { toEvents, toModels, claudeArgs } = require('../host/chat.js');
const { pressRealKey } = require('../host/keys.js');

test('blocked sites match the domain and its subdomains only', () => {
  const list = P.DEFAULT_BLOCKED;
  for (const u of ['https://www.credit-agricole.fr/x', 'https://mabanque.bnpparibas/', 'https://PAYPAL.com./a', 'https://js.stripe.com/v3']) assert.ok(P.isBlocked(u, list), u);
  for (const u of ['https://notpaypal.com/', 'https://paypal.com.evil.org/', 'https://example.com/?u=paypal.com', 'about:blank', '']) assert.ok(!P.isBlocked(u, list), u);
  assert.deepEqual(P.parseList('https://www.a.com/x\n*.b.org, c.fr:8080\n\n'), ['www.a.com', 'b.org', 'c.fr']);
});

test('IBANs and card numbers are hidden, other numbers are kept', () => {
  assert.equal(P.redactText('IBAN FR76 3000 6000 0112 3456 7890 189 fin'), 'IBAN [IBAN hidden] fin');
  assert.equal(P.redactText('DE89370400440532013000'), '[IBAN hidden]');
  assert.equal(P.redactText('IBAN DE89 3704 0044 0532 0130 00 BANK'), 'IBAN [IBAN hidden] BANK');
  assert.equal(P.redactText('4111 1111 1111 1111, 378282246310005'), '[card hidden], [card hidden]');
  for (const s of ['4111 1111 1111 1112', '1234567890123456', 'tel 06 12 34 56 78', '2026-12-27 10:00', 'AB12 CDEF GHIJ KLMN']) assert.equal(P.redactText(s), s);
  assert.deepEqual(P.redactDeep({ a: ['4111111111111111', 3, null] }), { a: ['[card hidden]', 3, null] });
});

test('secrets in URLs and logs are hidden', () => {
  const u = P.redactUrl('https://me:pw@x.com/a?access_token=abc&q=chat&code=9#id_token=zz');
  for (const s of ['pw', 'abc', 'zz', 'code=9']) assert.ok(!u.includes(s), u);
  assert.match(u, /q=chat/);
  assert.equal(P.hidePasswords('https://a:b@x.com/?user=me&password=z%21#/route=1'), 'https://x.com/?user=me&password=HIDDEN#/route=1');
  assert.equal(P.redactLog('Authorization: Bearer abcdefgh12345'), 'Authorization: Bearer [hidden]');
  assert.ok(!P.redactLog('see https://x.com/?token=abc now').includes('abc'));
});

test('the chat has no built-in tools, and its events are parsed', () => {
  const args = claudeArgs({ bridge: '/b.js', stateDir: '/s', model: '--dangerous' });
  assert.equal(args[args.indexOf('--tools') + 1], '');
  assert.equal(args[args.indexOf('--setting-sources') + 1], '');
  assert.ok(args.includes('--strict-mcp-config') && !args.includes('--model') && !args.includes('--dangerous'));
  const next = claudeArgs({ bridge: '/b.js', stateDir: '/s', model: 'claude-opus-4-8', session: 'x', from: 'x' });
  assert.ok(!next.includes('--permission-prompt-tool'));
  const copy = claudeArgs({ bridge: '/b.js', stateDir: '/s', session: 'new', from: 'old' });
  assert.ok(copy.includes('--fork-session') && copy[copy.indexOf('--resume') + 1] === 'old' && copy[copy.indexOf('--session-id') + 1] === 'new');
  assert.equal(next[next.indexOf('--model') + 1], 'claude-opus-4-8');
  assert.equal(next[next.indexOf('--resume') + 1], 'x');
  assert.deepEqual(toModels([{ value: 'default' }, { value: 'claude-opus-4-8', displayName: 'Opus 4.8', overflow: true }]), [{ value: 'claude-opus-4-8', name: 'Opus 4.8', description: '', old: true }]);
  assert.equal(toEvents({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['No conversation found with session ID: x'] })[0].code, 'err_sessionLost');
  assert.deepEqual(toEvents({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'a' } } }), [{ kind: 'text', text: 'a' }]);
  assert.equal(toEvents({ type: 'assistant', message: { content: [{ type: 'tool_use', id: '1', name: 'mcp__firefox__click', input: {} }] } })[0].name, 'click');
  assert.equal(toEvents({ type: 'result', subtype: 'error_during_execution', is_error: true })[0].error, null);
  assert.equal(toEvents({ type: 'result', is_error: true, result: 'limite' })[0].error, 'limite');
});

test('real key presses are limited to a few keys', async () => {
  for (const k of ['a', 'ctrl+w', 'toString', '--help']) await assert.rejects(pressRealKey(k), /not allowed/);
});

test('both languages have the same texts, and every text used exists', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.join(__dirname, '..', 'extension');
  const load = (l) => JSON.parse(fs.readFileSync(path.join(dir, '_locales', l, 'messages.json'), 'utf8'));
  const [en, fr] = [load('en'), load('fr')];
  assert.deepEqual(Object.keys(en), Object.keys(fr));
  for (const k of Object.keys(en)) assert.deepEqual(en[k].placeholders, fr[k].placeholders, k);
  const files = fs.readdirSync(dir, { recursive: true }).filter((f) => /\.(js|html)$/.test(f)).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  const used = [...files.matchAll(/data-i18n(?:-[a-z-]+)?="(\w+)"|\bt\('(\w+)'|code: '(\w+)'/g)].map((m) => m[1] || m[2] || m[3]);
  assert.ok(used.length > 40);
  for (const k of used) assert.ok(en[k], k);
  const { TOOLS, CHAT_TOOLS } = require('../host/bridge.js');
  for (const t of [...TOOLS, ...CHAT_TOOLS]) assert.ok(en[`tool_${t.name}`], t.name);
});
