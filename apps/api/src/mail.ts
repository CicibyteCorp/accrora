// E-posta bağdaştırıcıları. Gerçek gönderim SMTP üzerinden (BillionMail); sunucunun hangi
// bağdaştırıcıyla başlayacağı `mailerFromEnv` ile ortamdan seçilir (DECISIONS K24). Müşteriye gerçek
// e-posta göndermek kurucu onayı ister (PROJECT.md §17): SMTP ayarları hiçbir çalışan servise bağlı değildir.
// Hiçbir bağdaştırıcı ileti içeriğini (bağlantı, belirteç), alıcıyı veya SMTP parolasını günlüğe ya da hata iletisine yazmaz.
import nodemailer from 'nodemailer';

export interface Mail {
  to: string;
  subject: string;
  /** Düz metin bölümü. */
  text: string;
  /** Kaçışlı HTML bölümü (isteğe bağlı). */
  html?: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/**
 * Gönderim hatası. İleti yalnız hata kodunu taşır: alıcı, içerik ve sunucu yanıt metni yoktur
 * (SMTP yanıtları alıcı adresini yankılayabilir).
 */
export class MailDeliveryError extends Error {
  readonly code: string;
  readonly responseCode: number | undefined;
  constructor(code: string, responseCode?: number) {
    super(`mail delivery failed (${code}${responseCode ? ` ${responseCode}` : ''})`);
    this.name = 'MailDeliveryError';
    this.code = code;
    this.responseCode = responseCode;
  }

  static from(error: unknown): MailDeliveryError {
    if (error instanceof MailDeliveryError) return error;
    const e = (error ?? {}) as { code?: unknown; responseCode?: unknown };
    const code = typeof e.code === 'string' && /^[A-Z][A-Z0-9_]{1,30}$/.test(e.code) ? e.code : 'UNKNOWN';
    const responseCode = typeof e.responseCode === 'number' && e.responseCode >= 100 && e.responseCode < 600 ? e.responseCode : undefined;
    return new MailDeliveryError(code, responseCode);
  }
}

// Başlıklarda yasak: C0/C1 denetim karakterleri, DEL, Unicode satır/paragraf ayırıcıları.
const HEADER_UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
/** Tek, düz ASCII adres: ad bölümü, virgül, köşeli ayraç, boşluk yok; en çok 254 karakter (RFC 5321). */
const PLAIN_ADDRESS = /^[A-Za-z0-9.!#$%&'*+\/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function isPlainAddress(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 254 && PLAIN_ADDRESS.test(value);
}

/** Her gönderimden önce: başlık enjeksiyonu (CR/LF), birden fazla alıcı, aşırı uzun adres reddedilir. */
export function assertSafeMail(mail: Mail): void {
  const ok = isPlainAddress(mail.to)
    && typeof mail.subject === 'string' && mail.subject.length > 0 && mail.subject.length <= 300 && !HEADER_UNSAFE.test(mail.subject)
    && typeof mail.text === 'string' && mail.text.length <= 100_000
    && (mail.html === undefined || (typeof mail.html === 'string' && mail.html.length <= 200_000));
  if (!ok) throw new MailDeliveryError('invalid_message');
}

/** Testler için: gönderilenleri bellekte tutar. */
export class MemoryMailer implements Mailer {
  readonly sent: Mail[] = [];
  async send(mail: Mail): Promise<void> {
    this.sent.push(mail);
  }
}

/** Gönderim kapalı: içerik (bağlantı ve belirteç) günlüğe yazılmaz. */
export class DisabledMailer implements Mailer {
  readonly #log: (message: string) => void;
  constructor(log: (message: string) => void) {
    this.#log = log;
  }
  async send(_mail: Mail): Promise<void> {
    this.#log('mail not sent: no mail transport configured');
  }
}

/**
 * Yalnız geliştirme ve uçtan uca test için: her e-postayı yalnız sahibin okuyabildiği bir dizine yazar.
 * Yalnız ACCRORA_TEST_MAILBOX=1 ve production olmayan, tanımlı bir NODE_ENV ile kurulur.
 */
export class FileOutboxMailer implements Mailer {
  readonly #dir: string;
  constructor(dir: string, env: Readonly<Record<string, string | undefined>> = process.env) {
    // Yalnız açık bayrakla (ACCRORA_TEST_MAILBOX=1) ve NODE_ENV tanımlı ve production değilken.
    const allowed = env.ACCRORA_TEST_MAILBOX === '1' && !!env.NODE_ENV && env.NODE_ENV !== 'production';
    if (!allowed) throw new Error('the file outbox is not allowed here (needs ACCRORA_TEST_MAILBOX=1 and a non-production NODE_ENV)');
    this.#dir = dir;
  }
  async send(mail: Mail): Promise<void> {
    const { mkdir, writeFile, chmod } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const { randomUUID } = await import('node:crypto');
    await mkdir(this.#dir, { recursive: true, mode: 0o700 });
    await chmod(this.#dir, 0o700);
    await writeFile(join(this.#dir, `${Date.now()}-${randomUUID()}.json`), JSON.stringify(mail), { mode: 0o600 });
  }
}

export interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  /** `adres@alan` veya `Ad <adres@alan>`. */
  from: string;
  /** Yalnız testler: güvenilen CA (PEM). Verilirse sistem kökleri yerine yalnız bu CA geçerlidir. */
  ca?: string;
  connectionTimeoutMs?: number;
  greetingTimeoutMs?: number;
  socketTimeoutMs?: number;
}

/** Gizli olmayan, denetlenebilir taşıma ayarları (parola yok). */
export interface SmtpSettings {
  host: string;
  port: number;
  user: string;
  fromAddress: string;
  secure: boolean;
  requireTLS: boolean;
  rejectUnauthorized: true;
  minTlsVersion: 'TLSv1.2';
  connectionTimeoutMs: number;
  greetingTimeoutMs: number;
  socketTimeoutMs: number;
}

function parseFrom(from: string): { name: string; address: string } {
  if (typeof from !== 'string' || from.length > 320 || HEADER_UNSAFE.test(from)) throw new Error('MAIL_FROM is not a single safe address');
  const named = /^([\p{L}\p{N} .'-]{1,100}) <([^<>]+)>$/u.exec(from);
  const address = named ? named[2]! : from;
  if (!isPlainAddress(address)) throw new Error('MAIL_FROM is not a single safe address');
  return { name: named ? named[1]!.trim() : '', address };
}

/**
 * SMTP gönderimi: 465'te doğrudan TLS, diğer portlarda STARTTLS zorunlu (sunucu sunmazsa gönderim
 * yapılmaz, parola düz metin bağlantıda gönderilmez); sertifika ve ana makine adı her zaman doğrulanır;
 * bağlantı, karşılama ve soket zaman aşımları tanımlıdır; nodemailer günlüğü kapalıdır.
 */
export class SmtpMailer implements Mailer {
  readonly settings: SmtpSettings;
  readonly #from: { name: string; address: string };
  readonly #transport: ReturnType<typeof nodemailer.createTransport>;

  constructor(config: SmtpConfig) {
    if (typeof config.host !== 'string' || !/^(?:[A-Za-z0-9.-]{1,253}|\[?[0-9a-fA-F:.]{2,45}\]?)$/.test(config.host)) {
      throw new Error('SMTP_HOST is not a host name');
    }
    if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) throw new Error('SMTP_PORT is not a port number');
    if (typeof config.user !== 'string' || !config.user || HEADER_UNSAFE.test(config.user)) throw new Error('SMTP_USER is not valid');
    if (typeof config.password !== 'string' || !config.password) throw new Error('SMTP_PASSWORD is not valid');
    this.#from = parseFrom(config.from);
    const secure = config.port === 465;
    this.settings = {
      host: config.host,
      port: config.port,
      user: config.user,
      fromAddress: this.#from.address,
      secure,
      requireTLS: !secure,
      rejectUnauthorized: true,
      minTlsVersion: 'TLSv1.2',
      connectionTimeoutMs: config.connectionTimeoutMs ?? 10_000,
      greetingTimeoutMs: config.greetingTimeoutMs ?? 10_000,
      socketTimeoutMs: config.socketTimeoutMs ?? 30_000,
    };
    this.#transport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure,
      requireTLS: !secure,
      ignoreTLS: false,
      opportunisticTLS: false,
      auth: { user: config.user, pass: config.password },
      tls: {
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
        ...(config.ca ? { ca: config.ca } : {}),
      },
      connectionTimeout: this.settings.connectionTimeoutMs,
      greetingTimeout: this.settings.greetingTimeoutMs,
      socketTimeout: this.settings.socketTimeoutMs,
      dnsTimeout: this.settings.connectionTimeoutMs,
      // nodemailer günlüğü (debug ileti içeriğini de yazar) kapalı.
      logger: false,
      debug: false,
      transactionLog: false,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }

  async send(mail: Mail): Promise<void> {
    assertSafeMail(mail);
    try {
      await this.#transport.sendMail({
        from: this.#from,
        to: mail.to,
        // Zarf açıkça verilir: başlık ayrıştırması alıcı listesini genişletemez.
        envelope: { from: this.#from.address, to: [mail.to] },
        subject: mail.subject,
        text: mail.text,
        ...(mail.html === undefined ? {} : { html: mail.html }),
        disableFileAccess: true,
        disableUrlAccess: true,
      });
    } catch (error) {
      throw MailDeliveryError.from(error);
    }
  }

  close(): void {
    this.#transport.close();
  }

  toJSON() {
    return { type: 'smtp', ...this.settings };
  }
}

type Env = Readonly<Record<string, string | undefined>>;
const SMTP_VARS = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'MAIL_FROM'] as const;

/**
 * Sunucunun e-posta bağdaştırıcısını ortamdan seçer (DECISIONS K24):
 * - beş SMTP değişkeni tam → SmtpMailer (değerler doğrulanır; hata iletisi değer içermez);
 * - bir kısmı tanımlı → başlamaz, eksik değişkenlerin yalnız adları yazılır;
 * - hiçbiri yok → production dışında DisabledMailer; production'da ACCRORA_MAIL_DISABLED=1 yoksa başlamaz;
 * - ACCRORA_MAIL_OUTBOX_DIR → yalnız test/geliştirme dosya kutusu (K49), SMTP ile birlikte verilemez.
 */
export function mailerFromEnv(env: Env, log: (message: string) => void): Mailer {
  const present = SMTP_VARS.filter((name) => !!env[name]);
  if (env.ACCRORA_MAIL_OUTBOX_DIR) {
    if (present.length) throw new Error('ACCRORA_MAIL_OUTBOX_DIR and SMTP settings cannot both be set');
    return new FileOutboxMailer(env.ACCRORA_MAIL_OUTBOX_DIR, env);
  }
  if (present.length === 0) {
    if (env.NODE_ENV === 'production' && env.ACCRORA_MAIL_DISABLED !== '1') {
      throw new Error(`mail is not configured: set ${SMTP_VARS.join(', ')} (or ACCRORA_MAIL_DISABLED=1 to run without email)`);
    }
    return new DisabledMailer(log);
  }
  const missing = SMTP_VARS.filter((name) => !env[name]);
  if (missing.length) throw new Error(`incomplete SMTP settings, missing: ${missing.join(', ')}`);
  const port = /^\d{1,5}$/.test(env.SMTP_PORT!) ? Number(env.SMTP_PORT) : Number.NaN;
  return new SmtpMailer({
    host: env.SMTP_HOST!,
    port,
    user: env.SMTP_USER!,
    password: env.SMTP_PASSWORD!,
    from: env.MAIL_FROM!,
  });
}
