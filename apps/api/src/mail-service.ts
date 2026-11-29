// E-posta gönderim hizmeti: sınır denetimi (alıcı, gönderen kullanıcı, organizasyon, genel), gönderim,
// sonucun kaydı. Paylaşılan posta sunucusu şirketin başka alan adlarına da hizmet verdiği için sınırlar
// tutucudur (DECISIONS K50). Günlüğe yalnız tür, kayıt kimliği ve hata kodu yazılır; alıcı ve içerik asla.
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Db, Tx } from './db/client.ts';
import { assertSafeMail, MailDeliveryError, type Mail, type Mailer } from './mail.ts';

export type MailKind = 'verification' | 'password_reset' | 'invitation' | 'support';

export interface MailLimits {
  /** Bir adrese giden kimlik e-postaları (doğrulama + parola sıfırlama). */
  recipientPerHour: number;
  recipientPerDay: number;
  /** Bir adrese giden davetler (tüm organizasyonların toplamı); kimlik kovasından ayrıdır. */
  invitationRecipientPerHour: number;
  invitationRecipientPerDay: number;
  /** Bir kullanıcının gönderdiği (davet, yeniden gönderme) e-postalar. */
  senderPerHour: number;
  senderPerDay: number;
  /** Bir organizasyon adına gönderilen e-postalar. */
  organizationPerHour: number;
  organizationPerDay: number;
  /** Genel havuz, tür başına ayrı: kayıt veya davet seli parola sıfırlamanın kapasitesini tüketemez. */
  globalPerHour: number;
  globalPerDay: number;
  /** Bir adrese giden destek bildirimleri (yalnız bağlantı; K122); kimlik ve davet kovalarından ayrıdır. */
  supportRecipientPerHour: number;
  supportRecipientPerDay: number;
}

export const defaultMailLimits: Readonly<MailLimits> = Object.freeze({
  recipientPerHour: 3,
  recipientPerDay: 6,
  invitationRecipientPerHour: 3,
  invitationRecipientPerDay: 6,
  senderPerHour: 10,
  senderPerDay: 30,
  organizationPerHour: 10,
  organizationPerDay: 30,
  globalPerHour: 60,
  globalPerDay: 300,
  supportRecipientPerHour: 10,
  supportRecipientPerDay: 30,
});

export interface MailScope {
  /** Gönderen (oturumdaki) kullanıcı; doğrulama ve sıfırlamada yok. */
  senderUserId?: string | null;
  tenantId?: string | null;
}

export interface Reservation {
  id: string;
  kind: MailKind;
}

export type ReserveResult = { ok: true; reservation: Reservation } | { ok: false; limitedBy: string };

export const recipientHash = (address: string) => createHash('sha256').update(address.trim().toLowerCase()).digest('hex');

export class MailService {
  readonly #db: Db;
  readonly #mailer: Mailer;
  readonly #log: FastifyBaseLogger;
  readonly #limits: number[];
  readonly #pending = new Set<Promise<unknown>>();

  constructor(options: { db: Db; mailer: Mailer; log: FastifyBaseLogger; limits?: Partial<MailLimits> }) {
    this.#db = options.db;
    this.#mailer = options.mailer;
    this.#log = options.log;
    const l = { ...defaultMailLimits, ...options.limits };
    this.#limits = [
      l.recipientPerHour, l.recipientPerDay, l.invitationRecipientPerHour, l.invitationRecipientPerDay, l.senderPerHour, l.senderPerDay,
      l.organizationPerHour, l.organizationPerDay, l.globalPerHour, l.globalPerDay, l.supportRecipientPerHour, l.supportRecipientPerDay,
    ];
  }

  /**
   * Sınır aşılmıyorsa bir gönderim yeri ayırır. Çağıranın işlemi (`exec`) içinde çalışabilir: o zaman
   * ayırma, işlemle birlikte kesinleşir veya geri alınır (ör. davet satırıyla birlikte).
   */
  async reserve(exec: Db | Tx, kind: MailKind, recipient: string, scope: MailScope = {}): Promise<ReserveResult> {
    const r = await exec.execute<{ delivery_id: string | null; limited_by: string | null }>(sql`
      select * from app.reserve_mail(${kind}, ${recipientHash(recipient)}, ${scope.senderUserId ?? null},
        ${scope.tenantId ?? null}::uuid, ${`{${this.#limits.join(',')}}`}::integer[])`);
    const row = r.rows[0];
    if (!row?.delivery_id) {
      this.#log.warn({ mail: { kind, limitedBy: row?.limited_by ?? 'unknown' } }, 'mail send limited');
      return { ok: false, limitedBy: row?.limited_by ?? 'unknown' };
    }
    return { ok: true, reservation: { id: row.delivery_id, kind } };
  }

  /** Ayrılmış yere gönderir ve sonucu kaydeder. Hiç hata fırlatmaz: gönderildiyse true. */
  async deliver(reservation: Reservation, mail: Mail): Promise<boolean> {
    let status: 'sent' | 'failed' = 'sent';
    let code: string | null = null;
    try {
      assertSafeMail(mail);
      await this.#mailer.send(mail);
    } catch (error) {
      status = 'failed';
      code = MailDeliveryError.from(error).code;
      this.#log.warn({ mail: { kind: reservation.kind, id: reservation.id, error: code } }, 'mail delivery failed');
    }
    try {
      await this.#db.execute(sql`select app.finish_mail(${reservation.id}::uuid, ${status}, ${code})`);
    } catch {
      this.#log.error({ mail: { kind: reservation.kind, id: reservation.id } }, 'mail delivery result not recorded');
    }
    return status === 'sent';
  }

  /** Ayır ve gönder. Hiç hata fırlatmaz. */
  async send(kind: MailKind, mail: Mail, scope: MailScope = {}): Promise<'sent' | 'failed' | 'limited'> {
    try {
      const reserved = await this.reserve(this.#db, kind, mail.to, scope);
      if (!reserved.ok) return 'limited';
      return (await this.deliver(reserved.reservation, mail)) ? 'sent' : 'failed';
    } catch {
      this.#log.error({ mail: { kind } }, 'mail delivery could not start');
      return 'failed';
    }
  }

  /**
   * Arka planda gönderir: yanıt süresi gönderime (SMTP) bağlı olmaz, böylece hesabın var olup olmadığı
   * süreden anlaşılmaz. Sonuç yalnız kayda ve günlüğe (içeriksiz) düşer.
   */
  enqueue(kind: MailKind, mail: Mail, scope: MailScope = {}): void {
    const job: Promise<unknown> = this.send(kind, mail, scope).finally(() => this.#pending.delete(job));
    this.#pending.add(job);
  }

  /** Bekleyen arka plan gönderimlerinin bitmesini bekler (kapanışta ve testlerde). */
  async idle(): Promise<void> {
    while (this.#pending.size) await Promise.allSettled([...this.#pending]);
  }
}
