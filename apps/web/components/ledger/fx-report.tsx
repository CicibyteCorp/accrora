'use client';
// G4 gerçekleşmemiş kur farkı (K186, A37): açık yabancı para bakiyeleri kullanıcının girdiği kurla yeniden değerlenir.
// Yalnız rapor: kayıt atılmaz, kur otomatik çekilmez. Hesap sunucuda (çekirdek kuralı); ekran yalnız gösterir.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { UnrealizedFx } from '@accrora/api-client';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { TableScroll } from '../app/ui.tsx';
import { Amount, errorText } from './common.tsx';

type Row = UnrealizedFx['receivables'][number] | UnrealizedFx['accounts'][number];

export function UnrealizedFxBody({ locale, id, asOf }: { locale: Locale; id: string; asOf: string }) {
  const [data, setData] = useState<UnrealizedFx | null>(null);
  const [rates, setRates] = useState<Record<string, string>>({});
  const [applied, setApplied] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const clean = Object.fromEntries(Object.entries(applied).map(([k, v]) => [k, v.trim().replace(',', '.')]));
      setData(await api.unrealizedFx(id, asOf, clean));
    } catch (e) { setError(errorText(locale, e)); }
  }, [id, asOf, applied, locale]);
  useEffect(() => { void load(); }, [load]);

  const currencies = data ? [...new Set([...data.receivables, ...data.payables, ...data.accounts].map((r) => r.currency))].sort() : [];
  const onSubmit = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); setApplied({ ...rates }); };
  const base = data?.baseCurrency ?? '';

  const table = (title: string, rows: Row[], label: (r: Row) => string) => rows.length > 0 && (
    <TableScroll label={title}>
      <table>
        <thead><tr>
          <th>{title}</th><th className="za-num">{t(locale, 'fx.unrealized.open')}</th><th className="za-num">{t(locale, 'fx.unrealized.carried')}</th>
          <th className="za-num">{t(locale, 'fx.unrealized.revalued')}</th><th className="za-num">{t(locale, 'fx.difference')}</th>
        </tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>{label(r)}</td>
              <td><Amount locale={locale} value={r.open} /> {r.currency}</td>
              <td><Amount locale={locale} value={r.carried} /></td>
              <td>{r.revalued === null ? '—' : <Amount locale={locale} value={r.revalued} />}</td>
              <td>{r.difference === null ? '—' : <Amount locale={locale} value={r.difference} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );

  return (
    <div className="stack">
      <h2>{t(locale, 'fx.unrealized.title')}</h2>
      <p className="muted" data-testid="fx-note">{t(locale, 'fx.unrealized.note')}</p>
      {error && <p className="error" role="alert">{error}</p>}
      {data && currencies.length === 0 && <p className="muted">{t(locale, 'fx.unrealized.empty')}</p>}
      {data && currencies.length > 0 && (
        <form className="inline" onSubmit={onSubmit} aria-label={t(locale, 'fx.unrealized.rates')}>
          {currencies.map((c) => (
            <label key={c}>{t(locale, 'fx.rate', { currency: c, base })}
              <input inputMode="decimal" value={rates[c] ?? ''} onChange={(e) => setRates({ ...rates, [c]: e.target.value })} data-testid={`fx-rate-${c}`} /></label>
          ))}
          <button className="button primary" type="submit" data-testid="fx-apply">{t(locale, 'fx.unrealized.apply')}</button>
        </form>
      )}
      {data && (
        <>
          {table(t(locale, 'fx.unrealized.receivables'), data.receivables, (r) => `${'number' in r && r.number ? r.number : ''} · ${'contact' in r ? r.contact : ''}`)}
          {table(t(locale, 'fx.unrealized.payables'), data.payables, (r) => `${'number' in r && r.number ? r.number : ''} · ${'contact' in r ? r.contact : ''}`)}
          {table(t(locale, 'fx.unrealized.accounts'), data.accounts, (r) => ('code' in r ? `${r.code} ${r.name}` : ''))}
          {data.missingRates.length > 0 && <p className="muted">{t(locale, 'fx.unrealized.missing', { currencies: data.missingRates.join(', ') })}</p>}
          {currencies.length > 0 && (
            <p>{t(locale, 'fx.unrealized.total')}: <strong data-testid="fx-total-difference"><Amount locale={locale} value={data.totals.difference} /> {base}</strong></p>
          )}
        </>
      )}
    </div>
  );
}
