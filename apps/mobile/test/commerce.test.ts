// Gelir/gider ve fatura ekranlarının saf kuralları.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import type { Account } from '../../../packages/api-client/src/contract.ts';
import { t as shared } from '../../../packages/i18n/src/index.ts';
import {
  createIdempotency, documentActions, hasOpenBalance, invoiceActions, lineAccounts, linesPayload, paymentActions,
  safeFileName, settlementAccounts, taxAccounts, type LineDraft,
} from '../src/features/commerce/logic.ts';
import * as commerce from '../src/i18n/commerce.ts';
import * as common from '../src/i18n/common.ts';

const viewer = { canWrite: false, canApprove: false };
const accountant = { canWrite: true, canApprove: false };
const owner = { canWrite: true, canApprove: true };

test('görüntüleyici hiçbir eylem görmez', () => {
  for (const status of ['draft', 'pending_approval', 'approved', 'posted'] as const) {
    assert.deepEqual(documentActions(status, viewer), []);
    assert.deepEqual(paymentActions(status, viewer), []);
  }
  for (const status of ['draft', 'issued', 'void_pending'] as const) assert.deepEqual(invoiceActions({ status, kind: 'sales' }, viewer), []);
});

test('onay yalnız onaylayana; kesinleşen belge yalnız iptal edilir', () => {
  assert.deepEqual(documentActions('pending_approval', accountant), []);
  assert.deepEqual(documentActions('pending_approval', owner), ['approve', 'reject']);
  assert.deepEqual(documentActions('posted', accountant), ['void']);
  assert.deepEqual(documentActions('voided', owner), []);
  assert.deepEqual(invoiceActions({ status: 'draft', kind: 'credit_note' }, owner), ['post', 'submit']);
  assert.deepEqual(invoiceActions({ status: 'paid', kind: 'sales' }, owner), []);
  assert.deepEqual(invoiceActions({ status: 'void_pending', kind: 'bill' }, accountant), ['voidResubmit']);
});

test('açık bakiye yalnız kesinleşmiş, iptal edilmemiş faturada', () => {
  assert.equal(hasOpenBalance({ status: 'issued', kind: 'sales', open: '10.00' }), true);
  assert.equal(hasOpenBalance({ status: 'paid', kind: 'sales', open: '0.00' }), false);
  assert.equal(hasOpenBalance({ status: 'draft', kind: 'sales', open: '10.00' }), false);
  assert.equal(hasOpenBalance({ status: 'voided', kind: 'bill', open: '10.00' }), false);
  assert.equal(hasOpenBalance({ status: 'issued', kind: 'credit_note', open: '10.00' }), false);
});

const account = (type: Account['type'], subtype: string, status: Account['status'] = 'active') =>
  ({ id: `${type}-${subtype}-${status}`, type, subtype, status }) as Account;

test('hesap süzgeçleri web ile aynı', () => {
  const all = [
    account('income', 'operating_income'), account('expense', 'operating_expense'), account('asset', 'cash_bank'),
    account('liability', 'credit_card'), account('asset', 'fixed_asset'), account('income', 'other_income', 'archived'),
  ];
  assert.deepEqual(lineAccounts(all, 'sales').map((a) => a.subtype), ['operating_income']);
  assert.deepEqual(lineAccounts(all, 'bill').map((a) => a.subtype), ['operating_expense', 'fixed_asset']);
  assert.deepEqual(settlementAccounts(all, 'sales').map((a) => a.subtype), ['cash_bank']);
  assert.deepEqual(settlementAccounts(all, 'bill').map((a) => a.subtype), ['cash_bank', 'credit_card']);
  assert.ok(!taxAccounts(all).some((a) => a.subtype === 'cash_bank'));
});

const line = (patch: Partial<LineDraft> = {}): LineDraft =>
  ({ key: 'k', description: '', accountId: 'a', quantity: '2', unitPrice: '1,50', isTax: false, ...patch });

test('fatura satırları: virgül ondalık, para birimi basamağı, vergi miktarı 1', () => {
  assert.deepEqual(linesPayload([line()], 'TRY'), [{ description: '', accountId: 'a', quantity: 2, unitPrice: '1.50', isTax: false }]);
  assert.equal(linesPayload([line({ isTax: true, quantity: '9' })], 'TRY')![0]!.quantity, 1);
  assert.ok(linesPayload([line({ unitPrice: '1.125' })], 'KWD'));
  for (const bad of [{ unitPrice: '1.125' }, { unitPrice: '0' }, { unitPrice: '1.000,00' }, { quantity: '0' }, { quantity: '1.5' }, { accountId: '' }]) {
    assert.equal(linesPayload([line(bad)], 'TRY'), null, JSON.stringify(bad));
  }
  assert.equal(linesPayload([], 'TRY'), null);
});

test('idempotency: aynı istek aynı anahtar; değişen istek veya başarı sonrası yeni anahtar', () => {
  let n = 0;
  const keys = createIdempotency(() => `k${++n}`);
  assert.equal(keys.keyFor({ amount: '1' }), 'k1');
  assert.equal(keys.keyFor({ amount: '1' }), 'k1');
  assert.equal(keys.keyFor({ amount: '2' }), 'k2');
  keys.done();
  assert.equal(keys.keyFor({ amount: '2' }), 'k3');
});

test('dosya adı yol ayırıcı taşımaz', () => {
  assert.equal(safeFileName('../../etc/passwd'), 'etc_passwd');
  assert.equal(safeFileName('INV-000001.pdf'), 'INV-000001.pdf');
  assert.equal(safeFileName('...'), 'accrora');
  const long = safeFileName(`${'a'.repeat(300)}.pdf`);
  assert.ok(long.length <= 100 && long.endsWith('.pdf'));
});

test('ticaret ekranlarında kullanılan her metin anahtarı iki dilde de var', () => {
  assert.deepEqual(Object.keys(commerce.en).sort(), Object.keys(commerce.tr).sort());
  const root = new URL('../src/', import.meta.url);
  const files = [
    'app/(app)/(tabs)/documents.tsx', 'app/(app)/contacts.tsx', 'features/commerce/ui.tsx',
    ...['document', 'invoice', 'contact'].flatMap((d) => readdirSync(new URL(`app/(app)/${d}/`, root)).map((f) => `app/(app)/${d}/${f}`)),
  ];
  const own: Record<string, string> = { ...common.tr, ...commerce.tr };
  const known = (key: string) => {
    if (key in own) return true;
    const value = shared('tr', key as never) as string | undefined;
    return !!value && value !== key;
  };
  // Sabit anahtarlar; şablonla üretilenler ayrıca listelenir.
  const used = files.flatMap((file) => [...readFileSync(new URL(file, root), 'utf8')
    .matchAll(/'((?:m|inv|doc|contact|ledger)\.[A-Za-z_]+(?:\.[A-Za-z0-9_]+)*)'/g)].map((m) => m[1]!));
  const built = [
    ...['post', 'approve', 'reject', 'void', 'payment'].map((k) => `m.commerce.confirm.${k}`),
    ...['all', 'draft', 'open', 'overdue'].map((k) => `m.commerce.filter.${k}`),
    ...['post', 'submit', 'approve', 'reject'].map((k) => `ledger.entry.${k}`),
    ...['sales', 'bill', 'credit_note'].flatMap((k) => [`inv.kind.${k}`, `inv.new.${k}`]),
    ...['expense', 'income'].flatMap((k) => [`doc.kind.${k}`, `doc.category.${k}`, `doc.payment.${k}`]),
    ...['customer', 'vendor', 'both'].map((k) => `contact.kind.${k}`),
    ...['draft', 'pending_approval', 'approved', 'issued', 'partially_paid', 'paid', 'credited', 'void_pending', 'voided', 'posted'].map((k) => `inv.status.${k}`),
    ...['draft', 'pending_approval', 'approved', 'posted'].map((k) => `ledger.status.${k}`),
    'doc.status.void_pending', 'doc.status.voided',
  ];
  assert.deepEqual([...new Set([...used, ...built].filter((key) => !known(key)))], []);
});
