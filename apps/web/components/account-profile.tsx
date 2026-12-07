'use client';
// Hesap türü ve rehber profili (DECISIONS K156, K158–K161). Tür değişir ama yetki vermez. Rehber profili kaydedilir;
// yalnız "Yayınla" ile herkese açık olur, "Yayından kaldır" hemen gizler (veri silinmez; silme rotası yok).
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ApiError, type UserType, type MyDirectoryProfile } from '@accrora/api-client';
import { countryCodes } from '@accrora/core';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../lib/api.ts';
import { AccountTypeChoice } from './account-type-choice.tsx';

export function AccountProfile({ locale }: { locale: Locale }) {
  const router = useRouter();
  const [type, setType] = useState<UserType | null>(null);
  const [typeSaved, setTypeSaved] = useState(false);
  const [profile, setProfile] = useState<MyDirectoryProfile | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const countries = useMemo(() => {
    const names = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames([locale], { type: 'region' }) : null;
    return countryCodes.map((c) => ({ code: c, name: names?.of(c) ?? c })).sort((a, b) => a.name.localeCompare(b.name, locale));
  }, [locale]);

  useEffect(() => {
    Promise.all([api.me(), api.myDirectoryProfile()]).then(([me, mine]) => {
      setType(me.user.accountType);
      setProfile(mine.profile);
      setLoaded(true);
    }, (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) router.replace(`/${locale}/sign-in?next=/${locale}/account/profile`);
      else setError(t(locale, 'error.generic'));
    });
  }, [locale, router]);

  async function saveType(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!type) return;
    try {
      await api.setAccountType(type);
      setTypeSaved(true);
    } catch {
      setError(t(locale, 'error.generic'));
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    setError(null);
    const f = new FormData(event.currentTarget);
    const text = (k: string) => String(f.get(k) ?? '').trim();
    const opt = (k: string) => text(k) || null;
    try {
      const p = await api.saveDirectoryProfile({
        kind: text('kind') as 'accountant' | 'advisor',
        displayName: text('displayName'),
        country: text('country'),
        city: text('city'),
        languages: text('languages').toLowerCase().split(/[\s,]+/).filter(Boolean),
        title: opt('title'), email: opt('email'), phone: opt('phone'), website: opt('website'),
      });
      setProfile(p);
      setSaved(true);
    } catch {
      setError(t(locale, 'error.generic'));
    }
  }

  async function toggle(publish: boolean) {
    setError(null);
    try {
      setProfile(publish ? await api.publishDirectoryProfile() : await api.unpublishDirectoryProfile());
    } catch {
      setError(t(locale, 'error.generic'));
    }
  }

  if (!loaded && !error) return <p>{t(locale, 'common.loading')}</p>;
  const defaultKind = profile?.kind ?? (type === 'advisor' ? 'advisor' : 'accountant');
  return (
    <div className="stack wide">
      {error && <p className="error" role="alert">{error}</p>}
      <form className="stack card" onSubmit={saveType}>
        <h2>{t(locale, 'accountType.current')}</h2>
        <AccountTypeChoice locale={locale} value={type} onChange={(v) => { setType(v); setTypeSaved(false); }} />
        <button className="button" type="submit" disabled={!type}>{t(locale, 'accountType.save')}</button>
        {typeSaved && <p role="status">{t(locale, 'accountType.saved')}</p>}
      </form>

      <form className="stack card" onSubmit={saveProfile} data-directory-form key={profile?.id ?? 'new'}>
        <h2>{t(locale, 'directory.profileTitle')}</h2>
        <p className="muted">{t(locale, 'directory.profileHelp')}</p>
        <label>
          {t(locale, 'directory.kind')}
          <select name="kind" defaultValue={defaultKind}>
            <option value="accountant">{t(locale, 'accountType.accountant')}</option>
            <option value="advisor">{t(locale, 'accountType.advisor')}</option>
          </select>
        </label>
        <label>{t(locale, 'directory.displayName')}<input name="displayName" required maxLength={120} defaultValue={profile?.displayName ?? ''} /></label>
        <label>
          {t(locale, 'directory.country')}
          <select name="country" required defaultValue={profile?.country ?? ''}>
            <option value="" disabled>—</option>
            {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </select>
        </label>
        <label>{t(locale, 'directory.city')}<input name="city" required maxLength={120} defaultValue={profile?.city ?? ''} /></label>
        <label>{t(locale, 'directory.languagesField')}<input name="languages" required maxLength={60} defaultValue={profile?.languages.join(', ') ?? locale} /></label>
        <label>{t(locale, 'directory.titleField')}<input name="title" maxLength={120} defaultValue={profile?.title ?? ''} /></label>
        <label>{t(locale, 'directory.email')}<input name="email" type="email" maxLength={254} defaultValue={profile?.email ?? ''} /></label>
        <label>{t(locale, 'directory.phone')}<input name="phone" type="tel" maxLength={30} defaultValue={profile?.phone ?? ''} /></label>
        <label>{t(locale, 'directory.website')}<input name="website" type="url" maxLength={300} defaultValue={profile?.website ?? ''} /></label>
        <button className="button primary" type="submit">{t(locale, 'directory.save')}</button>
        {saved && <p role="status" data-directory-saved>{t(locale, 'directory.saved')}</p>}
      </form>

      {profile && (
        <section className="stack card" aria-labelledby="directory-status">
          <h2 id="directory-status">{t(locale, 'directory.title')}</h2>
          <p data-directory-status={profile.published ? 'published' : 'hidden'}>
            {t(locale, profile.published ? 'directory.statusPublished' : 'directory.statusHidden')}
          </p>
          {/* Destek ekibinin kilidi (K164–K166): yeniden yayın yok; gerekçe sahibe gösterilmez, destekten sorulur. */}
          {profile.locked ? (
            <div className="za-locked" role="status" data-directory-locked>
              <p><strong>{t(locale, 'directory.locked')}</strong></p>
              <p>{t(locale, 'directory.lockedHelp')}</p>
              <p><Link href={`/${locale}/support/new?type=question`}>{t(locale, 'directory.contactSupport')}</Link></p>
            </div>
          ) : profile.published
            ? <button className="button" type="button" onClick={() => toggle(false)} data-directory-unpublish>{t(locale, 'directory.unpublish')}</button>
            : <button className="button primary" type="button" onClick={() => toggle(true)} data-directory-publish>{t(locale, 'directory.publish')}</button>}
          <Link href={`/${locale}/directory`}>{t(locale, 'directory.view')}</Link>
        </section>
      )}
    </div>
  );
}
