// Muhasebe kuralları — veritabanı katmanı (ACCOUNTING_RULES.md M2 sütunu: A1, A2, A5–A13).
// Uygulama kodu hata yapsa bile bu kuralları veritabanı zorlar; testler yalnız SQL ile konuşur.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type pg from 'pg';
import { currencyExponent, supportedCurrencies } from '@accrora/core';
import { addMember, asApp, createOrg, createTestDatabase, insertUser, type Context, type TestDatabase } from './helpers/db.ts';

let db: TestDatabase;
let alice: string; // A sahibi
let dave: string; // A yöneticisi (onaylayıcı)
let carol: string; // A muhasebecisi
let erin: string; // A görüntüleyici
let bob: string; // B sahibi
let orgA: string;
let orgB: string;
let A: Context;
let B: Context;
const acc: Record<string, string> = {};
let bCash: string;

const fails = (message: string) => (e: unknown) => (e as { message?: string }).message === message;
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;

interface EntryOptions {
  date?: string;
  type?: 'standard' | 'opening' | 'reversal';
  reversalOf?: string;
  key?: string;
  source?: [string, string];
  description?: string;
  currency?: string;
}

async function insertEntry(c: pg.PoolClient, tenantId: string, o: EntryOptions = {}): Promise<string> {
  const r = await c.query<{ id: string }>(
    `insert into journal_entry (tenant_id, entry_type, entry_date, currency, description, reversal_of, idempotency_key, source_type, source_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
    [tenantId, o.type ?? 'standard', o.date ?? '2026-11-20', o.currency ?? 'USD', o.description ?? '',
      o.reversalOf ?? null, o.key ?? null, o.source?.[0] ?? null, o.source?.[1] ?? null],
  );
  return r.rows[0]!.id;
}

async function insertLines(c: pg.PoolClient, tenantId: string, entryId: string, lines: [string, bigint | number | string][], currency = 'USD') {
  let n = 1;
  for (const [accountId, minor] of lines) {
    await c.query(
      `insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) values ($1, $2, $3, $4, $5, $6)`,
      [tenantId, entryId, n++, accountId, String(minor), currency],
    );
  }
}

const post = (c: pg.PoolClient, entryId: string) => c.query(`update journal_entry set status = 'posted' where id = $1`, [entryId]);

/** Taslak + satırlar + kesinleştirme, tek işlemde. */
async function postEntry(ctx: Context, lines: [string, bigint | number | string][], o: EntryOptions = {}): Promise<string> {
  return asApp(db.app, ctx, async (c) => {
    const id = await insertEntry(c, ctx.tenantId!, o);
    await insertLines(c, ctx.tenantId!, id, lines, o.currency);
    await post(c, id);
    return id;
  });
}

async function createAccount(ctx: Context, code: string, type: string, subtype: string, isContra = false): Promise<string> {
  return asApp(db.app, ctx, async (c) => {
    const r = await c.query<{ id: string }>(
      `insert into account (tenant_id, code, name, type, subtype, is_contra) values ($1, $2, $3, $4, $5, $6) returning id`,
      [ctx.tenantId, code, `Account ${code}`, type, subtype, isContra],
    );
    return r.rows[0]!.id;
  });
}

before(async () => {
  db = await createTestDatabase();
  alice = await insertUser(db, 'alice@l.test');
  dave = await insertUser(db, 'dave@l.test');
  carol = await insertUser(db, 'carol@l.test');
  erin = await insertUser(db, 'erin@l.test');
  bob = await insertUser(db, 'bob@l.test');
  orgA = await createOrg(db, alice, 'Ledger A');
  orgB = await createOrg(db, bob, 'Ledger B');
  await addMember(db, alice, orgA, dave, 'dave@l.test', 'admin');
  await addMember(db, alice, orgA, carol, 'carol@l.test', 'accountant');
  await addMember(db, alice, orgA, erin, 'erin@l.test', 'viewer');
  A = { userId: alice, tenantId: orgA };
  B = { userId: bob, tenantId: orgB };
  acc.cash = await createAccount(A, '1000', 'asset', 'cash_bank');
  acc.bank = await createAccount(A, '1010', 'asset', 'cash_bank');
  acc.revenue = await createAccount(A, '4000', 'income', 'sales');
  acc.expense = await createAccount(A, '6000', 'expense', 'software');
  acc.opening = await createAccount(A, '3900', 'equity', 'opening_balance');
  acc.current = await createAccount(A, '3200', 'equity', 'current_earnings');
  bCash = await createAccount(B, '1000', 'asset', 'cash_bank');
});

after(async () => {
  await db?.close();
});

describe('A1 integer minor units', () => {
  test('A1 amounts are stored as bigint minor units', async () => {
    const r = await db.owner.query(
      `select data_type from information_schema.columns where table_name = 'journal_line' and column_name = 'amount_minor'`);
    assert.equal(r.rows[0].data_type, 'bigint');
  });

  test('A1 a fractional amount is rejected by the database', async () => {
    await assert.rejects(asApp(db.app, A, async (c) => {
      const id = await insertEntry(c, orgA);
      await insertLines(c, orgA, id, [[acc.cash!, '10.5'], [acc.revenue!, '-10.5']]);
    }), code('22P02'));
  });

  test('A1 amounts beyond 2^53 keep every unit', async () => {
    const big = 9007199254740993n; // 2^53 + 1: kayan noktada kaybolur
    const id = await postEntry(A, [[acc.cash!, big], [acc.revenue!, -big]], { description: 'big' });
    const r = await db.owner.query(`select amount_minor::text as m from journal_line where entry_id = $1 order by line_no`, [id]);
    assert.deepEqual(r.rows.map((x) => x.m), [big.toString(), (-big).toString()]);
  });
});

describe('A2 currency precision', () => {
  test('A2 the currency table carries the decimal places of every currency the core supports', async () => {
    const r = await db.owner.query(`select code, minor_units from currency order by code`);
    assert.deepEqual(r.rows.map((x) => x.code), [...supportedCurrencies]);
    for (const row of r.rows) assert.equal(row.minor_units, currencyExponent(row.code), row.code);
  });

  test('A2 an entry must be in the organization base currency', async () => {
    await assert.rejects(asApp(db.app, A, (c) => insertEntry(c, orgA, { currency: 'EUR' })), code('23503'));
  });

  test('A2 a line must be in the currency of its entry', async () => {
    await assert.rejects(asApp(db.app, A, async (c) => {
      const id = await insertEntry(c, orgA);
      await insertLines(c, orgA, id, [[acc.cash!, 100]], 'EUR');
    }), code('23503'));
  });
});

describe('A5 A6 A7 balance', () => {
  test('A5 a posted entry needs at least two lines', async () => {
    await assert.rejects(postEntry(A, [[acc.cash!, 0n + 100n]]), fails('entry_too_few_lines'));
  });

  test('A5 a draft may have fewer lines while it is being edited', async () => {
    const id = await asApp(db.app, A, async (c) => {
      const id = await insertEntry(c, orgA, { description: 'one-line draft' });
      await insertLines(c, orgA, id, [[acc.cash!, 100]]);
      return id;
    });
    assert.ok(id);
  });

  test('A6 a zero amount line is rejected', async () => {
    await assert.rejects(asApp(db.app, A, async (c) => {
      const id = await insertEntry(c, orgA);
      await insertLines(c, orgA, id, [[acc.cash!, 0]]);
    }), code('23514'));
  });

  test('A6 debits are positive and credits negative: two debits do not balance', async () => {
    await assert.rejects(postEntry(A, [[acc.cash!, 100], [acc.expense!, 100]]), fails('entry_unbalanced'));
    const ok = await postEntry(A, [[acc.expense!, 100], [acc.cash!, -100]], { description: 'debit expense, credit cash' });
    assert.ok(ok);
  });

  test('A7 the lines must sum to exactly zero, with no tolerance', async () => {
    await assert.rejects(postEntry(A, [[acc.cash!, 10001], [acc.revenue!, -10000]]), fails('entry_unbalanced'));
  });

  test('A7 the balance check is deferred to commit and runs even when constraints are set immediate', async () => {
    await assert.rejects(asApp(db.app, A, async (c) => {
      await c.query('set constraints all immediate');
      const id = await insertEntry(c, orgA);
      await insertLines(c, orgA, id, [[acc.cash!, 5], [acc.revenue!, -4]]);
      await post(c, id);
    }), fails('entry_unbalanced'));
  });
});

describe('A8 posted entries are immutable', () => {
  let posted: string;
  before(async () => {
    posted = await postEntry(A, [[acc.cash!, 2500], [acc.revenue!, -2500]], { description: 'sale', source: ['invoice', 'INV-1'] });
  });

  test('A8 a posted entry cannot be changed or deleted by the application', async () => {
    await assert.rejects(asApp(db.app, A, (c) => c.query(`update journal_entry set description = 'x' where id = $1`, [posted])), fails('posted_entry_immutable'));
    await assert.rejects(asApp(db.app, A, (c) => c.query(`update journal_entry set status = 'draft' where id = $1`, [posted])), fails('posted_entry_immutable'));
    await assert.rejects(asApp(db.app, A, (c) => c.query(`delete from journal_entry where id = $1`, [posted])), fails('posted_entry_immutable'));
  });

  test('A8 lines of a posted entry cannot be added, changed or deleted', async () => {
    await assert.rejects(asApp(db.app, A, (c) => c.query(`update journal_line set amount_minor = 1 where entry_id = $1`, [posted])), fails('posted_entry_immutable'));
    await assert.rejects(asApp(db.app, A, (c) => c.query(`delete from journal_line where entry_id = $1`, [posted])), fails('posted_entry_immutable'));
    await assert.rejects(asApp(db.app, A, (c) => insertLines(c, orgA, posted, [[acc.cash!, 1]])), fails('posted_entry_immutable'));
  });

  test('A8 the table owner cannot change, delete or truncate posted history either', async () => {
    await assert.rejects(db.owner.query(`update journal_entry set description = 'x' where id = $1`, [posted]), fails('posted_entry_immutable'));
    await assert.rejects(db.owner.query(`delete from journal_line where entry_id = $1`, [posted]), fails('posted_entry_immutable'));
    await assert.rejects(db.owner.query(`truncate journal_line`), fails('ledger_is_append_only'));
    await assert.rejects(db.owner.query(`truncate journal_entry cascade`), fails('ledger_is_append_only'));
  });

  test('A8 an entry cannot be inserted directly as posted', async () => {
    await assert.rejects(asApp(db.app, A, (c) => c.query(
      `insert into journal_entry (tenant_id, entry_date, currency, status) values ($1, '2026-11-20', 'USD', 'posted')`, [orgA])),
      fails('entry_must_start_as_draft'));
  });

  test('A8 a correction is a reversal that mirrors the original and nets it to zero', async () => {
    const rev = await postEntry(A, [[acc.cash!, -2500], [acc.revenue!, 2500]], { type: 'reversal', reversalOf: posted, date: '2026-11-21' });
    const r = await db.owner.query(
      `select account_id, sum(amount_minor)::text as s from journal_line where entry_id in ($1, $2) group by account_id`, [posted, rev]);
    for (const row of r.rows) assert.equal(row.s, '0');
  });

  test('A8 a reversal must mirror the original lines exactly', async () => {
    const other = await postEntry(A, [[acc.cash!, 700], [acc.revenue!, -700]], { description: 'to mirror' });
    await assert.rejects(postEntry(A, [[acc.cash!, -600], [acc.revenue!, 600]], { type: 'reversal', reversalOf: other }), fails('reversal_mismatch'));
    await assert.rejects(postEntry(A, [[acc.bank!, -700], [acc.revenue!, 700]], { type: 'reversal', reversalOf: other }), fails('reversal_mismatch'));
  });

  test('A8 only a posted entry can be reversed, once, and not before its date', async () => {
    const draft = await asApp(db.app, A, async (c) => {
      const id = await insertEntry(c, orgA, { description: 'draft to reverse' });
      await insertLines(c, orgA, id, [[acc.cash!, 300], [acc.revenue!, -300]]);
      return id;
    });
    await assert.rejects(postEntry(A, [[acc.cash!, -300], [acc.revenue!, 300]], { type: 'reversal', reversalOf: draft }), fails('reversal_of_unposted'));
    const p = await postEntry(A, [[acc.cash!, 400], [acc.revenue!, -400]], { date: '2026-11-22' });
    await assert.rejects(postEntry(A, [[acc.cash!, -400], [acc.revenue!, 400]], { type: 'reversal', reversalOf: p, date: '2026-11-21' }), fails('reversal_before_original'));
    await postEntry(A, [[acc.cash!, -400], [acc.revenue!, 400]], { type: 'reversal', reversalOf: p, date: '2026-11-22' });
    await assert.rejects(postEntry(A, [[acc.cash!, -400], [acc.revenue!, 400]], { type: 'reversal', reversalOf: p, date: '2026-11-23' }), code('23505'));
  });
});

describe('A9 atomic posting', () => {
  test('A9 a failure in any line leaves no entry and no lines', async () => {
    await assert.rejects(asApp(db.app, A, async (c) => {
      const id = await insertEntry(c, orgA, { description: 'atomic-1' });
      await insertLines(c, orgA, id, [[acc.cash!, 100], [bCash, -100]]); // başka kiracının hesabı
      await post(c, id);
    }));
    const r = await db.owner.query(`select count(*)::int as n from journal_entry where description = 'atomic-1'`);
    assert.equal(r.rows[0].n, 0);
  });

  test('A9 an unbalanced entry rejected at commit leaves nothing behind', async () => {
    await assert.rejects(postEntry(A, [[acc.cash!, 100], [acc.revenue!, -99]], { description: 'atomic-2' }));
    const r = await db.owner.query(
      `select (select count(*) from journal_entry where description = 'atomic-2')::int as e,
              (select count(*) from journal_line l where not exists (select 1 from journal_entry j where j.id = l.entry_id))::int as orphans`);
    assert.deepEqual(r.rows[0], { e: 0, orphans: 0 });
  });
});

describe('A10 period lock', () => {
  test('A10 nothing can be posted on or before the lock date', async () => {
    await asApp(db.app, A, (c) => c.query(`update ledger_settings set locked_through = '2026-10-31' where tenant_id = $1`, [orgA]));
    await assert.rejects(postEntry(A, [[acc.cash!, 1], [acc.revenue!, -1]], { date: '2026-10-31' }), fails('period_locked'));
    await assert.rejects(postEntry(A, [[acc.cash!, 1], [acc.revenue!, -1]], { date: '2026-01-15' }), fails('period_locked'));
    assert.ok(await postEntry(A, [[acc.cash!, 1], [acc.revenue!, -1]], { date: '2026-11-01' }));
  });

  test('A10 locking is recorded in the audit log by the database', async () => {
    const r = await db.owner.query(
      `select actor_user_id, metadata from audit_log where tenant_id = $1 and action = 'period.locked' order by id desc limit 1`, [orgA]);
    assert.equal(r.rows[0].actor_user_id, alice);
    assert.equal(r.rows[0].metadata.lockedThrough, '2026-10-31');
  });

  test('A10 reopening requires a reason and leaves an audit record', async () => {
    await assert.rejects(asApp(db.app, A, (c) =>
      c.query(`update ledger_settings set locked_through = '2026-09-30' where tenant_id = $1`, [orgA])), fails('reopen_reason_required'));
    await asApp(db.app, A, (c) => c.query(
      `update ledger_settings set locked_through = '2026-09-30', lock_change_reason = 'late supplier invoice' where tenant_id = $1`, [orgA]));
    const r = await db.owner.query(
      `select actor_user_id, metadata from audit_log where tenant_id = $1 and action = 'period.reopened' order by id desc limit 1`, [orgA]);
    assert.equal(r.rows[0].actor_user_id, alice);
    assert.deepEqual(r.rows[0].metadata, { from: '2026-10-31', to: '2026-09-30', reason: 'late supplier invoice' });
    // Gerekçe bir kez kullanılır: sonraki açma yeniden gerekçe ister.
    await assert.rejects(asApp(db.app, A, (c) =>
      c.query(`update ledger_settings set locked_through = null where tenant_id = $1`, [orgA])), fails('reopen_reason_required'));
  });

  test('A10 a reversal cannot be posted into a locked period', async () => {
    const p = await postEntry(A, [[acc.cash!, 50], [acc.revenue!, -50]], { date: '2026-11-02' });
    await asApp(db.app, A, (c) => c.query(`update ledger_settings set locked_through = '2026-11-05' where tenant_id = $1`, [orgA]));
    await assert.rejects(postEntry(A, [[acc.cash!, -50], [acc.revenue!, 50]], { type: 'reversal', reversalOf: p, date: '2026-11-03' }), fails('period_locked'));
  });

  test('A10 only owners and admins can move the lock date', async () => {
    const r = await asApp(db.app, { userId: carol, tenantId: orgA }, (c) =>
      c.query(`update ledger_settings set locked_through = '2026-11-10' where tenant_id = $1`, [orgA]));
    assert.equal(r.rowCount, 0);
  });
});

describe('A11 idempotency', () => {
  test('A11 the same idempotency key cannot produce a second entry', async () => {
    await postEntry(A, [[acc.cash!, 10], [acc.revenue!, -10]], { key: 'import-row-1', date: '2026-11-20' });
    await assert.rejects(postEntry(A, [[acc.cash!, 10], [acc.revenue!, -10]], { key: 'import-row-1', date: '2026-11-20' }), code('23505'));
    const r = await db.owner.query(`select count(*)::int as n from journal_entry where tenant_id = $1 and idempotency_key = 'import-row-1'`, [orgA]);
    assert.equal(r.rows[0].n, 1);
  });

  test('A11 keys are scoped to the tenant', async () => {
    assert.ok(await postEntry(B, [[bCash, 10], [await createAccount(B, '4000', 'income', 'sales'), -10]], { key: 'import-row-1' }));
  });
});

describe('A12 accounts with history', () => {
  test('A12 an account with history cannot be deleted, an unused one can', async () => {
    await assert.rejects(asApp(db.app, A, (c) => c.query(`delete from account where id = $1`, [acc.cash])), fails('account_has_history'));
    await assert.rejects(db.owner.query(`delete from account where id = $1`, [acc.cash]), fails('account_has_history'));
    const unused = await createAccount(A, '9999', 'expense', 'other_expense');
    const r = await asApp(db.app, A, (c) => c.query(`delete from account where id = $1`, [unused]));
    assert.equal(r.rowCount, 1);
  });

  test('A12 an archived account cannot receive new lines or be posted to', async () => {
    const old = await createAccount(A, '6100', 'expense', 'marketing');
    const draft = await asApp(db.app, A, async (c) => {
      const id = await insertEntry(c, orgA, { description: 'uses soon-archived account' });
      await insertLines(c, orgA, id, [[old, 80], [acc.cash!, -80]]);
      return id;
    });
    await asApp(db.app, A, (c) => c.query(`update account set status = 'archived' where id = $1`, [old]));
    await assert.rejects(asApp(db.app, A, (c) => post(c, draft)), fails('account_archived'));
    await assert.rejects(asApp(db.app, A, async (c) => {
      const id = await insertEntry(c, orgA);
      await insertLines(c, orgA, id, [[old, 1]]);
    }), fails('account_archived'));
  });

  test('A12 the type of an account with history cannot change', async () => {
    await assert.rejects(asApp(db.app, A, (c) =>
      c.query(`update account set type = 'expense', subtype = 'other_expense' where id = $1`, [acc.revenue])), fails('account_type_locked'));
  });

  test('A12 subtype must belong to the type and normal balance follows type and contra flag', async () => {
    await assert.rejects(createAccount(A, '1500', 'asset', 'sales'), code('23514'));
    const contra = await createAccount(A, '4900', 'income', 'contra_revenue', true);
    const r = await db.owner.query(`select normal_balance from account where id in ($1, $2) order by code`, [acc.revenue, contra]);
    assert.deepEqual(r.rows.map((x) => x.normal_balance), ['credit', 'debit']);
  });

  test('A12 the current period earnings account is computed and cannot be posted to', async () => {
    await assert.rejects(postEntry(A, [[acc.current!, 5], [acc.cash!, -5]], { date: '2026-11-25' }), fails('current_earnings_not_postable'));
  });
});

describe('A13 source document link', () => {
  test('A13 the source link is stored, required in pairs and frozen once posted', async () => {
    const id = await postEntry(A, [[acc.cash!, 900], [acc.revenue!, -900]], { source: ['invoice', 'INV-42'], date: '2026-11-25' });
    const r = await db.owner.query(`select source_type, source_id from journal_entry where id = $1`, [id]);
    assert.deepEqual(r.rows[0], { source_type: 'invoice', source_id: 'INV-42' });
    await assert.rejects(asApp(db.app, A, (c) => c.query(`update journal_entry set source_id = 'INV-43' where id = $1`, [id])), fails('posted_entry_immutable'));
    await assert.rejects(asApp(db.app, A, (c) => insertEntry(c, orgA, { source: ['invoice', ''] })), code('23514'));
  });

  test('A13 a reversal stays linked to its original and the original cannot disappear', async () => {
    const id = await postEntry(A, [[acc.cash!, 1200], [acc.revenue!, -1200]], { source: ['invoice', 'INV-77'], date: '2026-11-25' });
    const rev = await postEntry(A, [[acc.cash!, -1200], [acc.revenue!, 1200]], { type: 'reversal', reversalOf: id, date: '2026-11-26' });
    const r = await db.owner.query(`select reversal_of from journal_entry where id = $1`, [rev]);
    assert.equal(r.rows[0].reversal_of, id);
    await assert.rejects(db.owner.query(`delete from journal_entry where id = $1`, [id]), fails('posted_entry_immutable'));
    await assert.rejects(asApp(db.app, A, (c) => insertEntry(c, orgA, { type: 'reversal' })), code('23514'));
  });
});

describe('posting workflow', () => {
  test('posted entries get gap-free sequential numbers per tenant; drafts get none', async () => {
    const draft = await asApp(db.app, A, async (c) => insertEntry(c, orgA, { description: 'numberless' }));
    const r = await db.owner.query(`select entry_number from journal_entry where id = $1`, [draft]);
    assert.equal(r.rows[0].entry_number, null);
    const nums = await db.owner.query(
      `select entry_number::int as n from journal_entry where tenant_id = $1 and status = 'posted' order by entry_number`, [orgA]);
    nums.rows.forEach((row, i) => assert.equal(row.n, i + 1));
  });

  test('the database records who created and who posted, not the client', async () => {
    const id = await postEntry({ userId: carol, tenantId: orgA }, [[acc.cash!, 3], [acc.revenue!, -3]], { date: '2026-11-25' });
    const r = await db.owner.query(`select created_by, posted_by, posted_at is not null as p from journal_entry where id = $1`, [id]);
    assert.deepEqual(r.rows[0], { created_by: carol, posted_by: carol, p: true });
  });

  test('with approval required, a draft must be approved by an owner or admin other than its author', async () => {
    await asApp(db.app, A, (c) => c.query(`update ledger_settings set require_approval = true where tenant_id = $1`, [orgA]));
    const carolCtx = { userId: carol, tenantId: orgA };
    await assert.rejects(postEntry(carolCtx, [[acc.cash!, 7], [acc.revenue!, -7]], { date: '2026-11-25' }), fails('approval_required'));
    const id = await asApp(db.app, carolCtx, async (c) => {
      const id = await insertEntry(c, orgA, { date: '2026-11-25', description: 'needs approval' });
      await insertLines(c, orgA, id, [[acc.cash!, 7], [acc.revenue!, -7]]);
      await c.query(`update journal_entry set status = 'pending_approval' where id = $1`, [id]);
      return id;
    });
    const approve = (ctx: Context) => asApp(db.app, ctx, (c) => c.query(`update journal_entry set status = 'approved' where id = $1`, [id]));
    await assert.rejects(approve(carolCtx), fails('approval_forbidden'));
    await assert.rejects(asApp(db.app, carolCtx, (c) => insertLines(c, orgA, id, [[acc.cash!, 1]])), fails('entry_not_editable'));
    await approve({ userId: dave, tenantId: orgA });
    await asApp(db.app, carolCtx, (c) => post(c, id));
    const r = await db.owner.query(`select status, approved_by from journal_entry where id = $1`, [id]);
    assert.deepEqual(r.rows[0], { status: 'posted', approved_by: dave });
    await asApp(db.app, A, (c) => c.query(`update ledger_settings set require_approval = false where tenant_id = $1`, [orgA]));
  });

  test('an author cannot approve their own entry, even as owner', async () => {
    await asApp(db.app, A, (c) => c.query(`update ledger_settings set require_approval = true where tenant_id = $1`, [orgA]));
    const id = await asApp(db.app, A, async (c) => {
      const id = await insertEntry(c, orgA, { date: '2026-11-25' });
      await insertLines(c, orgA, id, [[acc.cash!, 8], [acc.revenue!, -8]]);
      await c.query(`update journal_entry set status = 'pending_approval' where id = $1`, [id]);
      return id;
    });
    await assert.rejects(asApp(db.app, A, (c) => c.query(`update journal_entry set status = 'approved' where id = $1`, [id])), fails('approver_must_differ'));
    await asApp(db.app, A, (c) => c.query(`update ledger_settings set require_approval = false where tenant_id = $1`, [orgA]));
  });

  test('opening balances use only balance sheet accounts', async () => {
    await assert.rejects(postEntry(A, [[acc.expense!, 100], [acc.opening!, -100]], { type: 'opening', date: '2026-11-25' }), fails('opening_balance_accounts'));
    assert.ok(await postEntry(A, [[acc.bank!, 100000], [acc.opening!, -100000]], { type: 'opening', date: '2026-11-25' }));
  });
});

describe('review fixes (M2 verification)', () => {
  test('A12 the subtype of an account with history cannot change, even to current earnings', async () => {
    const retained = await createAccount(A, '3150', 'equity', 'retained_earnings');
    await postEntry(A, [[retained, -500], [acc.cash!, 500]], { date: '2026-11-26', description: 'retained' });
    await assert.rejects(asApp(db.app, A, (c) =>
      c.query(`update account set subtype = 'current_earnings' where id = $1`, [retained])), fails('account_subtype_locked'));
    await assert.rejects(db.owner.query(`update account set subtype = 'owner_equity' where id = $1`, [retained]), fails('account_subtype_locked'));
    // Geçmişi olmayan hesapta alt tür değişebilir.
    const fresh = await createAccount(A, '3160', 'equity', 'retained_earnings');
    const r = await asApp(db.app, A, (c) => c.query(`update account set subtype = 'owner_equity' where id = $1`, [fresh]));
    assert.equal(r.rowCount, 1);
  });

  async function approvalDraft(author: Context): Promise<string> {
    await asApp(db.app, A, (c) => c.query(`update ledger_settings set require_approval = true where tenant_id = $1`, [orgA]));
    return asApp(db.app, author, async (c) => {
      const id = await insertEntry(c, orgA, { date: '2026-11-26', description: 'four eyes' });
      await insertLines(c, orgA, id, [[acc.cash!, 10], [acc.revenue!, -10]]);
      return id;
    });
  }
  const daveCtx = () => ({ userId: dave, tenantId: orgA });
  const approve = (ctx: Context, id: string) => asApp(db.app, ctx, (c) => c.query(`update journal_entry set status = 'approved' where id = $1`, [id]));
  const submit = (ctx: Context, id: string) => asApp(db.app, ctx, (c) => c.query(`update journal_entry set status = 'pending_approval' where id = $1`, [id]));
  const approvalOff = () => asApp(db.app, A, (c) => c.query(`update ledger_settings set require_approval = false where tenant_id = $1`, [orgA]));

  test('four eyes: whoever changed the lines cannot approve', async (t) => {
    t.after(approvalOff);
    const id = await approvalDraft({ userId: carol, tenantId: orgA });
    await asApp(db.app, daveCtx(), (c) => c.query(`update journal_line set amount_minor = amount_minor * 9999 where entry_id = $1`, [id]));
    await submit({ userId: carol, tenantId: orgA }, id); // gönderen yazar: yalnız satır düzenlemesi engellemeli
    await assert.rejects(approve(daveCtx(), id), fails('approver_must_differ'));
    await approve(A, id); // ne yazan ne düzenleyen
    await approvalOff();
  });

  test('four eyes: whoever edited the header or submitted cannot approve', async (t) => {
    t.after(approvalOff);
    const edited = await approvalDraft({ userId: carol, tenantId: orgA });
    await asApp(db.app, daveCtx(), (c) => c.query(`update journal_entry set description = 'changed by dave' where id = $1`, [edited]));
    await submit({ userId: carol, tenantId: orgA }, edited);
    await assert.rejects(approve(daveCtx(), edited), fails('approver_must_differ'));
    const submitted = await approvalDraft({ userId: carol, tenantId: orgA });
    await submit(daveCtx(), submitted);
    await assert.rejects(approve(daveCtx(), submitted), fails('approver_must_differ'));
    const added = await approvalDraft({ userId: carol, tenantId: orgA });
    await asApp(db.app, daveCtx(), async (c) => {
      await c.query(`insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) values ($1, $2, 3, $3, 1, 'USD')`, [orgA, added, acc.bank]);
      await c.query(`delete from journal_line where entry_id = $1 and line_no = 3`, [added]);
    });
    await submit({ userId: carol, tenantId: orgA }, added);
    await assert.rejects(approve(daveCtx(), added), fails('approver_must_differ'));
    await approvalOff();
  });

  test('A1 an amount beyond the int64 range is rejected', async () => {
    await assert.rejects(asApp(db.app, A, async (c) => {
      const id = await insertEntry(c, orgA);
      await insertLines(c, orgA, id, [[acc.cash!, '9223372036854775808']]);
    }), code('22003'));
  });

  test('A1 entry and account totals beyond int64 are computed exactly', async () => {
    const max = 9223372036854775807n;
    await postEntry(A, [[acc.bank!, max], [acc.bank!, max], [acc.revenue!, -max], [acc.revenue!, -max]], { date: '2026-11-26', description: 'huge' });
    const r = await db.owner.query(`select sum(amount_minor)::text as s from journal_line where account_id = $1 and amount_minor = $2`, [acc.bank, max.toString()]);
    assert.equal(r.rows[0].s, (2n * max).toString());
  });

  test('entry dates outside 1900–2200 are rejected', async () => {
    for (const date of ['1899-12-31', '2201-01-01']) {
      await assert.rejects(asApp(db.app, A, (c) => insertEntry(c, orgA, { date })), code('23514'), date);
    }
  });

  test('a reversal may use an archived account, a new standard entry may not', async () => {
    const old = await createAccount(A, '6800', 'expense', 'other_expense');
    const original = await postEntry(A, [[old, 300], [acc.cash!, -300]], { date: '2026-11-26' });
    await asApp(db.app, A, (c) => c.query(`update account set status = 'archived' where id = $1`, [old]));
    await assert.rejects(postEntry(A, [[old, 1], [acc.cash!, -1]], { date: '2026-11-26' }), fails('account_archived'));
    const rev = await postEntry(A, [[old, -300], [acc.cash!, 300]], { type: 'reversal', reversalOf: original, date: '2026-11-27' });
    assert.ok(rev);
  });

  test('a reversal draft on an archived account that no longer mirrors the original cannot be posted', async () => {
    const old = await createAccount(A, '6810', 'expense', 'other_expense');
    const original = await postEntry(A, [[old, 400], [acc.cash!, -400]], { date: '2026-11-26' });
    await asApp(db.app, A, (c) => c.query(`update account set status = 'archived' where id = $1`, [old]));
    const draft = await asApp(db.app, A, async (c) => {
      const id = await insertEntry(c, orgA, { type: 'reversal', reversalOf: original, date: '2026-11-27' });
      await insertLines(c, orgA, id, [[old, -400], [acc.cash!, 400]]);
      return id;
    });
    // Taslak düzenlenip ayna olmaktan çıkar: arşivli hesaba fazladan tutar.
    await asApp(db.app, A, (c) => c.query(
      `update journal_line set amount_minor = -900 where entry_id = $1 and account_id = $2`, [draft, old]));
    await asApp(db.app, A, (c) => c.query(
      `update journal_line set amount_minor = 900 where entry_id = $1 and account_id = $2`, [draft, acc.cash]));
    await assert.rejects(asApp(db.app, A, (c) => post(c, draft)), fails('reversal_mismatch'));
    // Arşivli hesaba normal (ters olmayan) taslak satırı hiç eklenemez.
    await assert.rejects(asApp(db.app, A, async (c) => {
      const id = await insertEntry(c, orgA);
      await insertLines(c, orgA, id, [[old, 1]]);
    }), fails('account_archived'));
  });
});

describe('ledger tenant isolation', () => {
  test('every ledger table is invisible to another tenant and without context', async () => {
    for (const table of ['account', 'journal_entry', 'journal_line', 'ledger_settings']) {
      const other = await asApp(db.app, B, (c) => c.query(`select count(*)::int as n from ${table} where tenant_id = $1`, [orgA]));
      assert.equal(other.rows[0].n, 0, table);
      const crossCtx = await asApp(db.app, { userId: bob, tenantId: orgA }, (c) => c.query(`select count(*)::int as n from ${table}`));
      assert.equal(crossCtx.rows[0].n, 0, `${table} with forged tenant`);
      const none = await asApp(db.app, {}, (c) => c.query(`select count(*)::int as n from ${table}`));
      assert.equal(none.rows[0].n, 0, `${table} without context`);
    }
  });

  test('another tenant cannot write accounts or entries into tenant A', async () => {
    await assert.rejects(asApp(db.app, B, (c) => c.query(
      `insert into account (tenant_id, code, name, type, subtype) values ($1, 'X1', 'x', 'asset', 'cash_bank')`, [orgA])), code('42501'));
    await assert.rejects(asApp(db.app, B, (c) => insertEntry(c, orgA)), code('42501'));
    const r = await asApp(db.app, { userId: bob, tenantId: orgA }, (c) => c.query(`update account set name = 'pwned' where tenant_id = $1`, [orgA]));
    assert.equal(r.rowCount, 0);
  });

  test('a line can only reference an account of the same tenant, even for the table owner', async () => {
    const id = await asApp(db.app, A, (c) => insertEntry(c, orgA, { description: 'cross-account' }));
    await assert.rejects(db.owner.query(
      `insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) values ($1, $2, 1, $3, 5, 'USD')`,
      [orgA, id, bCash]), code('23503'));
  });

  test('viewers and members can read the ledger but not write it', async () => {
    const viewer = { userId: erin, tenantId: orgA };
    const seen = await asApp(db.app, viewer, (c) => c.query(`select count(*)::int as n from journal_entry`));
    assert.ok(seen.rows[0].n > 0);
    await assert.rejects(asApp(db.app, viewer, (c) => insertEntry(c, orgA)), code('42501'));
    await assert.rejects(asApp(db.app, viewer, (c) => c.query(
      `insert into account (tenant_id, code, name, type, subtype) values ($1, 'V1', 'v', 'asset', 'cash_bank')`, [orgA])), code('42501'));
  });
});
