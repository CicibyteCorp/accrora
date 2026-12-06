// Organizasyon genel bakışı (K149): tek, salt okunur uç; genel bakış ekranının eskiden ayrı ayrı çağırdığı uçların
// hesaplamalarını (defter ayarları, yaşlandırma, bilanço, gelir tablosu) tek kiracı işleminde yeniden kullanır. Yeni muhasebe
// kuralı yok: tutarlar aynı işlevlerden, sayılar kayıt sayısıdır. Web'in API'ye giden istekleri tek adresten gelir ve genel
// hız sınırı kovasını paylaşır; ekran başına bir istek bu kovayı korur. Rol: her üye (ledger.read); denetim kaydından son
// hareketler yalnız audit.read (sahip/yönetici), diğer roller son yevmiye kayıtlarını görür.
import type { FastifyInstance } from 'fastify';
import { desc, eq, sql } from 'drizzle-orm';
import type { Tx } from '../db/client.ts';
import { auditLog, journalEntry } from '../db/schema.ts';
import { can } from '../permissions.ts';
import type { InTenant } from './ledger.ts';

const DOCUMENT_SOURCES = ['expense', 'income'];
const INVOICE_SOURCES = ['sales_invoice', 'bill', 'credit_note', 'customer_receipt', 'supplier_payment'];

export interface OverviewOptions {
  inTenant: InTenant;
  settingsView: (tx: Tx, tenantId: string) => Promise<{ baseCurrency: string; lockedThrough: string | null }>;
  aging: (tx: Tx, tenantId: string, kind: 'receivable' | 'payable', asOf: string) => Promise<{
    currency: string; contacts: unknown[]; invoices: { daysOverdue: number }[]; totals: { total: string };
  }>;
  balanceSheetOf: (tx: Tx, tenantId: string, asOf: string) => Promise<{ currency: string; fiscalYearStart: string; assets: { accountId: string; code: string; name: string; amount: string }[] }>;
  incomeStatementOf: (tx: Tx, tenantId: string, from: string, to: string) => Promise<{
    from: string; to: string; currency: string; income: unknown[]; expenses: unknown[]; totalIncome: string; totalExpenses: string; netIncome: string;
  }>;
}

export function registerOverview(app: FastifyInstance, o: OverviewOptions): void {
  app.get('/v1/organizations/:id/overview', async (request) =>
    o.inTenant(request, 'ledger.read', async (tx, ctx) => {
      const t = ctx.tenantId;
      // Bugün organizasyonun saat diliminde (yaşlandırmanın vadesi geçmiş hesabıyla aynı gün).
      const today = (await tx.execute<{ d: string }>(sql`select to_char((now() at time zone timezone)::date, 'YYYY-MM-DD') as d from organization where id = ${t}`)).rows[0]!.d;
      const settings = await o.settingsView(tx, t);
      const counts = (await tx.execute<{ kind: string; status: string; n: number }>(sql`
        select case when source_type in (${sql.raw(DOCUMENT_SOURCES.map((x) => `'${x}'`).join(', '))}) then 'documents'
                    when source_type in (${sql.raw(INVOICE_SOURCES.map((x) => `'${x}'`).join(', '))}) then 'invoices' else 'entries' end as kind,
               status, count(*)::int as n
          from journal_entry where tenant_id = ${t} and status <> 'posted' group by 1, 2`)).rows;
      const tally = (statuses: string[]) => {
        const out = { entries: 0, documents: 0, invoices: 0 };
        for (const r of counts) if (statuses.includes(r.status)) out[r.kind as keyof typeof out] += r.n;
        return out;
      };
      const agingSummary = async (kind: 'receivable' | 'payable') => {
        const a = await o.aging(tx, t, kind, today);
        return { currency: a.currency, contacts: a.contacts.length, open: a.invoices.length, overdue: a.invoices.filter((i) => i.daysOverdue > 0).length, total: a.totals.total };
      };
      const bs = await o.balanceSheetOf(tx, t, today);
      const cashIds = new Set((await tx.execute<{ id: string }>(sql`select id from account where tenant_id = ${t} and subtype = 'cash_bank'`)).rows.map((r) => r.id));
      const pl = await o.incomeStatementOf(tx, t, bs.fiscalYearStart, today);
      const members = (await tx.execute<{ n: number }>(sql`select count(*)::int as n from membership where tenant_id = ${t}`)).rows[0]!.n;
      let activity;
      if (can(ctx.role, 'audit.read')) {
        const rows = await tx.select({ id: auditLog.id, action: auditLog.action, createdAt: auditLog.createdAt }).from(auditLog)
          .where(eq(auditLog.tenantId, t)).orderBy(desc(auditLog.id)).limit(6);
        activity = { kind: 'audit' as const, items: rows.map((r) => ({ id: r.id.toString(), action: r.action, createdAt: r.createdAt.toISOString() })) };
      } else {
        const rows = await tx.select().from(journalEntry).where(eq(journalEntry.tenantId, t))
          .orderBy(desc(journalEntry.entryDate), desc(journalEntry.createdAt)).limit(6);
        activity = { kind: 'entries' as const, items: rows.map((e) => ({
          id: e.id, number: e.entryNumber === null ? null : e.entryNumber.toString(), date: String(e.entryDate), description: e.description, status: e.status,
        })) };
      }
      return {
        asOf: today,
        currency: settings.baseCurrency,
        members,
        lockedThrough: settings.lockedThrough,
        approvals: tally(['pending_approval']),
        drafts: tally(['draft', 'approved']),
        receivables: await agingSummary('receivable'),
        payables: await agingSummary('payable'),
        cash: bs.assets.filter((r) => cashIds.has(r.accountId)).map((r) => ({ accountId: r.accountId, code: r.code, name: r.name, amount: r.amount })),
        incomeStatement: {
          from: pl.from, to: pl.to, currency: pl.currency, empty: pl.income.length === 0 && pl.expenses.length === 0,
          totalIncome: pl.totalIncome, totalExpenses: pl.totalExpenses, netIncome: pl.netIncome,
        },
        activity,
      };
    }));
}
