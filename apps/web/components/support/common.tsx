// Destek ekranlarının ortak parçaları (K116–K120): hata metinleri, tarih biçimi, tür etiketi. Satır içi stil yok.
import { ApiError } from '@accrora/api-client';
import { t, type Locale, type MessageKey } from '@accrora/i18n';

/** API hata kodunu destek ekranının metnine çevirir. */
export function supportErrorText(locale: Locale, error: unknown): string {
  if (error instanceof ApiError) {
    const byCode: Record<string, MessageKey> = {
      rate_limited: 'support.error.rateLimited',
      malware_detected: 'support.error.malware',
      scanner_unavailable: 'support.error.scanner',
      unsupported_file_type: 'support.error.fileType',
      file_too_large: 'support.error.fileSize',
      invalid_request: error.status === 413 ? 'support.error.fileSize' : 'error.generic',
      support_attachment_limit: 'support.error.attachmentLimit',
      support_ticket_closed: 'support.error.closed',
      support_invalid_transition: 'platform.support.transitionError',
    };
    if (error.status === 413) return t(locale, 'support.error.fileSize');
    const key = byCode[error.code];
    if (key) return t(locale, key);
    if (error.status === 404) return t(locale, 'error.notFound');
  }
  return t(locale, 'error.generic');
}

export function formatDateTime(locale: Locale, iso: string): string {
  return new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

export function TypeBadge({ locale, type }: { locale: Locale; type: string }) {
  return <span className="za-badge za-badge-s" data-type={type}>{t(locale, `support.type.${type}` as MessageKey)}</span>;
}
