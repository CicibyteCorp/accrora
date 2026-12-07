'use client';
// Rehber listesi ve süzgeçler (K158–K161). Süzgeç formu GET ile aynı sayfaya gider (adres paylaşılabilir). Her girişte
// "Bilgiler doğrulanmamıştır" işareti ve "Bildir" bağlantısı (directory:<kimlik>). Dış bağlantılar nofollow/ugc.
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { DirectoryEntry } from '@accrora/api-client';
import { countryCodes } from '@accrora/core';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { directoryReportHref } from '../../lib/directory.ts';

const FILTERS = ['kind', 'country', 'city', 'language', 'page'] as const;

export function DirectoryList({ locale }: { locale: Locale }) {
  const params = useSearchParams();
  const query = useMemo(() => {
    const q: Record<string, string> = {};
    for (const k of FILTERS) {
      const v = params.get(k)?.trim();
      if (v) q[k] = v;
    }
    return q;
  }, [params]);
  const [items, setItems] = useState<DirectoryEntry[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Ülke adları tarayıcının ICU verisinden: sunucu çiziminde (Node ICU) farklı olabileceği için yalnız yüklendikten sonra
  // (hidrasyon uyuşmazlığı yok). Sunucu HTML'inde seçicide yalnız "Tüm ülkeler" ve seçili kod bulunur.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const names = useMemo(() => (mounted && typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames([locale], { type: 'region' }) : null), [locale, mounted]);
  const countries = useMemo(
    () => (names ? countryCodes.map((c) => ({ code: c, name: names.of(c) ?? c })).sort((a, b) => a.name.localeCompare(b.name, locale))
      : query.country ? [{ code: query.country, name: query.country }] : []),
    [names, locale, query.country],
  );

  useEffect(() => {
    setItems(null);
    setError(null);
    api.listDirectory(query).then((r) => { setItems(r.items); setHasMore(r.hasMore); }, () => setError(t(locale, 'error.generic')));
  }, [query, locale]);

  const next = new URLSearchParams({ ...query, page: String(Number(query.page ?? '1') + 1) });
  return (
    <div className="zm-directory">
      <form method="get" className="zm-directory-filters" aria-label={t(locale, 'directory.filters')}>
        <label>
          {t(locale, 'directory.kind')}
          <select name="kind" defaultValue={query.kind ?? ''}>
            <option value="">{t(locale, 'directory.kindAll')}</option>
            <option value="accountant">{t(locale, 'accountType.accountant')}</option>
            <option value="advisor">{t(locale, 'accountType.advisor')}</option>
          </select>
        </label>
        <label>
          {t(locale, 'directory.country')}
          <select name="country" defaultValue={query.country ?? ''}>
            <option value="">{t(locale, 'directory.countryAll')}</option>
            {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </select>
        </label>
        <label>{t(locale, 'directory.city')}<input name="city" maxLength={120} defaultValue={query.city ?? ''} /></label>
        <label>{t(locale, 'directory.language')}<input name="language" maxLength={3} pattern="[a-z]{2,3}" defaultValue={query.language ?? ''} /></label>
        <button className="zm-btn zm-btn-main" type="submit">{t(locale, 'directory.apply')}</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {!items && !error && <p>{t(locale, 'common.loading')}</p>}
      {items && items.length === 0 && <p data-directory-list>{t(locale, 'directory.empty')}</p>}
      {items && items.length > 0 && (
        <ul className="zm-directory-grid" data-directory-list>
          {items.map((e) => (
            <li key={e.id} className="zm-tile zm-directory-entry" data-directory-entry>
              <h2>{e.displayName}</h2>
              <p className="zm-directory-meta">
                {t(locale, `accountType.${e.kind}`)}{e.title ? ` · ${e.title}` : ''}
              </p>
              <p>{e.city}, {names?.of(e.country) ?? e.country}</p>
              <p>{t(locale, 'directory.languages')}: {e.languages.join(', ')}</p>
              <ul className="zm-directory-contact">
                {e.email && <li><a href={`mailto:${e.email}`}>{e.email}</a></li>}
                {e.phone && <li><a href={`tel:${e.phone.replace(/[^+0-9]/g, '')}`}>{e.phone}</a></li>}
                {e.website && <li><a href={e.website} rel="nofollow noopener noreferrer ugc" target="_blank">{t(locale, 'directory.website')}</a></li>}
              </ul>
              <p className="zm-directory-unverified" data-directory-unverified>{t(locale, 'directory.unverified')}</p>
              <a href={directoryReportHref(locale, e.id)} data-directory-report aria-label={t(locale, 'directory.reportLabel', { name: e.displayName })}>
                {t(locale, 'directory.report')}
              </a>
            </li>
          ))}
        </ul>
      )}
      {hasMore && <a href={`?${next}`}>{t(locale, 'directory.more')}</a>}
    </div>
  );
}
