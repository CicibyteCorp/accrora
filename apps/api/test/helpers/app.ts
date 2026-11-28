import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { buildApp } from '../../src/app.ts';
import { MemoryMailer, type Mail } from '../../src/mail.ts';
import type { TestDatabase } from './db.ts';

export const PUBLIC_WEB_URL = 'http://web.accrora.test';

export interface TestApp {
  app: FastifyInstance;
  mailer: MemoryMailer;
  /** Fiş deposu: her test uygulaması kendi geçici dizinini kullanır. */
  attachmentsDir: string;
  close(): Promise<void>;
}

export async function createTestApp(db: TestDatabase): Promise<TestApp> {
  const mailer = new MemoryMailer();
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error('BETTER_AUTH_SECRET tanımlı değil');
  const attachmentsDir = await mkdtemp(join(tmpdir(), 'accrora-attachments-'));
  const app = await buildApp({
    attachmentsDir,
    databaseUrl: db.appUrl,
    mailer,
    publicWebUrl: PUBLIC_WEB_URL,
    authSecret: secret,
  });
  return {
    app, mailer, attachmentsDir,
    close: async () => {
      await app.close();
      await rm(attachmentsDir, { recursive: true, force: true });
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

export function lastMailTo(mailer: MemoryMailer, to: string): Mail {
  const mail = mailer.sent.filter((m) => m.to === to).at(-1);
  if (!mail) throw new Error(`no mail to ${to}`);
  return mail;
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
  return new URL(link).searchParams.get('token')!;
}

export const PASSWORD = 'correct horse battery staple 42';

/** Kayıt olur, e-postayı doğrular ve giriş yapar. */
export async function signUp(t: TestApp, email: string, name = email.split('@')[0]!): Promise<Session> {
  const s = new Session(t, nextIp());
  const r = await s.post('/auth/sign-up/email', { email, password: PASSWORD, name });
  if (r.statusCode !== 200) throw new Error(`sign-up ${r.statusCode} ${r.body}`);
  const v = await s.get(linkPath(lastMailTo(t.mailer, email), 'verify-email'));
  // Doğrulama bağlantısı callbackURL taşır: başarıda hatasız yönlendirme döner.
  const location = String(v.headers.location ?? '');
  if (!(v.statusCode === 200 || (v.statusCode === 302 && !location.includes('error')))) {
    throw new Error(`verify ${v.statusCode} ${location} ${v.body}`);
  }
  const i = await s.post('/auth/sign-in/email', { email, password: PASSWORD });
  if (i.statusCode !== 200) throw new Error(`sign-in ${i.statusCode} ${i.body}`);
  return s;
}

export async function createOrganization(s: Session, displayName: string): Promise<string> {
  const r = await s.post('/v1/organizations', { displayName, baseCurrency: 'USD', locale: 'en', timezone: 'UTC' });
  if (r.statusCode !== 201) throw new Error(`create org ${r.statusCode} ${r.body}`);
  return r.json().id;
}
