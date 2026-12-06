import { useMemo, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { splitAmount } from '../../../../../../packages/core/src/amount.ts';
import { useOrganization, useOrgMutation, useOrgQuery } from '../../../api/hooks.ts';
import { filterLedgerLines } from '../../../features/ledger/filters.ts';
import { useI18n } from '../../../i18n/index.tsx';
import { isDate } from '../../../lib/dates.ts';
import { date as formatDate, money } from '../../../lib/format.ts';
import { DateField } from '../../../ui/form.tsx';
import { Banner, Button, Card, EmptyState, Field, Pill, Row, Screen, SearchField, Sheet, space, Text, useColors } from '../../../ui/index.tsx';
import { QueryView, useConfirm } from '../../../ui/query.tsx';

export default function AccountDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang, errorText } = useI18n();
  const colors = useColors();
  const router = useRouter();
  const confirm = useConfirm();
  const organization = useOrganization();
  const ledger = useOrgQuery(['account-ledger', id], (client, org) => client.accountLedger(org, id));
  const archive = useOrgMutation((client, org, archived: boolean) => client.archiveAccount(org, id, archived));
  const [query, setQuery] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [open, setOpen] = useState(false);

  // En yeni hareket üstte; her satırın yürüyen bakiyesi sunucudan gelir.
  const lines = useMemo(
    () => filterLedgerLines(ledger.data?.lines ?? [], query, isDate(from) ? from : '', isDate(to) ? to : '').reverse(),
    [ledger.data, query, from, to],
  );

  if (!organization) return null;
  if (!ledger.data) return <Screen><QueryView query={ledger}>{() => null}</QueryView></Screen>;
  const { account, balance } = ledger.data;
  const currency = organization.baseCurrency;
  const archived = account.status === 'archived';

  async function toggle() {
    if (!archived && !(await confirm(t('m.ledger.archiveTitle'), t('m.ledger.archiveBody'), t('ledger.account.archive')))) return;
    archive.mutate(!archived);
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <FlatList
        data={lines}
        keyExtractor={(line, i) => `${line.entryId}-${i}`}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: space.xxxl }}
        refreshControl={<RefreshControl refreshing={ledger.isRefetching} onRefresh={() => void ledger.refetch()} colors={[colors.accent]} tintColor={colors.accent} />}
        ListHeaderComponent={(
          <View style={{ gap: space.md, padding: space.lg }}>
            <Card>
              <Text variant="heading">{`${account.code} ${account.name}`}</Text>
              {archived ? <Pill label={t('ledger.account.archived')} /> : null}
              <Text variant="display" tabular adjustsFontSizeToFit numberOfLines={1}>{money(balance, currency, lang)}</Text>
              <Field label={t('ledger.account.type')} value={t(`ledger.type.${account.type}`)} />
              <Field label={t('ledger.account.subtype')} value={t(`subtype.${account.subtype}`)} />
              <Field label={t('ledger.account.normalBalance')} value={t(`ledger.normal.${account.normalBalance}`)} />
              {account.description ? <Text tone="muted">{account.description}</Text> : null}
            </Card>
            {archive.isError ? <Banner tone="negative" message={errorText(archive.error)} /> : null}
            {ledger.isError ? <Banner message={errorText(ledger.error)} /> : null}
            {organization.canWrite ? (
              <Button kind="secondary" loading={archive.isPending} label={t(archived ? 'ledger.account.unarchive' : 'ledger.account.archive')} onPress={() => void toggle()} />
            ) : null}
            <SearchField value={query} onChange={setQuery} label={t('m.ledger.searchLines')} clearLabel={t('m.common.clear')} />
            <Button kind="ghost" icon="calendar-outline" label={t(from || to ? 'm.ledger.filtersActive' : 'm.ledger.filters')} onPress={() => setOpen(true)} />
          </View>
        )}
        ListEmptyComponent={<EmptyState icon="document-text-outline" title={ledger.data.lines.length ? t('m.common.noResults') : t('m.ledger.noLines')} />}
        renderItem={({ item }) => {
          const { debit, credit } = splitAmount(item.amount);
          return (
            <View style={{ backgroundColor: colors.surface }}>
              <Row
                title={item.description || `#${item.entryNumber}`}
                subtitle={`#${item.entryNumber} · ${formatDate(item.date, lang)} · ${t(debit ? 'ledger.entry.debit' : 'ledger.entry.credit')}`}
                value={money(debit || credit, currency, lang)}
                valueNote={t('m.ledger.balanceAfter', { amount: money(item.balance, currency, lang) })}
                onPress={() => router.push(`/journal/${item.entryId}`)}
              />
            </View>
          );
        }}
      />
      <Sheet visible={open} onClose={() => setOpen(false)} title={t('m.ledger.filters')} closeLabel={t('m.common.close')}>
        <View style={{ padding: space.lg, gap: space.md }}>
          <DateField label={t('m.ledger.from')} value={from} onChange={setFrom} today={organization.today} error={from && !isDate(from) ? t('m.common.invalidDate') : null} />
          <DateField label={t('m.ledger.to')} value={to} onChange={setTo} today={organization.today} error={to && !isDate(to) ? t('m.common.invalidDate') : null} />
          <Button label={t('m.ledger.apply')} onPress={() => setOpen(false)} />
          <Button kind="ghost" label={t('m.ledger.clearFilters')} onPress={() => { setFrom(''); setTo(''); }} />
        </View>
      </Sheet>
    </View>
  );
}
