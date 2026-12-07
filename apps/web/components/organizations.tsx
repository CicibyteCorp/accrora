'use client';
// Organizasyonlar (K148): üyesi olunan şirketler kart olarak (simge/baş harfler, ad, ülke ve para birimi, rol). Kurulum
// formu sürekli açık değil: "Yeni şirket" düğmesi erişilebilir bir pencere açar (odak tuzağı, Esc, odak düğmeye döner).
// Satır içi stil/betik yok (CSP).
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ApiError, type Organization } from '@accrora/api-client';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../lib/api.ts';
import { Dialog } from './app/dialog.tsx';
import { AppIcon } from './app/icons.tsx';
import { OrgAvatar } from './app/org-avatar.tsx';
import { EmptyState, PageHead } from './app/ui.tsx';
import { addressPayload, emptyAddress, RegionFields, type RegionValues } from './region-fields.tsx';
import { AccountTypePrompt } from './account-type-prompt.tsx';

function regionName(locale: Locale, country: string | null): string | null {
  if (!country) return null;
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(country) ?? country;
  } catch {
    return country;
  }
}

export function Organizations({ locale }: { locale: Locale }) {
  const router = useRouter();
  const [orgs, setOrgs] = useState<Organization[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const leadId = useId();
  // Başlangıç değerleri görünür seçicilerde durur; ülke seçilince öneriler doldurulur (K127). Saat dilimi tarayıcıdan
  // sessizce alınmaz: UTC ile başlar, kullanıcı ülkeyi veya saat dilimini kendisi seçer.
  const initial: RegionValues = { country: '', baseCurrency: locale === 'tr' ? 'TRY' : 'USD', timezone: 'UTC', locale, address: { ...emptyAddress } };
  const [region, setRegion] = useState<RegionValues>(initial);

  useEffect(() => {
    api.listOrganizations().then(setOrgs, (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) router.replace(`/${locale}/sign-in?next=/${locale}/organizations`);
      else setError(t(locale, 'error.generic'));
    });
    // Bekleyen davet (K151): e-posta doğrulamasından veya girişten sonra buraya gelinir; HttpOnly bekleyen davet
    // çerezinde bu hesaba ait bekleyen bir davet varsa davet sayfasına dönülür (belirteç adreste taşınmaz). Çerez yoksa
    // uç hız kovasına dokunmadan 400 döner, sessizce geçilir.
    api.previewInvitation().then((p) => {
      if (p.status === 'pending' && p.account.signedIn && p.account.emailMatches) router.replace(`/${locale}/invitations/accept`);
    }, () => undefined);
  }, [locale, router]);

  // Müşteri panelindeki "Yeni müşteri organizasyonu" (K157) aynı pencereyi açar: /organizations?new=1. Pencere sayfa
  // yüklenince bir kez açılır; parametre adresten kaldırılır (geri/yenile tekrar açmaz).
  useEffect(() => {
    if (!orgs || typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('new') !== '1') return;
    url.searchParams.delete('new');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    openDialog();
  }, [orgs]);

  function openDialog() {
    setRegion(initial);
    setFormError(null);
    setCreating(true);
  }

  async function onCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const legalName = String(form.get('legalName') ?? '').trim();
    setFormError(null);
    try {
      const address = addressPayload(region.address);
      const org = await api.createOrganization({
        displayName: String(form.get('displayName')),
        ...(legalName ? { legalName } : {}),
        baseCurrency: region.baseCurrency,
        locale: region.locale,
        timezone: region.timezone,
        country: region.country || null,
        ...(address ? { address } : {}),
      });
      router.push(`/${locale}/organizations/${org.id}`);
    } catch {
      setFormError(t(locale, 'error.generic'));
    }
  }

  if (!orgs && !error) return <p>{t(locale, 'common.loading')}</p>;
  return (
    <div className="stack wide">
      <PageHead
        title={t(locale, 'org.list.title')}
        meta={<p className="za-meta">{t(locale, 'org.list.lead')}</p>}
        actions={(
          <button ref={newButton} type="button" className="button primary" aria-haspopup="dialog" onClick={openDialog}>
            <AppIcon name="plus" /> {t(locale, 'org.new.button')}
          </button>
        )}
      />
      <AccountTypePrompt locale={locale} />
      {error && <p className="error" role="alert">{error}</p>}
      {orgs && orgs.length === 0 && <EmptyState icon="orgs" text={t(locale, 'org.list.empty')} />}
      {orgs && orgs.length > 0 && (
        <ul className="za-orgs">
          {orgs.map((o) => (
            <li key={o.id} className="za-org" data-org={o.id}>
              <OrgAvatar name={o.displayName} orgId={o.id} logoId={o.logoId} />
              <div className="za-org-text">
                <Link href={`/${locale}/organizations/${o.id}`} className="za-org-link">{o.displayName}</Link>
                {o.legalName && <span className="muted za-org-legal">{o.legalName}</span>}
                <span className="za-org-meta">
                  <span>{regionName(locale, o.country) ?? t(locale, 'org.card.noCountry')}</span>
                  <span aria-hidden="true">·</span>
                  <span>{o.baseCurrency}</span>
                  <span className="za-badge za-badge-s">{t(locale, `role.${o.role}`)}</span>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {creating && (
        <Dialog titleId={titleId} title={t(locale, 'org.new.button')} closeLabel={t(locale, 'org.new.close')}
          onClose={() => setCreating(false)} returnFocus={newButton} describedBy={leadId}>
          <form className="stack" onSubmit={onCreate}>
            <p className="muted" id={leadId}>{t(locale, 'org.new.lead')}</p>
            <label>
              {t(locale, 'org.create.displayName')}
              <input name="displayName" required maxLength={200} data-autofocus autoComplete="organization" />
            </label>
            <label>
              {t(locale, 'org.create.legalName')}
              <input name="legalName" maxLength={300} />
            </label>
            <RegionFields locale={locale} values={region} onChange={setRegion} />
            <p className="muted">{t(locale, 'org.countryPack.none')}</p>
            <p className="muted">{t(locale, 'org.create.settingsWarning')}</p>
            {formError && <p className="error" role="alert">{formError}</p>}
            <div className="actions za-dialog-actions">
              <button className="button" type="button" onClick={() => setCreating(false)}>{t(locale, 'org.new.close')}</button>
              <button className="button primary" type="submit">{t(locale, 'org.create.submit')}</button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
