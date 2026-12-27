'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const P = require('../extension/policy.js');
const { toEvents, claudeArgs } = require('../host/chat.js');
const { pressRealKey } = require('../host/keys.js');

test('blocked sites match the domain and its subdomains only', () => {
  const list = P.DEFAULT_BLOCKED;
  for (const u of ['https://www.credit-agricole.fr/x', 'https://mabanque.bnpparibas/', 'https://PAYPAL.com./a', 'https://js.stripe.com/v3']) assert.ok(P.isBlocked(u, list), u);
  for (const u of ['https://notpaypal.com/', 'https://paypal.com.evil.org/', 'https://example.com/?u=paypal.com', 'about:blank', '']) assert.ok(!P.isBlocked(u, list), u);
  assert.deepEqual(P.parseList('https://www.a.com/x\n*.b.org, c.fr:8080\n\n'), ['www.a.com', 'b.org', 'c.fr']);
});

test('IBANs and card numbers are hidden, other numbers are kept', () => {
  assert.equal(P.redactText('IBAN FR76 3000 6000 0112 3456 7890 189 fin'), 'IBAN [IBAN masqué] fin');
  assert.equal(P.redactText('DE89370400440532013000'), '[IBAN masqué]');
  assert.equal(P.redactText('IBAN DE89 3704 0044 0532 0130 00 BANK'), 'IBAN [IBAN masqué] BANK');
  assert.equal(P.redactText('4111 1111 1111 1111, 378282246310005'), '[carte masquée], [carte masquée]');
  for (const s of ['4111 1111 1111 1112', '1234567890123456', 'tel 06 12 34 56 78', '2026-12-27 10:00', 'AB12 CDEF GHIJ KLMN']) assert.equal(P.redactText(s), s);
  assert.deepEqual(P.redactDeep({ a: ['4111111111111111', 3, null] }), { a: ['[carte masquée]', 3, null] });
});

test('secrets in URLs and logs are hidden', () => {
  const u = P.redactUrl('https://me:pw@x.com/a?access_token=abc&q=chat&code=9#id_token=zz');
  for (const s of ['pw', 'abc', 'zz', 'code=9']) assert.ok(!u.includes(s), u);
  assert.match(u, /q=chat/);
  assert.equal(P.hidePasswords('https://a:b@x.com/?user=me&password=z%21#/route=1'), 'https://x.com/?user=me&password=HIDDEN#/route=1');
  assert.equal(P.redactLog('Authorization: Bearer abcdefgh12345'), 'Authorization: Bearer [masqué]');
  assert.ok(!P.redactLog('see https://x.com/?token=abc now').includes('abc'));
});

test('the chat has no built-in tools, and its events are parsed', () => {
  const args = claudeArgs({ bridge: '/b.js', stateDir: '/s', model: 'haiku; rm' });
  assert.equal(args[args.indexOf('--tools') + 1], '');
  assert.equal(args[args.indexOf('--setting-sources') + 1], '');
  assert.ok(args.includes('--strict-mcp-config') && !args.includes('--model'));
  assert.deepEqual(toEvents({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'a' } } }), [{ kind: 'text', text: 'a' }]);
  assert.equal(toEvents({ type: 'assistant', message: { content: [{ type: 'tool_use', id: '1', name: 'mcp__firefox__click', input: {} }] } })[0].name, 'click');
  assert.equal(toEvents({ type: 'result', subtype: 'error_during_execution', is_error: true })[0].error, null);
  assert.equal(toEvents({ type: 'result', is_error: true, result: 'limite' })[0].error, 'limite');
});

test('real key presses are limited to a few keys', async () => {
  for (const k of ['a', 'ctrl+w', 'toString', '--help']) await assert.rejects(pressRealKey(k), /not allowed/);
});
