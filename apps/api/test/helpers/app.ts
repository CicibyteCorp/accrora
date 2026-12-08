import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { buildApp, mailServiceOf, type AppOptions } from '../../src/app.ts';
import { MailDeliveryError, MemoryMailer, type Mail, type Mailer } from '../../src/mail.ts';
import type { MailLimits } from '../../src/mail-service.ts';
import type { AuthLimits } from '../../src/rate-limit.ts';
import type { TestDatabase } from './db.ts';

export const PUBLIC_WEB_URL = 'http://web.accrora.test';

/** EICAR deneme dizesi (zararsız; antivirüs testleri için standart). Depoda parçalı tutulur. */
export const EICAR = ['X5O!P%@AP[4\\PZX54(P^)7CC)7}$', 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'].join('');

/** Test tarayıcısı: EICAR dizesini içeren her dosyayı zararlı sayar; `down = true` iken tarayıcıya ulaşılamaz. */
export class MemoryScanner {
  down = false;
  scanned = 0;
  async scan(data: Buffer): Promise<{ clean: true } | { clean: false; signature: string }> {
    this.scanned++;
    if (this.down) {
      const { ScannerUnavailableError } = await import('../../src/malware.ts');
      throw new ScannerUnavailableError('ECONNREFUSED');
    }
    return data.includes(EICAR) ? { clean: false, signature: 'Eicar-Test-Signature' } : { clean: true };
  }
}

/** Bellek içi kutu; `fail = true` iken gönderim, SMTP bağlantı hatası gibi başarısız olur. */
export class SwitchableMailer extends MemoryMailer {
  fail = false;
  override async send(mail: Mail): Promise<void> {
    if (this.fail) throw new MailDeliveryError('ECONNECTION');
    return super.send(mail);
  }
}

export interface TestApp {
  app: FastifyInstance;
  mailer: SwitchableMailer;
  /** Fiş deposu: her test uygulaması kendi geçici dizinini kullanır. */
  attachmentsDir: string;
  /** Zararlı bulunan yüklemelerin karantina dizini. */
  quarantineDir: string;
  scanner: MemoryScanner;
  /** captureLogs ile: uygulamanın yazdığı her günlük satırı. */
  logs: string[];
  /** Arka planda gönderilen e-postaların bitmesini bekler. */
  mailIdle(): Promise<void>;
  close(): Promise<void>;
}

export interface TestAppOptions {
  /** Bellek içi kutu yerine (ör. sahte SMTP sunucusuna bağlı SmtpMailer). */
  mailer?: Mailer;
  mailLimits?: Partial<MailLimits>;
  captureLogs?: boolean;
  /** Fastify trustProxy (yalnız IP/CIDR listesi). */
  trustProxy?: string[];
  /** Kimlik uç noktalarının IP/hesap sınırları (src/rate-limit.ts). */
  authLimits?: Partial<AuthLimits>;
  /** Bellek içi test tarayıcısı yerine (ör. sahte clamd'ye bağlı ClamdScanner). */
  scanner?: { scan(data: Buffer): Promise<{ clean: true } | { clean: false; signature: string }> };
  publicWebUrl?: string;
  /** Google ile giriş (yalnız sahte OIDC sağlayıcısıyla; helpers/fake-oidc.ts). */
  google?: AppOptions['google'];
  /** Platform yöneticilerinin hesap kimlikleri (ACCRORA_PLATFORM_ADMIN_IDS yerine). */
  platformAdminIds?: readonly string[];
  /** Platform paneli hız sınırları. */
  platformLimits?: AppOptions['platformLimits'];
  /** Destek talebi hız ve ek sınırları (src/support.ts). */
  supportLimits?: AppOptions['supportLimits'];
  /** Dışa aktarma sınırları (src/export.ts). */
  exportLimits?: AppOptions['exportLimits'];
  /** İçe aktarma sınırları (src/import.ts). */
  importLimits?: AppOptions['importLimits'];
  /** Muhasebeci/mali müşavir rehberi hız sınırları (src/directory.ts). */
  directoryLimits?: AppOptions['directoryLimits'];
  /** Ülke paketi kaydı (varsayılan: çekirdekteki paketler; testler sürüm geçişini sahte paketle sınar). */
  countryPacks?: AppOptions['countryPacks'];
  /** Plan haklarının zorlanması (ACCRORA_ENTITLEMENTS_ENFORCE yerine; varsayılan kapalı, K212). */
  entitlementsEnforce?: boolean;
}

export async function createTestApp(db: TestDatabase, options: TestAppOptions = {}): Promise<TestApp> {
  const mailer = new SwitchableMailer();
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error('BETTER_AUTH_SECRET tanımlı değil');
  const attachmentsDir = await mkdtemp(join(tmpdir(), 'accrora-attachments-'));
  const quarantineDir = await mkdtemp(join(tmpdir(), 'accrora-quarantine-'));
  const scanner = new MemoryScanner();
  const logs: string[] = [];
  const app = await buildApp({
    attachmentsDir,
    quarantineDir,
    scanner: options.scanner ?? scanner,
    databaseUrl: db.appUrl,
    mailer: options.mailer ?? mailer,
    publicWebUrl: options.publicWebUrl ?? PUBLIC_WEB_URL,
    authSecret: secret,
    ...(options.trustProxy ? { trustProxy: options.trustProxy } : {}),
    ...(options.authLimits ? { authLimits: options.authLimits } : {}),
    ...(options.mailLimits ? { mailLimits: options.mailLimits } : {}),
    ...(options.google ? { google: options.google } : {}),
    ...(options.platformAdminIds ? { platformAdminIds: options.platformAdminIds } : {}),
    ...(options.platformLimits ? { platformLimits: options.platformLimits } : {}),
    ...(options.supportLimits ? { supportLimits: options.supportLimits } : {}),
    ...(options.exportLimits ? { exportLimits: options.exportLimits } : {}),
    ...(options.importLimits ? { importLimits: options.importLimits } : {}),
    ...(options.directoryLimits ? { directoryLimits: options.directoryLimits } : {}),
    ...(options.countryPacks ? { countryPacks: options.countryPacks } : {}),
    ...(options.entitlementsEnforce !== undefined ? { entitlementsEnforce: options.entitlementsEnforce } : {}),
    ...(options.captureLogs ? { logStream: { write: (line: string) => { logs.push(line); } } } : {}),
  });
  return {
    app, mailer, attachmentsDir, quarantineDir, scanner, logs,
    mailIdle: () => mailServiceOf(app).idle(),
    close: async () => {
      await app.close();
      await rm(attachmentsDir, { recursive: true, force: true });
      await rm(quarantineDir, { recursive: true, force: true });
    },
  };
}

export class Session {
  cookie = '';
  readonly t: TestApp;
  readonly ip: string;
  constructor(t: TestApp, ip: string) {
    this.t = t;
    this.ip = ip;
  }

  async request(options: InjectOptions & { method: string; url: string }) {
    const headers: Record<string, string> = { origin: PUBLIC_WEB_URL, ...(options.headers as Record<string, string>) };
    if (this.cookie) headers.cookie = this.cookie;
    const response = await this.t.app.inject({ ...options, headers, remoteAddress: this.ip });
    const setCookie = response.headers['set-cookie'];
    const list = setCookie === undefined ? [] : Array.isArray(setCookie) ? setCookie : [setCookie];
    for (const c of list) {
      const pair = c.split(';')[0]!;
      const [name] = pair.split('=');
      const rest = this.cookie.split('; ').filter((p) => p && !p.startsWith(`${name}=`));
      const expired = /max-age=0/i.test(c) || pair.endsWith('=');
      this.cookie = [...rest, ...(expired ? [] : [pair])].join('; ');
    }
    return response;
  }

  get(url: string) {
    return this.request({ method: 'GET', url });
  }
  post(url: string, payload?: unknown) {
    return this.request({ method: 'POST', url, ...(payload === undefined ? {} : { payload: payload as object }) });
  }
  patch(url: string, payload: unknown) {
    return this.request({ method: 'PATCH', url, payload: payload as object });
  }
  put(url: string, payload: unknown) {
    return this.request({ method: 'PUT', url, payload: payload as object });
  }
  upload(url: string, body: Buffer, fileName: string) {
    return this.request({
      method: 'POST', url, payload: body,
      headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(fileName) },
    });
  }
  delete(url: string) {
    return this.request({ method: 'DELETE', url });
  }
}

let ipCounter = 10;
export const nextIp = () => `10.0.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

/** Arka plandaki gönderimler bittikten sonra adrese giden son e-posta. */
export async function lastMailTo(t: TestApp, to: string): Promise<Mail> {
  await t.mailIdle();
  const mail = t.mailer.sent.filter((m) => m.to === to).at(-1);
  if (!mail) throw new Error(`no mail to ${to}`);
  return mail;
}

export async function mailsTo(t: TestApp, to: string): Promise<Mail[]> {
  await t.mailIdle();
  return t.mailer.sent.filter((m) => m.to === to);
}

/** E-postadaki bağlantıyı API'nin iç yoluna çevirir (/api öneki web'in yeniden yazımıdır). */
export function linkPath(mail: Mail, contains: string): string {
  const link = mail.text.match(/https?:\/\/\S+/g)?.find((l) => l.includes(contains));
  if (!link) throw new Error(`no link containing ${contains}`);
  const url = new URL(link);
  return url.pathname.replace(/^\/api/, '') + url.search;
}

export function tokenFrom(mail: Mail): string {
  const link = mail.text.match(/https?:\/\/\S+/g)?.find((l) => l.includes('token='));
  if (!link) throw new Error('no token link');
  // Davet bağlantısı belirteci parçada taşır (#token=, K151); diğerleri sorgu dizesinde.
  const url = new URL(link);
  return url.searchParams.get('token') ?? new URLSearchParams(url.hash.slice(1)).get('token')!;
}

export const PASSWORD = 'correct horse battery staple 42';

/** Doğrulama belirteci: yeni bağlantıda parçada (#token=), eski biçimde sorguda (K114). */
export function verifyTokenFrom(mail: Mail): string {
  const link = mail.text.match(/https?:\/\/\S+/g)?.find((l) => l.includes('verify-email'));
  if (!link) throw new Error('no verification link');
  const u = new URL(link);
  const token = new URLSearchParams(u.hash.slice(1)).get('token') ?? u.searchParams.get('token');
  if (!token) throw new Error('no verification token');
  return token;
}

/** Bağlantı tek başına doğrulamaz: belirteç + kayıtta seçilen parola (K114). */
export function verifyEmail(s: Session, mail: Mail, password = PASSWORD) {
  return s.post('/auth/verify-email', { token: verifyTokenFrom(mail), password });
}

/** Kayıt olur, e-postayı doğrular ve giriş yapar. */
export async function signUp(t: TestApp, email: string, name = email.split('@')[0]!): Promise<Session> {
  const s = new Session(t, nextIp());
  const r = await s.post('/auth/sign-up/email', { email, password: PASSWORD, name });
  if (r.statusCode !== 200) throw new Error(`sign-up ${r.statusCode} ${r.body}`);
  const v = await verifyEmail(s, await lastMailTo(t, email));
  if (v.statusCode !== 200) throw new Error(`verify ${v.statusCode} ${v.body}`);
  const i = await s.post('/auth/sign-in/email', { email, password: PASSWORD });
  if (i.statusCode !== 200) throw new Error(`sign-in ${i.statusCode} ${i.body}`);
  return s;
}

export async function createOrganization(s: Session, displayName: string): Promise<string> {
  const r = await s.post('/v1/organizations', { displayName, baseCurrency: 'USD', locale: 'en', timezone: 'UTC' });
  if (r.statusCode !== 201) throw new Error(`create org ${r.statusCode} ${r.body}`);
  return r.json().id;
}
