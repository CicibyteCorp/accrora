import { Fragment } from 'react';
import { useRouter } from 'expo-router';
import { useI18n } from '../../../i18n/index.tsx';
import { Card, Row, Screen, SectionHeader, type IconName } from '../../../ui/index.tsx';

const groups: { title: string; reports: { name: string; label: string; icon: IconName }[] }[] = [
  {
    title: 'm.rep.statements',
    reports: [
      { name: 'income-statement', label: 'report.incomeStatement', icon: 'trending-up-outline' },
      { name: 'balance-sheet', label: 'report.balanceSheet', icon: 'scale-outline' },
      { name: 'trial-balance', label: 'report.trialBalance', icon: 'list-outline' },
      { name: 'general-ledger', label: 'report.generalLedger', icon: 'book-outline' },
    ],
  },
  {
    title: 'm.rep.aging',
    reports: [
      { name: 'ar-aging', label: 'm.rep.arAging', icon: 'arrow-down-circle-outline' },
      { name: 'ap-aging', label: 'm.rep.apAging', icon: 'arrow-up-circle-outline' },
    ],
  },
];

export default function Reports() {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <Screen>
      {groups.map((group) => (
        <Fragment key={group.title}>
          <SectionHeader title={t(group.title)} />
          <Card padded={false}>
            {group.reports.map((r, i) => (
              <Row
                key={r.name}
                icon={r.icon}
                title={t(r.label)}
                subtitle={t(`m.rep.hint.${r.name}`)}
                divider={i < group.reports.length - 1}
                onPress={() => router.push({ pathname: '/report/[name]', params: { name: r.name } })}
              />
            ))}
          </Card>
        </Fragment>
      ))}
    </Screen>
  );
}
