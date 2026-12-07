// M5 banka ekstresi: içe aktarma çekirdeğinin (import.ts, K134–K140) `bank_statement` türü (K201–K204).
// Sütun eşleme önerisi, TR/EN biçim algılama (belirsizse sorulur, tahmin edilmez), satır doğrulaması, mükerrer tespiti
// (dış kimlik → atlanır ve gösterilir; tarih + tutar + açıklama → olası mükerrer, satır başına kullanıcı kararı) ve
// ekstre satırlarının yazılması. Defter kaydı oluşturulmaz.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  DATE_FORMATS, detectDateFormat, detectNumberFormat, money, NUMBER_FORMATS, parseStatementAmount, parseStatementDate,
  statementFingerprint, toDecimalString, type DateFormat, type FormatDetection, type NumberFormat,
} from '@accrora/core';
import type { Tx } from './db/client.ts';
import { HttpError } from './http.ts';

export const bankFields = {
  required: ['date', 'description'] as const,
  optional: ['amount', 'moneyIn', 'moneyOut', 'balance', 'reference'] as const,
};

export const BANK_SYNONYMS: Record<string, readonly string[]> = {
  date: ['date', 'tarih', 'islemtarihi', 'transactiondate', 'bookingdate', 'valordate', 'valor', 'valortarihi', 'postingdate', 'datum'],
  description: ['description', 'aciklama', 'islemaciklamasi', 'details', 'detay', 'memo', 'narrative', 'payee', 'islem', 'transaction'],
  amount: ['amount', 'tutar', 'islemtutari', 'miktar', 'transactionamount', 'value'],
  moneyIn: ['moneyin', 'credit', 'alacak', 'deposit', 'deposits', 'giris', 'paragirisi', 'gelen', 'paidin', 'inflow'],
  moneyOut: ['moneyout', 'debit', 'borc', 'withdrawal', 'withdrawals', 'cikis', 'paracikisi', 'giden', 'paidout', 'outflow'],
  balance: ['balance', 'bakiye', 'runningbalance', 'kalanbakiye', 'hesapbakiyesi'],
  reference: ['reference', 'ref', 'referans', 'dekontno', 'dekont', 'transactionid', 'islemno', 'id', 'fitid', 'referenceno', 'referansno'],
};

export const BankOptions = z.object({
  dateFormat: z.enum(DATE_FORMATS).optional(),
  numberFormat: z.enum(NUMBER_FORMATS).optional(),
  invertSign: z.boolean().optional(),
}).strict();
export type BankOptions = z.infer<typeof BankOptions>;
export const DuplicateDecisions = z.record(z.string().regex(/^[0-9]{1,7}$/), z.enum(['import', 'skip']));

export interface BankContext {
  accountId: string;
  currency: string;
  reconciledThrough: string | null;
  /** Etkin satırların referansları ve yazıldıkları an. */
  externalIds: Map<string, string>;
  byFingerprint: Map<string, { lineId: string; date: string; amount: string; description: string }[]>;
}

export interface BankValues {
  date: string; description: string; amount: string; balance: string | null; reference: string | null;
}
export interface BankCreate {
  row: number; date: string; description: string; amountMinor: bigint; balanceMinor: bigint | null; reference: string | null;
  fingerprint: string; duplicateReason: 'possible_duplicate' | 'duplicate_in_file' | null;
}
export interface DuplicateFlag {
  row: number;
  reason: 'possible_duplicate' | 'duplicate_in_file';
  matches: { source: 'statement' | 'file'; lineId?: string; row?: number; date: string; amount: string; description: string }[];
}

export interface BankValidation {
  total: number; valid: number; skipped: number;
  errors: { row: number; reason: string; field?: string }[];
  items: { row: number; action: 'create' | 'skip'; reason?: string; values: BankValues }[];
  creates: BankCreate[];
  bank: {
    accountId: string; currency: string; reconciledThrough: string | null;
    dateFormat: FormatDetection<DateFormat>; numberFormat: FormatDetection<NumberFormat>; invertSign: boolean;
    duplicates: DuplicateFlag[];
    totals: { moneyIn: string; moneyOut: string; net: string; count: number };
  };
}

/** Tutar sütunu: ya `amount` ya da `moneyIn`/`moneyOut` (ikisi birlikte); karışık eşleme reddedilir. */
export function checkBankMapping(mapping: Record<string, number | null>) {
  const has = (f: string) => mapping[f] !== undefined && mapping[f] !== null;
  const single = has('amount');
  const split = has('moneyIn') || has('moneyOut');
  if (single === split || (split && !(has('moneyIn') && has('moneyOut')))) {
    throw new HttpError(400, 'mapping_amount', 'map either one amount column or both money in and money out columns');
  }
}

export async function bankContext(tx: Tx, tenantId: string, accountId: string): Promise<BankContext> {
  const a = await tx.execute<{ currency: string; through: string | null }>(sql`select coalesce(a.currency, o.base_currency) as currency,
      app.bank_reconciled_through(a.tenant_id, a.id)::text as through
    from account a join organization o on o.id = a.tenant_id where a.tenant_id = ${tenantId}::uuid and a.id = ${accountId}::uuid`);
  const row = a.rows[0];
  if (!row) throw new HttpError(400, 'invalid_bank_account', 'choose a cash, bank or credit card account');
  const lines = await tx.execute<{ id: string; txn_date: string; amount_minor: string; description: string; external_id: string | null; fingerprint: string; created_at: string }>(sql`
    select id, txn_date::text, amount_minor::text, description, external_id, fingerprint, (extract(epoch from created_at) * 1000)::bigint::text as created_at from bank_statement_line
     where tenant_id = ${tenantId}::uuid and account_id = ${accountId}::uuid and status = 'active'`);
  const ctx: BankContext = { accountId, currency: row.currency, reconciledThrough: row.through, externalIds: new Map(), byFingerprint: new Map() };
  for (const l of lines.rows) {
    if (l.external_id) ctx.externalIds.set(l.external_id, l.created_at);
    const list = ctx.byFingerprint.get(l.fingerprint) ?? [];
    list.push({ lineId: l.id, date: l.txn_date, amount: toDecimalString(money(BigInt(l.amount_minor), row.currency)), description: l.description });
    ctx.byFingerprint.set(l.fingerprint, list);
  }
  return ctx;
}

export function validateBank(headers: readonly string[], rows: readonly [number, string[]][], mapping: Record<string, number | null>,
  options: BankOptions, ctx: BankContext): BankValidation {
  const cell = (cells: string[], field: string) => {
    const i = mapping[field];
    return i === undefined || i === null ? '' : (cells[i] ?? '');
  };
  const usable = rows.filter(([, cells]) => cells.length === headers.length);
  const dateDetect = detectDateFormat(usable.map(([, c]) => cell(c, 'date')));
  const amountCells = usable.flatMap(([, c]) => ['amount', 'moneyIn', 'moneyOut', 'balance'].map((f) => cell(c, f)));
  const numberDetect = detectNumberFormat(amountCells, ctx.currency);
  const dateFormat = options.dateFormat ?? dateDetect.selected;
  const numberFormat = options.numberFormat ?? numberDetect.selected;
  const invert = options.invertSign === true;
  const fmt = (minor: bigint) => toDecimalString(money(minor, ctx.currency));
  const out: BankValidation = {
    total: rows.length, valid: 0, skipped: 0, errors: [], items: [], creates: [],
    bank: {
      accountId: ctx.accountId, currency: ctx.currency, reconciledThrough: ctx.reconciledThrough,
      dateFormat: { ...dateDetect, selected: dateFormat, required: dateFormat === null },
      numberFormat: { ...numberDetect, selected: numberFormat, required: numberFormat === null },
      invertSign: invert, duplicates: [], totals: { moneyIn: fmt(0n), moneyOut: fmt(0n), net: fmt(0n), count: 0 },
    },
  };
  // Biçim belirsizse satırlar değerlendirilmez: kullanıcı seçene kadar ne hata ne kayıt gösterilir (tahmin yok).
  if (dateFormat === null || numberFormat === null) return out;
  const amount = (text: string) => parseStatementAmount(text, numberFormat, ctx.currency);
  const seenRefs = new Set<string>();
  const seenPrints = new Map<string, { row: number; date: string; amount: string; description: string }>();
  let moneyIn = 0n;
  let moneyOut = 0n;
  for (const [row, cells] of rows) {
    const fail = (reason: string, field?: string) => { out.errors.push({ row, reason, ...(field ? { field } : {}) }); };
    if (cells.length !== headers.length) { fail('column_count'); continue; }
    const dateText = cell(cells, 'date');
    if (!dateText) { fail('required', 'date'); continue; }
    const date = parseStatementDate(dateText, dateFormat);
    if (!date) { fail('invalid_date', 'date'); continue; }
    const description = cell(cells, 'description');
    if (!description) { fail('required', 'description'); continue; }
    if (description.length > 500) { fail('too_long', 'description'); continue; }
    let minor: bigint;
    if (mapping.amount !== undefined && mapping.amount !== null) {
      const text = cell(cells, 'amount');
      if (!text) { fail('required', 'amount'); continue; }
      const v = amount(text);
      if (v === null) { fail('invalid_amount', 'amount'); continue; }
      minor = invert ? -v : v;
    } else {
      const inText = cell(cells, 'moneyIn');
      const outText = cell(cells, 'moneyOut');
      if (!inText && !outText) { fail('required', 'moneyIn'); continue; }
      const inV = inText ? amount(inText) : 0n;
      if (inV === null) { fail('invalid_amount', 'moneyIn'); continue; }
      const outV = outText ? amount(outText) : 0n;
      if (outV === null) { fail('invalid_amount', 'moneyOut'); continue; }
      if (inV < 0n) { fail('invalid_sign', 'moneyIn'); continue; }
      if (inV !== 0n && outV !== 0n) { fail('both_in_and_out', 'moneyIn'); continue; }
      // Çıkış sütununda eksi işaretli tutar da çıkıştır (bazı bankalar böyle yazar).
      minor = inV !== 0n ? inV : -(outV < 0n ? -outV : outV);
      if (invert) minor = -minor;
    }
    if (minor === 0n) { fail('zero_amount', mapping.amount !== undefined && mapping.amount !== null ? 'amount' : 'moneyIn'); continue; }
    const balanceText = cell(cells, 'balance');
    const balance = balanceText ? amount(balanceText) : null;
    if (balanceText && balance === null) { fail('invalid_amount', 'balance'); continue; }
    const reference = cell(cells, 'reference') || null;
    if (reference && reference.length > 100) { fail('too_long', 'reference'); continue; }
    if (ctx.reconciledThrough && date <= ctx.reconciledThrough) { fail('date_reconciled', 'date'); continue; }
    if (reference) {
      if (seenRefs.has(reference)) { fail('duplicate_in_file', 'reference'); continue; }
      seenRefs.add(reference);
    }
    const values: BankValues = { date, description, amount: fmt(minor), balance: balance === null ? null : fmt(balance), reference };
    if (reference && ctx.externalIds.has(reference)) {
      out.items.push({ row, action: 'skip', reason: 'external_id_exists', values });
      out.skipped++;
      continue;
    }
    const fingerprint = statementFingerprint(date, minor, description);
    let duplicateReason: BankCreate['duplicateReason'] = null;
    // Dış kimliği olan satır kendi kimliğiyle tanınır; parmak izi yalnız kimliksiz satırlar arasında olası mükerrerdir.
    if (!reference) {
      const known = ctx.byFingerprint.get(fingerprint);
      const inFile = seenPrints.get(fingerprint);
      if (known?.length) {
        duplicateReason = 'possible_duplicate';
        out.bank.duplicates.push({ row, reason: duplicateReason, matches: known.map((k) => ({ source: 'statement' as const, ...k })) });
      } else if (inFile) {
        duplicateReason = 'duplicate_in_file';
        out.bank.duplicates.push({ row, reason: duplicateReason, matches: [{ source: 'file', ...inFile }] });
      }
      if (!inFile) seenPrints.set(fingerprint, { row, date, amount: values.amount, description });
    }
    out.items.push({ row, action: 'create', values });
    out.creates.push({ row, date, description, amountMinor: minor, balanceMinor: balance, reference, fingerprint, duplicateReason });
    if (minor > 0n) moneyIn += minor; else moneyOut += minor;
  }
  out.valid = out.creates.length;
  out.bank.totals = { moneyIn: fmt(moneyIn), moneyOut: fmt(moneyOut), net: fmt(moneyIn + moneyOut), count: out.creates.length };
  return out;
}

/**
 * Uygulamadan önce: biçim seçilmiş olmalı (400 format_required); işaretli her olası mükerrer için karar olmalı
 * (409 duplicate_decision_required); işaretli olmayan satıra karar verilemez (400). Atlanan satırlar düşülür, kalanlar
 * kararlarıyla döner. Hiçbir satır sessizce atılmaz.
 */
/**
 * Önizlemeden sonra (parti hazırlandıktan sonra) başka bir aktarımın yazdığı referans, kullanıcının görmediği bir atlama
 * olurdu: sessizce atlamak yerine 409 (önizlemeyi yenileyin). Önizlemede zaten görünen atlamalar sürer (K203).
 */
export function assertNoNewSkips(v: BankValidation, bank: BankContext, stagedAt: string | Date) {
  const since = new Date(stagedAt).getTime();
  for (const i of v.items) {
    if (i.action !== 'skip' || !i.values.reference) continue;
    const at = bank.externalIds.get(i.values.reference);
    if (at && Number(at) > since) {
      throw new HttpError(409, 'duplicate_external_id', 'another import wrote a line with the same reference meanwhile; check the preview again');
    }
  }
}

export function decideDuplicates(v: BankValidation, decisions: Record<string, 'import' | 'skip'>): { creates: BankCreate[]; imported: number; skipped: number } {
  if (v.bank.dateFormat.required || v.bank.numberFormat.required) {
    throw new HttpError(400, 'format_required', 'choose the date and number format of this file');
  }
  const flagged = new Set(v.bank.duplicates.map((d) => d.row));
  for (const row of Object.keys(decisions)) {
    if (!flagged.has(Number(row))) throw new HttpError(400, 'invalid_request', `row ${row} is not a possible duplicate`);
  }
  const missing = [...flagged].filter((row) => decisions[String(row)] === undefined);
  if (missing.length) {
    throw new HttpError(409, 'duplicate_decision_required', `decide whether to import or skip rows ${missing.join(', ')}`);
  }
  let imported = 0;
  let skipped = 0;
  const creates = v.creates.filter((c) => {
    if (!c.duplicateReason) return true;
    if (decisions[String(c.row)] === 'skip') { skipped++; return false; }
    imported++;
    return true;
  });
  return { creates, imported, skipped };
}

export async function insertBankLines(tx: Tx, ctx: { tenantId: string; userId: string }, batchId: string, bank: BankContext, creates: readonly BankCreate[]) {
  const chunk = 500;
  for (let i = 0; i < creates.length; i += chunk) {
    const part = creates.slice(i, i + chunk);
    const values = part.map((c) => sql`(${ctx.tenantId}::uuid, ${bank.accountId}::uuid, ${batchId}::uuid, ${c.row}, ${c.date}::date, ${c.description},
      ${c.amountMinor.toString()}::bigint, ${bank.currency}, ${c.balanceMinor === null ? null : c.balanceMinor.toString()}::bigint, ${c.reference},
      ${c.fingerprint}, ${c.duplicateReason}, ${ctx.userId})`);
    await tx.execute(sql`insert into bank_statement_line (tenant_id, account_id, import_batch_id, row_no, txn_date, description, amount_minor, currency,
      balance_minor, external_id, fingerprint, duplicate_reason, created_by) values ${sql.join(values, sql`, `)}`);
  }
}
