// Defter uç noktaları: hesap planı, yevmiye kayıtları, onay, ters kayıt, dönem kilidi.
// Muhasebe kuralları önce packages/core ile (aynı kodu kopyalamadan) denetlenir; veritabanı aynı
// kuralları ikinci kez ve son söz olarak zorlar (drizzle/0005_ledger_rules.sql).
import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  JournalError,
  MoneyError,
  chartTemplates,
  draftEntry,
  isValidSubtype,
  money,
  parseExchangeRate,
  parseMoney,
  postEntry,
  reverseEntry,
  toDecimalString,
  type AuditAction,
  type JournalEntry as CoreEntry,
} from '@accrora/core';
import {
  ApplyTemplateBody,
  CreateAccountBody,
  CreateJournalEntryBody,
  LockDateBody,
  ReverseEntryBody,
  UpdateAccountBody,
  UpdateJournalEntryBody,
  UpdateLedgerSettingsBody,
  type Role,
} from '@accrora/api-client/contract';
import { isLocale } from '@accrora/i18n';
import { audit } from '../audit.ts';
import { withContext, type Db, type Tx } from '../db/client.ts';
import { account, invoice, journalEntry, journalLine, ledgerDocument, ledgerSettings, organization, payment } from '../db/schema.ts';
import { HttpError, notFound, parse } from '../http.ts';
import type { Permission } from '../permissions.ts';
import type { PlanGuard } from '../entitlements.ts';

export type InTenant = <T>(
  request: FastifyRequest,
  permission: Permission,
  fn: (tx: Tx, ctx: { userId: string; tenantId: string; role: Role; plan: PlanGuard }) => Promise<T>,
) => Promise<T>;

export interface LedgerOptions {
  db: Db;
  inTenant: InTenant;
  meta: (request: FastifyRequest) => { ipAddress: string; userAgent: string | null };
  user: (request: FastifyRequest) => { id: string };
}

const uuid = z.uuid();

function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

function idParam(request: FastifyRequest, name: string): string {
  const value = (request.params as Record<string, string | undefined>)[name];
  if (!uuid.safeParse(value).success) throw notFound();
  return value!;
}

/** Çekirdek hatası → 400 (ör. UNBALANCED → "unbalanced"). */
function coreError(error: unknown): never {
  if (error instanceof JournalError) throw new HttpError(400, error.code.toLowerCase(), error.message);
  if (error instanceof MoneyError) throw new HttpError(400, 'invalid_amount', error.message);
  throw error;
}

/** pg hatasında benzersizlik ihlali ve kısıt adı (Drizzle sarmalı olsa da). */
function uniqueViolation(error: unknown, constraint: string): boolean {
  let current: unknown = error;
  for (let i = 0; i < 4 && current; i++) {
    const e = current as { code?: string; constraint?: string; cause?: unknown };
    if (e.code === '23505') return e.constraint === constraint;
    current = e.cause;
  }
  return false;
}

interface LineInput {
  accountId: string;
  amount: string;
  description?: string | undefined;
}

/** Metin tutarları kaydın para biriminde en küçük birime çevirir (A1, A2). */
function parseLines(lines: readonly LineInput[], currency: string) {
  try {
    return lines.map((l, i) => {
      const m = parseMoney(l.amount, currency);
      if (m.minor === 0n) throw new JournalError('ZERO_LINE', `line ${i + 1}`);
      return { accountId: l.accountId, amount: m, description: l.description ?? null };
    });
  } catch (error) {
    return coreError(error);
  }
}

/** Kesinleştirmeden önce çekirdek kurallarıyla doğrular (A5, A6, A7). */
function validateForPosting(id: string, date: string, currency: string, lines: { accountId: string; amount: ReturnType<typeof money> }[]): CoreEntry {
  try {
    return postEntry(draftEntry({ id, date, baseCurrency: currency, lines }));
  } catch (error) {
    return coreError(error);
  }
}

export async function registerLedger(app: FastifyInstance, options: LedgerOptions) {
  const { db, inTenant, meta } = options;
  const base = '/v1/organizations/:id';

  async function baseCurrency(tx: Tx, tenantId: string): Promise<{ currency: string; locale: string }> {
    const [row] = await tx.select({ currency: organization.baseCurrency, locale: organization.locale })
      .from(organization).where(eq(organization.id, tenantId));
    if (!row) throw notFound();
    return row;
  }

  // ---------------------------------------------------------------- görünümler
  const accountView = (a: typeof account.$inferSelect) => ({
    id: a.id, code: a.code, name: a.name, type: a.type, subtype: a.subtype, isContra: a.isContra,
    normalBalance: a.normalBalance, status: a.status, description: a.description, currency: a.currency,
  });

  async function loadEntry(tx: Tx, tenantId: string, entryId: string) {
    const [e] = await tx.select().from(journalEntry)
      .where(and(eq(journalEntry.tenantId, tenantId), eq(journalEntry.id, entryId)));
    if (!e) throw notFound();
    const lines = await tx
      .select({ line: journalLine, code: account.code, name: account.name })
      .from(journalLine)
      .innerJoin(account, and(eq(account.tenantId, journalLine.tenantId), eq(account.id, journalLine.accountId)))
      .where(and(eq(journalLine.tenantId, tenantId), eq(journalLine.entryId, entryId)))
      .orderBy(asc(journalLine.lineNo));
    const [reversal] = await tx.select({ id: journalEntry.id }).from(journalEntry)
      .where(and(eq(journalEntry.tenantId, tenantId), eq(journalEntry.reversalOf, entryId)));
    return { entry: e, lines, reversedBy: reversal?.id ?? null };
  }

  function entryView({ entry: e, lines, reversedBy }: Awaited<ReturnType<typeof loadEntry>>) {
    return {
      id: e.id,
      number: e.entryNumber === null ? null : e.entryNumber.toString(),
      entryType: e.entryType,
      date: e.entryDate,
      currency: e.currency,
      description: e.description,
      status: e.status,
      source: e.sourceType && e.sourceId ? { type: e.sourceType, id: e.sourceId } : null,
      reversalOf: e.reversalOf,
      reversedBy,
      lines: lines.map(({ line: l, code, name }) => ({
        id: l.id, lineNo: l.lineNo, accountId: l.accountId, accountCode: code, accountName: name,
        amount: toDecimalString(money(l.amountMinor, l.currency)), description: l.description,
        // G4: yabancı para belgesinden gelen satırın işlem para birimi, tutarı ve kuru (K180).
        txCurrency: l.txCurrency, txAmount: l.txCurrency && l.txAmountMinor !== null ? toDecimalString(money(l.txAmountMinor, l.txCurrency)) : null,
        exchangeRate: l.exchangeRate === null ? null : parseExchangeRate(l.exchangeRate),
      })),
      createdBy: e.createdBy,
      approvedBy: e.approvedBy,
      postedBy: e.postedBy,
      postedAt: iso(e.postedAt),
      createdAt: iso(e.createdAt)!,
    };
  }

  function coreEntryFrom(view: Awaited<ReturnType<typeof loadEntry>>): CoreEntry {
    const { entry: e, lines } = view;
    return validateForPosting(e.id, e.entryDate, e.currency,
      lines.map(({ line }) => ({ accountId: line.accountId, amount: money(line.amountMinor, line.currency) })));
  }

  async function insertLines(tx: Tx, tenantId: string, entryId: string, currency: string,
    lines: { accountId: string; amount: { minor: bigint }; description: string | null;
      tx?: { currency: string; amountMinor: bigint; rate: string } | null }[]) {
    if (!lines.length) return;
    await tx.insert(journalLine).values(lines.map((l, i) => ({
      tenantId, entryId, lineNo: i + 1, accountId: l.accountId, amountMinor: l.amount.minor, currency, description: l.description,
      txCurrency: l.tx?.currency ?? null, txAmountMinor: l.tx?.amountMinor ?? null, exchangeRate: l.tx?.rate ?? null,
    })));
  }

  async function settingsView(tx: Tx, tenantId: string) {
    const [s] = await tx.select().from(ledgerSettings).where(eq(ledgerSettings.tenantId, tenantId));
    if (!s) throw notFound();
    const { currency } = await baseCurrency(tx, tenantId);
    return { baseCurrency: currency, requireApproval: s.requireApproval, lockedThrough: s.lockedThrough, fiscalYearStartMonth: s.fiscalYearStartMonth, fxAccountId: s.fxAccountId };
  }

  const auditEntry = (tx: Tx, request: FastifyRequest, ctx: { tenantId: string; userId: string }, action: AuditAction, entryId: string, metadata: Record<string, unknown> = {}) =>
    audit(tx, { tenantId: ctx.tenantId, actorUserId: ctx.userId, action, targetType: 'journal_entry', targetId: entryId, metadata, ...meta(request) });

  // ---------------------------------------------------------------- şablonlar
  app.get('/v1/chart-templates', async (request) => {
    options.user(request);
    return Object.entries(chartTemplates).map(([key, tpl]) => ({
      key,
      name: tpl.name,
      accounts: tpl.accounts.map((a) => ({ code: a.code, type: a.type, subtype: a.subtype, isContra: a.isContra ?? false, name: a.name })),
    }));
  });

  // ---------------------------------------------------------------- hesaplar
  app.get(`${base}/accounts`, async (request) =>
    inTenant(request, 'ledger.read', async (tx, ctx) =>
      (await tx.select().from(account).where(eq(account.tenantId, ctx.tenantId)).orderBy(asc(account.code))).map(accountView)));

  app.post(`${base}/accounts`, async (request, reply) => {
    const created = await inTenant(request, 'ledger.write', async (tx, ctx) => {
      const body = parse(CreateAccountBody, request.body);
      // Plan hakkı (K211): para birimli hesap (veritabanına göre her zaman ana para biriminden farklı) çoklu para birimi ister.
      if (body.currency) await ctx.plan.requireFeature('multiCurrency');
      const [row] = await tx.insert(account).values({
        tenantId: ctx.tenantId, code: body.code, name: body.name, type: body.type, subtype: body.subtype,
        isContra: body.isContra ?? false, description: body.description ?? null, currency: body.currency ?? null,
      }).returning();
      await audit(tx, { tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'account.created', targetType: 'account', targetId: row!.id, metadata: { code: body.code }, ...meta(request) });
      return accountView(row!);
    });
    return reply.status(201).send(created);
  });

  app.post(`${base}/accounts/apply-template`, async (request, reply) => {
    const created = await inTenant(request, 'ledger.write', async (tx, ctx) => {
      const body = parse(ApplyTemplateBody, request.body);
      const tpl = chartTemplates[body.templateKey];
      if (!tpl) throw new HttpError(400, 'unknown_template', 'unknown template');
      const { locale } = await baseCurrency(tx, ctx.tenantId);
      const lang = isLocale(locale) ? locale : 'en';
      const rows = await tx.insert(account).values(tpl.accounts.map((a) => ({
        tenantId: ctx.tenantId, code: a.code, name: a.name[lang], type: a.type, subtype: a.subtype,
        isContra: a.isContra ?? false, templateKey: body.templateKey,
      }))).returning();
      await audit(tx, { tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'accounts.template_applied', targetType: 'organization', targetId: ctx.tenantId, metadata: { templateKey: body.templateKey, accounts: rows.length }, ...meta(request) });
      return rows.sort((x, y) => x.code.localeCompare(y.code)).map(accountView);
    });
    return reply.status(201).send(created);
  });

  app.patch(`${base}/accounts/:accountId`, async (request) =>
    inTenant(request, 'ledger.write', async (tx, ctx) => {
      const accountId = idParam(request, 'accountId');
      const body = parse(UpdateAccountBody, request.body);
      const [current] = await tx.select().from(account).where(and(eq(account.tenantId, ctx.tenantId), eq(account.id, accountId)));
      if (!current) throw notFound();
      if (body.subtype !== undefined && !isValidSubtype(current.type, body.subtype)) {
        throw new HttpError(400, 'invalid_request', 'subtype does not belong to the account type');
      }
      const changes: Partial<typeof account.$inferInsert> = {};
      if (body.code !== undefined) changes.code = body.code;
      if (body.name !== undefined) changes.name = body.name;
      if (body.subtype !== undefined) changes.subtype = body.subtype;
      if (body.description !== undefined) changes.description = body.description;
      // G4: hesap para birimi (veritabanı: yalnız kasa/banka ve kredi kartı, ana para biriminden farklı, kullanılmamış hesapta).
      if (body.currency !== undefined) changes.currency = body.currency;
      if (body.currency && body.currency !== current.currency) await ctx.plan.requireFeature('multiCurrency');
      const [row] = await tx.update(account).set(changes).where(and(eq(account.tenantId, ctx.tenantId), eq(account.id, accountId))).returning();
      await audit(tx, { tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'account.updated', targetType: 'account', targetId: accountId, metadata: { fields: Object.keys(changes) }, ...meta(request) });
      return accountView(row!);
    }));

  for (const [path, status] of [['archive', 'archived'], ['unarchive', 'active']] as const) {
    app.post(`${base}/accounts/:accountId/${path}`, async (request) =>
      inTenant(request, 'ledger.write', async (tx, ctx) => {
        const accountId = idParam(request, 'accountId');
        const [row] = await tx.update(account).set({ status })
          .where(and(eq(account.tenantId, ctx.tenantId), eq(account.id, accountId))).returning();
        if (!row) throw notFound();
        await audit(tx, { tenantId: ctx.tenantId, actorUserId: ctx.userId, action: `account.${path}d`, targetType: 'account', targetId: accountId, ...meta(request) });
        return accountView(row);
      }));
  }

  app.delete(`${base}/accounts/:accountId`, async (request) =>
    inTenant(request, 'ledger.write', async (tx, ctx) => {
      const accountId = idParam(request, 'accountId');
      const deleted = await tx.delete(account).where(and(eq(account.tenantId, ctx.tenantId), eq(account.id, accountId))).returning({ id: account.id });
      if (!deleted.length) throw notFound();
      await audit(tx, { tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'account.deleted', targetType: 'account', targetId: accountId, ...meta(request) });
      return { ok: true as const };
    }));

  app.get(`${base}/accounts/:accountId/ledger`, async (request) =>
    inTenant(request, 'ledger.read', async (tx, ctx) => {
      const accountId = idParam(request, 'accountId');
      const [a] = await tx.select().from(account).where(and(eq(account.tenantId, ctx.tenantId), eq(account.id, accountId)));
      if (!a) throw notFound();
      const { currency } = await baseCurrency(tx, ctx.tenantId);
      const rows = await tx
        .select({ entryId: journalEntry.id, number: journalEntry.entryNumber, date: journalEntry.entryDate, description: journalEntry.description, amount: journalLine.amountMinor })
        .from(journalLine)
        .innerJoin(journalEntry, and(eq(journalEntry.tenantId, journalLine.tenantId), eq(journalEntry.id, journalLine.entryId)))
        .where(and(eq(journalLine.tenantId, ctx.tenantId), eq(journalLine.accountId, accountId), eq(journalEntry.status, 'posted')))
        .orderBy(asc(journalEntry.entryDate), asc(journalEntry.entryNumber), asc(journalLine.lineNo));
      let running = 0n;
      const lines = rows.map((r) => {
        running += r.amount;
        return {
          entryId: r.entryId, entryNumber: r.number!.toString(), date: r.date, description: r.description,
          amount: toDecimalString(money(r.amount, currency)), balance: toDecimalString(money(running, currency)),
        };
      });
      // G4: para birimli hesapta o para birimindeki bakiye (satırların işlem tutarları, K184).
      let foreignBalance: string | null = null;
      if (a.currency) {
        const [f] = await tx.select({ total: sql<string>`coalesce(sum(${journalLine.txAmountMinor}), 0)::text` }).from(journalLine)
          .innerJoin(journalEntry, and(eq(journalEntry.tenantId, journalLine.tenantId), eq(journalEntry.id, journalLine.entryId)))
          .where(and(eq(journalLine.tenantId, ctx.tenantId), eq(journalLine.accountId, accountId), eq(journalEntry.status, 'posted')));
        foreignBalance = toDecimalString(money(BigInt(f!.total), a.currency));
      }
      return { account: accountView(a), lines, balance: toDecimalString(money(running, currency)), currency: a.currency, foreignBalance };
    }));

  // ---------------------------------------------------------------- ayarlar ve dönem kilidi
  app.get(`${base}/ledger/settings`, async (request) =>
    inTenant(request, 'ledger.read', (tx, ctx) => settingsView(tx, ctx.tenantId)));

  app.patch(`${base}/ledger/settings`, async (request) =>
    inTenant(request, 'ledger.settings', async (tx, ctx) => {
      const body = parse(UpdateLedgerSettingsBody, request.body);
      const changes: Partial<typeof ledgerSettings.$inferInsert> = {};
      if (body.requireApproval !== undefined) changes.requireApproval = body.requireApproval;
      // Plan hakkı (K211): dört göz onayını AÇMAK onay akışı ister; kapatmak ve zaten açık olanı korumak her planda serbest.
      if (body.requireApproval === true) {
        const [now] = await tx.select({ on: ledgerSettings.requireApproval }).from(ledgerSettings).where(eq(ledgerSettings.tenantId, ctx.tenantId));
        if (!now?.on) await ctx.plan.requireFeature('approvals');
      }
      if (body.fiscalYearStartMonth !== undefined) changes.fiscalYearStartMonth = body.fiscalYearStartMonth;
      if (body.fxAccountId !== undefined) {
        // G4 (K183): kur farkı hesabı diğer gelir veya diğer gider, etkin (veritabanı da denetler).
        if (body.fxAccountId !== null) {
          const [a] = await tx.select({ type: account.type, subtype: account.subtype, status: account.status }).from(account)
            .where(and(eq(account.tenantId, ctx.tenantId), eq(account.id, body.fxAccountId)));
          if (!a || a.status !== 'active' || !((a.type === 'income' && a.subtype === 'other_income') || (a.type === 'expense' && a.subtype === 'other_expense'))) {
            throw new HttpError(400, 'invalid_fx_account', 'the exchange difference account must be an active other income or other expense account');
          }
        }
        changes.fxAccountId = body.fxAccountId;
      }
      await tx.update(ledgerSettings).set(changes).where(eq(ledgerSettings.tenantId, ctx.tenantId));
      await audit(tx, { tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'ledger.settings_changed', targetType: 'ledger', targetId: ctx.tenantId, metadata: body, ...meta(request) });
      return settingsView(tx, ctx.tenantId);
    }));

  // Kilitleme ve yeniden açma veritabanı tetikleyicisince denetim kaydına yazılır (A10).
  app.put(`${base}/ledger/lock-date`, async (request) =>
    inTenant(request, 'ledger.settings', async (tx, ctx) => {
      const body = parse(LockDateBody, request.body);
      await tx.update(ledgerSettings)
        .set({ lockedThrough: body.lockedThrough, lockChangeReason: body.reason ?? null })
        .where(eq(ledgerSettings.tenantId, ctx.tenantId));
      return settingsView(tx, ctx.tenantId);
    }));

  // ---------------------------------------------------------------- yevmiye kayıtları
  app.get(`${base}/journal-entries`, async (request) =>
    inTenant(request, 'ledger.read', async (tx, ctx) => {
      const { currency } = await baseCurrency(tx, ctx.tenantId);
      const entries = await tx.select().from(journalEntry).where(eq(journalEntry.tenantId, ctx.tenantId))
        .orderBy(desc(journalEntry.entryDate), desc(journalEntry.createdAt)).limit(200);
      const ids = entries.map((e) => e.id);
      const totals = ids.length ? await tx
        .select({ entryId: journalLine.entryId, total: sql<string>`coalesce(sum(${journalLine.amountMinor}) filter (where ${journalLine.amountMinor} > 0), 0)::text` })
        .from(journalLine).where(and(eq(journalLine.tenantId, ctx.tenantId), inArray(journalLine.entryId, ids)))
        .groupBy(journalLine.entryId) : [];
      const reversals = ids.length ? await tx.select({ id: journalEntry.id, of: journalEntry.reversalOf }).from(journalEntry)
        .where(and(eq(journalEntry.tenantId, ctx.tenantId), inArray(journalEntry.reversalOf, ids))) : [];
      const totalOf = new Map(totals.map((x) => [x.entryId, BigInt(x.total)]));
      const reversedBy = new Map(reversals.map((x) => [x.of, x.id]));
      return entries.map((e) => {
        const view = entryView({ entry: e, lines: [], reversedBy: reversedBy.get(e.id) ?? null });
        const { lines: _lines, ...summary } = view;
        return { ...summary, total: toDecimalString(money(totalOf.get(e.id) ?? 0n, currency)) };
      });
    }));

  app.get(`${base}/journal-entries/:entryId`, async (request) =>
    inTenant(request, 'ledger.read', async (tx, ctx) => entryView(await loadEntry(tx, ctx.tenantId, idParam(request, 'entryId')))));

  const requestHash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

  /** Aynı idempotency anahtarı: aynı içerik → mevcut kayıt (200), farklı içerik → 409. */
  async function replay(request: FastifyRequest, reply: FastifyReply, key: string, hash: string) {
    const me = options.user(request);
    const tenantId = idParam(request, 'id');
    const found = await withContext(db, { userId: me.id, tenantId }, async (tx) => {
      const [e] = await tx.select({ id: journalEntry.id, hash: journalEntry.requestHash }).from(journalEntry)
        .where(and(eq(journalEntry.tenantId, tenantId), eq(journalEntry.idempotencyKey, key)));
      if (!e) return null;
      if (e.hash !== hash) throw new HttpError(409, 'idempotency_conflict', 'this idempotency key was used with a different request');
      return entryView(await loadEntry(tx, tenantId, e.id));
    });
    return found ? reply.status(200).send(found) : null;
  }

  app.post(`${base}/journal-entries`, async (request, reply) => {
    let key: string | undefined;
    let hash = '';
    try {
      const result = await inTenant(request, 'ledger.write', async (tx, ctx) => {
        const body = parse(CreateJournalEntryBody, request.body);
        const { currency } = await baseCurrency(tx, ctx.tenantId);
        const lines = parseLines(body.lines, currency);
        key = body.idempotencyKey;
        hash = requestHash({ ...body, idempotencyKey: undefined });
        if (key) {
          const [existing] = await tx.select({ id: journalEntry.id, hash: journalEntry.requestHash }).from(journalEntry)
            .where(and(eq(journalEntry.tenantId, ctx.tenantId), eq(journalEntry.idempotencyKey, key)));
          if (existing) {
            if (existing.hash !== hash) throw new HttpError(409, 'idempotency_conflict', 'this idempotency key was used with a different request');
            return { status: 200, view: entryView(await loadEntry(tx, ctx.tenantId, existing.id)) };
          }
        }
        if (body.post) validateForPosting(randomUUID(), body.date, currency, lines);
        const [row] = await tx.insert(journalEntry).values({
          tenantId: ctx.tenantId, entryType: body.entryType, entryDate: body.date, currency, description: body.description,
          sourceType: body.source?.type ?? null, sourceId: body.source?.id ?? null,
          idempotencyKey: key ?? null, requestHash: key ? hash : null,
        }).returning({ id: journalEntry.id });
        const id = row!.id;
        await insertLines(tx, ctx.tenantId, id, currency, lines);
        await auditEntry(tx, request, ctx, 'journal.created', id, { entryType: body.entryType });
        if (body.post) {
          await tx.update(journalEntry).set({ status: 'posted' }).where(and(eq(journalEntry.tenantId, ctx.tenantId), eq(journalEntry.id, id)));
          await auditEntry(tx, request, ctx, 'journal.posted', id);
        }
        return { status: 201, view: entryView(await loadEntry(tx, ctx.tenantId, id)) };
      });
      return reply.status(result.status).send(result.view);
    } catch (error) {
      // Eşzamanlı aynı anahtar: ikinci istek benzersizlik ihlaline düşer, ilkinin sonucunu döndürür.
      if (key && uniqueViolation(error, 'journal_entry_idempotency_uq')) {
        const replayed = await replay(request, reply, key, hash);
        if (replayed) return replayed;
      }
      throw error;
    }
  });

  app.patch(`${base}/journal-entries/:entryId`, async (request) =>
    inTenant(request, 'ledger.write', async (tx, ctx) => {
      const entryId = idParam(request, 'entryId');
      const body = parse(UpdateJournalEntryBody, request.body);
      const current = await loadEntry(tx, ctx.tenantId, entryId);
      if (current.entry.status === 'posted') throw new HttpError(409, 'posted_entry_immutable', 'a posted entry cannot be changed; reverse it instead');
      if (await linkedEntry(tx, ctx.tenantId, entryId)) throw new HttpError(409, 'linked_entry_not_editable', 'this entry belongs to a document; change the document instead');
      if (current.entry.status !== 'draft') throw new HttpError(409, 'entry_not_editable', 'only drafts can be edited');
      const changes: Partial<typeof journalEntry.$inferInsert> = {};
      if (body.date !== undefined) changes.entryDate = body.date;
      if (body.description !== undefined) changes.description = body.description;
      if (Object.keys(changes).length) {
        await tx.update(journalEntry).set(changes).where(and(eq(journalEntry.tenantId, ctx.tenantId), eq(journalEntry.id, entryId)));
      }
      if (body.lines) {
        const lines = parseLines(body.lines, current.entry.currency);
        await tx.delete(journalLine).where(and(eq(journalLine.tenantId, ctx.tenantId), eq(journalLine.entryId, entryId)));
        await insertLines(tx, ctx.tenantId, entryId, current.entry.currency, lines);
      }
      await auditEntry(tx, request, ctx, 'journal.updated', entryId);
      return entryView(await loadEntry(tx, ctx.tenantId, entryId));
    }));

  app.delete(`${base}/journal-entries/:entryId`, async (request) =>
    inTenant(request, 'ledger.write', async (tx, ctx) => {
      const entryId = idParam(request, 'entryId');
      if (await linkedEntry(tx, ctx.tenantId, entryId)) throw new HttpError(409, 'linked_entry_not_editable', 'this entry belongs to a document; change the document instead');
      const deleted = await tx.delete(journalEntry).where(and(eq(journalEntry.tenantId, ctx.tenantId), eq(journalEntry.id, entryId))).returning({ id: journalEntry.id });
      if (!deleted.length) throw notFound();
      await auditEntry(tx, request, ctx, 'journal.draft_deleted', entryId);
      return { ok: true as const };
    }));

  /** Durum geçişi: önce çekirdekle doğrula (gerekiyorsa), sonra veritabanı tetikleyicisine bırak. */
  /** Kaydın durumunu değiştirir; dört göz, kilit ve onay kuralları veritabanı tetikleyicisinde. */
  async function setEntryStatus(tx: Tx, request: FastifyRequest, ctx: { tenantId: string; userId: string }, entryId: string, to: string, action: AuditAction, validate: boolean) {
    const current = await loadEntry(tx, ctx.tenantId, entryId);
    if (current.entry.status === 'posted') throw new HttpError(409, 'posted_entry_immutable', 'entry is already posted');
    if (validate) coreEntryFrom(current);
    await tx.update(journalEntry).set({ status: to }).where(and(eq(journalEntry.tenantId, ctx.tenantId), eq(journalEntry.id, entryId)));
    await auditEntry(tx, request, ctx, action, entryId);
  }

  function transition(path: string, permission: Permission, to: string, action: AuditAction, validate: boolean) {
    app.post(`${base}/journal-entries/:entryId/${path}`, async (request) =>
      inTenant(request, permission, async (tx, ctx) => {
        const entryId = idParam(request, 'entryId');
        await setEntryStatus(tx, request, ctx, entryId, to, action, validate);
        return entryView(await loadEntry(tx, ctx.tenantId, entryId));
      }));
  }
  transition('submit', 'ledger.write', 'pending_approval', 'journal.submitted', true);
  transition('approve', 'ledger.approve', 'approved', 'journal.approved', true);
  transition('reject', 'ledger.approve', 'draft', 'journal.rejected', false);
  transition('post', 'ledger.write', 'posted', 'journal.posted', true);

  /**
   * Ters kayıt (tek yol): satırlar packages/core reverseEntry ile üretilir; kaynak bağlantısı korunur (A8, A13).
   * Aynı idempotency anahtarı ve özet → mevcut ters kayıt (replayed); farklı özet → 409.
   */
  /** Kayıt bir belgeye (fatura, ödeme, iptal satırı, M3 belgesi) bağlı mı? Bağlıysa yalnız belge yolundan değişir (A25). */
  async function linkedEntry(tx: Tx, tenantId: string, entryId: string): Promise<boolean> {
    // Uygulama rolü RLS altında okur (yalnız kendi kiracısı); veritabanı aynı kuralı tetikleyiciyle de zorlar.
    const r = await tx.execute<{ linked: boolean }>(sql`select
      exists (select 1 from invoice where tenant_id = ${tenantId} and journal_entry_id = ${entryId})
      or exists (select 1 from payment where tenant_id = ${tenantId} and journal_entry_id = ${entryId})
      or exists (select 1 from document_void where tenant_id = ${tenantId} and reversal_entry_id = ${entryId})
      or exists (select 1 from ledger_document where tenant_id = ${tenantId} and journal_entry_id = ${entryId}) as linked`);
    return r.rows[0]?.linked === true;
  }

  /** Kayıt bir faturaya, dekonta veya tahsilat/ödemeye bağlı mı (M4)? */
  async function invoicingLink(tx: Tx, tenantId: string, entryId: string): Promise<boolean> {
    const [i] = await tx.select({ id: invoice.id }).from(invoice).where(and(eq(invoice.tenantId, tenantId), eq(invoice.journalEntryId, entryId)));
    if (i) return true;
    const [p] = await tx.select({ id: payment.id }).from(payment).where(and(eq(payment.tenantId, tenantId), eq(payment.journalEntryId, entryId)));
    return !!p;
  }

  async function reverseInTx(tx: Tx, request: FastifyRequest, ctx: { tenantId: string; userId: string }, entryId: string,
    date: string, key: string | undefined, hash: string,
    options: { linked?: boolean; beforeStatus?: (reversalId: string) => Promise<void> } = {}): Promise<{ id: string; replayed: boolean }> {
    if (key) {
      const [existing] = await tx.select({ id: journalEntry.id, hash: journalEntry.requestHash }).from(journalEntry)
        .where(and(eq(journalEntry.tenantId, ctx.tenantId), eq(journalEntry.idempotencyKey, key)));
      if (existing) {
        if (existing.hash !== hash) throw new HttpError(409, 'idempotency_conflict', 'this idempotency key was used with a different request');
        return { id: existing.id, replayed: true };
      }
    }
    const original = await loadEntry(tx, ctx.tenantId, entryId);
    if (original.entry.status !== 'posted') throw new HttpError(409, 'not_posted', 'only a posted entry can be reversed');
    if (original.reversedBy) throw new HttpError(409, 'already_reversed', 'this entry has already been reversed');
    // Belge iptalinin tersi alınamaz (veritabanı kesinleştirmede de reddeder; onay bekleyen yol için burada).
    if (original.entry.entryType === 'reversal' && original.entry.reversalOf) {
      const [doc] = await tx.select({ id: ledgerDocument.id }).from(ledgerDocument)
        .where(and(eq(ledgerDocument.tenantId, ctx.tenantId), eq(ledgerDocument.journalEntryId, original.entry.reversalOf)));
      if (doc) throw new HttpError(409, 'document_void_final', 'a voided document stays voided; record a new document instead');
      if (await invoicingLink(tx, ctx.tenantId, original.entry.reversalOf)) {
        throw new HttpError(409, 'document_void_final', 'a voided document stays voided; record a new document instead');
      }
    }
    // Faturaya/ödemeye bağlı kayıt genel yevmiyeden ters çevrilmez; yalnız belge yolunun iptaliyle (veritabanı
    // kesinleştirmede iptal satırını ister; onay bekleyen yol için burada baştan reddedilir).
    if (!options.linked && await invoicingLink(tx, ctx.tenantId, entryId)) {
      throw new HttpError(409, 'linked_entry_reverse_forbidden', 'this entry belongs to an invoice or payment; void it there');
    }
    const posted = coreEntryFrom(original);
    const id = randomUUID();
    let reversal: CoreEntry;
    try {
      reversal = reverseEntry(posted, { id, date });
    } catch (error) {
      return coreError(error);
    }
    const [settings] = await tx.select({ requireApproval: ledgerSettings.requireApproval }).from(ledgerSettings).where(eq(ledgerSettings.tenantId, ctx.tenantId));
    await tx.insert(journalEntry).values({
      id, tenantId: ctx.tenantId, entryType: 'reversal', entryDate: reversal.date, currency: reversal.baseCurrency,
      description: original.entry.description, reversalOf: entryId,
      sourceType: original.entry.sourceType, sourceId: original.entry.sourceId,
      idempotencyKey: key ?? null, requestHash: key ? hash : null,
    });
    // G4: ters kayıt satırı orijinalin işlem para birimini ve kurunu, işlem tutarını tersiyle taşır (veritabanı aynalığı denetler).
    await insertLines(tx, ctx.tenantId, id, reversal.baseCurrency,
      reversal.lines.map((l, i) => {
        const o = original.lines[i]!.line;
        return {
          accountId: l.accountId, amount: l.amount, description: null,
          tx: o.txCurrency && o.txAmountMinor !== null && o.exchangeRate !== null ? { currency: o.txCurrency, amountMinor: -o.txAmountMinor, rate: o.exchangeRate } : null,
        };
      }));
    if (options.beforeStatus) await options.beforeStatus(id);
    const status = settings?.requireApproval ? 'pending_approval' : 'posted';
    await tx.update(journalEntry).set({ status }).where(and(eq(journalEntry.tenantId, ctx.tenantId), eq(journalEntry.id, id)));
    await auditEntry(tx, request, ctx, 'journal.reversed', entryId, { reversalId: id, status });
    return { id, replayed: false };
  }

  // Ters kayıt uç noktası.
  app.post(`${base}/journal-entries/:entryId/reverse`, async (request, reply) => {
    let key: string | undefined;
    let hash = '';
    try {
    const created = await inTenant(request, 'ledger.write', async (tx, ctx) => {
      const entryId = idParam(request, 'entryId');
      const body = parse(ReverseEntryBody, request.body);
      key = body.idempotencyKey;
      // Özet ters çevrilen kaydı da içerir: aynı anahtar başka bir kayıtla gelirse çakışmadır.
      hash = requestHash({ reverse: entryId, date: body.date });
      const result = await reverseInTx(tx, request, ctx, entryId, body.date, key, hash);
      return { status: result.replayed ? 200 : 201, view: entryView(await loadEntry(tx, ctx.tenantId, result.id)) };
    });
    return reply.status(created.status).send(created.view);
    } catch (error) {
      // Eşzamanlı aynı anahtar: ilk sonucun aynısı döner (gövde aynıysa).
      if (key && uniqueViolation(error, 'journal_entry_idempotency_uq')) {
        const replayed = await replay(request, reply, key, hash);
        if (replayed) return replayed;
      }
      throw error;
    }
  });

  return { settingsView, loadEntry, entryView, coreEntryFrom, insertLines, setEntryStatus, reverseInTx, requestHash, auditEntry, baseCurrency, uniqueViolation, invoicingLink };
}
