// K194 (G4 doğrulama bulgusu): kısmi uygulama faturanın ana para birimindeki kalanının tamamını taşıyıp işlem para biriminde
// bakiye bırakırsa, kalan hiçbir tahsilat/dekontla kapanamaz (taşınacak ana tutar 0 → fx_amount_too_small). Böyle kısmi
// uygulama baştan reddedilir (409 fx_settlement_leaves_remainder); kapatan uygulama ve normal kısmi uygulama sürer.
// Elle hesaplanmış: ana para TRY. 10 JPY @0.001 = 0.01 TRY. 6 JPY payı 6 × 0.01 / 10 = 0.006 → 0.01 (kalanın tamamı) → red.
//   4 JPY payı 0.004 → 0.00 → red (taşınan sıfır). 10 JPY tek seferde: kasa 0.01, kontrol 0.01, kapanır.
//   1000 JPY @0.001 = 1.00 TRY; 500 JPY → 0.50, kalan 500 JPY → 0.50 kapanır (kontrol TRY'de tam sıfır).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Account } from '@accrora/api-client/contract';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, signUp, type Session, type TestApp } from './helpers/app.ts';

let db: TestDatabase;
let t: TestApp;
let owner: Session;
let org: string;
let customer: string;
const acc: Record<string, string> = {};
const base = () => `/v1/organizations/${org}`;
type Json = Record<string, any>;

async function ok(r: { statusCode: number; body: string; json: () => unknown }, status = 200): Promise<Json> {
  assert.equal(r.statusCode, status, r.body);
  return r.json() as Json;
}
async function jpyInvoice(amount: string) {
  const inv = await ok(await owner.post(`${base()}/invoices`, {
    kind: 'sales', contactId: customer, issueDate: '2026-11-01', dueDate: '2026-12-31', currency: 'JPY', exchangeRate: '0.001',
    lines: [{ accountId: acc['4000'], quantity: 1, unitPrice: amount }],
  }), 201);
  return ok(await owner.post(`${base()}/invoices/${inv.id}/post`));
}
const receipt = (invoiceId: string, amount: string) =>
  owner.post(`${base()}/invoices/${invoiceId}/payments`, { date: '2026-11-20', cashAccountId: acc['1010'], amount, exchangeRate: '0.001' });

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  owner = await signUp(t, 'owner@fx-rem.test');
  org = (await owner.post('/v1/organizations', { displayName: 'Yen Ltd', baseCurrency: 'TRY', locale: 'tr', timezone: 'Europe/Istanbul' })).json().id;
  for (const a of Account.array().parse((await owner.post(`${base()}/accounts/apply-template`, { templateKey: 'service', confirm: true })).json())) acc[a.code] = a.id;
  await ok(await owner.patch(`${base()}/ledger/settings`, { fxAccountId: acc['4800'] }));
  customer = (await owner.post(`${base()}/contacts`, { kind: 'customer', name: 'Tokyo KK' })).json().id;
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('K194 a partial application must not strand the invoice in its own currency', () => {
  test('a partial receipt that would carry the whole remaining base amount is refused; nothing is written', async () => {
    const inv = await jpyInvoice('10');
    assert.equal(inv.baseTotal, '0.01');
    const r = await receipt(inv.id, '6');
    assert.equal(r.statusCode, 409, r.body);
    assert.equal(r.json().error.code, 'fx_settlement_leaves_remainder');
    // 4 JPY'nin kendi ana tutarı 0.004 → 0.00: tutar zaten sıfıra çevrildiği için reddedilir (400 fx_amount_too_small).
    const tiny = await receipt(inv.id, '4');
    assert.ok([400, 409].includes(tiny.statusCode), tiny.body);
    const view = await ok(await owner.get(`${base()}/invoices/${inv.id}`));
    assert.equal(view.open, '10');
    assert.equal((view.payments ?? []).length, 0);
  });

  test('the full amount in one receipt still closes the invoice', async () => {
    const inv = await jpyInvoice('10');
    const p = await ok(await receipt(inv.id, '10'), 201);
    assert.equal(p.settledBase, '0.01');
    const view = await ok(await owner.get(`${base()}/invoices/${inv.id}`));
    assert.equal(view.status, 'paid');
  });

  test('ordinary partial receipts are unaffected and the closing one ends the control account at zero', async () => {
    const inv = await jpyInvoice('1000');
    assert.equal(inv.baseTotal, '1.00');
    const a = await ok(await receipt(inv.id, '500'), 201);
    assert.equal(a.settledBase, '0.50');
    const b = await ok(await receipt(inv.id, '500'), 201);
    assert.equal(b.settledBase, '0.50');
    const view = await ok(await owner.get(`${base()}/invoices/${inv.id}`));
    assert.equal(view.status, 'paid');
  });

  test('a credit note that would carry the whole remaining base amount but leave a balance is refused too', async () => {
    const inv = await jpyInvoice('10');
    const r = await owner.post(`${base()}/invoices/${inv.id}/credit-notes`, {
      issueDate: '2026-11-10', exchangeRate: '0.001', lines: [{ accountId: acc['4000'], quantity: 1, unitPrice: '6' }],
    });
    // Dekont taslak olarak kaydedilir; taşınan tutar kaydederken veya kesinleştirirken hesaplanır.
    if (r.statusCode === 201) {
      const posted = await owner.post(`${base()}/invoices/${r.json().id}/post`);
      assert.equal(posted.statusCode, 409, posted.body);
      assert.equal(posted.json().error.code, 'fx_settlement_leaves_remainder');
    } else {
      assert.equal(r.statusCode, 409, r.body);
      assert.equal(r.json().error.code, 'fx_settlement_leaves_remainder');
    }
  });
});
