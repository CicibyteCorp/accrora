// Vergi oranları (G3, K172–K178). Şirket oranlarını kendisi tanımlar (ad, tür, kesin ondalık oran, vergi hesabı,
// geçerlilik başlangıcı); ülke kuralı ve hazır oran yoktur. Oran sürümlüdür: sürüm yalnız eklenir, oran silinmez (arşiv).
// Belge satırı kullandığı sürüme sabitlenir (yeni sürüm kesinleşmiş belgeyi değiştirmez). Vergi özeti yalnız defterden (A32).
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { MoneyError, money, parseTaxRate, toDecimalString, type AuditAction } from '@accrora/core';
import { AddTaxRateVersionBody, CreateTaxRateBody, TaxSummaryQuery, type Role } from '@accrora/api-client/contract';
import { audit } from '../audit.ts';
import { amount as csvAmount, csvDocument, text as csvText } from '../csv.ts';
import type { Tx } from '../db/client.ts';
import { account, taxRate, taxRateVersion } from '../db/schema.ts';
import { HttpError, notFound, parse } from '../http.ts';
import type { Permission } from '../permissions.ts';

type InTenant = <T>(
  request: FastifyRequest,
  permission: Permission,
  fn: (tx: Tx, ctx: { userId: string; tenantId: string; role: Role }) => Promise<T>,
) => Promise<T>;

const uuid = z.uuid();
/** numeric(7,4) metni ('18.0000') → sade oran ('18'). */
const normal = (rate: string) => parseTaxRate(rate);

/** Belgenin tarihinde geçerli sürüm (K175). Arşivli oran yeni seçime kapalıdır (K177); yabancı oran bilinmez. */
export async function resolveTaxRate(tx: Tx, tenantId: string, rateId: string, date: string) {
  const [r] = await tx.select().from(taxRate).where(and(eq(taxRate.tenantId, tenantId), eq(taxRate.id, rateId)));
  if (!r) throw new HttpError(400, 'invalid_tax_rate', 'unknown tax rate');
  if (r.status !== 'active') throw new HttpError(409, 'tax_rate_archived', 'this tax rate is archived; unarchive it or choose another rate');
  const versions = await tx.select().from(taxRateVersion)
    .where(and(eq(taxRateVersion.tenantId, tenantId), eq(taxRateVersion.taxRateId, rateId))).orderBy(asc(taxRateVersion.effectiveFrom));
  const v = versions.filter((x) => x.effectiveFrom <= date).at(-1);
  if (!v) throw new HttpError(400, 'tax_rate_not_effective', `the tax rate has no version effective on ${date}`);
  return { rateId: r.id, name: r.name, versionId: v.id, rate: normal(v.rate), accountId: v.accountId };
}

/** Sürüm kimliklerinden görünüm bilgisi (ad, oran) ve belge tarihinde geçerli sürüm (eskime işareti için). */
export async function taxVersionInfo(tx: Tx, tenantId: string, versionIds: string[]) {
  const out = new Map<string, { rateId: string; name: string; rate: string; accountId: string; effectiveFrom: string; versions: { id: string; effectiveFrom: string }[] }>();
  const ids = [...new Set(versionIds)];
  if (!ids.length) return out;
  const rows = await tx.select({ v: taxRateVersion, name: taxRate.name }).from(taxRateVersion)
    .innerJoin(taxRate, and(eq(taxRate.tenantId, taxRateVersion.tenantId), eq(taxRate.id, taxRateVersion.taxRateId)))
    .where(eq(taxRateVersion.tenantId, tenantId));
  const byRate = new Map<string, { id: string; effectiveFrom: string }[]>();
  for (const { v } of rows) byRate.set(v.taxRateId, [...(byRate.get(v.taxRateId) ?? []), { id: v.id, effectiveFrom: v.effectiveFrom }]);
  for (const { v, name } of rows) {
    if (!ids.includes(v.id)) continue;
    out.set(v.id, { rateId: v.taxRateId, name, rate: normal(v.rate), accountId: v.accountId, effectiveFrom: v.effectiveFrom,
      versions: (byRate.get(v.taxRateId) ?? []).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)) });
  }
  return out;
}

/** Sabitlenen sürüm, belge tarihinde geçerli sürüm değilse true. */
export function isStale(info: { versions: { id: string; effectiveFrom: string }[] }, versionId: string, date: string) {
  const current = info.versions.filter((x) => x.effectiveFrom <= date).at(-1);
  return current?.id !== versionId;
}

export function registerTax(app: FastifyInstance, options: {
  inTenant: InTenant;
  meta: (request: FastifyRequest) => { ipAddress: string; userAgent: string | null };
}) {
  const { inTenant, meta } = options;
  const base = '/v1/organizations/:id';
  const doAudit = (tx: Tx, request: FastifyRequest, ctx: { tenantId: string; userId: string }, action: AuditAction, targetId: string, metadata: Record<string, unknown> = {}) =>
    audit(tx, { tenantId: ctx.tenantId, actorUserId: ctx.userId, action, targetType: 'tax_rate', targetId, metadata, ...meta(request) });

  function rateParam(request: FastifyRequest) {
    const value = (request.params as Record<string, string | undefined>).rateId;
    if (!uuid.safeParse(value).success) throw notFound();
    return value!;
  }

  function checkRate(text: string) {
    try {
      return parseTaxRate(text);
    } catch (error) {
      if (error instanceof MoneyError) throw new HttpError(400, 'invalid_request', `rate: ${error.message}`);
      throw error;
    }
  }

  async function assertTaxAccount(tx: Tx, tenantId: string, accountId: string) {
    const [a] = await tx.select().from(account).where(and(eq(account.tenantId, tenantId), eq(account.id, accountId)));
    const ok = a && ((a.type === 'liability' && ['tax_payable', 'accrued', 'other_liability'].includes(a.subtype))
      || (a.type === 'asset' && ['other_asset', 'prepayment'].includes(a.subtype)));
    if (!ok) throw new HttpError(400, 'invalid_tax_account', 'the tax account must be a tax liability or tax asset account');
    if (a.status !== 'active') throw new HttpError(409, 'account_archived', 'the account is archived');
  }

  async function view(tx: Tx, tenantId: string, rows: (typeof taxRate.$inferSelect)[], today: string) {
    if (!rows.length) return [];
    const versions = await tx.select({ v: taxRateVersion, code: account.code, name: account.name }).from(taxRateVersion)
      .innerJoin(account, and(eq(account.tenantId, taxRateVersion.tenantId), eq(account.id, taxRateVersion.accountId)))
      .where(eq(taxRateVersion.tenantId, tenantId)).orderBy(asc(taxRateVersion.effectiveFrom));
    return rows.map((r) => {
      const vs = versions.filter((x) => x.v.taxRateId === r.id).map(({ v, code, name }) => ({
        id: v.id, rate: normal(v.rate), accountId: v.accountId, accountCode: code, accountName: name, effectiveFrom: v.effectiveFrom,
        createdAt: v.createdAt.toISOString(),
      }));
      return { id: r.id, name: r.name, kind: r.kind, status: r.status, current: vs.filter((x) => x.effectiveFrom <= today).at(-1) ?? null, versions: vs };
    });
  }
  const today = () => new Date().toISOString().slice(0, 10);
  async function one(tx: Tx, tenantId: string, rateId: string) {
    const [r] = await tx.select().from(taxRate).where(and(eq(taxRate.tenantId, tenantId), eq(taxRate.id, rateId)));
    if (!r) throw notFound();
    return (await view(tx, tenantId, [r], today()))[0]!;
  }

  app.get(`${base}/tax-rates`, async (request) =>
    inTenant(request, 'ledger.read', async (tx, ctx) =>
      view(tx, ctx.tenantId, await tx.select().from(taxRate).where(eq(taxRate.tenantId, ctx.tenantId)).orderBy(asc(taxRate.status), asc(taxRate.name)), today())));

  app.post(`${base}/tax-rates`, async (request, reply) => reply.status(201).send(await
    inTenant(request, 'ledger.settings', async (tx, ctx) => {
      const body = parse(CreateTaxRateBody, request.body);
      const rate = checkRate(body.rate);
      await assertTaxAccount(tx, ctx.tenantId, body.accountId);
      const id = randomUUID();
      await tx.insert(taxRate).values({ id, tenantId: ctx.tenantId, name: body.name, kind: body.kind });
      await tx.insert(taxRateVersion).values({ tenantId: ctx.tenantId, taxRateId: id, rate, accountId: body.accountId, effectiveFrom: body.effectiveFrom });
      await doAudit(tx, request, ctx, 'tax_rate.created', id, { name: body.name, kind: body.kind, rate, accountId: body.accountId, effectiveFrom: body.effectiveFrom });
      return one(tx, ctx.tenantId, id);
    })));

  app.post(`${base}/tax-rates/:rateId/versions`, async (request, reply) => reply.status(201).send(await
    inTenant(request, 'ledger.settings', async (tx, ctx) => {
      const rateId = rateParam(request);
      const body = parse(AddTaxRateVersionBody, request.body);
      const current = await one(tx, ctx.tenantId, rateId);
      const rate = checkRate(body.rate);
      await assertTaxAccount(tx, ctx.tenantId, body.accountId);
      if (current.status !== 'active') throw new HttpError(409, 'tax_rate_archived', 'this tax rate is archived; unarchive it first');
      const last = current.versions.at(-1);
      if (last && body.effectiveFrom <= last.effectiveFrom) {
        throw new HttpError(409, 'tax_rate_version_order', 'a new version must start after the latest version of this rate');
      }
      await tx.insert(taxRateVersion).values({ tenantId: ctx.tenantId, taxRateId: rateId, rate, accountId: body.accountId, effectiveFrom: body.effectiveFrom });
      await doAudit(tx, request, ctx, 'tax_rate.version_added', rateId, { rate, accountId: body.accountId, effectiveFrom: body.effectiveFrom, previous: last?.rate ?? null });
      return one(tx, ctx.tenantId, rateId);
    })));

  for (const [path, status, action] of [['archive', 'archived', 'tax_rate.archived'], ['unarchive', 'active', 'tax_rate.unarchived']] as const) {
    app.post(`${base}/tax-rates/:rateId/${path}`, async (request) =>
      inTenant(request, 'ledger.settings', async (tx, ctx) => {
        const rateId = rateParam(request);
        const current = await one(tx, ctx.tenantId, rateId);
        if (current.status !== status) {
          await tx.update(taxRate).set({ status }).where(and(eq(taxRate.tenantId, ctx.tenantId), eq(taxRate.id, rateId)));
          await doAudit(tx, request, ctx, action, rateId);
        }
        return one(tx, ctx.tenantId, rateId);
      }));
  }

  // ---------------------------------------------------------------- vergi özeti (A32: yalnız defterden)
  // Vergi hesabı = herhangi bir oran sürümünün hesabı. Dönemdeki kesinleşmiş her satır sayılır; satır, kaynağı (ters kayıtta
  // asıl kayıt) fatura satırı veya belge ise o satırın sürümüne bağlanır, değilse oransız satıra düşer. Yön asıl kaydın
  // kaynağından: satış/dekont/gelir → tahsil edilen; tedarikçi/gider → ödenen; diğer (ödeme, yevmiye) → diğer.
  async function taxSummary(tx: Tx, tenantId: string, from: string, to: string) {
    const [org] = (await tx.execute<{ currency: string }>(sql`select base_currency as currency from organization where id = ${tenantId}`)).rows;
    const currency = org!.currency;
    const r = await tx.execute<{ version_id: string | null; account_id: string; dir: string; amount: string }>(sql`
      with tax_accounts as (select distinct account_id from tax_rate_version where tenant_id = ${tenantId})
      select coalesce(il.tax_rate_version_id, d.tax_rate_version_id) as version_id, l.account_id,
             case when o.source_type in ('sales_invoice', 'credit_note', 'income') then 'collected'
                  when o.source_type in ('bill', 'expense') then 'paid' else 'other' end as dir,
             sum(l.amount_minor)::text as amount
        from journal_line l
        join journal_entry j on j.tenant_id = l.tenant_id and j.id = l.entry_id and j.status = 'posted'
        join journal_entry o on o.tenant_id = j.tenant_id and o.id = coalesce(j.reversal_of, j.id)
        left join invoice i on i.tenant_id = o.tenant_id and i.journal_entry_id = o.id
        left join invoice_line il on il.tenant_id = i.tenant_id and il.invoice_id = i.id and il.line_no = l.line_no - 1 and il.is_tax
        left join ledger_document d on d.tenant_id = o.tenant_id and d.journal_entry_id = o.id and d.tax_account_id = l.account_id
       where l.tenant_id = ${tenantId} and j.entry_date between ${from} and ${to}
         and l.account_id in (select account_id from tax_accounts)
       group by 1, 2, 3`);
    const [ledger] = (await tx.execute<{ total: string | null }>(sql`
      select sum(l.amount_minor)::text as total from journal_line l
        join journal_entry j on j.tenant_id = l.tenant_id and j.id = l.entry_id and j.status = 'posted'
       where l.tenant_id = ${tenantId} and j.entry_date between ${from} and ${to}
         and l.account_id in (select distinct account_id from tax_rate_version where tenant_id = ${tenantId})`)).rows;
    const info = await taxVersionInfo(tx, tenantId, r.rows.map((x) => x.version_id).filter((x): x is string => !!x));
    const accounts = new Map((await tx.select({ id: account.id, code: account.code, name: account.name }).from(account)
      .where(eq(account.tenantId, tenantId))).map((a) => [a.id, a]));
    type Acc = { collected: bigint; paid: bigint; other: bigint };
    const rows = new Map<string, { versionId: string | null; accountId: string } & Acc>();
    for (const x of r.rows) {
      const key = `${x.version_id ?? '-'}|${x.account_id}`;
      const row = rows.get(key) ?? { versionId: x.version_id, accountId: x.account_id, collected: 0n, paid: 0n, other: 0n };
      const v = BigInt(x.amount);
      // Tahsil edilen ve diğer alacak yönünde pozitif; ödenen borç yönünde pozitif.
      if (x.dir === 'collected') row.collected -= v; else if (x.dir === 'paid') row.paid += v; else row.other -= v;
      rows.set(key, row);
    }
    const fmt = (v: bigint) => toDecimalString(money(v, currency));
    const totals: Acc = { collected: 0n, paid: 0n, other: 0n };
    const list = [...rows.values()].map((row) => {
      totals.collected += row.collected; totals.paid += row.paid; totals.other += row.other;
      const i = row.versionId ? info.get(row.versionId) : undefined;
      const a = accounts.get(row.accountId)!;
      return {
        rateId: i?.rateId ?? null, versionId: row.versionId, name: i?.name ?? null, rate: i?.rate ?? null,
        accountId: row.accountId, accountCode: a.code, accountName: a.name,
        collected: fmt(row.collected), paid: fmt(row.paid), other: fmt(row.other), net: fmt(row.collected - row.paid + row.other),
      };
    }).sort((x, y) => (x.name === null ? 1 : y.name === null ? -1 : x.name.localeCompare(y.name)) || (x.rate ?? '').localeCompare(y.rate ?? '') || x.accountCode.localeCompare(y.accountCode));
    const net = totals.collected - totals.paid + totals.other;
    const ledgerTotal = -BigInt(ledger?.total ?? '0');
    return {
      from, to, currency, rows: list,
      totals: { collected: fmt(totals.collected), paid: fmt(totals.paid), other: fmt(totals.other), net: fmt(net) },
      ledgerTotal: fmt(ledgerTotal), difference: fmt(ledgerTotal - net), consistent: ledgerTotal === net,
    };
  }

  app.get(`${base}/reports/tax-summary`, async (request, reply) => {
    const { q, result } = await inTenant(request, 'ledger.read', async (tx, ctx) => {
      const q = parse(TaxSummaryQuery, request.query);
      return { q, result: await taxSummary(tx, ctx.tenantId, q.from, q.to) };
    });
    if (q.format !== 'csv') return reply.send(result);
    const blank = (n: number) => Array.from({ length: n }, () => csvText(''));
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="tax-summary-${q.from}-${q.to}.csv"`)
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, no-store')
      .send(csvDocument([
        [csvText('rate'), csvText('percent'), csvText('account'), csvText('collected'), csvText('paid'), csvText('other'), csvText('net')],
        ...result.rows.map((x) => [csvText(x.name ?? 'NO RATE (manual lines and journal entries)'), csvText(x.rate ?? ''), csvText(`${x.accountCode} ${x.accountName}`),
          csvAmount(x.collected), csvAmount(x.paid), csvAmount(x.other), csvAmount(x.net)]),
        [csvText('TOTAL'), ...blank(2), csvAmount(result.totals.collected), csvAmount(result.totals.paid), csvAmount(result.totals.other), csvAmount(result.totals.net)],
        [csvText('LEDGER MOVEMENT'), ...blank(5), csvAmount(result.ledgerTotal)],
        // Defterle fark her zaman yazılır (sıfır olsa da), gizlenmez (K61 deseni).
        [csvText('DIFFERENCE WITH LEDGER'), ...blank(5), csvAmount(result.difference)],
      ]));
  });
}
