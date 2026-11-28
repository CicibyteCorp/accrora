// Veritabanı düzeyi fatura yardımcıları: API'nin yaptığı sırayla (kayıt → belge → satırlar) tek işlemde yazar.
import type pg from 'pg';

export type LineSpec = [accountId: string, quantity: number, unitMinor: number | bigint, isTax?: boolean];

const sourceOf = (kind: string) => (kind === 'sales' ? 'sales_invoice' : kind === 'credit_note' ? 'credit_note' : 'bill');

export async function insertInvoice(c: pg.PoolClient, tenantId: string, o: {
  kind?: 'sales' | 'bill' | 'credit_note'; contact: string; control: string; lines: LineSpec[];
  date?: string; due?: string | null; original?: string; reference?: string;
  /** Yevmiye satırlarını faturadan farklı yazmak için (uyuşmazlık testleri). */
  entryLines?: [string, number | bigint][];
}) {
  const kind = o.kind ?? 'sales';
  const date = o.date ?? '2026-11-01';
  const id = crypto.randomUUID();
  const entry = (await c.query<{ id: string }>(
    `insert into journal_entry (tenant_id, entry_date, currency, description, source_type, source_id)
     values ($1, $2, 'USD', $3, $4, $5) returning id`, [tenantId, date, `${kind} test`, sourceOf(kind), id])).rows[0]!.id;
  const total = o.lines.reduce((s, [, q, u]) => s + BigInt(q) * BigInt(u), 0n);
  await c.query(
    `insert into invoice (id, tenant_id, kind, contact_id, issue_date, due_date, supplier_reference, original_invoice_id, control_account_id, currency, total_minor, journal_entry_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'USD', $10, $11)`,
    [id, tenantId, kind, o.contact, date, kind === 'credit_note' ? null : o.due === undefined ? '2026-11-30' : o.due,
      kind === 'bill' ? o.reference ?? 'B-1' : null, o.original ?? null, o.control, total.toString(), entry]);
  let n = 1;
  for (const [account, q, u, tax] of o.lines) {
    await c.query(
      `insert into invoice_line (tenant_id, invoice_id, line_no, account_id, quantity, unit_price_minor, amount_minor, is_tax)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [tenantId, id, n++, account, q, BigInt(u).toString(), (BigInt(q) * BigInt(u)).toString(), tax ?? false]);
  }
  const sign = kind === 'sales' ? 1n : -1n;
  const lines: [string, bigint][] = o.entryLines?.map(([a, m]) => [a, BigInt(m)])
    ?? [[o.control, sign * total], ...o.lines.map(([a, q, u]) => [a, -sign * BigInt(q) * BigInt(u)] as [string, bigint])];
  n = 1;
  for (const [account, minor] of lines) {
    await c.query(`insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) values ($1, $2, $3, $4, $5, 'USD')`,
      [tenantId, entry, n++, account, minor.toString()]);
  }
  return { id, entry, total };
}

export async function post(c: pg.PoolClient, entry: string) {
  await c.query(`update journal_entry set status = 'posted' where id = $1`, [entry]);
}

export async function insertPayment(c: pg.PoolClient, tenantId: string, o: {
  invoice: string; kind?: 'receipt' | 'payment'; amount: number | bigint; cash: string; control: string; date?: string; post?: boolean;
}) {
  const kind = o.kind ?? 'receipt';
  const id = crypto.randomUUID();
  const date = o.date ?? '2026-11-10';
  const entry = (await c.query<{ id: string }>(
    `insert into journal_entry (tenant_id, entry_date, currency, description, source_type, source_id)
     values ($1, $2, 'USD', 'payment test', $3, $4) returning id`,
    [tenantId, date, kind === 'receipt' ? 'customer_receipt' : 'supplier_payment', id])).rows[0]!.id;
  await c.query(
    `insert into payment (id, tenant_id, kind, invoice_id, pay_date, amount_minor, currency, cash_account_id, journal_entry_id)
     values ($1, $2, $3, $4, $5, $6, 'USD', $7, $8)`, [id, tenantId, kind, o.invoice, date, BigInt(o.amount).toString(), o.cash, entry]);
  const [debit, credit] = kind === 'receipt' ? [o.cash, o.control] : [o.control, o.cash];
  await c.query(`insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency) values ($1, $2, 1, $3, $4, 'USD'), ($1, $2, 2, $5, $6, 'USD')`,
    [tenantId, entry, debit, BigInt(o.amount).toString(), credit, (-BigInt(o.amount)).toString()]);
  if (o.post !== false) await post(c, entry);
  return { id, entry };
}

/** Kaydın ayna ters kaydını taslak olarak yazar (genel yevmiyenin yaptığı gibi); kesinleştirmez. */
export async function draftReversal(c: pg.PoolClient, tenantId: string, entry: string, date = '2026-11-20') {
  const src = (await c.query<{ source_type: string | null; source_id: string | null }>(`select source_type, source_id from journal_entry where id = $1`, [entry])).rows[0]!;
  const rev = (await c.query<{ id: string }>(
    `insert into journal_entry (tenant_id, entry_type, reversal_of, entry_date, currency, description, source_type, source_id)
     values ($1, 'reversal', $2, $3, 'USD', 'reversal', $4, $5) returning id`, [tenantId, entry, date, src.source_type, src.source_id])).rows[0]!.id;
  await c.query(
    `insert into journal_line (tenant_id, entry_id, line_no, account_id, amount_minor, currency)
     select tenant_id, $2, line_no, account_id, -amount_minor, currency from journal_line where entry_id = $1`, [entry, rev]);
  return rev;
}

/** Belge yolunun iptali: ters kayıt + iptal satırı + kesinleştirme. */
export async function voidVia(c: pg.PoolClient, tenantId: string, target: { invoice?: string; payment?: string }, entry: string, date = '2026-11-20') {
  const rev = await draftReversal(c, tenantId, entry, date);
  await c.query(`insert into document_void (tenant_id, invoice_id, payment_id, reversal_entry_id) values ($1, $2, $3, $4)`,
    [tenantId, target.invoice ?? null, target.payment ?? null, rev]);
  await post(c, rev);
  return rev;
}
