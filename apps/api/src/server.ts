import { buildApp } from './app.ts';
import { mailerFromEnv } from './mail.ts';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

const port = Number(process.env.PORT ?? 8061);
const host = process.env.HOST ?? '127.0.0.1';
const trustProxy = process.env.TRUST_PROXY;

let app: Awaited<ReturnType<typeof buildApp>> | undefined;
// E-posta: SMTP ayarları tam → SMTP; kısmi → başlamaz; yok → production dışında gönderim kapalı (K24).
// ACCRORA_MAIL_OUTBOX_DIR yalnız geliştirme/uçtan uca test içindir; üretimde FileOutboxMailer kurulmaz (K49).
const mailer = mailerFromEnv(process.env, (message) => app?.log.warn(message));
app = await buildApp({
  databaseUrl: required('DATABASE_URL'),
  publicWebUrl: required('PUBLIC_WEB_URL'),
  authSecret: required('BETTER_AUTH_SECRET'),
  attachmentsDir: required('ACCRORA_ATTACHMENTS_DIR'),
  mailer,
  logger: true,
  ...(trustProxy ? { trustProxy: trustProxy === 'true' ? true : trustProxy.split(',') } : {}),
});
await app.listen({ port, host });
