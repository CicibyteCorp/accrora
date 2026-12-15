// Veri dışa aktarma (DECISIONS K121–K123, biçim: docs/export-format.md).
// Şirket başına tek ZIP: tablo başına CSV, tam JSON (data.json), temiz taranmış ekler, görünür şirket logosu (K152), manifest.json.
// Yetki: yalnız sahip; muhasebeci yalnız sahibin açtığı izinle (app.export_grant, varsayılan kapalı).
// Akış: POST isteği (köken + JSON, hız sınırı, boyut tahmini, denetim kaydı) → oturuma ve kullanıcıya bağlı, tek
// kullanımlık, kısa ömürlü bilet → GET indirme (yeniden yetki, denetim kaydı) → tek REPEATABLE READ READ ONLY
// işleminde imleçlerle okunup ZIP olarak akıtılır. Geçici dosya yok; arşiv bellekte tutulmaz.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PassThrough } from 'node:stream';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Role } from '@accrora/api-client/contract';
import { audit } from './audit.ts';
import { amount, csvRow, text, type Cell } from './csv.ts';
import type { Db, Tx } from './db/client.ts';
import { detectFileType } from './files.ts';
import { HttpError, notFound, parse } from './http.ts';
import { ScannerUnavailableError, type MalwareScanner } from './malware.ts';
import type { RateLimiter } from './rate-limit.ts';
import type { InTenant } from './routes/ledger.ts';
import type { AttachmentStore } from './storage.ts';
import { safeEntryName, ZipWriter } from './zip.ts';

export const EXPORT_FORMAT = 'accrora-export';
export const EXPORT_FORMAT_VERSION = 1;

export interface ExportLimits {
  requestsPerUserHour: number;
  requestsPerUserDay: number;
  requestsPerOrgDay: number;
  /** Tahmini arşiv boyutu bunu aşarsa istek 413; akış sırasında 1,25 katı aşılırsa akış kesilir. */
  maxBytes: number;
  ticketTtlSeconds: number;
  /** Aynı anda akan dışa aktarma sayısı (sunucu geneli); organizasyon başına en çok bir. */
  maxConcurrent: number;
  /** İstemci bu kadar saniye hiç okumazsa akış kesilir, işlem geri alınır, yuva bırakılır. */
  idleTimeoutSeconds: number;
  /** Tek indirmenin en uzun süresi. */
  maxDurationSeconds: number;
}

export const defaultExportLimits: Readonly<ExportLimits> = Object.freeze({
  requestsPerUserHour: 5,
  requestsPerUserDay: 20,
  requestsPerOrgDay: 30,
  maxBytes: 2 * 1024 * 1024 * 1024,
  ticketTtlSeconds: 60,
  maxConcurrent: 2,
  idleTimeoutSeconds: 60,
  maxDurationSeconds: 1800,
});

export interface ExportedTable {
  table: string;
  file: string;
  /** Kiracı süzgeci sütunu (organization için id). */
  key: 'tenant_id' | 'id';
  omitColumns?: readonly string[];
  /** Yalnız bu rollerin dışa aktarımında doldurulur (diğerlerinde 0 kayıt, manifest.omitted). */
  roles?: readonly Role[];
}

/** Dışa aktarılan kiracı tabloları, arşivdeki sırasıyla (biçim sözleşmesi; yeni tablo yalnız sona eklenir). */
export const EXPORTED_TABLES: readonly ExportedTable[] = [
  { table: 'public.organization', file: 'organization', key: 'id' },
  { table: 'public.membership', file: 'membership', key: 'tenant_id' },
  { table: 'app.export_grant', file: 'export_grant', key: 'tenant_id' },
  { table: 'public.ledger_settings', file: 'ledger_settings', key: 'tenant_id' },
  { table: 'public.account', file: 'account', key: 'tenant_id' },
  { table: 'public.contact', file: 'contact', key: 'tenant_id' },
  { table: 'public.journal_entry', file: 'journal_entry', key: 'tenant_id' },
  { table: 'public.journal_line', file: 'journal_line', key: 'tenant_id' },
  { table: 'public.ledger_document', file: 'ledger_document', key: 'tenant_id' },
  { table: 'public.invoice_profile', file: 'invoice_profile', key: 'tenant_id' },
  { table: 'public.invoice', file: 'invoice', key: 'tenant_id' },
  { table: 'public.invoice_line', file: 'invoice_line', key: 'tenant_id' },
  { table: 'public.payment', file: 'payment', key: 'tenant_id' },
  { table: 'public.document_void', file: 'document_void', key: 'tenant_id' },
  { table: 'public.attachment', file: 'attachment', key: 'tenant_id' },
  // K122: denetim kaydı IP ve tarayıcı adı olmadan; rol matrisindeki gibi (audit.read) yalnız sahibin dışa aktarımında.
  { table: 'public.audit_log', file: 'audit_log', key: 'tenant_id', omitColumns: ['ip_address', 'user_agent'], roles: ['owner'] },
  // G3 (K178): vergi oranları ve sürümleri (fatura satırı ve belge sürüm kimliğiyle bağlanır).
  { table: 'public.tax_rate', file: 'tax_rate', key: 'tenant_id' },
  { table: 'public.tax_rate_version', file: 'tax_rate_version', key: 'tenant_id' },
  // Ülke paketi (K192): benimsenen öğelerin kaydı (paket, sürüm, öğe, hedef hesap/oran, kaynak adresi).
  { table: 'public.country_pack_adoption', file: 'country_pack_adoption', key: 'tenant_id' },
  // M5 (K207): banka ekstresi satırları, eşleşmeler ve mutabakat kilitleri; RLS ve rol matrisi gibi (bank.manage) yalnız
  // sahibin dışa aktarımında (muhasebecininkinde 0 kayıt, manifest.omitted).
  { table: 'public.bank_statement_line', file: 'bank_statement_line', key: 'tenant_id', roles: ['owner'] },
  { table: 'public.bank_match', file: 'bank_match', key: 'tenant_id', roles: ['owner'] },
  { table: 'public.bank_match_item', file: 'bank_match_item', key: 'tenant_id', roles: ['owner'] },
  { table: 'public.bank_reconciliation', file: 'bank_reconciliation', key: 'tenant_id', roles: ['owner'] },
  // S1 (K211): şirket profili, kullanıcının takvim öğeleri ve öğe durumları (takvimin kendisi kurallardan hesaplanır).
  { table: 'public.company_profile', file: 'company_profile', key: 'tenant_id' },
  { table: 'public.compliance_custom_item', file: 'compliance_custom_item', key: 'tenant_id' },
  { table: 'public.compliance_status', file: 'compliance_status', key: 'tenant_id' },
];

/** Kiracıya bağlı ama dışa aktarılmayan tablolar ve gerekçesi (K122). Katalog testi listeyi zorlar. */
export const EXCLUDED_TENANT_TABLES: Readonly<Record<string, string>> = Object.freeze({
  'public.invitation': 'invitation token hashes and invitee email addresses; not accounting data',
  'public.mail_delivery': 'mail sending log for rate limits (recipient hashes); platform operations data',
  'app.support_ticket': 'support conversation with the platform team; personal, not organization accounting data',
  'public.organization_logo': 'company logo record (K150): branding image metadata, not accounting data; the active logo file itself is exported as logo/<name>.<ext> with manifest.logo (K152), hidden logos stay stored and are not exported',
  'app.import_batch': 'import bookkeeping (file hash, counts, short-lived preview rows); the imported records themselves are exported with import_batch_id',
});

const NUMERIC = new Set(['numeric', 'integer', 'bigint', 'smallint']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const IDENT = /^[a-z_][a-z0-9_]*$/;
const HOUR = 3600;
const DAY = 86400;
const BATCH = 500;
/** Tahmin: kayıt başına CSV + JSON payı (bayt). */
const BYTES_PER_RECORD = 1024;

interface Column { name: string; type: string }

async function columnsOf(tx: Tx, t: ExportedTable): Promise<{ columns: Column[]; order: string[] }> {
  const r = await tx.execute<{ name: string; type: string; pk: number | null }>(sql`
    select a.attname as name, format_type(a.atttypid, a.atttypmod) as type,
           array_position(i.indkey::int2[], a.attnum) as pk
    from pg_attribute a
    left join pg_index i on i.indrelid = a.attrelid and i.indisprimary
    where a.attrelid = ${t.table}::regclass and a.attnum > 0 and not a.attisdropped
    order by a.attnum`);
  for (const c of r.rows) if (!IDENT.test(c.name)) throw new Error(`unexpected column name in ${t.table}`);
  const omit = new Set(t.omitColumns ?? []);
  const order = r.rows.filter((c) => c.pk !== null).sort((a, b) => a.pk! - b.pk!).map((c) => c.name);
  return { columns: r.rows.filter((c) => !omit.has(c.name)).map((c) => ({ name: c.name, type: c.type })), order };
}

function qualified(table: string): string {
  const [schema, rel] = table.split('.');
  if (!schema || !rel || !IDENT.test(schema) || !IDENT.test(rel)) throw new Error('bad table name');
  return `${schema}."${rel}"`;
}

function tenantFilter(t: ExportedTable, tenantId: string): string {
  if (!UUID.test(tenantId)) throw new Error('bad tenant id');
  return `"${t.key}" = '${tenantId}'::uuid`;
}

/** İmleçle satırları parça parça okur; değerler metin (to_json #>> '{}') veya null. Kayıpsız: sayıya çevrilmez. */
async function eachRow(tx: Tx, t: ExportedTable, tenantId: string, cols: Column[], order: string[], fn: (row: (string | null)[]) => Promise<void>): Promise<number> {
  const select = cols.map((c, i) => `to_json("${c.name}") #>> '{}' as c${i}`).join(', ');
  const orderBy = (order.length ? order : [cols[0]!.name]).map((c) => `"${c}"`).join(', ');
  // Kiracı kimliği doğrulanmış UUID; tablo ve sütun adları sabit listeden ve katalogdan gelir. RLS ayrıca süzer.
  await tx.execute(sql.raw(`declare accrora_export_cur no scroll cursor for select ${select} from ${qualified(t.table)} where ${tenantFilter(t, tenantId)} order by ${orderBy}`));
  let n = 0;
  try {
    for (;;) {
      const r = await tx.execute<Record<string, string | null>>(sql.raw(`fetch ${BATCH} from accrora_export_cur`));
      if (r.rows.length === 0) break;
      for (const row of r.rows) {
        n++;
        await fn(cols.map((_, i) => row[`c${i}`] ?? null));
      }
    }
  } finally {
    await tx.execute(sql.raw('close accrora_export_cur'));
  }
  return n;
}

const cellOf = (col: Column, value: string | null): Cell =>
  value !== null && NUMERIC.has(col.type.replace(/\(.*$/, '')) ? amount(value) : text(value);

type SkipReason = 'quarantined' | 'unscanned' | 'missing' | 'integrity';
interface Skip { id: string; documentId: string | null; invoiceId: string | null; displayName: string; reason: SkipReason }

/** Manifest'teki logo girdisi: dahil edildiyse `path`, atlandıysa `skipped` (ekler gibi). */
type LogoEntry = { id: string; contentType: string; bytes: number; sha256: string } & ({ path: string } | { skipped: SkipReason });
const LOGO_EXTENSIONS: Readonly<Record<string, string>> = Object.freeze({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' });

export interface ExportContext { userId: string; tenantId: string; role: Role }

interface Estimate { records: number; attachments: number; attachmentBytes: number; bytes: number }

const includedFor = (t: ExportedTable, role: Role) => !t.roles || t.roles.includes(role);

async function estimate(tx: Tx, tenantId: string, role: Role): Promise<Estimate> {
  let records = 0;
  for (const t of EXPORTED_TABLES) {
    if (!includedFor(t, role)) continue;
    const r = await tx.execute<{ n: number }>(sql.raw(`select count(*)::int as n from ${qualified(t.table)} where ${tenantFilter(t, tenantId)}`));
    records += r.rows[0]!.n;
  }
  const a = await tx.execute<{ n: number; b: string }>(sql`select count(*)::int as n, coalesce(sum(size_bytes), 0)::text as b from public.attachment where tenant_id = ${tenantId}::uuid`);
  const attachmentBytes = Number(a.rows[0]!.b);
  return { records, attachments: a.rows[0]!.n, attachmentBytes, bytes: attachmentBytes + records * BYTES_PER_RECORD };
}

/** Sahip mi, izinli muhasebeci mi? İşlem kiracı bağlamındadır (RLS). */
async function mayExport(tx: Tx, ctx: ExportContext): Promise<boolean> {
  if (ctx.role === 'owner') return true;
  if (ctx.role !== 'accountant') return false;
  const r = await tx.execute<{ allowed: boolean }>(sql`
    select allowed from app.export_grant where tenant_id = ${ctx.tenantId}::uuid and user_id = ${ctx.userId}`);
  return r.rows[0]?.allowed === true;
}

/** Arşivi tek tutarlı anlık görüntüden akıtır. Çağıran işlem REPEATABLE READ READ ONLY ve kiracı bağlamındadır. */
export async function writeExport(tx: Tx, ctx: ExportContext, zip: ZipWriter, deps: { store: AttachmentStore; scanner: MalwareScanner; createdAt: Date; maxBytes: number }) {
  await tx.execute(sql`set local timezone = 'UTC'`);
  const iso = await tx.execute<{ isolation: string; ro: string }>(sql`select current_setting('transaction_isolation') as isolation, current_setting('transaction_read_only') as ro`);
  const isolation = iso.rows[0]?.isolation;
  if (isolation !== 'repeatable read' || iso.rows[0]?.ro !== 'on') throw new Error('export must run in a repeatable read, read-only transaction');
  if (!(await mayExport(tx, ctx))) throw new HttpError(403, 'forbidden', 'not allowed for your role');
  const org = (await tx.execute<{ id: string; display_name: string; base_currency: string }>(sql`
    select id, display_name, base_currency from public.organization where id = ${ctx.tenantId}::uuid`)).rows[0];
  if (!org) throw notFound();
  const guard = () => { if (zip.bytesWritten > deps.maxBytes * 1.25) throw new Error('export exceeded the size limit'); };

  const tables: Record<string, { file: string; records: number; columns: Column[] }> = {};
  const omitted: Record<string, string> = {};
  const meta = new Map<string, { columns: Column[]; order: string[] }>();
  for (const t of EXPORTED_TABLES) meta.set(t.table, await columnsOf(tx, t));

  // 1) Tablo başına CSV (UTF-8 BOM, CRLF, K43 formül kaçışı; sayı sütunları kaçışsız ve tam).
  for (const t of EXPORTED_TABLES) {
    const { columns, order } = meta.get(t.table)!;
    const included = includedFor(t, ctx.role);
    let records = 0;
    await zip.addStream(`csv/${t.file}.csv`, async (write) => {
      await write(`﻿${csvRow(columns.map((c) => text(c.name)))}\r\n`);
      if (!included) return;
      records = await eachRow(tx, t, ctx.tenantId, columns, order, async (row) => {
        await write(`${csvRow(row.map((v, i) => cellOf(columns[i]!, v)))}\r\n`);
        guard();
      });
    });
    if (!included) omitted[t.table] = 'role';
    tables[t.table] = { file: `csv/${t.file}.csv`, records, columns };
  }

  // 2) Tam JSON: her değer metin veya null (tür manifest'te); CSV kaçışı uygulanmaz, metin ham haliyle.
  await zip.addStream('data.json', async (write) => {
    await write(`{"format":${JSON.stringify(EXPORT_FORMAT)},"formatVersion":${EXPORT_FORMAT_VERSION},"organizationId":${JSON.stringify(ctx.tenantId)},"tables":{`);
    let firstTable = true;
    for (const t of EXPORTED_TABLES) {
      const { columns, order } = meta.get(t.table)!;
      await write(`${firstTable ? '' : ','}${JSON.stringify(t.table)}:[`);
      firstTable = false;
      if (includedFor(t, ctx.role)) {
        let first = true;
        await eachRow(tx, t, ctx.tenantId, columns, order, async (row) => {
          const obj: Record<string, string | null> = {};
          columns.forEach((c, i) => { obj[c.name] = row[i] ?? null; });
          await write(`${first ? '' : ','}${JSON.stringify(obj)}`);
          first = false;
          guard();
        });
      }
      await write(']');
    }
    await write('}}');
  });

  // 3) Ekler: her dosya depodan okunur, SHA-256 kayıtla karşılaştırılır ve yeniden taranır; yalnız temiz olan girer.
  const skipped: Skip[] = [];
  let includedCount = 0;
  let scannerDown = false;
  await tx.execute(sql`declare accrora_export_att no scroll cursor for
    select id::text, document_id::text, invoice_id::text, storage_key, display_name, sha256
    from public.attachment where tenant_id = ${ctx.tenantId}::uuid order by created_at, id`);
  try {
    for (;;) {
      const r = await tx.execute<{ id: string; document_id: string | null; invoice_id: string | null; storage_key: string; display_name: string; sha256: string }>(sql.raw('fetch 50 from accrora_export_att'));
      if (r.rows.length === 0) break;
      for (const a of r.rows) {
        const skip = (reason: SkipReason) => { skipped.push({ id: a.id, documentId: a.document_id, invoiceId: a.invoice_id, displayName: a.display_name, reason }); };
        if (scannerDown) { skip('unscanned'); continue; }
        let data: Buffer;
        try {
          data = await deps.store.get(a.storage_key);
        } catch {
          skip('missing');
          continue;
        }
        if (createHash('sha256').update(data).digest('hex') !== a.sha256) { skip('integrity'); continue; }
        let verdict;
        try {
          verdict = await deps.scanner.scan(data);
        } catch (error) {
          if (!(error instanceof ScannerUnavailableError)) throw error;
          scannerDown = true;
          skip('unscanned');
          continue;
        }
        if (!verdict.clean) { skip('quarantined'); continue; }
        await zip.addBuffer(`attachments/${a.id}-${safeEntryName(a.display_name)}`, data);
        includedCount++;
        guard();
      }
    }
  } finally {
    await tx.execute(sql.raw('close accrora_export_att'));
  }

  // 4) Şirket logosu (K150, K152): yalnız görünür logo; eklerle aynı kural (depodan oku, özet ve tür kaydıyla aynı mı,
  // clamd ile yeniden tara). Kaldırılmış/değiştirilmiş (yumuşak gizli) logolar arşive ve manifest'e girmez.
  let logo: LogoEntry | null = null;
  const lr = (await tx.execute<{ id: string; storage_key: string; content_type: string; size_bytes: number; sha256: string }>(sql`
    select id::text, storage_key, content_type, size_bytes, sha256 from public.organization_logo
    where tenant_id = ${ctx.tenantId}::uuid and removed_at is null`)).rows[0];
  if (lr) {
    const base = { id: lr.id, contentType: lr.content_type, bytes: lr.size_bytes, sha256: lr.sha256 };
    const ext = LOGO_EXTENSIONS[lr.content_type];
    let reason: SkipReason | null = null;
    let data: Buffer | null = null;
    if (scannerDown) reason = 'unscanned';
    else {
      try {
        data = await deps.store.get(lr.storage_key);
      } catch {
        reason = 'missing';
      }
      if (data && (!ext || createHash('sha256').update(data).digest('hex') !== lr.sha256 || detectFileType(data) !== lr.content_type)) reason = 'integrity';
      if (data && !reason) {
        try {
          if (!(await deps.scanner.scan(data)).clean) reason = 'quarantined';
        } catch (error) {
          if (!(error instanceof ScannerUnavailableError)) throw error;
          reason = 'unscanned';
        }
      }
    }
    if (reason || !data) logo = { ...base, skipped: reason ?? 'missing' };
    else {
      const path = `logo/${safeEntryName(org.display_name)}.${ext}`;
      await zip.addBuffer(path, data);
      guard();
      logo = { ...base, path };
    }
  }

  // 5) Yevmiye denetimi aynı anlık görüntüden: her kayıt ve toplam borç = alacak.
  const jr = (await tx.execute<{ entries: number; lines: number; d: string; c: string; unbalanced: number }>(sql`
    select count(distinct entry_id)::int as entries, count(*)::int as lines,
      coalesce(sum(amount_minor) filter (where amount_minor > 0), 0)::text as d,
      coalesce(-sum(amount_minor) filter (where amount_minor < 0), 0)::text as c,
      (select count(*)::int from (select 1 from public.journal_line where tenant_id = ${ctx.tenantId}::uuid
        group by entry_id having sum(amount_minor) <> 0) u) as unbalanced
    from public.journal_line where tenant_id = ${ctx.tenantId}::uuid`)).rows[0]!;

  const manifest = {
    format: EXPORT_FORMAT,
    formatVersion: EXPORT_FORMAT_VERSION,
    createdAt: deps.createdAt.toISOString(),
    organization: { id: org.id, name: org.display_name, baseCurrency: org.base_currency },
    exportedBy: { userId: ctx.userId, role: ctx.role },
    snapshot: { isolation, readOnly: true },
    tables,
    omitted,
    attachments: { included: includedCount, skipped },
    logo,
    checks: { journal: { entries: jr.entries, lines: jr.lines, debitMinor: jr.d, creditMinor: jr.c, balanced: jr.unbalanced === 0 && jr.d === jr.c } },
    files: zip.files.map((f) => ({ ...f })),
  };
  await zip.addBuffer('manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'));
  await zip.finish();
}

// ------------------------------------------------------------------ rotalar

export interface ExportRouteOptions {
  db: Db;
  /** Anlık görüntü işlemleri için ayrı küçük havuz (ana havuzu uzun indirme boyunca tutmaz). */
  exportDb: Db;
  inTenant: InTenant;
  limiter: RateLimiter;
  store: AttachmentStore;
  scanner: MalwareScanner;
  meta: (request: FastifyRequest) => { ipAddress: string; userAgent: string | null };
  limits?: Partial<ExportLimits>;
}

interface Ticket { id: string; userId: string; sessionId: string; tenantId: string; expiresAt: number }

const GrantBody = z.object({ allowed: z.boolean() }).strict();
const RequestBody = z.object({}).strict();
const TicketQuery = z.object({ ticket: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });

export function registerExport(app: FastifyInstance, options: ExportRouteOptions): void {
  const { inTenant, limiter, meta } = options;
  const limits = { ...defaultExportLimits, ...options.limits };
  // Biletler yalnız bellekte, özetleriyle (ham bilet hiçbir yere yazılmaz); süre dolunca ya da kullanılınca silinir.
  const tickets = new Map<string, Ticket>();
  const active = new Set<string>();
  const hash = (v: string) => createHash('sha256').update(v).digest('hex');
  const sweep = () => { const now = Date.now(); for (const [k, v] of tickets) if (v.expiresAt <= now) tickets.delete(k); };
  const timer = setInterval(sweep, 30_000);
  timer.unref();
  // Süren indirmeler (ayrık işlem sözü + kesme işlevi): kapanışta kesilir ve işlemleri bitene dek beklenir; dışa aktarma
  // havuzu ancak ondan sonra kapanır (havuz kapanırken sorgu kalmaz).
  const streams = new Map<Promise<unknown>, (why: string) => void>();
  app.addHook('preClose', async () => {
    clearInterval(timer);
    for (const stop of streams.values()) stop('server closing');
    await Promise.allSettled([...streams.keys()]);
  });
  app.addHook('onClose', async () => { clearInterval(timer); tickets.clear(); });

  const sessionOf = (request: FastifyRequest) => {
    const sessionId = request.accroraSessionId;
    if (!request.accroraUser || !sessionId) throw new HttpError(401, 'unauthenticated', 'sign in required');
    return sessionId;
  };

  app.get('/v1/organizations/:id/export', async (request) =>
    inTenant(request, 'organization.read', async (tx, ctx) => {
      if (!(await mayExport(tx, ctx))) throw new HttpError(403, 'forbidden', 'not allowed for your role');
      const e = await estimate(tx, ctx.tenantId, ctx.role);
      const base = { canExport: true, owner: ctx.role === 'owner', estimate: e, maxBytes: limits.maxBytes };
      if (ctx.role !== 'owner') return base;
      const r = await tx.execute<{ user_id: string; name: string; email: string; allowed: boolean | null }>(sql`
        select m.user_id, u.name, u.email, g.allowed
        from public.membership m join public.auth_user u on u.id = m.user_id
        left join app.export_grant g on g.tenant_id = m.tenant_id and g.user_id = m.user_id
        where m.tenant_id = ${ctx.tenantId}::uuid and m.role = 'accountant' order by lower(u.email)`);
      return { ...base, accountants: r.rows.map((x) => ({ userId: x.user_id, name: x.name, email: x.email, allowed: x.allowed === true })) };
    }));

  app.put('/v1/organizations/:id/export/permissions/:userId', async (request) =>
    inTenant(request, 'organization.read', async (tx, ctx) => {
      if (ctx.role !== 'owner') throw new HttpError(403, 'forbidden', 'only the owner can change export permissions');
      const target = (request.params as { userId: string }).userId;
      const body = parse(GrantBody, request.body);
      const m = await tx.execute<{ role: Role }>(sql`select role from public.membership where tenant_id = ${ctx.tenantId}::uuid and user_id = ${target}`);
      if (!m.rows[0]) throw notFound();
      if (m.rows[0].role !== 'accountant') throw new HttpError(422, 'export_grant_role', 'export permission can only be given to accountants');
      await tx.execute(sql`
        insert into app.export_grant (tenant_id, user_id, allowed, updated_by)
        values (${ctx.tenantId}::uuid, ${target}, ${body.allowed}, ${ctx.userId})
        on conflict (tenant_id, user_id) do update set allowed = excluded.allowed, updated_by = excluded.updated_by, updated_at = clock_timestamp()`);
      await audit(tx, {
        tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'export.permission_changed', targetType: 'user', targetId: target,
        metadata: { userId: target, allowed: body.allowed }, ...meta(request),
      });
      return { userId: target, allowed: body.allowed };
    }));

  app.post('/v1/organizations/:id/export', async (request, reply) => {
    const sessionId = sessionOf(request);
    // Yetki önce (kısa işlem); hız sınırı işlem DIŞINDA: sınırlayıcı ana havuzu kullanır, işlem içinden çağrılırsa
    // eşzamanlı isteklerde havuz kendini kilitler (inceleme bulgusu, support.ts ile aynı düzen).
    const who = await inTenant(request, 'organization.read', async (tx, ctx) => {
      if (!(await mayExport(tx, ctx))) throw new HttpError(403, 'forbidden', 'not allowed for your role');
      return ctx;
    });
    parse(RequestBody, request.body ?? {});
    const ok = await limiter.take('export:user:h', who.userId, HOUR, limits.requestsPerUserHour)
      && await limiter.take('export:user:d', who.userId, DAY, limits.requestsPerUserDay)
      && await limiter.take('export:org:d', who.tenantId, DAY, limits.requestsPerOrgDay);
    if (!ok) throw new HttpError(429, 'rate_limited', 'too many export requests; try again later');
    const result = await inTenant(request, 'organization.read', async (tx, ctx) => {
      if (!(await mayExport(tx, ctx))) throw new HttpError(403, 'forbidden', 'not allowed for your role');
      const e = await estimate(tx, ctx.tenantId, ctx.role);
      if (e.bytes > limits.maxBytes) throw new HttpError(413, 'export_too_large', 'the export is larger than the allowed size');
      const ticket = randomBytes(32).toString('base64url');
      const id = randomUUID();
      const expiresAt = Date.now() + limits.ticketTtlSeconds * 1000;
      await audit(tx, {
        tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'export.requested', targetType: 'organization', targetId: ctx.tenantId,
        metadata: { ticketId: id, role: ctx.role, records: e.records, attachments: e.attachments, estimatedBytes: e.bytes }, ...meta(request),
      });
      sweep();
      tickets.set(hash(ticket), { id, userId: ctx.userId, sessionId, tenantId: ctx.tenantId, expiresAt });
      return { downloadPath: `/v1/organizations/${ctx.tenantId}/export/download?ticket=${ticket}`, expiresAt: new Date(expiresAt).toISOString(), estimate: e };
    });
    reply.code(201);
    return result;
  });

  app.get('/v1/organizations/:id/export/download', async (request, reply) => {
    const sessionId = sessionOf(request);
    const q = TicketQuery.safeParse(request.query);
    const createdAt = new Date();
    let reserved: string | null = null;
    const release = () => { if (reserved) { active.delete(reserved); reserved = null; } };
    let granted;
    try {
      granted = await inTenant(request, 'organization.read', async (tx, ctx) => {
      const key = q.success ? hash(q.data.ticket) : '';
      const tk = tickets.get(key);
      // Bilet yalnız onu alan kullanıcının aynı oturumunda ve aynı organizasyonda geçer; uymayan istek bileti yakmaz.
      if (!tk || tk.expiresAt <= Date.now() || tk.userId !== ctx.userId || tk.sessionId !== sessionId || tk.tenantId !== ctx.tenantId) {
        throw new HttpError(403, 'export_ticket_invalid', 'the download link is invalid or expired; start the export again');
      }
      if (!(await mayExport(tx, ctx))) { tickets.delete(key); throw new HttpError(403, 'forbidden', 'not allowed for your role'); }
      // Yuva, denetimle AYNI eşzamanlı adımda ayrılır (arada await yok); her yolda bırakılır.
      if (active.size >= limits.maxConcurrent || active.has(ctx.tenantId)) throw new HttpError(429, 'export_busy', 'another export is running; try again shortly');
      active.add(ctx.tenantId);
      reserved = ctx.tenantId;
      tickets.delete(key);
      await audit(tx, {
        tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'export.downloaded', targetType: 'organization', targetId: ctx.tenantId,
        metadata: { ticketId: tk.id, role: ctx.role }, ...meta(request),
      });
      return { ctx, ticketId: tk.id };
    });
    } catch (error) {
      release();
      throw error;
    }
    const { ctx, ticketId } = granted;

    // Geri basınç (inceleme bulgusu): parçalar en çok 64 KiB; akış + yanıt + soket arabelleği 1 MiB'ı aşınca yazıcı
    // bekler. İstemci idleTimeoutSeconds boyunca okumazsa ya da toplam süre aşılırsa akış kesilir; işlem geri alınır.
    const out = new PassThrough({ highWaterMark: 256 * 1024 });
    const raw = reply.raw;
    let abortReason: string | null = null;
    const abort = (why: string) => {
      if (abortReason) return;
      abortReason = why;
      out.destroy();
      raw.destroy();
    };
    raw.on('close', () => { if (!raw.writableFinished) abort('client went away'); });
    const overall = setTimeout(() => abort('export took too long'), limits.maxDurationSeconds * 1000);
    overall.unref();
    const buffered = () => out.writableLength + out.readableLength + (raw.writableLength ?? 0) + (raw.socket?.writableLength ?? 0);
    const waitForRoom = () => new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(idle);
        out.off('drain', done); out.off('close', done);
        raw.off('drain', done); raw.off('close', done); raw.socket?.off('drain', done);
        resolve();
      };
      const idle = setTimeout(() => { abort('client stopped reading'); done(); }, limits.idleTimeoutSeconds * 1000);
      out.once('drain', done); out.once('close', done);
      raw.once('drain', done); raw.once('close', done); raw.socket?.once('drain', done);
    });
    const CHUNK = 64 * 1024;
    const ROOM = 1024 * 1024;
    const sink = async (chunk: Buffer) => {
      for (let i = 0; i < chunk.length; i += CHUNK) {
        if (abortReason || out.destroyed) throw new Error(abortReason ?? 'client went away');
        out.write(chunk.subarray(i, i + CHUNK));
        while (!abortReason && !out.destroyed && buffered() > ROOM) await waitForRoom();
      }
      if (abortReason || out.destroyed) throw new Error(abortReason ?? 'client went away');
    };
    const zip = new ZipWriter(sink, createdAt);
    const work = options.exportDb.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.user_id', ${ctx.userId}, true), set_config('app.tenant_id', ${ctx.tenantId}, true)`);
      await writeExport(tx, ctx, zip, { store: options.store, scanner: options.scanner, createdAt, maxBytes: limits.maxBytes });
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' }).then(
      () => { out.end(); },
      (error: unknown) => {
        request.log.warn({ export: { ticketId, bytes: zip.bytesWritten, error: error instanceof Error ? error.message : 'error' } }, 'export stream aborted');
        out.destroy(error instanceof Error ? error : new Error('export failed'));
      },
    ).finally(() => { clearTimeout(overall); release(); streams.delete(work); });
    streams.set(work, abort);

    const stamp = createdAt.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    reply
      .header('content-type', 'application/zip')
      .header('content-disposition', `attachment; filename="accrora-export-${ctx.tenantId.slice(0, 8)}-${stamp}.zip"`)
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff')
      // Kenar vekili (nginx) yanıtı ara belleğe/geçici dosyaya almasın, doğrudan aktarsın (K123: geçici dosya yok).
      .header('x-accel-buffering', 'no');
    return reply.send(out);
  });
}
