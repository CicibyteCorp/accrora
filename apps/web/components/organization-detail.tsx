'use client';
// Organizasyon genel bakışı (K149): davet formu yok (davetler ekip sayfasında). Durum ve rapor özeti yalnız mevcut
// uçlardan ve API'nin hesapladığı tutarlardan; yeni muhasebe kuralı, tahmin veya istemcide para toplamı yok:
//  - onay bekleyenler ve kesinleşmemiş taslaklar: listelerdeki kayıtların sayısı (kaynaklı yevmiye kaydı belge/faturayla
//    birlikte sayılmaz; çift sayım yok)
//  - dönem kilidi: defter ayarları; açık ve vadesi geçmiş faturalar: yaşlandırma ucu (kalem sayısı ve API toplamı)
//  - kasa/banka: bilanço satırlarından `cash_bank` alt türlü hesaplar; gelir/gider: mali yıl başından bugüne gelir tablosu
//  - son hareketler: sahip/yönetici için denetim kaydı, diğer roller için son yevmiye kayıtları (rolün göremediği yok)
// Her bölüm kendi boş durumuyla; bir uç hata verirse yalnız o bölüm "alınamadı" der.
import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ApiError, type Account, type AgingReport, type AuditEntry, type BalanceSheet, type DocumentSummary, type IncomeStatement,
  type InvoiceSummary, type JournalEntrySummary, type LedgerSettings, type Member, type Organization,
} from '@accrora/api-client';
import { formatInstant } from '@accrora/core';
import { t, type Locale, type MessageKey } from '@accrora/i18n';
import { api } from '../lib/api.ts';
import { auditActionLabel } from '../lib/app/audit.ts';
import { overviewCards } from '../lib/app/cards.ts';
import { formatAmount } from '../lib/app/format.ts';
import { AppIcon, type AppIconName } from './app/icons.tsx';
import { OrgAvatar } from './app/org-avatar.tsx';
import { PageHead, StatusBadge, SummaryCards } from './app/ui.tsx';
import { today } from './ledger/common.tsx';

type Loaded<T> = T | 'error' | null;

const settle = <T,>(p: Promise<T>, set: (v: Loaded<T>) => void) => p.then(set, () => set('error'));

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

const isWaiting = (s: string) => s === 'pending_approval' || s === 'void_pending';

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

export function OrganizationDetail({ locale, id }: { locale: Locale; id: string }) {
  const router = useRouter();
  const [org, setOrg] = useState<Organization | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<Loaded<LedgerSettings>>(null);
  const [entries, setEntries] = useState<Loaded<JournalEntrySummary[]>>(null);
  const [documents, setDocuments] = useState<Loaded<DocumentSummary[]>>(null);
  const [invoices, setInvoices] = useState<Loaded<InvoiceSummary[]>>(null);
  /** Özet kartları ve açık fatura bölümleri için mevcut yaşlandırma ucu (K102); alınamazsa kart yok. */
  const [receivable, setReceivable] = useState<Loaded<AgingReport>>(null);
  const [payable, setPayable] = useState<Loaded<AgingReport>>(null);
  const [accounts, setAccounts] = useState<Loaded<Account[]>>(null);
  const [balance, setBalance] = useState<Loaded<BalanceSheet>>(null);
  const [pl, setPl] = useState<Loaded<IncomeStatement>>(null);
  const [audit, setAudit] = useState<Loaded<AuditEntry[]>>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const o = await api.getOrganization(id);
        if (!alive) return;
        setOrg(o);
        setMembers(await api.listMembers(id));
        if (o.role === 'owner' || o.role === 'admin') void settle(api.listAudit(id), setAudit);
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) router.replace(`/${locale}/sign-in?next=/${locale}/organizations/${id}`);
        else setError(t(locale, e instanceof ApiError && e.status === 404 ? 'error.notFound' : 'error.generic'));
      }
    })();
    const day = today();
    void settle(api.ledgerSettings(id), setSettings);
    void settle(api.listJournalEntries(id), setEntries);
    void settle(api.listDocuments(id), setDocuments);
    void settle(api.listInvoices(id), setInvoices);
    void settle(api.aging(id, 'receivable', day), setReceivable);
    void settle(api.aging(id, 'payable', day), setPayable);
    void settle(api.listAccounts(id), setAccounts);
    void api.balanceSheet(id, day).then((bs) => {
      setBalance(bs);
      return settle(api.incomeStatement(id, bs.fiscalYearStart, day), setPl);
    }, () => { setBalance('error'); setPl('error'); });
    return () => { alive = false; };
  }, [id, locale, router]);

  if (error) return <p className="error" role="alert">{error}</p>;
  if (!org) return <p>{t(locale, 'common.loading')}</p>;
  const manager = org.role === 'owner' || org.role === 'admin';
  const base = `/${locale}/organizations/${id}`;
  const ok = <T,>(v: Loaded<T>): v is T => v !== null && v !== 'error';
  const unavailable = <p className="muted">{t(locale, 'org.overview.unavailable')}</p>;
  const loading = <p className="muted">{t(locale, 'common.loading')}</p>;
  const pending = (v: Loaded<unknown>) => (v === null ? loading : unavailable);

  // Kaynaklı (belge/fatura) yevmiye kaydı kendi belgesiyle sayılır.
  const ownEntries = ok(entries) ? entries.filter((e) => e.source === null) : [];
  const counts = (pred: (s: string) => boolean) => ({
    entries: ownEntries.filter((e) => pred(e.status)).length,
    documents: ok(documents) ? documents.filter((d) => pred(d.status)).length : 0,
    invoices: ok(invoices) ? invoices.filter((i) => pred(i.status)).length : 0,
  });
  const listsReady = ok(entries) && ok(documents) && ok(invoices);
  const listsFailed = entries === 'error' || documents === 'error' || invoices === 'error';

  function countTile(ov: 'approvals' | 'drafts', icon: AppIconName, title: MessageKey, pred: (s: string) => boolean, none: MessageKey) {
    if (!listsReady) return <Tile ov={ov} icon={icon} title={t(locale, title)}>{listsFailed ? unavailable : loading}</Tile>;
    const c = counts(pred);
    const total = c.entries + c.documents + c.invoices;
    const rows: [MessageKey, number, string][] = [
      ['org.overview.entries', c.entries, `${base}/journal`],
      ['org.overview.documents', c.documents, `${base}/documents`],
      ['org.overview.invoices', c.invoices, `${base}/invoices`],
    ];
    return (
      <Tile ov={ov} icon={icon} title={t(locale, title)} tone={total > 0 ? 'a' : 'g'}>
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

  function agingTile(ov: 'receivables' | 'payables', title: MessageKey, report: Loaded<AgingReport>, href: string) {
    if (!ok(report)) return <Tile ov={ov} icon={ov === 'receivables' ? 'invoice' : 'bill'} title={t(locale, title)}>{pending(report)}</Tile>;
    const open = report.invoices.length;
    const overdue = report.invoices.filter((i) => i.daysOverdue > 0).length;
    return (
      <Tile ov={ov} icon={ov === 'receivables' ? 'invoice' : 'bill'} title={t(locale, title)} tone={overdue > 0 ? 'r' : open > 0 ? 'n' : 'g'}>
        {open === 0 ? <Empty text={t(locale, 'org.overview.noInvoices')} /> : (
          <>
            <p className="za-ov-value"><span className="num">{formatAmount(locale, report.totals.total)}</span> <span className="za-ov-cur">{report.currency}</span></p>
            <p className="za-ov-sub">
              <Link href={href}>{t(locale, 'org.overview.openCount', { count: open })}</Link>
              {overdue > 0 && <span className="za-badge za-badge-r" data-status="overdue">{t(locale, 'org.overview.overdueCount', { count: overdue })}</span>}
            </p>
          </>
        )}
      </Tile>
    );
  }

  const cashIds = ok(accounts) ? new Set(accounts.filter((a) => a.subtype === 'cash_bank').map((a) => a.id)) : null;
  const cashRows = ok(balance) && cashIds ? balance.assets.filter((r) => cashIds.has(r.accountId)) : null;
  const plEmpty = ok(pl) && pl.income.length === 0 && pl.expenses.length === 0;
  const recentEntries = ok(entries) ? [...entries].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6) : [];
  const address = org.address ? [org.address.line1, org.address.line2, org.address.city, org.address.region, org.address.postalCode].filter(Boolean).join(', ') : null;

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
      <SummaryCards locale={locale} cards={overviewCards({ members, invitations: [], manager, receivable: ok(receivable) ? receivable : null, payable: ok(payable) ? payable : null })} />

      <section className="za-ov-section" aria-labelledby="ov-status">
        <h2 id="ov-status">{t(locale, 'org.overview.status')}</h2>
        <ul className="za-ov-grid">
          {countTile('approvals', 'clock', 'org.overview.approvals', isWaiting, 'org.overview.allClear')}
          {countTile('drafts', 'journal', 'org.overview.drafts', (s) => s === 'draft', 'org.overview.noDrafts')}
          <Tile ov="lock" icon="lock" title={t(locale, 'org.overview.lock')} tone={ok(settings) && settings.lockedThrough ? 'n' : 'g'}>
            {!ok(settings) ? pending(settings) : settings.lockedThrough
              ? <p className="za-ov-value za-ov-text">{t(locale, 'org.overview.lockThrough', { date: formatDay(locale, settings.lockedThrough) })}</p>
              : <Empty icon="check" text={t(locale, 'org.overview.lockNone')} />}
          </Tile>
          {agingTile('receivables', 'org.overview.receivables', receivable, `${base}/invoices`)}
          {agingTile('payables', 'org.overview.payables', payable, `${base}/bills`)}
        </ul>
      </section>

      <section className="za-ov-section" aria-labelledby="ov-reports">
        <h2 id="ov-reports">{t(locale, 'org.overview.reports')}</h2>
        <ul className="za-ov-grid">
          <Tile ov="cash" icon="cash" title={t(locale, 'org.overview.cash')}>
            {!cashRows ? pending(balance === 'error' || accounts === 'error' ? 'error' : null) : cashRows.length === 0
              ? <Empty icon="empty" text={t(locale, 'org.overview.noCash')} />
              : (
                <ul className="za-ov-list">
                  {cashRows.map((r) => (
                    <li key={r.accountId}>
                      <Link href={`${base}/accounts/${r.accountId}`}>{r.code} {r.name}</Link>
                      <span className="num">{formatAmount(locale, r.amount)} {ok(balance) ? balance.currency : ''}</span>
                    </li>
                  ))}
                </ul>
              )}
          </Tile>
          <Tile ov="pl" icon="reports" title={t(locale, 'org.overview.pl')}>
            {!ok(pl) ? pending(pl) : plEmpty ? <Empty icon="empty" text={t(locale, 'org.overview.noPl')} /> : (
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
            {manager
              ? (!ok(audit) ? pending(audit) : audit.length === 0 ? <Empty icon="empty" text={t(locale, 'org.overview.noActivity')} /> : (
                <ul className="za-ov-list za-ov-feed">
                  {audit.slice(0, 6).map((a) => (
                    <li key={a.id}>
                      <span data-action={a.action}>{auditActionLabel(locale, a.action)}</span>
                      <span className="muted">{formatInstant(a.createdAt, locale, org.timezone)}</span>
                    </li>
                  ))}
                </ul>
              ))
              : (!ok(entries) ? pending(entries) : recentEntries.length === 0 ? <Empty icon="empty" text={t(locale, 'org.overview.noActivity')} /> : (
                <ul className="za-ov-list za-ov-feed">
                  {recentEntries.map((e) => (
                    <li key={e.id}>
                      <Link href={`${base}/journal/${e.id}`}>{e.number ?? formatDay(locale, e.date)} {e.description}</Link>
                      <StatusBadge locale={locale} kind="entry" status={e.status} />
                    </li>
                  ))}
                </ul>
              ))}
          </Tile>
        </ul>
      </section>
    </div>
  );
}
