import { useMemo, useState, type ReactNode } from 'react';
import { FlatList, RefreshControl, SectionList, View } from 'react-native';
import { useRouter } from 'expo-router';
import { accountTypes } from '../../../../../../packages/core/src/chart.ts';
import { useOrganization, useOrgMutation, useOrgQuery } from '../../../api/hooks.ts';
import { filterAccounts, filterEntries, JOURNAL_CAP } from '../../../features/ledger/filters.ts';
import { Chips, entryTone } from '../../../features/ledger/ui.tsx';
import { useI18n } from '../../../i18n/index.tsx';
import { isDate, periodRange } from '../../../lib/dates.ts';
import { date as formatDate, money } from '../../../lib/format.ts';
import { DateField } from '../../../ui/form.tsx';
import { Banner, Button, Card, EmptyState, Pill, Row, Screen, SearchField, SectionHeader, Segmented, SelectField, Sheet, space, Text, useColors } from '../../../ui/index.tsx';
import { QueryView, useConfirm } from '../../../ui/query.tsx';

type Tab = 'journal' | 'accounts';
type Preset = 'all' | 'month' | 'last_month' | 'year';

export default function Ledger() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>('journal');
  const switcher = (
    <Segmented<Tab>
      value={tab}
      onChange={setTab}
      options={[{ value: 'journal', label: t('ledger.nav.journal') }, { value: 'accounts', label: t('ledger.nav.accounts') }]}
    />
  );
  return tab === 'journal' ? <Journal switcher={switcher} /> : <Accounts switcher={switcher} />;
}

function Journal({ switcher }: { switcher: ReactNode }) {
  const { t, lang, errorText } = useI18n();
  const colors = useColors();
  const router = useRouter();
  const organization = useOrganization();
  const entries = useOrgQuery(['journal-entries'], (client, id) => client.listJournalEntries(id));
  const settings = useOrgQuery(['ledger-settings'], (client, id) => client.ledgerSettings(id));
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [open, setOpen] = useState(false);

  const shown = useMemo(
    () => filterEntries(entries.data ?? [], { query, status, from: isDate(from) ? from : '', to: isDate(to) ? to : '' }),
    [entries.data, query, status, from, to],
  );

  if (!organization) return null;
  if (!entries.data) return <Screen>{switcher}<QueryView query={entries}>{() => null}</QueryView></Screen>;

  const filtered = status !== 'all' || !!from || !!to;
  const range = (preset: Preset) => (preset === 'all'
    ? { from: '', to: '' }
    : periodRange(preset, organization.today, settings.data?.fiscalYearStartMonth ?? 1));
  // Mali yıl seçeneği, başlangıç ayı sunucudan gelmeden gösterilmez.
  const presets: Preset[] = settings.data ? ['all', 'month', 'last_month', 'year'] : ['all', 'month', 'last_month'];
  const preset = presets.find((p) => range(p).from === from && range(p).to === to) ?? ('custom' as Preset);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <FlatList
        data={shown}
        keyExtractor={(e) => e.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: space.xxxl }}
        refreshControl={<RefreshControl refreshing={entries.isRefetching} onRefresh={() => void entries.refetch()} colors={[colors.accent]} tintColor={colors.accent} />}
        ListHeaderComponent={(
          <View style={{ gap: space.md, padding: space.lg }}>
            {switcher}
            {organization.canWrite ? <Button label={t('ledger.journal.new')} icon="add" onPress={() => router.push('/journal/new')} /> : null}
            <SearchField value={query} onChange={setQuery} label={t('m.ledger.searchJournal')} clearLabel={t('m.common.clear')} />
            <Button kind="secondary" icon="options-outline" label={t(filtered ? 'm.ledger.filtersActive' : 'm.ledger.filters')} onPress={() => setOpen(true)} />
            {entries.isError ? <Banner message={errorText(entries.error)} /> : null}
            {entries.data.length >= JOURNAL_CAP ? <Banner tone="info" icon="information-circle-outline" message={t('m.common.listCapped', { count: JOURNAL_CAP })} /> : null}
          </View>
        )}
        ListEmptyComponent={<EmptyState icon="book-outline" title={entries.data.length ? t('m.common.noResults') : t('ledger.journal.empty')} />}
        renderItem={({ item }) => (
          <View style={{ backgroundColor: colors.surface }}>
            <Row
              title={item.description || (item.entryType === 'opening' ? t('ledger.entry.opening') : t('m.title.entry'))}
              subtitle={`${item.number ? `#${item.number} · ` : ''}${formatDate(item.date, lang)}`}
              value={money(item.total, item.currency, lang)}
              right={<Pill label={t(`ledger.status.${item.status}`)} tone={entryTone[item.status] ?? 'neutral'} />}
              onPress={() => router.push(`/journal/${item.id}`)}
            />
          </View>
        )}
      />
      <Sheet visible={open} onClose={() => setOpen(false)} title={t('m.ledger.filters')} closeLabel={t('m.common.close')}>
        <View style={{ padding: space.lg, gap: space.md }}>
          <Chips
            value={status}
            onChange={setStatus}
            options={['all', 'draft', 'pending_approval', 'approved', 'posted'].map((value) => ({ value, label: value === 'all' ? t('m.ledger.allStatuses') : t(`ledger.status.${value}`) }))}
          />
          <Chips<Preset>
            value={preset}
            onChange={(next) => { const r = range(next); setFrom(r.from); setTo(r.to); }}
            options={presets.map((value) => ({ value, label: t(`m.ledger.period.${value}`) }))}
          />
          <DateField label={t('m.ledger.from')} value={from} onChange={setFrom} today={organization.today} error={from && !isDate(from) ? t('m.common.invalidDate') : null} />
          <DateField label={t('m.ledger.to')} value={to} onChange={setTo} today={organization.today} error={to && !isDate(to) ? t('m.common.invalidDate') : null} />
          <Button label={t('m.ledger.apply')} onPress={() => setOpen(false)} />
          <Button kind="ghost" label={t('m.ledger.clearFilters')} onPress={() => { setStatus('all'); setFrom(''); setTo(''); }} />
        </View>
      </Sheet>
    </View>
  );
}

function Accounts({ switcher }: { switcher: ReactNode }) {
  const { t, errorText } = useI18n();
  const colors = useColors();
  const router = useRouter();
  const organization = useOrganization();
  const accounts = useOrgQuery(['accounts'], (client, id) => client.listAccounts(id));
  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  const sections = useMemo(() => {
    const list = filterAccounts(accounts.data ?? [], query, showArchived);
    return accountTypes.map((type) => ({ type, data: list.filter((a) => a.type === type) })).filter((s) => s.data.length);
  }, [accounts.data, query, showArchived]);

  if (!organization) return null;
  if (!accounts.data) return <Screen>{switcher}<QueryView query={accounts}>{() => null}</QueryView></Screen>;
  if (accounts.data.length === 0) {
    return (
      <Screen refreshing={accounts.isRefetching} onRefresh={() => void accounts.refetch()}>
        {switcher}
        <EmptyState icon="book-outline" title={t('ledger.accounts.empty')} />
        {organization.canWrite ? (
          <>
            <TemplatePicker />
            <Button kind="secondary" label={t('ledger.account.create')} onPress={() => router.push('/account/new')} />
          </>
        ) : null}
      </Screen>
    );
  }

  return (
    <SectionList
      style={{ flex: 1, backgroundColor: colors.bg }}
      sections={sections}
      keyExtractor={(a) => a.id}
      keyboardShouldPersistTaps="handled"
      stickySectionHeadersEnabled={false}
      contentContainerStyle={{ paddingBottom: space.xxxl }}
      refreshControl={<RefreshControl refreshing={accounts.isRefetching} onRefresh={() => void accounts.refetch()} colors={[colors.accent]} tintColor={colors.accent} />}
      ListHeaderComponent={(
        <View style={{ gap: space.md, padding: space.lg }}>
          {switcher}
          {organization.canWrite ? <Button label={t('ledger.account.create')} icon="add" onPress={() => router.push('/account/new')} /> : null}
          <SearchField value={query} onChange={setQuery} label={t('m.ledger.searchAccounts')} clearLabel={t('m.common.clear')} />
          <Button kind="ghost" label={t(showArchived ? 'm.ledger.hideArchived' : 'm.ledger.showArchived')} onPress={() => setShowArchived((v) => !v)} />
          {accounts.isError ? <Banner message={errorText(accounts.error)} /> : null}
        </View>
      )}
      ListEmptyComponent={<EmptyState icon="search" title={t('m.common.noResults')} />}
      renderSectionHeader={({ section }) => (
        <View style={{ paddingHorizontal: space.lg, paddingVertical: space.sm }}><SectionHeader title={t(`ledger.type.${section.type}`)} /></View>
      )}
      renderItem={({ item }) => (
        <View style={{ backgroundColor: colors.surface }}>
          <Row
            title={`${item.code} ${item.name}`}
            subtitle={`${t(`subtype.${item.subtype}`)} · ${t(`ledger.normal.${item.normalBalance}`)}`}
            right={item.status === 'archived' ? <Pill label={t('ledger.account.archived')} /> : undefined}
            onPress={() => router.push(`/account/${item.id}`)}
          />
        </View>
      )}
    />
  );
}

/** Boş hesap planı: şablonu önizle, onayla, uygula. */
function TemplatePicker() {
  const { t, lang, errorText } = useI18n();
  const confirm = useConfirm();
  const templates = useOrgQuery(['chart-templates'], (client) => client.listChartTemplates());
  const apply = useOrgMutation((client, id, key: string) => client.applyTemplate(id, key));
  const [chosen, setChosen] = useState<string | null>(null);
  return (
    <QueryView query={templates} lines={1}>
      {(list) => {
        const selected = list.find((x) => x.key === chosen) ?? list[0];
        if (!selected) return null;
        return (
          <Card>
            <SelectField
              label={t('ledger.template.title')}
              value={selected.key}
              onChange={setChosen}
              options={list.map((x) => ({ value: x.key, label: x.name[lang] }))}
              placeholder={t('m.common.choose')}
              searchLabel={t('m.common.search')}
              closeLabel={t('m.common.close')}
              emptyLabel={t('m.common.noResults')}
            />
            <Text tone="muted">{t('ledger.template.preview', { count: selected.accounts.length })}</Text>
            {selected.accounts.map((a) => <Text key={a.code} variant="caption">{`${a.code} ${a.name[lang]} · ${t(`ledger.type.${a.type}`)}`}</Text>)}
            {apply.isError ? <Banner tone="negative" message={errorText(apply.error)} /> : null}
            <Button
              label={t('ledger.template.apply')}
              loading={apply.isPending}
              onPress={() => void confirm(t('m.ledger.templateConfirmTitle'), t('m.ledger.templateConfirmBody', { count: selected.accounts.length }))
                .then((yes) => { if (yes) apply.mutate(selected.key); })}
            />
          </Card>
        );
      }}
    </QueryView>
  );
}
