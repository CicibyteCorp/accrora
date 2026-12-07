// Fatura ve borçlar (M4): satış faturası, alacak dekontu, tedarikçi faturası, tahsilat/ödeme, yaşlandırma, PDF.
// Muhasebe etkisi yalnız bağlı yevmiye kaydıdır (K38): durum geçişleri, dört göz, dönem kilidi, idempotency ve ters
// kayıt defter modülünün (routes/ledger.ts) aynı fonksiyonlarıyla yapılır. Fatura kesilince alacak borç / gelir alacak;
// tahsilat kasa/banka borç / alacak alacak — gelir bir kez yazılır. Durum (vadesi geçmiş dahil) hesaplanır, saklanmaz.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { fromNodeHeaders } from 'better-auth/node';
import { money, parseMoney, taxExclusive, toDecimalString, MoneyError, type AuditAction } from '@accrora/core';
import { MAX_INVOICE_LINES } from '@accrora/api-client/contract';
import {
  CreateCreditNoteBody,
  CreateInvoiceBody,
  IsoDate,
  RecordPaymentBody,
  UpdateInvoiceBody,
  UpdateInvoiceProfileBody,
  VoidBody,
  agingBuckets,
  type InvoiceLineInput,
  type Role,
} from '@accrora/api-client/contract';
import { audit } from '../audit.ts';
import type { Auth } from '../auth.ts';
import { amount as csvAmount, csvDocument, text as csvText } from '../csv.ts';
import { withContext, type Db, type Tx } from '../db/client.ts';
import {
  account, attachment, contact, documentVoid, invoice, invoiceLine, invoiceProfile, journalEntry, organization, payment,
} from '../db/schema.ts';
import { contentDisposition, detectFileType, MAX_ATTACHMENT_BYTES, safeDisplayName } from '../files.ts';
import { HttpError, notFound, parse } from '../http.ts';
import { PdfBusyError, pdfText, renderInvoicePdf } from '../invoice-pdf.ts';
import { can, type Permission } from '../permissions.ts';
import type { AttachmentStore } from '../storage.ts';
import type { QuarantineStore } from '../storage.ts';
import type { MalwareScanner } from '../malware.ts';
import { uploadGuard } from './uploads.ts';
import { MAX_ATTACHMENTS_PER_DOCUMENT, MAX_DOCUMENT_BYTES } from './bookkeeping.ts';
import type { registerLedger } from './ledger.ts';
import { isStale, resolveTaxRate, taxVersionInfo } from './tax.ts';

type InTenant = <T>(
  request: FastifyRequest,
  permission: Permission,
  fn: (tx: Tx, ctx: { userId: string; tenantId: string; role: Role }) => Promise<T>,
) => Promise<T>;

export interface InvoicingOptions {
  db: Db;
  inTenant: InTenant;
  meta: (request: FastifyRequest) => { ipAddress: string; userAgent: string | null };
  user: (request: FastifyRequest) => { id: string };
  ledger: Awaited<ReturnType<typeof registerLedger>>;
  store: AttachmentStore;
  quarantine: QuarantineStore;
  scanner: MalwareScanner;
  auth: Auth;
}

const INT64_MAX = 9223372036854775807n;
const uuid = z.uuid();
type InvoiceRow = typeof invoice.$inferSelect;
type PaymentRow = typeof payment.$inferSelect;

function idParam(request: FastifyRequest, name: string): string {
  const value = (request.params as Record<string, string | undefined>)[name];
  if (!uuid.safeParse(value).success) throw notFound();
  return value!;
}

function minorOf(text: string, currency: string): bigint {
  try {
    const m = parseMoney(text, currency);
    if (m.minor <= 0n) throw new HttpError(400, 'invalid_amount', 'amount must be positive');
    return m.minor;
  } catch (error) {
    if (error instanceof MoneyError) throw new HttpError(400, 'invalid_amount', error.message);
    throw error;
  }
}

/** Görünen numara: INV-000001 / CN-000001; taslakta ve tedarikçi faturasında null. */
export function invoiceNumber(kind: string, number: bigint | null): string | null {
  if (number === null) return null;
  return `${kind === 'credit_note' ? 'CN' : 'INV'}-${number.toString().padStart(6, '0')}`;
}

const sourceType = (kind: string) => (kind === 'sales' ? 'sales_invoice' : kind === 'credit_note' ? 'credit_note' : 'bill');
const paymentSourceType = (kind: string) => (kind === 'receipt' ? 'customer_receipt' : 'supplier_payment');

interface ParsedLine {
  description: string;
  accountId: string;
  quantity: number;
  unitPriceMinor: bigint;
  amountMinor: bigint;
  isTax: boolean;
  /** G3: oranlı vergi satırı (K175, K176). */
  tax?: { versionId: string; baseMinor: bigint; computedMinor: bigint; baseLineNo: number };
}

type LineInput = z.output<typeof CreateCreditNoteBody>['lines'][number];

/**
 * Oran seçilmiş net satırların vergisini hesaplar (çekirdek, satır başına yarım yukarı, K173) ve her birinin ardına
 * görünür bir vergi satırı ekler. Kullanıcının verdiği tutar (taxAmount) hesaplananın yerine geçer, hesaplanan saklanır
 * (K176); 0 ise vergi satırı yazılmaz. Sürüm belge tarihine göre seçilir ve satıra sabitlenir (K175).
 */
async function expandTaxLines(tx: Tx, tenantId: string, input: LineInput[], currency: string, date: string) {
  const { lines } = parseInvoiceLines(input, currency);
  const out: ParsedLine[] = [];
  for (const [i, l] of lines.entries()) {
    out.push(l);
    const rateId = input[i]!.taxRateId;
    if (!rateId) continue;
    const r = await resolveTaxRate(tx, tenantId, rateId, date);
    const computed = taxExclusive(l.amountMinor, r.rate);
    const given = input[i]!.taxAmount;
    let applied = computed;
    if (given !== undefined) {
      try {
        applied = parseMoney(given, currency).minor;
      } catch (error) {
        if (error instanceof MoneyError) throw new HttpError(400, 'invalid_amount', `line ${i + 1}: ${error.message}`);
        throw error;
      }
    }
    if (applied <= 0n) continue;
    out.push({
      description: `${r.name} (${r.rate}%)`.slice(0, 500), accountId: r.accountId, quantity: 1, unitPriceMinor: applied, amountMinor: applied, isTax: true,
      tax: { versionId: r.versionId, baseMinor: l.amountMinor, computedMinor: computed, baseLineNo: out.length },
    });
  }
  if (out.length > MAX_INVOICE_LINES) throw new HttpError(400, 'invalid_request', `lines: at most ${MAX_INVOICE_LINES} lines including tax lines`);
  const total = out.reduce((s, l) => s + l.amountMinor, 0n);
  if (total > INT64_MAX) throw new HttpError(400, 'invalid_amount', 'the total is out of range');
  return { lines: out, total };
}

/** Satır tutarı = miktar × birim fiyat (tam sayı); satır ve toplam 64 bite sığmalı (K37). */
function parseInvoiceLines(lines: z.output<typeof CreateCreditNoteBody>['lines'], currency: string): { lines: ParsedLine[]; total: bigint } {
  let total = 0n;
  const out = lines.map((l, i) => {
    const unit = minorOf(l.unitPrice, currency);
    const amount = unit * BigInt(l.quantity);
    if (amount > INT64_MAX) throw new HttpError(400, 'invalid_amount', `line ${i + 1}: the amount is out of range`);
    total += amount;
    return { description: l.description, accountId: l.accountId, quantity: l.quantity, unitPriceMinor: unit, amountMinor: amount, isTax: l.isTax };
  });
  if (total > INT64_MAX) throw new HttpError(400, 'invalid_amount', 'the total is out of range');
  if (!out.some((l) => !l.isTax)) throw new HttpError(400, 'invalid_request', 'lines: at least one line must not be a tax line');
  return { lines: out, total };
}

export async function registerInvoicing(app: FastifyInstance, options: InvoicingOptions) {
  const { db, inTenant, meta, ledger, store } = options;
  const guardUpload = uploadGuard({ scanner: options.scanner, quarantine: options.quarantine, inTenant, meta });
  const base = '/v1/organizations/:id';

  const doAudit = (tx: Tx, request: FastifyRequest, ctx: { tenantId: string; userId: string }, action: AuditAction, targetType: string, targetId: string, metadata: Record<string, unknown> = {}) =>
    audit(tx, { tenantId: ctx.tenantId, actorUserId: ctx.userId, action, targetType, targetId, metadata, ...meta(request) });
  const fmt = (v: bigint, currency: string) => toDecimalString(money(v, currency));

  // ---------------------------------------------------------------- durum (hesaplanır)
  interface State {
    entryStatus: string;
    voidStatus: string | null;
    voidEntryId: string | null;
    paid: bigint;
    credited: bigint;
    pastDue: boolean;
  }

  async function invoiceStates(tx: Tx, tenantId: string, ids: string[]): Promise<Map<string, State>> {
    if (!ids.length) return new Map();
    const r = await tx.execute<{ id: string; entry_status: string; void_status: string | null; void_entry: string | null; paid: string; credited: string; past_due: boolean }>(sql`
      select i.id, j.status as entry_status, r.status as void_status, v.reversal_entry_id as void_entry,
        coalesce((select sum(p.amount_minor) from payment p
                   join journal_entry pj on pj.tenant_id = p.tenant_id and pj.id = p.journal_entry_id and pj.status = 'posted'
                  where p.tenant_id = i.tenant_id and p.invoice_id = i.id
                    and not exists (select 1 from document_void pv join journal_entry pr on pr.tenant_id = pv.tenant_id and pr.id = pv.reversal_entry_id
                                     where pv.tenant_id = p.tenant_id and pv.payment_id = p.id and pr.status = 'posted')), 0)::text as paid,
        coalesce((select sum(c.total_minor) from invoice c
                   join journal_entry cj on cj.tenant_id = c.tenant_id and cj.id = c.journal_entry_id and cj.status = 'posted'
                  where c.tenant_id = i.tenant_id and c.original_invoice_id = i.id and c.kind = 'credit_note'
                    and not exists (select 1 from document_void cv join journal_entry cr on cr.tenant_id = cv.tenant_id and cr.id = cv.reversal_entry_id
                                     where cv.tenant_id = c.tenant_id and cv.invoice_id = c.id and cr.status = 'posted')), 0)::text as credited,
        coalesce(i.due_date < (now() at time zone o.timezone)::date, false) as past_due
      from invoice i
      join journal_entry j on j.tenant_id = i.tenant_id and j.id = i.journal_entry_id
      join organization o on o.id = i.tenant_id
      left join document_void v on v.tenant_id = i.tenant_id and v.invoice_id = i.id
      left join journal_entry r on r.tenant_id = v.tenant_id and r.id = v.reversal_entry_id
      where i.tenant_id = ${tenantId} and i.id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`);
    return new Map(r.rows.map((x) => [x.id, {
      entryStatus: x.entry_status, voidStatus: x.void_status, voidEntryId: x.void_entry,
      paid: BigInt(x.paid), credited: BigInt(x.credited), pastDue: x.past_due,
    }]));
  }

  function statusOf(row: InvoiceRow, s: State) {
    const open = row.totalMinor - s.paid - s.credited;
    let status: string;
    if (s.voidStatus === 'posted') status = 'voided';
    else if (s.voidStatus) status = 'void_pending';
    else if (s.entryStatus !== 'posted') status = s.entryStatus;
    else if (row.kind === 'credit_note') status = 'issued';
    else if (open === 0n) status = s.credited > 0n && s.paid === 0n ? 'credited' : 'paid';
    else if (s.paid + s.credited > 0n) status = 'partially_paid';
    else status = 'issued';
    const live = ['issued', 'partially_paid', 'void_pending'].includes(status);
    const effectiveOpen = status === 'voided' || s.entryStatus !== 'posted' || row.kind === 'credit_note' ? 0n : open;
    return { status, open: effectiveOpen, overdue: live && row.kind !== 'credit_note' && effectiveOpen > 0n && s.pastDue };
  }

  async function summaries(tx: Tx, tenantId: string, rows: InvoiceRow[]) {
    const states = await invoiceStates(tx, tenantId, rows.map((r) => r.id));
    const contactIds = [...new Set(rows.map((r) => r.contactId))];
    const contacts = contactIds.length
      ? await tx.select({ id: contact.id, name: contact.name }).from(contact).where(and(eq(contact.tenantId, tenantId), inArray(contact.id, contactIds)))
      : [];
    const names = new Map(contacts.map((c) => [c.id, c.name]));
    return rows.map((r) => {
      const s = states.get(r.id)!;
      const { status, open, overdue } = statusOf(r, s);
      return {
        id: r.id, kind: r.kind as 'sales' | 'credit_note' | 'bill', number: invoiceNumber(r.kind, r.number), supplierReference: r.supplierReference,
        contact: { id: r.contactId, name: names.get(r.contactId) ?? '' },
        issueDate: r.issueDate, dueDate: r.dueDate, currency: r.currency,
        total: fmt(r.totalMinor, r.currency), paid: fmt(s.paid, r.currency), credited: fmt(s.credited, r.currency), open: fmt(open, r.currency),
        status, overdue,
      };
    });
  }

  async function loadInvoice(tx: Tx, tenantId: string, invoiceId: string) {
    const [r] = await tx.select().from(invoice).where(and(eq(invoice.tenantId, tenantId), eq(invoice.id, invoiceId)));
    if (!r) throw notFound();
    return r;
  }

  async function paymentViews(tx: Tx, tenantId: string, rows: PaymentRow[]) {
    if (!rows.length) return [];
    const ids = rows.map((p) => p.id);
    const st = await tx.execute<{ id: string; entry_status: string; void_status: string | null; void_entry: string | null }>(sql`
      select p.id, j.status as entry_status, r.status as void_status, v.reversal_entry_id as void_entry
        from payment p
        join journal_entry j on j.tenant_id = p.tenant_id and j.id = p.journal_entry_id
        left join document_void v on v.tenant_id = p.tenant_id and v.payment_id = p.id
        left join journal_entry r on r.tenant_id = v.tenant_id and r.id = v.reversal_entry_id
       where p.tenant_id = ${tenantId} and p.id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`);
    const by = new Map(st.rows.map((x) => [x.id, x]));
    return rows.map((p) => {
      const s = by.get(p.id)!;
      const status = s.void_status === 'posted' ? 'voided' : s.void_status ? 'void_pending' : s.entry_status;
      return {
        id: p.id, kind: p.kind as 'receipt' | 'payment', invoiceId: p.invoiceId, date: p.payDate, amount: fmt(p.amountMinor, p.currency),
        currency: p.currency, cashAccountId: p.cashAccountId, reference: p.reference, description: p.description,
        status, journalEntryId: p.journalEntryId, voidEntryId: s.void_entry,
      };
    });
  }

  async function invoiceView(tx: Tx, tenantId: string, invoiceId: string) {
    const r = await loadInvoice(tx, tenantId, invoiceId);
    const [summary] = await summaries(tx, tenantId, [r]);
    const states = await invoiceStates(tx, tenantId, [r.id]);
    const lines = await tx.select({ line: invoiceLine, code: account.code, name: account.name }).from(invoiceLine)
      .innerJoin(account, and(eq(account.tenantId, invoiceLine.tenantId), eq(account.id, invoiceLine.accountId)))
      .where(and(eq(invoiceLine.tenantId, tenantId), eq(invoiceLine.invoiceId, r.id))).orderBy(asc(invoiceLine.lineNo));
    const pays = await tx.select().from(payment).where(and(eq(payment.tenantId, tenantId), eq(payment.invoiceId, r.id))).orderBy(asc(payment.payDate), asc(payment.createdAt));
    const credits = await tx.select().from(invoice).where(and(eq(invoice.tenantId, tenantId), eq(invoice.originalInvoiceId, r.id))).orderBy(asc(invoice.issueDate), asc(invoice.createdAt));
    const files = await tx.select().from(attachment).where(and(eq(attachment.tenantId, tenantId), eq(attachment.invoiceId, r.id))).orderBy(asc(attachment.createdAt));
    const info = await taxVersionInfo(tx, tenantId, lines.map((x) => x.line.taxRateVersionId).filter((x): x is string => !!x));
    const stale = lines.some(({ line: l }) => l.taxRateVersionId && isStale(info.get(l.taxRateVersionId)!, l.taxRateVersionId, r.issueDate));
    let original: { id: string; number: string | null } | null = null;
    if (r.originalInvoiceId) {
      const o = await loadInvoice(tx, tenantId, r.originalInvoiceId);
      original = { id: o.id, number: invoiceNumber(o.kind, o.number) };
    }
    return {
      ...summary!,
      terms: r.terms, notes: r.notes, controlAccountId: r.controlAccountId, journalEntryId: r.journalEntryId,
      voidEntryId: states.get(r.id)!.voidEntryId,
      originalInvoice: original,
      lines: lines.map(({ line: l, code, name }) => ({
        lineNo: l.lineNo, description: l.description, accountId: l.accountId, accountCode: code, accountName: name,
        quantity: l.quantity, unitPrice: fmt(l.unitPriceMinor, r.currency), amount: fmt(l.amountMinor, r.currency), isTax: l.isTax,
        tax: l.taxRateVersionId ? {
          rateId: info.get(l.taxRateVersionId)!.rateId, versionId: l.taxRateVersionId, name: info.get(l.taxRateVersionId)!.name,
          rate: info.get(l.taxRateVersionId)!.rate, base: fmt(l.taxBaseMinor!, r.currency), computed: fmt(l.taxComputedMinor!, r.currency),
          overridden: l.taxComputedMinor !== l.amountMinor,
        } : null,
        taxForLine: l.taxBaseLineNo,
      })),
      staleTaxRates: stale,
      payments: await paymentViews(tx, tenantId, pays),
      creditNotes: await summaries(tx, tenantId, credits),
      attachments: files.map((f) => ({ id: f.id, name: f.displayName, contentType: f.contentType, size: f.sizeBytes, createdAt: f.createdAt.toISOString() })),
      possibleDuplicates: await duplicatesOf(tx, tenantId, r),
    };
  }

  /** Olası mükerrer tedarikçi faturası: aynı tedarikçi ve aynı fatura numarası (büyük/küçük harf ve boşluk farkı yok sayılır). */
  async function duplicatesOf(tx: Tx, tenantId: string, r: InvoiceRow) {
    if (r.kind !== 'bill' || !r.supplierReference) return [];
    const rows = await tx.select().from(invoice).where(and(
      eq(invoice.tenantId, tenantId), eq(invoice.kind, 'bill'), eq(invoice.contactId, r.contactId), ne(invoice.id, r.id),
      sql`lower(btrim(${invoice.supplierReference})) = lower(btrim(${r.supplierReference}))`,
    )).orderBy(asc(invoice.issueDate), asc(invoice.createdAt)).limit(20);
    return (await summaries(tx, tenantId, rows)).filter((x) => x.status !== 'voided');
  }

  async function assertAccounts(tx: Tx, tenantId: string, ids: string[]) {
    const unique = [...new Set(ids)];
    const found = await tx.select({ id: account.id, status: account.status }).from(account).where(and(eq(account.tenantId, tenantId), inArray(account.id, unique)));
    if (found.length !== unique.length) throw new HttpError(400, 'invalid_account', 'unknown account');
    if (found.some((a) => a.status !== 'active')) throw new HttpError(409, 'account_archived', 'the account is archived');
  }

  async function assertContact(tx: Tx, tenantId: string, contactId: string) {
    const [c] = await tx.select({ status: contact.status, name: contact.name }).from(contact).where(and(eq(contact.tenantId, tenantId), eq(contact.id, contactId)));
    if (!c) throw new HttpError(400, 'invalid_contact', 'unknown contact');
    if (c.status !== 'active') throw new HttpError(409, 'contact_archived', 'the contact is archived');
    return c;
  }

  /** Kontrol hesabı verilmezse türüne uygun ilk etkin hesap (koda göre): alacak (receivable) veya borç (payable). */
  async function controlAccount(tx: Tx, tenantId: string, kind: string, given: string | undefined) {
    if (given) return given;
    const subtype = kind === 'bill' ? 'payable' : 'receivable';
    const [a] = await tx.select({ id: account.id }).from(account)
      .where(and(eq(account.tenantId, tenantId), eq(account.subtype, subtype), eq(account.status, 'active'))).orderBy(asc(account.code)).limit(1);
    if (!a) throw new HttpError(400, 'no_control_account', `create an account with subtype ${subtype} first`);
    return a.id;
  }

  function entryDescription(kind: string, contactName: string, reference?: string | null) {
    const label = kind === 'sales' ? 'Sales invoice' : kind === 'credit_note' ? 'Credit note' : 'Supplier bill';
    return `${label} · ${contactName}${reference ? ` · ${reference}` : ''}`.slice(0, 500);
  }

  async function insertInvoiceLines(tx: Tx, tenantId: string, invoiceId: string, lines: ParsedLine[]) {
    await tx.insert(invoiceLine).values(lines.map((l, i) => ({
      tenantId, invoiceId, lineNo: i + 1, description: l.description, accountId: l.accountId,
      quantity: l.quantity, unitPriceMinor: l.unitPriceMinor, amountMinor: l.amountMinor, isTax: l.isTax,
      taxRateVersionId: l.tax?.versionId ?? null, taxBaseMinor: l.tax?.baseMinor ?? null, taxComputedMinor: l.tax?.computedMinor ?? null,
      taxBaseLineNo: l.tax?.baseLineNo ?? null,
    })));
  }

  /** Aynı idempotency anahtarı: aynı istek → aynı kayıt (200), farklı → 409. Eşzamanlı ikinci istek benzersizlik ihlalinden döner. */
  async function withIdempotency<T>(request: FastifyRequest, reply: FastifyReply, table: 'invoice' | 'payment',
    run: (setKey: (key: string | undefined, hash: string) => void) => Promise<{ status: number; view: T }>,
    replayView: (tx: Tx, tenantId: string, id: string) => Promise<T>) {
    let key: string | undefined;
    let hash = '';
    try {
      const result = await run((k, h) => { key = k; hash = h; });
      return reply.status(result.status).send(result.view);
    } catch (error) {
      if (key && ledger.uniqueViolation(error, `${table}_idempotency_uq`)) {
        const me = options.user(request);
        const tenantId = idParam(request, 'id');
        const view = await withContext(db, { userId: me.id, tenantId }, async (tx) => {
          const t = table === 'invoice' ? invoice : payment;
          const [e] = await tx.select({ id: t.id, hash: t.requestHash }).from(t).where(and(eq(t.tenantId, tenantId), eq(t.idempotencyKey, key!)));
          if (!e || e.hash !== hash) throw new HttpError(409, 'idempotency_conflict', 'this idempotency key was used with a different request');
          return replayView(tx, tenantId, e.id);
        });
        return reply.status(200).send(view);
      }
      throw error;
    }
  }

  async function existingByKey(tx: Tx, table: 'invoice' | 'payment', tenantId: string, key: string | undefined, hash: string) {
    if (!key) return null;
    const t = table === 'invoice' ? invoice : payment;
    const [e] = await tx.select({ id: t.id, hash: t.requestHash }).from(t).where(and(eq(t.tenantId, tenantId), eq(t.idempotencyKey, key)));
    if (!e) return null;
    if (e.hash !== hash) throw new HttpError(409, 'idempotency_conflict', 'this idempotency key was used with a different request');
    return e.id;
  }

  // ---------------------------------------------------------------- faturalar
  const ListQuery = z.object({ kind: z.enum(['sales', 'credit_note', 'bill']).optional() });

  app.get(`${base}/invoices`, async (request) =>
    inTenant(request, 'ledger.read', async (tx, ctx) => {
      const q = parse(ListQuery, request.query);
      const rows = await tx.select().from(invoice)
        .where(and(eq(invoice.tenantId, ctx.tenantId), q.kind ? eq(invoice.kind, q.kind) : undefined))
        .orderBy(desc(invoice.issueDate), desc(invoice.createdAt)).limit(500);
      return summaries(tx, ctx.tenantId, rows);
    }));

  app.get(`${base}/invoices/:invoiceId`, async (request) =>
    inTenant(request, 'ledger.read', (tx, ctx) => invoiceView(tx, ctx.tenantId, idParam(request, 'invoiceId'))));

  app.post(`${base}/invoices`, async (request, reply) =>
    withIdempotency(request, reply, 'invoice', (setKey) => inTenant(request, 'ledger.write', async (tx, ctx) => {
      const body = parse(CreateInvoiceBody, request.body);
      const hash = ledger.requestHash({ ...body, idempotencyKey: undefined });
      setKey(body.idempotencyKey, hash);
      const existing = await existingByKey(tx, 'invoice', ctx.tenantId, body.idempotencyKey, hash);
      if (existing) return { status: 200, view: await invoiceView(tx, ctx.tenantId, existing) };
      const { currency } = await ledger.baseCurrency(tx, ctx.tenantId);
      const { lines, total } = await expandTaxLines(tx, ctx.tenantId, body.lines, currency, body.issueDate);
      const c = await assertContact(tx, ctx.tenantId, body.contactId);
      const control = await controlAccount(tx, ctx.tenantId, body.kind, body.controlAccountId);
      await assertAccounts(tx, ctx.tenantId, [control, ...lines.map((l) => l.accountId)]);
      const supplierReference = body.kind === 'bill' ? body.supplierReference : null;
      const invoiceId = randomUUID();
      const entryId = randomUUID();
      await tx.insert(journalEntry).values({
        id: entryId, tenantId: ctx.tenantId, entryDate: body.issueDate, currency,
        description: entryDescription(body.kind, c.name, supplierReference), sourceType: sourceType(body.kind), sourceId: invoiceId,
      });
      await tx.insert(invoice).values({
        id: invoiceId, tenantId: ctx.tenantId, kind: body.kind, contactId: body.contactId, issueDate: body.issueDate, dueDate: body.dueDate,
        supplierReference, terms: body.terms ?? null, notes: body.notes, controlAccountId: control, currency, totalMinor: total,
        journalEntryId: entryId, idempotencyKey: body.idempotencyKey ?? null, requestHash: body.idempotencyKey ? hash : null,
      });
      // Kaydın satırları faturadan veritabanı tetikleyicisince üretilir (0016, A25).
      await insertInvoiceLines(tx, ctx.tenantId, invoiceId, lines);
      await doAudit(tx, request, ctx, 'invoice.created', 'invoice', invoiceId, { kind: body.kind, lines: lines.length });
      return { status: 201, view: await invoiceView(tx, ctx.tenantId, invoiceId) };
    }), invoiceView));

  app.patch(`${base}/invoices/:invoiceId`, async (request) =>
    inTenant(request, 'ledger.write', async (tx, ctx) => {
      const invoiceId = idParam(request, 'invoiceId');
      const body = parse(UpdateInvoiceBody, request.body);
      const r = await loadInvoice(tx, ctx.tenantId, invoiceId);
      const states = await invoiceStates(tx, ctx.tenantId, [r.id]);
      if (states.get(r.id)!.entryStatus !== 'draft') throw new HttpError(409, 'invoice_immutable', 'only a draft invoice can be changed; void it or issue a credit note instead');
      if (r.kind !== 'bill' && body.supplierReference !== undefined) throw new HttpError(400, 'invalid_request', 'supplierReference: only supplier bills have one');
      if (r.kind === 'credit_note' && (body.dueDate !== undefined || body.contactId !== undefined || body.controlAccountId !== undefined)) {
        throw new HttpError(400, 'invalid_request', 'a credit note follows its invoice; only date, notes and lines can change');
      }
      const issueDate = body.issueDate ?? r.issueDate;
      const dueDate = r.kind === 'credit_note' ? null : body.dueDate ?? r.dueDate;
      if (dueDate !== null && dueDate < issueDate) throw new HttpError(400, 'invalid_request', 'dueDate: the due date cannot be before the issue date');
      const contactId = body.contactId ?? r.contactId;
      await assertContact(tx, ctx.tenantId, contactId);
      const control = body.controlAccountId ?? r.controlAccountId;
      let lines: ParsedLine[];
      let total = r.totalMinor;
      if (body.lines) {
        ({ lines, total } = await expandTaxLines(tx, ctx.tenantId, body.lines, r.currency, issueDate));
      } else {
        lines = (await tx.select().from(invoiceLine).where(and(eq(invoiceLine.tenantId, ctx.tenantId), eq(invoiceLine.invoiceId, r.id))).orderBy(asc(invoiceLine.lineNo)))
          .map((l) => ({ description: l.description, accountId: l.accountId, quantity: l.quantity, unitPriceMinor: l.unitPriceMinor, amountMinor: l.amountMinor, isTax: l.isTax }));
      }
      await assertAccounts(tx, ctx.tenantId, [control, ...lines.map((l) => l.accountId)]);
      const supplierReference = r.kind === 'bill' ? body.supplierReference ?? r.supplierReference : null;
      await tx.update(invoice).set({
        contactId, issueDate, dueDate, controlAccountId: control, supplierReference, totalMinor: total,
        ...(body.terms !== undefined ? { terms: body.terms } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
      }).where(and(eq(invoice.tenantId, ctx.tenantId), eq(invoice.id, r.id)));
      // Kaydın başlığı ve satırları faturadan veritabanı tetikleyicisince yeniden üretilir (0016, A25).
      if (body.lines) {
        await tx.delete(invoiceLine).where(and(eq(invoiceLine.tenantId, ctx.tenantId), eq(invoiceLine.invoiceId, r.id)));
        await insertInvoiceLines(tx, ctx.tenantId, r.id, lines);
      }
      await doAudit(tx, request, ctx, 'invoice.updated', 'invoice', r.id, { fields: Object.keys(body) });
      return invoiceView(tx, ctx.tenantId, r.id);
    }));

  // Durum geçişleri yalnız defter motorundan: "post" satış faturası ve dekontta kesmek (numara burada verilir).
  for (const [path, permission, to, validate, action] of [
    ['submit', 'ledger.write', 'pending_approval', true, 'journal.submitted'],
    ['approve', 'ledger.approve', 'approved', true, 'journal.approved'],
    ['reject', 'ledger.approve', 'draft', false, 'journal.rejected'],
    ['post', 'ledger.write', 'posted', true, 'journal.posted'],
  ] as const) {
    app.post(`${base}/invoices/:invoiceId/${path}`, async (request) =>
      inTenant(request, permission, async (tx, ctx) => {
        const r = await loadInvoice(tx, ctx.tenantId, idParam(request, 'invoiceId'));
        await ledger.setEntryStatus(tx, request, ctx, r.journalEntryId, to, action, validate);
        if (to === 'posted') await doAudit(tx, request, ctx, r.kind === 'bill' ? 'bill.recorded' : 'invoice.issued', 'invoice', r.id);
        return invoiceView(tx, ctx.tenantId, r.id);
      }));
  }

  /** İptal = bağlı kaydın ters kaydı + iptal satırı (veritabanı bağlı kaydın başka yoldan ters çevrilmesini reddeder). */
  async function voidLinked(tx: Tx, request: FastifyRequest, ctx: { tenantId: string; userId: string }, target: { invoiceId?: string; paymentId?: string },
    entryId: string, body: z.output<typeof VoidBody>) {
    const hash = ledger.requestHash({ void: target, date: body.date, reason: body.reason ?? '' });
    // Reddedilmiş (taslağa dönmüş) iptal belge yolundan yeniden gönderilir; genel yevmiyeden düzenlenemez (A25).
    const [existing] = await tx.select({ entryId: documentVoid.reversalEntryId, status: journalEntry.status, date: journalEntry.entryDate, reason: documentVoid.reason }).from(documentVoid)
      .innerJoin(journalEntry, and(eq(journalEntry.tenantId, documentVoid.tenantId), eq(journalEntry.id, documentVoid.reversalEntryId)))
      .where(and(eq(documentVoid.tenantId, ctx.tenantId),
        target.invoiceId ? eq(documentVoid.invoiceId, target.invoiceId) : eq(documentVoid.paymentId, target.paymentId!)));
    if (existing) {
      if (existing.status !== 'draft') throw new HttpError(409, 'already_voided', 'this document has already been voided');
      // Yeniden gönderme yalnız aynı tarih ve gerekçeyle (K72): iptal satırı yalnız eklenir, kayıt başlığı belgeden
      // üretilir; farklı değerler sessizce yok sayılmaz, açıkça reddedilir.
      if (String(existing.date) !== body.date || existing.reason !== (body.reason ?? '')) {
        throw new HttpError(409, 'void_resubmit_changes_not_allowed', 'a rejected void is resubmitted with its original date and reason');
      }
      const settings = await tx.execute<{ require_approval: boolean }>(sql`select require_approval from ledger_settings where tenant_id = ${ctx.tenantId}`);
      const to = settings.rows[0]?.require_approval ? 'pending_approval' : 'posted';
      await ledger.setEntryStatus(tx, request, ctx, existing.entryId, to, to === 'posted' ? 'journal.posted' : 'journal.submitted', true);
      return hash;
    }
    await ledger.reverseInTx(tx, request, ctx, entryId, body.date, body.idempotencyKey, hash, {
      linked: true,
      beforeStatus: async (reversalId) => {
        await tx.insert(documentVoid).values({
          tenantId: ctx.tenantId, invoiceId: target.invoiceId ?? null, paymentId: target.paymentId ?? null,
          reversalEntryId: reversalId, reason: body.reason ?? '',
        });
      },
    });
    return hash;
  }

  async function replayVoid<T>(request: FastifyRequest, reply: FastifyReply, run: (keep: (key: string | undefined, hash: string) => void) => Promise<T>, view: (tx: Tx, tenantId: string) => Promise<T>) {
    let key: string | undefined;
    let hash = '';
    try {
      return reply.status(200).send(await run((k, h) => { key = k; hash = h; }));
    } catch (error) {
      if (key && ledger.uniqueViolation(error, 'journal_entry_idempotency_uq')) {
        const me = options.user(request);
        const tenantId = idParam(request, 'id');
        const out = await withContext(db, { userId: me.id, tenantId }, async (tx) => {
          const [e] = await tx.select({ hash: journalEntry.requestHash }).from(journalEntry)
            .where(and(eq(journalEntry.tenantId, tenantId), eq(journalEntry.idempotencyKey, key!)));
          if (!e || e.hash !== hash) throw new HttpError(409, 'idempotency_conflict', 'this idempotency key was used with a different request');
          return view(tx, tenantId);
        });
        return reply.status(200).send(out);
      }
      throw error;
    }
  }

  app.post(`${base}/invoices/:invoiceId/void`, async (request, reply) =>
    replayVoid(request, reply, (keep) => inTenant(request, 'ledger.write', async (tx, ctx) => {
      const r = await loadInvoice(tx, ctx.tenantId, idParam(request, 'invoiceId'));
      const body = parse(VoidBody, request.body);
      const states = await invoiceStates(tx, ctx.tenantId, [r.id]);
      const s = states.get(r.id)!;
      if (s.entryStatus !== 'posted') throw new HttpError(409, 'not_posted', 'only an issued invoice can be voided');
      if (s.paid + s.credited > 0n) throw new HttpError(409, 'invoice_has_payments', 'void the payments and credit notes of this invoice first');
      keep(body.idempotencyKey, ledger.requestHash({ void: { invoiceId: r.id }, date: body.date, reason: body.reason ?? '' }));
      await voidLinked(tx, request, ctx, { invoiceId: r.id }, r.journalEntryId, body);
      await doAudit(tx, request, ctx, 'invoice.voided', 'invoice', r.id, { kind: r.kind });
      return invoiceView(tx, ctx.tenantId, r.id);
    }), (tx, tenantId) => invoiceView(tx, tenantId, idParam(request, 'invoiceId'))));

  // ---------------------------------------------------------------- alacak dekontu
  app.post(`${base}/invoices/:invoiceId/credit-notes`, async (request, reply) =>
    withIdempotency(request, reply, 'invoice', (setKey) => inTenant(request, 'ledger.write', async (tx, ctx) => {
      const original = await loadInvoice(tx, ctx.tenantId, idParam(request, 'invoiceId'));
      const body = parse(CreateCreditNoteBody, request.body);
      const hash = ledger.requestHash({ creditNoteOf: original.id, ...body, idempotencyKey: undefined });
      setKey(body.idempotencyKey, hash);
      const existing = await existingByKey(tx, 'invoice', ctx.tenantId, body.idempotencyKey, hash);
      if (existing) return { status: 200, view: await invoiceView(tx, ctx.tenantId, existing) };
      if (original.kind !== 'sales') throw new HttpError(400, 'credit_note_original', 'a credit note needs a sales invoice of the same customer');
      const s = (await invoiceStates(tx, ctx.tenantId, [original.id])).get(original.id)!;
      if (s.entryStatus !== 'posted' || s.voidStatus) throw new HttpError(409, 'invoice_not_open', 'the invoice is not issued or has been voided');
      if (body.issueDate < original.issueDate) throw new HttpError(400, 'dated_before_invoice', 'this cannot be dated before the invoice');
      const { lines, total } = await expandTaxLines(tx, ctx.tenantId, body.lines, original.currency, body.issueDate);
      // Ön denetim; son söz kesinleştirmede veritabanında (eşzamanlı tahsilat/dekont).
      if (total > original.totalMinor - s.paid - s.credited) throw new HttpError(409, 'credit_exceeds_open_balance', 'the credit note exceeds the open balance of the invoice');
      await assertAccounts(tx, ctx.tenantId, lines.map((l) => l.accountId));
      const [c] = await tx.select({ name: contact.name }).from(contact).where(and(eq(contact.tenantId, ctx.tenantId), eq(contact.id, original.contactId)));
      const id = randomUUID();
      const entryId = randomUUID();
      await tx.insert(journalEntry).values({
        id: entryId, tenantId: ctx.tenantId, entryDate: body.issueDate, currency: original.currency,
        description: entryDescription('credit_note', c?.name ?? '', invoiceNumber(original.kind, original.number)), sourceType: 'credit_note', sourceId: id,
      });
      await tx.insert(invoice).values({
        id, tenantId: ctx.tenantId, kind: 'credit_note', contactId: original.contactId, issueDate: body.issueDate, dueDate: null,
        notes: body.notes, originalInvoiceId: original.id, controlAccountId: original.controlAccountId, currency: original.currency, totalMinor: total,
        journalEntryId: entryId, idempotencyKey: body.idempotencyKey ?? null, requestHash: body.idempotencyKey ? hash : null,
      });
      await insertInvoiceLines(tx, ctx.tenantId, id, lines);
      await doAudit(tx, request, ctx, 'credit_note.created', 'invoice', id, { originalInvoiceId: original.id });
      return { status: 201, view: await invoiceView(tx, ctx.tenantId, id) };
    }), invoiceView));

  // ---------------------------------------------------------------- tahsilat ve ödeme (yalnız kayıt)
  async function paymentView(tx: Tx, tenantId: string, paymentId: string) {
    const [p] = await tx.select().from(payment).where(and(eq(payment.tenantId, tenantId), eq(payment.id, paymentId)));
    if (!p) throw notFound();
    return (await paymentViews(tx, tenantId, [p]))[0]!;
  }

  app.post(`${base}/invoices/:invoiceId/payments`, async (request, reply) =>
    withIdempotency(request, reply, 'payment', (setKey) => inTenant(request, 'ledger.write', async (tx, ctx) => {
      const inv = await loadInvoice(tx, ctx.tenantId, idParam(request, 'invoiceId'));
      const body = parse(RecordPaymentBody, request.body);
      const hash = ledger.requestHash({ paymentOf: inv.id, ...body, idempotencyKey: undefined });
      setKey(body.idempotencyKey, hash);
      const existing = await existingByKey(tx, 'payment', ctx.tenantId, body.idempotencyKey, hash);
      if (existing) return { status: 200, view: await paymentView(tx, ctx.tenantId, existing) };
      if (inv.kind === 'credit_note') throw new HttpError(400, 'payment_invoice_kind', 'receipts apply to sales invoices and payments to bills');
      const kind = inv.kind === 'sales' ? 'receipt' : 'payment';
      const s = (await invoiceStates(tx, ctx.tenantId, [inv.id])).get(inv.id)!;
      if (s.entryStatus !== 'posted' || s.voidStatus) throw new HttpError(409, 'invoice_not_open', 'the invoice is not issued or has been voided');
      if (body.date < inv.issueDate) throw new HttpError(400, 'dated_before_invoice', 'this cannot be dated before the invoice');
      const amountMinor = minorOf(body.amount, inv.currency);
      // Ön denetim; son söz kesinleştirmede veritabanında, fatura satırı kilitliyken (eşzamanlı tahsilat).
      if (amountMinor > inv.totalMinor - s.paid - s.credited) throw new HttpError(409, 'payment_exceeds_open_balance', 'the payment exceeds the open balance of the invoice');
      await assertAccounts(tx, ctx.tenantId, [body.cashAccountId]);
      const c = await tx.select({ name: contact.name }).from(contact).where(and(eq(contact.tenantId, ctx.tenantId), eq(contact.id, inv.contactId)));
      const id = randomUUID();
      const entryId = randomUUID();
      const label = kind === 'receipt' ? 'Customer receipt' : 'Supplier payment';
      await tx.insert(journalEntry).values({
        id: entryId, tenantId: ctx.tenantId, entryDate: body.date, currency: inv.currency,
        description: `${label} · ${c[0]?.name ?? ''} · ${invoiceNumber(inv.kind, inv.number) ?? inv.supplierReference ?? ''}`.slice(0, 500),
        sourceType: paymentSourceType(kind), sourceId: id,
      });
      await tx.insert(payment).values({
        id, tenantId: ctx.tenantId, kind, invoiceId: inv.id, payDate: body.date, amountMinor, currency: inv.currency,
        cashAccountId: body.cashAccountId, reference: body.reference ?? null, description: body.description, journalEntryId: entryId,
        idempotencyKey: body.idempotencyKey ?? null, requestHash: body.idempotencyKey ? hash : null,
      });
      // Satırlar ödemeden veritabanı tetikleyicisince üretilir (0016, A25).
      await doAudit(tx, request, ctx, 'payment.recorded', 'payment', id, { invoiceId: inv.id, kind });
      // Onay zorunluysa onaya gider (dört göz); değilse hemen kesinleşir.
      const settings = await tx.execute<{ require_approval: boolean }>(sql`select require_approval from ledger_settings where tenant_id = ${ctx.tenantId}`);
      const to = settings.rows[0]?.require_approval ? 'pending_approval' : 'posted';
      await ledger.setEntryStatus(tx, request, ctx, entryId, to, to === 'posted' ? 'journal.posted' : 'journal.submitted', true);
      return { status: 201, view: await paymentView(tx, ctx.tenantId, id) };
    }), paymentView));

  app.get(`${base}/payments/:paymentId`, async (request) =>
    inTenant(request, 'ledger.read', (tx, ctx) => paymentView(tx, ctx.tenantId, idParam(request, 'paymentId'))));

  async function loadPayment(tx: Tx, tenantId: string, paymentId: string) {
    const [p] = await tx.select().from(payment).where(and(eq(payment.tenantId, tenantId), eq(payment.id, paymentId)));
    if (!p) throw notFound();
    return p;
  }

  for (const [path, permission, to, validate, action] of [
    ['submit', 'ledger.write', 'pending_approval', true, 'journal.submitted'],
    ['approve', 'ledger.approve', 'approved', true, 'journal.approved'],
    ['reject', 'ledger.approve', 'draft', false, 'journal.rejected'],
    ['post', 'ledger.write', 'posted', true, 'journal.posted'],
  ] as const) {
    app.post(`${base}/payments/:paymentId/${path}`, async (request) =>
      inTenant(request, permission, async (tx, ctx) => {
        const p = await loadPayment(tx, ctx.tenantId, idParam(request, 'paymentId'));
        await ledger.setEntryStatus(tx, request, ctx, p.journalEntryId, to, action, validate);
        return paymentView(tx, ctx.tenantId, p.id);
      }));
  }

  app.post(`${base}/payments/:paymentId/void`, async (request, reply) =>
    replayVoid(request, reply, (keep) => inTenant(request, 'ledger.write', async (tx, ctx) => {
      const p = await loadPayment(tx, ctx.tenantId, idParam(request, 'paymentId'));
      const body = parse(VoidBody, request.body);
      keep(body.idempotencyKey, ledger.requestHash({ void: { paymentId: p.id }, date: body.date, reason: body.reason ?? '' }));
      await voidLinked(tx, request, ctx, { paymentId: p.id }, p.journalEntryId, body);
      await doAudit(tx, request, ctx, 'payment.voided', 'payment', p.id, { invoiceId: p.invoiceId });
      return paymentView(tx, ctx.tenantId, p.id);
    }), (tx, tenantId) => paymentView(tx, tenantId, idParam(request, 'paymentId'))));

  // ---------------------------------------------------------------- fatura bilgileri (yasal ad, adres)
  const emptyProfile = { legalName: '', address: '', taxId: '', email: '', phone: '', footer: '' };
  async function profileOf(tx: Tx, tenantId: string) {
    const [p] = await tx.select().from(invoiceProfile).where(eq(invoiceProfile.tenantId, tenantId));
    if (!p) return { ...emptyProfile };
    return { legalName: p.legalName, address: p.address, taxId: p.taxId, email: p.email, phone: p.phone, footer: p.footer };
  }

  app.get(`${base}/invoice-profile`, async (request) =>
    inTenant(request, 'ledger.read', (tx, ctx) => profileOf(tx, ctx.tenantId)));

  app.put(`${base}/invoice-profile`, async (request) =>
    inTenant(request, 'ledger.settings', async (tx, ctx) => {
      const body = parse(UpdateInvoiceProfileBody, request.body);
      const next = { ...(await profileOf(tx, ctx.tenantId)), ...body };
      await tx.insert(invoiceProfile).values({ tenantId: ctx.tenantId, ...next })
        .onConflictDoUpdate({ target: invoiceProfile.tenantId, set: next });
      await doAudit(tx, request, ctx, 'invoice_profile.updated', 'organization', ctx.tenantId, { fields: Object.keys(body) });
      return profileOf(tx, ctx.tenantId);
    }));

  // ---------------------------------------------------------------- PDF
  app.get(`${base}/invoices/:invoiceId/pdf`, async (request, reply) => {
    const data = await inTenant(request, 'ledger.read', async (tx, ctx) => {
      const r = await loadInvoice(tx, ctx.tenantId, idParam(request, 'invoiceId'));
      if (r.kind === 'bill') throw new HttpError(409, 'invoice_not_issued', 'supplier bills have no PDF here');
      if (r.number === null) throw new HttpError(409, 'invoice_not_issued', 'only an issued invoice has a PDF');
      const view = await invoiceView(tx, ctx.tenantId, r.id);
      const [org] = await tx.select({ displayName: organization.displayName, legalName: organization.legalName, locale: organization.locale })
        .from(organization).where(eq(organization.id, ctx.tenantId));
      const profile = await profileOf(tx, ctx.tenantId);
      const [buyer] = await tx.select().from(contact).where(and(eq(contact.tenantId, ctx.tenantId), eq(contact.id, r.contactId)));
      const locale = org?.locale === 'tr' ? 'tr' as const : 'en' as const;
      // 0016 öncesi kesilmiş satırda kesim anı bilgisi yoktur (hiçbir ortamda böyle satır yoktu); o zaman güncel bilgi.
      const frozen = r.sellerName !== null;
      const taxMinor = view.lines.filter((l) => l.isTax).reduce((s, l) => s + parseMoney(l.amount, r.currency).minor, 0n);
      return {
        filename: `${view.number}.pdf`,
        pdf: {
          locale, kind: r.kind as 'sales' | 'credit_note', number: view.number!, issueDate: r.issueDate, dueDate: r.dueDate,
          originalNumber: view.originalInvoice?.number ?? null, currency: r.currency,
          // Kesim anında faturaya sabitlenen satıcı/alıcı bilgileri (A24); sonradan yapılan değişiklikler basılmaz.
          seller: {
            name: pdfText(frozen ? r.sellerName : profile.legalName || org?.legalName || org?.displayName, 300),
            lines: (frozen
              ? [pdfText(r.sellerAddress, 500, true), pdfText(r.sellerTaxId, 50), pdfText(r.sellerEmail, 320), pdfText(r.sellerPhone, 50)]
              : [pdfText(profile.address, 500, true), pdfText(profile.taxId, 50), pdfText(profile.email, 320), pdfText(profile.phone, 50)]).filter(Boolean),
          },
          buyer: frozen
            ? { name: pdfText(r.buyerName, 200), lines: [pdfText(r.buyerTaxId, 50), pdfText(r.buyerEmail, 320)].filter(Boolean) }
            : { name: pdfText(buyer?.name, 200), lines: [pdfText(buyer?.taxId, 50), pdfText(buyer?.email, 320)].filter(Boolean) },
          stamp: view.status === 'voided' ? 'void' as const : view.status === 'void_pending' ? 'void_pending' as const : null,
          terms: r.terms ? pdfText(r.terms, 200) : null,
          notes: pdfText(r.notes, 2000, true),
          footer: pdfText(frozen ? r.sellerFooter : profile.footer, 500),
          lines: view.lines.map((l) => ({ description: pdfText(l.description, 500), quantity: l.quantity, unitPrice: l.unitPrice, amount: l.amount, isTax: l.isTax })),
          subtotal: fmt(r.totalMinor - taxMinor, r.currency), tax: fmt(taxMinor, r.currency), total: view.total,
        },
      };
    });
    let rendered;
    try {
      rendered = await renderInvoicePdf(data.pdf);
    } catch (error) {
      if (error instanceof PdfBusyError) throw new HttpError(503, 'busy', 'too many documents are being prepared; retry');
      throw error;
    }
    return reply
      .header('content-type', 'application/pdf')
      .header('content-disposition', contentDisposition(data.filename))
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('cache-control', 'private, no-store')
      .header('cross-origin-resource-policy', 'same-origin')
      .send(rendered.pdf);
  });

  // ---------------------------------------------------------------- tedarikçi faturası ekleri (K40, K48 altyapısı)
  const beforeBody = async (request: FastifyRequest) => {
    const session = await options.auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) throw new HttpError(401, 'unauthenticated', 'sign in required');
    const tenantId = idParam(request, 'id');
    const invoiceId = idParam(request, 'invoiceId');
    await withContext(db, { userId: session.user.id, tenantId }, async (tx) => {
      const r = await tx.execute<{ role: Role | null }>(sql`select app.member_role(${tenantId}::uuid) as role`);
      const role = r.rows[0]?.role;
      if (!role) throw notFound();
      if (!can(role, 'ledger.write')) throw new HttpError(403, 'forbidden', 'not allowed for your role');
      const inv = await loadInvoice(tx, tenantId, invoiceId);
      const type = String(request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
      if (type !== 'application/octet-stream') throw new HttpError(415, 'unsupported_media_type', 'send the file as application/octet-stream');
      if (inv.kind !== 'bill') throw new HttpError(409, 'attachment_invoice_kind', 'only supplier bills hold attachments');
    });
  };

  app.post(`${base}/invoices/:invoiceId/attachments`, { onRequest: beforeBody }, async (request, reply) => {
    // Depoya yazmadan önce zararlı yazılım taraması (K74).
    await guardUpload(request, 'invoice', idParam(request, 'invoiceId'));
    const created = await inTenant(request, 'ledger.write', async (tx, ctx) => {
      const invoiceId = idParam(request, 'invoiceId');
      await loadInvoice(tx, ctx.tenantId, invoiceId);
      const body = request.body;
      if (!Buffer.isBuffer(body)) throw new HttpError(415, 'unsupported_file_type', 'send the file as application/octet-stream');
      if (body.length === 0) throw new HttpError(400, 'empty_file', 'the file is empty');
      if (body.length > MAX_ATTACHMENT_BYTES) throw new HttpError(413, 'file_too_large', 'the file is too large');
      const type = detectFileType(body);
      if (!type) throw new HttpError(415, 'unsupported_file_type', 'only PDF, PNG, JPEG and WebP files are accepted');
      let raw = '';
      try {
        raw = decodeURIComponent(String(request.headers['x-file-name'] ?? ''));
      } catch {
        raw = '';
      }
      const name = safeDisplayName(raw, type);
      const [usage] = await tx.select({ n: sql<number>`count(*)::int`, bytes: sql<string>`coalesce(sum(${attachment.sizeBytes}), 0)::text` })
        .from(attachment).where(and(eq(attachment.tenantId, ctx.tenantId), eq(attachment.invoiceId, invoiceId)));
      if (usage!.n >= MAX_ATTACHMENTS_PER_DOCUMENT || BigInt(usage!.bytes) + BigInt(body.length) > BigInt(MAX_DOCUMENT_BYTES)) {
        throw new HttpError(409, 'attachment_limit', 'a document holds at most 20 receipts and 50 MiB');
      }
      const { key, sha256: digest } = await store.put(ctx.tenantId, body);
      try {
        const [row] = await tx.insert(attachment).values({
          tenantId: ctx.tenantId, invoiceId, storageKey: key, displayName: name, contentType: type, sizeBytes: body.length, sha256: digest,
        }).returning();
        await doAudit(tx, request, ctx, 'attachment.added', 'invoice', invoiceId, { attachmentId: row!.id, contentType: type, size: body.length });
        return { id: row!.id, name, contentType: type, size: body.length, createdAt: row!.createdAt.toISOString() };
      } catch (error) {
        await store.discard(key);
        throw error;
      }
    });
    return reply.status(201).send(created);
  });

  // ---------------------------------------------------------------- yaşlandırma (yalnız defterden, A15)
  const AgingQuery = z.object({ asOf: IsoDate, format: z.enum(['json', 'csv']).default('json') });

  /**
   * Fatura başına açık tutar, faturanın kontrol hesabındaki kesinleşmiş satırların toplamıdır (fatura kaydı,
   * tahsilat/ödeme ve dekont kayıtları ile hepsinin ters kayıtları; tarih ≤ asOf). Kontrol hesaplarına elle atılan
   * kayıtlar hiçbir faturaya ait değildir: defter bakiyesiyle fark ayrı satırda her zaman gösterilir.
   */
  async function aging(tx: Tx, tenantId: string, kind: 'receivable' | 'payable', asOf: string) {
    const invoiceKind = kind === 'receivable' ? 'sales' : 'bill';
    const sign = kind === 'receivable' ? 1n : -1n;
    const r = await tx.execute<{ id: string; number: string | null; supplier_reference: string | null; contact_id: string; contact_name: string; issue_date: string; due_date: string; open: string; days: number }>(sql`
      with src as (
        select i.id as invoice_id, 'sales_invoice' as st, i.id::text as sid from invoice i where i.tenant_id = ${tenantId} and i.kind = 'sales'
        union all select i.id, 'bill', i.id::text from invoice i where i.tenant_id = ${tenantId} and i.kind = 'bill'
        union all select c.original_invoice_id, 'credit_note', c.id::text from invoice c where c.tenant_id = ${tenantId} and c.kind = 'credit_note'
        union all select p.invoice_id, case p.kind when 'receipt' then 'customer_receipt' else 'supplier_payment' end, p.id::text
                    from payment p where p.tenant_id = ${tenantId}
      ), amounts as (
        select s.invoice_id, sum(l.amount_minor) as total
          from src s
          join journal_entry j on j.tenant_id = ${tenantId} and j.source_type = s.st and j.source_id = s.sid and j.status = 'posted' and j.entry_date <= ${asOf}::date
          join invoice i on i.tenant_id = ${tenantId} and i.id = s.invoice_id
          join journal_line l on l.tenant_id = j.tenant_id and l.entry_id = j.id and l.account_id = i.control_account_id
         group by s.invoice_id
      )
      select i.id, i.number::text as number, i.supplier_reference, i.contact_id, c.name as contact_name,
             to_char(i.issue_date, 'YYYY-MM-DD') as issue_date, to_char(i.due_date, 'YYYY-MM-DD') as due_date,
             a.total::text as open, (${asOf}::date - i.due_date) as days
        from amounts a
        join invoice i on i.tenant_id = ${tenantId} and i.id = a.invoice_id and i.kind = ${invoiceKind}
        join contact c on c.tenant_id = i.tenant_id and c.id = i.contact_id
       where a.total <> 0
       order by c.name, i.due_date, i.issue_date, i.id`);
    const ledgerRow = await tx.execute<{ total: string }>(sql`
      select coalesce(sum(l.amount_minor), 0)::text as total
        from journal_line l
        join journal_entry j on j.tenant_id = l.tenant_id and j.id = l.entry_id and j.status = 'posted' and j.entry_date <= ${asOf}::date
        join account a on a.tenant_id = l.tenant_id and a.id = l.account_id
       where l.tenant_id = ${tenantId} and a.subtype = ${kind === 'receivable' ? 'receivable' : 'payable'}`);
    const [{ currency }] = (await tx.execute<{ currency: string }>(sql`select base_currency as currency from organization where id = ${tenantId}`)).rows as [{ currency: string }];
    type Bucket = (typeof agingBuckets)[number];
    const bucketOf = (days: number): Bucket => (days <= 0 ? 'current' : days <= 30 ? 'days_1_30' : days <= 60 ? 'days_31_60' : days <= 90 ? 'days_61_90' : 'days_over_90');
    const zero = (): Record<Bucket | 'total', bigint> => ({ current: 0n, days_1_30: 0n, days_31_60: 0n, days_61_90: 0n, days_over_90: 0n, total: 0n });
    const totals = zero();
    const byContact = new Map<string, { name: string; sums: ReturnType<typeof zero> }>();
    const invoices = r.rows.map((x) => {
      const open = sign * BigInt(x.open);
      const bucket = bucketOf(Number(x.days));
      const entry = byContact.get(x.contact_id) ?? { name: x.contact_name, sums: zero() };
      entry.sums[bucket] += open; entry.sums.total += open;
      byContact.set(x.contact_id, entry);
      totals[bucket] += open; totals.total += open;
      return {
        invoiceId: x.id, number: invoiceNumber(invoiceKind, x.number === null ? null : BigInt(x.number)), supplierReference: x.supplier_reference,
        contact: { id: x.contact_id, name: x.contact_name }, issueDate: x.issue_date, dueDate: x.due_date,
        daysOverdue: Math.max(0, Number(x.days)), bucket, open: fmt(open, currency),
      };
    });
    const ledgerBalance = sign * BigInt(ledgerRow.rows[0]!.total);
    const amounts = (s: ReturnType<typeof zero>) => ({
      current: fmt(s.current, currency), days_1_30: fmt(s.days_1_30, currency), days_31_60: fmt(s.days_31_60, currency),
      days_61_90: fmt(s.days_61_90, currency), days_over_90: fmt(s.days_over_90, currency), total: fmt(s.total, currency),
    });
    return {
      kind, asOf, currency,
      contacts: [...byContact.entries()].map(([id, c]) => ({ contact: { id, name: c.name }, ...amounts(c.sums) })),
      invoices,
      totals: amounts(totals),
      ledgerBalance: fmt(ledgerBalance, currency),
      difference: fmt(ledgerBalance - totals.total, currency),
      consistent: ledgerBalance === totals.total,
    };
  }

  for (const [path, kind] of [['ar-aging', 'receivable'], ['ap-aging', 'payable']] as const) {
    app.get(`${base}/reports/${path}`, async (request, reply) => {
      const { q, result } = await inTenant(request, 'ledger.read', async (tx, ctx) => {
        const q = parse(AgingQuery, request.query);
        return { q, result: await aging(tx, ctx.tenantId, kind, q.asOf) };
      });
      if (q.format !== 'csv') return reply.send(result);
      const header = [csvText('contact'), csvText('current'), csvText('1-30'), csvText('31-60'), csvText('61-90'), csvText('90+'), csvText('total')];
      const row = (name: string, a: typeof result.totals) => [csvText(name), csvAmount(a.current), csvAmount(a.days_1_30), csvAmount(a.days_31_60), csvAmount(a.days_61_90), csvAmount(a.days_over_90), csvAmount(a.total)];
      const blank = () => [csvText(''), csvText(''), csvText(''), csvText(''), csvText(''), csvText('')];
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="${path}-${q.asOf}.csv"`)
        .header('x-content-type-options', 'nosniff')
        .header('cache-control', 'private, no-store')
        .send(csvDocument([
          header,
          ...result.contacts.map((c) => row(c.contact.name, c)),
          row('TOTAL', result.totals),
          [csvText('LEDGER BALANCE'), ...blank().slice(0, 5), csvAmount(result.ledgerBalance)],
          // Defterle fark her zaman yazılır (sıfır olsa da), gizlenmez.
          [csvText('DIFFERENCE WITH LEDGER'), ...blank().slice(0, 5), csvAmount(result.difference)],
        ]));
    });
  }
  return { aging };
}
