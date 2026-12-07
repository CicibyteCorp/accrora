// Destek talebi kuralları (DECISIONS K116–K120): türler, durumlar ve geçişler, kural referansı deseni ("bu kural yanlış
// mı?"), bağlam yolu. API, veritabanı ve web aynı tabloyu kullanır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isSupportContextPath, isSupportRef, SUPPORT_STATUSES, SUPPORT_TRANSITIONS, SUPPORT_TYPES, supportNewTicketHref, userReplyStatus,
} from '../src/support.ts';

test('types and statuses are the agreed lists', () => {
  assert.deepEqual([...SUPPORT_TYPES], ['bug', 'warning', 'correction', 'request', 'suggestion', 'question']);
  assert.deepEqual([...SUPPORT_STATUSES], ['new', 'in_review', 'waiting_for_user', 'planned', 'resolved', 'closed']);
});

test('admin transitions: never back to new, never to the same status, closed reopens only to in_review', () => {
  for (const from of SUPPORT_STATUSES) {
    const to = SUPPORT_TRANSITIONS[from];
    assert.ok(!to.includes('new'), from);
    assert.ok(!to.includes(from), from);
    for (const x of to) assert.ok((SUPPORT_STATUSES as readonly string[]).includes(x));
  }
  assert.deepEqual([...SUPPORT_TRANSITIONS.closed], ['in_review']);
  assert.deepEqual([...SUPPORT_TRANSITIONS.resolved].sort(), ['closed', 'in_review']);
  assert.deepEqual([...SUPPORT_TRANSITIONS.new].sort(), ['closed', 'in_review', 'planned', 'resolved', 'waiting_for_user']);
});

test('a user reply: waiting_for_user and resolved go back to in_review, closed refuses, others stay', () => {
  assert.equal(userReplyStatus('waiting_for_user'), 'in_review');
  assert.equal(userReplyStatus('resolved'), 'in_review');
  assert.equal(userReplyStatus('closed'), null);
  for (const s of ['new', 'in_review', 'planned'] as const) assert.equal(userReplyStatus(s), s);
});

test('rule reference pattern', () => {
  for (const ok of ['rule:a', 'rule:tr.vat-18', 'rule:us.sales_tax.2026', `rule:${'a'.repeat(64)}`, 'rule:0']) assert.equal(isSupportRef(ok), true, ok);
  for (const bad of ['', 'rule:', 'rule:-a', 'rule:a-', 'rule:.a', 'rule:A', 'rule:a b', 'rule:a/b', 'rule:a..b', 'Rule:a', 'doc:a', 'rule:a\n',
    `rule:${'a'.repeat(65)}`, 'rule:<x>', 'rule:%2e', ' rule:a', 'rule:a ', 'rule:ä', null, undefined, 1, ['rule:a']]) {
    assert.equal(isSupportRef(bad), false, JSON.stringify(bad));
  }
});

test('guide reference pattern (K141): guide:<id> is accepted like rule:<id>, nothing looser', () => {
  for (const ok of ['guide:getting-started', 'guide:a', `guide:${'a'.repeat(64)}`]) assert.equal(isSupportRef(ok), true, ok);
  for (const bad of ['guide:', 'guide:-a', 'guide:A', 'guide:a/b', 'guide:a..b', 'Guide:a', 'guides:a', `guide:${'a'.repeat(65)}`, 'guide:<x>', 'rule:guide:a']) {
    assert.equal(isSupportRef(bad), false, JSON.stringify(bad));
  }
  assert.equal(supportNewTicketHref('en', { type: 'correction', ref: 'guide:import' }), '/en/support/new?type=correction&ref=guide%3Aimport');
});

test('context path: a same-site app path under /tr or /en only, no query, no scheme, bounded', () => {
  for (const ok of ['/en', '/tr/', '/en/organizations', '/tr/organizations/0f8fad5b-d9cb-469f-a165-70867728950e/reports', '/en/account/security']) {
    assert.equal(isSupportContextPath(ok), true, ok);
  }
  for (const bad of ['', '/', 'en/x', '/de/x', '//evil.test', 'https://evil.test/en', '/en/x?amount=1', '/en/x#y', '/en/../x', '/en/%2e%2e/x',
    '/en\\x', `/en/${'a'.repeat(300)}`, '/en/x y', '/en/\u0000', null, 1]) {
    assert.equal(isSupportContextPath(bad), false, JSON.stringify(bad));
  }
});

test('the pre-filled ticket link (country packs will use it)', () => {
  assert.equal(supportNewTicketHref('tr', { type: 'correction', ref: 'rule:tr.vat-18' }), '/tr/support/new?type=correction&ref=rule%3Atr.vat-18');
  assert.equal(supportNewTicketHref('en', {}), '/en/support/new');
  assert.equal(supportNewTicketHref('en', { from: '/en/organizations' }), '/en/support/new?from=%2Fen%2Forganizations');
  assert.throws(() => supportNewTicketHref('en', { type: 'correction', ref: 'rule:../x' }));
  assert.equal(supportNewTicketHref('en', { from: 'https://evil.test' }), '/en/support/new', 'an unsafe from path is dropped');
});

test('directory reference pattern (K160): directory:<id> is accepted like guide:<id>, nothing looser', () => {
  const id = '0b6f5c1e-8d2a-4b7e-9f3c-1a2b3c4d5e6f';
  for (const ok of [`directory:${id}`, 'directory:a']) assert.equal(isSupportRef(ok), true, ok);
  for (const bad of ['directory:', 'directory:A', 'directory:a/b', 'directories:a', 'Directory:a', `directory:${id}/x`, 'dir:a']) {
    assert.equal(isSupportRef(bad), false, JSON.stringify(bad));
  }
  assert.equal(supportNewTicketHref('tr', { type: 'correction', ref: `directory:${id}` }), `/tr/support/new?type=correction&ref=directory%3A${id}`);
});
