// Google geri dönüşünün hata kodları (Better Auth `?error=`) → arayüz metni (DECISIONS K93). Bilinmeyen kod genel
// iletiye düşer; kodun kendisi hiçbir zaman sayfaya yazılmaz.
import type { MessageKey } from '@accrora/i18n';

const MAP: Record<string, MessageKey> = {
  access_denied: 'auth.google.error.cancelled',
  email_not_verified: 'auth.google.error.unverified',
  account_not_linked: 'auth.google.error.linkRefused',
  unable_to_link_account: 'auth.google.error.linkRefused',
  account_already_linked_to_different_user: 'auth.google.error.linkRefused',
  invalid_email: 'auth.google.error.invalidEmail',
  concurrent_change: 'auth.google.error.busy',
};

export function googleErrorKey(code: string | null | undefined): MessageKey | null {
  if (code === null || code === undefined || code === '') return null;
  return Object.hasOwn(MAP, code) ? MAP[code]! : 'auth.google.error.generic';
}
