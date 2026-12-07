// Genel bakış: tek salt okunur uçtan (K149) gelen gerçek veriler; istemci para toplamaz.
import { View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { catalogs } from '../../../../../../packages/i18n/src/index.ts';
import { useOrganization, useOrgQuery } from '../../../api/hooks.ts';
import { Trend } from '../../../features/overview/trend.tsx';
import { useI18n } from '../../../i18n/index.tsx';
import { date, instant, isNegative, money } from '../../../lib/format.ts';
import { Banner, Button, Card, Pill, radius, Row, Screen, SectionHeader, space, Text, useColors } from '../../../ui/index.tsx';
import { QueryView } from '../../../ui/query.tsx';

export default function Overview() {
  const organization = useOrganization();
  const overview = useOrgQuery(['overview'], (client, id) => client.overview(id));
  const { t, lang } = useI18n();
  const colors = useColors();
  const router = useRouter();
  if (!organization) return null;
  const go = (href: Href) => () => router.push(href);

  return (
    <Screen refreshing={overview.isRefetching} onRefresh={() => void overview.refetch()}>
      <QueryView query={overview}>
        {(data) => {
          const pl = data.incomeStatement;
          const pending = data.approvals.entries + data.approvals.documents + data.approvals.invoices;
          const drafts = data.drafts.entries + data.drafts.documents + data.drafts.invoices;
          const audit: Record<string, string> = catalogs[lang];
          return (
            <>
              <View style={{ backgroundColor: colors.hero, borderRadius: radius.xl, padding: space.xl, gap: space.md }}>
                <View style={{ gap: space.xs }}>
                  <Text variant="label" style={{ color: colors.heroMuted }}>{t('m.home.netIncome')}</Text>
                  <Text variant="display" tone="inverse" tabular adjustsFontSizeToFit numberOfLines={1}>{money(pl.netIncome, pl.currency, lang)}</Text>
                  <Text variant="caption" style={{ color: colors.heroMuted }}>{date(pl.from, lang)} – {date(pl.to, lang)}</Text>
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.lg }}>
                  {([['report.income', pl.totalIncome], ['report.expenses', pl.totalExpenses]] as const).map(([key, value]) => (
                    <View key={key} style={{ flexGrow: 1 }}>
                      <Text variant="caption" style={{ color: colors.heroMuted }}>{t(key)}</Text>
                      <Text variant="bodyStrong" tone="inverse" tabular>{money(value, pl.currency, lang)}</Text>
                    </View>
                  ))}
                </View>
              </View>

              {organization.canWrite ? (
                <>
                  <SectionHeader title={t('m.home.quick')} />
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                    <View style={{ flexGrow: 1 }}><Button kind="secondary" icon="cash-outline" label={t('m.home.newDocument')} onPress={go('/document/new')} /></View>
                    <View style={{ flexGrow: 1 }}><Button kind="secondary" icon="receipt-outline" label={t('m.home.newInvoice')} onPress={go('/invoice/new')} /></View>
                    <View style={{ flexGrow: 1 }}><Button kind="secondary" icon="book-outline" label={t('m.home.newEntry')} onPress={go('/journal/new')} /></View>
                  </View>
                </>
              ) : <Banner tone="info" message={t('m.home.readOnly')} />}

              <SectionHeader title={t('org.overview.status')} />
              <Card padded={false}>
                {([['receivables', 'arrow-down-circle-outline'], ['payables', 'arrow-up-circle-outline']] as const).map(([key, icon]) => {
                  const a = data[key];
                  return (
                    <Row
                      key={key}
                      icon={icon}
                      title={t(`org.overview.${key}`)}
                      subtitle={a.open === 0 ? t('org.overview.noInvoices') : [t('org.overview.openCount', { count: a.open }), a.overdue > 0 ? t('org.overview.overdueCount', { count: a.overdue }) : null].filter(Boolean).join(' · ')}
                      {...(a.open > 0 ? { value: money(a.total, a.currency, lang), valueTone: a.overdue > 0 ? 'negative' as const : 'default' as const } : {})}
                      onPress={go({ pathname: '/report/[name]', params: { name: key === 'receivables' ? 'ar-aging' : 'ap-aging' } })}
                    />
                  );
                })}
                <Row icon="time-outline" title={t('org.overview.approvals')} {...(pending === 0 ? { subtitle: t('org.overview.allClear') } : { value: String(pending), valueTone: 'warning' as const, subtitle: counts(data.approvals, t) })} />
                <Row icon="create-outline" title={t('org.overview.drafts')} {...(drafts === 0 ? { subtitle: t('org.overview.noDrafts') } : { value: String(drafts), subtitle: counts(data.drafts, t) })} />
                <Row icon="lock-closed-outline" title={t('org.overview.lock')} subtitle={data.lockedThrough ? t('org.overview.lockThrough', { date: date(data.lockedThrough, lang) }) : t('org.overview.lockNone')} divider={false} />
              </Card>

              <SectionHeader title={t('org.overview.cash')} />
              <Card padded={false}>
                {data.cash.length === 0 ? <Text tone="muted" style={{ padding: space.lg }}>{t('org.overview.noCash')}</Text> : data.cash.map((account, i) => (
                  <Row
                    key={account.accountId}
                    icon="wallet-outline"
                    title={account.name}
                    subtitle={account.code}
                    value={money(account.amount, data.currency, lang)}
                    valueTone={isNegative(account.amount) ? 'negative' : 'default'}
                    onPress={go({ pathname: '/account/[id]', params: { id: account.accountId } })}
                    divider={i < data.cash.length - 1}
                  />
                ))}
              </Card>

              <Trend today={organization.today} currency={data.currency} />

              <SectionHeader title={t('org.overview.activity')} />
              <Card padded={false}>
                {data.activity.items.length === 0 ? <Text tone="muted" style={{ padding: space.lg }}>{t('org.overview.noActivity')}</Text>
                  : data.activity.kind === 'audit' ? data.activity.items.map((item, i, all) => (
                    <Row key={item.id} title={audit[`audit.action.${item.action}`] ?? item.action} subtitle={instant(item.createdAt, lang, organization.timezone)} divider={i < all.length - 1} />
                  )) : data.activity.items.map((entry, i, all) => (
                    <Row
                      key={entry.id}
                      title={entry.description}
                      subtitle={[entry.number, date(entry.date, lang)].filter(Boolean).join(' · ')}
                      right={<Pill label={t(`ledger.status.${entry.status}`)} />}
                      onPress={go({ pathname: '/journal/[id]', params: { id: entry.id } })}
                      divider={i < all.length - 1}
                    />
                  ))}
              </Card>
              <Text variant="caption" tone="faint" align="center">{t('m.home.asOf', { date: date(data.asOf, lang) })}</Text>
            </>
          );
        }}
      </QueryView>
    </Screen>
  );
}

function counts(c: { entries: number; documents: number; invoices: number }, t: (key: string) => string): string {
  return (['entries', 'documents', 'invoices'] as const)
    .filter((k) => c[k] > 0)
    .map((k) => `${t(`org.overview.${k}`)}: ${c[k]}`)
    .join(' · ');
}
