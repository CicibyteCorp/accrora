import { Redirect, Tabs, useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';
import { onlineManager } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { useMe, useOrganization } from '../../../api/hooks.ts';
import { useI18n } from '../../../i18n/index.tsx';
import { Banner, Icon, Screen, space, Text, useColors, type IconName } from '../../../ui/index.tsx';
import { QueryView } from '../../../ui/query.tsx';
import { font } from '../../../theme/tokens.ts';

const tabs: { name: string; label: string; icon: IconName; active: IconName }[] = [
  { name: 'index', label: 'm.tab.overview', icon: 'home-outline', active: 'home' },
  { name: 'documents', label: 'm.tab.documents', icon: 'receipt-outline', active: 'receipt' },
  { name: 'ledger', label: 'm.tab.ledger', icon: 'book-outline', active: 'book' },
  { name: 'reports', label: 'm.tab.reports', icon: 'bar-chart-outline', active: 'bar-chart' },
  { name: 'more', label: 'm.tab.more', icon: 'ellipsis-horizontal-circle-outline', active: 'ellipsis-horizontal-circle' },
];

export default function TabsLayout() {
  const { t } = useI18n();
  const colors = useColors();
  const router = useRouter();
  const me = useMe();
  const organization = useOrganization();
  const online = useSyncExternalStore((notify) => onlineManager.subscribe(notify), () => onlineManager.isOnline());

  if (!organization) {
    // Seçili şirket yok veya artık üye değiliz: seçim ekranına.
    if (me.data) return <Redirect href="/organizations" />;
    return <Screen edges={['top']}><QueryView query={me}>{() => null}</QueryView></Screen>;
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Tabs
        // Şirket değişince sekmelerdeki yerel durum (filtre, arama) sıfırlanır.
        key={organization.id}
        screenOptions={{
          tabBarActiveTintColor: colors.accent,
          tabBarInactiveTintColor: colors.textFaint,
          tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
          // Beş sekmede büyütülen etiket kesilir; simge ve ekran okuyucu adı aynı bilgiyi verir.
          tabBarAllowFontScaling: false,
          tabBarLabelStyle: { fontFamily: font.medium, fontSize: 11 },
          headerStyle: { backgroundColor: colors.bg },
          headerShadowVisible: false,
          headerTitle: ({ children }) => (
            <Pressable onPress={() => router.push('/organizations')} accessibilityRole="button" accessibilityLabel={`${organization.displayName}. ${t('m.title.organizations')}`} style={{ minHeight: 48, justifyContent: 'center' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, maxWidth: 300 }}>
                <Text variant="caption" tone="faint" numberOfLines={1} style={{ flexShrink: 1 }}>{organization.displayName}</Text>
                <Icon name="chevron-down" size={12} tone="faint" />
              </View>
              <Text variant="title" numberOfLines={1}>{children}</Text>
            </Pressable>
          ),
        }}
      >
        {tabs.map((tab) => (
          <Tabs.Screen
            key={tab.name}
            name={tab.name}
            options={{
              title: t(tab.label),
              tabBarIcon: ({ color, focused }) => <Icon name={focused ? tab.active : tab.icon} color={String(color)} />,
            }}
          />
        ))}
      </Tabs>
      {online ? null : <View style={{ position: 'absolute', left: space.md, right: space.md, bottom: 96 }}><Banner message={t('m.common.offline')} icon="cloud-offline-outline" /></View>}
    </View>
  );
}
