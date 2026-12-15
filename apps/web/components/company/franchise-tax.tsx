'use client';
// Delaware franchise vergisi hesaplayıcısı (K212, A55): iki yöntem yan yana; hesap tarayıcıda çekirdek fonksiyonla yapılır,
// hiçbir şey kaydedilmez veya gönderilmez. Yalnız tahmindir: beyan ve ödeme Delaware'in kendi sisteminden yapılır.
import { useState } from 'react';
import { delawareFranchiseTax, FranchiseTaxInputError, type FranchiseTaxResult } from '@accrora/core';
import { t, type Locale, type MessageKey } from '@accrora/i18n';
import { formatAmount } from '../../lib/app/format.ts';
import { normalizeNumber } from '../../lib/app/number-input.ts';

const usd = (locale: Locale, v: string) => `${formatAmount(locale, v)} USD`;

export function FranchiseTaxCard({ locale }: { locale: Locale }) {
  const [classes, setClasses] = useState([{ shares: '', par: '' }]);
  const [issued, setIssued] = useState('');
  const [assets, setAssets] = useState('');
  const [result, setResult] = useState<FranchiseTaxResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  function compute() {
    setError(null);
    setResult(null);
    try {
      const withApvc = issued.trim() !== '' || assets.trim() !== '';
      setResult(delawareFranchiseTax({
        classes: classes.map((c) => ({ shares: normalizeNumber(locale, c.shares, true), par: normalizeNumber(locale, c.par || '0', false) })),
        ...(withApvc ? { issuedShares: normalizeNumber(locale, issued, true), grossAssets: normalizeNumber(locale, assets, false) } : {}),
      }));
    } catch (e) {
      setError(e instanceof FranchiseTaxInputError ? t(locale, `franchise.error.${e.code}` as MessageKey) : t(locale, 'franchise.error.shares'));
    }
  }

  const setClass = (i: number, k: 'shares' | 'par', v: string) => setClasses((cs) => cs.map((c, j) => (j === i ? { ...c, [k]: v } : c)));
  return (
    <form className="card stack" aria-labelledby="franchise-title" data-testid="franchise-tax" onSubmit={(e) => { e.preventDefault(); compute(); }}>
      <h2 id="franchise-title">{t(locale, 'franchise.title')}</h2>
      <p className="muted">{t(locale, 'franchise.help')}</p>
      {classes.map((c, i) => (
        <fieldset key={i} className="stack">
          <legend>{t(locale, 'franchise.class', { n: i + 1 })}</legend>
          <label>{t(locale, 'franchise.authorized')}
            <input inputMode="numeric" value={c.shares} required data-testid={`franchise-shares-${i}`} onChange={(e) => setClass(i, 'shares', e.currentTarget.value)} />
          </label>
          <label>{t(locale, 'franchise.par')}
            <input inputMode="decimal" value={c.par} data-testid={`franchise-par-${i}`} aria-describedby="franchise-par-help"
              onChange={(e) => setClass(i, 'par', e.currentTarget.value)} />
          </label>
          {classes.length > 1 && (
            <div className="actions"><button className="button" type="button" onClick={() => setClasses((cs) => cs.filter((_, j) => j !== i))}>
              {t(locale, 'franchise.removeClass')}</button></div>
          )}
        </fieldset>
      ))}
      <p className="muted" id="franchise-par-help">{t(locale, 'franchise.parHelp')}</p>
      {classes.length < 5 && (
        <div className="actions"><button className="button" type="button" onClick={() => setClasses((cs) => [...cs, { shares: '', par: '' }])}>
          {t(locale, 'franchise.addClass')}</button></div>
      )}
      <label>{t(locale, 'franchise.issued')}
        <input inputMode="numeric" value={issued} data-testid="franchise-issued" onChange={(e) => setIssued(e.currentTarget.value)} />
      </label>
      <label>{t(locale, 'franchise.assets')}
        <input inputMode="decimal" value={assets} data-testid="franchise-assets" aria-describedby="franchise-assets-help" onChange={(e) => setAssets(e.currentTarget.value)} />
        <span className="muted" id="franchise-assets-help">{t(locale, 'franchise.assetsHelp')}</span>
      </label>
      <div className="actions"><button className="button primary" type="submit" data-testid="franchise-compute">{t(locale, 'franchise.compute')}</button></div>
      {error && <p className="error" role="alert">{error}</p>}
      {result && (
        <div className="stack" role="status" data-testid="franchise-result">
          <table>
            <thead><tr><th>{t(locale, 'franchise.method')}</th><th className="za-num">{t(locale, 'franchise.tax')}</th></tr></thead>
            <tbody>
              <tr data-testid="franchise-authorized">
                <td>{t(locale, 'franchise.method.authorized')}{result.lesser === 'authorized_shares' && <> · <strong>{t(locale, 'franchise.lesser')}</strong></>}</td>
                <td className="num">{usd(locale, result.authorizedShares.tax)}</td>
              </tr>
              <tr data-testid="franchise-apvc">
                <td>
                  {t(locale, 'franchise.method.apvc')}
                  {result.assumedParValue && <><br /><span className="muted">{t(locale, 'franchise.apvcDetail', {
                    par: formatAmount(locale, result.assumedParValue.assumedPar), capital: usd(locale, result.assumedParValue.capital) })}</span></>}
                  {result.lesser === 'assumed_par_value' && <> · <strong>{t(locale, 'franchise.lesser')}</strong></>}
                </td>
                <td className="num">
                  {result.assumedParValue ? usd(locale, result.assumedParValue.tax)
                    : <span className="muted">{t(locale, `franchise.missing.${result.assumedParValueMissing ?? 'issued_and_assets'}` as MessageKey)}</span>}
                </td>
              </tr>
            </tbody>
          </table>
          <p><strong>{t(locale, 'franchise.result', { tax: usd(locale, result.lesserTax) })}</strong></p>
        </div>
      )}
      <p className="muted">{t(locale, 'franchise.notes')}</p>
      <p className="muted">
        <a href="https://corp.delaware.gov/frtaxcalc/" target="_blank" rel="noopener noreferrer">{t(locale, 'franchise.source')}</a>
      </p>
    </form>
  );
}
