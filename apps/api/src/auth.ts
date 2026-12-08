// Kimlik doğrulama: Better Auth (kendi sunucumuzda, kendi veritabanımızda).
// Organizasyon/üyelik/rol Better Auth eklentisiyle değil, kendi modülümüzle yönetilir (DECISIONS.md K20).
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { betterAuth, type BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { deleteSessionCookie } from 'better-auth/cookies';
import { generateRandomString } from 'better-auth/crypto';
import { sql } from 'drizzle-orm';
import { EMAIL_VERIFICATION_TTL_SECONDS } from '@accrora/core';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { bearer } from 'better-auth/plugins/bearer';
import { twoFactor } from 'better-auth/plugins/two-factor';
import type { FastifyBaseLogger } from 'fastify';
import { isLocale, negotiateLocale, type Locale } from '@accrora/i18n';
import type { Db } from './db/client.ts';
import * as schema from './db/schema.ts';
import { audit } from './audit.ts';
import { googleProvider, type GoogleClaims, type GoogleSignInConfig } from './google.ts';
import { isPlainAddress } from './mail.ts';
import { resetMail, verificationMail } from './mail-content.ts';
import type { MailService } from './mail-service.ts';

/** API'ye gelen isteğin gerçek istemci adresi bu başlıkla Better Auth'a iletilir (dışarıdan gelen değer ezilir). */
export const CLIENT_IP_HEADER = 'x-accrora-client-ip';
/** E-posta dili: doğrulanmış yönlendirme yolunun dil öneki (dışarıdan gelen değer silinir). */
export const MAIL_LOCALE_HEADER = 'x-accrora-mail-locale';

/** Sunucunun koyduğu iç başlık: hesap kovası dolu isteklerde e-posta gönderilmez (istemciden gelen değer silinir). */
export const MAIL_SUPPRESS_HEADER = 'x-accrora-mail-suppress';

/** https kökte kimlik çerezlerinin adı `__Host-accrora.<çerez>` olur (K73). */
export const HOST_COOKIE_PREFIX = '__Host-accrora';

/** Parola sıfırlama belirtecinin ömrü (saniye). */
export const RESET_TOKEN_TTL_SECONDS = 30 * 60;

/** Web uygulaması API'yi bu önekle yeniden yazar (apps/web/next.config.ts). */
export const PUBLIC_API_PREFIX = '/api';
export const AUTH_BASE_PATH = '/api/auth';

export interface AuthOptions {
  db: Db;
  mail: MailService;
  log: FastifyBaseLogger;
  publicWebUrl: string;
  secret: string;
  /** Google ile giriş; yoksa kapalı (K86). */
  google?: GoogleSignInConfig | null;
  /**
   * Kullanıcı başına parola kilidini (app.ts withPasswordLock ile aynı anahtar) dener; alınırsa bırakma işlevi,
   * doluysa null. Google geri dönüşünde oturum açılırken tutulur: eşzamanlı parola sıfırlamasıyla yarışmaz (K90).
   */
  tryUserLock?: (userId: string) => Promise<(() => Promise<void>) | null>;
}

/** Google geri dönüşü isteğinin bağlamı (app.ts doldurur): doğrulanmış e-posta ve tutulan kullanıcı kilitleri. */
export interface GoogleRequestState {
  email?: string;
  releases: (() => Promise<void>)[];
  /** İsteğin tek kilit bağlantısı (app.ts openLockSession): durum ve kullanıcı kilidi aynı bağlantıda. */
  locks?: { tryLock(key: string): Promise<boolean>; close(): Promise<void> };
}
export const googleRequest = new AsyncLocalStorage<GoogleRequestState>();

/** 2FA eklentisinin ikinci adım çerezi (better-auth/plugins/two-factor TWO_FACTOR_COOKIE_NAME). */
const TWO_FACTOR_COOKIE = 'two_factor';
const TWO_FACTOR_COOKIE_MAX_AGE = 600;
/** Girişin ikinci adımını tamamlayan uçlar ve kanıtta yazılan yöntem (K110). */
const SECOND_FACTOR_PATHS: Readonly<Record<string, 'totp' | 'backup_code'>> = {
  '/two-factor/verify-totp': 'totp',
  '/two-factor/verify-backup-code': 'backup_code',
};

/** Better Auth'un veritabanı kancasına verdiği uç bağlamının burada kullanılan kısmı. */
interface HookContext {
  path?: string;
  context?: {
    session?: unknown;
    secret: string;
    createAuthCookie(name: string): { name: string };
  };
  getSignedCookie?(name: string, secret: string): Promise<string | null | false | undefined>;
}

/**
 * Oturumun girişte ikinci adımı geçtiğinin kanıtı (K110). Better Auth 2FA eklentisi /two-factor/verify-totp ve
 * /two-factor/verify-backup-code isteğini iki dalda işler: (a) **giriş dalı:** istekte oturum yok, imzalı `two_factor`
 * çerezi (parola veya Google adımından sonra kurulan ikinci adım durumu) var; kod doğruysa yeni oturum açılır;
 * (b) **kurulum dalı:** istekte zaten bir oturum var (2FA'yı açma onayı); eklenti yeni bir oturum açar ama bu oturum
 * girişte ikinci adımdan geçmemiştir. Kanıt yalnız (a)'da yazılır: yol eşleşir, istek bağlamında oturum yoktur
 * (eklentinin kendi dal seçimiyle aynı bilgi: ctx.context.session) ve istekte imzası doğru `two_factor` çerezi
 * vardır. Veritabanı ayrıca oturumun yeni (≤ 2 dk) ve kullanıcının 2FA'sının açık olmasını ister (0020).
 */
async function markSecondFactor(db: Db, sessionId: string, ctx: HookContext | null | undefined): Promise<void> {
  const method = ctx?.path ? SECOND_FACTOR_PATHS[ctx.path] : undefined;
  if (!method || !ctx?.context || !ctx.getSignedCookie) return;
  if (ctx.context.session) return;
  const challenge = await ctx.getSignedCookie(ctx.context.createAuthCookie(TWO_FACTOR_COOKIE).name, ctx.context.secret);
  if (!challenge) return;
  await db.execute(sql`select app.platform_mark_second_factor(${sessionId}, ${method})`);
}
const OAUTH_CALLBACK_PATH = '/callback/:id';
/** Better Auth'un sosyal giriş yolu; mobilde id_token ile oturum burada açılır (K209). */
const SOCIAL_SIGN_IN_PATH = '/sign-in/social';
/** Google oturumu açan yollar: web geri dönüşü ve mobil id_token girişi. */
const GOOGLE_SESSION_PATHS: ReadonlySet<string> = new Set([OAUTH_CALLBACK_PATH, SOCIAL_SIGN_IN_PATH]);

/** Mobil Google nonce'unun ömrü: Credential Manager penceresi için yeter, sonra işe yaramaz (K209). */
export const GOOGLE_NONCE_TTL_SECONDS = 10 * 60;
const nonceIdentifier = (nonce: string) => `google-nonce:${createHash('sha256').update(nonce).digest('base64url')}`;

/** Tek kullanımlık nonce verir; veritabanında yalnız özeti durur (K209). */
export async function issueGoogleNonce(db: Db): Promise<string> {
  const nonce = randomBytes(32).toString('base64url');
  await db.execute(sql`insert into auth_verification (id, identifier, value, expires_at, created_at, updated_at)
    values (${randomUUID()}, ${nonceIdentifier(nonce)}, 'google-native', now() + make_interval(secs => ${GOOGLE_NONCE_TTL_SECONDS}), now(), now())`);
  return nonce;
}

/** Nonce'u atomik tüketir: yalnız var, süresi geçmemiş ve ilk kullanımsa true. */
async function consumeGoogleNonce(db: Db, nonce: string): Promise<boolean> {
  const r = await db.execute(sql`delete from auth_verification
    where identifier = ${nonceIdentifier(nonce)} and value = 'google-native' and expires_at > now() returning id`);
  return r.rows.length === 1;
}

/** Better Auth'un yönlendirme hatasındaki (APIError FOUND) Location değeri. */
function locationOf(returned: unknown): string | undefined {
  const headers = (returned as { headers?: unknown } | undefined)?.headers;
  if (!headers) return undefined;
  if (headers instanceof Headers) return headers.get('location') ?? undefined;
  const h = headers as Record<string, string | undefined>;
  return h.location ?? h.Location;
}

/**
 * Google geri dönüşünü sıkılaştıran eklenti:
 *  - sağlayıcı listesi yalnız bizim Google sağlayıcımız (google.ts);
 *  - **2FA atlanamaz (K89):** Better Auth sosyal girişte 2FA'yı kendisi zorlamaz. Geri dönüş 2FA'lı bir
 *    kullanıcıya oturum açtıysa oturum silinir, çerezi geçersiz kılınır ve 2FA eklentisinin ikinci adım durumu
 *    (two_factor çerezi + doğrulama kaydı) kurulur; kullanıcı web giriş sayfasının kod adımına yönlenir;
 *  - denetim kayıtları: Google ile giriş ve reddedilen bağlama.
 */
function googlePlugin(options: { db: Db; publicWebUrl: string; google: GoogleSignInConfig }): BetterAuthPlugin {
  const { db, publicWebUrl } = options;
  const provider = googleProvider(options.google, (claims: GoogleClaims) => {
    const state = googleRequest.getStore();
    if (state && typeof claims.email === 'string') state.email = claims.email.toLowerCase();
  }, (nonce) => consumeGoogleNonce(db, nonce));
  return {
    id: 'accrora-google',
    init() {
      return { context: { socialProviders: [provider as never] } };
    },
    hooks: {
      after: [{
        matcher: (ctx) => GOOGLE_SESSION_PATHS.has(ctx.path ?? ''),
        handler: createAuthMiddleware(async (ctx) => {
          const data = ctx.context.newSession;
          const native = ctx.path === SOCIAL_SIGN_IN_PATH;
          const location = native ? undefined : locationOf(ctx.context.returned);
          if (!data) {
            const error = location ? new URL(location, publicWebUrl).searchParams.get('error') : null;
            const returned = ctx.context.returned as { body?: { message?: unknown } } | undefined;
            const refused = native ? returned instanceof APIError && returned.body?.message === 'account not linked' : error === 'account_not_linked';
            const email = googleRequest.getStore()?.email;
            if (refused && email) {
              const u = await db.execute<{ id: string }>(sql`select id from auth_user where email = ${email}`);
              if (u.rows[0]) {
                await audit(db, { tenantId: null, actorUserId: null, action: 'auth.google_link_refused', targetType: 'user', targetId: u.rows[0].id, metadata: { reason: 'local_email_unverified' } });
              }
            }
            return;
          }
          const user = data.user as typeof data.user & { twoFactorEnabled?: boolean | null };
          const twoFactor = user.twoFactorEnabled === true;
          await audit(db, {
            tenantId: null, actorUserId: user.id, action: 'auth.google_signed_in', targetType: 'user', targetId: user.id,
            metadata: { twoFactor: twoFactor ? 'required' : 'not_enabled', ...(native ? { client: 'native' } : {}) },
            ipAddress: data.session.ipAddress ?? null, userAgent: data.session.userAgent ?? null,
          });
          if (!twoFactor) return;
          // Oturum açılmaz: 2FA eklentisinin e-posta/parola girişindeki ikinci adımın aynısı kurulur.
          deleteSessionCookie(ctx, true);
          await ctx.context.internalAdapter.deleteSession(data.session.token);
          ctx.context.setNewSession(null);
          const cookie = ctx.context.createAuthCookie(TWO_FACTOR_COOKIE, { maxAge: TWO_FACTOR_COOKIE_MAX_AGE });
          const identifier = `2fa-${generateRandomString(20)}`;
          const expiresAt = new Date(Date.now() + TWO_FACTOR_COOKIE_MAX_AGE * 1000);
          await ctx.context.internalAdapter.createVerificationValue({ value: user.id, identifier, expiresAt });
          await ctx.context.internalAdapter.createVerificationValue({ value: '0', identifier: `2fa-attempts-${identifier}`, expiresAt });
          await ctx.setSignedCookie(cookie.name, identifier, ctx.context.secret, cookie.attributes);
          // Mobil: e-posta/parola girişindeki 2FA yanıtının aynısı; durum app.ts'te x-accrora-2fa başlığına çevrilir.
          if (native) return ctx.json({ twoFactorRedirect: true, twoFactorMethods: ['totp'] });
          // İkinci adımdan sonra gidilecek yer: Better Auth'un yönlendireceği site içi yol.
          let next = '/tr/organizations';
          if (location) {
            const target = new URL(location, publicWebUrl);
            if (target.origin === new URL(publicWebUrl).origin) next = `${target.pathname}${target.search}`;
          }
          const locale = next.split('/')[1] === 'en' ? 'en' : 'tr';
          throw ctx.redirect(`${publicWebUrl}/${locale}/sign-in?twoFactor=1&next=${encodeURIComponent(next)}`);
        }),
      }],
    },
  };
}

/** Google kimliğinin kabul kuralları (K88): yalnız doğrulanmış, düz ASCII, küçük harfli adres. */
async function validateGoogleUser(
  { user, source }: { user: { email?: string | null; emailVerified?: unknown }; source: { method: string; action: string; oauth?: { providerId: string } | undefined } },
): Promise<{ error: string; errorDescription?: string } | void> {
  if (source.method !== 'oauth') return;
  if (source.oauth?.providerId !== 'google') return { error: 'provider_not_allowed' };
  if (user.emailVerified !== true) return { error: 'email_not_verified', errorDescription: 'the Google email address is not verified' };
  if (source.action === 'sign-in') return;
  const email = user.email ?? '';
  if (!isPlainAddress(email) || email !== email.toLowerCase()) return { error: 'invalid_email', errorDescription: 'this email address cannot be used' };
}

/** Better Auth günlük iletilerinden e-posta adresleri ve bağlantılar maskelenir; ek bağımsız değişkenler yazılmaz. */
function maskLogMessage(message: string): string {
  return String(message)
    .replace(/[^\s@"'<>]+@[^\s@"'<>]+/g, '[email]')
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[url]')
    .slice(0, 300);
}

/**
 * Kullanıcının bekleyen tüm parola sıfırlama belirteçlerini geçersiz kılar (süreleri geçmişe çekilir;
 * satır silinmez). Başarılı sıfırlamada ve parola değişiminde çağrılır.
 */
export async function invalidateResetTokens(db: Db, userId: string): Promise<void> {
  await db.execute(sql`update auth_verification set expires_at = now() - interval '1 second'
    where identifier like 'reset-password:%' and value = ${userId} and expires_at > now()`);
}

function mailLocale(request: Request | undefined): Locale {
  const fromRedirect = request?.headers.get(MAIL_LOCALE_HEADER);
  if (isLocale(fromRedirect)) return fromRedirect;
  return negotiateLocale(request?.headers.get('accept-language'));
}

/** Doğrulama belirtecinin ömrü (K114). */
export const VERIFY_TOKEN_TTL_SECONDS = EMAIL_VERIFICATION_TTL_SECONDS;

export function createAuth(options: AuthOptions) {
  const { db, mail, log, publicWebUrl } = options;
  const secure = publicWebUrl.startsWith('https://');
  const google = options.google ?? null;
  const tryUserLock = options.tryUserLock;
  const tokenFields = ['accessToken', 'refreshToken', 'idToken', 'accessTokenExpiresAt', 'refreshTokenExpiresAt'] as const;
  /** Google'ın belirteçleri saklanmaz (K87): sosyal hesap satırında belirteç alanları her zaman boş. */
  const withoutTokens = <T extends Record<string, unknown>>(data: T, all: boolean): T => {
    const out: Record<string, unknown> = { ...data };
    for (const f of tokenFields) if (all || f in out) out[f] = null;
    return out as T;
  };

  return betterAuth({
    appName: 'Accrora',
    baseURL: publicWebUrl,
    basePath: AUTH_BASE_PATH,
    secret: options.secret,
    trustedOrigins: [publicWebUrl],
    telemetry: { enabled: false },
    logger: {
      level: 'warn',
      log: (level, message) => {
        const text = maskLogMessage(message);
        if (level === 'error') log.error({ component: 'auth' }, text);
        else log.warn({ component: 'auth' }, text);
      },
    },
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: schema.authUser,
        session: schema.authSession,
        account: schema.authAccount,
        verification: schema.authVerification,
        twoFactor: schema.authTwoFactor,
        rateLimit: schema.authRateLimit,
      },
    }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 12,
      maxPasswordLength: 256,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: RESET_TOKEN_TTL_SECONDS,
      // Bağlantı doğrudan web sıfırlama sayfasına gider; belirteç parçada (#) durur, sunucu günlüğüne
      // ve Referer'a düşmez. E-posta arka planda gönderilir: yanıt süresi hesabın varlığını göstermez.
      async sendResetPassword({ user, token }, request) {
        if (request?.headers.get(MAIL_SUPPRESS_HEADER) === '1') return;
        const locale = mailLocale(request);
        const url = `${publicWebUrl}/${locale}/reset-password#token=${encodeURIComponent(token)}`;
        // Google açıkken iletide yalnız Google ile giren hesaplar için bir satır daha (herkese aynı ileti; K91).
        mail.enqueue('password_reset', resetMail(locale, { to: user.email, name: user.name, url, google: !!google }));
      },
      async onPasswordReset({ user }) {
        await invalidateResetTokens(db, user.id);
        await audit(db, { tenantId: null, actorUserId: user.id, action: 'auth.password_reset', targetType: 'user', targetId: user.id });
        // Tamamlanan sıfırlama posta kutusunun denetimini kanıtlar: e-posta doğrulanır (K114). Bağlantıyı açan
        // gerçek sahip, saldırganın seçtiği parolayı bilmeden hesabı böyle alır; sıfırlama tüm oturumları kapatır.
        const verified = await db.execute(sql`update auth_user set email_verified = true, updated_at = now()
          where id = ${user.id} and email_verified = false returning id`);
        if (verified.rows.length) {
          await audit(db, { tenantId: null, actorUserId: user.id, action: 'auth.email_verified', targetType: 'user', targetId: user.id, metadata: { via: 'password_reset' } });
        }
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: false,
      autoSignInAfterVerification: false,
      // Kısa ömürlü (1 saat); yeniden gönderme yolu açık (K54). Tek kullanımlık: doğrulama yalnız doğrulanmamış
      // hesapta olur, ondan sonra hesabın her belirteci reddedilir (K114).
      expiresIn: VERIFY_TOKEN_TTL_SECONDS,
      // Arka planda: gönderim hatası kaydı yarım bırakmaz (kullanıcı oluşur, yeniden gönderme yolu açıktır)
      // ve yanıt süresi SMTP'ye bağlı olmaz. Bağlantı Better Auth'un GET ucuna değil web parola sayfasına gider;
      // belirteç parçada (#) durur: sunucu günlüğüne, vekile ve Referer'a düşmez (K114).
      async sendVerificationEmail({ user, token }, request) {
        if (request?.headers.get(MAIL_SUPPRESS_HEADER) === '1') return;
        const locale = mailLocale(request);
        const url = `${publicWebUrl}/${locale}/verify-email#token=${encodeURIComponent(token)}`;
        mail.enqueue('verification', verificationMail(locale, { to: user.email, name: user.name, url }));
      },
    },
    // Google ile giriş (K86–K93): yalnız doğrulanmış e-posta; bağlama yalnız iki tarafta da doğrulanmış aynı
    // adresle (requireLocalEmailVerified, varsayılan); bağlı hesapta her girişte belirteç yazılmaz.
    // Kullanıcı türü (K156): kayıt formunda seçilir; değer app.ts'te üç değerle sınırlanır. Yetki vermez.
    user: { validateUserInfo: validateGoogleUser, additionalFields: { accountType: { type: 'string', required: false, input: true } } },
    account: {
      updateAccountOnSignIn: false,
      accountLinking: { enabled: true, requireLocalEmailVerified: true, allowDifferentEmails: false, updateUserInfoOnLink: false },
    },
    // Durumu çözülemeyen geri dönüş hataları (ör. durum yok) Better Auth'un kendi hata sayfasına değil web giriş
    // sayfasına gider; web dil önekini ekler.
    onAPIError: { errorURL: `${publicWebUrl}/sign-in?google=error` },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      // Çerez önbelleği kapalı: iptal edilen oturum her istekte veritabanından denetlenir.
      cookieCache: { enabled: false },
    },
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/email': { window: 60, max: 5 },
        '/sign-up/email': { window: 60, max: 5 },
        '/send-verification-email': { window: 60, max: 3 },
        '/request-password-reset': { window: 60, max: 3 },
        '/reset-password': { window: 60, max: 5 },
        '/reset-password/*': { window: 60, max: 5 },
        '/two-factor/*': { window: 60, max: 5 },
        '/sign-in/social': { window: 60, max: 10 },
        '/callback/*': { window: 60, max: 10 },
      },
    },
    // https kökte (üretim) tüm kimlik çerezleri `__Host-` önekli: Secure, Path=/, Domain yok (K73). Better Auth
    // yalnız `__Secure-` ekleyebildiği için kendi öneki kapatılır ve ad önekle verilir; Secure özniteliği açıkça
    // konur. Alan adı (crossSubDomainCookies) hiç kullanılmaz. http'de (geliştirme/hazırlık) adlar değişmez.
    advanced: {
      useSecureCookies: false,
      ...(secure ? { cookiePrefix: HOST_COOKIE_PREFIX } : {}),
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', secure, path: '/' },
    },
    // Sıra önemli: Google eklentisinin geri dönüş kancası 2FA eklentisinden bağımsızdır (2FA eklentisi yalnız
    // /sign-in/email gibi yolları eşler).
    // bearer EN SONDA: 2FA oturum çerezini geri aldıktan sonra bakar, ikinci adımdan önce belirteç vermez (K153).
    // requireSignature: yalnız imzalı belirteç; veritabanındaki veya yanıt gövdesindeki ham değer işe yaramaz.
    plugins: [twoFactor({ issuer: 'Accrora' }), ...(google ? [googlePlugin({ db, publicWebUrl, google })] : []), bearer({ requireSignature: true })],
    databaseHooks: {
      account: {
        create: {
          async before(account) {
            return { data: withoutTokens(account, account.providerId !== 'credential') };
          },
          async after(account) {
            if (account.providerId !== 'google') return;
            const others = await db.execute<{ n: number }>(sql`select count(*)::int as n from auth_account where user_id = ${account.userId} and id <> ${account.id}`);
            const linked = (others.rows[0]?.n ?? 0) > 0;
            await audit(db, {
              tenantId: null, actorUserId: account.userId, action: linked ? 'auth.google_linked' : 'auth.google_signed_up',
              targetType: 'user', targetId: account.userId, metadata: { provider: 'google' },
            });
          },
        },
        update: {
          async before(data) {
            return { data: withoutTokens(data, false) };
          },
        },
      },
      user: {
        create: {
          async after(user) {
            await audit(db, { tenantId: null, actorUserId: user.id, action: 'auth.user_created', targetType: 'user', targetId: user.id });
          },
        },
      },
      session: {
        create: {
          // Google geri dönüşünde (ve mobil Google girişinde) oturum, kullanıcının parola kilidi tutularak açılır; kilit isteğin sonunda bırakılır
          // (app.ts). Aynı anda süren bir parola sıfırlaması varsa giriş reddedilir: sıfırlamanın kapattığı
          // oturumların arasından yeni bir oturum sızamaz (K90).
          async before(session, ctx) {
            if (!GOOGLE_SESSION_PATHS.has(ctx?.path ?? '') || !tryUserLock) return;
            const state = googleRequest.getStore();
            const release = await tryUserLock(session.userId);
            if (!release) throw new APIError('CONFLICT', { code: 'concurrent_change', message: 'another password change is in progress; retry' });
            if (state) state.releases.push(release);
            else await release();
          },
          async after(session, ctx) {
            await audit(db, {
              tenantId: null,
              actorUserId: session.userId,
              action: 'auth.session_created',
              targetType: 'session',
              targetId: session.id,
              ipAddress: session.ipAddress ?? null,
              userAgent: session.userAgent ?? null,
            });
            await markSecondFactor(db, session.id, ctx as unknown as HookContext | null);
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
