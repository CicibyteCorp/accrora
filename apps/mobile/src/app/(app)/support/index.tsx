import { FlatList, RefreshControl, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useOrganization } from '../../../api/hooks.ts';
import { useSession } from '../../../api/session.tsx';
import { useI18n } from '../../../i18n/index.tsx';
import { instant } from '../../../lib/format.ts';
import { Button, EmptyState, Pill, Row, Screen, space, Text, useColors } from '../../../ui/index.tsx';
import { QueryView } from '../../../ui/query.tsx';

export default function SupportList() {
  const { t, lang } = useI18n();
  const colors = useColors();
  const router = useRouter();
  const organization = useOrganization();
  const { api } = useSession();
  const tickets = useQuery({ queryKey: ['support'], queryFn: () => api.client.listSupportTickets() });
  const zone = organization?.timezone ?? 'UTC';
  return (
    <Screen scroll={false} padded={false} footer={<Button icon="add" label={t('support.list.new')} onPress={() => router.push('/support/new')} />}>
      <FlatList
        data={tickets.data?.items ?? []}
        keyExtractor={(item) => item.id}
        refreshControl={<RefreshControl refreshing={tickets.isRefetching} onRefresh={() => void tickets.refetch()} colors={[colors.accent]} tintColor={colors.accent} />}
        ListHeaderComponent={
          <View style={{ padding: space.lg, gap: space.md }}>
            <Text tone="muted">{t('support.list.lead')}</Text>
            <QueryView query={tickets}>{() => null}</QueryView>
          </View>
        }
        ListEmptyComponent={tickets.data ? <EmptyState icon="help-buoy-outline" title={t('support.list.empty')} /> : undefined}
        renderItem={({ item }) => (
          <View style={{ backgroundColor: colors.surface }}>
            <Row
              title={item.title}
              subtitle={`#${item.number} · ${t(`support.type.${item.type}`)} · ${t(`support.status.${item.status}`)}\n${instant(item.updatedAt, lang, zone)}`}
              onPress={() => router.push({ pathname: '/support/[id]', params: { id: item.id } })}
              {...(item.unread ? { right: <Pill tone="info" label={t('support.unread')} /> } : {})}
            />
          </View>
        )}
      />
    </Screen>
  );
}
