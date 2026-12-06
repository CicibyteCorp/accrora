// Raporlar: sayılar ve toplamlar sunucudan gelir; burada hesap yapılmaz. Uzun defterler için liste sanallaştırılır.
import { useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { splitAmount } from '../../../../../../packages/core/src/amount.ts';
import type { AccroraClient } from '../../../../../../packages/api-client/src/index.ts';
import type { AgingReport, BalanceSheet, GeneralLedger, IncomeStatement, TrialBalance } from '../../../../../../packages/api-client/src/contract.ts';
import { useOrganization, useOrgQuery } from '../../../api/hooks.ts';
import { useSession } from '../../../api/session.tsx';
import { useI18n } from '../../../i18n/index.tsx';
import { isDate, monthEnd, periodRange, type Period } from '../../../lib/dates.ts';
import { shareDownload } from '../../../lib/files.ts';
import { date as formatDate, isZero, money, type Lang } from '../../../lib/format.ts';
import { Banner, Button, EmptyState, Row, Screen, SectionHeader, Segmented, space, Text, useColors } from '../../../ui/index.tsx';
import { DateField } from '../../../ui/form.tsx';
import { QueryView } from '../../../ui/query.tsx';

const titles = {
  'trial-balance': 'report.trialBalance',
  'income-statement': 'report.incomeStatement',
  'balance-sheet': 'report.balanceSheet',
  'general-ledger': 'report.generalLedger',
  'ar-aging': 'm.rep.arAging',
  'ap-aging': 'm.rep.apAging',
} as const;
type ReportName = keyof typeof titles;
const ranged = (name: ReportName) => name === 'income-statement' || name === 'general-ledger';

type Data = TrialBalance | IncomeStatement | BalanceSheet | GeneralLedger | AgingReport;
type Choice = Period | 'today' | 'custom';

function load(client: AccroraClient, id: string, name: ReportName, from: string, to: string): Promise<Data> {
  switch (name) {
    case 'trial-balance': return client.trialBalance(id, to);
    case 'income-statement': return client.incomeStatement(id, from, to);
    case 'balance-sheet': return client.balanceSheet(id, to);
    case 'general-ledger': return client.generalLedger(id, from, to);
    case 'ar-aging': return client.aging(id, 'receivable', to);
    case 'ap-aging': return client.aging(id, 'payable', to);
  }
}

type Item =
  | { type: 'header'; key: string; title: string }
  | { type: 'banner'; key: string; message: string }
  | { type: 'row'; key: string; title: string; subtitle?: string | undefined; value: string; note?: string | undefined; strong?: boolean; onPress?: (() => void) | undefined };

type Translate = (key: string, vars?: Record<string, string | number>) => string;
interface Open { account(id: string): void; entry(id: string): void; invoice(id: string): void; contact(id: string): void }

function items(name: ReportName, data: Data, t: Translate, lang: Lang, open: Open): Item[] {
  const currency = data.currency;
  const m = (v: string) => money(v, currency, lang);
  /** İmzalı bakiye (borç pozitif) yerine mutlak tutar + taraf etiketi gösterilir. */
  const unsigned = (v: string) => m(splitAmount(v).debit || splitAmount(v).credit);
  const side = (v: string) => (isZero(v) ? undefined : t(v.startsWith('-') ? 'ledger.entry.credit' : 'ledger.entry.debit'));
  const out: Item[] = [];
  const header = (key: string, title: string) => out.push({ type: 'header', key, title });
  const total = (key: string, title: string, value: string) => out.push({ type: 'row', key, title, value: m(value), strong: true });
  const accountTitle = (a: { code: string | null; name: string; archived: boolean }) =>
    `${a.code ? `${a.code} · ` : ''}${a.name}${a.archived ? ` (${t('report.archived')})` : ''}`;
  const section = (key: string, label: string, rows: IncomeStatement['income'], sum: string) => {
    header(key, t(label));
    for (const r of rows) out.push({ type: 'row', key: r.accountId, title: accountTitle(r), value: m(r.amount), onPress: () => open.account(r.accountId) });
    total(`${key}-total`, `${t('report.total')} · ${t(label)}`, sum);
  };

  if (name === 'trial-balance') {
    const report = data as TrialBalance;
    if (!report.balanced) out.push({ type: 'banner', key: 'unbalanced', message: t('report.trialUnbalanced') });
    for (const r of report.rows) {
      const debit = !isZero(r.debit);
      out.push({ type: 'row', key: r.accountId, title: accountTitle(r), value: m(debit ? r.debit : r.credit), note: t(debit ? 'ledger.entry.debit' : 'ledger.entry.credit'), onPress: () => open.account(r.accountId) });
    }
    if (report.rows.length) {
      total('totalDebit', t('m.rep.totalDebit'), report.totalDebit);
      total('totalCredit', t('m.rep.totalCredit'), report.totalCredit);
    }
  } else if (name === 'income-statement') {
    const report = data as IncomeStatement;
    if (report.income.length || report.expenses.length) {
      section('income', 'report.income', report.income, report.totalIncome);
      section('expenses', 'report.expenses', report.expenses, report.totalExpenses);
      total('net', t('report.netIncome'), report.netIncome);
    }
  } else if (name === 'balance-sheet') {
    const report = data as BalanceSheet;
    if (!report.balanced) out.push({ type: 'banner', key: 'unbalanced', message: t('report.unbalanced', { amount: m(report.difference) }) });
    section('assets', 'report.assets', report.assets, report.totalAssets);
    section('liabilities', 'report.liabilities', report.liabilities, report.totalLiabilities);
    header('equity', t('report.equity'));
    for (const r of report.equity) {
      const accountId = r.accountId;
      out.push({
        type: 'row', key: accountId ?? r.computed ?? 'equity',
        title: r.computed ? t(r.computed === 'retained_earnings' ? 'report.retained' : 'report.current') : accountTitle(r),
        value: m(r.amount), onPress: accountId ? () => open.account(accountId) : undefined,
      });
    }
    total('equity-total', `${t('report.total')} · ${t('report.equity')}`, report.totalEquity);
  } else if (name === 'general-ledger') {
    const report = data as GeneralLedger;
    for (const account of report.accounts) {
      header(account.accountId, accountTitle(account));
      out.push({ type: 'row', key: `${account.accountId}-opening`, title: t('report.opening'), value: unsigned(account.opening), note: side(account.opening), onPress: () => open.account(account.accountId) });
      account.lines.forEach((line, i) => {
        out.push({
          type: 'row', key: `${account.accountId}-${line.entryId}-${i}`,
          title: line.description || line.entryNumber,
          subtitle: `${formatDate(line.date, lang)} · ${line.entryNumber}\n${side(line.amount) ?? ''} ${unsigned(line.amount)}`,
          value: unsigned(line.balance), note: side(line.balance),
          onPress: () => open.entry(line.entryId),
        });
      });
      out.push({ type: 'row', key: `${account.accountId}-closing`, title: t('report.closing'), value: unsigned(account.closing), note: side(account.closing), strong: true });
    }
  } else {
    const report = data as AgingReport;
    if (!report.consistent) out.push({ type: 'banner', key: 'difference', message: t('aging.differenceNote') });
    if (report.invoices.length || !report.consistent) {
      for (const bucket of ['current', 'days_1_30', 'days_31_60', 'days_61_90', 'days_over_90'] as const) {
        out.push({ type: 'row', key: bucket, title: t(`aging.${bucket}`), value: m(report.totals[bucket]) });
      }
      total('total', t('aging.total'), report.totals.total);
      out.push({ type: 'row', key: 'ledger', title: t('aging.ledger'), value: m(report.ledgerBalance) });
      out.push({ type: 'row', key: 'diff', title: t('aging.difference'), value: m(report.difference) });
    }
    if (report.contacts.length) {
      header('contacts', t('m.rep.contacts'));
      for (const c of report.contacts) out.push({ type: 'row', key: `c-${c.contact.id}`, title: c.contact.name, value: m(c.total), onPress: () => open.contact(c.contact.id) });
    }
    if (report.invoices.length) {
      header('invoices', t('m.rep.invoices'));
      for (const inv of report.invoices) {
        out.push({
          type: 'row', key: `i-${inv.invoiceId}`, title: inv.contact.name,
          subtitle: `${inv.number ?? inv.supplierReference ?? t('m.rep.noNumber')} · ${t('m.rep.due', { date: formatDate(inv.dueDate, lang) })}`,
          value: m(inv.open), note: inv.daysOverdue > 0 ? t('m.rep.overdue', { days: inv.daysOverdue }) : undefined,
          onPress: () => open.invoice(inv.invoiceId),
        });
      }
    }
  }
  return out;
}

export default function Report() {
  const params = useLocalSearchParams<{ name: string }>();
  const { t } = useI18n();
  const organization = useOrganization();
  if (!organization) return null;
  if (!Object.hasOwn(titles, params.name)) return <Screen><EmptyState icon="help-circle-outline" title={t('m.rep.unknown')} /></Screen>;
  return <ReportView name={params.name as ReportName} today={organization.today} />;
}

function ReportView({ name, today }: { name: ReportName; today: string }) {
  const { t, lang, errorText } = useI18n();
  const colors = useColors();
  const router = useRouter();
  const { api, organizationId } = useSession();
  const isRange = ranged(name);
  const [choice, setChoice] = useState<Choice>(isRange ? 'month' : 'today');
  const [customFrom, setCustomFrom] = useState(() => periodRange('month', today, 1).from);
  const [customTo, setCustomTo] = useState(today);
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  // Mali yıl başlangıcı defter ayarından; yüklenene kadar çeyrek ve yıl seçenekleri gösterilmez.
  const settings = useOrgQuery(['ledger-settings'], (client, id) => client.ledgerSettings(id), { enabled: isRange });
  const startMonth = settings.data?.fiscalYearStartMonth ?? 1;

  const range = choice === 'custom' ? { from: customFrom, to: customTo }
    : choice === 'today' ? { from: today, to: today }
    : !isRange && choice === 'last_month' ? { from: monthEnd(today, -1), to: monthEnd(today, -1) }
    : periodRange(choice, today, startMonth);
  const fromError = isRange && !isDate(range.from) ? t('m.common.invalidDate') : null;
  const toError = !isDate(range.to) ? t('m.common.invalidDate') : isRange && !fromError && range.from > range.to ? t('m.rep.rangeOrder') : null;
  const valid = !fromError && !toError;

  const query = useOrgQuery(['report', name, isRange ? range.from : '', range.to], (client, id) => load(client, id, name, range.from, range.to), { enabled: valid });

  const choices: Choice[] = isRange
    ? ['month', 'last_month', ...(settings.data ? ['quarter', 'year'] as const : []), 'custom']
    : ['today', 'last_month', 'custom'];

  const share = async () => {
    setSharing(true);
    setShareError(null);
    try {
      const search = isRange ? `from=${range.from}&to=${range.to}` : `asOf=${range.to}`;
      await shareDownload(api, api.client.reportCsvUrl(organizationId!, name, search), `${name}-${isRange ? `${range.from}-` : ''}${range.to}.csv`, 'text/csv');
    } catch (error) {
      setShareError(errorText(error));
    } finally {
      setSharing(false);
    }
  };

  const open: Open = {
    account: (id) => router.push({ pathname: '/account/[id]', params: { id } }),
    entry: (id) => router.push({ pathname: '/journal/[id]', params: { id } }),
    invoice: (id) => router.push({ pathname: '/invoice/[id]', params: { id } }),
    contact: (id) => router.push({ pathname: '/contact/[id]', params: { id } }),
  };
  const list = valid && query.data ? items(name, query.data, t, lang, open) : [];

  return (
    <Screen scroll={false} padded={false}>
      <Stack.Screen options={{ title: t(titles[name]) }} />
      <FlatList
        data={list}
        keyExtractor={(item) => item.key}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: space.xxl }}
        refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} colors={[colors.accent]} tintColor={colors.accent} />}
        ListHeaderComponent={
          <View style={{ padding: space.lg, gap: space.md }}>
            <Segmented value={choice} options={choices.map((v) => ({ value: v, label: t(`m.rep.period.${v}`) }))} onChange={setChoice} />
            {choice === 'custom' ? (
              <>
                {isRange ? <DateField label={t('report.from')} value={customFrom} onChange={setCustomFrom} today={today} error={fromError} /> : null}
                <DateField label={isRange ? t('report.to') : t('report.asOf')} value={customTo} onChange={setCustomTo} today={today} error={toError} />
              </>
            ) : null}
            {valid ? (
              <Text variant="label" tone="muted">
                {isRange ? t('m.rep.range', { from: formatDate(range.from, lang), to: formatDate(range.to, lang) }) : t('m.rep.asOf', { date: formatDate(range.to, lang) })}
                {query.data ? ` · ${query.data.currency}` : ''}
              </Text>
            ) : null}
            {valid && query.data ? <Button kind="secondary" icon="share-outline" label={t('m.rep.share')} loading={sharing} onPress={() => void share()} /> : null}
            {shareError ? <Banner tone="negative" message={shareError} /> : null}
            {valid ? <QueryView query={query}>{() => null}</QueryView> : null}
          </View>
        }
        ListEmptyComponent={valid && query.data ? <EmptyState icon="document-text-outline" title={t('m.rep.empty')} /> : undefined}
        renderItem={({ item }) => {
          if (item.type === 'header') return <View style={{ paddingHorizontal: space.lg, paddingVertical: space.sm }}><SectionHeader title={item.title} /></View>;
          if (item.type === 'banner') return <View style={{ paddingHorizontal: space.lg, paddingBottom: space.sm }}><Banner message={item.message} /></View>;
          return (
            <View style={{ backgroundColor: item.strong ? colors.surfaceSunken : colors.surface }}>
              <Row
                title={item.title}
                value={item.value}
                {...(item.subtitle ? { subtitle: item.subtitle } : {})}
                {...(item.note ? { valueNote: item.note } : {})}
                {...(item.onPress ? { onPress: item.onPress } : {})}
              />
            </View>
          );
        }}
      />
    </Screen>
  );
}
