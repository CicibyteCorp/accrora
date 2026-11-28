// M4 inceleme bulguları (2026-11-29): her bulgu için önce başarısız test, sonra düzeltme.
//  1) Kesilmiş faturanın PDF'i sonradan değişmez: satıcı/alıcı bilgileri kesimde faturaya sabitlenir (A24).
//  2) İptal edilmiş / iptali bekleyen faturanın PDF'i damgalı (K66).
//  3) Faturaya, ödemeye, iptale veya M3 belgesine bağlı kayıt genel yevmiyeden düzenlenemez; reddedilen iptal
//     belge yolundan yeniden onaya gönderilir (A25).
//  4) Bağlı taslak kaydın genel yevmiyeden silinmesi 409 (5xx değil).
//  5) Fatura iptal tarihi, faturaya uygulanan kayıtların ve iptallerinin en son tarihinden önce olamaz (A26).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Account, AgingReport, Invoice, PaymentView } from '@accrora/api-client/contract';
import { addMember, asApp, createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, signUp, type Session, type TestApp } from './helpers/app.ts';
import { pdfText } from './helpers/pdf-text.ts';

let db: TestDatabase;
let t: TestApp;
let owner: Session;
let approver: Session;
let ownerId: string;

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  owner = await signUp(t, 'owner@review.test');
  approver = await signUp(t, 'approver@review.test');
  ownerId = (await owner.get('/v1/me')).json().user.id;
});

after(async () => {
  await t?.close();
  await db?.close();
});

async function newOrg(locale: 'tr' | 'en', name: string) {
  const id = (await owner.post('/v1/organizations', { displayName: name, baseCurrency: 'USD', locale, timezone: 'UTC' })).json().id as string;
  const acc: Record<string, string> = {};
  for (const a of Account.array().parse((await owner.post(`/v1/organizations/${id}/accounts/apply-template`, { templateKey: 'simple', confirm: true })).json())) acc[a.code] = a.id;
  const customer = (await owner.post(`/v1/organizations/${id}/contacts`, { kind: 'customer', name: 'Eski Müşteri AŞ', taxId: 'VKN-111', email: 'eski@musteri.test' })).json().id as string;
  const vendor = (await owner.post(`/v1/organizations/${id}/contacts`, { kind: 'vendor', name: 'Tedarikçi' })).json().id as string;
  const b = `/v1/organizations/${id}`;
  const invoice = async (o: { date?: string; amount?: string; kind?: 'sales' | 'bill' } = {}) => {
    const kind = o.kind ?? 'sales';
    const r = await owner.post(`${b}/invoices`, {
      kind, contactId: kind === 'sales' ? customer : vendor, issueDate: o.date ?? '2026-11-01', dueDate: '2026-11-30',
      ...(kind === 'bill' ? { supplierReference: `B-${Math.random()}` } : {}),
      lines: [{ description: 'İş', accountId: kind === 'sales' ? acc['4000'] : acc['6000'], unitPrice: o.amount ?? '100.00' }],
    });
    assert.equal(r.statusCode, 201, r.body);
    return Invoice.parse(r.json());
  };
  const issue = async (inv: { id: string }) => {
    const r = await owner.post(`${b}/invoices/${inv.id}/post`);
    assert.equal(r.statusCode, 200, r.body);
    return Invoice.parse(r.json());
  };
  const pdf = async (inv: { id: string }) => {
    const r = await owner.get(`${b}/invoices/${inv.id}/pdf`);
    assert.equal(r.statusCode, 200, r.body);
    return pdfText(r.rawPayload);
  };
  return { id, b, acc, customer, vendor, invoice, issue, pdf };
}

describe('1) an issued invoice PDF never changes (A24)', () => {
  test('seller and buyer details are frozen at issue; later profile and contact edits do not reach the PDF', async () => {
    const o = await newOrg('tr', 'Sabit Satıcı');
    assert.equal((await owner.put(`${o.b}/invoice-profile`, { legalName: 'Eski Yasal Ad Ltd', address: 'Eski Adres 1', taxId: 'S-1', email: 'eski@satici.test', phone: '111', footer: 'Eski alt bilgi' })).statusCode, 200);
    const inv = await o.issue(await o.invoice());
    const before = await o.pdf(inv);
    assert.ok(before.includes(inv.number!), `extractor sanity: ${before.slice(0, 200)}`);
    for (const s of ['Eski Yasal Ad Ltd', 'Eski Adres 1', 'S-1', 'Eski alt bilgi', 'Eski Müşteri AŞ', 'VKN-111']) assert.ok(before.includes(s), s);
    await owner.put(`${o.b}/invoice-profile`, { legalName: 'Yeni Yasal Ad', address: 'Yeni Adres', taxId: 'S-2', footer: 'Yeni alt bilgi' });
    await owner.patch(`${o.b}/contacts/${o.customer}`, { name: 'Yeni Müşteri', taxId: 'VKN-222' });
    const afterText = await o.pdf(inv);
    for (const s of ['Eski Yasal Ad Ltd', 'Eski Adres 1', 'Eski Müşteri AŞ', 'VKN-111', 'Eski alt bilgi']) assert.ok(afterText.includes(s), `still ${s}`);
    for (const s of ['Yeni Yasal Ad', 'Yeni Adres', 'Yeni Müşteri', 'VKN-222', 'Yeni alt bilgi']) assert.ok(!afterText.includes(s), `not ${s}`);
    // Yeni kesilen fatura yeni bilgileri taşır.
    const next = await o.pdf(await o.issue(await o.invoice()));
    assert.ok(next.includes('Yeni Yasal Ad') && next.includes('Yeni Müşteri'));
    // Dekont da kendi kesim anını taşır.
    const cn = await owner.post(`${o.b}/invoices/${inv.id}/credit-notes`, { issueDate: '2026-11-05', lines: [{ accountId: o.acc['4900'], unitPrice: '10.00' }] });
    const cnIssued = await o.issue(Invoice.parse(cn.json()));
    await owner.put(`${o.b}/invoice-profile`, { legalName: 'Üçüncü Ad' });
    const cnText = await o.pdf(cnIssued);
    assert.ok(cnText.includes('Yeni Yasal Ad') && !cnText.includes('Üçüncü Ad'), cnText.slice(0, 300));
  });

  test('the frozen details live in the database and cannot be changed, not even by the table owner', async () => {
    const o = await newOrg('en', 'Frozen DB');
    const inv = await o.issue(await o.invoice());
    const row = await db.owner.query(`select seller_name, buyer_name, buyer_tax_id from invoice where id = $1`, [inv.id]);
    assert.deepEqual(row.rows[0], { seller_name: 'Frozen DB', buyer_name: 'Eski Müşteri AŞ', buyer_tax_id: 'VKN-111' });
    for (const col of ['seller_name', 'seller_address', 'seller_tax_id', 'seller_email', 'seller_phone', 'seller_footer', 'buyer_name', 'buyer_tax_id', 'buyer_email']) {
      await assert.rejects(db.owner.query(`update invoice set ${col} = 'x' where id = $1`, [inv.id]), (e: { message?: string }) => e.message === 'invoice_immutable', col);
    }
    // Taslakta doldurulamaz (yalnız kesimde).
    const draft = await o.invoice();
    await assert.rejects(db.owner.query(`update invoice set seller_name = 'x' where id = $1`, [draft.id]), (e: { message?: string }) => e.message === 'invoice_snapshot_at_issue');
    await assert.rejects(asApp(db.app, { userId: ownerId, tenantId: o.id }, (c) => c.query(`update invoice set buyer_name = 'x' where id = $1`, [draft.id])), (e: { code?: string }) => e.code === '42501');
  });
});

describe('2) voided and void-pending PDFs are stamped (K66)', () => {
  test('a voided invoice PDF carries İPTAL EDİLDİ (tr); a live one does not', async () => {
    const o = await newOrg('tr', 'Damga TR');
    const inv = await o.issue(await o.invoice());
    assert.ok(!(await o.pdf(inv)).includes('İPTAL'));
    assert.equal((await owner.post(`${o.b}/invoices/${inv.id}/void`, { date: '2026-11-02' })).statusCode, 200);
    assert.ok((await o.pdf(inv)).includes('İPTAL EDİLDİ'));
  });

  test('a void-pending invoice PDF carries VOID PENDING (en), then VOID once posted', async () => {
    const o = await newOrg('en', 'Stamp EN');
    const inv = await o.issue(await o.invoice());
    await owner.patch(`${o.b}/ledger/settings`, { requireApproval: true });
    const v = await owner.post(`${o.b}/invoices/${inv.id}/void`, { date: '2026-11-02' });
    assert.equal(Invoice.parse(v.json()).status, 'void_pending');
    const pending = await o.pdf(inv);
    assert.ok(pending.includes('VOID PENDING'), pending.slice(0, 300));
    await addMember(db, ownerId, o.id, (await approver.get('/v1/me')).json().user.id, 'approver@review.test', 'admin');
    const rev = Invoice.parse((await owner.get(`${o.b}/invoices/${inv.id}`)).json()).voidEntryId!;
    assert.equal((await approver.post(`${o.b}/journal-entries/${rev}/approve`)).statusCode, 200);
    assert.equal((await owner.post(`${o.b}/journal-entries/${rev}/post`)).statusCode, 200);
    const voided = await o.pdf(inv);
    assert.ok(/\bVOID\b/.test(voided) && !voided.includes('VOID PENDING'), voided.slice(0, 300));
  });
});

describe('3) linked entries are not editable from the general journal (A25)', () => {
  test('PATCH of an invoice, payment or M3 document draft entry is 409; direct line writes are refused in the database', async () => {
    const o = await newOrg('en', 'Linked edit');
    const draft = await o.invoice();
    const r = await owner.patch(`${o.b}/journal-entries/${draft.journalEntryId}`, { description: 'hacked' });
    assert.equal(r.statusCode, 409, r.body);
    assert.equal(r.json().error.code, 'linked_entry_not_editable');
    const lines = await owner.patch(`${o.b}/journal-entries/${draft.journalEntryId}`, { lines: [{ accountId: o.acc['1200'], amount: '1.00' }, { accountId: o.acc['4000'], amount: '-1.00' }] });
    assert.equal(lines.statusCode, 409);
    // Fatura hâlâ kesilebilir.
    await o.issue(draft);
    const doc = await owner.post(`${o.b}/documents`, { kind: 'expense', date: '2026-11-03', amount: '5.00', categoryAccountId: o.acc['6000'], paymentAccountId: o.acc['1010'] });
    const docPatch = await owner.patch(`${o.b}/journal-entries/${doc.json().journalEntryId}`, { description: 'x' });
    assert.equal(docPatch.statusCode, 409);
    // Veritabanında: uygulama rolü bağlı taslak kaydın satırını ekleyemez, değiştiremez, silemez, başlığını değiştiremez.
    const d2 = await o.invoice();
    const ctx = { userId: ownerId, tenantId: o.id };
    for (const q of [
      [`insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) values ($1, $2, 9, $3, 1, 'USD')`, [o.id, d2.journalEntryId, o.acc['4000']]],
      [`update journal_line set amount_minor = amount_minor where entry_id = $1`, [d2.journalEntryId]],
      [`delete from journal_line where entry_id = $1`, [d2.journalEntryId]],
      [`update journal_entry set description = 'x' where id = $1`, [d2.journalEntryId]],
      [`update journal_entry set entry_date = '2026-11-09' where id = $1`, [d2.journalEntryId]],
      [`delete from journal_entry where id = $1`, [d2.journalEntryId]],
    ] as const) {
      await assert.rejects(asApp(db.app, ctx, (c) => c.query(q[0], [...q[1]])), (e: { message?: string }) => e.message === 'linked_entry_not_editable', q[0]);
    }
    // Belge yolundan düzenleme çalışmaya devam eder ve kayıt belgeyi izler.
    const edited = await owner.patch(`${o.b}/invoices/${d2.id}`, { issueDate: '2026-11-04', dueDate: '2026-11-30', lines: [{ accountId: o.acc['4000'], quantity: 3, unitPrice: '7.00' }] });
    assert.equal(edited.statusCode, 200, edited.body);
    const entry = (await owner.get(`${o.b}/journal-entries/${d2.journalEntryId}`)).json();
    assert.equal(entry.date, '2026-11-04');
    assert.deepEqual(entry.lines.map((l: { amount: string }) => l.amount), ['21.00', '-21.00']);
    await o.issue(d2);
  });

  test('a rejected void cannot be edited in the general journal but can be resubmitted from the invoice', async () => {
    const o = await newOrg('en', 'Rejected void');
    const inv = await o.issue(await o.invoice());
    await addMember(db, ownerId, o.id, (await approver.get('/v1/me')).json().user.id, 'approver@review.test', 'admin');
    await owner.patch(`${o.b}/ledger/settings`, { requireApproval: true });
    const v = Invoice.parse((await owner.post(`${o.b}/invoices/${inv.id}/void`, { date: '2026-11-02' })).json());
    assert.equal(v.status, 'void_pending');
    assert.equal((await approver.post(`${o.b}/journal-entries/${v.voidEntryId}/reject`)).statusCode, 200);
    const edit = await owner.patch(`${o.b}/journal-entries/${v.voidEntryId}`, { lines: [{ accountId: o.acc['1200'], amount: '-1.00' }, { accountId: o.acc['4000'], amount: '1.00' }] });
    assert.equal(edit.statusCode, 409, edit.body);
    const again = await owner.post(`${o.b}/invoices/${inv.id}/void`, { date: '2026-11-02' });
    assert.equal(again.statusCode, 200, again.body);
    assert.equal(Invoice.parse(again.json()).status, 'void_pending');
    assert.equal((await approver.post(`${o.b}/journal-entries/${v.voidEntryId}/approve`)).statusCode, 200);
    assert.equal((await owner.post(`${o.b}/journal-entries/${v.voidEntryId}/post`)).statusCode, 200);
    assert.equal(Invoice.parse((await owner.get(`${o.b}/invoices/${inv.id}`)).json()).status, 'voided');
  });
});

describe('3b) resubmitting a rejected void with changed values is refused, not silently ignored (K72)', () => {
  async function rejectedVoid(name: string) {
    const o = await newOrg('en', name);
    const inv = await o.issue(await o.invoice());
    await addMember(db, ownerId, o.id, (await approver.get('/v1/me')).json().user.id, 'approver@review.test', 'admin');
    await owner.patch(`${o.b}/ledger/settings`, { requireApproval: true });
    const v = Invoice.parse((await owner.post(`${o.b}/invoices/${inv.id}/void`, { date: '2026-11-03', reason: 'wrong customer' })).json());
    assert.equal((await approver.post(`${o.b}/journal-entries/${v.voidEntryId}/reject`)).statusCode, 200);
    return { o, inv, v };
  }

  test('a new date is refused with 409 void_resubmit_changes_not_allowed and the pending reversal keeps its date', async () => {
    const { o, inv, v } = await rejectedVoid('Resubmit date');
    const r = await owner.post(`${o.b}/invoices/${inv.id}/void`, { date: '2026-11-09', reason: 'wrong customer' });
    assert.equal(r.statusCode, 409, r.body);
    assert.equal(r.json().error.code, 'void_resubmit_changes_not_allowed');
    const entry = (await owner.get(`${o.b}/journal-entries/${v.voidEntryId}`)).json();
    assert.equal(entry.date, '2026-11-03');
    assert.equal(entry.status, 'draft', 'nothing was resubmitted');
  });

  test('a new reason is refused the same way; the unchanged request resubmits', async () => {
    const { o, inv, v } = await rejectedVoid('Resubmit reason');
    const r = await owner.post(`${o.b}/invoices/${inv.id}/void`, { date: '2026-11-03', reason: 'another reason' });
    assert.equal(r.statusCode, 409, r.body);
    assert.equal(r.json().error.code, 'void_resubmit_changes_not_allowed');
    const missing = await owner.post(`${o.b}/invoices/${inv.id}/void`, { date: '2026-11-03' });
    assert.equal(missing.statusCode, 409, 'an omitted reason is a change too');
    const same = await owner.post(`${o.b}/invoices/${inv.id}/void`, { date: '2026-11-03', reason: 'wrong customer' });
    assert.equal(same.statusCode, 200, same.body);
    const entry = (await owner.get(`${o.b}/journal-entries/${v.voidEntryId}`)).json();
    assert.equal(entry.status, 'pending_approval');
  });

  test('payment voids follow the same rule', async () => {
    const o = await newOrg('en', 'Resubmit payment');
    const inv = await o.issue(await o.invoice());
    const p = PaymentView.parse((await owner.post(`${o.b}/invoices/${inv.id}/payments`, { date: '2026-11-05', amount: '10.00', cashAccountId: o.acc['1010'] })).json());
    await addMember(db, ownerId, o.id, (await approver.get('/v1/me')).json().user.id, 'approver@review.test', 'admin');
    await owner.patch(`${o.b}/ledger/settings`, { requireApproval: true });
    const pv = await owner.post(`${o.b}/payments/${p.id}/void`, { date: '2026-11-06' });
    assert.equal(pv.statusCode, 200, pv.body);
    const voidEntry = PaymentView.parse(pv.json()).voidEntryId!;
    assert.equal((await approver.post(`${o.b}/journal-entries/${voidEntry}/reject`)).statusCode, 200);
    const changed = await owner.post(`${o.b}/payments/${p.id}/void`, { date: '2026-11-07' });
    assert.equal(changed.statusCode, 409, changed.body);
    assert.equal(changed.json().error.code, 'void_resubmit_changes_not_allowed');
    assert.equal((await owner.post(`${o.b}/payments/${p.id}/void`, { date: '2026-11-06' })).statusCode, 200);
  });
});

describe('4) deleting a linked draft entry is 409, never 5xx', () => {
  test('invoice draft, rejected payment and M3 expense draft entries', async () => {
    const o = await newOrg('en', 'Linked delete');
    const draft = await o.invoice();
    const inv = await o.issue(await o.invoice());
    await addMember(db, ownerId, o.id, (await approver.get('/v1/me')).json().user.id, 'approver@review.test', 'admin');
    await owner.patch(`${o.b}/ledger/settings`, { requireApproval: true });
    const p = PaymentView.parse((await owner.post(`${o.b}/invoices/${inv.id}/payments`, { date: '2026-11-05', amount: '10.00', cashAccountId: o.acc['1010'] })).json());
    assert.equal((await approver.post(`${o.b}/payments/${p.id}/reject`)).statusCode, 200);
    const doc = (await owner.post(`${o.b}/documents`, { kind: 'expense', date: '2026-11-03', amount: '5.00', categoryAccountId: o.acc['6000'], paymentAccountId: o.acc['1010'] })).json();
    for (const entry of [draft.journalEntryId, p.journalEntryId, doc.journalEntryId]) {
      const r = await owner.delete(`${o.b}/journal-entries/${entry}`);
      assert.equal(r.statusCode, 409, `${entry}: ${r.statusCode} ${r.body}`);
      assert.equal(r.json().error.code, 'linked_entry_not_editable');
    }
    const n = await db.owner.query(`select count(*)::int as n from journal_entry where id = any($1)`, [[draft.journalEntryId, p.journalEntryId, doc.journalEntryId]]);
    assert.equal(n.rows[0].n, 3);
  });
});

describe('5) a void cannot predate what was applied to the invoice (A26)', () => {
  for (const kind of ['sales', 'bill'] as const) {
    test(`${kind}: invoice void dated before a later payment void is refused; aging never goes negative`, async () => {
      const o = await newOrg('en', `Dates ${kind}`);
      const inv = await o.issue(await o.invoice({ kind }));
      const p = PaymentView.parse((await owner.post(`${o.b}/invoices/${inv.id}/payments`, { date: '2026-11-02', amount: '100.00', cashAccountId: o.acc['1010'] })).json());
      assert.equal((await owner.post(`${o.b}/payments/${p.id}/void`, { date: '2026-11-20' })).statusCode, 200);
      const early = await owner.post(`${o.b}/invoices/${inv.id}/void`, { date: '2026-11-03' });
      assert.equal(early.statusCode, 400, early.body);
      assert.equal(early.json().error.code, 'void_before_applications');
      // Veritabanı da reddeder (API'yi atlayan yol).
      await assert.rejects(asApp(db.app, { userId: ownerId, tenantId: o.id }, async (c) => {
        const rev = (await c.query(`insert into journal_entry (tenant_id, entry_type, reversal_of, entry_date, currency, source_type, source_id)
          select tenant_id, 'reversal', id, '2026-11-03', currency, source_type, source_id from journal_entry where id = $1 returning id`, [inv.journalEntryId])).rows[0].id;
        await c.query(`insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency)
          select tenant_id, $2, line_no, account_id, -amount_minor, currency from journal_line where entry_id = $1`, [inv.journalEntryId, rev]);
        await c.query(`insert into document_void (tenant_id, invoice_id, reversal_entry_id) values ($1, $2, $3)`, [o.id, inv.id, rev]);
        await c.query(`update journal_entry set status = 'posted' where id = $1`, [rev]);
      }), (e: { message?: string }) => e.message === 'void_before_applications');
      assert.equal((await owner.post(`${o.b}/invoices/${inv.id}/void`, { date: '2026-11-20' })).statusCode, 200);
      for (const asOf of ['2026-11-01', '2026-11-02', '2026-11-10', '2026-11-20', '2026-12-31']) {
        const a = AgingReport.parse((await owner.get(`${o.b}/reports/${kind === 'sales' ? 'ar' : 'ap'}-aging?asOf=${asOf}`)).json());
        assert.ok(!a.totals.total.startsWith('-'), `${asOf}: ${a.totals.total}`);
        assert.ok(a.invoices.every((i) => !i.open.startsWith('-')), asOf);
      }
    });
  }
});
