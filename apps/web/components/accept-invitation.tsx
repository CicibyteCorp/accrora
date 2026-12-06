'use client';
// Davet kabul sayfası (K151): marka kartı — şirket logosu (yoksa baş harfler), şirket adı, davet eden, rol ve rolün ne
// yapabildiği, tek ana düğme. Durumlar: bekleyen (oturumsuz: giriş/kayıt yönlendirmesi; doğru hesap: kabul), yanlış hesap,
// geçersiz, süresi dolmuş, geri çekilmiş, kabul edilmiş. Belirteç yalnız POST gövdesinde gider; sayfa açılınca adres
// çubuğundan silinir (ekran görüntüsü, geçmiş), sayfa Referer göndermez (no-referrer). Kabulden sonra o şirketin genel
// bakışına "hoş geldin" kartıyla gidilir. Satır içi stil yok (CSP).
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ApiError, type InvitationPreview } from '@accrora/api-client';
import { t, type Locale, type MessageKey } from '@accrora/i18n';
import { api, authPost } from '../lib/api.ts';
import { AppIcon } from './app/icons.tsx';
import { OrgAvatar } from './app/org-avatar.tsx';

type View = 'loading' | 'invalid' | 'expired' | 'revoked' | 'accepted' | 'pending' | 'wrong-account';

function viewOf(p: InvitationPreview): View {
  if (p.status === 'accepted' || p.account.member) return 'accepted';
  if (p.status !== 'pending') return p.status;
  if (p.account.signedIn && !p.account.emailMatches) return 'wrong-account';
  return 'pending';
}

export function AcceptInvitation({ locale }: { locale: Locale }) {
  const router = useRouter();
  const params = useSearchParams();
  // Belirteç bir kez okunur; adres çubuğundan silinince de bellekte kalır.
  const [token] = useState(() => params.get('token') ?? '');
  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [view, setView] = useState<View>('loading');
  const [logo, setLogo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.search.includes('token=')) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  useEffect(() => {
    if (!token) {
      setView('invalid');
      return;
    }
    let url: string | null = null;
    api.previewInvitation(token).then((p) => {
      setPreview(p);
      setView(viewOf(p));
      if (p.organization?.hasLogo) {
        void api.invitationLogo(token).then((blob) => {
          if (blob) {
            url = URL.createObjectURL(blob);
            setLogo(url);
          }
        });
      }
    }, () => setView('invalid'));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [token]);

  async function onAccept() {
    setError(null);
    setBusy(true);
    try {
      const r = await api.acceptInvitation(token);
      router.push(`/${locale}/organizations/${r.organizationId}?welcome=1`);
    } catch (e) {
      setBusy(false);
      if (e instanceof ApiError && e.status === 401) setView('pending');
      else setError(t(locale, 'invite.accept.invalid'));
    }
  }

  async function signOut() {
    await authPost('/sign-out', {});
    const p = await api.previewInvitation(token).catch(() => null);
    if (p) {
      setPreview(p);
      setView(viewOf(p));
    }
  }

  const here = `/${locale}/invitations/accept?token=${encodeURIComponent(token)}`;
  const org = preview?.organization ?? null;
  const role = preview?.role ?? null;

  const header = (title: string, icon: 'support' | 'clock' | 'close' | 'check') => (
    <div className="za-invite-head">
      <span className={`za-invite-state-ic za-invite-ic-${icon}`}><AppIcon name={icon} /></span>
      <h1>{title}</h1>
    </div>
  );

  let body;
  if (view === 'loading') {
    body = <p className="muted" data-invite-state="loading">{t(locale, 'common.loading')}</p>;
  } else if (view === 'invalid' || view === 'expired' || view === 'revoked') {
    const key: MessageKey = view === 'expired' ? 'invite.page.expired' : view === 'revoked' ? 'invite.page.revoked' : 'invite.page.invalid';
    body = (
      <div className="za-invite-body" data-invite-state={view}>
        {header(t(locale, view === 'expired' ? 'invite.page.expiredTitle' : 'invite.page.invalidTitle'), view === 'expired' ? 'clock' : 'close')}
        <p>{t(locale, key)}</p>
        <div className="actions">
          <Link className="button primary" href={`/${locale}/organizations`}>{t(locale, 'invite.page.toOrganizations')}</Link>
        </div>
      </div>
    );
  } else if (view === 'accepted') {
    body = (
      <div className="za-invite-body" data-invite-state="accepted">
        {header(t(locale, 'invite.page.acceptedTitle'), 'check')}
        <p>{t(locale, 'invite.page.accepted')}</p>
        <div className="actions">
          {preview?.organizationId
            ? <Link className="button primary" href={`/${locale}/organizations/${preview.organizationId}`}>{t(locale, 'invite.page.goToCompany')}</Link>
            : <Link className="button primary" href={`/${locale}/sign-in?next=${encodeURIComponent(here)}`}>{t(locale, 'nav.signIn')}</Link>}
        </div>
      </div>
    );
  } else {
    const name = org?.name ?? '';
    body = (
      <div className="za-invite-body" data-invite-state={view}>
        <div className="za-invite-brand">
          {logo
            ? <span className="za-avatar za-avatar-l za-avatar-logo" aria-hidden="true"><img src={logo} alt="" /></span>
            : <OrgAvatar name={name} size="l" />}
          <p className="za-invite-kicker">{t(locale, 'invite.page.kicker')}</p>
        </div>
        <h1>{t(locale, 'invite.page.title', { org: name })}</h1>
        <p className="za-invite-lead">{t(locale, 'invite.page.invitedBy', { inviter: preview?.inviterName ?? '', org: name })}</p>
        {role && (
          <div className="za-invite-role">
            <p><span className="muted">{t(locale, 'invite.page.roleLabel')}</span> <span className="za-badge za-badge-g">{t(locale, `role.${role}`)}</span></p>
            <p className="muted">{t(locale, `invite.role.${role}`)}</p>
          </div>
        )}
        {view === 'wrong-account' ? (
          <div className="za-invite-warn" role="note">
            <p>{t(locale, 'invite.page.wrongAccount', { email: preview?.invitedEmail ?? '' })}</p>
            <div className="actions">
              <button className="button primary" type="button" onClick={() => void signOut()}>{t(locale, 'invite.page.switchAccount')}</button>
            </div>
          </div>
        ) : preview?.account.signedIn ? (
          <div className="actions">
            <button className="button primary" type="button" onClick={() => void onAccept()} disabled={busy}>{t(locale, 'invite.accept.submit')}</button>
          </div>
        ) : (
          <div className="za-invite-auth">
            <p className="muted">{t(locale, 'invite.page.signInFirst', { email: preview?.invitedEmail ?? '' })}</p>
            <div className="actions">
              <Link className="button primary" href={`/${locale}/sign-in?next=${encodeURIComponent(here)}`}>{t(locale, 'invite.page.signInToAccept')}</Link>
              <Link className="button" href={`/${locale}/sign-up?next=${encodeURIComponent(here)}`}>{t(locale, 'invite.page.createAccount')}</Link>
            </div>
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    );
  }

  return (
    <div className="za-invite">
      <section className="card za-invite-card" data-testid="invite-card" aria-live="polite">
        {body}
      </section>
      <p className="muted za-invite-foot">{t(locale, 'invite.page.lead')}</p>
    </div>
  );
}
