import { t, type Locale } from '@accrora/i18n';

/** E-posta gönderen her ekranda: gelmezse spam/istenmeyen klasörüne bakılması notu (TR/EN). */
export function SpamNote({ locale, kind = 'self' }: { locale: Locale; kind?: 'self' | 'invitee' }) {
  return <p className="muted spam-note">{t(locale, kind === 'invitee' ? 'auth.checkSpamInvitee' : 'auth.checkSpam')}</p>;
}
