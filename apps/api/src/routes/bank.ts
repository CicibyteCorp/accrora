// M5 banka mutabakatı (K201–K208, A46–A50): hesap listesi, ekstre satırları, öneri (aynı hesap, tutar eşit, tarih ±N gün),
// kullanıcı onaylı eşleştirme (1:1, 1:n, n:1), satırdan belge (tek kayıt yolu K38, dört göz), mutabakat farkı ve kilit.
// Ekstre aktarımının kendisi içe aktarma çekirdeğindedir (import.ts, `kind=bank_statement`).
// Yetki: `bank.manage` (sahip, yönetici); veritabanında RLS aynı kuralı, tetikleyiciler değişmezleri zorlar.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  BANK_MATCH_WINDOW_DAYS, BANK_MATCH_WINDOW_MAX_DAYS, money, MoneyError, parseMoney, reconciliationDifference, toDecimalString,
} from '@accrora/core';
import {
  BankLineDocumentBody, BankMatchBody, BankReconcileBody, BankUnlockBody, CreateDocumentBody, IsoDate,
} from '@accrora/api-client/contract';
import { audit } from '../audit.ts';
import type { Tx } from '../db/client.ts';
import { HttpError, notFound, parse } from '../http.ts';
import type { InTenant, registerLedger } from './ledger.ts';
import type { registerBookkeeping } from './bookkeeping.ts';

interface BankRouteOptions {
  inTenant: InTenant;
  meta: (request: FastifyRequest) => { ipAddress: string; userAgent: string | null };
  ledger: Awaited<ReturnType<typeof registerLedger>>;
  bookkeeping: Awaited<ReturnType<typeof registerBookkeeping>>;
}

const uuid = z.uuid();
const RemoveBody = z.object({}).strict();

function idParam(request: FastifyRequest, name: string): string {
  const value = (request.params as Record<string, string | undefined>)[name];
  if (!uuid.safeParse(value).success) throw notFound();
  return value!;
}
const query = (request: FastifyRequest) => request.query as Record<string, string | undefined>;
const iso = (v: string | Date | null) => (v === null ? null : new Date(v).toISOString());

type BankAccountRow = { id: string; code: string; name: string; subtype: string; status: string; currency: string; is_foreign: boolean; through: string | null };

/** Hesap para birimindeki defter tutarı (G4: para birimli hesapta satırın işlem tutarı, K184). */
const LEDGER_AMOUNT = sql.raw(`(case when a.currency is null then l.amount_minor else l.tx_amount_minor end)`);
/** Ekstre satırı mutabakat tarihine kadar "temiz" mi: etkin eşleşmesinin bütün defter satırları da tarihe kadar. */
const clearedStatement = (d: string) => sql`exists (select 1 from bank_match_item i where i.statement_line_id = s.id and i.active
  and not exists (select 1 from bank_match_item j join journal_line jl on jl.id = j.journal_line_id
    join journal_entry je on je.tenant_id = jl.tenant_id and je.id = jl.entry_id
    where j.tenant_id = i.tenant_id and j.match_id = i.match_id and j.active and je.entry_date > ${d}::date))`;
/** Defter satırı tarihe kadar bankaya düşmüş mü: etkin eşleşmesinin bütün ekstre satırları tarihe kadar. */
const clearedLedger = (d: string) => sql`exists (select 1 from bank_match_item i where i.journal_line_id = l.id and i.active
  and not exists (select 1 from bank_match_item j join bank_statement_line js on js.id = j.statement_line_id
    where j.tenant_id = i.tenant_id and j.match_id = i.match_id and j.active and js.txn_date > ${d}::date))`;

export function registerBank(app: FastifyInstance, options: BankRouteOptions) {
  const { inTenant, meta, ledger, bookkeeping } = options;
  const base = '/v1/organizations/:id/bank';

  async function bankAccount(tx: Tx, tenantId: string, accountId: string): Promise<BankAccountRow> {
    const r = await tx.execute<BankAccountRow>(sql`select a.id, a.code, a.name, a.subtype, a.status, coalesce(a.currency, o.base_currency) as currency,
        (a.currency is not null) as is_foreign, app.bank_reconciled_through(a.tenant_id, a.id)::text as through
      from account a join organization o on o.id = a.tenant_id
      where a.tenant_id = ${tenantId}::uuid and a.id = ${accountId}::uuid and a.subtype in ('cash_bank', 'credit_card')`);
    const row = r.rows[0];
    if (!row) throw notFound();
    return row;
  }

  const fmt = (minor: bigint | string | number, currency: string) => toDecimalString(money(BigInt(minor), currency));
  const amountOf = (text: string, currency: string, field: string) => {
    try {
      return parseMoney(text, currency).minor;
    } catch (error) {
      if (error instanceof MoneyError) throw new HttpError(400, 'invalid_amount', `${field}: ${error.message}`);
      throw error;
    }
  };
  const doAudit = (tx: Tx, request: FastifyRequest, ctx: { tenantId: string; userId: string }, action: Parameters<typeof audit>[1]['action'],
    targetType: string, targetId: string, metadata: Record<string, unknown>) =>
    audit(tx, { tenantId: ctx.tenantId, actorUserId: ctx.userId, action, targetType, targetId, metadata, ...meta(request) });

  // ---------------------------------------------------------------- hesaplar ve satırlar
  app.get(`${base}/accounts`, async (request) =>
    inTenant(request, 'bank.manage', async (tx, ctx) => {
      const r = await tx.execute<{ id: string; code: string; name: string; subtype: string; status: string; currency: string; through: string | null;
        lines: number; unmatched: number; last: string | null }>(sql`
        select a.id, a.code, a.name, a.subtype, a.status, coalesce(a.currency, o.base_currency) as currency,
          app.bank_reconciled_through(a.tenant_id, a.id)::text as through,
          (select count(*) from bank_statement_line s where s.tenant_id = a.tenant_id and s.account_id = a.id and s.status = 'active')::int as lines,
          (select count(*) from bank_statement_line s where s.tenant_id = a.tenant_id and s.account_id = a.id and s.status = 'active'
             and not exists (select 1 from bank_match_item i where i.statement_line_id = s.id and i.active))::int as unmatched,
          (select max(s.txn_date)::text from bank_statement_line s where s.tenant_id = a.tenant_id and s.account_id = a.id and s.status = 'active') as last
        from account a join organization o on o.id = a.tenant_id
        where a.tenant_id = ${ctx.tenantId}::uuid and a.subtype in ('cash_bank', 'credit_card')
        order by a.status, a.code`);
      return r.rows.map((a) => ({ id: a.id, code: a.code, name: a.name, subtype: a.subtype, status: a.status, currency: a.currency,
        reconciledThrough: a.through, lines: a.lines, unmatched: a.unmatched, lastLineDate: a.last }));
    }));

  app.get(`${base}/accounts/:accountId/lines`, async (request) =>
    inTenant(request, 'bank.manage', async (tx, ctx) => {
      const acc = await bankAccount(tx, ctx.tenantId, idParam(request, 'accountId'));
      const filter = query(request).filter ?? 'all';
      if (!['all', 'matched', 'unmatched'].includes(filter)) throw new HttpError(400, 'invalid_request', 'filter must be all, matched or unmatched');
      const r = await tx.execute<{ id: string; txn_date: string; description: string; amount_minor: string; balance_minor: string | null; external_id: string | null;
        row_no: number; import_batch_id: string; match_id: string | null; document_id: string | null; doc_status: string | null; duplicate_reason: string | null }>(sql`
        select s.id, s.txn_date::text, s.description, s.amount_minor::text, s.balance_minor::text, s.external_id, s.row_no, s.import_batch_id,
          i.match_id, s.document_id, je.status as doc_status, s.duplicate_reason
        from bank_statement_line s
        left join bank_match_item i on i.statement_line_id = s.id and i.active
        left join ledger_document d on d.tenant_id = s.tenant_id and d.id = s.document_id
        left join journal_entry je on je.tenant_id = d.tenant_id and je.id = d.journal_entry_id
        where s.tenant_id = ${ctx.tenantId}::uuid and s.account_id = ${acc.id}::uuid and s.status = 'active'
          ${filter === 'matched' ? sql`and i.id is not null` : filter === 'unmatched' ? sql`and i.id is null` : sql``}
        order by s.txn_date, s.created_at, s.row_no limit 2000`);
      return r.rows.map((s) => ({
        id: s.id, date: s.txn_date, description: s.description, amount: fmt(s.amount_minor, acc.currency),
        balance: s.balance_minor === null ? null : fmt(s.balance_minor, acc.currency), reference: s.external_id, row: s.row_no,
        importBatchId: s.import_batch_id, matchId: s.match_id, documentId: s.document_id, documentStatus: s.doc_status,
        duplicateReason: s.duplicate_reason, locked: acc.through !== null && s.txn_date <= acc.through,
      }));
    }));

  app.get(`${base}/accounts/:accountId/ledger-lines`, async (request) =>
    inTenant(request, 'bank.manage', async (tx, ctx) => {
      const acc = await bankAccount(tx, ctx.tenantId, idParam(request, 'accountId'));
      const filter = query(request).filter ?? 'unmatched';
      if (!['all', 'unmatched'].includes(filter)) throw new HttpError(400, 'invalid_request', 'filter must be all or unmatched');
      const r = await tx.execute<{ id: string; entry_id: string; number: string | null; date: string; description: string; amount: string; match_id: string | null; document_id: string | null }>(sql`
        select l.id, l.entry_id, e.entry_number::text as number, e.entry_date::text as date, coalesce(nullif(l.description, ''), e.description) as description,
          ${LEDGER_AMOUNT}::text as amount, i.match_id, d.id as document_id
        from journal_line l
        join journal_entry e on e.tenant_id = l.tenant_id and e.id = l.entry_id and e.status = 'posted'
        join account a on a.tenant_id = l.tenant_id and a.id = l.account_id
        left join bank_match_item i on i.journal_line_id = l.id and i.active
        left join ledger_document d on d.tenant_id = e.tenant_id and d.journal_entry_id = e.id
        where l.tenant_id = ${ctx.tenantId}::uuid and l.account_id = ${acc.id}::uuid ${filter === 'unmatched' ? sql`and i.id is null` : sql``}
        order by e.entry_date, e.entry_number, l.line_no limit 2000`);
      return r.rows.map((l) => ({ id: l.id, entryId: l.entry_id, entryNumber: l.number, date: l.date, description: l.description,
        amount: fmt(l.amount, acc.currency), matchId: l.match_id, documentId: l.document_id }));
    }));

  // ---------------------------------------------------------------- öneri ve eşleştirme
  // Öneri yalnız öneridir (K204): eşleşme kullanıcı onayıyla oluşur. Ölçüt: aynı hesap, hesap para biriminde tutar eşit,
  // tarih farkı ≤ N gün (varsayılan 7, en çok 31); iki taraf da eşleşmemiş. Satırdan oluşturulan belge önce gelir.
  app.get(`${base}/accounts/:accountId/suggestions`, async (request) =>
    inTenant(request, 'bank.manage', async (tx, ctx) => {
      const acc = await bankAccount(tx, ctx.tenantId, idParam(request, 'accountId'));
      const raw = query(request).days;
      const days = raw === undefined ? BANK_MATCH_WINDOW_DAYS : Number(raw);
      if (!Number.isInteger(days) || days < 0 || days > BANK_MATCH_WINDOW_MAX_DAYS || (raw !== undefined && !/^[0-9]{1,2}$/.test(raw))) {
        throw new HttpError(400, 'invalid_request', `days must be between 0 and ${BANK_MATCH_WINDOW_MAX_DAYS}`);
      }
      const r = await tx.execute<{ sid: string; lid: string; entry_id: string; number: string | null; date: string; description: string; amount: string; diff: number; document_id: string | null }>(sql`
        select s.id as sid, l.id as lid, l.entry_id, e.entry_number::text as number, e.entry_date::text as date,
          coalesce(nullif(l.description, ''), e.description) as description, ${LEDGER_AMOUNT}::text as amount,
          abs(e.entry_date - s.txn_date)::int as diff, d.id as document_id
        from bank_statement_line s
        join journal_line l on l.tenant_id = s.tenant_id and l.account_id = s.account_id
        join journal_entry e on e.tenant_id = l.tenant_id and e.id = l.entry_id and e.status = 'posted'
        join account a on a.tenant_id = l.tenant_id and a.id = l.account_id
        left join ledger_document d on d.tenant_id = e.tenant_id and d.journal_entry_id = e.id
        where s.tenant_id = ${ctx.tenantId}::uuid and s.account_id = ${acc.id}::uuid and s.status = 'active'
          and not exists (select 1 from bank_match_item i where i.statement_line_id = s.id and i.active)
          and not exists (select 1 from bank_match_item i where i.journal_line_id = l.id and i.active)
          and ${LEDGER_AMOUNT} = s.amount_minor and abs(e.entry_date - s.txn_date) <= ${days}
        order by s.txn_date, s.id, (d.id is not null and d.id = s.document_id) desc, abs(e.entry_date - s.txn_date), e.entry_number, l.line_no`);
      const out = new Map<string, { statementLineId: string; candidates: unknown[] }>();
      for (const c of r.rows) {
        const entry = out.get(c.sid) ?? { statementLineId: c.sid, candidates: [] };
        if (entry.candidates.length < 5) {
          entry.candidates.push({ journalLineId: c.lid, entryId: c.entry_id, entryNumber: c.number, date: c.date, description: c.description,
            amount: fmt(c.amount, acc.currency), dayDiff: c.diff, documentId: c.document_id });
        }
        out.set(c.sid, entry);
      }
      return [...out.values()];
    }));

  /** Eşleşmeyi yazar (doğrulanmış girdiyle); veritabanı aynı kuralları tetikleyicilerle de zorlar. */
  async function createMatch(tx: Tx, request: FastifyRequest, ctx: { tenantId: string; userId: string }, acc: BankAccountRow,
    statementLineIds: readonly string[], journalLineIds: readonly string[]) {
    if (new Set(statementLineIds).size !== statementLineIds.length || new Set(journalLineIds).size !== journalLineIds.length) {
      throw new HttpError(400, 'invalid_request', 'a line can be listed once');
    }
    if (statementLineIds.length > 1 && journalLineIds.length > 1) {
      throw new HttpError(400, 'invalid_match_shape', 'match one statement line to several ledger lines, or several statement lines to one ledger line');
    }
    await tx.execute(sql`select app.bank_lock(${ctx.tenantId}::uuid, ${acc.id}::uuid)`);
    const st = await tx.execute<{ id: string; account_id: string; status: string; txn_date: string; amount_minor: string; matched: boolean }>(sql`
      select s.id, s.account_id, s.status, s.txn_date::text, s.amount_minor::text,
        exists (select 1 from bank_match_item i where i.statement_line_id = s.id and i.active) as matched
      from bank_statement_line s where s.tenant_id = ${ctx.tenantId}::uuid and s.id in (${sql.join(statementLineIds.map((i) => sql`${i}::uuid`), sql`, `)})`);
    const jl = await tx.execute<{ id: string; account_id: string; status: string; amount: string | null; matched: boolean }>(sql`
      select l.id, l.account_id, e.status, ${LEDGER_AMOUNT}::text as amount,
        exists (select 1 from bank_match_item i where i.journal_line_id = l.id and i.active) as matched
      from journal_line l join journal_entry e on e.tenant_id = l.tenant_id and e.id = l.entry_id
      join account a on a.tenant_id = l.tenant_id and a.id = l.account_id
      where l.tenant_id = ${ctx.tenantId}::uuid and l.id in (${sql.join(journalLineIds.map((i) => sql`${i}::uuid`), sql`, `)})`);
    const invalid = () => new HttpError(400, 'invalid_match_line', 'match only active statement lines and posted ledger lines of this account');
    if (st.rows.length !== statementLineIds.length || st.rows.some((s) => s.account_id !== acc.id || s.status !== 'active')) throw invalid();
    if (jl.rows.length !== journalLineIds.length || jl.rows.some((l) => l.account_id !== acc.id || l.status !== 'posted' || l.amount === null)) throw invalid();
    if (st.rows.some((s) => s.matched) || jl.rows.some((l) => l.matched)) throw new HttpError(409, 'already_matched', 'a line in this match is already matched');
    if (acc.through && st.rows.some((s) => s.txn_date <= acc.through!)) {
      throw new HttpError(409, 'bank_reconciliation_locked', 'this line is in a locked reconciliation; unlock it first');
    }
    const sTotal = st.rows.reduce((t, s) => t + BigInt(s.amount_minor), 0n);
    const jTotal = jl.rows.reduce((t, l) => t + BigInt(l.amount!), 0n);
    if (sTotal !== jTotal) throw new HttpError(409, 'match_amount_mismatch', 'the statement and ledger totals must be equal');
    const m = await tx.execute<{ id: string }>(sql`insert into bank_match (tenant_id, account_id, created_by)
      values (${ctx.tenantId}::uuid, ${acc.id}::uuid, ${ctx.userId}) returning id`);
    const matchId = m.rows[0]!.id;
    const items = [
      ...statementLineIds.map((id) => sql`(${ctx.tenantId}::uuid, ${matchId}::uuid, ${acc.id}::uuid, ${id}::uuid, null)`),
      ...journalLineIds.map((id) => sql`(${ctx.tenantId}::uuid, ${matchId}::uuid, ${acc.id}::uuid, null, ${id}::uuid)`),
    ];
    await tx.execute(sql`insert into bank_match_item (tenant_id, match_id, account_id, statement_line_id, journal_line_id) values ${sql.join(items, sql`, `)}`);
    const amount = fmt(sTotal, acc.currency);
    await doAudit(tx, request, ctx, 'bank.matched', 'bank_match', matchId, { accountId: acc.id, statementLineIds, journalLineIds, amount });
    return { id: matchId, accountId: acc.id, status: 'active' as const, statementLineIds: [...statementLineIds], journalLineIds: [...journalLineIds], amount };
  }

  app.post(`${base}/accounts/:accountId/matches`, async (request, reply) => {
    const out = await inTenant(request, 'bank.manage', async (tx, ctx) => {
      const acc = await bankAccount(tx, ctx.tenantId, idParam(request, 'accountId'));
      const body = parse(BankMatchBody, request.body);
      return createMatch(tx, request, ctx, acc, body.statementLineIds, body.journalLineIds);
    });
    return reply.status(201).send(out);
  });

  app.post(`/v1/organizations/:id/bank/matches/:matchId/remove`, async (request) =>
    inTenant(request, 'bank.manage', async (tx, ctx) => {
      const matchId = idParam(request, 'matchId');
      parse(RemoveBody, request.body ?? {});
      const m = await tx.execute<{ account_id: string; status: string }>(sql`select account_id, status from bank_match
        where tenant_id = ${ctx.tenantId}::uuid and id = ${matchId}::uuid`);
      const row = m.rows[0];
      if (!row) throw notFound();
      if (row.status !== 'active') throw new HttpError(409, 'match_already_removed', 'this match was already removed');
      await tx.execute(sql`select app.bank_lock(${ctx.tenantId}::uuid, ${row.account_id}::uuid)`);
      const locked = await tx.execute<{ locked: boolean }>(sql`select exists (
          select 1 from bank_match_item i join bank_statement_line s on s.id = i.statement_line_id
          where i.tenant_id = ${ctx.tenantId}::uuid and i.match_id = ${matchId}::uuid
            and s.txn_date <= app.bank_reconciled_through(s.tenant_id, s.account_id)) as locked`);
      if (locked.rows[0]?.locked) throw new HttpError(409, 'bank_reconciliation_locked', 'this match is in a locked reconciliation; unlock it first');
      await tx.execute(sql`update bank_match set status = 'removed', removed_by = ${ctx.userId}, removed_at = clock_timestamp()
        where tenant_id = ${ctx.tenantId}::uuid and id = ${matchId}::uuid`);
      await doAudit(tx, request, ctx, 'bank.match_removed', 'bank_match', matchId, { accountId: row.account_id });
      return { id: matchId, status: 'removed' as const };
    }));

  // ---------------------------------------------------------------- satırdan kayıt (K205)
  // Tek kayıt yolu: belge (gelir/gider) bookkeeping.createDocumentInTx ile; satırları veritabanı belgeden üretir (K38).
  // Dört göz açıksa kayıt onaya gönderilir (aynı kişi onaylayamaz); kesinleşince eşleşme öneride ilk sırada gelir.
  // Dört göz kapalıysa kullanıcının onayıyla kesinleşir ve aynı işlemde satırla eşleşir.
  app.post(`/v1/organizations/:id/bank/lines/:lineId/document`, async (request, reply) => {
    const out = await inTenant(request, 'bank.manage', async (tx, ctx) => {
      const lineId = idParam(request, 'lineId');
      const s = await tx.execute<{ id: string; account_id: string; status: string; txn_date: string; description: string; amount_minor: string;
        external_id: string | null; document_id: string | null; matched: boolean }>(sql`
        select s.id, s.account_id, s.status, s.txn_date::text, s.description, s.amount_minor::text, s.external_id, s.document_id,
          exists (select 1 from bank_match_item i where i.statement_line_id = s.id and i.active) as matched
        from bank_statement_line s where s.tenant_id = ${ctx.tenantId}::uuid and s.id = ${lineId}::uuid`);
      const line = s.rows[0];
      if (!line) throw notFound();
      const body = parse(BankLineDocumentBody, request.body);
      if (line.status !== 'active') throw new HttpError(409, 'bank_line_undone', 'this statement line was undone');
      if (line.document_id) throw new HttpError(409, 'bank_line_has_document', 'an entry was already created from this line');
      if (line.matched) throw new HttpError(409, 'already_matched', 'this line is already matched');
      const acc = await bankAccount(tx, ctx.tenantId, line.account_id);
      const minor = BigInt(line.amount_minor);
      const abs = minor < 0n ? -minor : minor;
      const settings = await ledger.settingsView(tx, ctx.tenantId);
      const docBody = parse(CreateDocumentBody, {
        kind: minor > 0n ? 'income' : 'expense', date: line.txn_date, amount: fmt(abs, acc.currency),
        description: body.description ?? line.description.slice(0, 500), ...(line.external_id ? { reference: line.external_id } : {}),
        ...(body.contactId ? { contactId: body.contactId } : {}), categoryAccountId: body.categoryAccountId, paymentAccountId: acc.id,
        ...(acc.is_foreign ? { currency: acc.currency } : {}), ...(body.exchangeRate ? { exchangeRate: body.exchangeRate } : {}),
        post: !settings.requireApproval,
      });
      const created = await bookkeeping.createDocumentInTx(tx, request, ctx, docBody, undefined, '');
      const status = settings.requireApproval ? 'pending_approval' : 'posted';
      if (settings.requireApproval) await ledger.setEntryStatus(tx, request, ctx, created.entryId, 'pending_approval', 'journal.submitted', true);
      await tx.execute(sql`update bank_statement_line set document_id = ${created.documentId}::uuid where tenant_id = ${ctx.tenantId}::uuid and id = ${lineId}::uuid`);
      let matchId: string | null = null;
      if (!settings.requireApproval) {
        const jl = await tx.execute<{ id: string }>(sql`select id from journal_line where tenant_id = ${ctx.tenantId}::uuid
          and entry_id = ${created.entryId}::uuid and account_id = ${acc.id}::uuid order by line_no`);
        if (jl.rows.length === 1) matchId = (await createMatch(tx, request, ctx, acc, [lineId], [jl.rows[0]!.id])).id;
      }
      await doAudit(tx, request, ctx, 'bank.document_created', 'bank_line', lineId, { documentId: created.documentId, status, matchId });
      return { documentId: created.documentId, entryId: created.entryId, status, matchId };
    });
    return reply.status(201).send(out);
  });

  // ---------------------------------------------------------------- mutabakat (A49) ve kilit (A50)
  async function reconciliation(tx: Tx, tenantId: string, acc: BankAccountRow, date: string, statementBalance: bigint, openingInput: bigint | null) {
    const cur = acc.currency;
    const fixed = await tx.execute<{ opening: string }>(sql`select opening_balance_minor::text as opening from bank_reconciliation
      where tenant_id = ${tenantId}::uuid and account_id = ${acc.id}::uuid and status = 'locked' order by statement_date desc limit 1`);
    const fixedOpening = fixed.rows[0] ? BigInt(fixed.rows[0].opening) : null;
    const first = await tx.execute<{ d: string | null }>(sql`select min(txn_date)::text as d from bank_statement_line
      where tenant_id = ${tenantId}::uuid and account_id = ${acc.id}::uuid and status = 'active'`);
    const s0 = first.rows[0]?.d ?? null;
    const ledgerBal = await tx.execute<{ t: string }>(sql`select coalesce(sum(${LEDGER_AMOUNT}), 0)::text as t from journal_line l
      join journal_entry e on e.tenant_id = l.tenant_id and e.id = l.entry_id and e.status = 'posted'
      join account a on a.tenant_id = l.tenant_id and a.id = l.account_id
      where l.tenant_id = ${tenantId}::uuid and l.account_id = ${acc.id}::uuid and e.entry_date <= ${date}::date`);
    const L = BigInt(ledgerBal.rows[0]!.t);
    const us = await tx.execute<{ id: string; d: string; description: string; amount: string }>(sql`select s.id, s.txn_date::text as d, s.description, s.amount_minor::text as amount
      from bank_statement_line s where s.tenant_id = ${tenantId}::uuid and s.account_id = ${acc.id}::uuid and s.status = 'active'
        and s.txn_date <= ${date}::date and not ${clearedStatement(date)} order by s.txn_date, s.row_no`);
    const ul = await tx.execute<{ id: string; entry_id: string; number: string | null; d: string; description: string; amount: string }>(sql`
      select l.id, l.entry_id, e.entry_number::text as number, e.entry_date::text as d, coalesce(nullif(l.description, ''), e.description) as description,
        ${LEDGER_AMOUNT}::text as amount
      from journal_line l join journal_entry e on e.tenant_id = l.tenant_id and e.id = l.entry_id and e.status = 'posted'
      join account a on a.tenant_id = l.tenant_id and a.id = l.account_id
      where l.tenant_id = ${tenantId}::uuid and l.account_id = ${acc.id}::uuid and e.entry_date <= ${date}::date and not ${clearedLedger(date)}
      order by e.entry_date, e.entry_number, l.line_no`);
    const pre = s0 ? ul.rows.filter((l) => l.d < s0) : ul.rows;
    const period = s0 ? ul.rows.filter((l) => l.d >= s0) : [];
    const sum = (rows: { amount: string }[]) => rows.reduce((t, r) => t + BigInt(r.amount), 0n);
    const Us = sum(us.rows);
    const Ul = sum(period);
    const Upre = sum(pre);
    const opening = fixedOpening ?? openingInput;
    const { difference, unexplained } = reconciliationDifference({
      statementBalance, ledgerBalance: L, openingBalance: opening, unmatchedStatement: Us, outstandingLedger: Ul, preStatementLedger: Upre,
    });
    // Öneriler: ekstrenin bakiye sütunundan, yalnız tek anlamlıysa (o gün tek satır).
    const sugg = await tx.execute<{ closing: string | null; opening: string | null }>(sql`select
      (select case when count(*) = 1 then max(balance_minor)::text end from bank_statement_line where tenant_id = ${tenantId}::uuid and account_id = ${acc.id}::uuid
         and status = 'active' and txn_date = (select max(txn_date) from bank_statement_line where tenant_id = ${tenantId}::uuid and account_id = ${acc.id}::uuid
         and status = 'active' and txn_date <= ${date}::date)) as closing,
      (select case when count(*) = 1 then max(balance_minor - amount_minor)::text end from bank_statement_line where tenant_id = ${tenantId}::uuid and account_id = ${acc.id}::uuid
         and status = 'active' and txn_date = ${s0}::date) as opening`);
    const blockers: string[] = [];
    if (!s0) blockers.push('no_statement_lines');
    if (acc.through && date <= acc.through) blockers.push('date_not_after_lock');
    if (opening === null) blockers.push('opening_balance_required');
    if (us.rows.length) blockers.push('unmatched_statement_lines');
    if (unexplained !== null && unexplained !== 0n) blockers.push('unexplained_difference');
    const f = (v: bigint) => fmt(v, cur);
    return {
      L, Ul, opening,
      view: {
        accountId: acc.id, currency: cur, date, reconciledThrough: acc.through, firstStatementDate: s0,
        statementBalance: f(statementBalance), suggestedStatementBalance: sugg.rows[0]?.closing ? f(BigInt(sugg.rows[0].closing)) : null,
        openingBalance: opening === null ? null : f(opening), openingRequired: fixedOpening === null,
        suggestedOpeningBalance: fixedOpening === null && sugg.rows[0]?.opening ? f(BigInt(sugg.rows[0].opening)) : null,
        ledgerBalance: f(L), difference: f(difference),
        unmatchedStatement: { count: us.rows.length, total: f(Us), lines: us.rows.slice(0, 200).map((r) => ({ id: r.id, date: r.d, description: r.description, amount: f(BigInt(r.amount)) })) },
        outstandingLedger: { count: period.length, total: f(Ul), lines: period.slice(0, 200).map((r) => ({ id: r.id, entryId: r.entry_id, entryNumber: r.number, date: r.d, description: r.description, amount: f(BigInt(r.amount)) })) },
        preStatementLedger: f(Upre), preStatementCount: pre.length,
        unexplained: unexplained === null ? null : f(unexplained), blockers, canLock: blockers.length === 0,
      },
    };
  }

  app.get(`${base}/accounts/:accountId/reconciliation`, async (request) =>
    inTenant(request, 'bank.manage', async (tx, ctx) => {
      const acc = await bankAccount(tx, ctx.tenantId, idParam(request, 'accountId'));
      const q = query(request);
      const date = IsoDate.safeParse(q.date);
      if (!date.success) throw new HttpError(400, 'invalid_request', 'date must be YYYY-MM-DD');
      if (q.statementBalance === undefined) throw new HttpError(400, 'invalid_request', 'statementBalance is required');
      const S = amountOf(q.statementBalance, acc.currency, 'statementBalance');
      const O = q.openingBalance === undefined || q.openingBalance === '' ? null : amountOf(q.openingBalance, acc.currency, 'openingBalance');
      return (await reconciliation(tx, ctx.tenantId, acc, date.data, S, O)).view;
    }));

  const recView = (r: Record<string, string | null>, currency: string) => ({
    id: r.id!, accountId: r.account_id!, statementDate: r.statement_date!, statementBalance: fmt(r.statement_balance_minor!, currency),
    openingBalance: fmt(r.opening_balance_minor!, currency), ledgerBalance: fmt(r.ledger_balance_minor!, currency), outstanding: fmt(r.outstanding_minor!, currency),
    currency: r.currency!, status: r.status as 'locked' | 'unlocked', lockedBy: r.locked_by!, lockedAt: iso(r.locked_at ?? null)!,
    unlockedBy: r.unlocked_by ?? null, unlockedAt: iso(r.unlocked_at ?? null), unlockReason: r.unlock_reason ?? null,
  });
  const REC_COLUMNS = sql.raw(`id, account_id, statement_date::text as statement_date, statement_balance_minor::text as statement_balance_minor,
    opening_balance_minor::text as opening_balance_minor, ledger_balance_minor::text as ledger_balance_minor, outstanding_minor::text as outstanding_minor,
    currency, status, locked_by, locked_at, unlocked_by, unlocked_at, unlock_reason`);

  app.get(`${base}/accounts/:accountId/reconciliations`, async (request) =>
    inTenant(request, 'bank.manage', async (tx, ctx) => {
      const acc = await bankAccount(tx, ctx.tenantId, idParam(request, 'accountId'));
      const r = await tx.execute<Record<string, string | null>>(sql`select ${REC_COLUMNS} from bank_reconciliation
        where tenant_id = ${ctx.tenantId}::uuid and account_id = ${acc.id}::uuid order by statement_date desc, locked_at desc`);
      return r.rows.map((x) => recView(x, acc.currency));
    }));

  app.post(`${base}/accounts/:accountId/reconciliations`, async (request, reply) => {
    const out = await inTenant(request, 'bank.manage', async (tx, ctx) => {
      const accountId = idParam(request, 'accountId');
      await bankAccount(tx, ctx.tenantId, accountId);
      const body = parse(BankReconcileBody, request.body);
      // Hesap kilidi önce alınır: eşzamanlı eşleşme, satır ekleme ve kesinleştirme bu hesabı bekler (okuma kilitten sonra).
      await tx.execute(sql`select app.bank_lock(${ctx.tenantId}::uuid, ${accountId}::uuid)`);
      const acc = await bankAccount(tx, ctx.tenantId, accountId);
      if (acc.through && body.statementDate <= acc.through) throw new HttpError(409, 'bank_period_reconciled', 'choose a date after the last locked reconciliation');
      const S = amountOf(body.statementBalance, acc.currency, 'statementBalance');
      const O = body.openingBalance === undefined ? null : amountOf(body.openingBalance, acc.currency, 'openingBalance');
      const rec = await reconciliation(tx, ctx.tenantId, acc, body.statementDate, S, O);
      if (!rec.view.openingRequired && O !== null && O !== rec.opening) {
        throw new HttpError(409, 'opening_balance_fixed', 'the opening balance comes from the first locked reconciliation');
      }
      if (!rec.view.canLock) throw new HttpError(409, 'reconciliation_not_ready', `cannot lock yet: ${rec.view.blockers.join(', ')}`);
      const r = await tx.execute<Record<string, string | null>>(sql`insert into bank_reconciliation
        (tenant_id, account_id, statement_date, statement_balance_minor, opening_balance_minor, ledger_balance_minor, outstanding_minor, currency, locked_by)
        values (${ctx.tenantId}::uuid, ${acc.id}::uuid, ${body.statementDate}::date, ${S.toString()}::bigint, ${rec.opening!.toString()}::bigint,
          ${rec.L.toString()}::bigint, ${rec.Ul.toString()}::bigint, ${acc.currency}, ${ctx.userId})
        returning ${REC_COLUMNS}`);
      const view = recView(r.rows[0]!, acc.currency);
      await doAudit(tx, request, ctx, 'bank.reconciliation_locked', 'bank_reconciliation', view.id, {
        accountId: acc.id, statementDate: view.statementDate, statementBalance: view.statementBalance, ledgerBalance: view.ledgerBalance,
        difference: rec.view.difference, outstanding: view.outstanding,
      });
      return view;
    });
    return reply.status(201).send(out);
  });

  app.post(`/v1/organizations/:id/bank/reconciliations/:reconciliationId/unlock`, async (request) =>
    inTenant(request, 'bank.manage', async (tx, ctx) => {
      const id = idParam(request, 'reconciliationId');
      const found = await tx.execute<Record<string, string | null>>(sql`select ${REC_COLUMNS} from bank_reconciliation
        where tenant_id = ${ctx.tenantId}::uuid and id = ${id}::uuid`);
      const row = found.rows[0];
      if (!row) throw notFound();
      const body = parse(BankUnlockBody, request.body ?? {});
      if (row.status !== 'locked') throw new HttpError(409, 'reconciliation_not_locked', 'this reconciliation is not locked');
      await tx.execute(sql`select app.bank_lock(${ctx.tenantId}::uuid, ${row.account_id}::uuid)`);
      const r = await tx.execute<Record<string, string | null>>(sql`update bank_reconciliation set status = 'unlocked', unlocked_by = ${ctx.userId},
          unlocked_at = clock_timestamp(), unlock_reason = ${body.reason}
        where tenant_id = ${ctx.tenantId}::uuid and id = ${id}::uuid returning ${REC_COLUMNS}`);
      const view = recView(r.rows[0]!, row.currency!);
      await doAudit(tx, request, ctx, 'bank.reconciliation_unlocked', 'bank_reconciliation', id, {
        accountId: row.account_id, statementDate: row.statement_date, reason: body.reason,
      });
      return view;
    }));
}
