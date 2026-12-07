// Destek talebi kuralları (DECISIONS K116–K120): tek kaynak. API ve web bunları kullanır; veritabanı (0021) aynı
// listeleri ve geçiş tablosunu CHECK kısıtlarında ve fonksiyonlarında taşır (testler ikisini karşılaştırır).

export const SUPPORT_TYPES = ['bug', 'warning', 'correction', 'request', 'suggestion', 'question'] as const;
export type SupportType = (typeof SUPPORT_TYPES)[number];

export const SUPPORT_STATUSES = ['new', 'in_review', 'waiting_for_user', 'planned', 'resolved', 'closed'] as const;
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];

/**
 * Destek ekibinin yapabileceği durum geçişleri. Hiçbir şey "new"e dönmez, aynı duruma geçiş yoktur; çözülmüş talep
 * yeniden incelemeye alınabilir veya kapatılır, kapalı talep yalnız yeniden incelemeye açılır.
 */
export const SUPPORT_TRANSITIONS: Readonly<Record<SupportStatus, readonly SupportStatus[]>> = Object.freeze({
  new: ['in_review', 'waiting_for_user', 'planned', 'resolved', 'closed'],
  in_review: ['waiting_for_user', 'planned', 'resolved', 'closed'],
  waiting_for_user: ['in_review', 'planned', 'resolved', 'closed'],
  planned: ['in_review', 'waiting_for_user', 'resolved', 'closed'],
  resolved: ['in_review', 'closed'],
  closed: ['in_review'],
});

/**
 * Kullanıcı yanıt yazınca talebin yeni durumu: yanıt bekleyen ve çözülmüş talep yeniden incelemeye döner, kapalı talep
 * yanıt almaz (null), ötekiler aynı kalır.
 */
export function userReplyStatus(status: SupportStatus): SupportStatus | null {
  if (status === 'closed') return null;
  if (status === 'waiting_for_user' || status === 'resolved') return 'in_review';
  return status;
}

export function isSupportType(value: unknown): value is SupportType {
  return typeof value === 'string' && (SUPPORT_TYPES as readonly string[]).includes(value);
}

export function isSupportStatus(value: unknown): value is SupportStatus {
  return typeof value === 'string' && (SUPPORT_STATUSES as readonly string[]).includes(value);
}

/**
 * Düzeltme referansı: "Bu kural yanlış mı?" için `rule:`, "Bu rehber yanlış/eksik mi?" için `guide:` (K141), rehberdeki "Bildir" için `directory:` (K160) + küçük harf,
 * rakam, nokta, alt çizgi, tire; harf/rakamla başlar ve biter, art arda nokta yok, en çok 64 karakter. Veritabanındaki
 * CHECK aynı desendir (0026).
 */
export const SUPPORT_REF_PATTERN = /^(?:rule|guide|directory):[a-z0-9](?:[a-z0-9_-]|\.(?!\.)){0,63}(?<![._-])$/;
export const SUPPORT_REF_SQL = '^(rule|guide|directory):[a-z0-9]([a-z0-9_.-]{0,62}[a-z0-9])?$';

export function isSupportRef(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 70 && SUPPORT_REF_PATTERN.test(value) && !value.includes('..');
}

/**
 * Talebin açıldığı sayfanın yolu (otomatik bağlam): yalnız /tr veya /en altındaki uygulama yolu; sorgu, parça, şema,
 * ters bölü, yüzde kodu, nokta bölümü, boşluk ve denetim karakteri yok; en çok 300 karakter.
 */
export function isSupportContextPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 300) return false;
  if (!/^\/(tr|en)(\/[A-Za-z0-9_~-]+(\.[A-Za-z0-9_~-]+)*)*\/?$/.test(value)) return false;
  return true;
}

/** Ön doldurulmuş yeni talep bağlantısı (ülke paketleri "bu kural yanlış mı?" için kullanır). Geçersiz referans hata. */
export function supportNewTicketHref(locale: 'tr' | 'en', options: { type?: SupportType; ref?: string; from?: string }): string {
  const q = new URLSearchParams();
  if (options.ref !== undefined && !isSupportRef(options.ref)) throw new Error('invalid support reference');
  if (options.type) q.set('type', options.type);
  if (options.ref) q.set('ref', options.ref);
  if (options.from && isSupportContextPath(options.from)) q.set('from', options.from);
  const s = q.toString();
  return s ? `/${locale}/support/new?${s}` : `/${locale}/support/new`;
}
