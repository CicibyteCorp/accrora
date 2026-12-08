import { assertValidCountryPacks, assertValidPlans, countryPacks, safeRedirectPath, type CountryPack } from '@accrora/core';
import { negotiateLocale } from '@accrora/i18n';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import pg from 'pg';
import { fromNodeHeaders } from 'better-auth/node';
import { AUTH_BASE_PATH, CLIENT_IP_HEADER, MAIL_LOCALE_HEADER, MAIL_SUPPRESS_HEADER, PUBLIC_API_PREFIX, createAuth, googleRequest, invalidateResetTokens, issueGoogleNonce, type GoogleRequestState } from './auth.ts';
import { NATIVE_NONCE, type GoogleSignInConfig } from './google.ts';
import { createDb, endPool } from './db/client.ts';
import { HttpError, sendError, withNoTransform } from './http.ts';
import { challengeFrom, cookieValue, NATIVE_AUTH_ENDPOINTS, NATIVE_CLIENT_HEADER, registerNativeClient, TWO_FACTOR_HEADER } from './native.ts';
import { isPlainAddress, SmtpMailer, type Mailer } from './mail.ts';
import { MailService, type MailLimits } from './mail-service.ts';
import type { MalwareScanner } from './malware.ts';
import { RateLimiter, type AuthLimits } from './rate-limit.ts';
import { ipBucketKey } from './client-ip.ts';
import { registerV1 } from './routes/v1.ts';
import type { ExportLimits } from './export.ts';
import type { ImportLimits } from './import.ts';
import type { DirectoryLimits } from './directory.ts';
import { userTypes } from '@accrora/api-client/contract';
import { pgError, referenceError } from './db-errors.ts';
import { registerPlatform, type PlatformLimits } from './platform.ts';
import { registerPlatformSubscription } from './subscription.ts';
import { AttachmentStore, QuarantineStore } from './storage.ts';
import type { SupportLimits } from './support.ts';
import { MAX_VERIFY_TOKEN_LENGTH, verificationTokenEmail } from './verify-email.ts';
import { audit } from './audit.ts';

export interface AppOptions {
  /** Uygulama rolü (accrora_app) bağlantısı. */
  databaseUrl: string;
  mailer: Mailer;
  /** Tarayıcının gördüğü kök, ör. https://accrora.cicibyte.com (sonunda "/" yok). */
  publicWebUrl: string;
  authSecret: string;
  /** Fiş deposu: web kökü dışında özel dizin (700/600). */
  attachmentsDir: string;
  /** Zararlı bulunan yüklemelerin karantinası: depodan ayrı özel dizin (700/600); dosyalar hiç sunulmaz. */
  quarantineDir: string;
  /** Her yükleme depoya yazılmadan önce taranır (K74); ulaşılamazsa yükleme reddedilir. */
  scanner: MalwareScanner;
  logger?: boolean;
  /** Günlüğü bu akışa yazar (testler günlükte sır olmadığını böyle denetler); logger'ı açar. */
  logStream?: { write(line: string): void };
  /** Fastify trustProxy: yalnız kenar vekilinin IP/CIDR listesi (K70; `true` kabul edilmez, bkz. client-ip.ts). */
  trustProxy?: string[];
  /** Kimlik ve davet uç noktalarının IP/hesap sınırları (varsayılan: rate-limit.ts defaultAuthLimits). */
  authLimits?: Partial<AuthLimits>;
  /** E-posta gönderim sınırları (varsayılan: mail-service.ts defaultMailLimits). */
  mailLimits?: Partial<MailLimits>;
  /** Hesabın varlığını süreden belli etmemek için parola sıfırlama ve doğrulama yeniden gönderme yanıtlarının en kısa süresi. */
  authResponseFloorMs?: number;
  /** Google ile giriş (server.ts googleFromEnv); yoksa kapalı: düğme görünmez, uç noktalar 404 (K86). */
  google?: GoogleSignInConfig | null;
  /** Platform yöneticilerinin hesap kimlikleri (server.ts: ACCRORA_PLATFORM_ADMIN_IDS); boşsa panel kapalı (K110, K113). */
  platformAdminIds?: readonly string[];
  platformLimits?: Partial<PlatformLimits>;
  /** Destek talebi hız ve ek sınırları (varsayılan: support.ts defaultSupportLimits). */
  supportLimits?: Partial<SupportLimits>;
  /** Veri dışa aktarma sınırları (varsayılan: export.ts defaultExportLimits). */
  exportLimits?: Partial<ExportLimits>;
  /** İçe aktarma sınırları (varsayılan: import.ts defaultImportLimits). */
  importLimits?: Partial<ImportLimits>;
  /** Muhasebeci/mali müşavir rehberi hız sınırları (K161; varsayılan directory.ts defaultDirectoryLimits). */
  directoryLimits?: Partial<DirectoryLimits>;
  /** Ülke paketleri (K187; varsayılan @accrora/core countryPacks). Açılışta doğrulanır: kaynaksız öğeyle API başlamaz. */
  countryPacks?: Readonly<Record<string, CountryPack>>;
  /** Yayın etiketi (üretimde imaj etiketi, commit kısa özeti); sistem sağlığı ekranında gösterilir. */
  release?: string | null;
  /** Plan haklarının zorlanması (server.ts: ACCRORA_ENTITLEMENTS_ENFORCE); varsayılan KAPALI: yalnız ölçülür (K213). */
  entitlementsEnforce?: boolean;
}

export interface RouteInfo {
  method: string;
  url: string;
}

const routeRegistry = new WeakMap<FastifyInstance, RouteInfo[]>();
const mailRegistry = new WeakMap<FastifyInstance, MailService>();

/** Uygulamanın e-posta hizmeti (testler arka plan gönderimlerini bununla bekler). */
export function mailServiceOf(app: FastifyInstance): MailService {
  const mail = mailRegistry.get(app);
  if (!mail) throw new Error('no mail service for this app');
  return mail;
}

/**
 * İstek günlüğü için adres: /auth/* altında tüm sorgu değerleri ve `/auth/<uç>/` sonrasındaki yol
 * (ör. sıfırlama belirteci) maskelenir; her yolda adında `token` geçen sorgu değerleri maskelenir.
 */
export function redactRequestUrl(url: string): string {
  const q = url.indexOf('?');
  const path = q < 0 ? url : url.slice(0, q);
  const query = q < 0 ? '' : url.slice(q + 1);
  // Birkaç kez çözülür (%2561 → %61 → a): kodlanmış önekler de tanınır.
  let decoded = path;
  for (let i = 0; i < 3; i++) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  const lower = decoded.toLowerCase();
  // Önek ne olursa olsun (/api/auth/, //auth/, /x/auth/): `/auth/<uç>/` sonrası maskelenir.
  const authAt = lower.indexOf('/auth/');
  const isAuth = authAt >= 0;
  let outPath = path;
  if (isAuth) {
    const segments = decoded.slice(authAt).split('/');
    if (segments.length > 3) outPath = `${decoded.slice(0, authAt)}${segments.slice(0, 3).join('/')}/[redacted]`;
  } else {
    // Kimlik öneki olmadan da belirteç taşıyabilecek yollar.
    const m = /\/(reset-password|verify-email)\/./i.exec(decoded);
    if (m) outPath = `${decoded.slice(0, m.index)}/${m[1]}/[redacted]`;
  }
  if (!query) return outPath;
  const pairs = query.split('&').map((pair) => {
    const eq = pair.indexOf('=');
    if (eq < 0) return isAuth ? '[redacted]' : pair;
    const key = pair.slice(0, eq);
    let name = key;
    try {
      name = decodeURIComponent(key);
    } catch {
      name = key;
    }
    // Dışa aktarma indirme bileti (K123) de belirteçtir.
    return isAuth || /token|ticket/i.test(name) || OAUTH_QUERY_SECRETS.test(name) ? `${key}=[redacted]` : pair;
  });
  return `${outPath}?${pairs.join('&')}`;
}

/** Her yolda maskelenen OAuth sorgu değerleri (Google geri dönüşünün code/state'i, K92). */
const OAUTH_QUERY_SECRETS = /^(code|state|nonce|code_verifier|code_challenge)$/i;

/** Better Auth gövdesinde ve sorgusunda yönlendirme taşıyan alanlar. */
const REDIRECT_FIELDS = ['callbackURL', 'redirectTo', 'newUserCallbackURL', 'errorCallbackURL'] as const;
/** Yanıt süresi en az `authResponseFloorMs` olan, hesabın varlığını sızdırabilecek kimlik uç noktaları. */
const FLOORED_AUTH_PATHS = new Set([`${AUTH_BASE_PATH}/request-password-reset`, `${AUTH_BASE_PATH}/send-verification-email`]);
/** Better Auth uçları: ham oturum belirteci döndürür veya ister; yerine /v1/me/sessions (K75). */
const BLOCKED_AUTH_ENDPOINTS = new Set(['/list-sessions', '/revoke-session',
  // Sosyal hesap bağlama/çözme ve sağlayıcı belirteci uçları kapalı (K92): bağlama yalnız Google ile girişte, kendi
  // kurallarımızla; Google belirteçleri saklanmadığı için belirteç/hesap bilgisi uçlarının işi yok.
  '/link-social', '/unlink-account', '/get-access-token', '/refresh-token', '/account-info', '/list-accounts']);
/** /sign-in/social gövdesinde izin verilen alanlar: kapsam, ek parametre, id_token, giriş ipucu kabul edilmez. */
const SOCIAL_FIELDS = new Set(['provider', 'callbackURL', 'newUserCallbackURL', 'errorCallbackURL', 'disableRedirect']);
/** Google geri dönüşünde izin verilen sorgu parametreleri (her biri en çok bir kez). */
const SINGLE_CALLBACK_PARAMS = ['code', 'state', 'error'] as const;
/** Better Auth'a iletilen geri dönüş parametreleri; başka her parametre atılır. */
const FORWARDED_CALLBACK_PARAMS = ['code', 'state', 'error', 'error_description', 'iss'] as const;

/** İsteğe bağlı tek bağlantılık kilit oturumu (openLockSession). */
interface LockSession {
  tryLock(key: string): Promise<boolean>;
  close(): Promise<void>;
}

/** Aynı adlı çerez birden çok kez yazıldıysa (ör. oturum çerezi önce yazılıp sonra silindiyse) yalnız sonuncusu gider. */
export function lastCookieWins(cookies: string[]): string[] {
  const byName = new Map<string, string>();
  for (const c of cookies) {
    const name = c.slice(0, Math.max(0, c.indexOf('='))).trim();
    byName.delete(name);
    byName.set(name, c);
  }
  return [...byName.values()];
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Yönlendirme hedefi: tek kural `@accrora/core` safeRedirectPath (K52). Aynı köken, yol /tr/ veya /en/ ile başlar;
 * nokta bölümü (her kodlamada), //, ters bölü, %2f, denetim karakteri ve @ reddedilir.
 */
export function sameOriginRedirect(value: unknown, publicWebUrl: string): URL | null {
  const path = safeRedirectPath(value, publicWebUrl);
  return path === null ? null : new URL(path, `${new URL(publicWebUrl).origin}/`);
}

/** Kimlik yolunun uç kısmı (/api/auth sonrası, sondaki / olmadan, küçük harf). */
function authEndpointPath(url: URL): string {
  return url.pathname.slice(AUTH_BASE_PATH.length).replace(/\/+$/, '').toLowerCase();
}

/** Kayıtlı uç noktalar (HEAD hariç); testler her kiracı uç noktasını bununla dolaşır. */
export function registeredRoutes(app: FastifyInstance): RouteInfo[] {
  return routeRegistry.get(app) ?? [];
}

const domainErrors: Record<string, [number, string]> = {
  last_owner: [409, 'the organization must keep at least one owner'],
  // Sahiplik devri (drizzle/0032_ownership_transfer.sql, K171)
  not_owner: [403, 'only the owner can transfer ownership'],
  invalid_target: [400, 'the target must be another member of this organization'],
  target_not_verified: [409, 'the member must verify their email first'],
  invitation_invalid: [400, 'this invitation is not valid for your account'],
  already_member: [409, 'you are already a member'],
  email_not_verified: [403, 'verify your email first'],
  invalid_timezone: [400, 'unknown timezone'],
  base_currency_locked: [409, 'the base currency cannot change after entries or documents exist'],
  not_authenticated: [401, 'sign in required'],
  // Defter (drizzle/0005_ledger_rules.sql)
  entry_unbalanced: [400, 'the lines do not sum to zero'],
  entry_too_few_lines: [400, 'a posted entry needs at least two lines'],
  posted_entry_immutable: [409, 'a posted entry cannot be changed; reverse it instead'],
  entry_not_editable: [409, 'only drafts can be edited'],
  entry_must_start_as_draft: [400, 'entries start as drafts'],
  entry_identity_immutable: [400, 'this field cannot change'],
  invalid_status_transition: [409, 'this status change is not allowed'],
  approval_required: [409, 'this entry must be approved before posting'],
  approval_forbidden: [403, 'only an owner or admin can approve'],
  approver_must_differ: [403, 'the author cannot approve their own entry'],
  period_locked: [409, 'the period is locked'],
  reopen_reason_required: [400, 'reopening a locked period needs a reason'],
  account_archived: [409, 'the account is archived'],
  account_has_history: [409, 'an account with history cannot be deleted; archive it'],
  import_invalid_transition: [409, 'the import is not in a state that allows this step'],
  account_type_locked: [409, 'the type of an account with history cannot change'],
  account_subtype_locked: [409, 'the subtype of an account with history cannot change'],
  account_identity_immutable: [400, 'this field cannot change'],
  current_earnings_not_postable: [400, 'current period earnings are computed and cannot be posted to'],
  opening_balance_accounts: [400, 'opening balances use only balance sheet accounts'],
  reversal_of_unposted: [409, 'only a posted entry can be reversed'],
  reversal_before_original: [400, 'a reversal cannot be dated before the original'],
  reversal_mismatch: [400, 'a reversal must mirror the original lines'],
  ledger_not_initialized: [500, 'ledger settings missing'],
  // Günlük defter tutma (drizzle/0009_bookkeeping_rules.sql)
  document_mismatch: [409, 'the journal entry no longer matches its document'],
  document_immutable: [409, 'only a draft document can be changed; void it instead'],
  document_identity_immutable: [400, 'this field cannot change'],
  document_account_type: [400, 'these accounts do not fit this kind of document'],
  document_contact_kind: [400, 'this contact does not fit this kind of document'],
  contact_identity_immutable: [400, 'this field cannot change'],
  document_void_final: [409, 'a voided document stays voided; record a new document instead'],
  document_entry_mismatch: [400, 'the document does not match its journal entry'],
  document_link_immutable: [409, 'the document link of this entry cannot change'],
  attachment_limit: [409, 'a document holds at most 20 receipts and 50 MiB'],
  // Fatura ve borçlar (drizzle/0015_invoicing_rules.sql)
  invoice_immutable: [409, 'only a draft invoice can be changed; void it or issue a credit note instead'],
  invoice_identity_immutable: [400, 'this field cannot change'],
  invoice_number_at_issue: [400, 'the number is assigned only when the invoice is issued'],
  invoice_entry_mismatch: [400, 'the invoice does not match its journal entry'],
  invoice_control_account: [400, 'this control account does not fit this kind of invoice'],
  credit_note_original: [400, 'a credit note needs a sales invoice of the same customer'],
  invoice_line_account: [400, 'this account does not fit this kind of invoice line'],
  tax_rate_archived: [409, 'this tax rate is archived; unarchive it or choose another rate'],
  tax_rate_version_order: [409, 'a new version must start after the latest version of this rate'],
  tax_rate_version_immutable: [409, 'tax rate versions cannot be changed or deleted; add a new version'],
  tax_rate_no_delete: [409, 'a tax rate cannot be deleted; archive it'],
  tax_rate_identity_immutable: [400, 'this field cannot change'],
  invalid_tax_account: [400, 'the tax account must be a tax liability or tax asset account'],
  tax_line_account: [400, 'the tax line must use the account of its tax rate'],
  invoice_mismatch: [409, 'the journal entry no longer matches its invoice or payment'],
  invoice_not_open: [409, 'the invoice is not issued or has been voided'],
  invoice_has_payments: [409, 'void the payments and credit notes of this invoice first'],
  credit_exceeds_open_balance: [409, 'the credit note exceeds the open balance of the invoice'],
  payment_exceeds_open_balance: [409, 'the payment exceeds the open balance of the invoice'],
  dated_before_invoice: [400, 'this cannot be dated before the invoice'],
  payment_immutable: [409, 'only a draft payment can be changed; void it instead'],
  payment_identity_immutable: [400, 'this field cannot change'],
  payment_entry_mismatch: [400, 'the payment does not match its journal entry'],
  payment_invoice_kind: [400, 'receipts apply to sales invoices and payments to bills'],
  payment_account_type: [400, 'this account cannot receive or make payments'],
  void_mismatch: [409, 'this void does not match the document'],
  linked_entry_reverse_forbidden: [409, 'this entry belongs to an invoice or payment; void it there'],
  attachment_invoice_kind: [409, 'only supplier bills hold attachments'],
  ledger_is_append_only: [409, 'this record cannot be changed or deleted'],
  linked_entry_not_editable: [409, 'this entry belongs to a document; change the document instead'],
  invoice_snapshot_at_issue: [400, 'seller and buyer details are recorded only when the invoice is issued'],
  void_before_applications: [400, 'a void cannot be dated before the payments and credit notes it undoes'],
  // Çoklu para birimi (drizzle/0034_multi_currency.sql, K179–K186)
  exchange_rate_required: [400, 'a document in a foreign currency needs its exchange rate'],
  fx_base_currency_rate: [400, 'a document in the base currency takes no exchange rate'],
  fx_base_mismatch: [400, 'the base currency amount does not match the exchange rate'],
  fx_currency_mismatch: [400, 'a payment or credit note is in the currency of its invoice'],
  fx_same_currency: [400, 'the transaction currency is the base currency'],
  fx_account_required: [409, 'choose an exchange difference account in the ledger settings first'],
  fx_settlement_stale: [409, 'another payment or credit note changed this invoice; reject and resubmit to recompute the exchange difference'],
  invalid_fx_account: [400, 'the exchange difference account must be an active other income or other expense account'],
  account_currency_mismatch: [409, 'this account holds another currency'],
  account_currency_base: [400, 'an account in the base currency needs no currency'],
  account_currency_subtype: [400, 'only cash, bank and credit card accounts can hold a foreign currency'],
  account_currency_in_use: [409, 'the currency of an account with entries cannot change'],
  // Banka ekstresi ve mutabakat (drizzle/0036_bank_reconciliation.sql, K201–K208)
  invalid_bank_account: [400, 'choose an active cash, bank or credit card account'],
  bank_line_immutable: [409, 'statement lines cannot be changed or deleted; undo the import instead'],
  bank_line_has_document: [409, 'an entry was already created from this line'],
  bank_lines_matched: [409, 'some lines are matched; remove those matches first'],
  bank_period_reconciled: [409, 'this date is inside a locked bank reconciliation of this account; unlock it first'],
  bank_match_immutable: [409, 'a match cannot be changed or deleted; remove it instead'],
  bank_reconciliation_locked: [409, 'this match is in a locked reconciliation; unlock it first'],
  bank_reconciliation_immutable: [409, 'a reconciliation cannot be changed or deleted; unlock it instead'],
  invalid_match_line: [400, 'match only active statement lines and posted ledger lines of this account'],
  invalid_match_shape: [400, 'match one statement line to several ledger lines, or several statement lines to one ledger line'],
  match_amount_mismatch: [409, 'the statement and ledger totals must be equal'],
  reconciliation_not_ready: [409, 'every statement line up to this date must be matched and the difference explained'],
  not_latest_reconciliation: [409, 'only the latest locked reconciliation can be unlocked'],
  // Destek talepleri (drizzle/0021_support.sql)
  support_ticket_closed: [409, 'this request is closed; open a new one'],
  support_invalid_transition: [409, 'this status change is not allowed'],
  support_attachment_limit: [409, 'a request holds at most 10 files and 25 MiB'],
  support_ticket_identity_immutable: [409, 'this record cannot be changed'],
  // Ülke paketi (drizzle/0035_country_pack.sql, K187–K193)
  country_pack_version_mismatch: [409, 'the country pack version you used is not the version this company accepted'],
  country_pack_conflict: [409, 'the country pack version changed meanwhile; reload and review it'],
  country_pack_target_invalid: [400, 'the adopted record does not belong to this organization'],
  country_pack_adoption_immutable: [409, 'adoption records cannot be changed or deleted'],
  invalid_country_pack: [400, 'unknown country pack'],
  country_pack_forbidden: [403, 'only an owner or admin of this organization can change its country pack'],
};

/** Benzersizlik ihlalleri: kısıt adına göre anlamlı kod. */
const uniqueErrors: Record<string, [number, string, string]> = {
  journal_entry_reversal_uq: [409, 'already_reversed', 'this entry has already been reversed'],
  journal_entry_idempotency_uq: [409, 'idempotency_conflict', 'this idempotency key was already used'],
  account_tenant_code_uq: [409, 'account_code_taken', 'an account with this code already exists'],
  country_pack_adoption_item_uq: [409, 'already_adopted', 'this pack item was already adopted'],
  import_batch_applied_uq: [409, 'duplicate_import', 'this file was already imported into this organization'],
  bank_statement_line_external_uq: [409, 'duplicate_external_id', 'a line with this reference was already imported into this account'],
  bank_match_item_statement_uq: [409, 'already_matched', 'a line in this match is already matched'],
  bank_match_item_journal_uq: [409, 'already_matched', 'a line in this match is already matched'],
  ledger_document_idempotency_uq: [409, 'idempotency_conflict', 'this idempotency key was already used'],
  invoice_idempotency_uq: [409, 'idempotency_conflict', 'this idempotency key was already used'],
  payment_idempotency_uq: [409, 'idempotency_conflict', 'this idempotency key was already used'],
  document_void_invoice_uq: [409, 'already_voided', 'this document has already been voided'],
  document_void_payment_uq: [409, 'already_voided', 'this payment has already been voided'],
};

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  // A38: paket kaydı geçerli değilse (kaynaksız öğe, resmî olmayan adres, tarihsiz öğe) API başlamaz.
  const packs = options.countryPacks ?? countryPacks;
  assertValidCountryPacks(packs);
  // K210: plan yapılandırması tutarsızsa (bilinmeyen deneme planı, negatif sınır, fiyatsız satıştaki plan) API başlamaz.
  assertValidPlans();
  const publicWebUrl = options.publicWebUrl.replace(/\/+$/, '');
  const redact = ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'];
  // İstek günlüğünde adres maskeli (doğrulama/sıfırlama belirteçleri, /auth/* sorgu değerleri).
  const serializers = {
    req: (req: FastifyRequest) => ({
      method: req.method,
      url: redactRequestUrl(req.url),
      host: req.host,
      remoteAddress: req.ip,
      remotePort: req.socket?.remotePort ?? 0,
    }),
  };
  const app = Fastify({
    logger: options.logStream
      ? { redact, serializers, stream: options.logStream }
      : options.logger ? { redact, serializers } : false,
    bodyLimit: 1024 * 1024,
    trustProxy: options.trustProxy && options.trustProxy.length ? options.trustProxy : false,
  });

  const routes: RouteInfo[] = [];
  routeRegistry.set(app, routes);
  app.addHook('onRoute', (route) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) if (method !== 'HEAD') routes.push({ method, url: route.url });
  });

  const { db, pool } = createDb(options.databaseUrl);
  // Dışa aktarma anlık görüntüleri ayrı küçük havuzda (K123): uzun indirme ana havuzu tutmaz.
  const exportDb = createDb(options.databaseUrl, { max: 2, applicationName: 'accrora-api-export', connectionTimeoutMillis: 5000 });
  const mail = new MailService({ db, mailer: options.mailer, log: app.log, ...(options.mailLimits ? { limits: options.mailLimits } : {}) });
  mailRegistry.set(app, mail);
  // Parola işlemleri için kullanıcı başına oturum kilidi: ayrı küçük havuz (ana havuzu tıkayıp kilitlenmesin).
  // Bekleme sınırlı (K90): havuz doluysa bağlantı en çok 5 sn beklenir, sonra istek "meşgul" döner (asılı kalmaz).
  const lockPool = new pg.Pool({ connectionString: options.databaseUrl, max: 8, connectionTimeoutMillis: 5000, application_name: 'accrora-api-locks' });
  app.addHook('onClose', async () => {
    // Arka planda bekleyen gönderimler bitmeden veritabanı havuzu kapanmaz.
    await mail.idle();
    // Her havuz bağlantıları gerçekten kapanana dek beklenir (endPool): yarım kapanmış bağlantı kalmaz.
    await endPool(lockPool);
    await endPool(exportDb.pool);
    await endPool(pool);
  });

  /**
   * Aynı kullanıcının parola sıfırlama / değiştirme istekleri sıraya girmez, tek tek geçer: kilit
   * alınamazsa 409. Başarıdan sonra bekleyen tüm sıfırlama belirteçleri geçersizdir; böylece iki farklı
   * belirteçle paralel sıfırlamada en çok biri başarılı olur.
   */
  async function withPasswordLock<T>(userId: string | undefined, fn: () => Promise<T>): Promise<T | 'busy'> {
    if (!userId) return fn();
    let client: pg.PoolClient;
    try {
      client = await lockPool.connect();
    } catch {
      return 'busy';
    }
    try {
      const key = `accrora.password:${userId}`;
      const got = await client.query<{ ok: boolean }>(`select pg_try_advisory_lock(hashtextextended($1, 0)) as ok`, [key]);
      if (!got.rows[0]?.ok) return 'busy';
      try {
        return await fn();
      } finally {
        await client.query(`select pg_advisory_unlock(hashtextextended($1, 0))`, [key]);
      }
    } finally {
      client.release();
    }
  }
  /** Danışma kilidini bekleme olmadan dener: alınırsa bırakma işlevi, doluysa null. */
  async function tryLock(key: string): Promise<(() => Promise<void>) | null> {
    let client: pg.PoolClient;
    try {
      client = await lockPool.connect();
    } catch {
      return null;
    }
    try {
      const got = await client.query<{ ok: boolean }>(`select pg_try_advisory_lock(hashtextextended($1, 0)) as ok`, [key]);
      if (!got.rows[0]?.ok) {
        client.release();
        return null;
      }
    } catch (error) {
      client.release();
      throw error;
    }
    return async () => {
      try {
        await client.query(`select pg_advisory_unlock(hashtextextended($1, 0))`, [key]);
      } finally {
        client.release();
      }
    };
  }
  /**
   * Tek bağlantı üzerinde birden çok danışma kilidi (K90): Google geri dönüşü durum kilidini ve oturum açılırken
   * kullanıcının parola kilidini aynı bağlantıda tutar; ikinci bir havuz bağlantısı istemez (havuz açlığı yok).
   * close() her durumda tüm kilitleri bırakır ve bağlantıyı havuza geri verir; bırakma hata verirse bağlantı atılır.
   */
  async function openLockSession(): Promise<LockSession | null> {
    let client: pg.PoolClient;
    try {
      client = await lockPool.connect();
    } catch {
      return null;
    }
    const held: string[] = [];
    let closed = false;
    return {
      async tryLock(key: string) {
        if (closed) return false;
        const got = await client.query<{ ok: boolean }>(`select pg_try_advisory_lock(hashtextextended($1, 0)) as ok`, [key]);
        if (got.rows[0]?.ok) held.push(key);
        return got.rows[0]?.ok === true;
      },
      async close() {
        if (closed) return;
        closed = true;
        let broken: Error | undefined;
        try {
          for (const key of held.reverse()) await client.query(`select pg_advisory_unlock(hashtextextended($1, 0))`, [key]);
        } catch (error) {
          broken = error as Error;
        } finally {
          client.release(broken);
        }
      },
    };
  }
  const google = options.google ?? null;
  /** Mobilde Google ile giriş: yalnız Android istemcisi yapılandırılmışsa (K209). */
  const googleNative = (google?.androidClientIds?.length ?? 0) > 0;
  const auth = createAuth({
    db, mail, log: app.log, publicWebUrl, secret: options.authSecret, google,
    tryUserLock: async (userId) => {
      const key = `accrora.password:${userId}`;
      // Geri dönüş isteğinde: isteğin tek kilit bağlantısı (bırakma isteğin sonunda).
      const session = googleRequest.getStore()?.locks;
      if (session) return (await session.tryLock(key)) ? async () => {} : null;
      return tryLock(key);
    },
  });
  const floorMs = options.authResponseFloorMs ?? 300;
  const limiter = new RateLimiter(db, options.authLimits);

  // Güvenlik başlıkları (K73): API yalnız JSON ve indirme verir; hiçbir kaynak yüklenmez, çerçevelenmez.
  // HSTS yalnız https kökte (geliştirme/hazırlık http'de tarayıcıyı kilitlemesin). Ek indirmeleri kendi
  // sandbox CSP'lerini yazar (K40).
  const httpsSite = publicWebUrl.startsWith('https://');
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] },
    },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
    hsts: httpsSite ? { maxAge: 63072000, includeSubDomains: false, preload: false } : false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
  });
  // Genel sınır da IPv6'da /64 kovasıyla (K78).
  await app.register(rateLimit, { global: true, max: 300, timeWindow: '1 minute', keyGenerator: (request) => ipBucketKey(request.ip) });
  // Hiçbir API yanıtı ara katmanlarca dönüştürülmez (K84); rotanın kendi Cache-Control değeri korunur.
  app.addHook('onSend', async (request, reply, payload) => {
    // Telefonun HTTP önbelleğinde mali veri kalmaz (K153).
    const current = request.native ? 'no-store' : reply.getHeader('cache-control');
    reply.header('cache-control', withNoTransform(current === undefined ? undefined : String(current)));
    return payload;
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof HttpError) return sendError(reply, error.status, error.code, error.message, error.details);
    const dbError = pgError(error);
    // Başkasının (veya olmayan) destek talebi: eksik kaynakla aynı 404 (varlık sızmaz).
    if (dbError?.code === 'P0001' && dbError.message === 'support_not_found') return sendError(reply, 404, 'not_found', 'not found');
    if (dbError?.code === 'P0001' && dbError.message && dbError.message in domainErrors) {
      const [status, message] = domainErrors[dbError.message]!;
      return sendError(reply, status, dbError.message, message);
    }
    // RLS veya yetki reddi: sunucu denetimini geçen bir istek veritabanında durduysa kapalı kal.
    if (dbError?.code === '42501') return sendError(reply, 404, 'not_found', 'not found');
    if (dbError?.code === '23505') {
      const known = dbError.constraint ? uniqueErrors[dbError.constraint] : undefined;
      if (known) return sendError(reply, known[0], known[1], known[2]);
      return sendError(reply, 409, 'conflict', 'already exists');
    }
    if (dbError?.code === '23503') {
      const [status, code, message] = referenceError(dbError);
      return sendError(reply, status, code, message);
    }
    if (dbError?.code === '22003') return sendError(reply, 400, 'invalid_amount', 'the amount is out of range');
    if (dbError?.code === '22008' || dbError?.code === '22007') return sendError(reply, 400, 'invalid_request', 'the date is out of range');
    // Tek sahip kısıtı (0032): eşzamanlı bir değişiklik ikinci sahip üretecekti.
    if (dbError?.code === '23P01' && dbError.constraint === 'membership_single_owner') return sendError(reply, 409, 'concurrent_change', 'a concurrent change happened; retry');
    if (dbError?.code === '40001' || dbError?.code === '40P01') return sendError(reply, 409, 'concurrent_change', 'a concurrent change happened; retry');
    // Metinde NUL veya kodlamaya uymayan bayt: istemci hatası.
    if (dbError?.code === '22021' || dbError?.code === '22P05' || dbError?.code === '54000') return sendError(reply, 400, 'invalid_request', 'invalid request');
    if (dbError?.code === '23514' || dbError?.code === '22P02') {
      return sendError(reply, 400, 'invalid_request', 'invalid request');
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 429) return sendError(reply, 429, 'rate_limited', 'too many requests');
    if (status !== undefined && status >= 400 && status < 500) {
      return sendError(reply, status, 'invalid_request', 'invalid request');
    }
    app.log.error(error);
    return sendError(reply, 500, 'internal', 'internal error');
  });
  app.setNotFoundHandler((_request, reply) => sendError(reply, 404, 'not_found', 'not found'));

  // Yerel (mobil) istemci ayrımı köken denetiminden önce yapılır (K153).
  registerNativeClient(app);

  // Köken (CSRF) denetimi: çerezle kimliklenen her durum değiştiren /v1 isteği yalnız web uygulamasının
  // kökeninden ve yalnız JSON gövdeyle (ek yüklemede ham dosya) kabul edilir. SameSite=Lax alt alan
  // adlarını aynı site saydığı için tek başına yetmez. Gövde ayrıştırılmadan önce çalışır.
  const allowedOrigin = new URL(publicWebUrl).origin;
  const UPLOAD_ROUTES = new Set(['/v1/organizations/:id/documents/:documentId/attachments', '/v1/organizations/:id/invoices/:invoiceId/attachments',
    '/v1/support/tickets/:ticketId/attachments', '/v1/organizations/:id/imports', '/v1/organizations/:id/logo']);
  app.addHook('onRequest', async (request) => {
    // Karar ham adrese değil eşleşen rotaya göre verilir: yüzde kodlu yollar (/%76%31/...) da kapsanır.
    const route = request.routeOptions.url;
    if (!route?.startsWith('/v1/') || ['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
    // Platform paneli kendi kapısını uygular (src/platform.ts, src/support.ts): yanlış/eksik köken orada da reddedilir,
    // ama 403 yerine eksik rotayla aynı 404 (yönetici olmayana panelin varlığı belli olmaz; K110).
    if (route.startsWith('/v1/platform/')) return;
    // Yerel istemcide köken yerine belirteç aranır (çerez zaten yok sayıldı, K153).
    if (request.native) {
      if (!request.headers.authorization) throw new HttpError(401, 'unauthenticated', 'sign in required');
    } else if (request.headers.origin !== allowedOrigin) {
      throw new HttpError(403, 'origin_forbidden', 'cross-origin requests are not allowed');
    }
    const type = String(request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    const hasBody = Number(request.headers['content-length'] ?? 0) > 0 || request.headers['transfer-encoding'] !== undefined;
    if (!type && !hasBody) return;
    // Ek yükleme rotası türünü kendisi denetler (oturum ve üyelikten sonra, gövdeden önce).
    if (request.method === 'POST' && UPLOAD_ROUTES.has(request.routeOptions.url ?? '')) return;
    if (type !== 'application/json') throw new HttpError(415, 'unsupported_media_type', 'send JSON');
  });

  // Kapalı kalma (K119): genel köken kancası /v1/platform rotalarını atladığı için, durum değiştiren her platform
  // rotası kendi kapısında (support.ts adminWrite) kökeni denetleyip isteği işaretlemek zorundadır. İşaretsiz istek
  // (ör. sonradan kapısız eklenmiş bir rota) işleyiciye ulaşmaz: eksik rotayla aynı 404. Karar eşleşen rotaya göre.
  app.addHook('preHandler', async (request, reply) => {
    const route = request.routeOptions.url;
    if (!route?.startsWith('/v1/platform/') || ['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
    if (request.platformOriginChecked !== true) return sendError(reply, 404, 'not_found', 'not found');
  });

  app.get('/v1/health', async () => ({ status: 'ok' as const }));
  // Oturumsuz: web giriş/kayıt sayfaları ve yasal metinler Google bölümünü buna göre gösterir (K86).
  // Web sunucusunun bütün sunucu tarafı istekleri tek adresten gelir: liste genel sınırın (300/dk) kovasını
  // kullanmaz, kendi daha yüksek IP başına sınırı vardır (yalnız yapılandırmadan okunan ucuz yanıt; K98).
  app.get('/v1/auth/providers', { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async () => ({ google: google !== null, googleNative: googleNative }));

  /**
   * Doğrulama: belirteç (Better Auth imzalı, süreli) + kayıtta seçilen parola (K114). Yanlış parola giriş sınırı
   * kovalarını (hesap + ağ, hesap geneli, IP; K78/K79) tüketir; doğru parola hakkı geri verir. Doğrulama yalnız
   * doğrulanmamış hesapta olur: başarıdan sonra belirteç (ve hesabın diğer belirteçleri) işe yaramaz. Oturum açılmaz.
   */
  async function verifyEmailWithPassword(ip: string, body: Record<string, unknown> | undefined, hasQuery: boolean, reply: FastifyReply) {
    const invalid = () => sendError(reply, 400, 'INVALID_TOKEN', 'invalid or expired token');
    const password = body?.password;
    const fields = body ? Object.keys(body) : [];
    if (hasQuery || !body || fields.some((f) => f !== 'token' && f !== 'password')
      || typeof password !== 'string' || password.length === 0 || password.length > 256) return invalid();
    const email = verificationTokenEmail(body.token, options.authSecret);
    if (!email) return invalid();
    const slots = await limiter.reserveSignIn(ip, email);
    if (!slots) return sendError(reply, 429, 'rate_limited', 'too many requests');
    let keepSlots = false;
    try {
      const r = await lockPool.query<{ id: string; email_verified: boolean; password: string | null }>(
        `select u.id, u.email_verified, a.password from auth_user u
           left join auth_account a on a.user_id = u.id and a.provider_id = 'credential'
          where u.email = $1`, [email]);
      const user = r.rows[0];
      if (!user || user.email_verified || !user.password) return invalid();
      const ctx = await auth.$context;
      if (!(await ctx.password.verify({ hash: user.password, password }))) {
        keepSlots = true;
        return sendError(reply, 401, 'INVALID_PASSWORD', 'invalid password');
      }
      const done = await withPasswordLock(user.id, async () => {
        const u = await lockPool.query(`update auth_user set email_verified = true, updated_at = now()
          where id = $1 and email = $2 and email_verified = false returning id`, [user.id, email]);
        if (u.rowCount) await audit(db, { tenantId: null, actorUserId: user.id, action: 'auth.email_verified', targetType: 'user', targetId: user.id, metadata: { via: 'link_and_password' } });
        return (u.rowCount ?? 0) > 0;
      });
      if (done === 'busy') return sendError(reply, 409, 'concurrent_change', 'another password change is in progress; retry');
      if (!done) return invalid();
      return reply.status(200).header('cache-control', 'no-store').send({ status: true });
    } finally {
      if (!keepSlots) await limiter.releaseSignIn(slots);
    }
  }

  // Better Auth: web /api/auth/* isteğini /auth/* olarak iletir. Better Auth'a tarayıcının
  // gördüğü adres verilir; e-postadaki bağlantılar ve çerezler doğru köke yazılır.
  app.route({
    method: ['GET', 'POST'],
    url: '/auth/*',
    async handler(request, reply) {
      const started = performance.now();
      const url = new URL(`${publicWebUrl}${PUBLIC_API_PREFIX}${request.url}`);
      if (!url.pathname.startsWith(`${AUTH_BASE_PATH}/`)) return sendError(reply, 404, 'not_found', 'not found');
      // Ham oturum belirteci döndüren / isteyen uçlar dışarı kapalı: liste ve iptal /v1/me/sessions'ta (K75).
      const rawEndpoint = url.pathname.slice(AUTH_BASE_PATH.length);
      // Yüzde kodlu veya çift bölülü kimlik yolu kabul edilmez: aşağıdaki uç noktaya özgü denetimler (Google,
      // giriş sınırı, sıfırlama kilidi) Better Auth'un yönlendiricisiyle aynı yolu görmeli (K92).
      if (rawEndpoint.includes('%') || rawEndpoint.includes('//')) return sendError(reply, 404, 'not_found', 'not found');
      const authEndpoint = rawEndpoint.replace(/\/+$/, '').toLowerCase();
      if (BLOCKED_AUTH_ENDPOINTS.has(authEndpoint)) return sendError(reply, 404, 'not_found', 'not found');
      if (request.native && !NATIVE_AUTH_ENDPOINTS.has(`${request.method} ${authEndpoint}`)) return sendError(reply, 404, 'not_found', 'not found');
      const isSocial = authEndpoint === '/sign-in/social';
      const isCallback = authEndpoint === '/callback' || authEndpoint.startsWith('/callback/');
      // Google kapalıyken sosyal uçlar yoktur; açıkken geri dönüş yalnız GET /callback/google.
      if ((isSocial || isCallback) && !google) return sendError(reply, 404, 'not_found', 'not found');
      if (isCallback && (request.method !== 'GET' || authEndpoint !== '/callback/google')) return sendError(reply, 404, 'not_found', 'not found');
      // Mobil Google girişi (K209): tek kullanımlık nonce yalnız yerel istemciye ve yalnız Android istemcisi varken.
      // Yanıtta web istemci kimliği de döner (herkese açık değer; Credential Manager'ın sunucu istemcisi).
      if (authEndpoint === '/google/nonce') {
        if (!request.native || request.method !== 'POST' || !googleNative || !google) return sendError(reply, 404, 'not_found', 'not found');
        if ((await limiter.beforeAuth(authEndpoint, request.ip, undefined)) === 'limited') return sendError(reply, 429, 'rate_limited', 'too many requests');
        const nonce = await issueGoogleNonce(db);
        return reply.status(200).header('cache-control', 'no-store').send({ nonce, clientId: google.clientId });
      }
      // Köken (K45): durum değiştiren her kimlik isteği yalnız web kökeninden; kardeş alt alan adı da reddedilir.
      // Better Auth çerezsiz isteklerde kökeni denetlemediği için (ör. parola sıfırlama isteği) burada zorlanır.
      if (!request.native && request.method !== 'GET' && request.headers.origin !== allowedOrigin) {
        return sendError(reply, 403, 'origin_forbidden', 'cross-origin requests are not allowed');
      }
      // Yönlendirme ve geri dönüş adresleri yalnız PUBLIC_WEB_URL'e.
      const body = request.body !== null && typeof request.body === 'object' && !Array.isArray(request.body)
        ? request.body as Record<string, unknown> : undefined;
      let locale: string | undefined;
      // Kullanıcı türü (K156) kayıtta veya sonradan yalnız üç değerden biri; başka değer Better Auth'a hiç ulaşmaz.
      // Tür yetki vermez; yine de geçersiz değer veritabanı CHECK'ine (500) düşmesin diye burada 400.
      if (request.method === 'POST' && body && 'accountType' in body && ['/sign-up/email', '/update-user'].includes(authEndpoint)
        && !(userTypes as readonly unknown[]).includes(body.accountType)) {
        return sendError(reply, 400, 'invalid_account_type', 'unknown account type');
      }
      // Better Auth'un kendi doğrulama bağlantısı (callbackURL verilmemiş eski kayıtlar) `callbackURL=/` taşır: bu tek
      // değer dilin ana sayfasına çevrilir. Başka her geçersiz değer 400 (K52).
      if (request.method === 'GET' && authEndpointPath(url) === '/verify-email' && url.searchParams.getAll('callbackURL').length === 1
        && url.searchParams.get('callbackURL') === '/') {
        url.searchParams.set('callbackURL', `/${negotiateLocale(request.headers['accept-language'])}/`);
      }
      // callbackURL verilmeyen kayıt / doğrulama yeniden gönderme: e-postadaki bağlantı dilin giriş sayfasına döner.
      if (request.method === 'POST' && body && !('callbackURL' in body)
        && ['/sign-up/email', '/send-verification-email'].includes(authEndpointPath(url))) {
        body.callbackURL = `/${negotiateLocale(request.headers['accept-language'])}/sign-in?verified=1`;
      }
      // Sorgu değeri Better Auth'un gördüğü (bir kez çözülmüş) hâliyle denetlenir; kural kendi içinde tekrar çözer.
      for (const field of REDIRECT_FIELDS) {
        const values = [url.searchParams.getAll(field), body && field in body ? [body[field]] : []].flat();
        for (const value of values) {
          const target = sameOriginRedirect(value, publicWebUrl);
          if (!target) return sendError(reply, 400, 'invalid_redirect', 'the redirect must stay on this site');
          locale ??= target.pathname.split('/')[1];
        }
      }
      // E-posta doğrulama (K114): bağlantı tek başına doğrulamaz. Better Auth'un GET ucu hiç çağrılmaz; eski ve yeni
      // her bağlantı web parola sayfasına yönlenir (belirteç parçada, tüketilmez). Doğrulamayı yalnız kayıtta
      // seçilen parolayı taşıyan POST yapar.
      if (authEndpoint === '/verify-email') {
        if (request.method === 'GET') {
          const lang = locale === 'tr' || locale === 'en' ? locale : negotiateLocale(request.headers['accept-language']);
          const tokens = url.searchParams.getAll('token');
          const fragment = tokens.length === 1 && tokens[0]!.length <= MAX_VERIFY_TOKEN_LENGTH ? `#token=${encodeURIComponent(tokens[0]!)}` : '';
          return reply.status(302).header('cache-control', 'no-store').header('referrer-policy', 'no-referrer')
            .header('location', `${publicWebUrl}/${lang}/verify-email${fragment}`).send();
        }
        return verifyEmailWithPassword(request.ip, body, url.search !== '', reply);
      }
      // Mobil Google girişi (K209): yalnız { provider: 'google', idToken: { token, nonce } }; yönlendirme akışı,
      // kapsam, erişim belirteci veya kullanıcı bilgisi kabul edilmez. Web bu biçimi hiç kullanamaz (aşağıda 400).
      if (isSocial && request.native) {
        if (!googleNative) return sendError(reply, 404, 'not_found', 'not found');
        const idToken = body?.idToken as Record<string, unknown> | null | undefined;
        const ok = !url.search && body !== undefined && Object.keys(body).length === 2 && body.provider === 'google'
          && idToken !== null && typeof idToken === 'object' && !Array.isArray(idToken)
          && Object.keys(idToken).length === 2 && typeof idToken.token === 'string' && idToken.token.length > 0 && idToken.token.length <= 8192
          && typeof idToken.nonce === 'string' && NATIVE_NONCE.test(idToken.nonce);
        if (!ok) return sendError(reply, 400, 'invalid_request', 'invalid request');
      }
      // Google girişini başlatma: yalnız sabit alanlar, sorgu dizesi yok (kapsam/parametre/id_token enjeksiyonu yok).
      else if (isSocial) {
        const fields = body ? Object.keys(body) : [];
        if (url.search || !body || fields.some((f) => !SOCIAL_FIELDS.has(f)) || body.provider !== 'google'
          || ('disableRedirect' in body && typeof body.disableRedirect !== 'boolean')) {
          return sendError(reply, 400, 'invalid_request', 'invalid request');
        }
      }
      // Geri dönüş: code, state ve error en çok bir kez (çift değer 400); Better Auth'a yalnız bildiği parametreler
      // gider, gerisi (session_state, scope, authuser, prompt, hd, Apple'a özgü user/device_id, yeniler) atılır (K92).
      if (isCallback) {
        for (const k of SINGLE_CALLBACK_PARAMS) {
          if (url.searchParams.getAll(k).length > 1) return sendError(reply, 400, 'invalid_request', 'invalid request');
        }
        const kept = new URLSearchParams();
        for (const k of FORWARDED_CALLBACK_PARAMS) {
          const v = url.searchParams.get(k);
          if (v !== null) kept.set(k, v);
        }
        url.search = kept.toString();
      }
      // E-posta alanı: tek, düz, en çok 254 karakterlik adres (başlık enjeksiyonu ve aşırı uzunluk burada durur).
      if (body && 'email' in body && !isPlainAddress(body.email)) {
        return sendError(reply, 400, 'invalid_request', 'invalid email address');
      }
      // IP ve hesap başına kalıcı sınırlar (K71): e-posta tetikleyen uçlarda tek adres tür havuzunu tüketemez (K50).
      const accountEmail = typeof body?.email === 'string' ? body.email : undefined;
      const limit = request.method === 'POST' || isCallback ? await limiter.beforeAuth(authEndpoint, request.ip, accountEmail) : 'ok';
      if (limit === 'limited') return sendError(reply, 429, 'rate_limited', 'too many requests');
      // Giriş: hak parola denetiminden önce atomik ayrılır, başarılı yanıtta geri verilir (K79).
      let signInSlots: string[] | null = [];
      if (request.method === 'POST' && authEndpoint === '/sign-in/email') {
        signInSlots = await limiter.reserveSignIn(request.ip, accountEmail);
        if (!signInSlots) return sendError(reply, 429, 'rate_limited', 'too many requests');
      }
      const headers = fromNodeHeaders(request.headers);
      // İstemcinin gönderdiği değerler ezilir: hız sınırı gerçek bağlantı adresine, e-posta dili doğrulanmış yola göre.
      headers.set(CLIENT_IP_HEADER, request.ip);
      headers.delete(MAIL_LOCALE_HEADER);
      headers.delete(MAIL_SUPPRESS_HEADER);
      // Hesap kovası dolu sıfırlama/doğrulama isteği: yanıt aynı kalır (K51), yalnız e-posta gönderilmez.
      if (limit === 'silent') headers.set(MAIL_SUPPRESS_HEADER, '1');
      if (locale === 'tr' || locale === 'en') headers.set(MAIL_LOCALE_HEADER, locale);
      // Yerel istek yukarıdaki denetimlerden geçti: Better Auth'un kendi köken denetimi için web kökeni yazılır,
      // ikinci adım durumu başlıktan çereze çevrilir (K153).
      let twoFactorCookie: string | undefined;
      if (request.native) {
        headers.set('origin', allowedOrigin);
        headers.delete(NATIVE_CLIENT_HEADER);
        headers.delete(TWO_FACTOR_HEADER);
        twoFactorCookie = (await auth.$context).createAuthCookie('two_factor').name;
        const challenge = challengeFrom(request.headers[TWO_FACTOR_HEADER]);
        if (challenge && authEndpoint.startsWith('/two-factor/verify-')) headers.set('cookie', `${twoFactorCookie}=${challenge}`);
      }
      const init: RequestInit = { method: request.method, headers };
      if (request.body !== undefined && request.method !== 'GET') init.body = JSON.stringify(request.body);
      const endpoint = url.pathname.replace(/\/+$/, '');
      let passwordUser: string | undefined;
      // Belirteç Better Auth'la birebir aynı kuralla çözülür (body.token || query.token). Kilit için belirteç
      // veya kullanıcı çözülemezse istek Better Auth'a hiç gitmez (kilitsiz geçiş yok).
      if (request.method === 'POST' && endpoint === `${AUTH_BASE_PATH}/reset-password`) {
        const queryTokens = url.searchParams.getAll('token');
        const token = body?.token || queryTokens[0];
        if (queryTokens.length > 1 || typeof token !== 'string' || token.length === 0 || token.length > 512) {
          return sendError(reply, 400, 'INVALID_TOKEN', 'invalid token');
        }
        const r = await lockPool.query<{ value: string }>(`select value from auth_verification where identifier = $1`, [`reset-password:${token}`]);
        passwordUser = r.rows[0]?.value;
        if (!passwordUser) return sendError(reply, 400, 'INVALID_TOKEN', 'invalid token');
      } else if (request.method === 'POST' && endpoint === `${AUTH_BASE_PATH}/change-password`) {
        passwordUser = (await auth.api.getSession({ headers: fromNodeHeaders(request.headers) }))?.user.id;
        if (!passwordUser) return sendError(reply, 401, 'unauthenticated', 'sign in required');
      }
      // Aynı Google durumuyla (state) eşzamanlı ikinci geri dönüş beklemeden reddedilir: kod bir kez değiş tokuş
      // edilir, en çok bir oturum açılır (K90). Sıradaki tekrar, durum kaydı silindiği için Better Auth'ta düşer.
      const googleState: GoogleRequestState = { releases: [] };
      // Mobil Google girişi de oturumu kullanıcının parola kilidi tutularak açar (K90, K209).
      const googleFlow = isCallback || (isSocial && request.native);
      if (isSocial && request.native) {
        const locks = await openLockSession();
        if (!locks) return sendError(reply, 409, 'concurrent_change', 'another password change is in progress; retry');
        googleState.locks = locks;
      }
      if (isCallback) {
        const busy = () => reply.status(302)
          .header('location', `${publicWebUrl}/${negotiateLocale(request.headers['accept-language'])}/sign-in?google=error&error=concurrent_change`).send();
        const locks = await openLockSession();
        if (!locks) return busy();
        googleState.locks = locks;
        const state = url.searchParams.get('state');
        let got = false;
        try {
          got = !state || await locks.tryLock(`accrora.oauth-state:${state}`);
        } finally {
          if (!got) await locks.close();
        }
        if (!got) return busy();
      }
      const run = () => withPasswordLock(passwordUser, async () => {
        const res = await auth.handler(new Request(url, init));
        if (passwordUser && res.status === 200 && endpoint === `${AUTH_BASE_PATH}/change-password`) {
          await invalidateResetTokens(db, passwordUser);
        }
        return res;
      });
      let response: Awaited<ReturnType<typeof run>>;
      try {
        response = googleFlow ? await googleRequest.run(googleState, run) : await run();
      } finally {
        // Geri dönüşte oturum açılırken alınan kullanıcı kilitleri ve durum kilidi yanıt hazır olunca bırakılır.
        for (const release of googleState.releases) await release();
        await googleState.locks?.close();
      }
      if (response === 'busy') return sendError(reply, 409, 'concurrent_change', 'another password change is in progress; retry');
      // Yalnız yanlış parola (401) hakkı tüketir; diğer her yanıtta ayrılan hak geri verilir.
      if (signInSlots.length && response.status !== 401) await limiter.releaseSignIn(signInSlots);
      // Başarılı parola sıfırlama hesabın giriş kilidini kaldırır (K79).
      if (response.status === 200 && passwordUser && endpoint === `${AUTH_BASE_PATH}/reset-password`) {
        const u = await lockPool.query<{ email: string }>(`select email from auth_user where id = $1`, [passwordUser]);
        if (u.rows[0]) await limiter.clearAccount(u.rows[0].email, request.ip);
      }
      // Hesabın var olup olmadığı yanıt süresinden anlaşılmasın.
      if (FLOORED_AUTH_PATHS.has(url.pathname.replace(/\/+$/, ''))) {
        const remaining = started + floorMs - performance.now();
        if (remaining > 0) await sleep(remaining);
      }
      reply.status(response.status);
      response.headers.forEach((value, key) => {
        // Belirteç başlığı yalnız yerel istemciye gider: tarayıcı betiği oturum belirtecini göremez (K153).
        if (key === 'set-cookie' || (!request.native && (key === 'set-auth-token' || key === 'access-control-expose-headers'))) return;
        reply.header(key, value);
      });
      const cookies = lastCookieWins(response.headers.getSetCookie());
      if (twoFactorCookie) {
        const challenge = cookieValue(cookies, twoFactorCookie);
        if (challenge) reply.header(TWO_FACTOR_HEADER, challenge);
      } else if (cookies.length) reply.header('set-cookie', cookies);
      return reply.send(response.body ? await response.text() : null);
    },
  });

  const platformGate = await registerPlatform(app, {
    db, auth, adminIds: options.platformAdminIds ?? [], publicWebUrl, limiter, scanner: options.scanner,
    mailConfigured: options.mailer instanceof SmtpMailer, commit: options.release ?? null,
    ...(options.platformLimits ? { limits: options.platformLimits } : {}),
  });
  await registerV1(app, {
    db, store: new AttachmentStore(options.attachmentsDir), quarantine: new QuarantineStore(options.quarantineDir),
    scanner: options.scanner, auth, mail, publicWebUrl, limiter, authSecret: options.authSecret,
    support: { gate: platformGate, release: options.release ?? null, ...(options.supportLimits ? { limits: options.supportLimits } : {}) },
    exportDb: exportDb.db,
    ...(options.exportLimits ? { exportLimits: options.exportLimits } : {}),
    ...(options.importLimits ? { importLimits: options.importLimits } : {}),
    ...(options.directoryLimits ? { directoryLimits: options.directoryLimits } : {}),
    countryPacks: packs,
    entitlementsEnforce: options.entitlementsEnforce === true,
  });
  registerPlatformSubscription(app, { db, gate: platformGate });
  return app;
}
