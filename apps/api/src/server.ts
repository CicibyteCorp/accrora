import { buildApp } from './app.ts';
import { parseTrustProxy } from './client-ip.ts';
import { googleFromEnv } from './google.ts';
import { mailerFromEnv } from './mail.ts';
import { scannerFromEnv } from './malware.ts';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

const port = Number(process.env.PORT ?? 8061);
const host = process.env.HOST ?? '127.0.0.1';
// Yalnız kenar vekilinin IP/CIDR listesi (K70); `true` veya ad reddedilir, sunucu başlamaz.
const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
// Zararlı yazılım taraması (K74): production'da CLAMD_HOST zorunlu; kapatma yalnız açık NODE_ENV=test/development ile.
const scanner = scannerFromEnv(process.env);
// Google ile giriş (K86): iki değişken de varsa açık, yalnız biri varsa başlamaz, hiçbiri yoksa kapalı.
const google = googleFromEnv(process.env);

let app: Awaited<ReturnType<typeof buildApp>> | undefined;
// E-posta: SMTP ayarları tam → SMTP; kısmi → başlamaz; yok → production dışında gönderim kapalı (K24).
// ACCRORA_MAIL_OUTBOX_DIR yalnız geliştirme/uçtan uca test içindir; üretimde FileOutboxMailer kurulmaz (K49).
const mailer = mailerFromEnv(process.env, (message) => app?.log.warn(message));
app = await buildApp({
  databaseUrl: required('DATABASE_URL'),
  publicWebUrl: required('PUBLIC_WEB_URL'),
  authSecret: required('BETTER_AUTH_SECRET'),
  attachmentsDir: required('ACCRORA_ATTACHMENTS_DIR'),
  quarantineDir: required('ACCRORA_QUARANTINE_DIR'),
  scanner,
  mailer,
  logger: true,
  google,
  ...(trustProxy ? { trustProxy } : {}),
});
await app.listen({ port, host });
