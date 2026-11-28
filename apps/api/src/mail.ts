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
