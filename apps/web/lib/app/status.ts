// Durum etiketleri (K101): her gerçek API durumu (yevmiye, belge, fatura, ödeme, hesap) tek bir renk tonuna eşlenir.
// Metin mevcut ekranların çeviri anahtarlarından gelir; durum adı değişmez, yalnız görünümü (renkli etiket) değişir.
// Tonlar app/app.css'teki `.za-badge-<ton>` sınıflarıdır; karşıtlıkları belirteçlerden ölçülür (test/app-design.test.ts).
import type { MessageKey } from '@accrora/i18n';

/** g yeşil, a amber, b mavi, s nötr, r kırmızı, v mor. */
export type Tone = 'g' | 'a' | 'b' | 's' | 'r' | 'v';
export type StatusKind = 'entry' | 'document' | 'invoice' | 'payment' | 'account' | 'organization' | 'support';

/**
 * Taslak nötr; onay bekleyen ve iptal onayı bekleyen amber; onaylı ve kesilmiş (ödeme bekleyen) mavi; kesinleşmiş ve
 * ödenmiş yeşil; kısmen ödenmiş amber; dekontla kapanmış mor; iptal edilmiş ve vadesi geçmiş kırmızı.
 */
export const STATUS_TONES = {
  draft: 's',
  pending_approval: 'a',
  approved: 'b',
  posted: 'g',
  issued: 'b',
  partially_paid: 'a',
  paid: 'g',
  credited: 'v',
  void_pending: 'a',
  voided: 'r',
  overdue: 'r',
  active: 'g',
  archived: 's',
  // Organizasyon yaşam döngüsü (platform paneli, K107): deneme mavi, ek süre amber, askı/iptal/silme isteği kırmızı.
  trial: 'b',
  grace: 'a',
  suspended: 'r',
  cancelled: 'r',
  deletion_requested: 'r',
  // Destek talepleri (K121): yeni mavi, inceleniyor amber, yanıt bekleniyor mor, planlandı mavi, çözüldü yeşil, kapalı nötr.
  new: 'b',
  in_review: 'a',
  waiting_for_user: 'v',
  planned: 'b',
  resolved: 'g',
  closed: 's',
} as const satisfies Record<string, Tone>;

export function statusTone(status: string): Tone {
  return Object.hasOwn(STATUS_TONES, status) ? STATUS_TONES[status as keyof typeof STATUS_TONES] : 's';
}

/** Ekranların daha önce kullandığı çeviri anahtarı (belge iptali doc.status.*, fatura ve ödeme inv.status.*). */
export function statusLabelKey(kind: StatusKind, status: string): MessageKey {
  switch (kind) {
    case 'entry':
      return `ledger.status.${status}` as MessageKey;
    case 'document':
      return (status === 'voided' || status === 'void_pending' ? `doc.status.${status}` : `ledger.status.${status}`) as MessageKey;
    case 'invoice':
    case 'payment':
      return `inv.status.${status}` as MessageKey;
    case 'account':
      return status === 'archived' ? 'ledger.account.archived' : 'ledger.account.active';
    case 'organization':
      return `platform.status.${status}` as MessageKey;
    case 'support':
      return `support.status.${status}` as MessageKey;
  }
}
