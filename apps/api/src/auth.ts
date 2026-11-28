// Kimlik doğrulama: Better Auth (kendi sunucumuzda, kendi veritabanımızda).
// Organizasyon/üyelik/rol Better Auth eklentisiyle değil, kendi modülümüzle yönetilir (DECISIONS.md K20).
import { betterAuth } from 'better-auth';
import { sql } from 'drizzle-orm';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { twoFactor } from 'better-auth/plugins/two-factor';
import type { FastifyBaseLogger } from 'fastify';
import { isLocale, negotiateLocale, type Locale } from '@accrora/i18n';
import type { Db } from './db/client.ts';
import * as schema from './db/schema.ts';
import { audit } from './audit.ts';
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

export function createAuth(options: AuthOptions) {
  const { db, mail, log, publicWebUrl } = options;
  const secure = publicWebUrl.startsWith('https://');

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
        mail.enqueue('password_reset', resetMail(locale, { to: user.email, name: user.name, url }));
      },
      async onPasswordReset({ user }) {
        await invalidateResetTokens(db, user.id);
        await audit(db, { tenantId: null, actorUserId: user.id, action: 'auth.password_reset', targetType: 'user', targetId: user.id });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: false,
      autoSignInAfterVerification: false,
      expiresIn: 60 * 60 * 24,
      // Arka planda: gönderim hatası kaydı yarım bırakmaz (kullanıcı oluşur, yeniden gönderme yolu açıktır)
      // ve yanıt süresi SMTP'ye bağlı olmaz.
      async sendVerificationEmail({ user, url }, request) {
        if (request?.headers.get(MAIL_SUPPRESS_HEADER) === '1') return;
        const locale = mailLocale(request);
        mail.enqueue('verification', verificationMail(locale, { to: user.email, name: user.name, url }));
      },
    },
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
    plugins: [twoFactor({ issuer: 'Accrora' })],
    databaseHooks: {
      user: {
        create: {
          async after(user) {
            await audit(db, { tenantId: null, actorUserId: user.id, action: 'auth.user_created', targetType: 'user', targetId: user.id });
          },
        },
      },
      session: {
        create: {
          async after(session) {
            await audit(db, {
              tenantId: null,
              actorUserId: session.userId,
              action: 'auth.session_created',
              targetType: 'session',
              targetId: session.id,
              ipAddress: session.ipAddress ?? null,
              userAgent: session.userAgent ?? null,
            });
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
