// Belgeler sekmesi: gelir/gider, satış faturaları, tedarikçi faturaları. Liste sanallaştırılır.
import { useState, type ReactElement } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { UseQueryResult } from '@tanstack/react-query';
import { useOrganization, useOrgQuery } from '../../../api/hooks.ts';
import { documentStatusKey, matches } from '../../../features/commerce/logic.ts';
import { useI18n } from '../../../i18n/index.tsx';
import { date, money } from '../../../lib/format.ts';
import { Banner, Button, EmptyState, Row, Screen, SearchField, Segmented, Text, space, useColors } from '../../../ui/index.tsx';
import { QueryView } from '../../../ui/query.tsx';

type Section = 'documents' | 'sales' | 'bill';
type Filter = 'all' | 'draft' | 'open' | 'overdue';
const CAP = { documents: 200, sales: 500, bill: 500 };
const sectionFrom = (view: string | undefined): Section => (view === 'sales' || view === 'bill' ? view : 'documents');

export default function DocumentsTab() {
  const params = useLocalSearchParams<{ view?: string }>();
  const [section, setSection] = useState<Section>(() => sectionFrom(params.view));
  const [asked, setAsked] = useState(params.view);
  // Başka ekrandan yeni bir görünüm istenirse ona geç.
  if (params.view !== asked) {
    setAsked(params.view);
    setSection(sectionFrom(params.view));
  }
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const { t } = useI18n();
  const router = useRouter();
  const organization = useOrganization();

  const header = (
    <View style={{ gap: space.md, padding: space.lg, paddingBottom: space.sm }}>
      <Segmented<Section>
        value={section}
        onChange={(v) => { setSection(v); setFilter('all'); }}
        options={[{ value: 'documents', label: t('m.commerce.tab.documents') }, { value: 'sales', label: t('m.commerce.tab.sales') }, { value: 'bill', label: t('m.commerce.tab.bills') }]}
      />
      <SearchField value={search} onChange={setSearch} label={t('m.common.search')} clearLabel={t('m.common.clear')} />
      <Segmented<Filter>
        value={filter}
        onChange={setFilter}
        options={(section === 'documents' ? ['all', 'draft'] as const : ['all', 'open', 'overdue', 'draft'] as const)
          .map((value) => ({ value, label: t(`m.commerce.filter.${value}`) }))}
      />
      <Button kind="ghost" icon="people-outline" label={t('m.title.contacts')} onPress={() => router.push('/contacts')} />
    </View>
  );

  return (
    <Screen scroll={false} padded={false}>
      {section === 'documents'
        ? <DocumentList header={header} search={search} filter={filter} />
        : <InvoiceList key={section} kind={section} header={header} search={search} filter={filter} />}
      {organization?.canWrite ? (
        <View style={{ flexDirection: 'row', gap: space.sm, padding: space.md }}>
          {section === 'documents' ? (
            <>
              <View style={{ flex: 1 }}><Button icon="remove-circle-outline" label={t('m.commerce.newExpense')} onPress={() => router.push('/document/new?kind=expense')} /></View>
              <View style={{ flex: 1 }}><Button kind="secondary" icon="add-circle-outline" label={t('m.commerce.newIncome')} onPress={() => router.push('/document/new?kind=income')} /></View>
            </>
          ) : (
            <View style={{ flex: 1 }}><Button icon="add" label={t(section === 'sales' ? 'inv.new.sales' : 'inv.new.bill')} onPress={() => router.push(`/invoice/new?kind=${section}`)} /></View>
          )}
        </View>
      ) : null}
    </Screen>
  );
}

interface ListProps { header: ReactElement; search: string; filter: Filter }

function DocumentList({ header, search, filter }: ListProps) {
  const { t, lang } = useI18n();
  const router = useRouter();
  const query = useOrgQuery(['documents'], (c, o) => c.listDocuments(o));
  const items = (query.data ?? []).filter((d) => (filter !== 'draft' || d.status === 'draft')
    && matches(search, d.description, d.reference, d.contact?.name, d.amount, d.date));
  return (
    <List
      header={header} query={query} items={items} cap={CAP.documents} emptyText={t(search || filter !== 'all' ? 'm.common.noResults' : 'doc.empty')}
      render={(d) => (
        <Row
          icon={d.kind === 'expense' ? 'arrow-up-outline' : 'arrow-down-outline'}
          title={d.description || d.contact?.name || t(`doc.kind.${d.kind}`)}
          subtitle={`${t(`doc.kind.${d.kind}`)} · ${date(d.date, lang)}${d.contact ? ` · ${d.contact.name}` : ''}`}
          value={money(d.amount, d.currency, lang)}
          valueNote={t(documentStatusKey(d.status))}
          onPress={() => router.push(`/document/${d.id}`)}
        />
      )}
    />
  );
}

function InvoiceList({ kind, header, search, filter }: ListProps & { kind: 'sales' | 'bill' }) {
  const { t, lang } = useI18n();
  const router = useRouter();
  // Satış görünümü alacak dekontlarını da içerir (web ile aynı).
  const query = useOrgQuery(['invoices', kind], async (c, o) => {
    if (kind === 'bill') return c.listInvoices(o, 'bill');
    return (await c.listInvoices(o)).filter((i) => i.kind !== 'bill');
  });
  const items = (query.data ?? []).filter((i) => (filter === 'all'
    || (filter === 'draft' && i.status === 'draft')
    || (filter === 'overdue' && i.overdue)
    || (filter === 'open' && i.kind !== 'credit_note' && (i.status === 'issued' || i.status === 'partially_paid')))
    && matches(search, i.number, i.supplierReference, i.contact.name, i.total, i.issueDate));
  return (
    <List
      header={header} query={query} items={items} cap={CAP[kind]} emptyText={t(search || filter !== 'all' ? 'm.common.noResults' : 'inv.empty')}
      render={(i) => (
        <Row
          title={i.contact.name}
          subtitle={`${i.number ?? i.supplierReference ?? t(`inv.kind.${i.kind}`)}${i.kind === 'credit_note' ? ` · ${t('inv.kind.credit_note')}` : ''} · ${date(i.dueDate ?? i.issueDate, lang)}`}
          value={money(i.total, i.currency, lang)}
          valueNote={i.overdue ? t('inv.overdue') : t(`inv.status.${i.status}`)}
          valueTone={i.overdue ? 'negative' : 'default'}
          onPress={() => router.push(`/invoice/${i.id}`)}
        />
      )}
    />
  );
}

function List<T extends { id: string }>({ header, query, items, cap, emptyText, render }: {
  header: ReactElement; query: UseQueryResult<T[]>; items: T[]; cap: number; emptyText: string; render: (item: T) => ReactElement;
}) {
  const colors = useColors();
  const { t, errorText } = useI18n();
  return (
    <FlatList
      data={items}
      keyExtractor={(item) => item.id}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} colors={[colors.accent]} tintColor={colors.accent} progressBackgroundColor={colors.surface} />}
      ListHeaderComponent={
        <>
          {header}
          {query.isError && items.length > 0 ? <View style={{ paddingHorizontal: space.lg, paddingBottom: space.sm }}><Banner message={errorText(query.error)} /></View> : null}
        </>
      }
      renderItem={({ item }) => <View style={{ backgroundColor: colors.surface }}>{render(item)}</View>}
      ListEmptyComponent={
        <View style={{ padding: space.lg }}>
          <QueryView query={query}>{() => <EmptyState icon="receipt-outline" title={emptyText} />}</QueryView>
        </View>
      }
      ListFooterComponent={(query.data?.length ?? 0) >= cap
        ? <Text variant="caption" tone="faint" align="center" style={{ padding: space.lg }}>{t('m.common.listCapped', { count: cap })}</Text>
        : undefined}
    />
  );
}
