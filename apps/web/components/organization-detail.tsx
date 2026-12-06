'use client';
// Organizasyon genel bakışı (K149): davet formu yok (davetler ekip sayfasında). Durum ve rapor özeti tek, salt okunur uçtan
// (`GET /v1/organizations/<id>/overview`): API mevcut hesaplamaları (defter ayarları, yaşlandırma, bilanço, gelir tablosu)
// tek kiracı işleminde yeniden kullanır; yeni muhasebe kuralı, tahmin veya istemcide para toplamı yok. Web'in API istekleri
// tek adresten gelir ve hız sınırı kovasını paylaşır; ekran başına iki istek (organizasyon + özet).
//  - onay bekleyenler ve kesinleşmemiş taslaklar: yevmiye, gelir-gider belgesi ve fatura/ödeme kayıtlarının sayısı
//  - dönem kilidi; açık ve vadesi geçmiş faturalar (yaşlandırma kalemleri ve API toplamı); kasa/banka (`cash_bank`)
//  - gelir/gider: mali yıl başından bugüne; son hareketler: sahip/yönetici için denetim kaydı, diğer roller için yevmiye
// Her bölüm kendi boş durumuyla; uç hata verirse özet bölümleri "alınamadı" der.
import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ApiError, type AgingReport, type Member, type Organization, type OrganizationOverview } from '@accrora/api-client';
import { formatInstant } from '@accrora/core';
import { t, type Locale, type MessageKey } from '@accrora/i18n';
import { api } from '../lib/api.ts';
import { auditActionLabel } from '../lib/app/audit.ts';
import { overviewCards } from '../lib/app/cards.ts';
import { formatAmount } from '../lib/app/format.ts';
import { AppIcon, type AppIconName } from './app/icons.tsx';
import { OrgAvatar } from './app/org-avatar.tsx';
import { PageHead, StatusBadge, SummaryCards } from './app/ui.tsx';

function formatDay(locale: Locale, iso: string): string {
  const [y, m, d] = iso.split('-');
  return locale === 'tr' ? `${d}.${m}.${y}` : iso;
}

function regionName(locale: Locale, country: string | null): string | null {
  if (!country) return null;
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(country) ?? country;
  } catch {
    return country;
  }
}

function Tile({ ov, icon, title, children, tone = 'n' }: { ov: string; icon: AppIconName; title: string; children: ReactNode; tone?: 'n' | 'a' | 'g' | 'r' }) {
  return (
    <li className={`za-ov za-ov-${tone}`} data-ov={ov}>
      <div className="za-ov-head">
        <span className="za-ov-ic"><AppIcon name={icon} /></span>
        <h3>{title}</h3>
      </div>
      {children}
    </li>
  );
}

function Empty({ icon = 'check', text }: { icon?: AppIconName; text: string }) {
  return <p className="za-ov-empty"><AppIcon name={icon} /> <span>{text}</span></p>;
}

/** Özet kartları (K102) yaşlandırma raporu biçimini bekler; tek uçtan gelen özet o biçime çevrilir (yeni hesap yok). */
function agingLike(a: OrganizationOverview['receivables']): AgingReport {
  return { currency: a.currency, contacts: Array.from({ length: a.contacts }), totals: { total: a.total } } as unknown as AgingReport;
}

export function OrganizationDetail({ locale, id }: { locale: Locale; id: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const [org, setOrg] = useState<Organization | null>(null);
  const [ov, setOv] = useState<OrganizationOverview | 'error' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.getOrganization(id).then(setOrg, (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) router.replace(`/${locale}/sign-in?next=/${locale}/organizations/${id}`);
      else setError(t(locale, e instanceof ApiError && e.status === 404 ? 'error.notFound' : 'error.generic'));
    });
    api.overview(id).then(setOv, () => setOv('error'));
  }, [id, locale, router]);

  if (error) return <p className="error" role="alert">{error}</p>;
  if (!org) return <p>{t(locale, 'common.loading')}</p>;
  const manager = org.role === 'owner' || org.role === 'admin';
  const base = `/${locale}/organizations/${id}`;
  const data = ov !== null && ov !== 'error' ? ov : null;
  const placeholder = <p className="muted">{t(locale, ov === 'error' ? 'org.overview.unavailable' : 'common.loading')}</p>;

  function countTile(key: 'approvals' | 'drafts', icon: AppIconName, title: MessageKey, none: MessageKey) {
    if (!data) return <Tile ov={key} icon={icon} title={t(locale, title)}>{placeholder}</Tile>;
    const c = data[key];
    const total = c.entries + c.documents + c.invoices;
    const rows: [MessageKey, number, string][] = [
      ['org.overview.entries', c.entries, `${base}/journal`],
      ['org.overview.documents', c.documents, `${base}/documents`],
      ['org.overview.invoices', c.invoices, `${base}/invoices`],
    ];
    return (
      <Tile ov={key} icon={icon} title={t(locale, title)} tone={total > 0 ? 'a' : 'g'}>
        {total === 0 ? <Empty text={t(locale, none)} /> : (
          <>
            <p className="za-ov-value" data-ov-value>{total}</p>
            <ul className="za-ov-list">
              {rows.filter(([, n]) => n > 0).map(([label, n, href]) => (
                <li key={label}><Link href={href}>{t(locale, label)}</Link><span className="num">{n}</span></li>
              ))}
            </ul>
          </>
        )}
      </Tile>
    );
  }

  function agingTile(key: 'receivables' | 'payables', title: MessageKey, href: string) {
    const icon: AppIconName = key === 'receivables' ? 'invoice' : 'bill';
    if (!data) return <Tile ov={key} icon={icon} title={t(locale, title)}>{placeholder}</Tile>;
    const a = data[key];
    return (
      <Tile ov={key} icon={icon} title={t(locale, title)} tone={a.overdue > 0 ? 'r' : a.open > 0 ? 'n' : 'g'}>
        {a.open === 0 ? <Empty text={t(locale, 'org.overview.noInvoices')} /> : (
          <>
            <p className="za-ov-value"><span className="num">{formatAmount(locale, a.total)}</span> <span className="za-ov-cur">{a.currency}</span></p>
            <p className="za-ov-sub">
              <Link href={href}>{t(locale, 'org.overview.openCount', { count: a.open })}</Link>
              {a.overdue > 0 && <span className="za-badge za-badge-r" data-status="overdue">{t(locale, 'org.overview.overdueCount', { count: a.overdue })}</span>}
            </p>
          </>
        )}
      </Tile>
    );
  }

  const pl = data?.incomeStatement ?? null;
  const address = org.address ? [org.address.line1, org.address.line2, org.address.city, org.address.region, org.address.postalCode].filter(Boolean).join(', ') : null;
  const members = data ? (Array.from({ length: data.members }) as Member[]) : [];
  const welcome = params.get('welcome') === '1';

  return (
    <div className="stack wide">
      <PageHead
        icon={<OrgAvatar name={org.displayName} orgId={org.id} logoId={org.logoId} size="l" />}
        title={org.displayName}
        meta={(
          <div className="za-meta">
            <span className="za-badge za-badge-s">{t(locale, `role.${org.role}`)}</span>
            {org.legalName && <span>{org.legalName}</span>}
            <span>{[regionName(locale, org.country), org.baseCurrency, org.timezone].filter(Boolean).join(' · ')}</span>
            {address && <span className="za-meta-addr">{address}</span>}
          </div>
        )}
        actions={<Link className="button" href={`${base}/team`}><AppIcon name="team" /> {t(locale, manager ? 'org.overview.manageTeam' : 'app.nav.team')}</Link>}
      />
      {welcome && <Welcome locale={locale} org={org} base={base} />}
      <SummaryCards locale={locale} cards={overviewCards({
        members, invitations: [], manager,
        receivable: data ? agingLike(data.receivables) : null, payable: data ? agingLike(data.payables) : null,
      })} />

      <section className="za-ov-section" aria-labelledby="ov-status">
        <h2 id="ov-status">{t(locale, 'org.overview.status')}</h2>
        <ul className="za-ov-grid">
          {countTile('approvals', 'clock', 'org.overview.approvals', 'org.overview.allClear')}
          {countTile('drafts', 'journal', 'org.overview.drafts', 'org.overview.noDrafts')}
          <Tile ov="lock" icon="lock" title={t(locale, 'org.overview.lock')} tone={data?.lockedThrough ? 'n' : 'g'}>
            {!data ? placeholder : data.lockedThrough
              ? <p className="za-ov-value za-ov-text">{t(locale, 'org.overview.lockThrough', { date: formatDay(locale, data.lockedThrough) })}</p>
              : <Empty icon="check" text={t(locale, 'org.overview.lockNone')} />}
          </Tile>
          {agingTile('receivables', 'org.overview.receivables', `${base}/invoices`)}
          {agingTile('payables', 'org.overview.payables', `${base}/bills`)}
        </ul>
      </section>

      <section className="za-ov-section" aria-labelledby="ov-reports">
        <h2 id="ov-reports">{t(locale, 'org.overview.reports')}</h2>
        <ul className="za-ov-grid">
          <Tile ov="cash" icon="cash" title={t(locale, 'org.overview.cash')}>
            {!data ? placeholder : data.cash.length === 0
              ? <Empty icon="empty" text={t(locale, 'org.overview.noCash')} />
              : (
                <ul className="za-ov-list">
                  {data.cash.map((r) => (
                    <li key={r.accountId}>
                      <Link href={`${base}/accounts/${r.accountId}`}>{r.code} {r.name}</Link>
                      <span className="num">{formatAmount(locale, r.amount)} {data.currency}</span>
                    </li>
                  ))}
                </ul>
              )}
          </Tile>
          <Tile ov="pl" icon="reports" title={t(locale, 'org.overview.pl')}>
            {!pl ? placeholder : pl.empty ? <Empty icon="empty" text={t(locale, 'org.overview.noPl')} /> : (
              <>
                <p className="za-ov-sub muted">{t(locale, 'org.overview.plPeriod', { from: formatDay(locale, pl.from), to: formatDay(locale, pl.to) })}</p>
                <ul className="za-ov-list">
                  <li><span>{t(locale, 'report.income')}</span><span className="num">{formatAmount(locale, pl.totalIncome)} {pl.currency}</span></li>
                  <li><span>{t(locale, 'report.expenses')}</span><span className="num">{formatAmount(locale, pl.totalExpenses)} {pl.currency}</span></li>
                  <li className="za-ov-total"><Link href={`${base}/reports`}>{t(locale, 'report.netIncome')}</Link><span className="num">{formatAmount(locale, pl.netIncome)} {pl.currency}</span></li>
                </ul>
              </>
            )}
          </Tile>
          <Tile ov="activity" icon="pulse" title={t(locale, 'org.overview.activity')}>
            {!data ? placeholder : data.activity.items.length === 0 ? <Empty icon="empty" text={t(locale, 'org.overview.noActivity')} />
              : data.activity.kind === 'audit' ? (
                <ul className="za-ov-list za-ov-feed">
                  {data.activity.items.map((a) => (
                    <li key={a.id}>
                      <span data-action={a.action}>{auditActionLabel(locale, a.action)}</span>
                      <span className="muted">{formatInstant(a.createdAt, locale, org.timezone)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <ul className="za-ov-list za-ov-feed">
                  {data.activity.items.map((e) => (
                    <li key={e.id}>
                      <Link href={`${base}/journal/${e.id}`}>{e.number ?? formatDay(locale, e.date)} {e.description}</Link>
                      <StatusBadge locale={locale} kind="entry" status={e.status} />
                    </li>
                  ))}
                </ul>
              )}
          </Tile>
        </ul>
      </section>
    </div>
  );
}

/** Davet kabulünden sonra (K151) tek seferlik "Hoş geldin / ilk adımlar" kartı; adres çubuğundaki işaret kaldırılınca kaybolur. */
function Welcome({ locale, org, base }: { locale: Locale; org: Organization; base: string }) {
  const router = useRouter();
  const steps: [MessageKey, string][] = org.role === 'owner' || org.role === 'admin' || org.role === 'accountant'
    ? [['welcome.step.journal', `${base}/journal`], ['welcome.step.documents', `${base}/documents`], ['welcome.step.reports', `${base}/reports`], ['welcome.step.guides', `/${locale}/guides`]]
    : [['welcome.step.reports', `${base}/reports`], ['welcome.step.team', `${base}/team`], ['welcome.step.guides', `/${locale}/guides`]];
  return (
    <section className="card za-welcome" data-testid="welcome" aria-labelledby="welcome-title">
      <h2 id="welcome-title">{t(locale, 'welcome.title', { org: org.displayName })}</h2>
      <p>{t(locale, 'welcome.lead', { role: t(locale, `role.${org.role}`) })}</p>
      <ol className="za-welcome-steps">
        {steps.map(([key, href]) => <li key={key}><Link href={href}>{t(locale, key)}</Link></li>)}
      </ol>
      <button className="button" type="button" onClick={() => router.replace(base)}>{t(locale, 'welcome.dismiss')}</button>
    </section>
  );
}
