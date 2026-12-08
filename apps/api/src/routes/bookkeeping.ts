// Günlük defter tutma: müşteri/tedarikçi, gelir/gider belgesi, fiş eki.
// Belgenin muhasebe etkisi yalnız bağlı yevmiye kaydıdır; durum geçişleri, dört göz, dönem kilidi ve
// ters kayıt defter modülünün (routes/ledger.ts) aynı fonksiyonlarıyla yapılır. İkinci bir muhasebe yolu yoktur.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { money, parseMoney, taxExclusive, taxInclusive, toDecimalString, MoneyError, type AuditAction } from '@accrora/core';
import {
  CreateContactBody,
  CreateDocumentBody,
  UpdateContactBody,
  UpdateDocumentBody,
  VoidDocumentBody,
  type Role,
} from '@accrora/api-client/contract';
import { audit } from '../audit.ts';
import { withContext, type Db, type Tx } from '../db/client.ts';
import { account, attachment, contact, journalEntry, ledgerDocument } from '../db/schema.ts';
import { contentDisposition, detectFileType, MAX_ATTACHMENT_BYTES, safeDisplayName } from '../files.ts';
import { HttpError, notFound, parse } from '../http.ts';
import type { Permission } from '../permissions.ts';
import { sha256, type AttachmentStore } from '../storage.ts';
import type { QuarantineStore } from '../storage.ts';
import type { MalwareScanner } from '../malware.ts';
import { uploadGuard } from './uploads.ts';
import type { registerLedger } from './ledger.ts';
import { resolveTaxRate, taxVersionInfo } from './tax.ts';
import { rateText, resolveFx, toBase, toBaseOrZero, type FxContext } from '../fx.ts';
import { fromNodeHeaders } from 'better-auth/node';
import type { Auth } from '../auth.ts';
import { can } from '../permissions.ts';
import type { PlanGuard } from '../entitlements.ts';

type InTenant = <T>(
  request: FastifyRequest,
  permission: Permission,
  fn: (tx: Tx, ctx: { userId: string; tenantId: string; role: Role; plan: PlanGuard }) => Promise<T>,
) => Promise<T>;

export interface BookkeepingOptions {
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

export const MAX_ATTACHMENTS_PER_DOCUMENT = 20;
export const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024;

const uuid = z.uuid();
const DUPLICATE_WINDOW_DAYS = 7;

function idParam(request: FastifyRequest, name: string): string {
  const value = (request.params as Record<string, string | undefined>)[name];
  if (!uuid.safeParse(value).success) throw notFound();
  return value!;
}

function positiveMinor(text: string, currency: string): bigint {
  try {
    const m = parseMoney(text, currency);
    if (m.minor <= 0n) throw new HttpError(400, 'invalid_amount', 'amount must be positive');
    return m.minor;
  } catch (error) {
    if (error instanceof MoneyError) throw new HttpError(400, 'invalid_amount', error.message);
    throw error;
  }
}

export async function registerBookkeeping(app: FastifyInstance, options: BookkeepingOptions) {
  const { db, inTenant, meta, ledger, store } = options;
  const guardUpload = uploadGuard({ scanner: options.scanner, quarantine: options.quarantine, inTenant, meta });
  const base = '/v1/organizations/:id';

  // Ham dosya gövdesi yalnız bu içerik türüyle ve yalnız ek uç noktasında; sınır bu ayrıştırıcıda.
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_ATTACHMENT_BYTES },
    (_request, body, done) => done(null, body));

  const doAudit = (tx: Tx, request: FastifyRequest, ctx: { tenantId: string; userId: string }, action: AuditAction, targetType: string, targetId: string, metadata: Record<string, unknown> = {}) =>
    audit(tx, { tenantId: ctx.tenantId, actorUserId: ctx.userId, action, targetType, targetId, metadata, ...meta(request) });

  // ---------------------------------------------------------------- kişiler
  const contactView = (c: typeof contact.$inferSelect) => ({
    id: c.id, kind: c.kind, name: c.name, email: c.email, taxId: c.taxId, notes: c.notes, status: c.status,
  });

  app.get(`${base}/contacts`, async (request) =>
    inTenant(request, 'ledger.read', async (tx, ctx) =>
      (await tx.select().from(contact).where(eq(contact.tenantId, ctx.tenantId)).orderBy(asc(contact.name))).map(contactView)));

  app.post(`${base}/contacts`, async (request, reply) => {
    const created = await inTenant(request, 'ledger.write', async (tx, ctx) => {
      const body = parse(CreateContactBody, request.body);
      const [row] = await tx.insert(contact).values({
        tenantId: ctx.tenantId, kind: body.kind, name: body.name, email: body.email ?? null, taxId: body.taxId ?? null, notes: body.notes ?? null,
      }).returning();
      await doAudit(tx, request, ctx, 'contact.created', 'contact', row!.id, { kind: body.kind });
      return contactView(row!);
    });
    return reply.status(201).send(created);
  });

  app.patch(`${base}/contacts/:contactId`, async (request) =>
    inTenant(request, 'ledger.write', async (tx, ctx) => {
      const contactId = idParam(request, 'contactId');
      const body = parse(UpdateContactBody, request.body);
      const [row] = await tx.update(contact).set(body).where(and(eq(contact.tenantId, ctx.tenantId), eq(contact.id, contactId))).returning();
      if (!row) throw notFound();
      await doAudit(tx, request, ctx, 'contact.updated', 'contact', contactId, { fields: Object.keys(body) });
      return contactView(row);
    }));

  for (const [path, status] of [['archive', 'archived'], ['unarchive', 'active']] as const) {
    app.post(`${base}/contacts/:contactId/${path}`, async (request) =>
      inTenant(request, 'ledger.write', async (tx, ctx) => {
        const contactId = idParam(request, 'contactId');
        const [row] = await tx.update(contact).set({ status }).where(and(eq(contact.tenantId, ctx.tenantId), eq(contact.id, contactId))).returning();
        if (!row) throw notFound();
        await doAudit(tx, request, ctx, `contact.${path}d`, 'contact', contactId);
        return contactView(row);
      }));
  }

  // ---------------------------------------------------------------- belgeler
  async function documentStatus(tx: Tx, tenantId: string, entryId: string) {
    const [e] = await tx.select({ status: journalEntry.status }).from(journalEntry)
      .where(and(eq(journalEntry.tenantId, tenantId), eq(journalEntry.id, entryId)));
    const [rev] = await tx.select({ id: journalEntry.id, status: journalEntry.status }).from(journalEntry)
      .where(and(eq(journalEntry.tenantId, tenantId), eq(journalEntry.reversalOf, entryId)));
    const status = rev ? (rev.status === 'posted' ? 'voided' : 'void_pending') : e!.status;
    return { status, voidEntryId: rev?.id ?? null };
  }

  async function summaries(tx: Tx, tenantId: string, rows: (typeof ledgerDocument.$inferSelect)[]) {
    const contactIds = [...new Set(rows.map((r) => r.contactId).filter((x): x is string => !!x))];
    const contacts = contactIds.length
      ? await tx.select({ id: contact.id, name: contact.name }).from(contact).where(and(eq(contact.tenantId, tenantId), inArray(contact.id, contactIds)))
      : [];
    const names = new Map(contacts.map((c) => [c.id, c.name]));
    const base = rows.length ? (await ledger.baseCurrency(tx, tenantId)).currency : '';
    const out = [];
    for (const r of rows) {
      const { status } = await documentStatus(tx, tenantId, r.journalEntryId);
      out.push({
        id: r.id, kind: r.kind, date: r.docDate, amount: toDecimalString(money(r.amountMinor, r.currency)), currency: r.currency,
        description: r.description, reference: r.reference,
        contact: r.contactId ? { id: r.contactId, name: names.get(r.contactId) ?? '' } : null,
        status,
        // G4: kur (ana para biriminde null) ve ana para birimindeki brüt (K180).
        exchangeRate: rateText(r.exchangeRate),
        baseAmount: toDecimalString(money(r.baseAmountMinor ?? r.amountMinor, base)),
      });
    }
    return out;
  }

  /** Olası mükerrer: aynı tür ve tutar, ±7 gün, aynı kişi veya aynı referans. Engellenmez, gösterilir. */
  async function duplicatesOf(tx: Tx, tenantId: string, d: typeof ledgerDocument.$inferSelect) {
    if (!d.contactId && !d.reference) return [];
    const rows = await tx.select().from(ledgerDocument).where(and(
      eq(ledgerDocument.tenantId, tenantId),
      eq(ledgerDocument.kind, d.kind),
      eq(ledgerDocument.amountMinor, d.amountMinor),
      ne(ledgerDocument.id, d.id),
      sql`abs(${ledgerDocument.docDate} - ${d.docDate}::date) <= ${DUPLICATE_WINDOW_DAYS}`,
      sql`((${ledgerDocument.contactId} is not null and ${ledgerDocument.contactId} = ${d.contactId}) or (${ledgerDocument.reference} is not null and lower(${ledgerDocument.reference}) = lower(${d.reference ?? ''})))`,
    )).orderBy(asc(ledgerDocument.docDate), asc(ledgerDocument.createdAt)).limit(20);
    return (await summaries(tx, tenantId, rows)).filter((x) => x.status !== 'voided');
  }

  async function loadDocument(tx: Tx, tenantId: string, documentId: string) {
    const [d] = await tx.select().from(ledgerDocument).where(and(eq(ledgerDocument.tenantId, tenantId), eq(ledgerDocument.id, documentId)));
    if (!d) throw notFound();
    return d;
  }

  /**
   * G3 belge vergisi (K174–K176): hariçte amount nettir, vergi eklenir; dahilde amount brüttür, net yarım yukarı yuvarlanır,
   * vergi kalandır. Kullanıcının tutarı hesaplananın yerine geçer (hesaplanan saklanır). Saklanan amount her zaman brüttür.
   */
  async function documentTax(tx: Tx, tenantId: string, o: { rateId: string | null; taxAmount?: string | undefined; mode: 'exclusive' | 'inclusive'; amountMinor: bigint; date: string; currency: string }) {
    if (!o.rateId) return { amountMinor: o.amountMinor, tax: null };
    const r = await resolveTaxRate(tx, tenantId, o.rateId, o.date);
    let override: bigint | undefined;
    if (o.taxAmount !== undefined) {
      try {
        override = parseMoney(o.taxAmount, o.currency).minor;
      } catch (error) {
        if (error instanceof MoneyError) throw new HttpError(400, 'invalid_amount', error.message);
        throw error;
      }
    }
    let gross: bigint; let computed: bigint;
    if (o.mode === 'inclusive') {
      gross = o.amountMinor;
      computed = taxInclusive(gross, r.rate).tax;
    } else {
      computed = taxExclusive(o.amountMinor, r.rate);
      gross = o.amountMinor + (override ?? computed);
    }
    const applied = override ?? computed;
    if (applied >= gross) throw new HttpError(400, 'invalid_amount', 'the tax must be less than the total');
    return { amountMinor: gross, tax: { versionId: r.versionId, accountId: r.accountId, taxMinor: applied, computedMinor: computed } };
  }
  const taxColumns = (t: Awaited<ReturnType<typeof documentTax>>['tax']) => ({
    taxRateVersionId: t?.versionId ?? null, taxAccountId: t?.accountId ?? null, taxMinor: t?.taxMinor ?? 0n, taxComputedMinor: t?.computedMinor ?? null,
  });
  /**
   * G4 (K180, K181): yabancı para belgesinde brüt ve vergi ayrı ayrı çekirdekle çevrilir (yarım yukarı); net ana tutar
   * farktır, kayıt kendiliğinden dengededir. Ana para biriminde sütunlar boştur.
   */
  const fxColumns = (fx: FxContext, grossMinor: bigint, taxMinor: bigint) => {
    if (fx.rate === null) return { exchangeRate: null, baseAmountMinor: null, baseTaxMinor: null };
    const baseAmountMinor = toBase(fx, grossMinor);
    const baseTaxMinor = toBaseOrZero(fx, taxMinor);
    if (baseTaxMinor >= baseAmountMinor) throw new HttpError(400, 'invalid_amount', 'the tax must be less than the total');
    return { exchangeRate: fx.rate, baseAmountMinor, baseTaxMinor };
  };

  async function documentView(tx: Tx, tenantId: string, documentId: string) {
    const d = await loadDocument(tx, tenantId, documentId);
    const info = d.taxRateVersionId ? (await taxVersionInfo(tx, tenantId, [d.taxRateVersionId])).get(d.taxRateVersionId)! : null;
    const f = (v: bigint) => toDecimalString(money(v, d.currency));
    const [summary] = await summaries(tx, tenantId, [d]);
    const { voidEntryId } = await documentStatus(tx, tenantId, d.journalEntryId);
    const files = await tx.select().from(attachment).where(and(eq(attachment.tenantId, tenantId), eq(attachment.documentId, d.id))).orderBy(asc(attachment.createdAt));
    return {
      ...summary!,
      categoryAccountId: d.categoryAccountId,
      paymentAccountId: d.paymentAccountId,
      journalEntryId: d.journalEntryId,
      voidEntryId,
      tax: info && d.taxRateVersionId ? {
        rateId: info.rateId, versionId: d.taxRateVersionId, name: info.name, rate: info.rate, accountId: d.taxAccountId!,
        net: f(d.amountMinor - d.taxMinor), amount: f(d.taxMinor), computed: f(d.taxComputedMinor!), overridden: d.taxMinor !== d.taxComputedMinor,
      } : null,
      attachments: files.map((f) => ({ id: f.id, name: f.displayName, contentType: f.contentType, size: f.sizeBytes, createdAt: f.createdAt.toISOString() })),
      possibleDuplicates: await duplicatesOf(tx, tenantId, d),
    };
  }

  async function assertAccounts(tx: Tx, tenantId: string, ids: string[]) {
    const found = await tx.select({ id: account.id }).from(account).where(and(eq(account.tenantId, tenantId), inArray(account.id, ids)));
    if (new Set(found.map((f) => f.id)).size !== new Set(ids).size) throw new HttpError(400, 'invalid_account', 'unknown account');
  }

  async function assertContact(tx: Tx, tenantId: string, contactId: string | null | undefined) {
    if (!contactId) return;
    const [c] = await tx.select({ status: contact.status }).from(contact).where(and(eq(contact.tenantId, tenantId), eq(contact.id, contactId)));
    if (!c) throw new HttpError(400, 'invalid_contact', 'unknown contact');
    if (c.status !== 'active') throw new HttpError(409, 'contact_archived', 'the contact is archived');
  }

  app.get(`${base}/documents`, async (request) =>
    inTenant(request, 'ledger.read', async (tx, ctx) => {
      const kind = (request.query as Record<string, string | undefined>).kind;
      const rows = await tx.select().from(ledgerDocument)
        .where(and(eq(ledgerDocument.tenantId, ctx.tenantId), kind === 'expense' || kind === 'income' ? eq(ledgerDocument.kind, kind) : undefined))
        .orderBy(desc(ledgerDocument.docDate), desc(ledgerDocument.createdAt)).limit(200);
      return summaries(tx, ctx.tenantId, rows);
    }));

  app.get(`${base}/documents/:documentId`, async (request) =>
    inTenant(request, 'ledger.read', (tx, ctx) => documentView(tx, ctx.tenantId, idParam(request, 'documentId'))));

  async function replayDocument(request: FastifyRequest, reply: FastifyReply, key: string, hash: string) {
    const me = options.user(request);
    const tenantId = idParam(request, 'id');
    const view = await withContext(db, { userId: me.id, tenantId }, async (tx) => {
      const [d] = await tx.select({ id: ledgerDocument.id, hash: ledgerDocument.requestHash }).from(ledgerDocument)
        .where(and(eq(ledgerDocument.tenantId, tenantId), eq(ledgerDocument.idempotencyKey, key)));
      if (!d) return null;
      if (d.hash !== hash) throw new HttpError(409, 'idempotency_conflict', 'this idempotency key was used with a different request');
      return documentView(tx, tenantId, d.id);
    });
    return view ? reply.status(200).send(view) : null;
  }

  /**
   * Belge oluşturmanın tek yolu (K38): uç nokta ve banka satırından kayıt (M5, K205) bunu çağırır. `body` doğrulanmış
   * CreateDocumentBody'dir; `post` verilirse aynı işlemde kesinleştirilir (dört göz açıksa veritabanı reddeder).
   */
  async function createDocumentInTx(tx: Tx, request: FastifyRequest, ctx: { tenantId: string; userId: string; plan: PlanGuard }, body: z.output<typeof CreateDocumentBody>,
    key: string | undefined, hash: string): Promise<{ status: number; view: Awaited<ReturnType<typeof documentView>>; documentId: string; entryId: string }> {
        if (key) {
          const [existing] = await tx.select({ id: ledgerDocument.id, hash: ledgerDocument.requestHash }).from(ledgerDocument)
            .where(and(eq(ledgerDocument.tenantId, ctx.tenantId), eq(ledgerDocument.idempotencyKey, key)));
          if (existing) {
            if (existing.hash !== hash) throw new HttpError(409, 'idempotency_conflict', 'this idempotency key was used with a different request');
            const view = await documentView(tx, ctx.tenantId, existing.id);
            return { status: 200, view, documentId: existing.id, entryId: view.journalEntryId };
          }
        }
        const { currency: baseCurrency } = await ledger.baseCurrency(tx, ctx.tenantId);
        const fx = resolveFx(baseCurrency, body.currency, body.exchangeRate);
        // Plan hakkı (K211): yeni yabancı para belgesi çoklu para birimi ister (mevcut belgeler düzenlenebilir).
        if (fx.rate !== null) await ctx.plan.requireFeature('multiCurrency');
        const currency = fx.currency;
        const taxed = await documentTax(tx, ctx.tenantId, {
          rateId: body.taxRateId ?? null, taxAmount: body.taxAmount, mode: body.taxMode, amountMinor: positiveMinor(body.amount, currency), date: body.date, currency,
        });
        const amountMinor = taxed.amountMinor;
        const fxCols = fxColumns(fx, amountMinor, taxed.tax?.taxMinor ?? 0n);
        await assertAccounts(tx, ctx.tenantId, [body.categoryAccountId, body.paymentAccountId]);
        await assertContact(tx, ctx.tenantId, body.contactId);
        const docId = randomUUID();
        const entryId = randomUUID();
        await tx.insert(journalEntry).values({
          id: entryId, tenantId: ctx.tenantId, entryDate: body.date, currency: baseCurrency, description: body.description,
          sourceType: body.kind, sourceId: docId,
        });
        await tx.insert(ledgerDocument).values({
          id: docId, tenantId: ctx.tenantId, kind: body.kind, docDate: body.date, contactId: body.contactId ?? null,
          description: body.description, reference: body.reference ?? null, amountMinor, currency,
          categoryAccountId: body.categoryAccountId, paymentAccountId: body.paymentAccountId, journalEntryId: entryId,
          ...taxColumns(taxed.tax), ...fxCols,
          idempotencyKey: key ?? null, requestHash: key ? hash : null,
        });
        // Kaydın satırları belgeden veritabanı tetikleyicisince üretilir (0016, A25).
        await doAudit(tx, request, ctx, `document.created`, 'document', docId, { kind: body.kind });
        if (body.post) await ledger.setEntryStatus(tx, request, ctx, entryId, 'posted', 'journal.posted', true);
        return { status: 201, view: await documentView(tx, ctx.tenantId, docId), documentId: docId, entryId };
  }

  app.post(`${base}/documents`, async (request, reply) => {
    let key: string | undefined;
    let hash = '';
    try {
      const result = await inTenant(request, 'ledger.write', async (tx, ctx) => {
        const body = parse(CreateDocumentBody, request.body);
        key = body.idempotencyKey;
        hash = ledger.requestHash({ ...body, idempotencyKey: undefined });
        return createDocumentInTx(tx, request, ctx, body, key, hash);
      });
      return reply.status(result.status).send(result.view);
    } catch (error) {
      if (key && ledger.uniqueViolation(error, 'ledger_document_idempotency_uq')) {
        const replayed = await replayDocument(request, reply, key, hash);
        if (replayed) return replayed;
      }
      throw error;
    }
  });

  app.patch(`${base}/documents/:documentId`, async (request) =>
    inTenant(request, 'ledger.write', async (tx, ctx) => {
      const documentId = idParam(request, 'documentId');
      const body = parse(UpdateDocumentBody, request.body);
      const d = await loadDocument(tx, ctx.tenantId, documentId);
      const { status } = await documentStatus(tx, ctx.tenantId, d.journalEntryId);
      if (status !== 'draft') throw new HttpError(409, 'document_immutable', 'only a draft can be edited; void it instead');
      const date = body.date ?? d.docDate;
      // Tutar veya vergi alanı verilirse vergi görünür biçimde yeniden hesaplanır (belge tarihindeki sürüm); yalnız tarih
      // değişirse sabitlenen sürüm kalır (K175).
      const retax = body.amount !== undefined || body.taxRateId !== undefined || body.taxAmount !== undefined || body.taxMode !== undefined;
      let amountMinor = d.amountMinor;
      let taxMinor = d.taxMinor;
      let taxUpdate = {};
      if (retax) {
        const mode = body.taxMode ?? 'exclusive';
        const rateId = body.taxRateId !== undefined ? body.taxRateId
          : d.taxRateVersionId ? (await taxVersionInfo(tx, ctx.tenantId, [d.taxRateVersionId])).get(d.taxRateVersionId)!.rateId : null;
        const input = body.amount !== undefined ? positiveMinor(body.amount, d.currency) : mode === 'inclusive' ? d.amountMinor : d.amountMinor - d.taxMinor;
        const taxed = await documentTax(tx, ctx.tenantId, { rateId, taxAmount: body.taxAmount, mode, amountMinor: input, date, currency: d.currency });
        amountMinor = taxed.amountMinor;
        taxMinor = taxed.tax?.taxMinor ?? 0n;
        taxUpdate = taxColumns(taxed.tax);
      }
      // G4: para birimi değişmez; yabancı parada kur değişebilir. Tutar veya kur değişince ana tutarlar yeniden çevrilir.
      const { currency: baseCurrency } = await ledger.baseCurrency(tx, ctx.tenantId);
      const fx = resolveFx(baseCurrency, d.currency, body.exchangeRate ?? rateText(d.exchangeRate) ?? undefined);
      const fxUpdate = fxColumns(fx, amountMinor, taxMinor);
      const category = body.categoryAccountId ?? d.categoryAccountId;
      const payment = body.paymentAccountId ?? d.paymentAccountId;
      await assertAccounts(tx, ctx.tenantId, [category, payment]);
      if (body.contactId !== undefined) await assertContact(tx, ctx.tenantId, body.contactId);
      const description = body.description ?? d.description;
      await tx.update(ledgerDocument).set({
        docDate: date, description, amountMinor, categoryAccountId: category, paymentAccountId: payment, ...taxUpdate, ...fxUpdate,
        ...(body.reference !== undefined ? { reference: body.reference } : {}),
        ...(body.contactId !== undefined ? { contactId: body.contactId } : {}),
      }).where(and(eq(ledgerDocument.tenantId, ctx.tenantId), eq(ledgerDocument.id, documentId)));
      // Kaydın başlığı ve satırları belgeden veritabanı tetikleyicisince yeniden üretilir (0016, A25).
      await doAudit(tx, request, ctx, 'document.updated', 'document', documentId, { fields: Object.keys(body) });
      return documentView(tx, ctx.tenantId, documentId);
    }));

  app.delete(`${base}/documents/:documentId`, async (request) =>
    inTenant(request, 'ledger.write', async (tx, ctx) => {
      const documentId = idParam(request, 'documentId');
      const d = await loadDocument(tx, ctx.tenantId, documentId);
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(attachment)
        .where(and(eq(attachment.tenantId, ctx.tenantId), eq(attachment.documentId, documentId))) as [{ n: number }];
      if (n > 0) throw new HttpError(409, 'document_has_attachments', 'a document with receipts cannot be deleted; void it instead');
      await tx.delete(ledgerDocument).where(and(eq(ledgerDocument.tenantId, ctx.tenantId), eq(ledgerDocument.id, documentId)));
      await tx.delete(journalEntry).where(and(eq(journalEntry.tenantId, ctx.tenantId), eq(journalEntry.id, d.journalEntryId)));
      await doAudit(tx, request, ctx, 'document.draft_deleted', 'document', documentId);
      return { ok: true as const };
    }));

  for (const [path, permission, to, validate, action] of [
    ['submit', 'ledger.write', 'pending_approval', true, 'journal.submitted'],
    ['approve', 'ledger.approve', 'approved', true, 'journal.approved'],
    ['reject', 'ledger.approve', 'draft', false, 'journal.rejected'],
    ['post', 'ledger.write', 'posted', true, 'journal.posted'],
  ] as const) {
    app.post(`${base}/documents/:documentId/${path}`, async (request) =>
      inTenant(request, permission, async (tx, ctx) => {
        const documentId = idParam(request, 'documentId');
        const d = await loadDocument(tx, ctx.tenantId, documentId);
        await ledger.setEntryStatus(tx, request, ctx, d.journalEntryId, to, action, validate);
        return documentView(tx, ctx.tenantId, documentId);
      }));
  }

  // İptal = kaydın ters kaydı (defter modülünün tek ters kayıt yolu).
  app.post(`${base}/documents/:documentId/void`, async (request, reply) => {
    let key: string | undefined;
    let hash = '';
    try {
      const view = await inTenant(request, 'ledger.write', async (tx, ctx) => {
        const documentId = idParam(request, 'documentId');
        const body = parse(VoidDocumentBody, request.body);
        const d = await loadDocument(tx, ctx.tenantId, documentId);
        key = body.idempotencyKey;
        hash = ledger.requestHash({ reverse: d.journalEntryId, date: body.date });
        await ledger.reverseInTx(tx, request, ctx, d.journalEntryId, body.date, key, hash);
        await doAudit(tx, request, ctx, 'document.voided', 'document', documentId);
        return documentView(tx, ctx.tenantId, documentId);
      });
      return reply.status(200).send(view);
    } catch (error) {
      if (key && ledger.uniqueViolation(error, 'journal_entry_idempotency_uq')) {
        const documentId = idParam(request, 'documentId');
        const me = options.user(request);
        const tenantId = idParam(request, 'id');
        const view = await withContext(db, { userId: me.id, tenantId }, async (tx) => {
          const [e] = await tx.select({ hash: journalEntry.requestHash }).from(journalEntry)
            .where(and(eq(journalEntry.tenantId, tenantId), eq(journalEntry.idempotencyKey, key!)));
          if (!e || e.hash !== hash) throw new HttpError(409, 'idempotency_conflict', 'this idempotency key was used with a different request');
          return documentView(tx, tenantId, documentId);
        });
        return reply.status(200).send(view);
      }
      throw error;
    }
  });

  // ---------------------------------------------------------------- fiş ekleri
  // Oturum, üyelik ve belge gövde okunmadan önce denetlenir: yetkisiz istek 10 MiB'ı belleğe aldırmaz.
  const beforeBody = async (request: FastifyRequest) => {
    const session = await options.auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) throw new HttpError(401, 'unauthenticated', 'sign in required');
    const tenantId = idParam(request, 'id');
    const documentId = idParam(request, 'documentId');
    await withContext(db, { userId: session.user.id, tenantId }, async (tx) => {
      const r = await tx.execute<{ role: Role | null }>(sql`select app.member_role(${tenantId}::uuid) as role`);
      const role = r.rows[0]?.role;
      if (!role) throw notFound();
      if (!can(role, 'ledger.write')) throw new HttpError(403, 'forbidden', 'not allowed for your role');
      await loadDocument(tx, tenantId, documentId);
    });
    const type = String(request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    if (type !== 'application/octet-stream') throw new HttpError(415, 'unsupported_media_type', 'send the file as application/octet-stream');
  };

  app.post(`${base}/documents/:documentId/attachments`, { onRequest: beforeBody }, async (request, reply) => {
    // Depoya yazmadan önce zararlı yazılım taraması (K74).
    await guardUpload(request, 'document', idParam(request, 'documentId'));
    const created = await inTenant(request, 'ledger.write', async (tx, ctx) => {
      const documentId = idParam(request, 'documentId');
      await loadDocument(tx, ctx.tenantId, documentId);
      const body = request.body;
      if (!Buffer.isBuffer(body)) throw new HttpError(415, 'unsupported_file_type', 'send the file as application/octet-stream');
      if (body.length === 0) throw new HttpError(400, 'empty_file', 'the file is empty');
      if (body.length > MAX_ATTACHMENT_BYTES) throw new HttpError(413, 'file_too_large', 'the file is too large');
      const type = detectFileType(body);
      if (!type) throw new HttpError(415, 'unsupported_file_type', 'only PDF, PNG, JPEG and WebP receipts are accepted');
      let raw = '';
      try {
        raw = decodeURIComponent(String(request.headers['x-file-name'] ?? ''));
      } catch {
        raw = '';
      }
      const name = safeDisplayName(raw, type);
      // Sınır önce burada (dosya yazılmadan), son söz veritabanı tetikleyicisinde (eşzamanlılık).
      const [usage] = await tx.select({ n: sql<number>`count(*)::int`, bytes: sql<string>`coalesce(sum(${attachment.sizeBytes}), 0)::text` })
        .from(attachment).where(and(eq(attachment.tenantId, ctx.tenantId), eq(attachment.documentId, documentId)));
      if (usage!.n >= MAX_ATTACHMENTS_PER_DOCUMENT || BigInt(usage!.bytes) + BigInt(body.length) > BigInt(MAX_DOCUMENT_BYTES)) {
        throw new HttpError(409, 'attachment_limit', 'a document holds at most 20 receipts and 50 MiB');
      }
      const { key, sha256: digest } = await store.put(ctx.tenantId, body);
      try {
        const [row] = await tx.insert(attachment).values({
          tenantId: ctx.tenantId, documentId, storageKey: key, displayName: name, contentType: type, sizeBytes: body.length, sha256: digest,
        }).returning();
        await doAudit(tx, request, ctx, 'attachment.added', 'document', documentId, { attachmentId: row!.id, contentType: type, size: body.length });
        return { id: row!.id, name, contentType: type, size: body.length, createdAt: row!.createdAt.toISOString() };
      } catch (error) {
        // Veritabanına kaydedilemeyen dosya bu istekte yazıldı; yetim kalmasın.
        await store.discard(key);
        throw error;
      }
    });
    return reply.status(201).send(created);
  });

  // Her indirmede üyelik denetimi (inTenant + RLS); içerik özeti doğrulanır, her zaman "attachment" olarak verilir.
  app.get(`${base}/attachments/:attachmentId`, async (request, reply) => {
    const file = await inTenant(request, 'ledger.read', async (tx, ctx) => {
      const attachmentId = idParam(request, 'attachmentId');
      const [a] = await tx.select().from(attachment).where(and(eq(attachment.tenantId, ctx.tenantId), eq(attachment.id, attachmentId)));
      if (!a) throw notFound();
      return a;
    });
    let data: Buffer;
    try {
      data = await store.get(file.storageKey);
    } catch {
      throw new HttpError(409, 'attachment_integrity', 'the stored file is missing');
    }
    if (sha256(data) !== file.sha256 || detectFileType(data) !== file.contentType) {
      throw new HttpError(409, 'attachment_integrity', 'the stored file does not match its record');
    }
    return reply
      .header('content-type', file.contentType)
      .header('content-disposition', contentDisposition(file.displayName))
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('cache-control', 'private, no-store')
      .header('cross-origin-resource-policy', 'same-origin')
      .send(data);
  });

  return { createDocumentInTx, documentView };
}
