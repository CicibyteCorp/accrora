// Kimlik doğrulama: Better Auth (kendi sunucumuzda, kendi veritabanımızda).
// Organizasyon/üyelik/rol Better Auth eklentisiyle değil, kendi modülümüzle yönetilir (DECISIONS.md K20).
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { twoFactor } from 'better-auth/plugins/two-factor';
import { negotiateLocale, t } from '@accrora/i18n';
import type { Db } from './db/client.ts';
import * as schema from './db/schema.ts';
import { audit } from './audit.ts';
import type { Mailer } from './mail.ts';

/** API'ye gelen isteğin gerçek istemci adresi bu başlıkla Better Auth'a iletilir (dışarıdan gelen değer ezilir). */
export const CLIENT_IP_HEADER = 'x-accrora-client-ip';

/** Web uygulaması API'yi bu önekle yeniden yazar (apps/web/next.config.ts). */
export const PUBLIC_API_PREFIX = '/api';
export const AUTH_BASE_PATH = '/api/auth';

export interface AuthOptions {
  db: Db;
  mailer: Mailer;
  publicWebUrl: string;
  secret: string;
}

export function createAuth(options: AuthOptions) {
  const { db, mailer, publicWebUrl } = options;
  const secure = publicWebUrl.startsWith('https://');

  return betterAuth({
    appName: 'Accrora',
    baseURL: publicWebUrl,
    basePath: AUTH_BASE_PATH,
    secret: options.secret,
    trustedOrigins: [publicWebUrl],
    telemetry: { enabled: false },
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
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: false,
      autoSignInAfterVerification: false,
      expiresIn: 60 * 60 * 24,
      async sendVerificationEmail({ user, url }, request) {
        const locale = negotiateLocale(request?.headers.get('accept-language'));
        await mailer.send({
          to: user.email,
          subject: t(locale, 'mail.verify.subject'),
          text: t(locale, 'mail.verify.body', { name: user.name, url }),
        });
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
        '/two-factor/*': { window: 60, max: 5 },
      },
    },
    advanced: {
      useSecureCookies: secure,
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', secure },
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
