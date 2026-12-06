// Son 6 ayın gelir/gideri: her ay için API'nin gelir tablosu; istemci yalnız çubuk boyunu oranlar, tutar hesaplamaz.
import { useQueries } from '@tanstack/react-query';
import { View } from 'react-native';
import { parseMoney } from '../../../../../packages/core/src/money.ts';
import { useSession } from '../../api/session.tsx';
import { useI18n } from '../../i18n/index.tsx';
import { monthEnd, monthStart } from '../../lib/dates.ts';
import { money, monthName } from '../../lib/format.ts';
import { Card, radius, SectionHeader, Skeleton, space, Text, useColors } from '../../ui/index.tsx';

const HEIGHT = 96;

export function Trend({ today, currency }: { today: string; currency: string }) {
  const { api, organizationId } = useSession();
  const { t, lang } = useI18n();
  const colors = useColors();
  const months = [-5, -4, -3, -2, -1, 0].map((offset) => ({ from: monthStart(today, offset), to: offset === 0 ? today : monthEnd(today, offset) }));
  const results = useQueries({
    queries: months.map(({ from, to }) => ({
      queryKey: ['org', organizationId, 'income-statement', from, to],
      queryFn: () => api.client.incomeStatement(organizationId!, from, to),
      enabled: !!organizationId,
    })),
  });
  // Ek bilgi: alınamazsa özet ekranı bu bölüm olmadan çalışır.
  if (results.some((r) => r.isError && !r.data)) return null;
  if (results.some((r) => !r.data)) return <Skeleton lines={2} label={t('m.common.loading')} />;

  const size = (amount: string) => {
    const { minor } = parseMoney(amount, currency);
    return minor < 0n ? -minor : minor;
  };
  const max = results.reduce((m, r) => [size(r.data!.totalIncome), size(r.data!.totalExpenses)].reduce((a, b) => (b > a ? b : a), m), 0n);
  if (max === 0n) return null;
  const height = (amount: string) => Math.max(2, Number((size(amount) * BigInt(HEIGHT)) / max));

  return (
    <>
      <SectionHeader title={t('m.home.trend')} />
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space.sm }}>
          {results.map((r, i) => {
            const data = r.data!;
            const label = monthName(Number(months[i]!.from.slice(5, 7)), lang);
            return (
              <View key={months[i]!.from} accessible accessibilityLabel={t('m.home.trendA11y', { month: label, income: money(data.totalIncome, currency, lang), expense: money(data.totalExpenses, currency, lang) })} style={{ flex: 1, alignItems: 'center', gap: space.xs }}>
                <View style={{ height: HEIGHT, flexDirection: 'row', alignItems: 'flex-end', gap: space.xxs }}>
                  <View style={{ width: 10, height: height(data.totalIncome), borderTopLeftRadius: radius.sm / 2, borderTopRightRadius: radius.sm / 2, backgroundColor: colors.accent }} />
                  <View style={{ width: 10, height: height(data.totalExpenses), borderTopLeftRadius: radius.sm / 2, borderTopRightRadius: radius.sm / 2, backgroundColor: colors.borderStrong }} />
                </View>
                <Text variant="caption" tone="faint">{label}</Text>
              </View>
            );
          })}
        </View>
        <View style={{ flexDirection: 'row', gap: space.lg }}>
          {([[colors.accent, 'report.income'], [colors.borderStrong, 'report.expenses']] as const).map(([color, key]) => (
            <View key={key} style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
              <View style={{ width: 10, height: 10, borderRadius: radius.pill, backgroundColor: color }} />
              <Text variant="caption" tone="muted">{t(key)}</Text>
            </View>
          ))}
        </View>
      </Card>
    </>
  );
}
