// Müşteri ve tedarikçiler: arama, tür süzgeci, sanallaştırılmış liste.
import { useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useOrganization, useOrgQuery } from '../../api/hooks.ts';
import { matches } from '../../features/commerce/logic.ts';
import { useI18n } from '../../i18n/index.tsx';
import { Banner, Button, EmptyState, Row, Screen, SearchField, Segmented, space, useColors } from '../../ui/index.tsx';
import { QueryView } from '../../ui/query.tsx';

type Kind = 'all' | 'customer' | 'vendor';

export default function ContactsScreen() {
  const { t, errorText } = useI18n();
  const router = useRouter();
  const colors = useColors();
  const organization = useOrganization();
  const query = useOrgQuery(['contacts'], (c, o) => c.listContacts(o));
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<Kind>('all');
  const items = (query.data ?? []).filter((c) => (kind === 'all' || c.kind === kind || c.kind === 'both') && matches(search, c.name, c.email, c.taxId));

  return (
    <Screen
      scroll={false} padded={false}
      {...(organization?.canWrite ? { footer: <Button icon="person-add-outline" label={t('m.commerce.newContact')} onPress={() => router.push('/contact/new')} /> } : {})}
    >
      <FlatList
        data={items}
        keyExtractor={(c) => c.id}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} colors={[colors.accent]} tintColor={colors.accent} progressBackgroundColor={colors.surface} />}
        ListHeaderComponent={
          <View style={{ padding: space.lg, gap: space.md }}>
            <SearchField value={search} onChange={setSearch} label={t('m.common.search')} clearLabel={t('m.common.clear')} />
            <Segmented<Kind>
              value={kind} onChange={setKind}
              options={[{ value: 'all', label: t('m.commerce.filter.all') }, { value: 'customer', label: t('contact.kind.customer') }, { value: 'vendor', label: t('contact.kind.vendor') }]}
            />
            {query.isError && items.length > 0 ? <Banner message={errorText(query.error)} /> : null}
          </View>
        }
        renderItem={({ item }) => (
          <View style={{ backgroundColor: colors.surface }}>
            <Row
              icon="person-outline" title={item.name}
              subtitle={`${t(`contact.kind.${item.kind}`)}${item.email ? ` · ${item.email}` : ''}`}
              {...(item.status === 'archived' ? { valueNote: t('ledger.account.archived') } : {})}
              onPress={() => router.push(`/contact/${item.id}`)}
            />
          </View>
        )}
        ListEmptyComponent={
          <View style={{ padding: space.lg }}>
            <QueryView query={query}>{() => <EmptyState icon="people-outline" title={t(search || kind !== 'all' ? 'm.common.noResults' : 'contact.empty')} />}</QueryView>
          </View>
        }
      />
    </Screen>
  );
}
