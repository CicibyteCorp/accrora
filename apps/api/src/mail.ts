// E-posta bağdaştırıcısı. Gerçek gönderim (SMTP → BillionMail) henüz bağlı değil:
// müşteriye e-posta göndermek kurucu onayı ister (PROJECT.md §17). Bu yüzden yalnız
// bellek içi kutu (testler) ve göndermeyen bağdaştırıcı vardır.
export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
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
 * Üretimde (NODE_ENV=production) kurulamaz; gerçek gönderim bağdaştırıcısının yerine geçmez.
 */
export class FileOutboxMailer implements Mailer {
  readonly #dir: string;
  constructor(dir: string, env: string | undefined = process.env.NODE_ENV) {
    if (env === 'production') throw new Error('the file outbox is not allowed in production');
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
