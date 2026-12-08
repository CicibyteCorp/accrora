import { buildApp } from './app.ts';
import { parseTrustProxy } from './client-ip.ts';
import { googleFromEnv } from './google.ts';
import { mailerFromEnv } from './mail.ts';
import { scannerFromEnv } from './malware.ts';
import { parsePlatformAdminIds } from './platform.ts';
import { parseEntitlementsEnforce } from './entitlements.ts';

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

// Platform paneli (K110, K113): yöneticiler yalnız bu değişkendeki hesap kimlikleri; boşsa panel kapalı. Bozuk giriş
// sunucuyu durdurur (ileti değeri yazmaz). Değerler günlüğe yazılmaz.
const platformAdminIds = Object.freeze(parsePlatformAdminIds(process.env.ACCRORA_PLATFORM_ADMIN_IDS));
// Yayın etiketi (compose: imaj etiketi = commit kısa özeti); biçim dışıysa gösterilmez.
const release = /^[0-9a-f]{7,40}$/.test(process.env.ACCRORA_RELEASE ?? '') ? process.env.ACCRORA_RELEASE! : null;

// Plan hakları (K212): yalnız açıkça 1/true ise zorlanır; varsayılan kapalı (yalnız ölçülür). Başka değer başlatmaz.
const entitlementsEnforce = parseEntitlementsEnforce(process.env.ACCRORA_ENTITLEMENTS_ENFORCE);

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
  platformAdminIds,
  release,
  entitlementsEnforce,
  ...(trustProxy ? { trustProxy } : {}),
});
await app.listen({ port, host });
