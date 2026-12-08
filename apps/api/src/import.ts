// İçe aktarma çekirdeği (K134–K138): yükle → sütun eşleme → önizleme (hatalı satırlar: numara + neden) → onay →
// uygula (tek işlem, hep ya da hiç) → geri al. Türler: hesap planı ve kişiler. Yalnız sahip/yönetici (`import.manage`).
// Ham dosya saklanmaz; önizleme için ayrıştırılmış hücreler en çok `ttlSeconds` tutulur (K137).
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { fromNodeHeaders } from 'better-auth/node';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { accountSubtypes, IMPORT_PREVIEW_TTL_SECONDS, isAccountType, normalBalance, type AccountType } from '@accrora/core';
import type { Role } from '@accrora/api-client/contract';
import { audit } from './audit.ts';
import type { Auth } from './auth.ts';
import { CsvError, parseCsv } from './csv-import.ts';
import { withContext, type Db, type Tx } from './db/client.ts';
import { account, contact } from './db/schema.ts';
import { HttpError, notFound, parse } from './http.ts';
import type { MalwareScanner } from './malware.ts';
import { can } from './permissions.ts';
import type { RateLimiter } from './rate-limit.ts';
import type { QuarantineStore } from './storage.ts';
import type { InTenant } from './routes/ledger.ts';
import { scanUpload } from './routes/uploads.ts';
import { assertNoNewSkips, BANK_SYNONYMS, BankOptions, bankContext, bankFields, checkBankMapping, decideDuplicates, DuplicateDecisions, insertBankLines, validateBank } from './bank-import.ts';

export interface ImportLimits {
  /** Dosya boyutu (bayt). */
  maxBytes: number;
  /** Başlık hariç kayıt sayısı. */
  maxRows: number;
  uploadsPerUserHour: number;
  uploadsPerOrgDay: number;
  /** Önizleme verisinin ömrü (saniye). */
  ttlSeconds: number;
}

export const defaultImportLimits: Readonly<ImportLimits> = Object.freeze({
  maxBytes: 2 * 1024 * 1024,
  maxRows: 5000,
  uploadsPerUserHour: 30,
  uploadsPerOrgDay: 200,
  ttlSeconds: IMPORT_PREVIEW_TTL_SECONDS,
});

// `bank_statement` (M5, K201): banka ekstresi; hedef kasa/banka veya kredi kartı hesabı yüklemede seçilir.
export const importKinds = ['accounts', 'contacts', 'bank_statement'] as const;
export type ImportKind = (typeof importKinds)[number];

/** Tür başına eşlenebilir alanlar; ilk listedekiler zorunlu. */
export const importFields: Readonly<Record<ImportKind, { required: readonly string[]; optional: readonly string[] }>> = Object.freeze({
  accounts: { required: ['code', 'name', 'type'], optional: ['subtype', 'normalBalance'] },
  contacts: { required: ['kind', 'name'], optional: ['email', 'taxId'] },
  bank_statement: bankFields,
});

/** Başlık → alan önerisi: küçük harf (tr), Türkçe harfler sadeleşir, harf/rakam dışı atılır. */
export function fold(value: string): string {
  return value.toLocaleLowerCase('tr')
    .replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ü/g, 'u')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
}

const SYNONYMS: Record<ImportKind, Record<string, readonly string[]>> = {
  accounts: {
    code: ['code', 'kod', 'hesapkodu', 'accountcode', 'accountnumber', 'hesapno', 'no', 'number', 'numara'],
    name: ['name', 'ad', 'adi', 'hesapadi', 'accountname', 'isim', 'title', 'aciklama'],
    type: ['type', 'tur', 'turu', 'hesapturu', 'accounttype', 'tip', 'class', 'sinif'],
    subtype: ['subtype', 'alttur', 'altturu', 'accountsubtype', 'detailtype', 'detail'],
    normalBalance: ['normalbalance', 'normalbakiye', 'bakiye', 'balance', 'bakiyeyonu'],
  },
  contacts: {
    kind: ['kind', 'type', 'tur', 'turu', 'tip', 'rol', 'role', 'contacttype', 'kisituru'],
    name: ['name', 'ad', 'adi', 'adsoyad', 'unvan', 'unvani', 'isim', 'company', 'firma', 'contactname', 'displayname'],
    email: ['email', 'eposta', 'mail', 'emailaddress', 'epostaadresi'],
    taxId: ['taxid', 'tax', 'taxnumber', 'taxno', 'vkn', 'vergino', 'vergınumarasi', 'verginumarasi', 'tckn', 'vat', 'vatnumber', 'vergikimlikno'],
  },
  bank_statement: BANK_SYNONYMS,
};

export function suggestMapping(kind: ImportKind, headers: readonly string[]): Record<string, number> {
  const folded = headers.map(fold);
  const out: Record<string, number> = {};
  const used = new Set<number>();
  for (const [field, names] of Object.entries(SYNONYMS[kind])) {
    const i = folded.findIndex((h, idx) => !used.has(idx) && names.includes(h));
    if (i >= 0) {
      out[field] = i;
      used.add(i);
    }
  }
  return out;
}

const TYPE_WORDS: Record<string, AccountType> = {
  asset: 'asset', assets: 'asset', varlik: 'asset', aktif: 'asset',
  liability: 'liability', liabilities: 'liability', yukumluluk: 'liability', yabancikaynak: 'liability', pasif: 'liability',
  equity: 'equity', ozkaynak: 'equity', sermaye: 'equity',
  income: 'income', revenue: 'income', gelir: 'income',
  expense: 'expense', expenses: 'expense', gider: 'expense',
};
const BALANCE_WORDS: Record<string, 'debit' | 'credit'> = {
  debit: 'debit', dr: 'debit', d: 'debit', borc: 'debit', b: 'debit',
  credit: 'credit', cr: 'credit', c: 'credit', alacak: 'credit', a: 'credit',
};
const KIND_WORDS: Record<string, 'customer' | 'vendor' | 'both'> = {
  customer: 'customer', client: 'customer', musteri: 'customer', alici: 'customer',
  vendor: 'vendor', supplier: 'vendor', tedarikci: 'vendor', satici: 'vendor',
  both: 'both', ikisi: 'both', ikiside: 'both', herikisi: 'both',
};
const DEFAULT_SUBTYPE: Record<AccountType, string> = {
  asset: 'other_asset', liability: 'other_liability', equity: 'owner_equity', income: 'other_income', expense: 'other_expense',
};
const CODE = /^[0-9A-Za-z.-]{1,20}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface RowError { row: number; reason: string; field?: string }
export type AccountValues = { code: string; name: string; type: AccountType; subtype: string; isContra: boolean };
export type ContactValues = { kind: 'customer' | 'vendor' | 'both'; name: string; email: string | null; taxId: string | null };
export interface PreviewItem { row: number; action: 'create' | 'skip'; reason?: string; values: AccountValues | ContactValues }
export interface Validation { total: number; valid: number; skipped: number; errors: RowError[]; items: PreviewItem[] }

interface Existing { codes: Set<string>; taxIds: Set<string>; nameEmail: Set<string> }

function validate(kind: ImportKind, headers: readonly string[], rows: readonly [number, string[]][], mapping: Record<string, number | null>, existing: Existing): Validation {
  const errors: RowError[] = [];
  const items: PreviewItem[] = [];
  const seen = new Set<string>();
  const cell = (cells: string[], field: string) => {
    const i = mapping[field];
    return i === undefined || i === null ? '' : (cells[i] ?? '');
  };
  for (const [row, cells] of rows) {
    const fail = (reason: string, field?: string) => { errors.push({ row, reason, ...(field ? { field } : {}) }); };
    if (cells.length !== headers.length) { fail('column_count'); continue; }
    if (kind === 'accounts') {
      const code = cell(cells, 'code');
      const name = cell(cells, 'name');
      const typeRaw = cell(cells, 'type');
      if (!code) { fail('required', 'code'); continue; }
      if (!CODE.test(code)) { fail('invalid_code', 'code'); continue; }
      if (!name) { fail('required', 'name'); continue; }
      if (name.length > 200) { fail('too_long', 'name'); continue; }
      if (!typeRaw) { fail('required', 'type'); continue; }
      const type = isAccountType(typeRaw.toLowerCase()) ? typeRaw.toLowerCase() as AccountType : TYPE_WORDS[fold(typeRaw)];
      if (!type) { fail('invalid_type', 'type'); continue; }
      const subRaw = cell(cells, 'subtype').toLowerCase();
      const subtype = subRaw || DEFAULT_SUBTYPE[type];
      if (!accountSubtypes[type].includes(subtype) || subtype === 'current_earnings') { fail('invalid_subtype', 'subtype'); continue; }
      const nbRaw = cell(cells, 'normalBalance');
      let isContra = false;
      if (nbRaw) {
        const nb = BALANCE_WORDS[fold(nbRaw)];
        if (!nb) { fail('invalid_normal_balance', 'normalBalance'); continue; }
        isContra = nb !== normalBalance(type);
      }
      const key = code.toLowerCase();
      if (seen.has(key)) { fail('duplicate_in_file', 'code'); continue; }
      seen.add(key);
      const values: AccountValues = { code, name, type, subtype, isContra };
      items.push(existing.codes.has(key) ? { row, action: 'skip', reason: 'code_exists', values } : { row, action: 'create', values });
    } else {
      const kindRaw = cell(cells, 'kind');
      const name = cell(cells, 'name');
      const email = cell(cells, 'email');
      const taxId = cell(cells, 'taxId');
      if (!kindRaw) { fail('required', 'kind'); continue; }
      const k = KIND_WORDS[fold(kindRaw)];
      if (!k) { fail('invalid_kind', 'kind'); continue; }
      if (!name) { fail('required', 'name'); continue; }
      if (name.length > 200) { fail('too_long', 'name'); continue; }
      if (email && (email.length > 320 || !EMAIL.test(email))) { fail('invalid_email', 'email'); continue; }
      if (taxId.length > 50) { fail('too_long', 'taxId'); continue; }
      const taxKey = taxId.toLowerCase();
      const neKey = `${name.toLowerCase()}\u0000${email.toLowerCase()}`;
      const fileKey = taxKey ? `t:${taxKey}` : `n:${neKey}`;
      if (seen.has(fileKey)) { fail('duplicate_in_file', taxKey ? 'taxId' : 'name'); continue; }
      seen.add(fileKey);
      const values: ContactValues = { kind: k, name, email: email || null, taxId: taxId || null };
      if (taxKey && existing.taxIds.has(taxKey)) items.push({ row, action: 'skip', reason: 'tax_id_exists', values });
      else if (!taxKey && existing.nameEmail.has(neKey)) items.push({ row, action: 'skip', reason: 'contact_exists', values });
      else items.push({ row, action: 'create', values });
    }
  }
  const skipped = items.filter((i) => i.action === 'skip').length;
  return { total: rows.length, valid: items.length - skipped, skipped, errors, items };
}

const MappingBody = z.object({
  mapping: z.record(z.string().max(40), z.number().int().min(0).max(99).nullable()),
  confirm: z.literal(true).optional(),
  // Yalnız banka ekstresinde (K202, K203): biçim seçimi ve olası mükerrer kararları.
  options: BankOptions.optional(),
  duplicates: DuplicateDecisions.optional(),
}).strict();
const ApplyBody = MappingBody.extend({ confirm: z.literal(true) }).strict();
const UndoBody = z.object({}).strict();
const uuid = z.uuid();

/** Kullanıcının verdiği dosya adı yalnız görüntü içindir: yol, denetim ve yön karakterleri atılır. */
function displayName(raw: string): string {
  let name = raw.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, '');
  name = (name.split(/[\\/]/).pop() ?? '').trim();
  name = [...name].slice(0, 200).join('');
  return name || 'import.csv';
}

interface ImportOptions {
  db: Db;
  auth: Auth;
  inTenant: InTenant;
  limiter: RateLimiter;
  scanner: MalwareScanner;
  quarantine: QuarantineStore;
  meta: (request: FastifyRequest) => { ipAddress: string; userAgent: string | null };
  limits?: Partial<ImportLimits>;
}

type BatchRow = {
  id: string; tenant_id: string; kind: ImportKind; status: string; content_sha256: string; file_name: string; encoding: string;
  delimiter: string; row_count: number; headers: string[]; staged_rows: [number, string[]][] | null; mapping: Record<string, number | null> | null;
  summary: Record<string, unknown>; created_at: string | Date; expires_at: string | Date; applied_at: string | Date | null; undone_at: string | Date | null;
  account_id: string | null;
};

const iso = (v: string | Date | null) => (v === null ? null : new Date(v).toISOString());

export function registerImport(app: FastifyInstance, options: ImportOptions) {
  const { db, inTenant, limiter, meta } = options;
  const limits: ImportLimits = { ...defaultImportLimits, ...options.limits };
  const base = '/v1/organizations/:id/imports';

  // Süresi dolan önizleme verisi saatlik ve her yüklemenin başında boşaltılır (K137). Ana havuz bir işlemin İÇİNDEN
  // hiç çağrılmaz (iç içe havuz kilitlenmesi, inceleme bulgusu): bu çağrı yalnız işlem dışında, tek başına çalışır.
  // İstek içinde süresi dolan parti, aynı işlemin bağlantısıyla (expireIfDue) boşaltılır.
  // Kapanışta süren boşaltmalar beklenir; kapanış başladıktan sonra yenisi başlamaz (havuz kapanırken sorgu kalmaz).
  const running = new Set<Promise<void>>();
  let closing = false;
  const purge = async () => {
    if (closing) return;
    const work = (async () => {
      try {
        await db.execute(sql`select app.import_purge_expired()`);
      } catch (error) {
        app.log.warn({ err: error }, 'import purge failed');
      }
    })();
    running.add(work);
    try { await work; } finally { running.delete(work); }
  };
  const timer = setInterval(() => { void purge(); }, 3600_000);
  timer.unref();
  // preClose, havuzları kapatan onClose kancasından önce çalışır: zamanlayıcı durur ve süren iş biter.
  app.addHook('preClose', async () => {
    closing = true;
    clearInterval(timer);
    await Promise.all(running);
  });

  const idParam = (request: FastifyRequest, name: string) => {
    const value = (request.params as Record<string, string | undefined>)[name];
    if (!uuid.safeParse(value).success) throw notFound();
    return value!;
  };

  const view = (b: BatchRow) => ({
    id: b.id, kind: b.kind, accountId: b.account_id, status: due(b) ? 'expired' : b.status, fileName: b.file_name, encoding: b.encoding, delimiter: b.delimiter,
    rowCount: b.row_count, headers: b.headers, summary: b.summary, mapping: b.mapping,
    sample: due(b) ? [] : (b.staged_rows ?? []).slice(0, 5).map(([, cells]) => cells),
    suggestedMapping: suggestMapping(b.kind, b.headers),
    createdAt: iso(b.created_at)!, expiresAt: iso(b.expires_at)!, appliedAt: iso(b.applied_at), undoneAt: iso(b.undone_at),
  });

  const due = (b: BatchRow) => b.status === 'staged' && new Date(b.expires_at).getTime() <= Date.now();

  /** Süresi dolmuş hazırlık partisini aynı işlemde boşaltır; true dönerse çağıran 410 yanıtını işlemi geri almadan verir. */
  async function expireIfDue(tx: Tx, b: BatchRow): Promise<boolean> {
    if (b.status === 'expired') return true;
    if (!due(b)) return false;
    await tx.execute(sql`update app.import_batch set status = 'expired', staged_rows = null, headers = '[]'::jsonb
      where tenant_id = ${b.tenant_id}::uuid and id = ${b.id}::uuid and status = 'staged'`);
    return true;
  }
  const EXPIRED = Symbol('expired');
  const expiredReply = (reply: FastifyReply) => reply.status(410).send({ error: { code: 'import_expired', message: 'the import preview expired; upload the file again' } });

  async function load(tx: Tx, tenantId: string, id: string, lock = false): Promise<BatchRow> {
    const r = await tx.execute<BatchRow>(sql`select * from app.import_batch where tenant_id = ${tenantId}::uuid and id = ${id}::uuid ${lock ? sql`for update` : sql``}`);
    const row = r.rows[0];
    if (!row) throw notFound();
    return row;
  }

  function staging(b: BatchRow): [number, string[]][] {
    if (b.status === 'expired' || (b.status === 'staged' && new Date(b.expires_at).getTime() <= Date.now())) {
      throw new HttpError(410, 'import_expired', 'the import preview expired; upload the file again');
    }
    if (b.status !== 'staged' || !b.staged_rows) throw new HttpError(409, 'import_not_staged', 'this import was already applied or undone');
    return b.staged_rows;
  }

  function checkMapping(kind: ImportKind, headers: readonly string[], mapping: Record<string, number | null>) {
    const fields = importFields[kind];
    for (const [field, col] of Object.entries(mapping)) {
      if (![...fields.required, ...fields.optional].includes(field)) throw new HttpError(400, 'invalid_request', `mapping: unknown field ${field}`);
      if (col !== null && col >= headers.length) throw new HttpError(400, 'invalid_request', `mapping: column ${col} does not exist`);
    }
    const missing = fields.required.filter((f) => mapping[f] === undefined || mapping[f] === null);
    if (missing.length) throw new HttpError(400, 'mapping_incomplete', `map these columns: ${missing.join(', ')}`);
  }

  async function existing(tx: Tx, tenantId: string, kind: ImportKind): Promise<Existing> {
    const out: Existing = { codes: new Set(), taxIds: new Set(), nameEmail: new Set() };
    if (kind === 'accounts') {
      const rows = await tx.select({ code: account.code }).from(account).where(eq(account.tenantId, tenantId));
      for (const r of rows) out.codes.add(r.code.toLowerCase());
    } else {
      const rows = await tx.select({ name: contact.name, email: contact.email, taxId: contact.taxId }).from(contact)
        .where(and(eq(contact.tenantId, tenantId), eq(contact.status, 'active')));
      for (const r of rows) {
        if (r.taxId) out.taxIds.add(r.taxId.trim().toLowerCase());
        out.nameEmail.add(`${r.name.trim().toLowerCase()}\u0000${(r.email ?? '').trim().toLowerCase()}`);
      }
    }
    return out;
  }

  /** Ekstre hedefi: bu organizasyonun etkin kasa/banka veya kredi kartı hesabı (K201). */
  async function assertBankAccount(tx: Tx, tenantId: string, accountId: string, fail: () => HttpError) {
    const [a] = await tx.select({ subtype: account.subtype, status: account.status }).from(account)
      .where(and(eq(account.tenantId, tenantId), eq(account.id, accountId)));
    if (!a || a.status !== 'active' || !['cash_bank', 'credit_card'].includes(a.subtype)) throw fail();
  }
  /** Biçim ve mükerrer kararı yalnız banka ekstresinde anlamlıdır. */
  const bankOnly = (body: { options?: unknown; duplicates?: unknown }) => {
    if (body.options !== undefined || body.duplicates !== undefined) throw new HttpError(400, 'invalid_request', 'options and duplicates are only for bank statements');
  };

  const duplicateImport = () => new HttpError(409, 'duplicate_import', 'this file was already imported into this organization');

  // Oturum, üyelik, rol ve içerik türü gövde okunmadan önce denetlenir; büyük gövde belleğe alınmaz.
  const beforeBody = async (request: FastifyRequest) => {
    const session = await options.auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) throw new HttpError(401, 'unauthenticated', 'sign in required');
    const tenantId = idParam(request, 'id');
    await withContext(db, { userId: session.user.id, tenantId }, async (tx) => {
      const r = await tx.execute<{ role: Role | null }>(sql`select app.member_role(${tenantId}::uuid) as role`);
      const role = r.rows[0]?.role;
      if (!role) throw notFound();
      if (!can(role, 'import.manage')) throw new HttpError(403, 'forbidden', 'not allowed for your role');
    });
    const type = String(request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    if (type !== 'application/octet-stream') throw new HttpError(415, 'unsupported_media_type', 'send the file as application/octet-stream');
    if (Number(request.headers['content-length'] ?? 0) > limits.maxBytes) throw new HttpError(413, 'file_too_large', 'the file is too large');
  };

  app.post(base, { onRequest: beforeBody }, async (request, reply) => {
    const kind = (request.query as Record<string, unknown>).kind;
    if (typeof kind !== 'string' || !(importKinds as readonly string[]).includes(kind)) throw new HttpError(400, 'invalid_kind', 'kind must be accounts, contacts or bank_statement');
    const accountParam = (request.query as Record<string, unknown>).accountId;
    const invalidAccount = () => new HttpError(400, 'invalid_bank_account', 'choose an active cash, bank or credit card account');
    if (kind === 'bank_statement' && (typeof accountParam !== 'string' || !uuid.safeParse(accountParam).success)) throw invalidAccount();
    if (kind !== 'bank_statement' && accountParam !== undefined) throw new HttpError(400, 'invalid_request', 'accountId is only for bank statements');
    const bankAccountId = kind === 'bank_statement' ? accountParam as string : null;
    const body = request.body;
    if (body === undefined || body === null || (Buffer.isBuffer(body) && body.length === 0)) throw new HttpError(400, 'csv_empty', 'the file is empty');
    if (!Buffer.isBuffer(body)) throw new HttpError(415, 'unsupported_media_type', 'send the file as application/octet-stream');
    if (body.length > limits.maxBytes) throw new HttpError(413, 'file_too_large', 'the file is too large');
    const who = await inTenant(request, 'import.manage', async (tx, ctx) => {
      // Plan hakkı (K211): banka ekstresi aktarımı banka mutabakatının parçasıdır; hesap planı/kişi aktarımı her planda açık.
      if (bankAccountId) await ctx.plan.requireFeature('bankReconciliation');
      if (bankAccountId) await assertBankAccount(tx, ctx.tenantId, bankAccountId, invalidAccount);
      return ctx;
    });
    await purge();
    const ok = await limiter.take('import:user:h', who.userId, 3600, limits.uploadsPerUserHour)
      && await limiter.take('import:org:d', who.tenantId, 86400, limits.uploadsPerOrgDay);
    if (!ok) throw new HttpError(429, 'rate_limited', 'too many imports; try again later');
    let parsed;
    try {
      parsed = parseCsv(body, limits.maxRows);
    } catch (error) {
      // Metin değilse taramaya gerek yok (hiçbir şey saklanmaz); metinse önce tarama (K138), sonra ayrıştırma hatası.
      if (error instanceof CsvError && error.code === 'not_text') throw new HttpError(error.status, error.code, error.message);
      await scan(request);
      if (error instanceof CsvError) throw new HttpError(error.status, error.code, error.message);
      throw error;
    }
    await scan(request);
    const digest = createHash('sha256').update(body).digest('hex');
    let raw = '';
    try {
      raw = decodeURIComponent(String(request.headers['x-file-name'] ?? ''));
    } catch {
      raw = '';
    }
    const created = await inTenant(request, 'import.manage', async (tx, ctx) => {
      const dup = await tx.execute(sql`select 1 from app.import_batch where tenant_id = ${ctx.tenantId}::uuid and kind = ${kind}
        and content_sha256 = ${digest} and status = 'applied'`);
      if (dup.rows.length) throw duplicateImport();
      if (bankAccountId) await assertBankAccount(tx, ctx.tenantId, bankAccountId, invalidAccount);
      const r = await tx.execute<BatchRow>(sql`insert into app.import_batch
        (tenant_id, kind, content_sha256, file_name, encoding, delimiter, row_count, headers, staged_rows, created_by, expires_at, account_id)
        values (${ctx.tenantId}::uuid, ${kind}, ${digest}, ${displayName(raw)}, ${parsed.encoding}, ${parsed.delimiter}, ${parsed.rows.length},
          ${JSON.stringify(parsed.headers)}::jsonb, ${JSON.stringify(parsed.rows)}::jsonb, ${ctx.userId},
          clock_timestamp() + make_interval(secs => ${limits.ttlSeconds}), ${bankAccountId}::uuid)
        returning *`);
      const b = r.rows[0]!;
      await audit(tx, {
        tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'import.started', targetType: 'import', targetId: b.id,
        metadata: { kind, sha256: digest, size: body.length, rows: parsed.rows.length, encoding: parsed.encoding, ...(bankAccountId ? { accountId: bankAccountId } : {}) }, ...meta(request),
      });
      return view(b);
    });
    return reply.status(201).send(created);
  });

  /** Ortak tarama yolu (K74): zararlı → karantina + denetim kaydı + 422; tarayıcı yoksa 503. */
  async function scan(request: FastifyRequest) {
    await scanUpload(request, options.scanner, async (data, signature) => {
      await inTenant(request, 'import.manage', async (tx, ctx) => {
        const { key, sha256 } = await options.quarantine.put(ctx.tenantId, data);
        await audit(tx, {
          tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'attachment.quarantined', targetType: 'import', targetId: ctx.tenantId,
          metadata: { sha256, size: data.length, signature, quarantineKey: key }, ...meta(request),
        });
      });
    }, 'import', () => true);
  }

  app.get(base, async (request) =>
    inTenant(request, 'import.manage', async (tx, ctx) => {
      const r = await tx.execute<BatchRow>(sql`select * from app.import_batch where tenant_id = ${ctx.tenantId}::uuid order by created_at desc limit 50`);
      return r.rows.map((b) => {
        const v = view(b);
        return { id: v.id, kind: v.kind, accountId: v.accountId, status: v.status, fileName: v.fileName, rowCount: v.rowCount, summary: v.summary,
          createdAt: v.createdAt, expiresAt: v.expiresAt, appliedAt: v.appliedAt, undoneAt: v.undoneAt };
      });
    }));

  app.get(`${base}/:batchId`, async (request) =>
    inTenant(request, 'import.manage', async (tx, ctx) => {
      const b = await load(tx, ctx.tenantId, idParam(request, 'batchId'));
      await expireIfDue(tx, b);
      return view(b);
    }));

  app.post(`${base}/:batchId/preview`, async (request, reply) => {
    const out = await inTenant(request, 'import.manage', async (tx, ctx) => {
      const b = await load(tx, ctx.tenantId, idParam(request, 'batchId'));
      const body = parse(MappingBody, request.body);
      if (await expireIfDue(tx, b)) return EXPIRED;
      const rows = staging(b);
      checkMapping(b.kind, b.headers, body.mapping);
      if (b.kind === 'bank_statement') {
        checkBankMapping(body.mapping);
        if (body.duplicates) throw new HttpError(400, 'invalid_request', 'duplicate decisions are given when applying');
        const v = validateBank(b.headers, rows, body.mapping, body.options ?? {}, await bankContext(tx, ctx.tenantId, b.account_id!));
        return { total: v.total, valid: v.valid, skipped: v.skipped, errors: v.errors, items: v.items.slice(0, 500), bank: v.bank };
      }
      bankOnly(body);
      const result = validate(b.kind, b.headers, rows, body.mapping, await existing(tx, ctx.tenantId, b.kind));
      return { ...result, items: result.items.slice(0, 500) };
    });
    return out === EXPIRED ? expiredReply(reply) : out;
  });

  app.post(`${base}/:batchId/apply`, async (request, reply) => {
    const out = await inTenant(request, 'import.manage', async (tx, ctx) => {
      const batchId = idParam(request, 'batchId');
      const b = await load(tx, ctx.tenantId, batchId, true);
      const body = parse(ApplyBody, request.body);
      if (await expireIfDue(tx, b)) return EXPIRED;
      const rows = staging(b);
      checkMapping(b.kind, b.headers, body.mapping);
      const dup = await tx.execute(sql`select 1 from app.import_batch where tenant_id = ${ctx.tenantId}::uuid and kind = ${b.kind}
        and content_sha256 = ${b.content_sha256} and status = 'applied'`);
      if (dup.rows.length) throw duplicateImport();
      if (b.kind === 'bank_statement') {
        // Banka ekstresi (K201–K204): yeniden doğrulama işlem içinde; hatalı satır → hiçbir şey yazılmaz; olası mükerrer
        // için kullanıcı kararı zorunlu; satırlar defter kaydı değil, ekstre tablosuna gider.
        checkBankMapping(body.mapping);
        const bank = await bankContext(tx, ctx.tenantId, b.account_id!);
        const v = validateBank(b.headers, rows, body.mapping, body.options ?? {}, bank);
        if (v.errors.length) throw new HttpError(422, 'import_has_errors', `${v.errors.length} rows have errors; fix the file and upload it again`);
        assertNoNewSkips(v, bank, b.created_at);
        const decided = decideDuplicates(v, body.duplicates ?? {});
        await insertBankLines(tx, ctx, batchId, bank, decided.creates);
        const summary = {
          created: decided.creates.length, skipped: v.skipped + decided.skipped, duplicatesImported: decided.imported, duplicatesSkipped: decided.skipped,
          dateFormat: v.bank.dateFormat.selected, numberFormat: v.bank.numberFormat.selected, invertSign: v.bank.invertSign,
        };
        await tx.execute(sql`update app.import_batch set status = 'applied', staged_rows = null, headers = '[]'::jsonb,
          mapping = ${JSON.stringify(body.mapping)}::jsonb, summary = ${JSON.stringify(summary)}::jsonb,
          applied_by = ${ctx.userId}, applied_at = clock_timestamp() where tenant_id = ${ctx.tenantId}::uuid and id = ${batchId}::uuid`);
        await audit(tx, {
          tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'import.applied', targetType: 'import', targetId: batchId,
          metadata: { kind: b.kind, accountId: b.account_id, ...summary }, ...meta(request),
        });
        return { id: batchId, status: 'applied' as const, created: summary.created, skipped: summary.skipped };
      }
      bankOnly(body);
      const result = validate(b.kind, b.headers, rows, body.mapping, await existing(tx, ctx.tenantId, b.kind));
      if (result.errors.length) {
        throw new HttpError(422, 'import_has_errors', `${result.errors.length} rows have errors; fix the file and upload it again`);
      }
      const creates = result.items.filter((i) => i.action === 'create');
      if (b.kind === 'accounts' && creates.length) {
        await tx.insert(account).values(creates.map((i) => {
          const v = i.values as AccountValues;
          return { tenantId: ctx.tenantId, code: v.code, name: v.name, type: v.type, subtype: v.subtype, isContra: v.isContra, importBatchId: batchId };
        }));
      } else if (b.kind === 'contacts' && creates.length) {
        await tx.insert(contact).values(creates.map((i) => {
          const v = i.values as ContactValues;
          return { tenantId: ctx.tenantId, kind: v.kind, name: v.name, email: v.email, taxId: v.taxId, importBatchId: batchId };
        }));
      }
      const summary = { created: creates.length, skipped: result.skipped };
      await tx.execute(sql`update app.import_batch set status = 'applied', staged_rows = null, headers = '[]'::jsonb,
        mapping = ${JSON.stringify(body.mapping)}::jsonb, summary = ${JSON.stringify(summary)}::jsonb,
        applied_by = ${ctx.userId}, applied_at = clock_timestamp() where tenant_id = ${ctx.tenantId}::uuid and id = ${batchId}::uuid`);
      await audit(tx, {
        tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'import.applied', targetType: 'import', targetId: batchId,
        metadata: { kind: b.kind, ...summary }, ...meta(request),
      });
      return { id: batchId, status: 'applied' as const, ...summary };
    });
    return out === EXPIRED ? expiredReply(reply) : out;
  });

  // Geri alma (K136): kullanılmamış hesap silinir; geçmişi veya bağı olan hesap arşivlenir (A12); kişiler arşivlenir.
  app.post(`${base}/:batchId/undo`, async (request) =>
    inTenant(request, 'import.manage', async (tx, ctx) => {
      const batchId = idParam(request, 'batchId');
      const b = await load(tx, ctx.tenantId, batchId, true);
      parse(UndoBody, request.body ?? {});
      if (b.status !== 'applied') throw new HttpError(409, 'import_not_applied', 'only an applied import can be undone');
      let removed = 0;
      let archived = 0;
      if (b.kind === 'bank_statement') {
        // Ekstre satırları silinmez, `undone` olur (A46). Eşleşmiş satır veya mutabık döneme düşen satır varsa geri alınmaz.
        const blocked = await tx.execute<{ matched: boolean; locked: boolean }>(sql`select
            exists (select 1 from bank_statement_line s join bank_match_item i on i.statement_line_id = s.id and i.active
                     where s.tenant_id = ${ctx.tenantId}::uuid and s.import_batch_id = ${batchId}::uuid and s.status = 'active') as matched,
            exists (select 1 from bank_statement_line s where s.tenant_id = ${ctx.tenantId}::uuid and s.import_batch_id = ${batchId}::uuid
                     and s.status = 'active' and s.txn_date <= app.bank_reconciled_through(s.tenant_id, s.account_id)) as locked`);
        if (blocked.rows[0]?.locked) throw new HttpError(409, 'bank_period_reconciled', 'some lines fall into a locked reconciliation; unlock it first');
        if (blocked.rows[0]?.matched) throw new HttpError(409, 'bank_lines_matched', 'some lines are matched; remove those matches first');
        const done = await tx.execute(sql`update bank_statement_line set status = 'undone'
          where tenant_id = ${ctx.tenantId}::uuid and import_batch_id = ${batchId}::uuid and status = 'active' returning id`);
        archived = done.rows.length;
      } else if (b.kind === 'accounts') {
        const rows = await tx.select({ id: account.id }).from(account)
          .where(and(eq(account.tenantId, ctx.tenantId), eq(account.importBatchId, batchId)));
        for (const { id } of rows) {
          try {
            await tx.transaction(async (sp) => {
              await sp.delete(account).where(and(eq(account.tenantId, ctx.tenantId), eq(account.id, id)));
            });
            removed++;
          } catch {
            await tx.update(account).set({ status: 'archived' }).where(and(eq(account.tenantId, ctx.tenantId), eq(account.id, id)));
            archived++;
          }
        }
      } else {
        const rows = await tx.update(contact).set({ status: 'archived' })
          .where(and(eq(contact.tenantId, ctx.tenantId), eq(contact.importBatchId, batchId))).returning({ id: contact.id });
        archived = rows.length;
      }
      const summary = { ...b.summary, removed, archived };
      await tx.execute(sql`update app.import_batch set status = 'undone', summary = ${JSON.stringify(summary)}::jsonb,
        undone_by = ${ctx.userId}, undone_at = clock_timestamp() where tenant_id = ${ctx.tenantId}::uuid and id = ${batchId}::uuid`);
      await audit(tx, {
        tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'import.undone', targetType: 'import', targetId: batchId,
        metadata: { kind: b.kind, removed, archived }, ...meta(request),
      });
      return { id: batchId, status: 'undone' as const, removed, archived };
    }));
}
