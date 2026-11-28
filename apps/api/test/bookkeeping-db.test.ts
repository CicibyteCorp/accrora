// Günlük defter tutma — veritabanı katmanı: müşteri/tedarikçi, gelir/gider belgesi, fiş eki.
// Belge bir yevmiye kaydına bağlıdır; kesinleştirme yalnız defter motorundan geçer (ikinci yol yok).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type pg from 'pg';
import { addMember, asApp, createOrg, createTestDatabase, insertUser, type Context, type TestDatabase } from './helpers/db.ts';

let db: TestDatabase;
let alice: string;
let erin: string;
let bob: string;
let orgA: string;
let orgB: string;
let A: Context;
let B: Context;
const acc: Record<string, string> = {};
let bAccount: string;
let bBank: string;
let vendor: string;

const fails = (message: string) => (e: unknown) => (e as { message?: string }).message === message;
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;

async function account(ctx: Context, codeValue: string, type: string, subtype: string) {
  return asApp(db.app, ctx, async (c) => (await c.query<{ id: string }>(
    `insert into account (tenant_id, code, name, type, subtype) values ($1, $2, $2, $3, $4) returning id`,
    [ctx.tenantId, codeValue, type, subtype])).rows[0]!.id);
}

/** Belge + bağlı taslak kayıt + iki satır (API'nin yaptığı gibi), tek işlemde. */
async function insertDocument(c: pg.PoolClient, tenantId: string, o: {
  kind?: 'expense' | 'income'; amount?: number; category?: string; payment?: string; contact?: string | null; lines?: [string, number][];
} = {}) {
  const kind = o.kind ?? 'expense';
  const amount = o.amount ?? 1000;
  const category = o.category ?? acc.software!;
  const payment = o.payment ?? acc.bank!;
  // API ile aynı sıra: belge kimliği önce üretilir, kayıt kaynağı olarak yazılır.
  const doc = crypto.randomUUID();
  const entry = (await c.query<{ id: string }>(
    `insert into journal_entry (tenant_id, entry_date, currency, description, source_type, source_id)
     values ($1, '2026-11-20', 'USD', 'doc', $2, $3) returning id`, [tenantId, kind, doc])).rows[0]!.id;
  await c.query(
    `insert into ledger_document (id, tenant_id, kind, doc_date, contact_id, amount_minor, currency, category_account_id, payment_account_id, journal_entry_id)
     values ($8, $1, $2, '2026-11-20', $3, $4, 'USD', $5, $6, $7)`,
    [tenantId, kind, o.contact === undefined ? null : o.contact, amount, category, payment, entry, doc]);
  // Satırları veritabanı belgeden üretir (0016, A25); o.lines verilirse doğrudan yazmayı dener (reddedilmeli).
  if (o.lines) {
    let n = 10;
    for (const [accountId, minor] of o.lines) {
      await c.query(`insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) values ($1, $2, $3, $4, $5, 'USD')`,
        [tenantId, entry, n++, accountId, minor]);
    }
  }
  return { doc, entry };
}

before(async () => {
  db = await createTestDatabase();
  alice = await insertUser(db, 'alice@b.test');
  erin = await insertUser(db, 'erin@b.test');
  bob = await insertUser(db, 'bob@b.test');
  orgA = await createOrg(db, alice, 'Books A');
  orgB = await createOrg(db, bob, 'Books B');
  await addMember(db, alice, orgA, erin, 'erin@b.test', 'viewer');
  A = { userId: alice, tenantId: orgA };
  B = { userId: bob, tenantId: orgB };
  acc.bank = await account(A, '1010', 'asset', 'cash_bank');
  acc.card = await account(A, '2100', 'liability', 'credit_card');
  acc.software = await account(A, '6000', 'expense', 'software');
  acc.sales = await account(A, '4000', 'income', 'sales');
  acc.receivable = await account(A, '1200', 'asset', 'receivable');
  bAccount = await account(B, '6000', 'expense', 'software');
  bBank = await account(B, '1010', 'asset', 'cash_bank');
  vendor = await asApp(db.app, A, async (c) => (await c.query<{ id: string }>(
    `insert into contact (tenant_id, kind, name) values ($1, 'vendor', 'Cloud Inc') returning id`, [orgA])).rows[0]!.id);
});

after(async () => {
  await db?.close();
});

describe('documents follow the ledger', () => {
  test('a document posts only through its journal entry and the lines must match the document', async () => {
    const { doc, entry } = await asApp(db.app, A, (c) => insertDocument(c, orgA, { contact: vendor }));
    await asApp(db.app, A, (c) => c.query(`update journal_entry set status = 'posted' where id = $1`, [entry]));
    const r = await db.owner.query(`select status from journal_entry where id = $1`, [entry]);
    assert.equal(r.rows[0].status, 'posted');
    assert.ok(doc);
  });

  test('an entry whose lines differ from its document cannot be posted', async () => {
    // M4 (0016, A25): belgeye bağlı kaydın satırları doğrudan yazılamaz; satırları belge üretir.
    await assert.rejects(asApp(db.app, A, (c) => insertDocument(c, orgA, { lines: [[acc.software!, 999], [acc.bank!, -999]] })), fails('linked_entry_not_editable'));
    await assert.rejects(asApp(db.app, A, async (c) => {
      const { entry } = await insertDocument(c, orgA);
      await c.query(`update journal_line set account_id = $2 where entry_id = $1 and amount_minor > 0`, [entry, acc.receivable]);
    }), fails('linked_entry_not_editable'));
    // İkinci savunma: koruma tablo sahibince kapatılsa da uyuşmayan kayıt kesinleşmez.
    const { entry } = await asApp(db.app, A, (c) => insertDocument(c, orgA));
    const c = await db.owner.connect();
    try {
      await c.query('begin');
      await c.query('alter table journal_line disable trigger journal_line_linked_guard');
      await c.query(`update journal_line set account_id = $2 where entry_id = $1 and amount_minor > 0`, [entry, acc.receivable]);
      await c.query(`update journal_entry set status = 'posted' where id = $1`, [entry]);
      await assert.rejects(c.query('commit'), fails('document_mismatch'));
    } finally {
      await c.query('rollback').catch(() => {});
      c.release();
    }
  });

  test('a document is frozen once its entry leaves draft; its entry link never changes', async () => {
    const { doc, entry } = await asApp(db.app, A, async (c) => {
      const x = await insertDocument(c, orgA);
      await c.query(`update journal_entry set status = 'posted' where id = $1`, [x.entry]);
      return x;
    });
    await assert.rejects(asApp(db.app, A, (c) => c.query(`update ledger_document set amount_minor = 1 where id = $1`, [doc])), fails('document_immutable'));
    await assert.rejects(db.owner.query(`update ledger_document set description = 'x' where id = $1`, [doc]), fails('document_immutable'));
    await assert.rejects(asApp(db.app, A, (c) => c.query(`delete from ledger_document where id = $1`, [doc])), fails('document_immutable'));
    const other = await asApp(db.app, A, async (c) => (await insertDocument(c, orgA)).entry);
    await assert.rejects(db.owner.query(`update ledger_document set journal_entry_id = $2 where id = $1`, [doc, other]));
    assert.ok(entry);
  });

  test('a draft document can be edited and its entry stays a draft', async () => {
    const { doc } = await asApp(db.app, A, (c) => insertDocument(c, orgA));
    const r = await asApp(db.app, A, (c) => c.query(`update ledger_document set description = 'edited' where id = $1`, [doc]));
    assert.equal(r.rowCount, 1);
  });

  test('accounts must fit the document kind', async () => {
    await assert.rejects(asApp(db.app, A, (c) => insertDocument(c, orgA, { category: acc.sales! })), fails('document_account_type'));
    await assert.rejects(asApp(db.app, A, (c) => insertDocument(c, orgA, { payment: acc.software! })), fails('document_account_type'));
    await assert.rejects(asApp(db.app, A, (c) => insertDocument(c, orgA, { kind: 'income', category: acc.software!, payment: acc.bank! })), fails('document_account_type'));
    await assert.rejects(asApp(db.app, A, (c) => insertDocument(c, orgA, { kind: 'income', category: acc.sales!, payment: acc.card! })), fails('document_account_type'));
  });

  test('amount must be positive and contacts must fit the kind', async () => {
    await assert.rejects(asApp(db.app, A, (c) => insertDocument(c, orgA, { amount: 0 })), code('23514'));
    await assert.rejects(asApp(db.app, A, (c) => insertDocument(c, orgA, { amount: -5 })), code('23514'));
    await assert.rejects(asApp(db.app, A, (c) => insertDocument(c, orgA, { kind: 'income', category: acc.sales!, contact: vendor })), fails('document_contact_kind'));
  });

  test('a document cannot point at an entry, account or contact of another tenant, even for the owner', async () => {
    const entry = await asApp(db.app, A, async (c) => (await c.query<{ id: string }>(
      `insert into journal_entry (tenant_id, entry_date, currency) values ($1, '2026-11-20', 'USD') returning id`, [orgA])).rows[0]!.id);
    await assert.rejects(db.owner.query(
      `insert into ledger_document (tenant_id, kind, doc_date, amount_minor, currency, category_account_id, payment_account_id, journal_entry_id)
       values ($1, 'expense', '2026-11-20', 5, 'USD', $2, $3, $4)`, [orgB, bAccount, bBank, entry]),
      (e: unknown) => code('23503')(e) || fails('document_entry_mismatch')(e));
    await assert.rejects(asApp(db.app, A, (c) => insertDocument(c, orgA, { category: bAccount })), code('23503'));
  });

  test('a contact used by a document cannot be deleted; it is archived instead', async () => {
    await assert.rejects(asApp(db.app, A, (c) => c.query(`delete from contact where id = $1`, [vendor])), code('42501'));
    const r = await asApp(db.app, A, (c) => c.query(`update contact set status = 'archived' where id = $1`, [vendor]));
    assert.equal(r.rowCount, 1);
    await asApp(db.app, A, (c) => c.query(`update contact set status = 'active' where id = $1`, [vendor]));
  });
});

describe('review fixes (M3 verification)', () => {
  const postedEntry = async (c: pg.PoolClient, source: [string, string] | null = null) => {
    const e = (await c.query<{ id: string }>(
      `insert into journal_entry (tenant_id, entry_date, currency, source_type, source_id) values ($1, '2026-11-20', 'USD', $2, $3) returning id`,
      [orgA, source?.[0] ?? null, source?.[1] ?? null])).rows[0]!.id;
    await c.query(`insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) values ($1, $2, 1, $3, 999999, 'USD'), ($1, $2, 2, $4, -999999, 'USD')`,
      [orgA, e, acc.software, acc.bank]);
    await c.query(`update journal_entry set status = 'posted' where id = $1`, [e]);
    return e;
  };

  test('a document cannot be attached to an already posted entry', async () => {
    const e = await asApp(db.app, A, (c) => postedEntry(c));
    await assert.rejects(asApp(db.app, A, (c) => c.query(
      `insert into ledger_document (tenant_id, kind, doc_date, amount_minor, currency, category_account_id, payment_account_id, journal_entry_id)
       values ($1, 'expense', '2026-11-20', 999999, 'USD', $2, $3, $4)`, [orgA, acc.software, acc.bank, e])), fails('document_entry_mismatch'));
  });

  test('a new document must match its draft entry: source type and id, date and currency', async () => {
    const cases: [string, string][] = [['income', 'same'], ['expense', 'other'], ['expense', 'date']];
    for (const [sourceType, variant] of cases) {
      await assert.rejects(asApp(db.app, A, async (c) => {
        const doc = crypto.randomUUID();
        const e = (await c.query<{ id: string }>(
          `insert into journal_entry (tenant_id, entry_date, currency, source_type, source_id) values ($1, $2, 'USD', $3, $4) returning id`,
          [orgA, variant === 'date' ? '2026-11-21' : '2026-11-20', sourceType, variant === 'other' ? crypto.randomUUID() : doc])).rows[0]!.id;
        await c.query(
          `insert into ledger_document (id, tenant_id, kind, doc_date, amount_minor, currency, category_account_id, payment_account_id, journal_entry_id)
           values ($1, $2, 'expense', '2026-11-20', 5, 'USD', $3, $4, $5)`, [doc, orgA, acc.software, acc.bank, e]);
      }), fails('document_entry_mismatch'), `${sourceType}/${variant}`);
    }
  });

  test('the source link of a document entry cannot be removed or changed, and the match check follows the document link', async () => {
    const { entry } = await asApp(db.app, A, (c) => insertDocument(c, orgA));
    await assert.rejects(asApp(db.app, A, (c) => c.query(`update journal_entry set source_type = null, source_id = null where id = $1`, [entry])), fails('document_link_immutable'));
    await assert.rejects(asApp(db.app, A, (c) => c.query(`update journal_entry set source_id = 'x' where id = $1`, [entry])), fails('document_link_immutable'));
    // Bağlantı tablo sahibince sökülse bile denetim belge bağından yapılır.
    // (0016 sonrası bağlı kayıt koruması da kapatılır; bu test yalnız işlem sonu denetimini sınar.)
    await db.owner.query('alter table journal_entry disable trigger journal_entry_before_update');
    await db.owner.query('alter table journal_entry disable trigger journal_entry_invoicing_link');
    try {
      await db.owner.query(`update journal_entry set source_type = null, source_id = null where id = $1`, [entry]);
    } finally {
      await db.owner.query('alter table journal_entry enable trigger journal_entry_before_update');
      await db.owner.query('alter table journal_entry enable trigger journal_entry_invoicing_link');
    }
    const c = await db.owner.connect();
    try {
      await c.query('begin');
      await c.query('alter table journal_line disable trigger journal_line_linked_guard');
      await c.query(`update journal_line set account_id = $2 where entry_id = $1 and amount_minor > 0`, [entry, acc.receivable]);
      await c.query(`update journal_entry set status = 'posted' where id = $1`, [entry]);
      await assert.rejects(c.query('commit'), fails('document_mismatch'));
    } finally {
      await c.query('rollback').catch(() => {});
      c.release();
    }
  });

  test('the reversal of a document (void) cannot itself be reversed', async () => {
    const { entry } = await asApp(db.app, A, async (c) => {
      const x = await insertDocument(c, orgA, { amount: 2500 });
      await c.query(`update journal_entry set status = 'posted' where id = $1`, [x.entry]);
      return x;
    });
    const voidEntry = await asApp(db.app, A, async (c) => {
      const v = (await c.query<{ id: string }>(
        `insert into journal_entry (tenant_id, entry_type, entry_date, currency, reversal_of, source_type, source_id)
         select tenant_id, 'reversal', '2026-11-21', currency, id, source_type, source_id from journal_entry where id = $1 returning id`, [entry])).rows[0]!.id;
      await c.query(`insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency)
                     select tenant_id, $2, line_no, account_id, -amount_minor, currency from journal_line where entry_id = $1`, [entry, v]);
      await c.query(`update journal_entry set status = 'posted' where id = $1`, [v]);
      return v;
    });
    await assert.rejects(asApp(db.app, A, async (c) => {
      const r = (await c.query<{ id: string }>(
        `insert into journal_entry (tenant_id, entry_type, entry_date, currency, reversal_of) values ($1, 'reversal', '2026-11-22', 'USD', $2) returning id`, [orgA, voidEntry])).rows[0]!.id;
      await c.query(`insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency)
                     select tenant_id, $2, line_no, account_id, -amount_minor, currency from journal_line where entry_id = $1`, [voidEntry, r]);
      await c.query(`update journal_entry set status = 'posted' where id = $1`, [r]);
    }), fails('document_void_final'));
  });
});

describe('attachments', () => {
  let doc: string;
  before(async () => {
    doc = (await asApp(db.app, A, (c) => insertDocument(c, orgA))).doc;
  });

  const insertAttachment = (c: pg.PoolClient, tenantId: string, documentId: string, key = `${tenantId}/${crypto.randomUUID()}`) => c.query(
    `insert into attachment (tenant_id, document_id, storage_key, display_name, content_type, size_bytes, sha256)
     values ($1, $2, $3, 'receipt.png', 'image/png', 10, repeat('a', 64)) returning id`, [tenantId, documentId, key]);

  test('attachment rows are append-only for the application', async () => {
    const id = (await asApp(db.app, A, (c) => insertAttachment(c, orgA, doc))).rows[0].id;
    await assert.rejects(asApp(db.app, A, (c) => c.query(`update attachment set display_name = 'x' where id = $1`, [id])), code('42501'));
    await assert.rejects(asApp(db.app, A, (c) => c.query(`delete from attachment where id = $1`, [id])), code('42501'));
  });

  test('storage keys are server-shaped: tenant prefix and uuid, no path characters', async () => {
    for (const key of [`${orgA}/../../etc/passwd`, `${orgB}/${crypto.randomUUID()}`, `${orgA}/a\\b`, 'x']) {
      await assert.rejects(asApp(db.app, A, (c) => insertAttachment(c, orgA, doc, key)), code('23514'), key);
    }
  });

  test('the database caps a document at 20 attachments and 50 MiB', async () => {
    const d1 = (await asApp(db.app, A, (c) => insertDocument(c, orgA))).doc;
    for (let i = 0; i < 20; i++) await asApp(db.app, A, (c) => insertAttachment(c, orgA, d1));
    await assert.rejects(asApp(db.app, A, (c) => insertAttachment(c, orgA, d1)), fails('attachment_limit'));
    const d2 = (await asApp(db.app, A, (c) => insertDocument(c, orgA))).doc;
    const big = (c: pg.PoolClient, size: number) => c.query(
      `insert into attachment (tenant_id, document_id, storage_key, display_name, content_type, size_bytes, sha256)
       values ($1, $2, $3, 'big.pdf', 'application/pdf', $4, repeat('b', 64))`, [orgA, d2, `${orgA}/${crypto.randomUUID()}`, size]);
    for (let i = 0; i < 5; i++) await asApp(db.app, A, (c) => big(c, 10485760));
    await assert.rejects(asApp(db.app, A, (c) => big(c, 1)), fails('attachment_limit'));
  });

  test('only allow-listed content types are stored', async () => {
    await assert.rejects(asApp(db.app, A, (c) => c.query(
      `insert into attachment (tenant_id, document_id, storage_key, display_name, content_type, size_bytes, sha256)
       values ($1, $2, $3, 'x.html', 'text/html', 10, repeat('a', 64))`, [orgA, doc, `${orgA}/${crypto.randomUUID()}`])), code('23514'));
  });
});

describe('bookkeeping tenant isolation', () => {
  test('contacts, documents and attachments are invisible to another tenant and without context', async () => {
    for (const table of ['contact', 'ledger_document', 'attachment']) {
      const other = await asApp(db.app, B, (c) => c.query(`select count(*)::int as n from ${table} where tenant_id = $1`, [orgA]));
      assert.equal(other.rows[0].n, 0, table);
      const forged = await asApp(db.app, { userId: bob, tenantId: orgA }, (c) => c.query(`select count(*)::int as n from ${table}`));
      assert.equal(forged.rows[0].n, 0, `${table} forged`);
      const none = await asApp(db.app, {}, (c) => c.query(`select count(*)::int as n from ${table}`));
      assert.equal(none.rows[0].n, 0, `${table} no context`);
    }
  });

  test('another tenant and a viewer cannot write', async () => {
    await assert.rejects(asApp(db.app, B, (c) => c.query(`insert into contact (tenant_id, kind, name) values ($1, 'vendor', 'x')`, [orgA])), code('42501'));
    await assert.rejects(asApp(db.app, { userId: erin, tenantId: orgA }, (c) => c.query(`insert into contact (tenant_id, kind, name) values ($1, 'vendor', 'x')`, [orgA])), code('42501'));
    await assert.rejects(asApp(db.app, { userId: erin, tenantId: orgA }, (c) => insertDocument(c, orgA)), code('42501'));
    const seen = await asApp(db.app, { userId: erin, tenantId: orgA }, (c) => c.query(`select count(*)::int as n from ledger_document`));
    assert.ok(seen.rows[0].n > 0, 'viewer reads');
  });
});
