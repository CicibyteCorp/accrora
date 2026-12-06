// Raporlar yalnız defterden: kesinleşmiş yevmiye satırlarının toplamları (A15). Toplamlar veritabanında
// `numeric`, uygulamada `bigint`; 64 biti aşan değerler de tam metin olarak döner.
// A14: dönem kârı hesaplanır (gelir/gider hesaplarından), geçmiş yılların kârı "geçmiş yıllar kârları"
// satırına eklenir; kapanış fişi yoktur. Mali yıl başlangıcı `ledger_settings.fiscal_year_start_month`.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { money, toDecimalString } from '@accrora/core';
import { IsoDate, type Role } from '@accrora/api-client/contract';
import type { Tx } from '../db/client.ts';
import { amount, csvDocument, text, type Cell } from '../csv.ts';
import { parse } from '../http.ts';
import type { Permission } from '../permissions.ts';

type InTenant = <T>(
  request: FastifyRequest,
  permission: Permission,
  fn: (tx: Tx, ctx: { userId: string; tenantId: string; role: Role }) => Promise<T>,
) => Promise<T>;

const AsOfQuery = z.object({ asOf: IsoDate, format: z.enum(['json', 'csv']).default('json') });
const RangeQuery = z
  .object({ from: IsoDate, to: IsoDate, accountId: z.uuid().optional(), format: z.enum(['json', 'csv']).default('json') })
  .refine((q) => q.from <= q.to, { message: 'from must not be after to' });

interface AccountTotal {
  accountId: string;
  code: string;
  name: string;
  type: 'asset' | 'liability' | 'equity' | 'income' | 'expense';
  archived: boolean;
  total: bigint;
}

/** Mali yılın başlangıç tarihi (asOf'u içeren mali yıl). */
export function fiscalYearStart(asOf: string, startMonth: number): string {
  const year = Number(asOf.slice(0, 4));
  const month = Number(asOf.slice(5, 7));
  const y = month >= startMonth ? year : year - 1;
  return `${String(y).padStart(4, '0')}-${String(startMonth).padStart(2, '0')}-01`;
}

export async function registerReports(app: FastifyInstance, inTenant: InTenant) {
  const base = '/v1/organizations/:id/reports';

  async function context(tx: Tx, tenantId: string) {
    const r = await tx.execute<{ currency: string; month: number }>(sql`
      select o.base_currency as currency, s.fiscal_year_start_month as month
        from organization o join ledger_settings s on s.tenant_id = o.id where o.id = ${tenantId}`);
    return r.rows[0]!;
  }

  /** Hesap bazında kesinleşmiş satır toplamları; tarih koşulu SQL parçası olarak verilir. */
  async function totals(tx: Tx, tenantId: string, dateCondition: ReturnType<typeof sql>, accountId?: string): Promise<AccountTotal[]> {
    const r = await tx.execute<{ account_id: string; code: string; name: string; type: AccountTotal['type']; status: string; total: string }>(sql`
      select a.id as account_id, a.code, a.name, a.type, a.status, sum(l.amount_minor)::text as total
        from journal_line l
        join journal_entry j on j.tenant_id = l.tenant_id and j.id = l.entry_id and j.status = 'posted'
        join account a on a.tenant_id = l.tenant_id and a.id = l.account_id
       where l.tenant_id = ${tenantId} and ${dateCondition} ${accountId ? sql`and a.id = ${accountId}` : sql``}
       group by a.id, a.code, a.name, a.type, a.status
       order by a.code`);
    return r.rows.map((x) => ({
      accountId: x.account_id, code: x.code, name: x.name, type: x.type, archived: x.status === 'archived', total: BigInt(x.total),
    }));
  }

  const fmt = (v: bigint, currency: string) => toDecimalString(money(v, currency));
  const info = (a: AccountTotal) => ({ accountId: a.accountId, code: a.code, name: a.name, type: a.type, archived: a.archived });

  function send(reply: FastifyReply, format: string, filename: string, json: unknown, rows: () => Cell[][]) {
    if (format !== 'csv') return reply.send(json);
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="${filename}.csv"`)
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, no-store')
      .send(csvDocument(rows()));
  }

  /** Gelir tablosu (rapor ucu ve genel bakış aynı hesaplamayı kullanır). */
  async function incomeStatementOf(tx: Tx, tenantId: string, from: string, to: string) {
    const { currency } = await context(tx, tenantId);
    const rows = await totals(tx, tenantId, sql`j.entry_date between ${from}::date and ${to}::date and a.type in ('income', 'expense')`);
    const income = rows.filter((a) => a.type === 'income');
    const expenses = rows.filter((a) => a.type === 'expense');
    const totalIncome = income.reduce((s, a) => s - a.total, 0n);
    const totalExpenses = expenses.reduce((s, a) => s + a.total, 0n);
    return {
      from, to, currency,
      income: income.map((a) => ({ ...info(a), amount: fmt(-a.total, currency) })),
      expenses: expenses.map((a) => ({ ...info(a), amount: fmt(a.total, currency) })),
      totalIncome: fmt(totalIncome, currency), totalExpenses: fmt(totalExpenses, currency),
      netIncome: fmt(totalIncome - totalExpenses, currency),
    };
  }

  /** Bilanço (rapor ucu ve genel bakış aynı hesaplamayı kullanır). */
  async function balanceSheetOf(tx: Tx, tenantId: string, asOf: string) {
    const { currency, month } = await context(tx, tenantId);
    const fyStart = fiscalYearStart(asOf, month);
    const rows = await totals(tx, tenantId, sql`j.entry_date <= ${asOf}::date`);
    const pl = await totals(tx, tenantId, sql`j.entry_date < ${fyStart}::date and a.type in ('income', 'expense')`);
    const sign = (a: AccountTotal) => (a.type === 'asset' ? a.total : -a.total);
    const assets = rows.filter((a) => a.type === 'asset');
    const liabilities = rows.filter((a) => a.type === 'liability');
    const equity = rows.filter((a) => a.type === 'equity');
    const allPl = rows.filter((a) => a.type === 'income' || a.type === 'expense').reduce((s, a) => s - a.total, 0n);
    const retained = pl.reduce((s, a) => s - a.total, 0n);
    const current = allPl - retained;
    const totalAssets = assets.reduce((s, a) => s + sign(a), 0n);
    const totalLiabilities = liabilities.reduce((s, a) => s + sign(a), 0n);
    const totalEquity = equity.reduce((s, a) => s + sign(a), 0n) + retained + current;
    const difference = totalAssets - totalLiabilities - totalEquity;
    const row = (a: AccountTotal) => ({ ...info(a), amount: fmt(sign(a), currency) });
    const computed = (kind: 'retained_earnings' | 'current_earnings', name: string, v: bigint) =>
      ({ accountId: null, code: null, name, type: 'equity' as const, archived: false as const, amount: fmt(v, currency), computed: kind });
    return {
      asOf: asOf, currency, fiscalYearStart: fyStart,
      assets: assets.map(row),
      liabilities: liabilities.map(row),
      equity: [
        ...equity.map((a) => ({ ...row(a), computed: null })),
        computed('retained_earnings', 'Retained earnings (computed)', retained),
        computed('current_earnings', 'Current period earnings (computed)', current),
      ],
      totalAssets: fmt(totalAssets, currency), totalLiabilities: fmt(totalLiabilities, currency), totalEquity: fmt(totalEquity, currency),
      balanced: difference === 0n, difference: fmt(difference, currency),
    };
  }

  // ---------------------------------------------------------------- mizan
  app.get(`${base}/trial-balance`, async (request, reply) => {
    const { q, result } = await inTenant(request, 'ledger.read', async (tx, ctx) => {
      const q = parse(AsOfQuery, request.query);
      const { currency } = await context(tx, ctx.tenantId);
      const rows = await totals(tx, ctx.tenantId, sql`j.entry_date <= ${q.asOf}::date`);
      let debit = 0n;
      let credit = 0n;
      const out = rows.map((a) => {
        const d = a.total > 0n ? a.total : 0n;
        const c = a.total < 0n ? -a.total : 0n;
        debit += d;
        credit += c;
        return { ...info(a), debit: fmt(d, currency), credit: fmt(c, currency) };
      });
      return { q, result: { asOf: q.asOf, currency, rows: out, totalDebit: fmt(debit, currency), totalCredit: fmt(credit, currency), balanced: debit === credit } };
    });
    return send(reply, q.format, `trial-balance-${q.asOf}`, result, () => [
      [text('code'), text('name'), text('type'), text('debit'), text('credit')],
      ...result.rows.map((r) => [text(r.code), text(r.name), text(r.type), amount(r.debit), amount(r.credit)]),
      [text(''), text('TOTAL'), text(''), amount(result.totalDebit), amount(result.totalCredit)],
      ...(result.balanced ? [] : [[text(''), text('UNBALANCED'), text(''), text(''), text('')]]),
    ]);
  });

  // ---------------------------------------------------------------- gelir tablosu
  app.get(`${base}/income-statement`, async (request, reply) => {
    const { q, result } = await inTenant(request, 'ledger.read', async (tx, ctx) => {
      const q = parse(RangeQuery, request.query);
      return { q, result: await incomeStatementOf(tx, ctx.tenantId, q.from, q.to) };
    });
    return send(reply, q.format, `income-statement-${q.from}-${q.to}`, result, () => [
      [text('section'), text('code'), text('name'), text('amount')],
      ...result.income.map((r) => [text('income'), text(r.code), text(r.name), amount(r.amount)]),
      [text('income'), text(''), text('TOTAL'), amount(result.totalIncome)],
      ...result.expenses.map((r) => [text('expenses'), text(r.code), text(r.name), amount(r.amount)]),
      [text('expenses'), text(''), text('TOTAL'), amount(result.totalExpenses)],
      [text('net'), text(''), text('NET INCOME'), amount(result.netIncome)],
    ]);
  });

  // ---------------------------------------------------------------- bilanço
  app.get(`${base}/balance-sheet`, async (request, reply) => {
    const { q, result } = await inTenant(request, 'ledger.read', async (tx, ctx) => {
      const q = parse(AsOfQuery, request.query);
      return { q, result: await balanceSheetOf(tx, ctx.tenantId, q.asOf) };
    });
    return send(reply, q.format, `balance-sheet-${q.asOf}`, result, () => [
      [text('section'), text('code'), text('name'), text('amount')],
      ...result.assets.map((r) => [text('assets'), text(r.code), text(r.name), amount(r.amount)]),
      [text('assets'), text(''), text('TOTAL'), amount(result.totalAssets)],
      ...result.liabilities.map((r) => [text('liabilities'), text(r.code), text(r.name), amount(r.amount)]),
      [text('liabilities'), text(''), text('TOTAL'), amount(result.totalLiabilities)],
      ...result.equity.map((r) => [text('equity'), text(r.code ?? ''), text(r.name), amount(r.amount)]),
      [text('equity'), text(''), text('TOTAL'), amount(result.totalEquity)],
      ...(result.balanced ? [] : [[text('error'), text(''), text('UNBALANCED'), amount(result.difference)]]),
    ]);
  });

  // ---------------------------------------------------------------- defter-i kebir
  app.get(`${base}/general-ledger`, async (request, reply) => {
    const { q, result } = await inTenant(request, 'ledger.read', async (tx, ctx) => {
      const q = parse(RangeQuery, request.query);
      const { currency } = await context(tx, ctx.tenantId);
      const opening = new Map((await totals(tx, ctx.tenantId, sql`j.entry_date < ${q.from}::date`, q.accountId)).map((a) => [a.accountId, a]));
      const r = await tx.execute<{ account_id: string; code: string; name: string; type: AccountTotal['type']; status: string; entry_id: string; entry_number: string; entry_date: string; description: string; amount: string }>(sql`
        select a.id as account_id, a.code, a.name, a.type, a.status, j.id as entry_id, j.entry_number::text as entry_number,
               to_char(j.entry_date, 'YYYY-MM-DD') as entry_date, j.description, l.amount_minor::text as amount
          from journal_line l
          join journal_entry j on j.tenant_id = l.tenant_id and j.id = l.entry_id and j.status = 'posted'
          join account a on a.tenant_id = l.tenant_id and a.id = l.account_id
         where l.tenant_id = ${ctx.tenantId} and j.entry_date between ${q.from}::date and ${q.to}::date
               ${q.accountId ? sql`and a.id = ${q.accountId}` : sql``}
         order by a.code, j.entry_date, j.entry_number, l.line_no`);
      const accounts = new Map<string, { info: ReturnType<typeof info>; opening: bigint; lines: { entryId: string; entryNumber: string; date: string; description: string; amount: bigint }[] }>();
      for (const [id, a] of opening) if (a.total !== 0n) accounts.set(id, { info: info(a), opening: a.total, lines: [] });
      for (const x of r.rows) {
        let acc = accounts.get(x.account_id);
        if (!acc) {
          const o = opening.get(x.account_id);
          acc = { info: { accountId: x.account_id, code: x.code, name: x.name, type: x.type, archived: x.status === 'archived' }, opening: o?.total ?? 0n, lines: [] };
          accounts.set(x.account_id, acc);
        }
        acc.lines.push({ entryId: x.entry_id, entryNumber: x.entry_number, date: x.entry_date, description: x.description, amount: BigInt(x.amount) });
      }
      const list = [...accounts.values()].sort((a, b) => a.info.code.localeCompare(b.info.code)).map((a) => {
        let running = a.opening;
        const lines = a.lines.map((l) => {
          running += l.amount;
          return { entryId: l.entryId, entryNumber: l.entryNumber, date: l.date, description: l.description, amount: fmt(l.amount, currency), balance: fmt(running, currency) };
        });
        return { ...a.info, opening: fmt(a.opening, currency), lines, closing: fmt(running, currency) };
      });
      return { q, result: { from: q.from, to: q.to, currency, accounts: list } };
    });
    return send(reply, q.format, `general-ledger-${q.from}-${q.to}`, result, () => [
      [text('code'), text('name'), text('date'), text('entry'), text('description'), text('amount'), text('balance')],
      ...result.accounts.flatMap((a) => [
        [text(a.code), text(a.name), text(''), text(''), text('OPENING'), text(''), amount(a.opening)],
        ...a.lines.map((l) => [text(a.code), text(a.name), text(l.date), text(l.entryNumber), text(l.description), amount(l.amount), amount(l.balance)]),
        [text(a.code), text(a.name), text(''), text(''), text('CLOSING'), text(''), amount(a.closing)],
      ]),
    ]);
  });
  return { incomeStatementOf, balanceSheetOf };
}
